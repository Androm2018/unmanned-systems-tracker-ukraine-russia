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

/** Parses one summary. Returns null if the post is not an overnight summary. */
function parseSummary(text, postedAt, url) {
  const when = text.match(/У ніч на\s+(\d{1,2})\s*([а-яіїєґ]+)/i);
  if (!when) return null;
  const month = MONTHS.indexOf(when[2].toLowerCase()) + 1;
  if (!month) return null;
  const date = `${postedAt.slice(0, 4)}-${String(month).padStart(2, '0')}-${when[1].padStart(2, '0')}`;
  // The summary is posted the same morning. Anything else is a misread.
  if (date !== postedAt.slice(0, 10)) return null;

  const attack = text.slice(text.search(/атакува/i)).split(/Повітряний напад/i)[0];
  const result = text.split(/За попередніми даними/i)[1] || '';
  const uav = /(\d+)\s+(?:[а-яіїєґ']+\s+){0,2}БпЛА/i;

  const launched = attack.match(uav);
  if (!launched) return null;
  const downed = result.match(uav);

  // Missiles: each mention of "ракетами/ракетою" either carries a count or not.
  let missiles = 0, uncounted = false;
  for (const m of attack.matchAll(/ракет(ами|ою)/gi)) {
    const before = attack.slice(0, m.index).split(/[,;.:\n–—]|\s-\s/).pop().trim().split(/\s+/);
    const n = before.map(w => /^\d+$/.test(w) ? +w : WORDS[w.toLowerCase()]).find(Boolean);
    if (n) missiles += n;
    else if (m[1].toLowerCase() === 'ою') missiles += 1;
    else uncounted = true;
  }

  const out = {
    date, url, drones: +launched[1],
    dronesDowned: downed ? +downed[1] : null,
    missiles, missilesUncounted: uncounted,
  };
  if (out.dronesDowned !== null && out.dronesDowned > out.drones) return null;
  return out;
}

function parseChannel(html) {
  return html.split('tgme_widget_message_wrap').slice(1).map(block => {
    const body = block.match(/js-message_text"[^>]*>([\s\S]*?)<\/div>/);
    const time = [...block.matchAll(/datetime="([^"]+)"/g)].pop();
    const post = block.match(/data-post="([^"]+)"/);
    return body && time && post
      ? parseSummary(plainText(body[1]), time[1], `https://t.me/${post[1]}`) : null;
  }).filter(Boolean);
}

async function fetchSummaries() {
  const res = await fetch(CHANNEL_URL, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Air Force channel returned HTTP ${res.status}`);
  return parseChannel(await res.text());
}

module.exports = { fetchSummaries, parseChannel, parseSummary };
