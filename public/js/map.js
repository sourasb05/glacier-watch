// Leaflet map: glacier circles, terminus markers, stake markers, legend. Markers are created once and restyled per frame.
import { valueAtYear, pctChange, projectGlacier, terminusCumulative } from './analysis.js';
import { fmtArea, fmtPct, fmtSigned, displayName, escapeHtml, fmtNumber } from './format.js';

const L = window.L;

export const BUCKETS = [
  { max: -50, color: '#7f0000', label: '< −50%' },
  { max: -30, color: '#c62828', label: '−50 to −30%' },
  { max: -15, color: '#ef6c00', label: '−30 to −15%' },
  { max: -5, color: '#fbc02d', label: '−15 to −5%' },
  { max: 5, color: '#9e9e9e', label: '−5 to +5%' },
  { max: Infinity, color: '#1e88e5', label: '> +5%' },
];

export function bucketColor(pct) {
  if (pct == null || !Number.isFinite(pct)) return '#9e9e9e';
  if (pct < -50) return BUCKETS[0].color;
  if (pct < -30) return BUCKETS[1].color;
  if (pct < -15) return BUCKETS[2].color;
  if (pct < -5) return BUCKETS[3].color;
  if (pct <= 5) return BUCKETS[4].color;
  return BUCKETS[5].color;
}

export function radiusFor(areaKm2) {
  return Math.min(40, Math.max(3, 2.2 * Math.pow(Math.max(0, areaKm2), 0.4)));
}

function terminusColor(cum, rowsUsed) {
  if (!rowsUsed) return { bg: '#ffffff', border: '#9e9e9e' };
  if (cum < -500) return { bg: '#7f0000', border: '#333' };
  if (cum < -50) return { bg: '#c62828', border: '#333' };
  if (cum <= 50) return { bg: '#9e9e9e', border: '#333' };
  return { bg: '#1e88e5', border: '#333' };
}

export function createMap(el, snap, handlers) {
  const map = L.map(el, { zoomControl: true, preferCanvas: false });
  map.fitBounds([[63.2, -24.6], [66.6, -13.3]]);
  let tileFailed = false;
  const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  }).addTo(map);
  // Show the "offline" banner only when no tile has loaded at all; a few failed
  // tiles (e.g. a rate-limited request) while others load is not "offline".
  let tilesLoaded = 0;
  tiles.on('tileload', () => {
    tilesLoaded++;
    const b = document.getElementById('tile-banner');
    if (tileFailed && b) { b.hidden = true; tileFailed = false; }
  });
  tiles.on('tileerror', () => {
    if (tileFailed || tilesLoaded > 0) return;
    tileFailed = true;
    const b = document.getElementById('tile-banner');
    if (b) b.hidden = false;
  });

  const glacierLayer = L.layerGroup().addTo(map);
  const terminusLayer = L.layerGroup().addTo(map);
  const stakeLayer = L.layerGroup();
  L.control.layers(null, { Glaciers: glacierLayer, 'Terminus sites': terminusLayer, Stakes: stakeLayer }, { collapsed: true }).addTo(map);

  // Glaciers (largest first so small ones are drawn on top)
  const maxArea = (g) => g.series.reduce((m, s) => Math.max(m, s.areaKm2), 0);
  const gl = snap.glaciers.filter((g) => g.lat != null && g.lon != null && g.series.length)
    .sort((a, b) => maxArea(b) - maxArea(a))
    .map((g) => {
      const marker = L.circleMarker([g.lat, g.lon], { radius: 3, color: '#333', weight: 1, fillColor: '#9e9e9e', fillOpacity: 0.7 });
      const rec = { g, marker, html: '' };
      marker.bindTooltip(() => rec.html, { sticky: true });
      marker.on('click', () => handlers.onGlacier && handlers.onGlacier(g.id));
      marker.addTo(glacierLayer);
      return rec;
    });

  // Terminus sites
  const tsites = snap.terminus.sites.filter((s) => s.lat != null && s.lon != null).map((s) => {
    const span = document.createElement('span');
    const icon = L.divIcon({ className: 'term-icon', html: '<span></span>', iconSize: [10, 10], iconAnchor: [5, 5] });
    const marker = L.marker([s.lat, s.lon], { icon });
    const plot = snap.terminus.plots.find((p) => p.id === s.plotId);
    const rec = { s, marker, plot, color: { bg: '#fff', border: '#9e9e9e' }, html: '' };
    const apply = () => {
      const e = marker.getElement();
      const inner = e && e.firstChild;
      if (inner) { inner.style.background = rec.color.bg; inner.style.borderColor = rec.color.border; }
    };
    rec.apply = apply;
    marker.on('add', apply);
    marker.bindTooltip(() => rec.html, { sticky: true });
    marker.on('click', () => handlers.onTerminus && handlers.onTerminus(s.id));
    marker.addTo(terminusLayer);
    void span;
    return rec;
  });
  const unlocated = snap.terminus.sites.length - tsites.length;

  // Stakes
  const stakes = snap.stakes.filter((s) => s.lat != null && s.lon != null).map((s) => {
    const marker = L.circleMarker([s.lat, s.lon], { radius: 5, color: '#222', weight: 1, fillColor: '#9e9e9e', fillOpacity: 0.85 });
    const rec = { s, marker, html: '' };
    marker.bindTooltip(() => rec.html, { sticky: true });
    marker.on('click', () => handlers.onStake && handlers.onStake(s.id));
    marker.addTo(stakeLayer);
    return rec;
  });

  // Legend
  const legend = L.control({ position: 'bottomright' });
  legend.onAdd = () => {
    const d = L.DomUtil.create('div', 'legend');
    d.innerHTML =
      '<strong>Glacier area change</strong>' +
      BUCKETS.map((b) => `<div><span class="sw ci" style="background:${b.color}"></span>${b.label}</div>`).join('') +
      '<div>Circle size = area. Dashed = no newer observation.</div>' +
      '<b>Terminus (cumulative)</b>' +
      '<div><span class="sw sq" style="background:#7f0000"></span>&lt; −500 m</div>' +
      '<div><span class="sw sq" style="background:#c62828"></span>−500 to −50 m</div>' +
      '<div><span class="sw sq" style="background:#9e9e9e"></span>±50 m</div>' +
      '<div><span class="sw sq" style="background:#1e88e5"></span>&gt; +50 m</div>' +
      '<div><span class="sw sq" style="background:#fff"></span>no data</div>' +
      (unlocated ? `<div>${unlocated} sites have no map location.</div>` : '');
    L.DomEvent.disableClickPropagation(d);
    return d;
  };
  legend.addTo(map);

  function glacierInfo(rec, st) {
    const { g } = rec;
    const Y = st.frameYear;
    const series = g.series;
    const baseV = valueAtYear(series, st.range.startYear);
    const baseline = baseV.kind === 'none' ? series[0].areaKm2 : baseV.areaKm2;
    const baseYear = baseV.kind === 'none' ? series[0].year : st.range.startYear;
    let area, kind, note = '', zeroRing = false, fade = false;
    if (st.projection.on && Y > st.todayYear) {
      const p = projectGlacier(series, st.fitStartYear, st.maxObsYear, Y);
      if (p.ok) {
        area = p.areaKm2; kind = 'projected';
        note = 'Projection (linear trend, statistical extrapolation)';
        if (p.zero) { zeroRing = true; note = `projected to reach 0 km² by ${p.zeroYear}`; }
      } else {
        area = series[series.length - 1].areaKm2; kind = 'noproj'; fade = true;
        note = 'No projection (insufficient data)';
      }
    } else {
      const v = valueAtYear(series, Y);
      kind = v.kind; area = v.areaKm2;
      if (kind === 'observed') note = `observed ${Y}`;
      else if (kind === 'interpolated') note = `interpolated between ${v.fromYear} and ${v.toYear}`;
      else if (kind === 'stale') note = `last observed ${v.fromYear}`;
    }
    return { area, kind, note, zeroRing, fade, baseline, baseYear, pct: area == null ? null : pctChange(baseline, area) };
  }

  function update(st, { rangeChanged = true } = {}) {
    // glaciers
    for (const rec of gl) {
      const info = glacierInfo(rec, st);
      const m = rec.marker;
      if (info.kind === 'none') {
        m.setStyle({ fill: false, stroke: false });
        rec.html = '';
        continue;
      }
      const stale = info.kind === 'stale' || info.fade;
      if (info.zeroRing) {
        m.setStyle({ fill: false, stroke: true, color: '#757575', weight: 2, dashArray: '1 3', fillOpacity: 0 });
        m.setRadius(3);
      } else {
        m.setStyle({
          fill: true, stroke: true, color: '#333', weight: 1, fillColor: bucketColor(info.pct),
          fillOpacity: stale ? 0.25 : 0.75, dashArray: stale ? '3' : (info.kind === 'projected' ? '1 3' : null),
        });
        m.setRadius(radiusFor(info.area));
      }
      const name = escapeHtml(displayName(rec.g));
      rec.html = info.zeroRing
        ? `<strong>${name}</strong><br>${escapeHtml(info.note)}`
        : `<strong>${name}</strong><br>${fmtArea(info.area)} km² (${escapeHtml(info.note)})<br>` +
          `${fmtPct(info.pct)} since ${info.baseYear}` + (info.kind === 'projected' ? '<br><em>PROJECTION</em>' : '');
    }
    // terminus
    for (const rec of tsites) {
      const rows = snap.terminus.variations[rec.s.id] || [];
      const c = terminusCumulative(rows, st.range.startYear, st.frameYear);
      rec.color = terminusColor(c.totalM, c.rowsUsed);
      rec.apply();
      const last = rows.length ? rows[rows.length - 1] : null;
      rec.html = `<strong>${escapeHtml(rec.s.name)}</strong><br>${escapeHtml(rec.plot ? rec.plot.heading : '')}<br>` +
        `<em>approx. location</em><br>` +
        (c.rowsUsed ? `Cumulative ${st.range.startYear}–${st.frameYear}: ${fmtSigned(c.totalM, 0)} m` : `No measurements in ${st.range.startYear}–${st.frameYear}`) +
        (last ? `<br>Last interval measured: ${last.yr1}–${last.yr2}` : '');
    }
    if (rangeChanged) {
      for (const rec of stakes) {
        const vals = rec.s.series.filter((d) => d.year >= st.range.startYear && d.year <= st.range.endYear && Number.isFinite(d.ba));
        const mean = vals.length ? vals.reduce((a, d) => a + d.ba, 0) / vals.length : null;
        rec.marker.setStyle({ fillColor: mean == null ? '#9e9e9e' : mean < 0 ? '#c62828' : '#1e88e5' });
        const yrs = rec.s.series.map((d) => d.year);
        rec.html = `<strong>Stake ${escapeHtml(rec.s.id)}</strong><br>Elevation: ${rec.s.elevation != null ? fmtNumber(rec.s.elevation, 0) + ' m' : 'n/a'}<br>` +
          `Years: ${yrs[0]}–${yrs[yrs.length - 1]} (${yrs.length})<br>Mean ba in range: ${mean == null ? 'n/a' : fmtSigned(mean, 2) + ' m w.e.'}`;
      }
    }
  }

  function destroy() { map.remove(); }
  return { map, update, destroy, invalidate: () => map.invalidateSize(), refit: () => { map.invalidateSize(); map.fitBounds([[63.2, -24.6], [66.6, -13.3]]); } };
}
