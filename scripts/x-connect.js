/**
 * Connects the posting bot to X through X's approval page.
 *
 * X's approval code lasts 30 seconds, too short to start a workflow. So this
 * runs first and waits. The page /connect-x/ sends the owner to X, and brings
 * the code back as a GitHub issue, which this picks up and closes.
 *
 * The issue is public but harmless: the code works once, for 30 seconds, and
 * only with the client secret and the verifier, which never leave this job.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { NEEDED, STORE, seal, fingerprint, pushFile } = require('./x-auth');

const FILE = path.join(__dirname, '..', 'data', 'x-connect.json');
const SITE = 'https://unmannedsystemstracker.com';
const WAIT_MS = Number(process.env.WAIT_MINUTES || 340) * 60000;
const POLL_MS = Number(process.env.POLL_MS || 4000); // GitHub allows 1,000 calls an hour

const makeVerifier = (secret, run) => crypto.createHmac('sha256', secret).update(`x-connect:${run}`).digest('base64url');
const challengeOf = verifier => crypto.createHash('sha256').update(verifier).digest('base64url');

/** Finds an approval among the owner's open issues. */
function findApproval(issues, state, owner) {
  for (const i of issues) {
    if (i.title !== 'x-connect' || i.pull_request || i.user?.login?.toLowerCase() !== owner.toLowerCase()) continue;
    const code = (i.body || '').match(/code: ([A-Za-z0-9_\-:.=%]+)/), st = (i.body || '').match(/state: (ustx-\d+)(-slash)?/);
    if (code && st && st[1] === state) return { number: i.number, code: code[1], redirect: SITE + (st[2] ? '/' : '') };
  }
  return null;
}

async function main() {
  const v = n => (process.env[n] || '').trim();
  const [id, secret, seed, run, repo, owner] = ['X_CLIENT_ID', 'X_CLIENT_SECRET', 'X_REFRESH_TOKEN', 'GITHUB_RUN_ID', 'GITHUB_REPOSITORY', 'GITHUB_REPOSITORY_OWNER'].map(v);
  if (!id || !secret || !seed) throw new Error('X_CLIENT_ID, X_CLIENT_SECRET and X_REFRESH_TOKEN must be saved as GitHub secrets first');
  const verifier = makeVerifier(secret, run), state = `ustx-${run}`;
  const until = Date.now() + WAIT_MS;
  fs.writeFileSync(FILE, JSON.stringify({ state, challenge: challengeOf(verifier), until: new Date(until).toISOString() }, null, 1) + '\n');
  await pushFile(FILE, 'Ready to connect X');
  console.log('Waiting for the owner to approve at ' + SITE + '/connect-x/');

  const gh = (p, o = {}) => fetch(`https://api.github.com/repos/${repo}${p}`, {
    ...o, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${v('GITHUB_TOKEN')}`, Accept: 'application/vnd.github+json', ...o.headers },
  });
  const finish = async (number, message) => {
    await gh(`/issues/${number}/comments`, { method: 'POST', body: JSON.stringify({ body: message }) });
    await gh(`/issues/${number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', body: 'Used. Nothing to do here.' }) });
  };

  let etag = '';
  while (Date.now() < until) {
    await new Promise(r => setTimeout(r, POLL_MS));
    let found = null;
    try {
      const res = await gh(`/issues?state=open&creator=${owner}&sort=created&direction=desc&per_page=10`, { headers: etag ? { 'If-None-Match': etag } : {} });
      if (res.status !== 200) continue; // 304 means nothing new
      etag = res.headers.get('etag') || '';
      found = findApproval(await res.json(), state, owner);
    } catch { continue; }
    if (!found) continue;

    const res = await fetch('https://api.x.com/2/oauth2/token', {
      method: 'POST', signal: AbortSignal.timeout(20000),
      headers: {
        Authorization: `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: found.code, redirect_uri: found.redirect, code_verifier: verifier }),
    });
    const data = await res.json().catch(() => ({})); // never printed: it holds tokens
    if (!res.ok || !data.refresh_token) {
      console.log(`X did not accept the code (HTTP ${res.status}, ${data.error || 'no refresh token'}).`);
      await finish(found.number, `X did not accept that approval (${data.error || 'no refresh token'}). It has probably passed X's 30-second limit. Please [try again](${SITE}/connect-x/).`);
      etag = '';
      continue;
    }
    fs.writeFileSync(STORE, seal({ seed: fingerprint(secret, seed), token: data.refresh_token }, secret));
    await pushFile(STORE, 'Connect X');
    const missing = NEEDED.filter(s => !(data.scope || '').split(' ').includes(s));
    const me = await fetch('https://api.x.com/2/users/me', { headers: { Authorization: `Bearer ${data.access_token}` }, signal: AbortSignal.timeout(20000) })
      .then(r => r.json()).then(r => r.data?.username).catch(() => null);
    const message = missing.length ? `X connected, but without these permissions: ${missing.join(', ')}.`
      : `Connected to X as @${me || 'unknown'}, with permission to post. Nothing was posted.`;
    console.log(message);
    await finish(found.number, message);
    return;
  }
  console.log('Nobody approved in time. Run this again when you are ready.');
}

if (require.main === module) main().catch(err => { console.error(`Not connected: ${err.message}`); process.exit(1); });
module.exports = { makeVerifier, challengeOf, findApproval };
