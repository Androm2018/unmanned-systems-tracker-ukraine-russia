/**
 * Publishes a reviewed draft from data/drafts.json. Runs only from the
 * "Publish a reviewed post" button; nothing schedules it.
 *
 * node publish-post.js check      tests the keys, posts nothing
 * node publish-post.js x          posts today's X draft
 * node publish-post.js linkedin   posts the latest weekly LinkedIn draft
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { signIn } = require('./x-auth');

const FILE = path.join(__dirname, '..', 'data', 'drafts.json');
const START = '2027-01-04'; // no posts before this date
const MAX_AGE_DAYS = { x: 0, linkedin: 2 };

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
    401: name === 'LinkedIn' ? 'The token is wrong or has expired (they last about 60 days). Generate a new one.' : 'X did not accept the sign-in.',
    402: 'The X account needs more API credit.',
    403: name === 'X' ? 'Usually the app is not allowed to post. Check its permissions, then generate a new refresh token.' : 'Usually the "Share on LinkedIn" product or the w_member_social scope is missing.',
  }[res.status] || '';
  throw new Error(`${name} said HTTP ${res.status}. ${hint}\n${body.slice(0, 400)}`);
}

/** Pushes the new refresh token straight away. If it were lost, the next run could not sign in. */
function saveToken(file) {
  if (!process.env.GITHUB_ACTIONS) return;
  const git = (...a) => execFileSync('git', a, { cwd: path.join(__dirname, '..'), stdio: 'pipe' });
  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', 'github-actions[bot]@users.noreply.github.com');
  git('add', file);
  git('commit', '-m', 'Renew X sign-in');
  for (let i = 1; ; i++) {
    try { git('pull', '--rebase', '--autostash', 'origin', 'main'); git('push', 'origin', 'HEAD:main'); return; } catch (e) {
      if (i >= 4) throw new Error('could not save the renewed X sign-in to GitHub');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000 * i);
    }
  }
}

let xToken; // one sign-in per run
async function xRequest(method, url, body) {
  if (!xToken) {
    const [id, secret, seed] = env(['X_CLIENT_ID', 'X_CLIENT_SECRET', 'X_REFRESH_TOKEN']);
    xToken = await signIn({ id, secret, seed }, saveToken);
  }
  return call('X', url, {
    method, headers: { Authorization: `Bearer ${xToken}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body),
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
      try { say(`- ${name}: working, signed in as ${await who()}`); } catch (e) { say(`- ${name}: not ready. ${e.message}`); }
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
module.exports = { START, pickDraft };
