/* Latest completed day from /data/daily.json.
   index.html: fills #latest-day. uav-strikes/: fills the stat strip and table. */
(function () {
  const fmt = n => (n === null || n === undefined) ? '—' : Number(n).toLocaleString('en-GB').replace(/,/g, ' ');
  const longDate = iso => new Date(iso + 'T12:00:00Z')
    .toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const latest = obj => { const k = Object.keys(obj || {}).sort().pop(); return k ? obj[k] : null; };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function cell(value, label) {
    const c = el('div', 'uav-stat-cell');
    c.append(el('span', 'uav-stat-val', value), el('span', 'uav-stat-lbl', label));
    return c;
  }

  function strip(title, cells) {
    const wrap = el('div');
    wrap.style.cssText = 'flex:1 1 320px;min-width:0';
    const h = el('div', 'section-sub', title);
    h.style.marginBottom = '6px';
    const grid = el('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(' + cells.length +
      ',minmax(0,1fr));gap:1px;background:var(--border);border:1px solid var(--border)';
    grid.append(...cells);
    wrap.append(h, grid);
    return wrap;
  }

  function renderPanel(box, u, a) {
    const parts = [];
    if (u) parts.push(strip('Ukrainian drone operations · ' + longDate(u.date), [
      cell(fmt(u.strike), 'strike missions'), cell(fmt(u.hit), 'targets hit'), cell(fmt(u.destroyed), 'incl. destroyed')]));
    if (a) {
      const missiles = a.missilesUncounted ? (a.missiles ? fmt(a.missiles) + '+' : 'n/d') : fmt(a.missiles);
      const at = p => p.time + ' ' + longDate(p.day);
      parts.push(strip(a.from ? 'Russian attack · ' + at(a.from) + ' to ' + at(a.to) : 'Russian overnight attack · into ' + longDate(a.date), [
        cell(fmt(a.drones), 'drones launched'), cell(fmt(a.dronesDowned), 'downed or jammed'), cell(missiles, 'missiles launched')]));
    }
    if (!parts.length) return;
    box.style.cssText = 'display:flex;flex-wrap:wrap;gap:14px;margin-bottom:16px';
    box.replaceChildren(...parts);
  }

  function renderPage(body, u) {
    const set = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = fmt(v); };
    set('uav-s-damaged', u.hit); set('uav-s-destroyed', u.destroyed);
    set('uav-s-sorties', u.strike); set('uav-s-personnel', u.personnel);
    const dateEl = document.getElementById('latest-day-date');
    if (dateEl) dateEl.textContent = longDate(u.date);

    const search = document.getElementById('uav-search');
    const draw = () => {
      const q = (search && search.value || '').toLowerCase();
      const rows = u.categories.filter(c => c.name.toLowerCase().includes(q)).map(c => {
        const r = el('div', 'uav-cat-row');
        r.append(el('span', 'uav-cat-name', c.name),
          el('span', 'uav-num-col uav-num-damaged', fmt(c.hit)),
          el('span', 'uav-num-col uav-num-destroyed', fmt(c.destroyed)));
        return r;
      });
      body.replaceChildren(...(rows.length ? rows : [el('div', 'state-box', 'No matching category')]));
    };
    window.renderUAV = draw;
    window.exportCSV = () => {
      const q = s => '"' + String(s).replace(/"/g, '""') + '"';
      const csv = ['Date,Target,Hit,Incl. destroyed',
        ...u.categories.map(c => [u.date, q(c.name), c.hit, c.destroyed].join(','))].join('\n');
      const a = el('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
      a.download = 'ust-uav-' + u.date + '.csv';
      a.click();
    };
    draw();
  }

  async function init() {
    const box = document.getElementById('latest-day');
    const body = document.getElementById('uav-body');
    if (!box && !body) return;
    try {
      const res = await fetch('/data/daily.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const d = await res.json();
      const u = latest(d.usf), a = latest(d.airForce);
      if (box) renderPanel(box, u, a);
      if (body && u) renderPage(body, u);
    } catch (e) {
      console.warn('Latest day unavailable:', e.message);
      if (body) body.replaceChildren(el('div', 'state-box', 'Latest figures are unavailable right now.'));
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
