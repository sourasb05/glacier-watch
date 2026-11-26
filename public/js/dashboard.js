// Dashboard: KPIs, tables, Chart.js charts, predictions, glacier detail panel.
import {
  summarizeTotal, rankGlaciers, rankTerminus, terminusCumulative, massBalanceSummary,
  linearFit, expFit, yearReachingZero, pctChange,
} from './analysis.js';
import { fmtNumber, fmtArea, fmtSigned, fmtPct, displayName, escapeHtml, fmtDateTime, labelOf, isNum } from './format.js';

const Chart = window.Chart;
Chart.defaults.animation = false;
Chart.defaults.font.size = 12;
Chart.defaults.maintainAspectRatio = false;

const frameLine = {
  id: 'frameLine',
  afterDatasetsDraw(chart) {
    const y = chart.$frameYear;
    const x = chart.scales && chart.scales.x;
    if (y == null || !x || y < x.min || y > x.max) return;
    const px = x.getPixelForValue(y);
    const { ctx, chartArea } = chart;
    ctx.save();
    ctx.strokeStyle = 'rgba(106,27,154,0.8)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(px, chartArea.top);
    ctx.lineTo(px, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};
Chart.register(frameLine);

const BLUE = '#1e88e5', ORANGE = '#ef6c00', RED = '#c62828', GREY = '#9e9e9e', PURPLE = '#6a1b9a', DARK = '#263238';
const DISCLAIMER = 'These are naive statistical extrapolations of past observations (linear / exponential trend fits). They are not glaciological or climate models and ignore physics, climate scenarios and feedbacks. Uncertainty bands reflect only statistical scatter.';
const $ = (id) => document.getElementById(id);

export function createDashboard(snap, handlers) {
  const charts = {};
  let frameYear = null;
  let lastState = null;
  const ui = { rankKey: 'deltaPct', rankDir: 1, rankAll: false, rankMin: true, rankSearch: '', mbSel: null, ela: false, termSel: 'solheimaj-v', stakeSel: 'h18', detailId: null };

  const siteById = new Map(snap.terminus.sites.map((s) => [s.id, s]));
  const plotById = new Map(snap.terminus.plots.map((p) => [p.id, p]));
  const glacierById = new Map(snap.glaciers.map((g) => [g.id, g]));
  const mbById = new Map(snap.massBalance.map((m) => [m.id, m]));

  // one-year terminus rows grouped by end year
  const oneYear = new Map();
  for (const [id, rows] of Object.entries(snap.terminus.variations)) {
    for (const r of rows) {
      if (r.yr2 - r.yr1 !== 1) continue;
      const e = oneYear.get(r.yr2) || { rows: [] };
      e.rows.push({ id, yr1: r.yr1, m: r.m });
      oneYear.set(r.yr2, e);
    }
  }

  // ---------- helpers
  function setEmpty(canvasId, isEmpty, msg) {
    const c = $(canvasId);
    const e = c.parentElement.querySelector('.empty');
    if (e) { e.hidden = !isEmpty; if (msg) e.textContent = msg; }
    c.style.visibility = isEmpty ? 'hidden' : 'visible';
    if (isEmpty && charts[canvasId]) { charts[canvasId].destroy(); delete charts[canvasId]; }
  }
  function mk(canvasId, cfg) {
    if (charts[canvasId]) charts[canvasId].destroy();
    const ch = new Chart($(canvasId), cfg);
    ch.$frameYear = frameYear;
    charts[canvasId] = ch;
    return ch;
  }
  function xAxis(min, max, title = 'Year') {
    if (min === max) { min -= 1; max += 1; }
    return { type: 'linear', min, max, title: { display: true, text: title }, ticks: { precision: 0, maxTicksLimit: 12, callback: (v) => String(v) } };
  }
  const legendFilter = { labels: { filter: (it) => !it.text.startsWith('_'), boxWidth: 14 } };

  // ---------- KPI
  function renderKpis(st, sum) {
    const r = st.range;
    const cells = [];
    const cell = (v, l, cls = '') => cells.push(`<div class="kpi ${cls}"><div class="v">${v}</div><div class="l">${l}</div></div>`);
    if (sum.n) cell(`${fmtNumber(sum.lastArea, 0)} km²`, `Total area, ${sum.lastYear} (last observation in range)`);
    else cell('n/a', 'Total area (no observation in range)');
    if (sum.n >= 2) {
      cell(`${fmtSigned(sum.deltaKm2, 0)} km²`, `Change ${sum.firstYear}–${sum.lastYear}`, sum.deltaKm2 < 0 ? 'neg' : '');
      cell(fmtPct(sum.deltaPct), `Change % ${sum.firstYear}–${sum.lastYear}`, sum.deltaPct < 0 ? 'neg' : '');
      cell(`${fmtSigned(sum.ratePerYr, 1)} km²/yr`, 'Average loss rate');
    } else {
      cell('n/a', 'Change in range (needs 2 observations)');
      cell('n/a', 'Change % in range');
      cell('n/a', 'Average rate');
    }
    cell(fmtPct(sum.pctSinceBaseline), `Lost since ~${sum.baselineYear} (vs ${sum.baselineYear} total)`, sum.pctSinceBaseline < 0 ? 'neg' : '');
    cell(`${snap.meta.coverage.maxObsYear}`, `Latest observation · snapshot ${(snap.meta.generatedAt || '').slice(0, 10)}`);
    void r;
    $('kpis').innerHTML = cells.join('');
  }

  // ---------- analysis
  function renderAnalysis(st, sum) {
    const r = st.range;
    const el = $('analysis-total');
    let h = '';
    if (r.singleYear) h += '<p>This range covers a single year; rates need observations in at least two different years.</p>';
    if (sum.n === 0) {
      const nb = sum.nearest.before, na = sum.nearest.after;
      const near = nb != null && na != null ? `nearest: ${nb} and ${na}` : `nearest: ${nb != null ? nb : na != null ? na : 'none'}`;
      h += `<p>No total-area observations between ${r.startYear} and ${r.endYear} (${near}).</p>`;
    } else if (sum.n === 1) {
      h += `<p>Only one total-area observation in this range (${sum.firstYear}: ${fmtNumber(sum.firstArea, 0)} km²); change and rates need at least two.</p>`;
    } else if (!r.singleYear) {
      h += `<p>Total area ${sum.firstYear} → ${sum.lastYear}: ${fmtNumber(sum.firstArea, 0)} → ${fmtNumber(sum.lastArea, 0)} km² ` +
        `(${fmtSigned(sum.deltaKm2, 0)} km², ${fmtPct(sum.deltaPct)}), ${fmtSigned(sum.ratePerYr, 1)} km²/yr.</p>`;
    }
    if (sum.trend) {
      h += `<p>Linear trend over ${sum.trend.n} observations: slope ${fmtSigned(sum.trend.slope, 1)} ± ${fmtNumber(sum.trend.slopeSE, 1)} km²/yr (standard error), R² = ${fmtNumber(sum.trend.r2, 3)}.</p>`;
    }
    el.innerHTML = h;

    // glacier ranking
    const rk = rankGlaciers(snap.glaciers, r.startYear, r.endYear, { minAreaKm2: ui.rankMin ? 1 : 0 });
    const q = ui.rankSearch.trim().toLowerCase();
    let rows = rk.rows.filter((x) => !q || x.name.toLowerCase().includes(q) || x.id.toLowerCase().includes(q));
    const dir = ui.rankDir, key = ui.rankKey;
    rows = rows.slice().sort((a, b) => {
      const av = a[key], bv = b[key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      if (typeof av === 'string') return av.localeCompare(bv) * dir;
      return (av - bv) * dir;
    });
    $('rank-header').textContent = `${rk.ranked} glaciers ranked, ${rk.insufficient} with insufficient data in this range.` +
      (rk.belowMin ? ` ${rk.belowMin} smaller than 1 km² hidden.` : '');
    const cols = [['name', 'Name'], ['firstYear', 'First yr'], ['lastYear', 'Last yr'], ['firstKm2', 'First km²'], ['lastKm2', 'Last km²'],
      ['deltaKm2', 'Δ km²'], ['deltaPct', 'Δ %'], ['pctPerYr', '%/yr']];
    const shown = ui.rankAll ? rows : rows.slice(0, 10);
    const t = $('rank-table');
    if (!rk.ranked) {
      t.innerHTML = '';
      $('rank-header').textContent = 'No glacier has two observations in this range.' + (rk.belowMin ? ` (${rk.belowMin} smaller than 1 km² hidden.)` : '');
    } else {
      t.innerHTML = '<thead><tr>' + cols.map(([k, l]) => `<th class="sortable" data-k="${k}" scope="col">${l}${ui.rankKey === k ? (ui.rankDir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('') + '</tr></thead><tbody>' +
        (shown.length ? shown.map((x) => `<tr class="clickable" data-id="${escapeHtml(x.id)}"><td>${escapeHtml(x.name)}</td><td>${x.firstYear}</td><td>${x.lastYear}</td><td>${fmtArea(x.firstKm2)}</td><td>${fmtArea(x.lastKm2)}</td><td>${fmtSigned(x.deltaKm2, 1)}</td><td>${fmtPct(x.deltaPct)}</td><td>${fmtPct(x.pctPerYr, 2)}</td></tr>`).join('')
          : '<tr><td colspan="8">No glaciers match the search.</td></tr>') + '</tbody>';
    }
    const more = $('rank-more');
    more.hidden = rows.length <= 10;
    more.textContent = ui.rankAll ? 'Show top 10' : `Show all (${rows.length})`;

    // terminus ranking
    const tr = rankTerminus(snap.terminus, r.startYear, r.endYear);
    const top = tr.rows.slice(0, 10);
    $('term-header').textContent = tr.count ? `${tr.count} sites with measurements in this range; ${tr.advancing} advancing, ${tr.retreating} retreating.` : 'No terminus measurements in this range.';
    $('term-table').innerHTML = tr.count
      ? '<thead><tr><th>Site</th><th>Total m</th><th>Years</th><th>m/yr</th></tr></thead><tbody>' +
        top.map((x) => `<tr class="clickable" data-site="${escapeHtml(x.id)}"><td>${escapeHtml(x.name)}${x.located ? '' : ' (no map location)'}</td><td>${fmtSigned(x.totalM, 0)}</td><td>${x.years}</td><td>${fmtSigned(x.ratePerYr, 1)}</td></tr>`).join('') + '</tbody>'
      : '';

    // mass balance summary
    const mbs = massBalanceSummary(snap.massBalance, r.startYear, r.endYear);
    $('mb-table').innerHTML = mbs.length
      ? '<thead><tr><th>Ice cap</th><th>Years (n)</th><th>Mean ba</th><th>Cumulative ba</th><th>Negative years</th></tr></thead><tbody>' +
        mbs.map((x) => `<tr><td>${escapeHtml(x.name)}</td><td>${x.n}</td><td>${x.n ? fmtSigned(x.meanBa, 2) : 'n/a'}</td><td>${x.n ? fmtSigned(x.cumBa, 2) : 'n/a'}</td><td>${x.n ? `${x.negYears} / ${x.n}` : 'n/a'}</td></tr>`).join('') + '</tbody>'
      : '<tbody><tr><td>No mass balance data.</td></tr></tbody>';
  }

  // ---------- charts: total + loss
  function renderTotal(st, sum) {
    const r = st.range;
    const pts = snap.totalArea.filter((d) => d.year >= r.startYear && d.year <= r.endYear);
    if (!pts.length) { setEmpty('c-total', true); } else {
      setEmpty('c-total', false);
      mk('c-total', {
        type: 'line',
        data: { datasets: [{ label: 'Total glacier area (km²)', data: pts.map((d) => ({ x: d.year, y: d.areaKm2, label: d.label })), borderColor: BLUE, backgroundColor: BLUE, pointRadius: 4, tension: 0 }] },
        options: {
          scales: { x: xAxis(r.startYear, r.endYear), y: { title: { display: true, text: 'km²' }, ticks: { callback: (v) => fmtNumber(v, 0) } } },
          plugins: { legend: { display: false }, tooltip: { callbacks: { title: (c) => c[0].raw.label, label: (c) => `${fmtNumber(c.raw.y, 0)} km²` } } },
        },
      });
    }
    $('total-note').textContent = 'Caveat: the 1963 → 1964 jump (+144 km²) is an inventory/method artifact, not real growth. 1890 is approximate (~1890). Years are irregularly spaced.';

    const periods = sum.periods;
    if (!periods.length) { setEmpty('c-loss', true); $('loss-note').textContent = ''; } else {
      setEmpty('c-loss', false);
      mk('c-loss', {
        type: 'bar',
        data: { datasets: [{ label: 'Rate (km²/yr)', data: periods.map((p) => ({ x: p.midYear, y: p.ratePerYr, p })), barThickness: 14,
          backgroundColor: periods.map((p) => (p.fromYear === 1963 && p.toYear === 1964 ? GREY : p.ratePerYr < 0 ? RED : BLUE)) }] },
        options: {
          scales: { x: xAxis(r.startYear, r.endYear), y: { title: { display: true, text: 'km² per year' } } },
          plugins: { legend: { display: false }, tooltip: { callbacks: {
            title: (c) => `${c[0].raw.p.fromYear}–${c[0].raw.p.toYear}`,
            label: (c) => `${fmtSigned(c.raw.y, 1)} km²/yr (${fmtSigned(c.raw.p.deltaKm2, 0)} km²)`,
            afterLabel: (c) => (c.raw.p.fromYear === 1963 && c.raw.p.toYear === 1964 ? 'Inventory/method artifact, not real growth' : ''),
          } } },
        },
      });
      const art = periods.find((p) => p.fromYear === 1963 && p.toYear === 1964);
      $('loss-note').textContent = (art ? `Annotation: the 1963→1964 bar (${fmtSigned(art.ratePerYr, 1)} km²/yr, grey) is an inventory/method artifact, not real growth. ` : '') + 'Bars sit at the midpoint of each pair of consecutive total-area observations.';
    }
  }

  // ---------- mass balance
  function renderMb(st) {
    const r = st.range;
    const id = ui.mbSel;
    const base = { scales: { x: xAxis(r.startYear, r.endYear), y: { title: { display: true, text: 'm w.e.' } } } };
    const inR = (s) => s.year >= r.startYear && s.year <= r.endYear;
    if (id === 'all') {
      const cols = [BLUE, ORANGE, PURPLE];
      const ds = snap.massBalance.map((m, i) => ({ label: m.name || m.id, type: 'line', borderColor: cols[i % 3], backgroundColor: cols[i % 3], spanGaps: false, pointRadius: 2,
        data: m.series.filter(inR).map((s) => ({ x: s.year, y: s.ba })) }));
      if (!ds.some((d) => d.data.length)) { setEmpty('c-mb', true); $('ela-wrap').hidden = true; return; }
      setEmpty('c-mb', false); $('ela-wrap').hidden = true;
      mk('c-mb', { type: 'line', data: { datasets: ds }, options: { ...base, plugins: { legend: { position: 'bottom' } } } });
      return;
    }
    const m = mbById.get(id);
    const ser = m ? m.series.filter(inR) : [];
    const hasEla = !!(m && m.series.some((s) => isNum(s.ela)));
    $('ela-wrap').hidden = !hasEla;
    if (!ser.length) { setEmpty('c-mb', true); return; }
    setEmpty('c-mb', false);
    let cum = 0;
    const cumData = ser.map((s) => { if (isNum(s.ba)) cum += s.ba; return { x: s.year, y: isNum(s.ba) ? cum : null }; });
    const ds = [
      { type: 'bar', label: 'Winter (bw)', data: ser.map((s) => ({ x: s.year, y: s.bw })), backgroundColor: BLUE, yAxisID: 'y', order: 3 },
      { type: 'bar', label: 'Summer (bs)', data: ser.map((s) => ({ x: s.year, y: s.bs })), backgroundColor: ORANGE, yAxisID: 'y', order: 3 },
      { type: 'line', label: 'Annual (ba)', data: ser.map((s) => ({ x: s.year, y: s.ba })), borderColor: DARK, backgroundColor: DARK, spanGaps: false, pointRadius: 3, yAxisID: 'y', order: 1 },
      { type: 'line', label: 'Cumulative ba', data: cumData, borderColor: PURPLE, backgroundColor: PURPLE, borderDash: [5, 3], spanGaps: false, pointRadius: 0, yAxisID: 'y2', order: 2 },
    ];
    const scales = { ...base.scales, y2: { position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'cumulative ba (m w.e.)' } } };
    if (hasEla && ui.ela) {
      ds.push({ type: 'line', label: 'ELA (m a.s.l.)', data: ser.map((s) => ({ x: s.year, y: s.ela })), borderColor: GREY, backgroundColor: GREY, spanGaps: false, pointRadius: 2, yAxisID: 'y3' });
      scales.y3 = { position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'ELA (m)' } };
    }
    mk('c-mb', { type: 'bar', data: { datasets: ds }, options: { scales, plugins: { legend: { position: 'bottom' } } } });
  }

  // ---------- terminus
  function renderTerminus(st) {
    const r = st.range;
    const id = ui.termSel;
    const site = siteById.get(id);
    const plot = site ? plotById.get(site.plotId) : null;
    $('term-expl-text').textContent = plot ? `${plot.heading}. ${plot.explanation}` : '';
    const rows = (snap.terminus.variations[id] || []).filter((x) => x.yr1 >= r.startYear && x.yr2 <= r.endYear).sort((a, b) => a.yr2 - b.yr2);
    if (!rows.length) { setEmpty('c-term', true); } else {
      setEmpty('c-term', false);
      let cum = 0;
      const cumPts = [{ x: rows[0].yr1, y: 0 }].concat(rows.map((x) => { cum += x.m; return { x: x.yr2, y: cum }; }));
      mk('c-term', {
        type: 'bar',
        data: { datasets: [
          { type: 'line', label: 'Cumulative position (m)', data: cumPts, stepped: 'after', borderColor: DARK, backgroundColor: DARK, pointRadius: 2, yAxisID: 'y', order: 1 },
          { type: 'bar', label: 'Annual variation (m)', data: rows.map((x) => ({ x: x.yr2, y: x.m, yr1: x.yr1 })), yAxisID: 'y1', order: 2,
            backgroundColor: rows.map((x) => { const base = x.m < 0 ? '198,40,40' : '30,136,229'; return `rgba(${base},${x.yr2 - x.yr1 > 1 ? 0.45 : 0.9})`; }) },
        ] },
        options: {
          scales: { x: xAxis(r.startYear, r.endYear),
            y: { title: { display: true, text: 'cumulative (m)' } },
            y1: { position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'per interval (m)' } } },
          plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: {
            label: (c) => (c.dataset.type === 'bar' ? `${fmtSigned(c.raw.y, 0)} m, measured over ${c.raw.yr1}–${c.raw.x}` : `${fmtSigned(c.raw.y, 0)} m cumulative`),
          } } },
        },
      });
    }
    // advancing vs retreating
    const years = [];
    for (const [yr2, e] of oneYear) {
      if (yr2 < r.startYear || yr2 > r.endYear) continue;
      let adv = 0, ret = 0;
      for (const x of e.rows) { if (x.yr1 < r.startYear) continue; if (x.m > 0) adv++; else if (x.m < 0) ret++; }
      if (adv || ret) years.push({ yr2, adv, ret });
    }
    years.sort((a, b) => a.yr2 - b.yr2);
    if (!years.length) setEmpty('c-adv', true); else {
      setEmpty('c-adv', false);
      mk('c-adv', {
        type: 'bar',
        data: { datasets: [
          { label: 'Advancing sites', data: years.map((y) => ({ x: y.yr2, y: y.adv })), backgroundColor: BLUE },
          { label: 'Retreating sites', data: years.map((y) => ({ x: y.yr2, y: -y.ret })), backgroundColor: RED },
        ] },
        options: { scales: { x: { ...xAxis(r.startYear, r.endYear), stacked: true }, y: { stacked: true, title: { display: true, text: 'sites' }, ticks: { callback: (v) => String(Math.abs(v)) } } },
          plugins: { legend: { position: 'bottom' }, tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${Math.abs(c.raw.y)}` } } } },
      });
    }
    const unl = snap.terminus.sites.filter((s) => s.lat == null).length;
    $('term-legend-note').textContent = unl ? `${unl} sites have no map location.` : '';
  }

  // ---------- stakes
  function renderStakes(st) {
    const r = st.range;
    const s = snap.stakes.find((x) => x.id === ui.stakeSel);
    if (!s) { setEmpty('c-stake', true); $('stake-info').textContent = ''; return; }
    $('stake-info').textContent = `Elevation ${s.elevation != null ? fmtNumber(s.elevation, 0) + ' m' : 'n/a'} · ${s.lat != null ? s.lat.toFixed(4) + ', ' + s.lon.toFixed(4) : 'no coordinates'} · ${s.series.length} years (${s.series[0].year}–${s.series[s.series.length - 1].year})`;
    const ser = s.series.filter((d) => d.year >= r.startYear && d.year <= r.endYear);
    if (!ser.length) { setEmpty('c-stake', true); return; }
    setEmpty('c-stake', false);
    mk('c-stake', {
      type: 'bar',
      data: { datasets: [
        { type: 'bar', label: 'Winter (bw)', data: ser.map((d) => ({ x: d.year, y: d.bw })), backgroundColor: BLUE, order: 2 },
        { type: 'bar', label: 'Summer (bs)', data: ser.map((d) => ({ x: d.year, y: d.bs })), backgroundColor: ORANGE, order: 2 },
        { type: 'line', label: 'Annual (ba)', data: ser.map((d) => ({ x: d.year, y: d.ba })), borderColor: DARK, backgroundColor: DARK, spanGaps: false, pointRadius: 3, order: 1 },
      ] },
      options: { scales: { x: xAxis(r.startYear, r.endYear), y: { title: { display: true, text: 'm w.e.' } } }, plugins: { legend: { position: 'bottom' } } },
    });
  }

  // ---------- projections
  function projSet(fitPts, horizon, model) {
    const res = { datasets: [], lin: null, exp: null, enough: fitPts.length >= 3 };
    if (!res.enough) return res;
    const xl = fitPts[fitPts.length - 1].x;
    const clamp = (v) => Math.max(0, v);
    const futureYears = [];
    for (let y = xl; y <= horizon; y++) futureYears.push(y);
    if (futureYears[futureYears.length - 1] !== horizon) futureYears.push(horizon);
    const add = (fit, name, color, rgba) => {
      const pr = futureYears.map((x) => ({ x, p: fit.predict(x) }));
      res.datasets.push(
        { label: '_lo ' + name, data: pr.map((q) => ({ x: q.x, y: clamp(q.p.lo) })), borderWidth: 0, pointRadius: 0, fill: false },
        { label: `${name} 95% band`, data: pr.map((q) => ({ x: q.x, y: clamp(q.p.hi) })), borderWidth: 0, pointRadius: 0, backgroundColor: rgba, fill: '-1' },
        { label: `${name} projection`, data: pr.map((q) => ({ x: q.x, y: clamp(q.p.y) })), borderColor: color, borderDash: [6, 4], pointRadius: 0, fill: false },
        { label: `${name} fit`, data: fitPts.map((p) => ({ x: p.x, y: clamp(fit.predict(p.x).y) })), borderColor: color, pointRadius: 0, fill: false },
      );
    };
    if (model !== 'exp') { res.lin = linearFit(fitPts); if (res.lin) add(res.lin, 'Linear', RED, 'rgba(198,40,40,0.15)'); }
    if (model !== 'linear') { res.exp = expFit(fitPts); if (res.exp) add(res.exp, 'Exponential', PURPLE, 'rgba(106,27,154,0.13)'); }
    return res;
  }

  function renderPred(st) {
    const r = st.range, p = st.pred;
    $('pred-disclaimer').textContent = DISCLAIMER;
    const obs = snap.totalArea.filter((d) => d.year <= r.endYear);
    const fitPts = obs.filter((d) => d.year >= p.fitStart).map((d) => ({ x: d.year, y: d.areaKm2 }));
    const ps = projSet(fitPts, p.horizon, p.model);
    const text = $('pred-text');
    if (!obs.length) { setEmpty('c-pred', true, 'No observations'); text.innerHTML = ''; }
    else {
      setEmpty('c-pred', false);
      const inWin = (d) => d.year >= p.fitStart;
      const ds = [{ type: 'line', label: 'Observed total area', data: obs.map((d) => ({ x: d.year, y: d.areaKm2, label: d.label })), showLine: false, borderColor: DARK,
        pointBackgroundColor: obs.map((d) => (inWin(d) ? BLUE : '#b0bec5')), pointRadius: 5, order: 0 }, ...ps.datasets.map((d) => ({ type: 'line', order: 1, ...d }))];
      mk('c-pred', {
        type: 'line', data: { datasets: ds },
        options: { scales: { x: xAxis(obs[0].year, Math.max(p.horizon, obs[obs.length - 1].year)), y: { min: 0, title: { display: true, text: 'km²' }, ticks: { callback: (v) => fmtNumber(v, 0) } } },
          plugins: { legend: { position: 'bottom', ...legendFilter }, tooltip: { filter: (c) => !c.dataset.label.startsWith('_'), callbacks: { label: (c) => `${c.dataset.label}: ${fmtNumber(c.raw.y, 0)} km²` } } } },
      });
    }
    const base = snap.totalArea[0];
    let h = '';
    if (!ps.enough) {
      h = `<p><strong>Not enough observations to fit a trend (need at least 3, found ${fitPts.length}).</strong></p>`;
    } else {
      const line = (fit, name) => {
        const a = fit.predict(p.horizon);
        const mid = Math.max(0, a.y), lo = Math.max(0, a.lo), hi = Math.max(0, a.hi);
        return `<p><strong>${name}:</strong> ${fmtNumber(mid, 0)} km² in ${p.horizon} [${fmtNumber(lo, 0)}–${fmtNumber(hi, 0)}], ` +
          `${base ? fmtNumber((mid / base.areaKm2) * 100, 1) + '% of the ' + base.year + ' area remaining' : ''}.</p>`;
      };
      if (ps.lin) {
        const z = yearReachingZero(ps.lin, 2300);
        h += line(ps.lin, 'Linear') + `<p>Linear slope ${fmtSigned(ps.lin.slope, 1)} km²/yr, R² = ${fmtNumber(ps.lin.r2, 3)} (n = ${ps.lin.n}). ` +
          `Year reaching 0 km² (linear): ${z != null ? z : 'not within 2300'}.</p>`;
      }
      if (ps.exp) h += line(ps.exp, 'Exponential') + `<p>Exponential trend: ${fmtSigned(ps.exp.annualPct, 2)}% per year, R² (log space) = ${fmtNumber(ps.exp.r2, 3)}.</p>`;
      h += `<p class="muted">Fit window ${p.fitStart}–${r.endYear}; 95% prediction band (Student t, n−2 df); values clamped at 0.</p>`;
    }
    text.innerHTML = h;

    // mass balance projection
    const ul = $('pred-mb');
    ul.innerHTML = snap.massBalance.map((m) => {
      const pts = m.series.filter((s) => s.year >= p.fitStart && s.year <= r.endYear && isNum(s.ba)).map((s) => ({ x: s.year, y: s.ba }));
      const f = linearFit(pts);
      if (!f) return `<li><strong>${escapeHtml(m.name || m.id)}:</strong> not enough observations to fit a trend (need at least 3, found ${pts.length}).</li>`;
      const a = f.predict(p.horizon);
      return `<li><strong>${escapeHtml(m.name || m.id)}:</strong> projected annual balance in ${p.horizon}: ${fmtSigned(a.y, 2)} m w.e. [${fmtSigned(a.lo, 2)} to ${fmtSigned(a.hi, 2)}] ` +
        `(trend ${fmtSigned(f.slope, 3)} m w.e./yr, R² ${fmtNumber(f.r2, 2)}, n = ${f.n}).</li>`;
    }).join('') || '<li>No mass balance data.</li>';
  }

  // ---------- glacier detail
  function renderDetail(st) {
    const id = ui.detailId;
    const g = glacierById.get(id);
    const panel = $('detail');
    if (!g) { panel.hidden = true; return; }
    const r = st.range, p = st.pred;
    const ser = g.series;
    const first = ser[0], last = ser[ser.length - 1];
    const fitPts = ser.filter((s) => s.year >= p.fitStart && s.year <= r.endYear).map((s) => ({ x: s.year, y: s.areaKm2 }));
    const ps = ser.length > 1 ? projSet(fitPts, p.horizon, p.model) : { datasets: [], enough: false };
    let msg = '';
    if (ser.length === 1) msg = `Only one observation (${first.year}); no change or projection can be computed.`;
    else if (!ps.enough) msg = `Not enough observations to fit a trend (need at least 3, found ${fitPts.length}).`;
    const mb = mbById.get(id);
    const linked = snap.terminus.sites.filter((s) => s.parentGlacierId === id);
    const dpct = pctChange(first.areaKm2, last.areaKm2);
    let h = `<h2>${escapeHtml(displayName(g))}</h2>` +
      `<p class="muted">${escapeHtml(g.id)} · ${escapeHtml(g.group || 'region n/a')} · ${g.lat != null ? g.lat.toFixed(3) + ', ' + g.lon.toFixed(3) : 'no coordinates'}</p>`;
    h += ser.length > 1
      ? `<p><strong>${fmtSigned(last.areaKm2 - first.areaKm2, 1)} km² (${fmtPct(dpct)})</strong> from ${first.year} (${fmtArea(first.areaKm2)} km²) to ${last.year} (${fmtArea(last.areaKm2)} km²).</p>`
      : `<p>${fmtArea(first.areaKm2)} km² in ${labelOf(first)}.</p>`;
    h += `<p class="disclaimer">${escapeHtml(DISCLAIMER)}</p>`;
    h += '<div class="chart-wrap"><canvas id="d-area"></canvas></div>';
    if (msg) h += `<p><strong>${escapeHtml(msg)}</strong></p>`;
    else {
      if (ps.lin) { const a = ps.lin.predict(p.horizon); h += `<p>Linear: ${fmtArea(Math.max(0, a.y))} km² in ${p.horizon} [${fmtArea(Math.max(0, a.lo))}–${fmtArea(Math.max(0, a.hi))}], slope ${fmtSigned(ps.lin.slope, 2)} km²/yr, R² ${fmtNumber(ps.lin.r2, 2)}.</p>`; }
      if (ps.exp) { const a = ps.exp.predict(p.horizon); h += `<p>Exponential: ${fmtArea(a.y)} km² in ${p.horizon} [${fmtArea(a.lo)}–${fmtArea(a.hi)}], ${fmtSigned(ps.exp.annualPct, 2)}%/yr.</p>`; }
      h += '<p class="note">Statistical extrapolation (fit window ' + p.fitStart + '–' + r.endYear + ').</p>';
    }
    h += '<h3>Observations</h3><div class="table-scroll"><table class="data"><thead><tr><th>Year</th><th>Label</th><th>km²</th></tr></thead><tbody>' +
      ser.map((s) => `<tr><td>${s.year}</td><td>${escapeHtml(labelOf(s))}</td><td>${fmtArea(s.areaKm2)}</td></tr>`).join('') + '</tbody></table></div>';
    if (mb) h += `<h3>Mass balance (${escapeHtml(mb.name || mb.id)})</h3><div class="chart-wrap short"><canvas id="d-mb"></canvas></div>`;
    if (linked.length) h += '<h3>Terminus sites</h3><ul class="plain">' + linked.map((s) => `<li><a href="#" data-site="${escapeHtml(s.id)}">${escapeHtml(s.name)}</a>${s.lat == null ? ' (no map location)' : ''}</li>`).join('') + '</ul>';
    $('detail-body').innerHTML = h;
    panel.hidden = false;

    if (charts['d-area']) charts['d-area'].destroy();
    const maxX = Math.max(last.year, ps.enough ? p.horizon : last.year);
    charts['d-area'] = new Chart($('d-area'), {
      type: 'line',
      data: { datasets: [{ type: 'line', label: 'Observed', data: ser.map((s) => ({ x: s.year, y: s.areaKm2, label: labelOf(s) })), borderColor: DARK, backgroundColor: BLUE, pointRadius: 4, order: 0 },
        ...ps.datasets.map((d) => ({ type: 'line', order: 1, ...d }))] },
      options: { scales: { x: xAxis(first.year, maxX), y: { min: 0, title: { display: true, text: 'km²' } } },
        plugins: { legend: { position: 'bottom', ...legendFilter }, tooltip: { filter: (c) => !c.dataset.label.startsWith('_') } } },
    });
    charts['d-area'].$frameYear = frameYear;
    if (charts['d-mb']) { charts['d-mb'].destroy(); delete charts['d-mb']; }
    if (mb) {
      charts['d-mb'] = new Chart($('d-mb'), {
        type: 'bar',
        data: { datasets: [
          { type: 'bar', label: 'bw', data: mb.series.map((s) => ({ x: s.year, y: s.bw })), backgroundColor: BLUE },
          { type: 'bar', label: 'bs', data: mb.series.map((s) => ({ x: s.year, y: s.bs })), backgroundColor: ORANGE },
          { type: 'line', label: 'ba', data: mb.series.map((s) => ({ x: s.year, y: s.ba })), borderColor: DARK, backgroundColor: DARK, spanGaps: false, pointRadius: 2 },
        ] },
        options: { scales: { x: xAxis(mb.series[0].year, mb.series[mb.series.length - 1].year), y: { title: { display: true, text: 'm w.e.' } } }, plugins: { legend: { position: 'bottom' } } },
      });
    }
  }

  function closeDetail() {
    ui.detailId = null;
    $('detail').hidden = true;
    for (const k of ['d-area', 'd-mb']) if (charts[k]) { charts[k].destroy(); delete charts[k]; }
  }

  // ---------- caveats (static)
  function renderCaveats() {
    const items = [
      'Area is not mass: a glacier can lose mass while its mapped area changes little, and vice versa.',
      'Observation years are irregular (e.g. 1890, 1945, 1963, 1964, 1973, 2000, 2010, then every few years), so rates between observations are averages.',
      '1890 is approximate ("~1890"): it is reconstructed from moraines and maps rather than measured.',
      'The 1963 → 1964 total-area increase (+144 km²) is an inventory/method artifact, not real glacier growth.',
      'Map positions are the GLIMS reference point encoded in each glacier id, not a centroid or outline. Circles are scaled by area; the API has no outlines per year.',
      'Glaciers whose last observation is 1890 or 2000 are unobserved afterwards. Unobserved does not mean vanished.',
      'Terminus site locations are approximate (derived from photo-viewpoint locations, not the measured front); 12 sites have no location.',
      'Units are not documented by the API: mass balance and stakes are assumed to be m w.e.; terminus variation is assumed to be metres.',
      'The stake list was discovered by probing and may be incomplete.',
      'National totals come from the total-area endpoint; per-glacier areas do not sum to it.',
    ];
    $('caveat-list').innerHTML = items.map((t) => `<li>${escapeHtml(t)}</li>`).join('');
    const w = snap.meta.warnings || [];
    $('warn-badge').textContent = String(w.length);
    $('warn-list').innerHTML = w.length ? w.map((x) => `<li>${escapeHtml(x)}</li>`).join('') : '<li>None</li>';
    $('caveat-generated').textContent = fmtDateTime(snap.meta.generatedAt);
  }

  // ---------- init DOM
  function init() {
    const mbSel = $('mb-select');
    mbSel.innerHTML = snap.massBalance.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name || m.id)}</option>`).join('') + '<option value="all">All (ba only)</option>';
    const hof = snap.massBalance.find((m) => m.name === 'Hofsjökull') || snap.massBalance[0];
    ui.mbSel = hof ? hof.id : 'all';
    mbSel.value = ui.mbSel;
    mbSel.onchange = () => { ui.mbSel = mbSel.value; renderMb(lastState); };
    $('ela-toggle').onchange = (e) => { ui.ela = e.target.checked; renderMb(lastState); };

    const ts = $('term-select');
    const groups = new Map();
    for (const s of snap.terminus.sites) (groups.get(s.plotId) || groups.set(s.plotId, []).get(s.plotId)).push(s);
    ts.innerHTML = [...groups.entries()].map(([pid, sites]) => {
      const pl = plotById.get(pid);
      return `<optgroup label="${escapeHtml(pl ? pl.heading : pid)}">` + sites.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.id)})${s.lat == null ? ' (no map location)' : ''}</option>`).join('') + '</optgroup>';
    }).join('');
    if (!siteById.has(ui.termSel) && snap.terminus.sites[0]) ui.termSel = snap.terminus.sites[0].id;
    ts.value = ui.termSel;
    ts.onchange = () => { ui.termSel = ts.value; renderTerminus(lastState); };

    const ss = $('stake-select');
    ss.innerHTML = snap.stakes.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.id)}</option>`).join('');
    if (!snap.stakes.some((s) => s.id === ui.stakeSel) && snap.stakes[0]) ui.stakeSel = snap.stakes[0].id;
    ss.value = ui.stakeSel;
    ss.onchange = () => { ui.stakeSel = ss.value; renderStakes(lastState); };

    $('rank-min').onchange = (e) => { ui.rankMin = e.target.checked; renderAnalysisOnly(); };
    $('rank-search').oninput = (e) => { ui.rankSearch = e.target.value; renderAnalysisOnly(); };
    $('rank-more').onclick = () => { ui.rankAll = !ui.rankAll; renderAnalysisOnly(); };
    $('rank-table').addEventListener('click', (e) => {
      const th = e.target.closest('th.sortable');
      if (th) {
        const k = th.dataset.k;
        if (ui.rankKey === k) ui.rankDir = -ui.rankDir; else { ui.rankKey = k; ui.rankDir = k === 'name' ? 1 : 1; }
        renderAnalysisOnly();
        return;
      }
      const tr = e.target.closest('tr[data-id]');
      if (tr) handlers.onOpenGlacier(tr.dataset.id);
    });
    $('term-table').addEventListener('click', (e) => { const tr = e.target.closest('tr[data-site]'); if (tr) selectTerminus(tr.dataset.site, true); });
    $('detail-close').onclick = closeDetail;
    $('detail-body').addEventListener('click', (e) => {
      const a = e.target.closest('a[data-site]');
      if (a) { e.preventDefault(); selectTerminus(a.dataset.site, true); }
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('detail').hidden) closeDetail(); });
    $('footer-generated').textContent = fmtDateTime(snap.meta.generatedAt);
    $('snapshot-date').textContent = `Snapshot: ${fmtDateTime(snap.meta.generatedAt)}`;
    renderCaveats();
  }

  function renderAnalysisOnly() { if (lastState) renderAnalysis(lastState, summarizeTotal(snap.totalArea, lastState.range.startYear, lastState.range.endYear)); }

  function selectStake(id) {
    if (!snap.stakes.some((s) => s.id === id)) return;
    ui.stakeSel = id; $('stake-select').value = id;
    if (lastState) renderStakes(lastState);
  }
  function selectTerminus(id, scroll) {
    if (!siteById.has(id)) return;
    ui.termSel = id; $('term-select').value = id;
    if (lastState) renderTerminus(lastState);
    if (scroll) $('card-terminus').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function openGlacier(id) {
    if (!glacierById.has(id)) return;
    ui.detailId = id;
    if (lastState) renderDetail(lastState);
  }

  function renderAll(st) {
    lastState = st;
    frameYear = st.frameYear;
    const sum = summarizeTotal(snap.totalArea, st.range.startYear, st.range.endYear);
    renderKpis(st, sum);
    renderAnalysis(st, sum);
    renderTotal(st, sum);
    renderMb(st);
    renderTerminus(st);
    renderStakes(st);
    renderPred(st);
    if (ui.detailId) renderDetail(st);
    setFrame(st);
  }

  function setFrame(st) {
    lastState = st;
    frameYear = st.frameYear;
    for (const ch of Object.values(charts)) { ch.$frameYear = frameYear; ch.draw(); }
  }

  init();
  return { renderAll, setFrame, selectStake, selectTerminus, openGlacier, closeDetail, isDetailOpen: () => !$('detail').hidden };
}
