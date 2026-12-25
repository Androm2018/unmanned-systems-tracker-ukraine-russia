/**
 * Signs in to X with OAuth 2.0. X's access tokens last two hours. Each is
 * bought with a refresh token that works once and is replaced every time.
 *
 * GitHub secrets cannot be updated from a workflow, so the newest refresh
 * token is kept in x-token.enc, encrypted with a key made from X_CLIENT_SECRET.
 * The repository is public: the file is useless without that secret.
 *
 * X_REFRESH_TOKEN is only the starting point. Paste a new one into GitHub at
 * any time and it takes over from the stored one. x-connect.js does the same
 * job through X's own approval page, which can grant permission to post.
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const STORE = path.join(__dirname, 'x-token.enc');
const NEEDED = ['tweet.read', 'tweet.write', 'users.read', 'offline.access'];

const keyFrom = (secret, salt) => Buffer.from(crypto.hkdfSync('sha256', secret, salt, 'x-refresh-token', 32));
const fingerprint = (secret, seed) => crypto.createHmac('sha256', secret).update(seed).digest('hex');

function seal(data, secret) {
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyFrom(secret, salt), iv);
  const body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return Buffer.concat([salt, iv, c.getAuthTag(), body]).toString('base64') + '\n';
}

function open(text, secret) {
  const b = Buffer.from(text, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', keyFrom(secret, b.subarray(0, 16)), b.subarray(16, 28));
  d.setAuthTag(b.subarray(28, 44));
  return JSON.parse(Buffer.concat([d.update(b.subarray(44)), d.final()]).toString('utf8'));
}

/** The stored token, unless a new X_REFRESH_TOKEN has been pasted in since. */
function currentRefreshToken(seed, secret, stored) {
  if (stored) {
    try {
      const s = open(stored, secret);
      if (s.seed === fingerprint(secret, seed)) return s.token;
    } catch { /* the client secret changed: start again from the GitHub secret */ }
  }
  return seed;
}

/** Commits one file and pushes it at once. A lost refresh token would mean signing in again. */
function pushFile(file, message) {
  if (!process.env.GITHUB_ACTIONS) return;
  const git = (...a) => execFileSync('git', a, { cwd: path.join(__dirname, '..'), stdio: 'pipe' });
  git('config', 'user.name', 'github-actions[bot]');
  git('config', 'user.email', 'github-actions[bot]@users.noreply.github.com');
  git('add', file);
  git('commit', '-m', message);
  for (let i = 1; ; i++) {
    try { git('pull', '--rebase', '--autostash', 'origin', 'main'); git('push', 'origin', 'HEAD:main'); return; } catch (e) {
      if (i >= 4) throw new Error('could not save to GitHub');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000 * i);
    }
  }
}

/** Returns an access token. `save` must keep the new refresh token safe first. */
async function signIn({ id, secret, seed }, save) {
  const stored = fs.existsSync(STORE) ? fs.readFileSync(STORE, 'utf8') : null;
  const token = currentRefreshToken(seed, secret, stored);
  const origin = token === seed ? 'newly added to GitHub' : 'the same one as last time, renewed';
  const res = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST', signal: AbortSignal.timeout(30000),
    headers: {
      Authorization: `Basic ${Buffer.from(`${encodeURIComponent(id)}:${encodeURIComponent(secret)}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: token }),
  });
  const data = await res.json().catch(() => ({}));
  // Never print the reply itself: it can hold tokens, and these logs are public.
  if (!res.ok) {
    const why = {
      invalid_client: 'X does not accept X_CLIENT_ID and X_CLIENT_SECRET as a pair.',
      unauthorized_client: 'X does not accept X_CLIENT_ID and X_CLIENT_SECRET as a pair.',
      invalid_grant: 'X_REFRESH_TOKEN is wrong, used or expired. Generate a new one in the X console and update that secret.',
      invalid_request: 'X_REFRESH_TOKEN is wrong, used or expired. Generate a new one in the X console and update that secret.',
    }[data.error] || 'Check the three X secrets.';
    throw new Error(`X sign-in failed (HTTP ${res.status}). ${why}`);
  }
  if (!data.access_token || !data.refresh_token) throw new Error('X sent no refresh token. The offline.access permission is missing.');

  fs.writeFileSync(STORE, seal({ seed: fingerprint(secret, seed), token: data.refresh_token }, secret));
  await save(STORE);

  const missing = NEEDED.filter(s => !(data.scope || '').split(' ').includes(s));
  if (data.scope && missing.length) throw new Error(`the X token lacks these permissions: ${missing.join(', ')}. It has: ${data.scope}. This token is ${origin}.`);
  return data.access_token;
}

module.exports = { NEEDED, pushFile, signIn, seal, open, currentRefreshToken, fingerprint, STORE };
