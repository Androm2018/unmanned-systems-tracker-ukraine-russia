// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const { parseSummary } = require('./air-force');
const { validate, toNumber, kyivYesterday } = require('./usf-killboard');
const { draftX, draftLinkedIn, xLength, shift } = require('./draft-posts');

const post = (day, attack, result) =>
  `У ніч на ${day} грудня (з 18:00) противник атакував ${attack}. Повітряний напад відбивали авіація. За попередніми даними, станом на 07:30 збито/подавлено ${result}. Атака триває, до 10 ударних БпЛА ще в повітрі.`;

test('counts missiles written as words, digits, or not counted', () => {
  const word = parseSummary(post(19, 'трьома балістичними ракетами із Воронезької області, а також 155 ударними БпЛА типу Shahed (127 із них — реактивні)', '126 ворожих БпЛА'), '2026-12-19T05:33:49+00:00');
  assert.deepEqual([word.drones, word.dronesDowned, word.missiles, word.missilesUncounted], [155, 126, 3, false]);
  const mixed = parseSummary(post('05', 'балістичними ракетами Іскандер-М/С-400 із Брянської обл., 25 крилатими ракетами Х-101, а також 123 ударними БпЛА', '25 крилатих ракет та 92 ворожі БпЛА'), '2026-12-05T08:15:23+00:00');
  assert.deepEqual([mixed.drones, mixed.dronesDowned, mixed.missiles, mixed.missilesUncounted], [123, 92, 25, true]);
});

test('ignores posts that are not that morning\'s summary', () => {
  assert.equal(parseSummary('Реактивний БпЛА курсом на Київ', '2026-12-19T05:00:00+00:00'), null);
  assert.equal(parseSummary(post(18, '10 ударними БпЛА', '5 ворожих БпЛА'), '2026-12-19T05:00:00+00:00'), null);
});

test('rejects a killboard read while its numbers are still counting up', () => {
  const categories = Array.from({ length: 25 }, (_, i) => ({ name: `c${i}`, hit: 40, destroyed: 10 }));
  const good = { hit: 1000, destroyed: 250, strike: 3000, recon: 1500, personnel: 300, killed: 100, wounded: 200, categories };
  assert.deepEqual(validate(good), []);
  assert.ok(validate({ ...good, hit: 640 }).length);
  assert.ok(validate({ ...good, strike: null }).length);
  assert.equal(toNumber('1 779'), 1779);
});

test('uses the Kyiv date, not the UTC date', () => {
  assert.equal(kyivYesterday(new Date('2026-12-22T23:30:00Z')), '2026-12-22');
});

test('every X variant fits, carries both links and has no em dash', () => {
  for (let i = 0; i < 12; i++) {
    const date = shift('2026-12-20', i);
    const x = draftX(
      { date, drones: 1311, dronesDowned: 1230, missiles: 136, missilesUncounted: true },
      { date: shift(date, -1), strike: 14235, hit: 11779, destroyed: 1675 });
    assert.ok(xLength(x) <= 280, `${xLength(x)}: ${x}`);
    assert.match(x, /unmannedsystemstracker\.com/);
    assert.match(x, /u24\.gov\.ua/);
    assert.match(x, /Hit rate: 83%\./);
    assert.doesNotMatch(x, /—/);
  }
});

test('LinkedIn draft needs seven full days', () => {
  const store = { usf: {}, airForce: {} };
  for (let i = 0; i < 7; i++) {
    const d = shift('2026-12-20', i);
    store.airForce[shift(d, 1)] = { date: shift(d, 1), drones: 100 + i, dronesDowned: 80, missiles: 0 };
    store.usf[d] = { date: d, strike: 4000, hit: 2000 };
  }
  assert.match(draftLinkedIn(store, '2026-12-27'), /launched 721 drones/);
  delete store.usf['2026-12-22'];
  assert.equal(draftLinkedIn(store, '2026-12-27'), null);
});

test('monthly job picks finished months only, across the new year', () => {
  const { finishedMonths } = require('./monthly-killboard');
  assert.deepEqual(finishedMonths('2027-01-01', 3), ['2026-12', '2026-11', '2026-10']);
  assert.deepEqual(finishedMonths('2026-03-15'), ['2026-02', '2026-01']);
});

test('monthly job rejects a reading that looks like another month', () => {
  const { suspicious } = require('./monthly-killboard');
  const m = { hit: 60000, destroyed: 20000, strike: 130000, recon: 60000, personnel: 20000, killed: 7000, wounded: 13000 };
  const store = { months: { '2026-11': m } };
  assert.equal(suspicious('2026-11', { ...m, hit: 60100 }, store, {}), null);
  assert.match(suspicious('2026-11', { ...m, hit: 40000 }, store, {}), /over 10%/);
  assert.match(suspicious('2026-12', m, store, {}), /identical/);
  assert.match(suspicious('2026-12', { ...m, hit: 5000 }, store, { a: { date: '2026-12-22', hit: 9000 } }), /daily scrapes/);
});

test('territory: nets gains and losses, rejects gaps and holds large revisions', () => {
  const { parseCsv, checkComplete, merge } = require('./monthly-territory');
  const head = 'month,gained_km2,lost_km2\n';
  const m = parseCsv(head + '2023-12,79.50,-5.04\n2024-01,52.50,-12.04\n2024-02,125.70,-7.73');
  assert.equal(m['2024-01'].net, 40.46);
  assert.equal(m['2023-12'], undefined);
  checkComplete(m);
  assert.throws(() => checkComplete(parseCsv(head + '2024-01,1,-1\n2024-03,1,-1')), /2024-02 is missing/);
  assert.throws(() => parseCsv(head + '2024-01,,-1'), /bad row/);
  const store = { months: structuredClone(m), revisions: [] };
  const fresh = parseCsv(head + '2024-01,54.50,-12.04\n2024-02,325.70,-7.73');
  assert.equal(merge(store, fresh, '2026-12-23').length, 1);
  assert.equal(store.months['2024-01'].net, 42.46);
  assert.equal(store.months['2024-02'].net, 117.97);
  assert.equal(store.revisions.length, 1);
});

test('X request signing matches the published OAuth 1.0a example', () => {
  const { oauthHeader } = require('./publish-post');
  const h = oauthHeader('POST', 'https://api.x.com/1.1/statuses/update.json', {
    apiKey: 'xvz1evFS4wEEPTGEFPHBog', apiSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
    token: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb', tokenSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE',
  }, 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg', 1318622958,
  { status: 'Hello Ladies + Gentlemen, a signed OAuth request!', include_entities: 'true' });
  // Value from docs.x.com, "Creating a signature".
  assert.ok(h.includes(`oauth_signature="${encodeURIComponent('Ls93hJiZbQ3akF3HF3x1Bz8/zU4=')}"`), h);
});

test('publishing refuses old, missing and already posted drafts', () => {
  const { pickDraft } = require('./publish-post');
  const d = { '2026-12-28': { x: 'a', linkedin: 'b' }, '2026-12-29': { x: 'c' } };
  assert.deepEqual(pickDraft(d, 'x', '2026-12-29'), { date: '2026-12-29', text: 'c' });
  assert.equal(pickDraft(d, 'linkedin', '2026-12-30').text, 'b');
  assert.throws(() => pickDraft(d, 'x', '2026-12-30'), /too old/);
  assert.throws(() => pickDraft(d, 'linkedin', '2026-12-31'), /too old/);
  assert.throws(() => pickDraft({}, 'x', '2026-12-29'), /no x draft/);
  d['2026-12-29'].posted = { x: { url: 'u' } };
  assert.throws(() => pickDraft(d, 'x', '2026-12-29'), /already posted/);
});
