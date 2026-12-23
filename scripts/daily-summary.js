/**
 * Collects the latest completed day from both sources, stores it in
 * data/daily.json for the website, and drafts posts for review.
 *
 * Safe to run several times a day. The Air Force summary is late on the
 * heaviest nights, so the workflow retries and drafts once both are in.
 */
const fs = require('fs');
const path = require('path');
const { scrapePreviousDay, kyivYesterday } = require('./usf-killboard');
const { fetchSummaries } = require('./air-force');
const { draftX, draftLinkedIn, xLength, shift } = require('./draft-posts');

const FILE = path.join(__dirname, '..', 'data', 'daily.json');
const DRAFTS = path.join(__dirname, '..', 'data', 'drafts.json'); // read by publish-post.js
const PUBLISH = 'https://github.com/Androm2018/unmanned-systems-tracker-ukraine-russia/actions/workflows/publish-post.yml';
const sorted = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

async function main() {
  const store = fs.existsSync(FILE)
    ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { usf: {}, airForce: {} };
  delete store.drafted; // replaced by drafts.json
  const drafts = fs.existsSync(DRAFTS) ? JSON.parse(fs.readFileSync(DRAFTS, 'utf8')) : {};
  const usfDay = kyivYesterday();
  const today = shift(usfDay, 1);
  const failures = [];

  try {
    // Refreshed on every run: USF adjusts figures for up to 24 hours.
    const d = await scrapePreviousDay();
    store.usf[d.date] = d;
  } catch (err) { failures.push(`USF killboard: ${err.message}`); }

  try {
    for (const s of await fetchSummaries()) store.airForce[s.date] = s;
  } catch (err) { failures.push(`Air Force channel: ${err.message}`); }

  const report = [`# Drafts for ${today}`, ''];
  const a = store.airForce[today], u = store.usf[usfDay];

  if (drafts[today]) {
    // Never rewritten: what you review is exactly what gets posted.
    report.push('Drafted earlier today:', '', '```text', drafts[today].x, '```', '', `Publish: ${PUBLISH}`);
  } else if (!a || !u) {
    if (!a) report.push('- No Air Force overnight summary yet. It is often late after a large attack.');
    if (!u) report.push('- No complete killboard for yesterday.');
    report.push('', 'No draft written. The next run will try again.');
  } else {
    const x = draftX(a, u);
    drafts[today] = { x };
    report.push(`## X (${xLength(x)}/280)`, '', '```text', x, '```', '');
    if (new Date(`${today}T12:00:00Z`).getUTCDay() === 1) {
      const li = draftLinkedIn(store, today);
      if (li) drafts[today].linkedin = li;
      report.push('## LinkedIn (weekly)', '',
        ...(li ? ['```text', li, '```'] : ['Skipped: fewer than seven complete days on file.']), '');
    }
    report.push(`Check against: ${a.url} and https://sbs-group.army/en/subdivision/usf_grouping/?period=prev_day`);
    report.push('', `Happy with it? Publish: ${PUBLISH}`);
  }
  if (failures.length) report.push('', '## Problems', '', ...failures.map(f => `- ${f}`));

  store.usf = sorted(store.usf);
  store.airForce = sorted(store.airForce);
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');

  fs.writeFileSync(DRAFTS, JSON.stringify(drafts, null, 1) + '\n');

  const text = report.join('\n') + '\n';
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (failures.length === 2) process.exitCode = 1;
}

main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
