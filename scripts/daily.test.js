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

test('X drafts fit when the Air Force gives exact hours', () => {
  for (let i = 0; i < 12; i++) {
    const date = shift('2027-09-18', i);
    const x = draftX({ date, from: { day: shift(date, -1), time: '18:00' }, to: { day: date, time: '14:00' },
      drones: 1311, dronesDowned: 1230, missiles: 136, missilesUncounted: true },
    { date: shift(date, -1), strike: 14235, hit: 11779, destroyed: 1675 });
    assert.ok(xLength(x) <= 280, String(xLength(x)));
    assert.match(x, /1,230 drones stopped/);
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
  delete store.airForce['2026-12-25'];
  assert.match(draftLinkedIn(store, '2026-12-27'), /for 1 of the seven nights/);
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

test('X sign-in: stored token is encrypted, and a new secret replaces it', () => {
  const { seal, open, currentRefreshToken, fingerprint } = require('./x-auth');
  const sealed = seal({ seed: fingerprint('client-secret', 'first'), token: 'renewed-token' }, 'client-secret');
  assert.ok(!Buffer.from(sealed, 'base64').toString('latin1').includes('renewed'));
  assert.equal(open(sealed, 'client-secret').token, 'renewed-token');
  assert.throws(() => open(sealed, 'other-secret'));
  assert.equal(currentRefreshToken('first', 'client-secret', sealed), 'renewed-token');
  assert.equal(currentRefreshToken('second', 'client-secret', sealed), 'second');
  assert.equal(currentRefreshToken('first', 'rotated-secret', sealed), 'first');
  assert.equal(currentRefreshToken('first', 'client-secret', null), 'first');
});

test('publishing refuses old, missing and already posted drafts', () => {
  const { pickDraft } = require('./publish-post');
  const d = { '2027-01-04': { x: 'a', linkedin: 'b' }, '2027-01-05': { x: 'c' } };
  assert.deepEqual(pickDraft(d, 'x', '2027-01-05'), { date: '2027-01-05', text: 'c' });
  assert.equal(pickDraft(d, 'linkedin', '2027-01-06').text, 'b');
  assert.throws(() => pickDraft(d, 'x', '2027-01-06'), /too old/);
  assert.throws(() => pickDraft(d, 'linkedin', '2027-01-07'), /too old/);
  assert.throws(() => pickDraft({ '2027-01-03': { x: 'a' } }, 'x', '2027-01-03'), /locked until 2027-01-04/);
  assert.throws(() => pickDraft({}, 'x', '2027-01-05'), /no x draft/);
  d['2027-01-05'].posted = { x: { url: 'u' } };
  assert.throws(() => pickDraft(d, 'x', '2027-01-05'), /already posted/);
});

test('reads summaries that give exact hours', () => {
  const big = parseSummary('У період з 18:00 22 грудня по 14:00 23 грудня противник завдав комбінованого удару по території Україні  із застосуванням:\n– балістичних (протикорабельних, зенітних) ракет Іскандер-М/С-400 із Брянської області;\n– 36 крилатих ракет Х-101  з повітряного простору;\n–  4 керованих авіаційних ракет Х-69;\n– 243 ударних БпЛА типу Shahed (180 із них – реактивні). Повітряний напад відбивали авіація, зенітні ракетні війська. За попередніми даними збито/подавлено 33 крилаті ракети Х-101, 4 керовані авіаційні ракети Х-69, 201 ворожий БпЛА типу Shahed', '2026-12-23T12:58:00+00:00');
  assert.deepEqual([big.drones, big.dronesDowned, big.missiles, big.missilesUncounted], [243, 201, 40, true]);
  assert.deepEqual(big.to, { day: '2026-12-23', time: '14:00' });
  const truce = 'У період з 18:00 31 грудня по 23:00 31 грудня противник атакував 52 ударними БпЛА. Повітряний напад відбивали авіація. У вказаний період збито/подавлено 40 ворожих БпЛА';
  assert.equal(parseSummary(truce, '2027-01-01T06:23:31+00:00').from.day, '2026-12-31');
  assert.equal(parseSummary(truce.replace('18:00 31', '08:00 31'), '2027-01-01T06:23:31+00:00'), null);
});

test('quiet days get a killboard-only draft', () => {
  const { draftQuietX } = require('./draft-posts');
  const x = draftQuietX('2027-01-02', { date: '2027-01-01', strike: 14388, hit: 11461, destroyed: 477 });
  assert.ok(xLength(x) <= 280, String(xLength(x)));
  assert.match(x, /no attack summary for the night into 2 January/);
});

test('accepts a real ceasefire day but not an unloaded page', () => {
  const { draftQuietX } = require('./draft-posts');
  const categories = Array.from({ length: 27 }, (_, i) => ({ name: `c${i}`, hit: 0, destroyed: 0 }));
  const quiet = { date: '2026-12-24', hit: 0, destroyed: 0, strike: 0, recon: 1703, personnel: 0, killed: 0, wounded: 0, categories };
  assert.deepEqual(validate(quiet), []);
  assert.ok(validate({ ...quiet, recon: 0 }).length);
  assert.ok(validate({ ...quiet, hit: 5 }).length);
  const long = { date: '2026-12-25', from: { day: '2026-12-24', time: '18:00' }, to: { day: '2026-12-25', time: '14:00' }, drones: 1311, dronesDowned: 1230, missiles: 136, missilesUncounted: true };
  for (const x of [draftQuietX('2026-12-25', quiet), draftX(long, quiet), draftX({ date: '2026-12-25', drones: 20, dronesDowned: 10, missiles: 0 }, quiet)]) {
    assert.ok(xLength(x) <= 280, String(xLength(x)));
    assert.match(x, /no strike missions on 24 December/);
    assert.doesNotMatch(x, /NaN|Hit rate/);
  }
});

test('X connect: takes only the owner\'s own, matching approval', () => {
  const { makeVerifier, challengeOf, findApproval } = require('./x-connect');
  assert.match(makeVerifier('s', '1'), /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(makeVerifier('s', '1'), makeVerifier('s', '2'));
  // Example from RFC 7636, appendix B.
  assert.equal(challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const issue = (login, state) => ({ number: 7, title: 'x-connect', user: { login }, body: `code: aB_c-1:2\r\nstate: ${state}` });
  assert.deepEqual(findApproval([issue('Me', 'ustx-5')], 'ustx-5', 'me'), { number: 7, code: 'aB_c-1:2', redirect: 'https://unmannedsystemstracker.com' });
  assert.equal(findApproval([issue('me', 'ustx-5-slash')], 'ustx-5', 'me').redirect, 'https://unmannedsystemstracker.com/');
  assert.equal(findApproval([issue('stranger', 'ustx-5')], 'ustx-5', 'me'), null);
  assert.equal(findApproval([issue('me', 'ustx-4')], 'ustx-5', 'me'), null);
});

test('reads times written with a dot, and keeps half hours', () => {
  const s = parseSummary('В період з 23:00 25 грудня по 8.30 26 грудня противник атакував балістичними ракетами Іскандер-М/С-400/KN-23 із Воронезької та Брянської областей, а також  73 ударними БпЛА типу Shahed (57 із них — реактивні). Повітряний напад відбивали авіація. За попередніми даними, станом на 08:30 збито/подавлено 56 ворожих БпЛА', '2026-12-26T06:41:28+00:00');
  assert.deepEqual([s.drones, s.dronesDowned, s.missiles, s.missilesUncounted], [73, 56, 0, true]);
  assert.deepEqual(s.to, { day: '2026-12-26', time: '08:30' });
  for (const u of [{ strike: 0, hit: 0, recon: 1604 }, { strike: 14235, hit: 11779, destroyed: 1675, recon: 1604 }]) {
    const x = draftX(s, { date: '2026-12-25', ...u });
    assert.ok(xLength(x) <= 280, String(xLength(x)));
    assert.match(x, /in the 9\.5 hours to 08:30 on 26 December/i);
  }
});

test('files a daytime report apart from the overnight one', () => {
  const { parseChannel } = require('./air-force');
  const text = 'ЗБИТО/ПОДАВЛЕНО 146 ВОРОЖИХ БПЛА<br/>У період з 07.00 по 18.30 26 грудня 2026 року противник атакував 187 ударними БпЛА типу Shahed (147 із них — реактивні), «Гербера». Станом на 18:30 протиповітряною обороною збито/подавлено 146 ворожих БпЛА типу Shahed. Атака триває, у повітрі до 20 ворожих БпЛА.';
  const r = parseChannel(`<div class="tgme_widget_message_wrap"><div data-post="kpszsu/1"><div class="x js-message_text" dir="auto">${text}</div><time datetime="2026-12-26T16:34:16+00:00"></time></div></div>`);
  assert.equal(r.summaries.length, 0);
  assert.equal(r.unread.length, 0);
  assert.deepEqual([r.daytime[0].drones, r.daytime[0].dronesDowned, r.daytime[0].from.time, r.daytime[0].to.time], [187, 146, '07:00', '18:30']);
});

test('adds a daytime attack as its own line, within the limit', () => {
  const { draftQuietX } = require('./draft-posts');
  const daytime = { date: '2026-12-26', drones: 187, dronesDowned: 146, missiles: 0, missilesUncounted: false };
  const big = { ...daytime, drones: 1187, dronesDowned: 1046, missiles: 12, missilesUncounted: true };
  const u = { date: '2026-12-26', strike: 1534, hit: 1210, recon: 2604 };
  const spans = [{}, { from: { day: '2026-12-26', time: '18:30' }, to: { day: '2026-12-27', time: '08:00' } }];
  for (const span of spans) for (const missiles of [0, 38]) for (const missilesUncounted of [false, true])
    for (const d of [daytime, big]) for (const k of [u, { ...u, strike: 0, hit: 0 }]) {
      const text = draftX({ date: '2026-12-27', drones: 1234, dronesDowned: 1101, missiles, missilesUncounted, ...span }, k, d);
      assert.ok(xLength(text) <= 280);
      assert.match(text, /Daytime(,| attack on) 26 December: (1,)?187 drones/);
      if (d === daytime && !missiles) assert.match(text, /146 stopped/);
      assert.match(text, /unmannedsystemstracker[^]*u24/);
      if (k.strike) assert.match(text, /Hit rate: 79%/);
    }
  assert.match(draftQuietX('2026-12-27', u, daytime), /187 drones, 146 stopped/);
  assert.ok(xLength(draftQuietX('2026-12-27', u, daytime)) <= 280);
  assert.ok(xLength(draftQuietX('2026-12-27', u, big)) <= 280);
  assert.ok(!draftX({ date: '2026-12-27', drones: 100, dronesDowned: 90, missiles: 0 }, u).includes('Daytime'));
});
