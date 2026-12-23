/**
 * Stores monthly territorial change in data/territory-monthly.json.
 *
 * Source: visua.no (CC BY 4.0), which compares DeepState's month-end maps.
 * We do not call DeepState's own API: its licence asks for prior approval in
 * some cases. Credit both DeepState and visua.no wherever this is shown.
 */
const fs = require('fs');
const path = require('path');

const URL_CSV = 'https://visua.no/data/deepstate-gross-flows.csv';
const FILE = path.join(__dirname, '..', 'data', 'territory-monthly.json');
const FIRST = '2024-01';
const MAX_REVISION = 50; // km². A bigger change is held back for a human to check.

function parseCsv(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  if (head.trim() !== 'month,gained_km2,lost_km2') throw new Error(`unexpected columns: ${head}`);
  const out = {};
  for (const line of lines) {
    const [month, g, l] = line.split(',');
    const gained = Number(g), lost = Number(l);
    if (!/^\d{4}-\d{2}$/.test(month) || g === '' || l === '' || !(gained >= 0) || !(lost <= 0) || gained > 5000 || lost < -5000) {
      throw new Error(`bad row: ${line}`);
    }
    if (month >= FIRST) out[month] = { gained, retaken: -lost, net: Math.round((gained + lost) * 100) / 100 };
  }
  return out;
}

/** Months must run without gaps: a missing one would silently shift the total. */
function checkComplete(months) {
  const keys = Object.keys(months).sort();
  if (keys[0] !== FIRST) throw new Error(`series starts at ${keys[0]}`);
  keys.forEach((k, i) => {
    const d = new Date(Date.UTC(2024, i, 15)).toISOString().slice(0, 7);
    if (k !== d) throw new Error(`month ${d} is missing`);
  });
}

function merge(store, fresh, today) {
  const held = [];
  for (const [m, now] of Object.entries(fresh)) {
    const old = store.months[m];
    if (old && old.net !== now.net) {
      if (Math.abs(old.net - now.net) > MAX_REVISION) { held.push(`${m}: ${old.net} to ${now.net} km²`); continue; }
      store.revisions.push({ month: m, from: old.net, to: now.net, seen: today });
    }
    store.months[m] = now;
  }
  const lost = Object.keys(store.months).filter(m => !fresh[m]);
  if (lost.length) held.push(`missing from the source: ${lost.join(', ')}`);
  return held;
}

async function main() {
  const res = await fetch(URL_CSV, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`visua.no returned HTTP ${res.status}`);
  const fresh = parseCsv(await res.text());
  checkComplete(fresh);

  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const store = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8'))
    : { source: 'DeepState Map, processed by visua.no (CC BY 4.0)', updated: null, months: {}, revisions: [] };
  const held = merge(store, fresh, today);
  store.updated = today;
  store.months = Object.fromEntries(Object.entries(store.months).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(FILE, JSON.stringify(store, null, 1) + '\n');

  const newest = Object.keys(store.months).pop();
  const expected = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15)).toISOString().slice(0, 7);
  console.log(`Newest month: ${newest}, net ${store.months[newest].net} km²`);
  if (newest < expected && now.getUTCDate() >= 20) held.push(`${expected} has still not been published`);
  if (held.length) {
    console.error('Needs a look:\n' + held.join('\n'));
    process.exitCode = 1; // GitHub emails the owner about failed runs
  }
}

if (require.main === module) main().catch(err => { console.error('Fatal error:', err.message); process.exit(1); });
module.exports = { parseCsv, checkComplete, merge };
