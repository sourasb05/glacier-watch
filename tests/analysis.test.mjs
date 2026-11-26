import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseYear, todayISO, validateRange, valueAtYear, pctChange, linearFit, expFit, tCrit95, yearReachingZero,
  summarizeTotal, rankGlaciers, terminusCumulative, rankTerminus, massBalanceSummary, projectGlacier,
} from '../public/js/analysis.js';
import { fmtArea, fmtPct, fmtSigned, displayName, fmtNumber, escapeHtml, labelOf } from '../public/js/format.js';

const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('parseYear parses ISO strings and rejects junk', () => {
  assert.equal(parseYear('2026-01-01'), 2026);
  assert.equal(parseYear('2025-12-31'), 2025);
  assert.equal(parseYear('1838-01-01'), 1838);
  assert.equal(parseYear(''), null);
  assert.equal(parseYear('2025'), null);
  assert.equal(parseYear('2025-13-01'), null);
  assert.equal(parseYear('2025-02-30'), null);
  assert.equal(parseYear('2024-02-29'), 2024);
  assert.equal(parseYear(null), null);
  assert.equal(parseYear(undefined), null);
  assert.equal(parseYear('not a date'), null);
});

test('todayISO uses local date parts', () => {
  assert.equal(todayISO(new Date(2026, 10, 26, 23, 59)), '2026-11-26');
  assert.equal(todayISO(new Date(2026, 0, 1, 0, 0)), '2026-01-01');
});

const opts = { minYear: 1838, today: '2026-11-26' };

test('validateRange: normal range', () => {
  const v = validateRange('1890-01-01', '2026-11-26', opts);
  assert.equal(v.ok, true);
  assert.equal(v.startYear, 1890);
  assert.equal(v.endYear, 2026);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.notices, []);
});

test('validateRange: empty or unparseable', () => {
  for (const [a, b] of [['', '2000-01-01'], ['2000-01-01', ''], ['x', 'y'], [null, undefined]]) {
    const v = validateRange(a, b, opts);
    assert.equal(v.ok, false);
    assert.deepEqual(v.errors, ['Please choose both a start and an end date.']);
  }
});

test('validateRange: start after end is an error, no swap', () => {
  const v = validateRange('2010-05-01', '2000-01-01', opts);
  assert.equal(v.ok, false);
  assert.deepEqual(v.errors, ['Start date must be on or before the end date.']);
  assert.equal(v.start, '2010-05-01');
});

test('validateRange: same date and same year are single frame', () => {
  const a = validateRange('2014-06-01', '2014-06-01', opts);
  assert.equal(a.ok, true); assert.equal(a.singleYear, true);
  const b = validateRange('2014-01-01', '2014-12-31', opts);
  assert.equal(b.ok, true); assert.equal(b.singleYear, true);
  assert.equal(b.startYear, 2014); assert.equal(b.endYear, 2014);
});

test('validateRange: start before minYear is clamped with notice', () => {
  const v = validateRange('1700-01-01', '2000-01-01', opts);
  assert.equal(v.ok, true);
  assert.equal(v.start, '1838-01-01');
  assert.equal(v.startYear, 1838);
  assert.deepEqual(v.notices, ['Data begins in 1838; start date moved to 1838-01-01.']);
});

test('validateRange: future end is clamped to today with notice', () => {
  const v = validateRange('2000-01-01', '2030-01-01', opts);
  assert.equal(v.ok, true);
  assert.equal(v.end, '2026-11-26');
  assert.equal(v.endYear, 2026);
  assert.match(v.notices[0], /End date can't be in the future/);
});

test('validateRange: start in the future is clamped to today', () => {
  const v = validateRange('2030-01-01', '2031-01-01', opts);
  assert.equal(v.ok, true);
  assert.equal(v.start, '2026-11-26');
  assert.equal(v.end, '2026-11-26');
  assert.ok(v.notices.length >= 1);
  const w = validateRange('2030-01-01', '2026-01-01', opts);
  assert.equal(w.ok, false);
  assert.match(w.errors[0], /Start date must be on or before/);
});

test('validateRange: year boundaries', () => {
  const v = validateRange('2025-12-31', '2026-01-01', opts);
  assert.equal(v.ok, true);
  assert.equal(v.startYear, 2025);
  assert.equal(v.endYear, 2026);
  assert.equal(v.singleYear, false);
});

test('validateRange: whole range before data start fails cleanly', () => {
  const v = validateRange('1700-01-01', '1750-01-01', opts);
  assert.equal(v.ok, false);
});

test('valueAtYear: none, observed, interpolated, stale', () => {
  const s = [{ year: 1890, areaKm2: 100 }, { year: 1900, areaKm2: 90 }, { year: 2000, areaKm2: 50 }];
  assert.equal(valueAtYear(s, 1889).kind, 'none');
  assert.equal(valueAtYear(s, 1889).areaKm2, null);
  const o = valueAtYear(s, 1900);
  assert.equal(o.kind, 'observed'); assert.equal(o.areaKm2, 90);
  const i = valueAtYear(s, 1950);
  assert.equal(i.kind, 'interpolated'); close(i.areaKm2, 70); assert.equal(i.fromYear, 1900); assert.equal(i.toYear, 2000);
  const st = valueAtYear(s, 2026);
  assert.equal(st.kind, 'stale'); assert.equal(st.areaKm2, 50); assert.equal(st.fromYear, 2000);
  assert.equal(valueAtYear([], 2000).kind, 'none');
  assert.equal(valueAtYear([{ year: 1890, areaKm2: 5 }], 1890).kind, 'observed');
  assert.equal(valueAtYear([{ year: 1890, areaKm2: 5 }], 2000).kind, 'stale');
});

test('pctChange', () => {
  close(pctChange(100, 80), -20);
  close(pctChange(50, 75), 50);
  assert.equal(pctChange(0, 5), null);
  assert.equal(pctChange(null, 5), null);
  assert.equal(pctChange(5, null), null);
  assert.equal(pctChange(5, 0), -100);
});

test('tCrit95 table and fallback', () => {
  close(tCrit95(1), 12.706); close(tCrit95(10), 2.228); close(tCrit95(30), 2.042);
  assert.equal(tCrit95(31), 1.96); assert.equal(tCrit95(1000), 1.96);
  assert.equal(tCrit95(0), null);
});

test('linearFit: exact line has zero residual and zero-width band', () => {
  const f = linearFit([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }, { x: 3, y: 7 }]);
  close(f.slope, 2); close(f.intercept, 1); close(f.r2, 1); assert.equal(f.n, 4); assert.equal(f.s, 0);
  const p = f.predict(10);
  close(p.y, 21); assert.equal(p.lo, p.hi); assert.ok(Number.isFinite(p.lo));
});

test('linearFit: known regression values and 95% PI', () => {
  const pts = [[1, 2], [2, 4], [3, 5], [4, 4], [5, 5]].map(([x, y]) => ({ x, y }));
  const f = linearFit(pts);
  close(f.slope, 0.6); close(f.intercept, 2.2); close(f.r2, 0.6 ** 2 * 10 / 6, 1e-9);
  close(f.s, Math.sqrt(0.2 * 0 + (((2 - 2.8) ** 2) + ((4 - 3.4) ** 2) + ((5 - 4) ** 2) + ((4 - 4.6) ** 2) + ((5 - 5.2) ** 2)) / 3), 1e-9);
  const p = f.predict(6);
  const half = tCrit95(3) * f.s * Math.sqrt(1 + 1 / 5 + ((6 - 3) ** 2) / 10);
  close(p.y, 5.8); close(p.hi - p.y, half, 1e-9); close(p.y - p.lo, half, 1e-9);
});

test('linearFit: degenerate inputs return null', () => {
  assert.equal(linearFit([{ x: 1, y: 1 }, { x: 2, y: 2 }]), null);
  assert.equal(linearFit([{ x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }]), null);
  assert.equal(linearFit([]), null);
  assert.equal(linearFit(null), null);
});

test('linearFit: constant y has no NaN', () => {
  const f = linearFit([{ x: 1, y: 5 }, { x: 2, y: 5 }, { x: 3, y: 5 }]);
  assert.equal(f.slope, 0); assert.equal(f.r2, 1);
  const p = f.predict(10);
  assert.equal(p.y, 5); assert.ok(!Number.isNaN(p.lo));
});

test('expFit: recovers exponential decay and drops y <= 0', () => {
  const pts = [0, 1, 2, 3, 4].map((x) => ({ x, y: 100 * Math.exp(-0.1 * x) }));
  const f = expFit(pts);
  close(f.slope, -0.1, 1e-9); close(f.annualPct, (Math.exp(-0.1) - 1) * 100, 1e-9);
  close(f.predict(10).y, 100 * Math.exp(-1), 1e-6);
  const g = expFit([...pts, { x: 5, y: 0 }, { x: 6, y: -3 }]);
  assert.equal(g.n, 5);
  assert.equal(expFit([{ x: 1, y: 0 }, { x: 2, y: -1 }, { x: 3, y: 5 }, { x: 4, y: 6 }]), null);
  const p = f.predict(20);
  assert.ok(p.lo > 0 && p.hi >= p.y && p.lo <= p.y);
});

test('yearReachingZero', () => {
  const f = linearFit([{ x: 2000, y: 100 }, { x: 2010, y: 90 }, { x: 2020, y: 80 }]);
  assert.equal(yearReachingZero(f), 2100);
  assert.equal(yearReachingZero(linearFit([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }])), null);
  const slow = linearFit([{ x: 2000, y: 100 }, { x: 2010, y: 99.9 }, { x: 2020, y: 99.8 }]);
  assert.equal(yearReachingZero(slow, 2300), null);
  assert.equal(yearReachingZero(null), null);
});

const TOTAL = [
  { year: 1890, label: '~1890', areaKm2: 12594 }, { year: 1945, label: '1945/1946', areaKm2: 11595 },
  { year: 1963, label: '1963', areaKm2: 11317.29 }, { year: 1964, label: '1964', areaKm2: 11461.86 },
  { year: 2000, label: '2000', areaKm2: 11129 }, { year: 2010, label: '2010', areaKm2: 10726 },
  { year: 2025, label: '2025', areaKm2: 10099 },
];

test('summarizeTotal: full range', () => {
  const s = summarizeTotal(TOTAL, 1890, 2026);
  assert.equal(s.n, 7); assert.equal(s.firstYear, 1890); assert.equal(s.lastYear, 2025);
  close(s.deltaKm2, 10099 - 12594); close(s.deltaPct, (10099 - 12594) / 12594 * 100);
  close(s.ratePerYr, (10099 - 12594) / 135);
  assert.ok(s.trend && s.trend.n === 7);
  assert.equal(s.periods.length, 6);
  const art = s.periods.find((p) => p.fromYear === 1963);
  close(art.ratePerYr, 144.57); assert.equal(art.midYear, 1963.5);
  close(s.pctSinceBaseline, -19.81, 0.01);
});

test('summarizeTotal: two points gives no trend; one point no delta', () => {
  const two = summarizeTotal(TOTAL, 2010, 2026);
  assert.equal(two.n, 2); assert.equal(two.trend, null); assert.ok(two.deltaKm2 < 0);
  const one = summarizeTotal(TOTAL, 2025, 2026);
  assert.equal(one.n, 1); assert.equal(one.deltaKm2, null); assert.equal(one.ratePerYr, null);
});

test('summarizeTotal: empty range reports nearest observations', () => {
  const s = summarizeTotal(TOTAL, 1900, 1940);
  assert.equal(s.n, 0);
  assert.deepEqual(s.nearest, { before: 1890, after: 1945 });
  assert.equal(s.singleYear, false);
  const single = summarizeTotal(TOTAL, 2014, 2014);
  assert.equal(single.singleYear, true);
});

const G = (id, name, series) => ({ id, name, series: series.map(([year, areaKm2]) => ({ year, areaKm2 })) });
const GLACIERS = [
  G('A', 'Big', [[1890, 1000], [2000, 800], [2025, 700]]),
  G('B', 'Small', [[1890, 0.5], [2000, 0.2]]),
  G('C', null, [[1890, 50]]),
  G('D', 'Grew', [[2000, 10], [2025, 12]]),
  G('E', 'Zero', [[1890, 0], [2000, 1]]),
];

test('rankGlaciers: ranking, filters and insufficient counts', () => {
  const r = rankGlaciers(GLACIERS, 1890, 2026);
  assert.equal(r.insufficient, 1);
  assert.equal(r.belowMin, 2); // Small (0.5) and Zero (0) are below 1 km2
  assert.deepEqual(r.rows.map((x) => x.id), ['A', 'D']);
  close(r.rows[0].deltaPct, -30); close(r.rows[0].pctPerYr, -30 / 135);
  assert.ok(r.rows.every((x) => x.firstYear < x.lastYear));
  const all = rankGlaciers(GLACIERS, 1890, 2026, { minAreaKm2: 0 });
  assert.equal(all.rows.length, 4);
  assert.equal(all.rows[all.rows.length - 1].id, 'E'); // null deltaPct sorts last
  assert.equal(all.rows[all.rows.length - 1].deltaPct, null);
});

test('rankGlaciers: range restricts observations; unnamed glacier fallback', () => {
  const r = rankGlaciers(GLACIERS, 2000, 2025);
  assert.deepEqual(r.rows.map((x) => x.id).sort(), ['A', 'D']);
  const a = r.rows.find((x) => x.id === 'A');
  assert.equal(a.firstYear, 2000); assert.equal(a.lastYear, 2025);
  const none = rankGlaciers(GLACIERS, 1900, 1940);
  assert.equal(none.rows.length, 0);
  assert.equal(displayName(GLACIERS[2]), 'Unnamed glacier (C)');
});

test('terminusCumulative: sums rows fully inside the range', () => {
  const rows = [{ yr1: 1930, yr2: 1931, m: -3 }, { yr1: 1931, yr2: 1935, m: -10 }, { yr1: 1935, yr2: 1936, m: 5 }];
  const all = terminusCumulative(rows, 1900, 2026);
  assert.equal(all.totalM, -8); assert.equal(all.years, 6); close(all.ratePerYr, -8 / 6); assert.equal(all.rowsUsed, 3);
  assert.deepEqual(all.series.map((s) => s.cumM), [-3, -13, -8]);
  const part = terminusCumulative(rows, 1931, 2026);
  assert.equal(part.rowsUsed, 2); assert.equal(part.totalM, -5);
  const clip = terminusCumulative(rows, 1930, 1935);
  assert.equal(clip.rowsUsed, 2);
  const none = terminusCumulative(rows, 1990, 2000);
  assert.equal(none.rowsUsed, 0); assert.equal(none.ratePerYr, null); assert.deepEqual(none.series, []);
});

test('rankTerminus: sorts most negative first and counts advancing', () => {
  const terminus = {
    sites: [{ id: 'a', name: 'A', lat: 1, lon: 1 }, { id: 'b', name: 'B', lat: null, lon: null }, { id: 'c', name: 'C', lat: 1, lon: 2 }, { id: 'd', name: 'D', lat: 1, lon: 3 }],
    variations: {
      a: [{ yr1: 2000, yr2: 2001, m: -50 }, { yr1: 2001, yr2: 2002, m: -50 }],
      b: [{ yr1: 2000, yr2: 2010, m: -500 }],
      c: [{ yr1: 2000, yr2: 2001, m: 200 }],
      d: [{ yr1: 1900, yr2: 1901, m: -1 }],
    },
  };
  const r = rankTerminus(terminus, 2000, 2026);
  assert.deepEqual(r.rows.map((x) => x.id), ['b', 'a', 'c']);
  assert.equal(r.advancing, 1); assert.equal(r.retreating, 2); assert.equal(r.count, 3);
  assert.equal(r.rows[0].located, false);
  close(r.rows[1].ratePerYr, -50);
});

test('massBalanceSummary: ignores nulls and out-of-range years', () => {
  const mb = [{ id: 'H', name: 'Hof', series: [
    { year: 1999, ba: -5, bw: null, bs: null, ela: null }, { year: 2000, ba: -1 }, { year: 2001, ba: null }, { year: 2002, ba: 0.5 }, { year: 2003, ba: -0.5 }] }];
  const s = massBalanceSummary(mb, 2000, 2026)[0];
  assert.equal(s.n, 3); close(s.cumBa, -1); close(s.meanBa, -1 / 3); assert.equal(s.negYears, 2);
  const e = massBalanceSummary(mb, 2010, 2020)[0];
  assert.equal(e.n, 0); assert.equal(e.meanBa, null);
});

test('projectGlacier: needs 3 points, clamps at zero, finds zero year', () => {
  const s = [[2000, 10], [2010, 6], [2020, 2]].map(([year, areaKm2]) => ({ year, areaKm2 }));
  const p = projectGlacier(s, 2000, 2025, 2030);
  assert.equal(p.ok, true); close(p.areaKm2, 0); assert.equal(p.zero, true); assert.equal(p.zeroYear, 2025);
  const mid = projectGlacier(s, 2000, 2025, 2015);
  close(mid.areaKm2, 4); assert.equal(mid.zero, false);
  const few = projectGlacier(s, 2005, 2025, 2030);
  assert.equal(few.ok, false); assert.equal(few.reason, 'insufficient'); assert.equal(few.n, 2);
  const grow = projectGlacier([[2000, 1], [2010, 2], [2020, 3]].map(([year, areaKm2]) => ({ year, areaKm2 })), 2000, 2025, 2040);
  assert.equal(grow.zeroYear, null); assert.ok(grow.areaKm2 > 3);
  assert.equal(projectGlacier([], 2000, 2025, 2030).ok, false);
});

test('format helpers', () => {
  assert.equal(fmtArea(7569.4), '7,569.4');
  assert.equal(fmtArea(0.123456), '0.123');
  assert.equal(fmtArea(null), 'n/a');
  assert.equal(fmtPct(-13.94), '−13.9%');
  assert.equal(fmtPct(2.5), '+2.5%');
  assert.equal(fmtPct(null), 'n/a');
  assert.equal(fmtSigned(0), '0.0');
  assert.equal(fmtNumber(1234.5, 0), '1,235');
  assert.equal(escapeHtml('<a&"b">'), '&lt;a&amp;&quot;b&quot;&gt;');
  assert.equal(labelOf({ year: 1963, label: null }), '1963');
  assert.equal(labelOf({ year: 1890, label: '~1890' }), '~1890');
  assert.equal(displayName({ id: 'G1', name: null }), 'Unnamed glacier (G1)');
});

test('year parsing is timezone independent (runs under any TZ)', () => {
  assert.equal(parseYear('2026-01-01'), 2026);
  assert.equal(parseYear('2025-12-31'), 2025);
  const v = validateRange('2025-12-31', '2026-01-01', opts);
  assert.equal(v.startYear, 2025); assert.equal(v.endYear, 2026);
});

test('real snapshot sanity (analysis against committed data)', async () => {
  const fs = await import('node:fs');
  const snap = JSON.parse(fs.readFileSync(new URL('../data/snapshot.json', import.meta.url), 'utf8'));
  const s = summarizeTotal(snap.totalArea, 1890, 2026);
  assert.equal(s.n, snap.totalArea.length);
  const f = linearFit(snap.totalArea.filter((d) => d.year >= 2000).map((d) => ({ x: d.year, y: d.areaKm2 })));
  assert.ok(f.slope < 0);
  const hof = snap.glaciers.find((g) => g.id === 'G341164E64838N');
  assert.equal(valueAtYear(hof.series, 2026).kind, 'stale');
  const t = rankTerminus(snap.terminus, 1890, 2026);
  assert.ok(t.rows[0].totalM < -4000);
});
