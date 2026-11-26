// Bootstrap, state and wiring.
import { validateRange, todayISO, parseYear } from './analysis.js';
import { createMap } from './map.js';
import { createDashboard } from './dashboard.js';
import { fmtDateTime, escapeHtml } from './format.js';

const $ = (id) => document.getElementById(id);

function toast(msg, ms = 5000) {
  const t = $('toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

function fatal(msg) {
  const f = $('fatal');
  f.innerHTML = msg;
  f.hidden = false;
}

async function loadSnapshot() {
  let res;
  try { res = await fetch('/api/snapshot', { cache: 'no-store' }); }
  catch { throw new Error('Could not reach the local server.'); }
  if (!res.ok) throw new Error('NO_SNAPSHOT');
  return res.json();
}

async function main() {
  let snap;
  try { snap = await loadSnapshot(); }
  catch (e) {
    fatal('No data snapshot found. Run <code>npm run fetch-data</code> (needs internet).' + (e.message !== 'NO_SNAPSHOT' ? ' (' + escapeHtml(e.message) + ')' : ''));
    $('snapshot-date').textContent = 'Snapshot: none';
    return;
  }
  const cov = snap.meta.coverage;
  const today = todayISO();
  const todayYear = parseYear(today);
  const minYear = cov.minYear;

  const state = {
    range: null, frameYear: todayYear, today, todayYear, maxObsYear: cov.maxObsYear,
    projection: { on: false }, pred: { fitChoice: '2000', fitStart: 2000, horizon: 2050, model: 'both' },
    fitStartYear: 2000, playing: false,
  };

  const startEl = $('start-date'), endEl = $('end-date'), applyBtn = $('apply-btn'), slider = $('year-slider'), playBtn = $('play-btn');
  startEl.min = `${minYear}-01-01`; startEl.max = today; endEl.min = `${minYear}-01-01`; endEl.max = today;

  const dash = createDashboard(snap, {
    onOpenGlacier: (id) => dash.openGlacier(id),
  });
  const mapCtl = createMap($('map'), snap, {
    onGlacier: (id) => dash.openGlacier(id),
    onStake: (id) => { dash.selectStake(id); toast(`Stake ${id} selected in the Stakes chart below.`, 3000); },
    onTerminus: (id) => { dash.selectTerminus(id, false); toast('Site selected in the Terminus chart below.', 3000); },
  });

  // observed counts per year
  const yearCounts = new Map();
  for (const g of snap.glaciers) for (const s of g.series) yearCounts.set(s.year, (yearCounts.get(s.year) || 0) + 1);

  function resolveFit() {
    const c = state.pred.fitChoice;
    state.pred.fitStart = c === 'range' ? (state.range ? state.range.startYear : 1890) : Number(c);
    state.fitStartYear = state.pred.fitStart;
  }

  // ---- frame
  function setFrame(y, { skipMap = false } = {}) {
    state.frameYear = y;
    slider.value = String(y);
    $('frame-year').textContent = String(y);
    const n = yearCounts.get(y) || 0;
    const projected = state.projection.on && y > state.todayYear;
    $('frame-sub').textContent = projected ? 'Projected (statistical extrapolation)' : `Observed this year: ${n} glaciers`;
    const b = $('stale-banner');
    if (y > state.maxObsYear) { b.hidden = false; b.textContent = `No observations after ${state.maxObsYear}. Showing latest known values.`; } else b.hidden = true;
    $('proj-badge').hidden = !projected;
    if (!skipMap) mapCtl.update(state, { rangeChanged: false });
    dash.setFrame(state);
  }

  function sliderBounds() {
    const r = state.range;
    const max = state.projection.on ? Math.max(state.pred.horizon, r.endYear) : r.endYear;
    slider.min = String(r.startYear);
    slider.max = String(max);
    const single = r.singleYear && !state.projection.on;
    slider.disabled = single;
    playBtn.disabled = single;
    return max;
  }

  // ---- playback
  let timer = null;
  function stopPlay() {
    clearTimeout(timer); timer = null;
    state.playing = false;
    playBtn.textContent = 'Play';
  }
  function tick() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!state.playing) return;
      const max = Number(slider.max);
      if (state.frameYear >= max) { stopPlay(); return; }
      setFrame(state.frameYear + 1);
      if (state.frameYear >= max) stopPlay(); else tick();
    }, Number($('speed-select').value));
  }
  function startPlay() {
    if (playBtn.disabled) return;
    const min = Number(slider.min), max = Number(slider.max);
    if (state.frameYear >= max || state.frameYear < min) setFrame(min);
    state.playing = true;
    playBtn.textContent = 'Pause';
    tick();
  }
  playBtn.onclick = () => (state.playing ? stopPlay() : startPlay());
  $('speed-select').onchange = () => { if (state.playing) tick(); };
  slider.addEventListener('input', () => { stopPlay(); setFrame(Number(slider.value)); });

  // ---- range
  function showMessages(v) {
    const m = $('range-messages');
    m.innerHTML = v.errors.map((e) => `<div class="err">${escapeHtml(e)}</div>`).join('') + v.notices.map((e) => `<div class="info">${escapeHtml(e)}</div>`).join('');
  }
  let sticky = null; // notices from the last clamp, kept until the inputs change
  function validateInputs(writeBack) {
    const v = validateRange(startEl.value, endEl.value, { minYear, today });
    if (v.notices.length) sticky = { notices: v.notices, start: v.start, end: v.end };
    else if (sticky && sticky.start === v.start && sticky.end === v.end) v.notices = sticky.notices;
    else sticky = null;
    showMessages(v);
    applyBtn.disabled = !v.ok;
    if (writeBack && v.start && v.end) { if (startEl.value !== v.start) startEl.value = v.start; if (endEl.value !== v.end) endEl.value = v.end; }
    return v;
  }
  function applyRange(v) {
    if (!v || !v.ok) return;
    stopPlay();
    state.range = { start: v.start, end: v.end, startYear: v.startYear, endYear: v.endYear, singleYear: v.singleYear };
    resolveFit();
    sliderBounds();
    state.frameYear = v.endYear;
    dash.renderAll(state);
    mapCtl.update(state, { rangeChanged: true });
    setFrame(v.endYear, { skipMap: true });
    showMessages({ errors: [], notices: v.notices });
  }
  startEl.addEventListener('input', () => validateInputs(false));
  endEl.addEventListener('input', () => validateInputs(false));
  startEl.addEventListener('change', () => validateInputs(true));
  endEl.addEventListener('change', () => validateInputs(true));
  applyBtn.onclick = () => { const v = validateInputs(true); if (v.ok) applyRange(v); };
  for (const el of [startEl, endEl]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = validateInputs(true); if (v.ok) applyRange(v); } });

  function preset(kind) {
    let s;
    if (kind === 'all') s = `${String(cov.defaultStartYear).padStart(4, '0')}-01-01`;
    else if (kind === '2000') s = '2000-01-01';
    else {
      const [y, mo, d] = today.split('-');
      const yy = Number(y) - 10;
      s = `${String(yy).padStart(4, '0')}-${mo}-${mo === '02' && d === '29' ? '28' : d}`;
    }
    startEl.value = s; endEl.value = today;
    const v = validateInputs(true);
    if (v.ok) applyRange(v);
  }
  document.querySelectorAll('[data-preset]').forEach((b) => { b.onclick = () => preset(b.dataset.preset); });
  $('preset-all').innerHTML = `All (${cov.defaultStartYear}&ndash;today)`;

  // ---- projection + predictions controls
  $('proj-toggle').onchange = (e) => {
    stopPlay();
    state.projection.on = e.target.checked;
    const max = sliderBounds();
    setFrame(Math.min(state.frameYear, max));
  };
  $('pred-fit').onchange = (e) => { state.pred.fitChoice = e.target.value; resolveFit(); dash.renderAll(state); mapCtl.update(state, { rangeChanged: false }); };
  $('pred-horizon').onchange = (e) => {
    state.pred.horizon = Number(e.target.value);
    stopPlay();
    const max = sliderBounds();
    state.frameYear = Math.min(state.frameYear, max);
    dash.renderAll(state);
    setFrame(state.frameYear);
  };
  $('pred-model').onchange = (e) => { state.pred.model = e.target.value; dash.renderAll(state); };

  // ---- refresh
  const refreshBtn = $('refresh-btn');
  refreshBtn.onclick = async () => {
    refreshBtn.disabled = true;
    refreshBtn.querySelector('.spinner').hidden = false;
    refreshBtn.querySelector('.label').textContent = 'Refreshing...';
    try {
      const res = await fetch('/api/refresh', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) {
        try { sessionStorage.setItem('gw-toast', `Data refreshed (${body.generatedAt})`); } catch { /* ignore */ }
        location.reload();
        return;
      }
      throw new Error(body.error || `HTTP ${res.status}`);
    } catch {
      toast(`Could not reach the IMO API; still showing data from ${fmtDateTime(snap.meta.generatedAt)}`, 7000);
    } finally {
      refreshBtn.disabled = false;
      refreshBtn.querySelector('.spinner').hidden = true;
      refreshBtn.querySelector('.label').textContent = 'Refresh data';
    }
  };
  $('tile-banner-close').onclick = () => { $('tile-banner').hidden = true; };

  // ---- go
  try { const m = sessionStorage.getItem('gw-toast'); if (m) { sessionStorage.removeItem('gw-toast'); toast(m); } } catch { /* ignore */ }
  startEl.value = `${String(cov.defaultStartYear).padStart(4, '0')}-01-01`;
  endEl.value = today;
  const v0 = validateInputs(true);
  applyRange(v0);
  setTimeout(() => mapCtl.refit(), 200);
  window.addEventListener('resize', () => mapCtl.invalidate());
  window.__glacierWatch = { state, snap };
}

main().catch((e) => { console.error(e); fatal('Something went wrong while starting the app: ' + escapeHtml(e.message || String(e))); });
