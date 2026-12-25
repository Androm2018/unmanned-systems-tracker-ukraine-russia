/**
 * Publishes a reviewed draft from data/drafts.json. Runs only from the
 * "Publish a reviewed post" button; nothing schedules it.
 *
 * node publish-post.js check      tests the keys, posts nothing
 * node publish-post.js x          posts today's X draft
 * node publish-post.js linkedin   posts the latest weekly LinkedIn draft
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'drafts.json');
const START = '2027-01-04'; // no posts before this date
const MAX_AGE_DAYS = { x: 0, linkedin: 2 };

const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** OAuth 1.0a header. A JSON body is not part of the signature. */
function oauthHeader(method, url, keys, nonce, timestamp, extra = {}) {
  const p = {
    oauth_consumer_key: keys.apiKey, oauth_nonce: nonce, oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(timestamp), oauth_token: keys.token, oauth_version: '1.0',
  };
  const all = Object.entries({ ...p, ...extra }).map(([k, v]) => [enc(k), enc(v)])
    .sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('&');
  p.oauth_signature = crypto.createHmac('sha1', `${enc(keys.apiSecret)}&${enc(keys.tokenSecret)}`)
    .update([method, enc(url), enc(all)].join('&')).digest('base64');
  return 'OAuth ' + Object.keys(p).sort().map(k => `${enc(k)}="${enc(p[k])}"`).join(', ');
}

/** Picks the draft to post, or throws with a reason not to. */
function pickDraft(drafts, platform, today) {
  if (today < START) throw new Error(`posting is locked until ${START}`);
  const date = Object.keys(drafts).filter(d => drafts[d][platform]).sort().pop();
  if (!date) throw new Error(`there is no ${platform} draft yet`);
  const age = Math.round((Date.parse(today) - Date.parse(date)) / 864e5);
  if (age > MAX_AGE_DAYS[platform]) throw new Error(`the latest ${platform} draft is from ${date}, which is too old to post`);
  if (drafts[date].posted?.[platform]) throw new Error(`the ${date} draft is already posted: ${drafts[date].posted[platform].url}`);
  return { date, text: drafts[date][platform] };
}

function env(names) {
  const missing = names.filter(n => !(process.env[n] || '').trim());
  if (missing.length) throw new Error(`missing GitHub secrets: ${missing.join(', ')}`);
  return names.map(n => process.env[n].trim());
}

async function call(name, url, options) {
  const res = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
  const body = await res.text();
  if (res.ok) return { body: body ? JSON.parse(body) : {}, headers: res.headers };
  const hint = {
    401: name === 'LinkedIn' ? 'The token is wrong or has expired (they last about 60 days). Generate a new one.' : 'A key is wrong, or was regenerated.',
    402: 'The X account needs more API credit.',
    403: name === 'X' ? 'Usually the app is not set to "Read and write", or the access token was made before that was set.' : 'Usually the "Share on LinkedIn" product or the w_member_social scope is missing.',
  }[res.status] || '';
  throw new Error(`${name} said HTTP ${res.status}. ${hint}\n${body.slice(0, 400)}`);
}

function xRequest(method, url, body) {
  const [apiKey, apiSecret, token, tokenSecret] = env(['X_API_KEY', 'X_API_SECRET', 'X_ACCESS_TOKEN', 'X_ACCESS_TOKEN_SECRET']);
  const auth = oauthHeader(method, url, { apiKey, apiSecret, token, tokenSecret },
    crypto.randomBytes(16).toString('hex'), Math.floor(Date.now() / 1000));
  return call('X', url, {
    method, headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
  });
}

function linkedInRequest(url, body) {
  const [token] = env(['LINKEDIN_ACCESS_TOKEN']);
  return call('LinkedIn', url, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Restli-Protocol-Version': '2.0.0' },
    body: body && JSON.stringify(body),
  });
}

/**
 * Works out which X key is wrong. Reports only pass or fail: the logs of this
 * repository are public, so no part of any key is ever printed.
 */
async function diagnoseX() {
  const v = n => (process.env[n] || '').trim();
  const notes = [];
  const shape = {
    X_API_KEY: [/^[A-Za-z0-9]{20,30}$/, 'the consumer key (about 25 letters and digits)'],
    X_API_SECRET: [/^[A-Za-z0-9]{40,60}$/, 'the consumer key secret (about 50 letters and digits)'],
    X_ACCESS_TOKEN: [/^\d+-[A-Za-z0-9]{30,60}$/, 'an access token (your account number, a hyphen, then letters and digits)'],
    X_ACCESS_TOKEN_SECRET: [/^[A-Za-z0-9]{35,60}$/, 'the access token secret (about 45 letters and digits)'],
  };
  for (const [name, [re, what]] of Object.entries(shape)) {
    if (!re.test(v(name))) notes.push(`${name} does not look like ${what}.`);
  }
  // Asks X about the consumer pair alone. The reply holds a token: never log it.
  const basic = Buffer.from(`${enc(v('X_API_KEY'))}:${enc(v('X_API_SECRET'))}`).toString('base64');
  const res = await fetch('https://api.x.com/oauth2/token', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
    body: 'grant_type=client_credentials',
  });
  notes.push(res.ok
    ? 'X accepts the consumer key and secret, so the access token or its secret is the problem.'
    : `X rejects the consumer key and secret as a pair (HTTP ${res.status}).`);
  return notes;
}

const whoX = async () => (await xRequest('GET', 'https://api.x.com/2/users/me')).body.data;
const whoLinkedIn = async () => (await linkedInRequest('https://api.linkedin.com/v2/userinfo')).body;

const publishers = {
  async x(text) {
    const { body } = await xRequest('POST', 'https://api.x.com/2/tweets', { text });
    return `https://x.com/i/status/${body.data.id}`;
  },
  async linkedin(text) {
    const me = await whoLinkedIn();
    const { headers, body } = await linkedInRequest('https://api.linkedin.com/v2/ugcPosts', {
      author: `urn:li:person:${me.sub}`,
      lifecycleState: 'PUBLISHED',
      specificContent: { 'com.linkedin.ugc.ShareContent': { shareCommentary: { text }, shareMediaCategory: 'NONE' } },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' },
    });
    return `https://www.linkedin.com/feed/update/${headers.get('x-restli-id') || body.id}`;
  },
};

function say(text) {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + '\n');
}

async function main(action) {
  if (action === 'check') {
    for (const [name, who] of [['X', async () => '@' + (await whoX()).username], ['LinkedIn', async () => (await whoLinkedIn()).name]]) {
      try { say(`- ${name}: working, signed in as ${await who()}`); } catch (e) { say(`- ${name}: not ready. ${e.message}`);
        if (name === 'X' && /HTTP 401/.test(e.message)) for (const n of await diagnoseX()) say(`  - ${n}`);
      }
    }
    say('\nNothing was posted.');
    return;
  }
  if (!publishers[action]) throw new Error(`unknown action "${action}"`);
  const drafts = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
  const { date, text } = pickDraft(drafts, action, today);
  const url = await publishers[action](text);
  drafts[date].posted = { ...drafts[date].posted, [action]: { url, at: new Date().toISOString() } };
  fs.writeFileSync(FILE, JSON.stringify(drafts, null, 1) + '\n');
  say(`Posted: ${url}\n\n\`\`\`text\n${text}\n\`\`\``);
}

if (require.main === module) {
  main(process.argv[2]).catch(err => { say(`Not posted: ${err.message}`); process.exit(1); });
}
module.exports = { START, oauthHeader, pickDraft };
