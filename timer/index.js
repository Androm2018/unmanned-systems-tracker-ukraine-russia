/**
 * Starts the tracker's "Daily summary and post drafts" job on time.
 * GitHub's own timer runs hours late and skips runs. This publishes nothing.
 */
const URL = 'https://api.github.com/repos/Androm2018/unmanned-systems-tracker-ukraine-russia/actions/workflows/daily-summary.yml/dispatches';

export default {
  async scheduled(event, env) {
    let problem = '';
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise(r => setTimeout(r, 5000 * i));
      try {
        const res = await fetch(URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${(env.GITHUB_TOKEN || '').trim()}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'ust-timer',
          },
          body: JSON.stringify({ ref: 'main' }),
        });
        if (res.ok) return console.log('Draft job started');
        problem = `GitHub said HTTP ${res.status}`;
        // A bad key will not fix itself, so do not retry it.
        if (res.status < 500 && res.status !== 429) break;
      } catch (e) { problem = e.message; }
    }
    throw new Error(`Draft job not started: ${problem}. If it is 401, 403 or 404, GITHUB_TOKEN is wrong or has expired.`);
  },
};
