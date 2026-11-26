// Pure analysis functions (no DOM). Runs in the browser and in Node tests.
import { displayName } from './format.js';

export function parseYear(dateStr) {
  const d = parseDate(dateStr);
  return d ? d.y : null;
}

function parseDate(str) {
  if (typeof str !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1) return null;
  const dim = [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  if (d > dim) return null;
  return { y, mo, d };
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

export function todayISO(now = new Date()) {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function validateRange(startStr, endStr, { minYear = 1838, today = todayISO() } = {}) {
  const errors = [];
  const notices = [];
  let s = parseDate(startStr);
  let e = parseDate(endStr);
  if (!s || !e) {
    return { ok: false, start: null, end: null, startYear: null, endYear: null, singleYear: false,
      errors: ['Please choose both a start and an end date.'], notices };
  }
  let start = startStr, end = endStr;
  const minDate = `${pad(minYear, 4)}-01-01`;
  if (start < minDate) {
    start = minDate;
    notices.push(`Data begins in ${minYear}; start date moved to ${minDate}.`);
  }
  if (end > today) {
    end = today;
    notices.push("End date can't be in the future; use Projection mode or the Predictions panel for future years.");
  }
  if (start > today) {
    start = today;
    notices.push("Start date can't be in the future; moved to today.");
  }
  if (start > end) {
    return { ok: false, start, end, startYear: parseYear(start), endYear: parseYear(end), singleYear: false,
      errors: ['Start date must be on or before the end date.'], notices };
  }
  const startYear = parseYear(start), endYear = parseYear(end);
  return { ok: true, start, end, startYear, endYear, singleYear: startYear === endYear, errors, notices };
}

// Keep finite entries, sort by year, keep the first entry per year.
function cleanSeries(series, field = 'areaKm2') {
  const out = [];
  const seen = new Set();
  for (const d of (series || []).filter((x) => x && Number.isFinite(x.year) && Number.isFinite(x[field])).sort((a, b) => a.year - b.year)) {
    if (seen.has(d.year)) continue;
    seen.add(d.year);
    out.push(d);
  }
  return out;
}

export function valueAtYear(series, year) {
  series = cleanSeries(series);
  if (!series.length || !Number.isFinite(year)) return { areaKm2: null, kind: 'none' };
  const first = series[0], last = series[series.length - 1];
  if (year < first.year) return { areaKm2: null, kind: 'none' };
  if (year > last.year) return { areaKm2: last.areaKm2, kind: 'stale', fromYear: last.year, toYear: last.year };
  let lo = 0, hi = series.length - 1;
  while (lo < hi) { // first index with series[i].year >= year
    const mid = (lo + hi) >> 1;
    if (series[mid].year < year) lo = mid + 1; else hi = mid;
  }
  const b = series[lo];
  if (b.year === year) return { areaKm2: b.areaKm2, kind: 'observed', fromYear: year, toYear: year };
  const a = series[lo - 1];
  const t = (year - a.year) / (b.year - a.year);
  return { areaKm2: a.areaKm2 + t * (b.areaKm2 - a.areaKm2), kind: 'interpolated', fromYear: a.year, toYear: b.year };
}

export function pctChange(from, to) {
  if (from == null || to == null || !Number.isFinite(from) || !Number.isFinite(to) || from === 0) return null;
  return ((to - from) / from) * 100;
}

const T95 = [null, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145,
  2.131, 2.120, 2.110, 2.101, 2.093, 2.086, 2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042];

export function tCrit95(df) {
  if (!(df >= 1)) return null;
  const d = Math.floor(df);
  return d <= 30 ? T95[d] : 1.96;
}

export function linearFit(points) {
  const pts = (points || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
  const n = pts.length;
  if (n < 3) return null;
  const xm = pts.reduce((a, p) => a + p.x, 0) / n;
  const ym = pts.reduce((a, p) => a + p.y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { sxx += (p.x - xm) ** 2; sxy += (p.x - xm) * (p.y - ym); syy += (p.y - ym) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = ym - slope * xm;
  let ssr = 0;
  for (const p of pts) ssr += (p.y - (intercept + slope * p.x)) ** 2;
  if (ssr < 1e-12 * Math.max(1, syy)) ssr = 0;
  const r2 = syy === 0 ? 1 : Math.max(0, 1 - ssr / syy);
  const s = Math.sqrt(ssr / (n - 2));
  const t = tCrit95(n - 2);
  return {
    slope, intercept, r2, n, s, xMean: xm, sxx,
    predict(x) {
      const y = intercept + slope * x;
      const half = t * s * Math.sqrt(1 + 1 / n + ((x - xm) ** 2) / sxx);
      return { y, lo: y - half, hi: y + half };
    },
  };
}

export function expFit(points) {
  const usable = (points || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y) && p.y > 0)
    .map((p) => ({ x: p.x, y: Math.log(p.y) }));
  const f = linearFit(usable);
  if (!f) return null;
  return {
    slope: f.slope, intercept: f.intercept, r2: f.r2, n: f.n, s: f.s,
    annualPct: (Math.exp(f.slope) - 1) * 100,
    predict(x) {
      const p = f.predict(x);
      return { y: Math.exp(p.y), lo: Math.exp(p.lo), hi: Math.exp(p.hi) };
    },
  };
}

// First integer year at which the linear fit reaches <= 0, or null (slope >= 0 or beyond maxYear).
export function yearReachingZero(fit, maxYear = 2300) {
  if (!fit || !(fit.slope < 0)) return null;
  const y = Math.ceil(-fit.intercept / fit.slope);
  return y <= maxYear ? y : null;
}

export function summarizeTotal(totalArea, startYear, endYear) {
  const all = cleanSeries(totalArea);
  const inR = all.filter((d) => d.year >= startYear && d.year <= endYear);
  const base = all[0] || null;
  const upToEnd = all.filter((d) => d.year <= endYear);
  const lastUpTo = upToEnd[upToEnd.length - 1] || null;
  const out = {
    n: inR.length, startYear, endYear,
    firstYear: null, lastYear: null, firstArea: null, lastArea: null,
    deltaKm2: null, deltaPct: null, ratePerYr: null, trend: null,
    singleYear: startYear === endYear,
    nearest: null,
    baselineYear: base ? base.year : null, baselineArea: base ? base.areaKm2 : null,
    latestYear: lastUpTo ? lastUpTo.year : null, latestArea: lastUpTo ? lastUpTo.areaKm2 : null,
    pctSinceBaseline: base && lastUpTo ? pctChange(base.areaKm2, lastUpTo.areaKm2) : null,
    periods: [],
  };
  if (!inR.length) {
    const before = all.filter((d) => d.year < startYear).pop() || null;
    const after = all.find((d) => d.year > endYear) || null;
    out.nearest = { before: before ? before.year : null, after: after ? after.year : null };
    return out;
  }
  const f = inR[0], l = inR[inR.length - 1];
  out.firstYear = f.year; out.lastYear = l.year; out.firstArea = f.areaKm2; out.lastArea = l.areaKm2;
  if (inR.length >= 2) {
    out.deltaKm2 = l.areaKm2 - f.areaKm2;
    out.deltaPct = pctChange(f.areaKm2, l.areaKm2);
    out.ratePerYr = l.year !== f.year ? out.deltaKm2 / (l.year - f.year) : null;
  }
  const fit = linearFit(inR.map((d) => ({ x: d.year, y: d.areaKm2 })));
  if (fit) out.trend = { slope: fit.slope, s: fit.s, r2: fit.r2, n: fit.n, slopeSE: fit.s / Math.sqrt(fit.sxx) };
  for (let i = 1; i < inR.length; i++) {
    const a = inR[i - 1], b = inR[i];
    out.periods.push({
      fromYear: a.year, toYear: b.year, midYear: (a.year + b.year) / 2,
      deltaKm2: b.areaKm2 - a.areaKm2, ratePerYr: (b.areaKm2 - a.areaKm2) / (b.year - a.year),
    });
  }
  return out;
}

export function rankGlaciers(glaciers, startYear, endYear, { minAreaKm2 = 1 } = {}) {
  const rows = [];
  let insufficient = 0, belowMin = 0;
  for (const g of glaciers || []) {
    const obs = cleanSeries(g.series).filter((s) => s.year >= startYear && s.year <= endYear);
    if (obs.length < 2) { insufficient++; continue; }
    const f = obs[0], l = obs[obs.length - 1];
    if (minAreaKm2 > 0 && f.areaKm2 < minAreaKm2) { belowMin++; continue; }
    const deltaKm2 = l.areaKm2 - f.areaKm2;
    const deltaPct = pctChange(f.areaKm2, l.areaKm2);
    rows.push({
      id: g.id, name: displayName(g), firstYear: f.year, lastYear: l.year, firstKm2: f.areaKm2, lastKm2: l.areaKm2,
      deltaKm2, deltaPct, pctPerYr: deltaPct == null ? null : deltaPct / (l.year - f.year),
    });
  }
  rows.sort((a, b) => (a.deltaPct == null) - (b.deltaPct == null) || a.deltaPct - b.deltaPct || (a.id < b.id ? -1 : 1));
  return { rows, ranked: rows.length, insufficient, belowMin, total: (glaciers || []).length };
}

export function terminusCumulative(rows, startYear, endYear) {
  const used = (rows || []).filter((r) => r.yr1 >= startYear && r.yr2 <= endYear && Number.isFinite(r.m))
    .sort((a, b) => a.yr2 - b.yr2 || a.yr1 - b.yr1);
  if (!used.length) return { totalM: 0, years: null, ratePerYr: null, rowsUsed: 0, series: [] };
  let cum = 0;
  const series = used.map((r) => { cum += r.m; return { year: r.yr2, cumM: cum }; });
  const minY1 = Math.min(...used.map((r) => r.yr1));
  const maxY2 = Math.max(...used.map((r) => r.yr2));
  const years = maxY2 - minY1;
  return { totalM: cum, years, ratePerYr: years > 0 ? cum / years : null, rowsUsed: used.length, series, firstYear: minY1, lastYear: maxY2 };
}

export function rankTerminus(terminus, startYear, endYear) {
  const sites = (terminus && terminus.sites) || [];
  const variations = (terminus && terminus.variations) || {};
  const byId = new Map(sites.map((s) => [s.id, s]));
  const ids = new Set([...Object.keys(variations)]);
  const rows = [];
  for (const id of ids) {
    const c = terminusCumulative(variations[id], startYear, endYear);
    if (!c.rowsUsed) continue;
    const s = byId.get(id);
    rows.push({ id, name: s ? s.name : id, totalM: c.totalM, years: c.years, ratePerYr: c.ratePerYr, rowsUsed: c.rowsUsed,
      located: !!(s && s.lat != null && s.lon != null) });
  }
  rows.sort((a, b) => a.totalM - b.totalM || (a.id < b.id ? -1 : 1));
  return {
    rows, count: rows.length,
    advancing: rows.filter((r) => r.totalM > 0).length,
    retreating: rows.filter((r) => r.totalM < 0).length,
  };
}

export function massBalanceSummary(mb, startYear, endYear) {
  return (mb || []).map((g) => {
    const vals = (g.series || []).filter((s) => s.year >= startYear && s.year <= endYear && Number.isFinite(s.ba));
    const n = vals.length;
    const cum = vals.reduce((a, s) => a + s.ba, 0);
    return {
      id: g.id, name: g.name || g.id, n, meanBa: n ? cum / n : null, cumBa: n ? cum : null,
      negYears: vals.filter((s) => s.ba < 0).length,
      firstYear: n ? vals[0].year : null, lastYear: n ? vals[n - 1].year : null,
    };
  });
}

// Linear projection for one glacier's area series (map projection mode / detail panel).
export function projectGlacier(series, fitStartYear, fitEndYear, year) {
  if (!Number.isFinite(year) || !Number.isFinite(fitStartYear) || !Number.isFinite(fitEndYear)) return { ok: false, reason: 'invalid', n: 0 };
  const pts = cleanSeries(series).filter((s) => s.year >= fitStartYear && s.year <= fitEndYear)
    .map((s) => ({ x: s.year, y: s.areaKm2 }));
  const fit = linearFit(pts);
  if (!fit) return { ok: false, reason: 'insufficient', n: pts.length };
  const p = fit.predict(year);
  const zeroYear = fit.slope < 0 ? Math.ceil(-fit.intercept / fit.slope) : null;
  return {
    ok: true, n: fit.n, areaKm2: Math.max(0, p.y), lo: Math.max(0, p.lo), hi: Math.max(0, p.hi),
    zero: p.y <= 0, zeroYear, slope: fit.slope, r2: fit.r2,
  };
}
