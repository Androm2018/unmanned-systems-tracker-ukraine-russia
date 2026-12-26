/**
 * Writes the X and LinkedIn drafts. Nothing here publishes anything.
 * House style: British English, no em dashes, figures attributed as claims.
 */
const SITE   = 'https://unmannedsystemstracker.com';
const DONATE = 'https://u24.gov.ua';

const n = x => x.toLocaleString('en-GB');
const day = iso => new Date(`${iso}T12:00:00Z`)
  .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const shift = (iso, days) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const clock = p => `${p.time} on ${day(p.day)}`;
/** "overnight into 22 December", or the exact hours when the Air Force gives them. */
const when = a => {
  if (!a.from) return `overnight into ${day(a.date)}`;
  if (a.from.day === a.to.day) return `between ${a.from.time} and ${clock(a.to)}`;
  const at = p => Date.parse(`${p.day}T${p.time.padStart(5, '0')}:00Z`);
  const hours = Math.round((at(a.to) - at(a.from)) / 36e4) / 10;
  return `in the ${hours} hours to ${clock(a.to)}`;
};
const capital = s => s[0].toUpperCase() + s.slice(1);

/** X counts every link as 23 characters. */
const xLength = text => [...text.replace(/https?:\/\/\S+/g, 'x'.repeat(23))].length;

function missilePhrase(a) {
  if (a.missiles && a.missilesUncounted) return ` and at least ${n(a.missiles)} missiles`;
  if (a.missiles) return ` and ${n(a.missiles)} ${a.missiles === 1 ? 'missile' : 'missiles'}`;
  if (a.missilesUncounted) return ' and an undisclosed number of missiles';
  return '';
}

/** The Ukrainian half of the post, four ways. */
function replies(u) {
  if (u.strike === 0) {
    const text = `Ukraine's drone forces reported no strike missions on ${day(u.date)}, and ${n(u.recon)} reconnaissance missions.`;
    return [text, text, text, text];
  }
  // Targets hit per strike mission. One mission can hit more than one target,
  // so this is a ratio, not the share of missions that succeeded.
  const rate = `Hit rate: ${Math.round((u.hit / u.strike) * 100)}%.`;
  return [
    `On ${day(u.date)}, Ukraine's drone forces reported ${n(u.strike)} strike missions and ${n(u.hit)} targets hit. ${rate}`,
    `Ukraine's drone forces reported ${n(u.hit)} targets hit on ${day(u.date)}, from ${n(u.strike)} strike missions. ${rate}`,
    `Ukraine's drone forces flew ${n(u.strike)} strike missions on ${day(u.date)}, by their count. Targets hit: ${n(u.hit)}. ${rate}`,
    `By their count, Ukraine's drone forces hit ${n(u.hit)} targets in ${n(u.strike)} strike missions on ${day(u.date)}. ${rate}`,
  ];
}

/**
 * The Air Force sometimes reports a daytime attack separately. It gets its own
 * line and is never added to the overnight figure: the hours can overlap.
 */
function daytimeLine(d) {
  if (!d) return '';
  const stopped = d.dronesDowned === null ? '' : `, ${n(d.dronesDowned)} ${d.missiles || d.missilesUncounted ? 'drones ' : ''}stopped`;
  return `Daytime attack on ${day(d.date)}: ${n(d.drones)} drones${tight(missilePhrase(d))}${stopped}.\n\n`;
}
const tight = m => m.replace(/at least ([\d,]+)/, '$1+').replace('an undisclosed number of missiles', 'missiles (number not given)');

function compactLine(label, x, withStopped) {
  const arms = missilePhrase(x);
  const down = withStopped && x.dronesDowned !== null ? `, ${n(x.dronesDowned)} ${arms ? 'drones ' : ''}stopped` : '';
  return `${label}: ${n(x.drones)} drones${tight(arms).replace(' (number not given)', '')}${down}.`;
}

/** Shortest post that still carries the night, the daytime attack and Ukraine's side. */
function compact(night, u, daytime) {
  // "That day" is the daytime attack's date, named in the line above it.
  const ours = u.strike === 0
    ? `Ukraine's drone forces that day: no strike missions, ${n(u.recon)} recon missions.`
    : `Ukraine's drone forces that day: ${n(u.strike)} strike missions, ${n(u.hit)} targets hit. Hit rate: ${Math.round((u.hit / u.strike) * 100)}%.`;
  // Interception counts go only if nothing else will make it fit.
  for (const withStopped of [true, false]) {
    const text = [night(withStopped), compactLine(`Daytime, ${day(daytime.date)}`, daytime, withStopped), ours, `${SITE}\nDonate: ${DONATE}`].join('\n\n');
    if (xLength(text) <= 280) return text;
  }
  throw new Error('X draft is over 280 characters');
}

/** For days when the Air Force publishes no attack summary, such as a ceasefire. */
function draftQuietX(today, u, daytime) {
  if (daytime) return compact(() => `No Air Force attack summary for the night into ${day(today)}.`, u, daytime);
  return `${replies(u)[0]}\n\nUkraine's Air Force has published no attack summary for the night into ${day(today)}.\n\nData: ${SITE}\nDonate: ${DONATE}`;
}

/**
 * `a` is the overnight attack; `u` is the killboard for the day before it ended.
 * `daytime` is that same earlier day's daytime attack, when one was reported.
 */
function draftX(a, u, daytime) {
  const m = missilePhrase(a);
  const stopped = a.dronesDowned === null ? '' : ` Air defences stopped ${n(a.dronesDowned)} of the drones.`;
  const attack = [
    `Russia launched ${n(a.drones)} drones${m} at Ukraine ${when(a)}.${stopped}`,
    `${capital(when(a))}, Russia sent ${n(a.drones)} drones${m}.${stopped}`,
    `${capital(when(a))}, Ukraine faced ${n(a.drones)} drones${m}.${stopped}`,
  ];
  const reply = replies(u);
  // Two lists of different lengths give twelve combinations before a repeat.
  const k = Math.round(Date.parse(`${a.date}T12:00:00Z`) / 864e5);
  const links = `Data: ${SITE}\nDonate: ${DONATE}`;
  const build = i => `${attack[i % attack.length]}\n\n${daytimeLine(daytime)}${reply[i % reply.length]}\n\n${links}`;
  // Start from today's variant and take the first that fits.
  for (let i = k; i < k + 12; i++) if (xLength(build(i)) <= 280) return build(i);
  // Tighter wording for long time ranges.
  const stops = a.dronesDowned === null ? '' : ` ${n(a.dronesDowned)} drones stopped.`;
  const short = `${n(a.drones)} drones${tight(m)} launched at Ukraine ${when(a)}.${stops}\n\n`
    + `${u.strike === 0 ? `Ukraine's drone forces reported no strike missions on ${day(u.date)}, and ${n(u.recon)} recon missions.` : `Ukraine's drone forces, ${day(u.date)}: ${n(u.strike)} strike missions, ${n(u.hit)} targets hit. Hit rate: ${Math.round((u.hit / u.strike) * 100)}%.`}\n\n${SITE}\nDonate: ${DONATE}`;
  if (!daytime && xLength(short) <= 280) return short;
  if (daytime) {
    const span = a.from && a.from.day !== a.to.day ? `From ${a.from.time} to ${clock(a.to)}` : capital(when(a));
    return compact(withStopped => compactLine(span, a, withStopped), u, daytime);
  }
  throw new Error('X draft is over 280 characters');
}

/**
 * Needs seven complete killboard days and at least four attack summaries.
 * Nights without a summary are left out and declared in the post.
 */
function draftLinkedIn(store, endNight) {
  let nights = [...Array(7)].map((_, i) => store.airForce[shift(endNight, i - 6)]);
  const days   = [...Array(7)].map((_, i) => store.usf[shift(endNight, i - 7)]);
  if (days.some(x => !x)) return null;
  const silent = nights.filter(x => !x).length;
  nights = nights.filter(Boolean);
  if (nights.length < 4) return null;

  const sum = (list, key) => list.reduce((s, x) => s + (x[key] || 0), 0);
  const drones = sum(nights, 'drones');
  const peak = nights.reduce((a, b) => (b.drones > a.drones ? b : a));
  const missiles = sum(nights, 'missiles');
  const uncounted = nights.some(x => x.missilesUncounted);
  const downedKnown = nights.every(x => x.dronesDowned !== null);
  const prev = [...Array(7)].map((_, i) => store.airForce[shift(endNight, i - 13)]);
  const trend = !silent && prev.every(Boolean)
    ? (() => {
        const before = sum(prev, 'drones');
        const pct = Math.round((drones / before - 1) * 100);
        if (!pct) return ' That is level with the week before.';
        return ` That is ${Math.abs(pct)}% ${pct > 0 ? 'more' : 'fewer'} than the week before (${n(before)}).`;
      })() : '';

  return [
    `Russia launched ${n(drones)} drones at Ukraine in the week to ${day(endNight)}.${trend}`,
    '',
    'FINDINGS',
    `The heaviest attack was reported on ${day(peak.date)}, with ${n(peak.drones)} drones.`,
    ...(downedKnown ? [`Ukraine reported stopping ${n(sum(nights, 'dronesDowned'))} of the ${n(drones)}.`] : []),
    ...(missiles ? [`Russia also fired ${uncounted ? 'at least ' : ''}${n(missiles)} missiles.`] : []),
    `Ukraine's Unmanned Systems Forces reported ${n(sum(days, 'strike'))} strike missions and ${n(sum(days, 'hit'))} targets hit.`,
    '',
    'METHODOLOGY',
    `Overnight attacks: Ukrainian Air Force morning summaries, ${day(shift(endNight, -6))} to ${day(endNight)}. Drone operations: the USF killboard, ${day(days[0].date)} to ${day(days[6].date)}.`,
    '',
    'KEY LIMITATION',
    `These are Ukrainian claims. The Air Force figures are preliminary and leave out most daytime launches.${silent ? ` No attack summary was published for ${silent} of the seven nights.` : ''}`,
    '',
    `Full data: ${SITE}`,
    `Support Ukraine through UNITED24: ${DONATE}`,
  ].join('\n');
}

module.exports = { draftX, draftQuietX, draftLinkedIn, xLength, shift };
