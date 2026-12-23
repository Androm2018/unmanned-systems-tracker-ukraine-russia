/* Rebuilds the UAV tab's figures from data/killboard-monthly.json, which
   scripts/monthly-killboard.js refreshes. If the file cannot be loaded, the
   figures embedded in index.html stay in place.
   Cumulative = the 2025 total plus every finished month, so it always ends on
   the last day of a month. */
(function () {
  const HEAD = [['strike', 'strike flights'], ['recon', 'recon flights'], ['hit', 'damaged targets'],
    ['destroyed', 'destroyed targets'], ['personnel', 'enemy personnel hit'],
    ['killed', 'enemy personnel killed'], ['wounded', 'enemy personnel wounded']];
  const SECRET = 'Strategic infrastructure';

  function toRows(date, d) {
    const rows = HEAD.map(([k, label]) => ({
      date, target: (date === 'cumulative' && /^(damaged|destroyed)/.test(label)) ? 'total ' + label : label,
      outcome: String(d[k]),
    }));
    d.categories.forEach(c => {
      const r = { date, target: c.name.replace(/ etc\.$/, ''), outcome: c.hit + ' damaged, ' + c.destroyed + ' destroyed' };
      if (c.name === 'Enemy personnel') r.type = 'Personnel';
      rows.push(r);
      if (/^Ammo/.test(c.name)) rows.push({ date, target: SECRET, outcome: 'TOP SECRET' });
    });
    return rows;
  }

  function build(store) {
    const months = Object.keys(store.months).sort();
    const parts = [store.base2025, ...months.map(m => store.months[m])];
    const total = { categories: store.base2025.categories.map(c => ({ name: c.name, hit: 0, destroyed: 0 })) };
    HEAD.forEach(([k]) => { total[k] = parts.reduce((s, p) => s + p[k], 0); });
    parts.forEach(p => p.categories.forEach(c => {
      let t = total.categories.find(x => x.name === c.name);
      if (!t) total.categories.push(t = { name: c.name, hit: 0, destroyed: 0 });
      t.hit += c.hit; t.destroyed += c.destroyed;
    }));
    return [...toRows('cumulative', total), ...months.flatMap(m => toRows('monthly_' + m, store.months[m]))];
  }

  if (typeof module !== 'undefined') { module.exports = { build }; return; }

  const fmt = (iso, o) => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { timeZone: 'UTC', ...o });
  const SHORT = { day: 'numeric', month: 'short', year: 'numeric' };

  async function init() {
    try {
      const res = await fetch('/data/killboard-monthly.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const store = await res.json();
      const months = Object.keys(store.months).sort();
      if (!store.base2025 || !months.length) throw new Error('no months on file');

      // Changed in place, so every part of the page sees the same figures.
      EMBEDDED_UAV.splice(0, EMBEDDED_UAV.length, ...build(store));
      UAV_DATA = EMBEDDED_UAV;

      // The overview comparison chart holds one value per month label.
      months.forEach(m => {
        const i = COMPARE_LABELS.indexOf(fmt(m + '-01', { month: 'short' }).slice(0, 3) + ' ' + m.slice(2, 4));
        if (i < 0) return;
        COMPARE_DATA.pers[i] = store.months[m].personnel;
        COMPARE_DATA.strikes[i] = store.months[m].strike;
      });

      const [y, mo] = months[months.length - 1].split('-').map(Number);
      const end = new Date(Date.UTC(y, mo, 0, 12)).toISOString().slice(0, 10);
      const set = (id, t) => { const e = document.getElementById(id); if (e) e.textContent = t; };
      set('uav-range-end', fmt(end, SHORT));
      set('uav-updated', fmt(store.updated, SHORT));
      const sf = EMBEDDED_UAV.find(r => r.date === 'cumulative' && r.target === 'strike flights');
      set('is-uav', Number(sf.outcome).toLocaleString('en-GB'));

      renderUAV();
      buildUAVChart();
      if (typeof buildCompareChart === 'function') buildCompareChart();
    } catch (e) {
      console.warn('Monthly killboard unavailable, using embedded figures:', e.message);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
