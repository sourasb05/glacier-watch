import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-test-'));
const snapFile = path.join(tmp, 'snapshot.json');
process.env.GLACIER_SNAPSHOT_PATH = snapFile;
process.env.GLACIER_API_BASE = 'http://127.0.0.1:9'; // unreachable by default

const { createServer } = await import('../server.js');
const { buildSnapshot, cleanTerminus, locateSites, parseGlimsId } = await import('../scripts/fetch-data.mjs');

const GOOD = {
  meta: { generatedAt: '2026-01-01T00:00:00.000Z', warnings: [] },
  totalArea: [{ year: 1890, label: '~1890', areaKm2: 100 }],
  glaciers: [{ id: 'G1', name: 'X', lat: 1, lon: 1, group: null, series: [{ year: 1890, label: '1890', areaKm2: 1 }] }],
  massBalance: [], terminus: { plots: [], sites: [], variations: {}, countsPerYear: [] }, stakes: [],
};

let server, base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

// raw request so paths are not normalised by fetch/URL
function raw(method, p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, method, path: p }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('GET / serves index.html with no CDN references', async () => {
  const r = await raw('GET', '/');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/html/);
  assert.match(r.body, /Glacier Watch/);
  assert.doesNotMatch(r.body, /unpkg|cdnjs|jsdelivr|googleapis/);
});

test('static assets: css, js modules, vendor libs', async () => {
  for (const [p, type] of [['/css/app.css', /text\/css/], ['/js/main.js', /javascript/], ['/js/analysis.js', /javascript/],
    ['/vendor/leaflet/leaflet.js', /javascript/], ['/vendor/leaflet/leaflet.css', /text\/css/], ['/vendor/chart.js/chart.umd.js', /javascript/],
    ['/vendor/leaflet/images/marker-icon.png', /image\/png/]]) {
    const r = await raw('GET', p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers['content-type'], type, p);
  }
});

test('path traversal is never served', async () => {
  for (const p of ['/js/../server.js', '/%2e%2e/package.json', '/vendor/leaflet/../../../package.json', '/js/%2e%2e/%2e%2e/server.js',
    '/css/..%2f..%2fpackage.json', '/js/..\\..\\server.js', '/vendor/leaflet/%2e%2e/%2e%2e/%2e%2e/package.json', '/package.json', '/server.js', '/data/snapshot.json']) {
    const r = await raw('GET', p);
    assert.equal(r.status, 404, p);
    assert.doesNotMatch(r.body, /"name": "glacier-watch"|createServer/, p);
  }
});

test('unknown route 404; non-GET on static 405', async () => {
  assert.equal((await raw('GET', '/nope')).status, 404);
  assert.equal((await raw('GET', '/api/nope')).status, 404);
  assert.equal((await raw('POST', '/')).status, 405);
  assert.equal((await raw('POST', '/js/main.js')).status, 405);
  assert.equal((await raw('DELETE', '/css/app.css')).status, 405);
});

test('snapshot missing -> 503 with message; health still ok with null date', async () => {
  const r = await raw('GET', '/api/snapshot');
  assert.equal(r.status, 503);
  assert.deepEqual(JSON.parse(r.body), { error: 'No valid data snapshot. Run: npm run fetch-data' });
  const h = await raw('GET', '/api/health');
  assert.equal(h.status, 200);
  assert.deepEqual(JSON.parse(h.body), { ok: true, snapshotGeneratedAt: null });
});

test('snapshot corrupt -> 503', async () => {
  fs.writeFileSync(snapFile, '{not json');
  assert.equal((await raw('GET', '/api/snapshot')).status, 503);
});

test('snapshot valid -> 200 JSON, no-cache; health reports generatedAt', async () => {
  fs.writeFileSync(snapFile, JSON.stringify(GOOD));
  const r = await raw('GET', '/api/snapshot');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /application\/json/);
  assert.equal(r.headers['cache-control'], 'no-cache');
  assert.equal(JSON.parse(r.body).totalArea.length, 1);
  const h = JSON.parse((await raw('GET', '/api/health')).body);
  assert.equal(h.ok, true);
  assert.equal(h.snapshotGeneratedAt, GOOD.meta.generatedAt);
});

test('POST /api/refresh with API down -> 502 and snapshot untouched', async () => {
  fs.writeFileSync(snapFile, JSON.stringify(GOOD));
  const before = fs.readFileSync(snapFile, 'utf8');
  const r = await raw('POST', '/api/refresh');
  assert.equal(r.status, 502);
  const body = JSON.parse(r.body);
  assert.equal(body.ok, false);
  assert.ok(body.error);
  assert.equal(fs.readFileSync(snapFile, 'utf8'), before);
  assert.equal((await raw('GET', '/api/refresh')).status, 405);
});

// ---- mock IMO API
function startMock({ delayMs = 0 } = {}) {
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (code, body) => { setTimeout(() => { if (code === 204) { res.writeHead(204); res.end(); } else { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); } }, delayMs); };
    if (u.pathname === '/glacier/area/total') return send(200, [{ yr: 1890, timestmp: '~1890', area: 100 }, { yr: 2000, timestmp: null, area: 80 }]);
    if (u.pathname === '/glacier/area/dated') return send(200, [
      { glims_id: 'G341164E64838N', fullname: 'Hof', area: 10, timestr: '~1890', yr: 1890 },
      { glims_id: 'G341164E64838N', fullname: 'Hof', area: 8, timestr: '2000', yr: 2000 }]);
    if (u.pathname === '/terminus/plots') return send(200, [{ multiterminusplot: 'p1', heading: 'Plot 1', explanation: 'text', sequences: [{ terminusobsloc: 'aaa-1', fullname: 'Aaa', seqnumber: 1 }, { terminusobsloc: 'bbb', fullname: 'Bbb', seqnumber: 2 }] }]);
    if (u.pathname === '/photo-locations') return send(200, [{ glacierphotoloc: 'aaa', lat: 64, lon: -18, glacier: { glims_id: 'G341164E64838N' } }]);
    if (u.pathname === '/terminus/variation') return send(200, [
      { terminusobsloc: 'aaa-1', variation: -5, yr1: 2000, yr2: 2001 }, { terminusobsloc: 'aaa-1', variation: -5, yr1: 2000, yr2: 2001 },
      { terminusobsloc: 'bbb', variation: -3, yr1: 202, yr2: 2021 }]);
    if (u.pathname === '/terminus/variation/count') return send(200, [{ count: 1, yr2: 2001 }]);
    if (u.pathname.startsWith('/stake/h18/')) return send(200, [{ stake: 'h18', yr: 1988, lat: 64.8, lon: -18.8, elevation: 1790, ba_stratigraphic: 1, bw_stratigraphic: 2, bs_stratigraphic: -1, d1: null, d2: null, d3: null }]);
    if (u.pathname.startsWith('/glacier/group/')) return send(200, [{ glgroup_fullname: 'C-Iceland' }]);
    return send(204);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

test('POST /api/refresh against mock API -> 200, atomic write, cleaning applied', async () => {
  const mock = await startMock();
  const prev = process.env.GLACIER_API_BASE;
  process.env.GLACIER_API_BASE = `http://127.0.0.1:${mock.address().port}`;
  try {
    fs.writeFileSync(snapFile, JSON.stringify(GOOD));
    const r = await raw('POST', '/api/refresh');
    assert.equal(r.status, 200);
    const body = JSON.parse(r.body);
    assert.equal(body.ok, true);
    assert.ok(body.generatedAt);
    assert.ok(body.warnings.some((w) => /duplicate/.test(w)));
    assert.ok(body.warnings.some((w) => /invalid row bbb yr1=202/.test(w)));
    const snap = JSON.parse(fs.readFileSync(snapFile, 'utf8'));
    assert.equal(snap.meta.generatedAt, body.generatedAt);
    assert.equal(snap.glaciers.length, 1);
    assert.equal(snap.glaciers[0].lon, -18.836);
    assert.equal(snap.glaciers[0].group, 'C-Iceland');
    assert.equal(snap.terminus.variations['aaa-1'].length, 1);
    assert.equal(snap.terminus.sites.find((s) => s.id === 'aaa-1').locationMatch, 'prefix');
    assert.equal(snap.terminus.sites.find((s) => s.id === 'bbb').lat, null);
    assert.equal(snap.stakes.length, 1);
    assert.equal(snap.massBalance.length, 0); // 204 batch is empty, not an error
    assert.equal(fs.readdirSync(tmp).filter((f) => f.includes('.tmp-')).length, 0);
  } finally {
    process.env.GLACIER_API_BASE = prev;
    await new Promise((r) => mock.close(r));
  }
});

test('concurrent refresh -> 409', async () => {
  const mock = await startMock({ delayMs: 150 });
  const prev = process.env.GLACIER_API_BASE;
  process.env.GLACIER_API_BASE = `http://127.0.0.1:${mock.address().port}`;
  try {
    fs.writeFileSync(snapFile, JSON.stringify(GOOD));
    const first = raw('POST', '/api/refresh');
    await new Promise((r) => setTimeout(r, 50));
    const second = await raw('POST', '/api/refresh');
    assert.equal(second.status, 409);
    assert.equal((await first).status, 200);
  } finally {
    process.env.GLACIER_API_BASE = prev;
    await new Promise((r) => mock.close(r));
  }
});

test('fetch CLI with unreachable API exits non-zero and leaves snapshot untouched', () => {
  fs.writeFileSync(snapFile, JSON.stringify(GOOD));
  const before = fs.readFileSync(snapFile, 'utf8');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'fetch-data.mjs')], {
    env: { ...process.env, GLACIER_API_BASE: 'http://127.0.0.1:9', GLACIER_SNAPSHOT_PATH: snapFile }, encoding: 'utf8',
  });
  assert.notEqual(r.status, 0);
  assert.equal(fs.readFileSync(snapFile, 'utf8'), before);
});

test('buildSnapshot keeps previous sections when a live section fails', async () => {
  const mock = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/glacier/area/total') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify([{ yr: 1890, timestmp: null, area: 5 }])); }
    if (u.pathname === '/glacier/area/dated') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify([{ glims_id: 'G1', fullname: null, area: 1, timestr: '1890', yr: 1890 }])); }
    if (u.pathname === '/glacier/mass_balance') { res.writeHead(500); return res.end('boom'); }
    res.writeHead(204); res.end();
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  const prev = process.env.GLACIER_API_BASE;
  process.env.GLACIER_API_BASE = `http://127.0.0.1:${mock.address().port}`;
  try {
    const previous = { ...GOOD, massBalance: [{ id: 'old', name: 'Old', series: [] }] };
    const snap = await buildSnapshot({ previous });
    assert.equal(snap.massBalance[0].id, 'old');
    assert.ok(snap.meta.warnings.some((w) => w.startsWith('massBalance: live fetch failed, kept data from 2026-01-01')));
    assert.equal(snap.glaciers[0].lat, null); // unparseable id -> null coordinates
  } finally {
    process.env.GLACIER_API_BASE = prev;
    await new Promise((r) => mock.close(r));
  }
});

test('cleanTerminus drops invalid and duplicate rows and records warnings', () => {
  const warnings = [];
  const out = cleanTerminus([
    { terminusobsloc: 'k', variation: -36, yr1: 202, yr2: 2021 },
    { terminusobsloc: 'k', variation: -1, yr1: 2000, yr2: 2001 },
    { terminusobsloc: 'k', variation: -1, yr1: 2000, yr2: 2001 },
    { terminusobsloc: 'k', variation: null, yr1: 2001, yr2: 2002 },
    { terminusobsloc: 'k', variation: 3, yr1: 2003, yr2: 2003 },
    { terminusobsloc: 'k', variation: 3, yr1: 2003, yr2: 2999 },
    { terminusobsloc: 'k', variation: 4, yr1: 1999, yr2: 2000 },
  ], 2026, warnings);
  assert.deepEqual(out.k.map((r) => [r.yr1, r.yr2, r.m]), [[1999, 2000, 4], [2000, 2001, -1]]);
  assert.equal(warnings.length, 5);
  assert.ok(warnings.some((w) => w.includes('k yr1=202 yr2=2021')));
});

test('locateSites: exact, alias, prefix, unlocated and deterministic spreading', () => {
  const photos = [
    { glacierphotoloc: 'breidamerkurj', lat: 64, lon: -16, glacier: { glims_id: 'GB' } },
    { glacierphotoloc: 'solheimaj', lat: 63.5, lon: -19.3, glacier: { glims_id: 'GS' } },
    { glacierphotoloc: 'exact-1', lat: 65, lon: -17, glacier: null },
  ];
  const sites = ['breidamj-fell', 'breidamj-nygrd', 'solheimaj-v', 'exact-1', 'nowhere'].map((id) => ({ id, name: id, plotId: 'p' }));
  const out = Object.fromEntries(locateSites(sites, photos).map((s) => [s.id, s]));
  assert.equal(out['breidamj-fell'].locationMatch, 'alias');
  assert.equal(out['solheimaj-v'].locationMatch, 'prefix');
  assert.equal(out['exact-1'].locationMatch, 'exact');
  assert.equal(out.nowhere.lat, null); assert.equal(out.nowhere.locationMatch, null);
  assert.equal(out['breidamj-fell'].lat, 64); // k=0 has no offset
  assert.ok(Math.abs(out['breidamj-nygrd'].lon - (-16 + 0.006 * Math.cos(Math.PI))) < 1e-5);
  assert.equal(out['breidamj-fell'].parentGlacierId, 'GB');
});

test('parseGlimsId', () => {
  assert.deepEqual(parseGlimsId('G341164E64838N'), { lat: 64.838, lon: -18.836 });
  assert.deepEqual(parseGlimsId('G013000E64000N'), { lat: 64, lon: 13 });
  assert.deepEqual(parseGlimsId('bogus'), { lat: null, lon: null });
});

test('committed snapshot matches the spec contract', () => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'snapshot.json'), 'utf8'));
  assert.equal(s.totalArea.length, 13);
  assert.equal(s.glaciers.length, 302);
  assert.equal(s.massBalance.length, 3);
  assert.equal(s.terminus.sites.length, 89);
  assert.equal(s.terminus.sites.filter((x) => x.lat != null).length, 77);
  assert.ok(s.stakes.length >= 70);
  assert.ok(s.meta.warnings.some((w) => w.includes('kirkjuj')));
  assert.deepEqual(s.meta.coverage, { minYear: 1838, maxObsYear: 2025, defaultStartYear: 1890 });
  const seen = new Set();
  for (const [id, rows] of Object.entries(s.terminus.variations)) for (const r of rows) {
    assert.ok(r.yr1 >= 1700 && r.yr1 < r.yr2);
    const k = `${id}|${r.yr1}|${r.yr2}|${r.m}`;
    assert.ok(!seen.has(k)); seen.add(k);
  }
  const hof = s.glaciers.find((g) => g.id === 'G341164E64838N');
  assert.equal(hof.lat, 64.838); assert.equal(hof.lon, -18.836); assert.equal(hof.series.length, 12);
  for (const g of s.glaciers) { assert.ok(g.lat >= 63.5 && g.lat <= 66.5); assert.ok(g.lon >= -24 && g.lon <= -13.5); }
});
