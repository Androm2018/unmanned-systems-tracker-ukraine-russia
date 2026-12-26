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
const { draftX, draftQuietX, draftLinkedIn, xLength, shift } = require('./draft-posts');

const FILE = path.join(__dirname, '..', 'data', 'daily.json');
const DRAFTS = path.join(__dirname, '..', 'data', 'drafts.json'); // read by publish-post.js
const PUBLISH = 'https://github.com/Androm2018/unmanned-systems-tracker-ukraine-russia/actions/workflows/publish-post.yml';
const sorted = o => Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

const START = require('./publish-post').START;

async function main() {
  // GitHub often runs jobs hours late. Just after midnight in Kyiv there is
  // nothing to report yet, and the killboard day has only just closed.
  const kyivHour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Kyiv', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  if (kyivHour < 7) return console.log('Too early in Kyiv. Nothing to do.');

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
    const { summaries, daytime, unread } = await fetchSummaries();
    for (const s of summaries) store.airForce[s.date] = s;
    store.daytime = store.daytime || {};
    for (const s of daytime) {
      // A later post with the same start is an update. A different start is a
      // second attack, which one line cannot describe.
      const other = daytime.find(o => o.date === s.date && o.from.time !== s.from.time);
      if (other && s.date === today) failures.push(`More than one daytime attack reported today, please check: ${s.url}`);
      store.daytime[s.date] = s;
    }
    for (const p of unread.filter(p => p.date === today)) failures.push(`Air Force post not understood, please check it: ${p.url}`);
  } catch (err) { failures.push(`Air Force channel: ${err.message}`); }

  const report = [`# Drafts for ${today}`, ''];
  const a = store.airForce[today], u = store.usf[usfDay], daytime = store.daytime?.[usfDay];

  if (drafts[today]) {
    // Never rewritten: what you review is exactly what gets posted.
    report.push('Drafted earlier today:', '', '```text', drafts[today].x, '```', '', `Publish: ${PUBLISH}`);
  } else if (!a && u && kyivHour >= 18 && !failures.length) {
    // By evening, no summary means there is none. Say so, and post Ukraine's side.
    const x = draftQuietX(today, u, daytime);
    drafts[today] = { x };
    report.push('No Air Force summary today, so this covers the killboard only.', '',
      `## X (${xLength(x)}/280)`, '', '```text', x, '```', '', `Happy with it? Publish: ${PUBLISH}`);
  } else if (!a || !u) {
    if (!a) report.push('- No Air Force overnight summary yet. It is often late after a large attack.');
    if (!u) report.push('- No complete killboard for yesterday.');
    report.push('', 'No draft written. The next run will try again.');
  } else {
    const x = draftX(a, u, daytime);
    drafts[today] = { x };
    report.push(`## X (${xLength(x)}/280)`, '', '```text', x, '```', '');
    report.push(`Check against: ${a.url} and https://sbs-group.army/en/subdivision/usf_grouping/?period=prev_day`);
    if (daytime) report.push(`Daytime attack: ${daytime.url}`);
    report.push('', `Happy with it? Publish: ${PUBLISH}`);
  }
  // Weekly, on Mondays, once that day's X draft exists.
  if (drafts[today] && !drafts[today].linkedin && new Date(`${today}T12:00:00Z`).getUTCDay() === 1) {
    const li = draftLinkedIn(store, today);
    if (li) drafts[today].linkedin = li;
    report.push('', '## LinkedIn (weekly)', '', ...(li ? ['```text', li, '```'] : ['Skipped: not enough complete days on file.']));
  }
  if (today < START) report.push('', `Trial run. The publish button is locked until ${START}.`);
  const later = store.daytime?.[today];
  if (later) report.push('', `Daytime attack reported today, for tomorrow's post: ${later.drones} drones between ${later.from.time} and ${later.to.time}, ${later.dronesDowned ?? 'an unknown number'} stopped. ${later.url}`);
  if (failures.length) report.push('', '## Problems', '', ...failures.map(f => `- ${f}`));

  const alerted = store.alerted?.date === today ? store.alerted.problems : [];
  const fresh = failures.filter(f => !alerted.includes(f));
  if (failures.length) store.alerted = { date: today, problems: [...alerted, ...fresh] };
  else delete store.alerted;

  store.usf = sorted(store.usf);
  store.airForce = sorted(store.airForce);
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');

  fs.writeFileSync(DRAFTS, JSON.stringify(drafts, null, 1) + '\n');

  const text = report.join('\n') + '\n';
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  if (fresh.length) process.exitCode = 1; // GitHub emails the owner, once per problem per day
}

main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
