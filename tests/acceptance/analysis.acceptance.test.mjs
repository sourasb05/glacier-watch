// Analysis-function edge cases (spec 3.7, 5.1, 5.2) + timezone checks. Run: node --test tests/acceptance/
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import {
  parseYear, todayISO, validateRange, valueAtYear, pctChange, linearFit, expFit, tCrit95, summarizeTotal, rankGlaciers,
  terminusCumulative, rankTerminus, massBalanceSummary, projectGlacier,
} from '../../public/js/analysis.js';
import { test, ROOT, REAL_SNAPSHOT } from './helpers.mjs';

const snap = JSON.parse(fs.readFileSync(REAL_SNAPSHOT, 'utf8'));
const finite = (o) => !JSON.stringify(o, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? '__NONFINITE__' : v)).includes('__NONFINITE__');
const today = '2026-11-26';
const V = (a, b, o = {}) => validateRange(a, b, { minYear: 1838, today, ...o });

test('parseYear', () => {
  assert.equal(parseYear('2026-01-01'), 2026); assert.equal(parseYear('2025-12-31'), 2025);
  for (const bad of ['', null, undefined, 'abc', '2026', '2026-1-1', '2026-13-01', '2026-02-30', '2026-00-10', '2026-01-00', 20260101, {}, NaN, '  2026-01-01', '2026-01-01T00:00', '-2026-01-01'])
    assert.equal(parseYear(bad), null, String(bad));
  assert.equal(parseYear('2024-02-29'), 2024); assert.equal(parseYear('2023-02-29'), null); assert.equal(parseYear('1900-02-29'), null); assert.equal(parseYear('2000-02-29'), 2000);
});

test('todayISO local date', () => { assert.equal(todayISO(new Date(2026, 0, 1, 0, 0, 1)), '2026-01-01'); assert.equal(todayISO(new Date(2025, 11, 31, 23, 59, 59)), '2025-12-31'); assert.match(todayISO(), /^\d{4}-\d{2}-\d{2}$/); });

test('validateRange: empty/unparseable', () => {
  for (const [a, b] of [['', '2020-01-01'], ['2020-01-01', ''], [null, null], [undefined, '2020-01-01'], ['garbage', '2020-01-01'], ['2020-02-30', '2020-03-01']]) {
    const v = V(a, b); assert.equal(v.ok, false); assert.deepEqual(v.errors, ['Please choose both a start and an end date.']);
  }
});
test('validateRange: start > end', () => {
  const v = V('2010-05-01', '2000-01-01'); assert.equal(v.ok, false); assert.deepEqual(v.errors, ['Start date must be on or before the end date.']); assert.equal(v.start, '2010-05-01');
  assert.equal(V('2000-01-02', '2000-01-01').ok, false);
});
test('validateRange: single-year / same date', () => {
  for (const [a, b] of [['2014-06-01', '2014-06-01'], ['2014-01-01', '2014-12-31']]) { const v = V(a, b); assert.equal(v.ok, true); assert.equal(v.startYear, 2014); assert.equal(v.endYear, 2014); assert.equal(v.singleYear, true); }
});
test('validateRange: clamp start/end/future', () => {
  let v = V('1700-01-01', '2000-01-01'); assert.equal(v.ok, true); assert.equal(v.start, '1838-01-01'); assert.deepEqual(v.notices, ['Data begins in 1838; start date moved to 1838-01-01.']);
  v = V('2000-01-01', '2030-01-01'); assert.equal(v.end, today); assert.ok(v.notices[0].startsWith("End date can't be in the future"));
  v = V('2030-01-01', '2031-01-01'); assert.equal(v.start, today); assert.equal(v.end, today); assert.equal(v.ok, true); assert.ok(v.notices.length >= 1);
  v = V('2030-01-01', '2020-01-01'); assert.equal(v.ok, false);
  v = V('9999-12-31', '9999-12-31'); assert.equal(v.start, today); assert.ok(finite(v));
});
test('validateRange: year boundaries', () => {
  let v = V('2025-12-31', '2026-01-01'); assert.equal(v.startYear, 2025); assert.equal(v.endYear, 2026); assert.equal(v.singleYear, false);
  v = V('1838-01-01', today); assert.equal(v.startYear, 1838); assert.equal(v.endYear, 2026); assert.deepEqual(v.notices, []);
  v = V('1837-12-31', today); assert.equal(v.start, '1838-01-01');
});
test('validateRange: minYear option and today boundary', () => {
  assert.equal(V('1890-01-01', today, { minYear: 1890 }).notices.length, 0); assert.equal(V('1889-12-31', today, { minYear: 1890 }).start, '1890-01-01');
  assert.equal(V('2026-11-26', '2026-11-26').ok, true); assert.equal(V('2026-11-27', '2026-11-27').start, today);
});

test('valueAtYear edge cases', () => {
  const s = [{ year: 1890, areaKm2: 10 }, { year: 1900, areaKm2: 20 }, { year: 2000, areaKm2: 5 }];
  assert.deepEqual(valueAtYear([], 2000), { areaKm2: null, kind: 'none' });
  assert.deepEqual(valueAtYear(null, 2000), { areaKm2: null, kind: 'none' });
  assert.deepEqual(valueAtYear(undefined, 2000), { areaKm2: null, kind: 'none' });
  assert.equal(valueAtYear(s, 1889).kind, 'none');
  assert.equal(valueAtYear(s, 1890).kind, 'observed');
  const i = valueAtYear(s, 1895); assert.equal(i.kind, 'interpolated'); assert.equal(i.areaKm2, 15); assert.equal(i.fromYear, 1890); assert.equal(i.toYear, 1900);
  assert.equal(valueAtYear(s, 2000).kind, 'observed');
  const st = valueAtYear(s, 2026); assert.equal(st.kind, 'stale'); assert.equal(st.areaKm2, 5); assert.equal(st.fromYear, 2000);
  const one = [{ year: 1890, areaKm2: 7 }]; assert.equal(valueAtYear(one, 1890).kind, 'observed'); assert.equal(valueAtYear(one, 1891).kind, 'stale'); assert.equal(valueAtYear(one, 1889).kind, 'none');
  assert.equal(valueAtYear(s, 1e9).kind, 'stale'); assert.equal(valueAtYear(s, -1e9).kind, 'none');
  const dr = snap.glaciers.find((g) => /Drangaj/.test(g.name || ''));
  if (dr) { const v = valueAtYear(dr.series, 1890); assert.ok(['interpolated', 'observed'].includes(v.kind), v.kind); }
});

test('pctChange edge cases', () => {
  assert.equal(pctChange(100, 50), -50); assert.equal(pctChange(0, 5), null); assert.equal(pctChange(null, 5), null); assert.equal(pctChange(5, null), null); assert.equal(pctChange(undefined, 1), null);
  assert.equal(pctChange(NaN, 1), null); assert.equal(pctChange(1, NaN), null); assert.equal(pctChange(1, Infinity), null); assert.equal(pctChange(10, 0), -100);
});

test('linearFit edge cases', () => {
  assert.equal(linearFit([]), null); assert.equal(linearFit(null), null); assert.equal(linearFit(undefined), null);
  assert.equal(linearFit([{ x: 1, y: 1 }]), null); assert.equal(linearFit([{ x: 1, y: 1 }, { x: 2, y: 2 }]), null);
  assert.equal(linearFit([{ x: 1, y: 1 }, { x: 1, y: 2 }, { x: 1, y: 3 }]), null, 'all x equal');
  assert.equal(linearFit([{ x: 1, y: 1 }, { x: 2, y: NaN }, { x: 3, y: 3 }]), null, 'NaN dropped leaves 2');
  assert.equal(linearFit([{ x: 1, y: 1 }, { x: 2, y: null }, { x: 3, y: 3 }, { x: 4, y: undefined }]), null);
  assert.equal(linearFit([{ x: 1, y: 1 }, null, { x: 2, y: 2 }, undefined]), null);
  const f = linearFit([{ x: 0, y: 1 }, { x: 1, y: 3 }, { x: 2, y: 5 }]); assert.equal(f.slope, 2); assert.equal(f.intercept, 1); assert.equal(f.r2, 1); assert.equal(f.s, 0);
  const p = f.predict(10); assert.equal(p.y, 21); assert.equal(p.lo, 21); assert.equal(p.hi, 21); assert.ok(finite(p));
  const g = linearFit([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }]); assert.ok(g.s > 0); const q = g.predict(5); assert.ok(q.lo < q.y && q.y < q.hi);
  const u = linearFit([{ x: 3, y: 6 }, { x: 1, y: 2 }, { x: 2, y: 4 }, { x: 2, y: 4 }]); assert.ok(Math.abs(u.slope - 2) < 1e-9);
  const c = linearFit([{ x: 1, y: 5 }, { x: 2, y: 5 }, { x: 3, y: 5 }]); assert.equal(c.slope, 0); assert.ok(finite(c.predict(9)));
  const h = linearFit([{ x: 1890, y: 1e6 }, { x: 1945, y: 9e5 }, { x: 2000, y: 8e5 }]); assert.ok(finite(h.predict(1e6)));
});

test('expFit edge cases', () => {
  assert.equal(expFit([]), null); assert.equal(expFit(null), null);
  assert.equal(expFit([{ x: 1, y: 0 }, { x: 2, y: -1 }, { x: 3, y: 5 }]), null, 'y<=0 dropped leaves 1');
  assert.equal(expFit([{ x: 1, y: 2 }, { x: 2, y: 0 }, { x: 3, y: 4 }]), null, 'only 2 usable');
  const e = expFit([{ x: 0, y: 100 }, { x: 1, y: 90 }, { x: 2, y: 81 }]); assert.ok(Math.abs(e.annualPct + 10) < 1e-9); assert.ok(e.predict(100).y > 0); assert.ok(finite(e.predict(1000)));
  const f4 = expFit([{ x: 0, y: 100 }, { x: 1, y: -5 }, { x: 2, y: 81 }, { x: 3, y: 72.9 }]); assert.ok(f4 && f4.n === 3);
});

test('tCrit95', () => { assert.equal(tCrit95(1), 12.706); assert.equal(tCrit95(30), 2.042); assert.equal(tCrit95(31), 1.96); assert.equal(tCrit95(1e6), 1.96); assert.equal(tCrit95(0), null); assert.equal(tCrit95(-3), null); assert.equal(tCrit95(NaN), null); assert.equal(tCrit95(2.9), 4.303); });

test('summarizeTotal edge cases', () => {
  const tot = snap.totalArea;
  let s = summarizeTotal([], 1890, 2026); assert.equal(s.n, 0); assert.ok(finite(s));
  s = summarizeTotal(null, 1890, 2026); assert.equal(s.n, 0);
  s = summarizeTotal(tot, 1900, 1940); assert.equal(s.n, 0); assert.deepEqual(s.nearest, { before: 1890, after: 1945 });
  s = summarizeTotal(tot, 1890, 1890); assert.equal(s.n, 1); assert.equal(s.deltaKm2, null); assert.equal(s.ratePerYr, null); assert.equal(s.trend, null);
  s = summarizeTotal(tot, 2023, 2026); assert.equal(s.n, 2); assert.equal(s.trend, null, 'trend only if n>=3'); assert.ok(s.ratePerYr < 0);
  s = summarizeTotal(tot, 1890, 2026); assert.equal(s.n, 13); assert.ok(Math.abs(s.deltaKm2 + 2495) < 1); assert.ok(Math.abs(s.deltaPct + 19.8) < 0.1);
  s = summarizeTotal(tot, 2100, 2200); assert.equal(s.n, 0); assert.equal(s.nearest.after, null);
  s = summarizeTotal(tot, 1000, 1500); assert.equal(s.n, 0); assert.equal(s.nearest.before, null);
  s = summarizeTotal(tot, 2000, 1990); assert.equal(s.n, 0, 'start>end yields nothing');
  s = summarizeTotal(tot.slice().reverse(), 1890, 2026); assert.equal(s.firstYear, 1890, 'unsorted input');
});

test('rankGlaciers edge cases', () => {
  const G = snap.glaciers;
  let r = rankGlaciers([], 1890, 2026); assert.equal(r.ranked, 0); r = rankGlaciers(null, 1890, 2026); assert.equal(r.ranked, 0);
  r = rankGlaciers(G, 1900, 1940); assert.equal(r.ranked, 0, 'no glacier has 2 obs 1900-1940'); assert.equal(r.insufficient, 302);
  r = rankGlaciers(G, 1890, 2026); assert.ok(r.ranked > 0); for (const x of r.rows) assert.ok(x.firstYear < x.lastYear); assert.ok(r.rows[0].deltaPct <= r.rows[r.rows.length - 1].deltaPct);
  assert.equal(r.ranked + r.insufficient + r.belowMin, 302);
  r = rankGlaciers(G, 2026, 2026); assert.equal(r.ranked, 0);
  r = rankGlaciers(G, 2030, 2000); assert.equal(r.ranked, 0);
  const one = [{ id: 'A', name: null, series: [{ year: 1890, areaKm2: 5 }] }]; assert.equal(rankGlaciers(one, 1890, 2026).insufficient, 1);
  const zero = [{ id: 'Z', name: 'zero', series: [{ year: 1890, areaKm2: 0 }, { year: 2000, areaKm2: 3 }] }];
  r = rankGlaciers(zero, 1890, 2026, { minAreaKm2: 0 }); assert.equal(r.rows[0].deltaPct, null); assert.equal(r.rows[0].pctPerYr, null); assert.ok(finite(r));
  const nullname = [{ id: 'G1', name: null, series: [{ year: 1890, areaKm2: 5 }, { year: 2000, areaKm2: 3 }] }]; assert.equal(rankGlaciers(nullname, 1890, 2026).rows[0].name, 'Unnamed glacier (G1)');
});

test('terminusCumulative / rankTerminus edge cases', () => {
  assert.equal(terminusCumulative([], 1900, 2000).rowsUsed, 0); assert.equal(terminusCumulative(null, 1900, 2000).rowsUsed, 0); assert.equal(terminusCumulative(undefined, 1, 2).series.length, 0);
  const rows = [{ yr1: 1930, yr2: 1931, m: -3 }, { yr1: 1931, yr2: 1933, m: -4 }, { yr1: 1933, yr2: 1934, m: null }, { yr1: 1934, yr2: 1935, m: NaN }];
  const c = terminusCumulative(rows, 1930, 2000); assert.equal(c.totalM, -7); assert.equal(c.years, 3); assert.ok(finite(c));
  assert.equal(terminusCumulative(rows, 1931, 2000).rowsUsed, 1, 'yr1>=start only');
  assert.equal(terminusCumulative(rows, 1930, 1931).rowsUsed, 1);
  assert.equal(terminusCumulative(rows, 2000, 1900).rowsUsed, 0, 'start>end');
  assert.equal(terminusCumulative([{ yr1: 2000, yr2: 2000, m: 5 }], 2000, 2000).ratePerYr, null, 'zero-length interval does not divide by zero');
  const t = snap.terminus; let r = rankTerminus(t, 1890, 2026);
  for (const id of ['breidamj-nygrd', 'hagafellsja', 'breidamj-fell']) { const x = r.rows.find((y) => y.id === id); assert.ok(x, id); assert.ok(x.totalM <= -4600, id + ' ' + x.totalM); }
  assert.ok(r.advancing >= 1); assert.ok(r.rows.find((x) => x.id === 'eyjabakkaj').totalM > 0);
  assert.ok(Math.abs(r.rows.find((x) => x.id === 'breidamj-nygrd').totalM + 5055) < 2);
  r = rankTerminus(t, 1900, 1940); assert.ok(r.count > 0, 'terminus ranking works for 1900-1940');
  r = rankTerminus({ sites: [], variations: {} }, 1900, 2000); assert.equal(r.count, 0); r = rankTerminus(null, 1, 2); assert.equal(r.count, 0); r = rankTerminus({}, 1, 2); assert.equal(r.count, 0);
  const kj = t.variations.kirkjuj || []; assert.ok(!kj.some((x) => x.yr1 === 202 || x.yr1 < 1700));
});

test('massBalanceSummary edge cases', () => {
  assert.deepEqual(massBalanceSummary([], 2000, 2025), []); assert.deepEqual(massBalanceSummary(null, 2000, 2025), []);
  let r = massBalanceSummary(snap.massBalance, 2000, 2026); assert.equal(r.length, 3); for (const x of r) assert.ok(x.meanBa < 0, x.name + ' ' + x.meanBa);
  r = massBalanceSummary(snap.massBalance, 1900, 1940); for (const x of r) { assert.equal(x.n, 0); assert.equal(x.meanBa, null); }
  r = massBalanceSummary([{ id: 'a', series: [{ year: 2000, ba: null }, { year: 2001, ba: 1 }, { year: 2002, ba: -3 }, { year: 2003, ba: NaN }] }], 1990, 2020); assert.equal(r[0].n, 2); assert.equal(r[0].meanBa, -1); assert.equal(r[0].negYears, 1);
  r = massBalanceSummary([{ id: 'a', series: [{ year: 2000, ba: 1 }] }], 2010, 2000); assert.equal(r[0].n, 0);
  const h = massBalanceSummary(snap.massBalance, 1988, 1988).find((x) => /Hofs/.test(x.name)); assert.equal(h.n, 1, '1988 Hofsjokull has ba only');
});

test('projectGlacier edge cases + spec numbers (tests 28-30)', () => {
  assert.equal(projectGlacier([], 2000, 2025, 2050).ok, false); assert.equal(projectGlacier(null, 2000, 2025, 2050).ok, false);
  const two = [{ year: 1890, areaKm2: 5 }, { year: 2000, areaKm2: 3 }]; const p2 = projectGlacier(two, 1890, 2025, 2050); assert.equal(p2.ok, false); assert.equal(p2.n, 2);
  const three = [{ year: 1890, areaKm2: 10 }, { year: 1945, areaKm2: 8 }, { year: 2000, areaKm2: 5 }];
  const p = projectGlacier(three, 1890, 2025, 2100); assert.equal(p.ok, true); assert.ok(p.areaKm2 >= 0 && p.lo >= 0 && p.hi >= 0); assert.ok(finite(p));
  assert.equal(projectGlacier(three, 1890, 2025, 1e5).areaKm2, 0); assert.equal(projectGlacier(three, 1890, 2025, 2300).zero, true);
  assert.equal(projectGlacier(three, 2025, 1890, 2050).ok, false, 'fitStart > fitEnd');
  const grow = [{ year: 2000, areaKm2: 1 }, { year: 2010, areaKm2: 2 }, { year: 2020, areaKm2: 3 }]; const g = projectGlacier(grow, 1990, 2025, 2050); assert.equal(g.zeroYear, null); assert.equal(g.zero, false);
  const flat = [{ year: 2000, areaKm2: 4 }, { year: 2010, areaKm2: 4 }, { year: 2020, areaKm2: 4 }]; const f = projectGlacier(flat, 1990, 2025, 2050); assert.equal(f.areaKm2, 4); assert.equal(f.hi, 4);
  const T = snap.totalArea.map((d) => ({ x: d.year, y: d.areaKm2 })).filter((d) => d.x >= 2000);
  const lf = linearFit(T); assert.ok(Math.abs(lf.slope + 40.2) < 0.3, 'slope ' + lf.slope); assert.ok(Math.abs(lf.predict(2050).y - 9117) < 15, '2050 ' + lf.predict(2050).y);
  assert.equal(Math.ceil(-lf.intercept / lf.slope), 2277, 'zero year (spec: ~2277)');
  assert.equal(linearFit(snap.totalArea.filter((d) => d.year >= 2023).map((d) => ({ x: d.year, y: d.areaKm2 }))), null);
});

test('very large range performance of pure functions', () => {
  const t0 = performance.now();
  for (let y = 1838; y <= 2026; y++) for (const g of snap.glaciers) valueAtYear(g.series, y);
  const ms = performance.now() - t0; assert.ok(ms < 1500, `189 frames x 302 glaciers took ${ms | 0} ms`);
  const t1 = performance.now(); for (let i = 0; i < 20; i++) rankGlaciers(snap.glaciers, 1838, 2026); assert.ok(performance.now() - t1 < 1000);
});

test('A38 timezone independence of parseYear/validateRange/todayISO', () => {
  for (const tz of ['Pacific/Honolulu', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC']) {
    const code = `import('${ROOT}/public/js/analysis.js').then(m=>{const o=[m.parseYear('2026-01-01'),m.parseYear('2025-12-31'),JSON.stringify(m.validateRange('2025-12-31','2026-01-01',{minYear:1838,today:'2026-11-26'})),m.todayISO(new Date(2026,0,1,0,0,1))];console.log(JSON.stringify(o))})`;
    const r = spawnSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: tz }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const o = JSON.parse(r.stdout); assert.equal(o[0], 2026); assert.equal(o[1], 2025); assert.equal(JSON.parse(o[2]).startYear, 2025); assert.equal(JSON.parse(o[2]).endYear, 2026); assert.equal(o[3], '2026-01-01');
  }
});

for (const tz of ['Pacific/Honolulu', 'Asia/Tokyo']) {
  test(`A38 developer unit tests pass with TZ=${tz}`, () => {
    const r = spawnSync(process.execPath, ['--test', 'tests/analysis.test.mjs', 'tests/server.test.mjs'], { cwd: ROOT, env: { ...process.env, TZ: tz }, encoding: 'utf8', timeout: 300000 });
    assert.equal(r.status, 0, (r.stdout + r.stderr).slice(-800));
  }, { timeout: 320000 });
}

test('robustness: summarizeTotal duplicate years', () => { let s; s = summarizeTotal([{ year: 2000, areaKm2: 5 }, { year: 2000, areaKm2: 6 }, { year: 2010, areaKm2: 4 }], 1990, 2020); assert.ok(finite(s), 'duplicate years must not give Infinity/NaN'); });
test('robustness: summarizeTotal NaN area', () => { let s; s = summarizeTotal([{ year: 2000, areaKm2: NaN }, { year: 2010, areaKm2: 4 }, { year: 2020, areaKm2: 3 }], 1990, 2020); assert.ok(finite(s), 'NaN area must not leak NaN'); });
test('robustness: rankGlaciers duplicate-year series', () => { let r; const dupe = [{ id: 'D', name: 'd', series: [{ year: 1890, areaKm2: 5 }, { year: 1890, areaKm2: 5 }] }]; r = rankGlaciers(dupe, 1890, 2026); assert.ok(r.rows.every((x) => x.firstYear < x.lastYear) && finite(r), 'duplicate-year series must not yield a row with firstYear==lastYear'); });
test('robustness: rankGlaciers NaN area', () => { let r; const nan = [{ id: 'N', name: 'n', series: [{ year: 1890, areaKm2: NaN }, { year: 2000, areaKm2: 3 }, { year: 2010, areaKm2: 2 }] }]; r = rankGlaciers(nan, 1890, 2026); assert.ok(finite(r)); });
test('robustness: projectGlacier NaN year', () => { const three = [{ year: 1890, areaKm2: 10 }, { year: 1945, areaKm2: 8 }, { year: 2000, areaKm2: 5 }]; const pn = projectGlacier(three, 1890, 2025, NaN); assert.ok(!pn.ok || Number.isFinite(pn.areaKm2), 'NaN year must not return NaN area'); });

test('robustness: rankGlaciers unsorted series input', () => { let r; const unsorted = [{ id: 'U', name: 'u', series: [{ year: 2000, areaKm2: 3 }, { year: 1890, areaKm2: 5 }] }]; r = rankGlaciers(unsorted, 1890, 2026); assert.ok(r.rows.length === 0 || r.rows[0].firstYear < r.rows[0].lastYear, 'unsorted series input'); });
