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

/** X counts every link as 23 characters. */
const xLength = text => [...text.replace(/https?:\/\/\S+/g, 'x'.repeat(23))].length;

function missilePhrase(a) {
  if (a.missiles && a.missilesUncounted) return ` and at least ${n(a.missiles)} missiles`;
  if (a.missiles) return ` and ${n(a.missiles)} ${a.missiles === 1 ? 'missile' : 'missiles'}`;
  if (a.missilesUncounted) return ' and an undisclosed number of missiles';
  return '';
}

/** `a` is the overnight attack; `u` is the killboard for the day before it ended. */
function draftX(a, u) {
  const m = missilePhrase(a);
  const stopped = a.dronesDowned === null ? '' : ` Air defences stopped ${n(a.dronesDowned)} of the drones.`;
  const attack = [
    `Russia launched ${n(a.drones)} drones${m} at Ukraine overnight into ${day(a.date)}.${stopped}`,
    `${n(a.drones)} drones${m}. That is what Russia launched at Ukraine overnight into ${day(a.date)}.${stopped}`,
    `Overnight into ${day(a.date)}, Ukraine faced ${n(a.drones)} drones${m}.${stopped}`,
  ];
  const reply = [
    `On ${day(u.date)}, Ukraine's drone forces reported ${n(u.strike)} strike missions and ${n(u.hit)} targets hit.`,
    `Ukraine's drone forces reported ${n(u.hit)} targets hit on ${day(u.date)}, from ${n(u.strike)} strike missions.`,
    `Ukraine's drone forces flew ${n(u.strike)} strike missions on ${day(u.date)}, by their count. Targets hit: ${n(u.hit)}.`,
    `Targets hit by Ukraine's drone forces on ${day(u.date)}: ${n(u.hit)}, of which ${n(u.destroyed)} destroyed, by their count.`,
  ];
  // Two lists of different lengths give twelve combinations before a repeat.
  const k = Math.round(Date.parse(`${a.date}T12:00:00Z`) / 864e5);
  const links = `Data: ${SITE}\nDonate: ${DONATE}`;
  const text = `${attack[k % attack.length]}\n\n${reply[k % reply.length]}\n\n${links}`;
  if (xLength(text) <= 280) return text;
  const short = `Overnight into ${day(a.date)}: ${n(a.drones)} drones${m} launched at Ukraine.\n\n${reply[0]}\n\n${links}`;
  if (xLength(short) > 280) throw new Error('X draft is over 280 characters');
  return short;
}

/** Needs seven complete days of both series. Returns null otherwise. */
function draftLinkedIn(store, endNight) {
  const nights = [...Array(7)].map((_, i) => store.airForce[shift(endNight, i - 6)]);
  const days   = [...Array(7)].map((_, i) => store.usf[shift(endNight, i - 7)]);
  if (nights.some(x => !x) || days.some(x => !x)) return null;

  const sum = (list, key) => list.reduce((s, x) => s + (x[key] || 0), 0);
  const drones = sum(nights, 'drones');
  const peak = nights.reduce((a, b) => (b.drones > a.drones ? b : a));
  const missiles = sum(nights, 'missiles');
  const uncounted = nights.some(x => x.missilesUncounted);
  const downedKnown = nights.every(x => x.dronesDowned !== null);
  const prev = [...Array(7)].map((_, i) => store.airForce[shift(endNight, i - 13)]);
  const trend = prev.every(Boolean)
    ? (() => {
        const before = sum(prev, 'drones');
        const pct = Math.round((drones / before - 1) * 100);
        if (!pct) return ' That is level with the week before.';
        return ` That is ${Math.abs(pct)}% ${pct > 0 ? 'more' : 'fewer'} than the week before (${n(before)}).`;
      })() : '';

  return [
    `Russia launched ${n(drones)} drones at Ukraine in seven nights.${trend}`,
    '',
    'FINDINGS',
    `The heaviest night was into ${day(peak.date)}, with ${n(peak.drones)} drones.`,
    ...(downedKnown ? [`Ukraine reported stopping ${n(sum(nights, 'dronesDowned'))} of the ${n(drones)}.`] : []),
    ...(missiles ? [`Russia also fired ${uncounted ? 'at least ' : ''}${n(missiles)} missiles.`] : []),
    `Ukraine's Unmanned Systems Forces reported ${n(sum(days, 'strike'))} strike missions and ${n(sum(days, 'hit'))} targets hit.`,
    '',
    'METHODOLOGY',
    `Overnight attacks: Ukrainian Air Force morning summaries, ${day(nights[0].date)} to ${day(endNight)}. Drone operations: the USF killboard, ${day(days[0].date)} to ${day(days[6].date)}.`,
    '',
    'KEY LIMITATION',
    'These are Ukrainian claims. The Air Force figures are preliminary and leave out daytime launches.',
    '',
    `Full data: ${SITE}`,
    `Support Ukraine through UNITED24: ${DONATE}`,
  ].join('\n');
}

module.exports = { draftX, draftLinkedIn, xLength, shift };
