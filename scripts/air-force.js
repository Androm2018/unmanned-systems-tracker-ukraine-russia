/**
 * Reads the Ukrainian Air Force's morning summary from its public Telegram
 * page. The compiled Kaggle dataset behind the Air Defence tab updates about
 * once a week, which is too slow for a daily post.
 */
const CHANNEL_URL = 'https://t.me/s/kpszsu?q=' + encodeURIComponent('подавлено');

const MONTHS = ['січня','лютого','березня','квітня','травня','червня','липня','серпня','вересня','жовтня','листопада','грудня'];

// Instrumental-case numerals, as used before "ракетами".
const WORDS = {
  'однією':1,'одною':1,'двома':2,'трьома':3,'чотирма':4,"п'ятьма":5,'шістьма':6,'сімома':7,
  'сьома':7,'вісьмома':8,"дев'ятьма":9,'десятьма':10,'одинадцятьма':11,'дванадцятьма':12,
};

function plainText(html) {
  return html
    .replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/[’ʼ`]/g, "'");
}

const pad = x => String(x).padStart(2, '0');
const clock = t => t.replace('.', ':').padStart(5, '0'); // "8.30" and "08:30" both appear
const DAY_MONTH = String.raw`(\d{1,2})\s*([а-яіїєґ]+)`;

/**
 * When the attack ran. Usually "У ніч на 22 грудня" (overnight into). After
 * long attacks and around ceasefires it is "У період з 18:00 22 грудня по
 * 14:00 23 грудня". Posts that start in the daytime are not overnight summaries.
 */
function attackWindow(text, postedAt) {
  const date = postedAt.slice(0, 10);
  const iso = (d, name) => {
    const m = MONTHS.indexOf(name.toLowerCase()) + 1;
    if (!m) return null;
    // A December date in a January post belongs to the year before.
    const year = Number(date.slice(0, 4)) - (m === 12 && date.slice(5, 7) === '01' ? 1 : 0);
    return `${year}-${pad(m)}-${pad(d)}`;
  };
  const night = text.match(new RegExp(`У ніч на\\s+${DAY_MONTH}`, 'i'));
  if (night) return iso(night[1], night[2]) === date ? { date } : null;

  // The start date is left out when both times fall on the same day.
  const span = text.match(new RegExp(`період з\\s+(\\d{1,2}[:.]\\d{2})\\s+(?:${DAY_MONTH}\\s+)?(?:по|до)\\s+(\\d{1,2}[:.]\\d{2})\\s+${DAY_MONTH}`, 'i'));
  if (!span) return null;
  const to = { day: iso(span[5], span[6]), time: clock(span[4]) };
  const from = { day: span[2] ? iso(span[2], span[3]) : to.day, time: clock(span[1]) };
  const eve = new Date(Date.parse(`${date}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
  if (!from.day || !to.day || to.day > date) return null;
  const hour = parseInt(from.time, 10);
  if (from.day === eve && hour >= 15) return { date, from, to };
  // A second report covering the day itself. Kept apart: its hours can overlap
  // the overnight one, so the two must never be added together.
  if (from.day === date && hour < 15) return { date, from, to, daytime: true };
  return null;
}

/** Parses one summary. Returns null if the post is not an overnight summary. */
function parseSummary(raw, postedAt, url) {
  const when = attackWindow(raw, postedAt);
  if (!when) return null;
  const text = raw.replace(/\([^)]*\)/g, ' '); // asides such as "(180 of them jet-powered)"

  const start = text.search(/атакува|завда(?:в|ли)/i);
  let end = text.search(/Повітряний напад/i);
  if (end < 0) end = text.search(/Станом на|За попередніми/i);
  if (start < 0 || end < start) return null;
  const attack = text.slice(start, end);
  const after = text.slice(end);
  const shot = after.search(/збито/i);
  const uav = /(\d+)\s+(?:[а-яіїєґ']+\s+){0,2}БпЛА/i;

  const launched = attack.match(uav);
  if (!launched) return null;
  const downed = shot < 0 ? null : after.slice(shot).match(uav);

  // Each mention of missiles either carries a count or does not.
  let missiles = 0, uncounted = false;
  for (const m of attack.matchAll(/ракет(ами|ою|и)?(?![а-яіїєґ'])/gi)) {
    const before = attack.slice(0, m.index).split(/[,;.:\n–—]|\s-\s/).pop().trim().split(/\s+/);
    const n = before.map(w => /^\d+$/.test(w) ? +w : WORDS[w.toLowerCase()]).find(Boolean);
    if (n) missiles += n;
    else if ((m[1] || '').toLowerCase() === 'ою') missiles += 1;
    else uncounted = true;
  }

  const out = {
    ...when, url, drones: +launched[1],
    dronesDowned: downed ? +downed[1] : null,
    missiles, missilesUncounted: uncounted,
  };
  if (out.dronesDowned !== null && out.dronesDowned > out.drones) return null;
  return out;
}

/**
 * Returns { summaries, daytime, unread }. "daytime" holds second reports. "unread" lists posts headed "shot down /
 * suppressed" that we could not parse, so that new wording gets noticed.
 */
function parseChannel(html) {
  const summaries = [], daytime = [], unread = [];
  html.split('tgme_widget_message_wrap').slice(1).forEach(block => {
    const body = block.match(/js-message_text"[^>]*>([\s\S]*?)<\/div>/);
    const time = [...block.matchAll(/datetime="([^"]+)"/g)].pop();
    const post = block.match(/data-post="([^"]+)"/);
    if (!body || !time || !post) return;
    const text = plainText(body[1]), url = `https://t.me/${post[1]}`;
    const s = parseSummary(text, time[1], url);
    if (s) (s.daytime ? daytime : summaries).push({ ...s, posted: time[1] });
    else if (/ЗБИТО\s*\/\s*ПОДАВЛЕНО/.test(text)) unread.push({ date: time[1].slice(0, 10), url });
  });
  // Later posts for the same date replace earlier ones.
  const tidy = list => list.sort((a, b) => a.posted.localeCompare(b.posted)).map(({ posted, ...s }) => s);
  return { summaries: tidy(summaries), daytime: tidy(daytime), unread };
}

async function fetchSummaries() {
  const res = await fetch(CHANNEL_URL, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Air Force channel returned HTTP ${res.status}`);
  return parseChannel(await res.text());
}

module.exports = { fetchSummaries, parseChannel, parseSummary };
