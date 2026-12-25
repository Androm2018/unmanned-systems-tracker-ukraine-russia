/**
 * USF Pidrakhuyka reader, shared by scrape-usf.js, daily-summary.js and
 * monthly-killboard.js.
 *
 * For daily figures, read the PREVIOUS day, not the current one. The default page shows the day
 * in progress, so a morning scrape of it records only a few hours of activity.
 *
 * The numbers count up from zero when the page loads. We therefore wait until
 * they stop changing, then check that the categories add up to the headline
 * totals. If they do not, we throw: no data is better than wrong data.
 */
const { chromium } = require('@playwright/test');

const BASE_URL = 'https://sbs-group.army/en/subdivision/usf_grouping';

// Labels have changed before ("damaged targets" became "targets hit" and
// "strike flights" became "strike missions"), so accept both.
const HEADLINES = {
  hit:       /^(targets hit|damaged targets)/i,
  destroyed: /^incl\. destroyed/i,
  strike:    /^strike (missions|flights)/i,
  recon:     /^recon (missions|flights)/i,
  personnel: /^enemy personnel/i,
  killed:    /^(incl\. |including )?killed/i,
  wounded:   /^(incl\. |including )?wounded/i,
};

/** Yesterday's date in Kyiv, as YYYY-MM-DD. */
function kyivYesterday(now = new Date()) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(now);
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** "1 779" -> 1779. Returns null for anything that is not a plain number. */
function toNumber(text) {
  const t = String(text).replace(/[\s\u00a0\u202f]/g, '');
  return /^\d+$/.test(t) ? parseInt(t, 10) : null;
}

/** Turns raw page text into figures. Kept free of browser code for testing. */
function parseKillboard({ spans, rows }) {
  const out = {};
  for (const [key, re] of Object.entries(HEADLINES)) {
    // On the page the number sits immediately before its label.
    const i = spans.findIndex((t, n) => n > 0 && re.test(t) && toNumber(spans[n - 1]) !== null);
    out[key] = i > 0 ? toNumber(spans[i - 1]) : null;
  }
  out.categories = rows
    .map(([name, hit, destroyed]) => ({
      name: name.trim(),
      hit: toNumber(hit),
      destroyed: toNumber(destroyed),
    }))
    .filter(c => c.name && c.hit !== null && c.destroyed !== null)
    // The page holds a mobile and a desktop copy of the table. Keep one.
    .filter((c, i, all) => all.findIndex(x => x.name === c.name) === i);
  return out;
}

/** Returns a list of problems. Empty means the figures are safe to use. */
function validate(d) {
  const problems = [];
  for (const key of Object.keys(HEADLINES)) {
    if (d[key] === null || d[key] === undefined) problems.push(`headline "${key}" not found`);
  }
  if (d.categories.length < 20) problems.push(`only ${d.categories.length} categories found`);
  if (problems.length) return problems;

  // A ceasefire day really can show no strikes (24 December 2026 did). It still
  // shows reconnaissance, which tells it apart from a page that has not loaded.
  if (d.recon === 0) problems.push('zero recon missions, so the page has probably not loaded');
  if (d.strike === 0 && d.hit > 0) problems.push('targets hit but zero strike missions');
  if (d.destroyed > d.hit) problems.push('more destroyed than hit');
  if (d.killed + d.wounded !== d.personnel) problems.push('killed + wounded does not equal personnel');
  for (const key of ['hit', 'destroyed']) {
    const sum = d.categories.reduce((s, c) => s + c[key], 0);
    // Small tolerance: the site withholds the "Strategic infrastructure" count.
    if (Math.abs(sum - d[key]) > Math.max(5, d[key] * 0.01)) {
      problems.push(`categories sum to ${sum} ${key}, headline says ${d[key]}`);
    }
  }
  return problems;
}

function readPage() {
  // First text node only, which leaves out badges such as "PPOpad".
  const firstText = el => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const t = walk.currentNode.textContent.trim();
      if (t) return t;
    }
    return '';
  };
  const isNum = t => /^[\d\s\u00a0\u202f]+$/.test(t);
  const spans = [...document.querySelectorAll('span')]
    .map(s => (s.innerText || '').trim()).filter(Boolean);
  // A category row is a three-column grid: name, hit, incl. destroyed.
  const rows = [...document.querySelectorAll('div')]
    .filter(d => d.children.length === 3 && !/^\d/.test((d.children[0].innerText || '').trim()))
    .map(d => [firstText(d.children[0]), ...[...d.children].slice(1).map(c => (c.innerText || '').trim())])
    .filter(([name, a, b]) => name && isNum(a) && isNum(b));
  return { spans, rows };
}

async function attempt(period) {
  const browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });
  try {
    const page = await browser.newPage({
      locale: 'en-US', timezoneId: 'Europe/Kyiv', viewport: { width: 1280, height: 900 },
    });
    await page.goto(`${BASE_URL}/?period=${period}`, { waitUntil: 'domcontentloaded', timeout: 60000 });

    // Settled = valid, and identical across three reads two seconds apart.
    let last = '', same = 0, problems = ['page never settled'];
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(2000);
      const data = parseKillboard(await page.evaluate(readPage));
      const now = JSON.stringify(data);
      same = now === last ? same + 1 : 0;
      last = now;
      problems = validate(data);
      // Zero strikes could also be a counter that has not started, so wait longer.
      const needed = data.strike === 0 || data.hit === 0 ? 6 : 2;
      if (same >= needed && !problems.length) {
        if (!page.url().includes(`period=${period}`)) throw new Error(`site left the ${period} view: ${page.url()}`);
        return data;
      }
    }
    throw new Error(`killboard failed checks: ${problems.join('; ')}`);
  } finally {
    await browser.close();
  }
}

/** Reads one view of the killboard, such as "monthly_11" or "yearly_2025". */
async function scrapePeriod(period, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      return await attempt(period);
    } catch (err) {
      console.error(`Killboard ${period}, attempt ${i} failed: ${err.message}`);
      if (i >= tries) throw err;
      await new Promise(r => setTimeout(r, 5000 * i));
    }
  }
}

async function scrapePreviousDay() {
  const date = kyivYesterday();
  const data = await scrapePeriod('prev_day');
  if (kyivYesterday() !== date) throw new Error('midnight passed in Kyiv during the scrape');
  return { date, ...data };
}

module.exports = { BASE_URL, scrapePeriod, scrapePreviousDay, parseKillboard, validate, kyivYesterday, toNumber };
