/**
 * Stores official month totals from the USF killboard in
 * data/killboard-monthly.json. The website's UAV figures are built from it.
 *
 * Uses the site's own month view, not a sum of our daily scrapes, so a missed
 * day cannot cause a shortfall. Each run re-reads the last three finished
 * months, because USF revises figures. Changes are listed under "revisions".
 *
 * node monthly-killboard.js         last three finished months
 * node monthly-killboard.js --all   every finished month since January 2026
 */
const fs = require('fs');
const path = require('path');
const { scrapePeriod, kyivYesterday } = require('./usf-killboard');

const DATA = path.join(__dirname, '..', 'data');
const FILE = path.join(DATA, 'killboard-monthly.json');
const FIRST = '2026-01'; // the site offers 2025 only as one total
const FIELDS = ['hit', 'destroyed', 'strike', 'recon', 'personnel', 'killed', 'wounded'];

function prevMonth(ym) {
  const [y, m] = ym.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Finished months, newest first. Assumes the run is after day 1 of a month. */
function finishedMonths(yesterday, count = Infinity) {
  const out = [];
  for (let m = prevMonth(yesterday.slice(0, 7)); m >= FIRST && out.length < count; m = prevMonth(m)) out.push(m);
  return out;
}

/**
 * The site's month links carry no year, so make sure we read the right month.
 * Returns a reason to reject the reading, or null.
 */
function suspicious(month, now, stored, daily) {
  const before = stored.months[month];
  if (before) {
    const f = FIELDS.find(k => Math.abs(now[k] - before[k]) > before[k] * 0.1);
    if (f) return `${f} moved from ${before[f]} to ${now[f]}, over 10%`;
  }
  const twin = Object.keys(stored.months).find(m => m !== month && FIELDS.every(k => stored.months[m][k] === now[k]));
  if (twin) return `identical to ${twin}`;
  const seen = Object.values(daily).filter(d => d.date.startsWith(month)).reduce((s, d) => s + d.hit, 0);
  if (seen > now.hit * 1.02) return `our daily scrapes already total ${seen}, month view says ${now.hit}`;
  return null;
}

async function main() {
  const store = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8'))
    : { updated: null, base2025: null, months: {}, revisions: [] };
  const dailyFile = path.join(DATA, 'daily.json');
  const daily = fs.existsSync(dailyFile) ? JSON.parse(fs.readFileSync(dailyFile, 'utf8')).usf : {};
  const yesterday = kyivYesterday();
  const today = new Date(Date.parse(`${yesterday}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);
  const months = finishedMonths(yesterday, process.argv.includes('--all') ? Infinity : 3);
  const problems = [];

  const record = (label, before, now) => {
    if (!before) return;
    for (const k of FIELDS) {
      if (before[k] !== now[k]) store.revisions.push({ period: label, field: k, from: before[k], to: now[k], seen: today });
    }
  };

  if (!store.base2025) store.base2025 = { ...(await scrapePeriod('yearly_2025')), checked: today };

  for (const month of months) {
    try {
      const now = await scrapePeriod(`monthly_${Number(month.slice(5))}`);
      const why = suspicious(month, now, store, daily);
      if (why) throw new Error(why);
      record(month, store.months[month], now);
      store.months[month] = { ...now, firstSeen: store.months[month]?.firstSeen || today, checked: today };
      console.log(`${month}: ${now.hit} hit, ${now.strike} strike missions`);
    } catch (err) {
      problems.push(`${month}: ${err.message}`);
    }
  }

  if (problems.length < months.length) store.updated = today;
  store.months = Object.fromEntries(Object.entries(store.months).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');

  if (problems.length) {
    console.error('Problems (stored figures kept):\n' + problems.join('\n'));
    process.exitCode = 1; // GitHub emails the owner about failed runs
  }
}

if (require.main === module) main().catch(err => { console.error('Fatal error:', err); process.exit(1); });
module.exports = { finishedMonths, suspicious };
