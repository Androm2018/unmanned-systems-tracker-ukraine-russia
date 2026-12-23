/* Keeps the overview comparison chart and the territory chart current.
   setCompareSeries() adds a month to the overview chart when any source has it;
   series that do not have it yet show a gap. */
(function () {
  const label = m => ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m.slice(5) - 1] + ' ' + m.slice(2, 4);
  const next = m => { const [y, n] = m.split('-').map(Number); return n === 12 ? (y + 1) + '-01' : y + '-' + String(n + 1).padStart(2, '0'); };

  window.setCompareSeries = function (metric, values) {
    const newest = Object.keys(values).sort().pop();
    if (!newest) return;
    while (COMPARE_MONTHS[COMPARE_MONTHS.length - 1] < newest) {
      const m = next(COMPARE_MONTHS[COMPARE_MONTHS.length - 1]);
      COMPARE_MONTHS.push(m);
      COMPARE_LABELS.push(label(m));
      Object.values(COMPARE_DATA).forEach(a => a.push(null));
    }
    COMPARE_MONTHS.forEach((m, i) => { if (values[m] !== undefined) COMPARE_DATA[metric][i] = values[m]; });
    const full = l => l.slice(0, 4) + '20' + l.slice(4);
    document.querySelectorAll('.compare-range').forEach(e => {
      e.textContent = full(COMPARE_LABELS[0]) + '–' + full(COMPARE_LABELS[COMPARE_LABELS.length - 1]);
    });
    if (typeof buildCompareChart === 'function') buildCompareChart();
  };

  async function territory() {
    try {
      const res = await fetch('/data/territory-monthly.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const store = await res.json();
      const months = Object.keys(store.months).sort();
      if (!months.length) throw new Error('no months on file');
      const net = months.map(m => Math.round(store.months[m].net));
      TERRITORY.months = months;
      TERRITORY.net = net;
      const range = document.getElementById('terr-range');
      if (range) range.textContent = terrRange();
      buildTerritorialChart();
      setCompareSeries('terr', Object.fromEntries(months.map((m, i) => [m, net[i]])));
    } catch (e) { console.warn('Monthly territory unavailable, using embedded figures:', e.message); }
  }

  /* Launches: every row. Intercept rate: Shahed and Geran rows, shot down or
     EW-suppressed. A month counts once the data runs past its last day. */
  function airDefence() {
    const num = x => parseFloat(x) || 0;
    const latest = AIRDEF_DATA.reduce((d, r) => (r.date > d ? r.date : d), '').slice(0, 7);
    const launched = {}, uav = {}, stopped = {};
    AIRDEF_DATA.forEach(r => {
      const m = (r.date || '').slice(0, 7);
      if (m < COMPARE_MONTHS[0] || m >= latest) return;
      launched[m] = (launched[m] || 0) + num(r.launched);
      if (/shahed|geran/i.test(r.model)) {
        uav[m] = (uav[m] || 0) + num(r.launched);
        stopped[m] = (stopped[m] || 0) + num(r.destroyed) + num(r.not_reach_goal);
      }
    });
    setCompareSeries('launched', launched);
    setCompareSeries('intercept', Object.fromEntries(Object.keys(uav).map(m => [m, Math.round(100 * stopped[m] / uav[m])])));
  }

  function init() {
    territory();
    let tries = 0;
    const t = setInterval(() => {
      if (AIRDEF_DATA.length) { clearInterval(t); airDefence(); }
      else if (++tries > 120) clearInterval(t);
    }, 500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
