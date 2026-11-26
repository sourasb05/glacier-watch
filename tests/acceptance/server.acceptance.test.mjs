// Spec section A (setup/server) + server edge cases. Run: node --test tests/acceptance/
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { test, ROOT, REAL_SNAPSHOT, startServer, rawRequest, tmpDir, freePort, sleep } from './helpers.mjs';

const snapText = fs.readFileSync(REAL_SNAPSHOT, 'utf8');
const snap = JSON.parse(snapText);
const realHashBefore = snapText;

test('A1 npm start prints banner, PORT env honored (A1)', async () => {
  const s = await startServer();
  try { assert.match(s.output(), /Glacier Watch running at http:\/\/127\.0\.0\.1:\d+/); } finally { await s.stop(); }
});

test('A1b default port is 8787 when PORT unset', async (t) => {
  const { createServer: _ } = await import('node:net');
  const free = await new Promise((r) => { const x = _().once('error', () => r(false)).listen(8787, '127.0.0.1', () => x.close(() => r(true))); });
  if (!free) return t.skip('port 8787 busy');
  const { spawn } = await import('node:child_process');
  const env = { ...process.env }; delete env.PORT;
  const c = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; c.stdout.on('data', (d) => { out += d; });
  for (let i = 0; i < 60 && !out.includes('running'); i++) await sleep(50);
  c.kill();
  assert.ok(out.includes('Glacier Watch running at http://127.0.0.1:8787'), out);
});

test('A1c server binds to 127.0.0.1 only', async () => {
  const s = await startServer();
  try {
    const { networkInterfaces } = await import('node:os');
    const ext = Object.values(networkInterfaces()).flat().find((i) => i && !i.internal && i.family === 'IPv4');
    if (!ext) return;
    const ok = await fetch(`http://${ext.address}:${s.port}/api/health`).then(() => true, () => false);
    assert.equal(ok, false, 'reachable on external interface');
  } finally { await s.stop(); }
});

test('A3 health', async () => {
  const s = await startServer();
  try {
    const r = await fetch(s.base + '/api/health'); assert.equal(r.status, 200);
    const j = await r.json(); assert.equal(j.ok, true); assert.equal(j.snapshotGeneratedAt, snap.meta.generatedAt);
  } finally { await s.stop(); }
});

test('A4/A5 snapshot content and integrity', async () => {
  const s = await startServer();
  try {
    const r = await fetch(s.base + '/api/snapshot');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /application\/json/); assert.equal(r.headers.get('cache-control'), 'no-cache');
    const j = await r.json();
    assert.equal(j.totalArea.length, 13);
    assert.equal(j.glaciers.length, 302);
    assert.equal(j.massBalance.length, 3);
    assert.equal(j.terminus.sites.length, 89);
    assert.equal(j.terminus.sites.filter((x) => x.lat != null && x.lon != null).length, 77);
    assert.ok(j.stakes.length >= 70, 'stakes ' + j.stakes.length);
    assert.ok(j.meta.warnings.some((w) => /kirkjuj/.test(w)), 'kirkjuj warning');
    for (const k of ['generatedAt', 'source', 'license', 'attribution', 'endpoints', 'coverage', 'warnings']) assert.ok(k in j.meta, 'meta.' + k);
    assert.deepEqual(Object.keys(j.meta.coverage).sort(), ['defaultStartYear', 'maxObsYear', 'minYear']);
    assert.equal(j.meta.coverage.minYear, 1838); assert.equal(j.meta.coverage.defaultStartYear, 1890);
    // integrity
    for (const [id, rows] of Object.entries(j.terminus.variations)) {
      const seen = new Set();
      for (const row of rows) {
        assert.ok(row.yr1 >= 1700, `${id} yr1 ${row.yr1}`);
        const k = `${row.yr1}|${row.yr2}|${row.m}`; assert.ok(!seen.has(k), `dup ${id} ${k}`); seen.add(k);
      }
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i].yr2 >= rows[i - 1].yr2, 'variations sorted by yr2 ' + id);
    }
    const hof = j.glaciers.find((g) => g.id === 'G341164E64838N');
    assert.equal(hof.lat, 64.838); assert.equal(hof.lon, -18.836); assert.equal(hof.series.length, 12);
    for (const g of j.glaciers) {
      if (g.lat != null) { assert.ok(g.lat >= 63.5 && g.lat <= 66.5, 'lat ' + g.id); assert.ok(g.lon >= -24 && g.lon <= -13.5, 'lon ' + g.id); }
      for (let i = 1; i < g.series.length; i++) assert.ok(g.series[i].year > g.series[i - 1].year, 'series sorted unique ' + g.id);
    }
    // 'only 1890' glaciers count
    assert.equal(j.glaciers.filter((g) => g.series.length === 1).length, 38, 'single-observation glaciers');
    assert.equal(j.glaciers.filter((g) => g.series.some((p) => p.year === 1890)).length, 301);
    assert.equal(j.glaciers.filter((g) => g.series.some((p) => p.year === 1945)).length, 20);
    // groups with unique ids, JSON has no NaN-ish values
    assert.equal(new Set(j.glaciers.map((g) => g.id)).size, j.glaciers.length);
    // mass balance null handling
    const hmb = j.massBalance.find((m) => m.id === 'G341164E64838N');
    assert.equal(hmb.series[0].year, 1988); assert.ok(hmb.series[0].bw == null && hmb.series[0].bs == null);
  } finally { await s.stop(); }
});

const TRAVERSAL = ['/js/../server.js', '/%2e%2e/package.json', '/vendor/leaflet/../../../package.json', '/js/%2e%2e/server.js', '/js/%2E%2E/%2E%2E/package.json',
  '/js/..%2fserver.js', '/js/..%2Fserver.js', '/js/%2e%2e%2fserver.js', '/js/..%5cserver.js', '/js/..\\server.js', '/js/%252e%252e/server.js', '/js/%00.js',
  '/js/main.js%00.png', '/css/../../package.json', '/vendor/chart.js/../../package.json', '/vendor/leaflet/..%2f..%2f..%2fpackage.json', '//etc/passwd', '/js//etc/passwd',
  '/vendor/leaflet/', '/js/', '/data/snapshot.json', '/server.js', '/package.json', '/node_modules/leaflet/package.json', '/scripts/fetch-data.mjs', '/tests/analysis.test.mjs', '/PROJECT_SPEC.md', '/.env', '/js/%c0%ae%c0%ae/server.js', '/js/..;/server.js'];
for (const p of TRAVERSAL) {
  test(`A6 traversal/forbidden path -> never served: ${p}`, async () => {
    const s = await startServer();
    try {
      const r = await rawRequest(s.port, 'GET', p);
      assert.ok([400, 404].includes(r.status), `status ${r.status} for ${p}`);
      assert.ok(!r.body.includes('createServer') && !r.body.includes('"name": "glacier-watch"') && !r.body.includes('root:'), 'leaked file contents');
    } finally { await s.stop(); }
  });
}

test('A6 /nope 404, POST / 405/404, other methods', async () => {
  const s = await startServer();
  try {
    assert.equal((await rawRequest(s.port, 'GET', '/nope')).status, 404);
    assert.ok([404, 405].includes((await rawRequest(s.port, 'POST', '/')).status));
    for (const m of ['PUT', 'DELETE', 'PATCH']) {
      const r1 = await rawRequest(s.port, m, '/js/main.js'); assert.ok([404, 405].includes(r1.status), m + ' static ' + r1.status);
      const r2 = await rawRequest(s.port, m, '/api/snapshot'); assert.ok([404, 405].includes(r2.status), m + ' snapshot ' + r2.status);
      const r3 = await rawRequest(s.port, m, '/api/refresh'); assert.ok([404, 405].includes(r3.status), m + ' refresh ' + r3.status);
    }
    assert.equal((await rawRequest(s.port, 'POST', '/api/health')).status, 405);
    assert.equal((await rawRequest(s.port, 'GET', '/api/refresh')).status, 405);
    assert.equal((await rawRequest(s.port, 'POST', '/js/main.js')).status, 405);
    assert.equal((await rawRequest(s.port, 'GET', '/api/unknown')).status, 404);
  } finally { await s.stop(); }
});

test('A6b query strings / odd URLs do not crash the server', async () => {
  const s = await startServer();
  try {
    for (const p of ['/?x=%', '/api/health?foo=%zz', '/api/snapshot?a[]=1&a[]=2', '/js/main.js?v=%00', '/%', '/%zz', '/js/%', '/' + 'a'.repeat(9000), '/api/health#frag']) {
      const r = await rawRequest(s.port, 'GET', p).catch((e) => ({ status: 'ERR ' + e.message }));
      assert.ok([200, 400, 404, 414, 431].includes(r.status), `${p.slice(0, 40)} -> ${r.status}`);
    }
    assert.equal((await fetch(s.base + '/api/health')).status, 200, 'server still alive');
  } finally { await s.stop(); }
});

test('A7 static assets 200 with correct types; no CDN refs in html', async () => {
  const s = await startServer();
  try {
    for (const [p, type] of [['/', /text\/html/], ['/css/app.css', /text\/css/], ['/js/main.js', /javascript/], ['/js/analysis.js', /javascript/], ['/vendor/leaflet/leaflet.js', /javascript/], ['/vendor/leaflet/leaflet.css', /text\/css/],
      ['/vendor/leaflet/images/marker-icon.png', /image\/png/], ['/vendor/chart.js/chart.umd.js', /javascript/]]) {
      const r = await fetch(s.base + p); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-type'), type, p);
    }
    const html = await (await fetch(s.base + '/')).text();
    assert.ok(!/https?:\/\/(?!www\.vedur|creativecommons|www\.openstreetmap|api\.vedur)[^"' ]*\.(js|css)/.test(html), 'CDN script/css ref');
    assert.ok(!/cdn|unpkg|jsdelivr|googleapis/i.test(html));
    assert.equal((await rawRequest(s.port, 'HEAD', '/js/main.js')).status, 200);
  } finally { await s.stop(); }
});

test('A41 missing snapshot -> 503 JSON, health still 200 with null, server alive', async () => {
  const d = tmpDir(); const f = path.join(d, 'nope.json');
  const s = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f } });
  try {
    const r = await fetch(s.base + '/api/snapshot'); assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: 'No valid data snapshot. Run: npm run fetch-data' });
    const h = await fetch(s.base + '/api/health'); assert.equal(h.status, 200); assert.equal((await h.json()).snapshotGeneratedAt, null);
    assert.equal((await fetch(s.base + '/')).status, 200);
  } finally { await s.stop(); fs.rmSync(d, { recursive: true, force: true }); }
});

for (const [name, content] of [['corrupt JSON', '{"meta": {'], ['empty file', ''], ['JSON null', 'null'], ['JSON array', '[]'], ['JSON without meta', '{"glaciers":[]}'], ['binary garbage', '\u0000\u0001\u0002']]) {
  test(`server edge: snapshot ${name}`, async () => {
    const d = tmpDir(); const f = path.join(d, 's.json'); fs.writeFileSync(f, content);
    const s = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f } });
    try {
      const r = await fetch(s.base + '/api/snapshot');
      // Valid-JSON-but-wrong-shape files are a judgement call; spec requires 503 for "missing or invalid JSON" and says "No valid data snapshot".
      assert.equal(r.status, 503, `got ${r.status} (body ${(await r.text()).slice(0, 60)})`);
      assert.equal((await fetch(s.base + '/api/health')).status, 200);
    } finally { await s.stop(); fs.rmSync(d, { recursive: true, force: true }); }
  });
}

test('A42 refresh with unreachable API -> 502, snapshot untouched, server alive', async () => {
  const d = tmpDir(); const f = path.join(d, 's.json'); fs.writeFileSync(f, snapText);
  const s = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f, GLACIER_API_BASE: 'http://127.0.0.1:9' } });
  try {
    const r = await fetch(s.base + '/api/refresh', { method: 'POST' });
    assert.equal(r.status, 502); const j = await r.json(); assert.equal(j.ok, false); assert.ok(j.error);
    assert.equal(fs.readFileSync(f, 'utf8'), snapText, 'snapshot modified');
    assert.deepEqual(fs.readdirSync(d), ['s.json'], 'stray tmp files: ' + fs.readdirSync(d));
    assert.equal((await fetch(s.base + '/api/health')).status, 200);
    // second refresh after the first finished must not be stuck on 409
    assert.equal((await fetch(s.base + '/api/refresh', { method: 'POST' })).status, 502);
  } finally { await s.stop(); fs.rmSync(d, { recursive: true, force: true }); }
});

test('A42b refresh with missing snapshot + API down -> 502 and no snapshot created', async () => {
  const d = tmpDir(); const f = path.join(d, 'none.json');
  const s = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f, GLACIER_API_BASE: 'http://127.0.0.1:9' } });
  try {
    const r = await fetch(s.base + '/api/refresh', { method: 'POST' }); assert.equal(r.status, 502);
    assert.ok(!fs.existsSync(f), 'wrote an empty/unusable snapshot');
  } finally { await s.stop(); fs.rmSync(d, { recursive: true, force: true }); }
});

test('A42c refresh with API returning garbage (200 non-JSON) -> 502 not 500/200', async () => {
  const http = await import('node:http');
  const fake = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end('<html>oops</html>'); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const d = tmpDir(); const f = path.join(d, 's.json'); fs.writeFileSync(f, snapText);
  const s = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f, GLACIER_API_BASE: `http://127.0.0.1:${fake.address().port}` } });
  try {
    const r = await fetch(s.base + '/api/refresh', { method: 'POST' });
    assert.equal(r.status, 502, 'status ' + r.status);
    assert.equal(fs.readFileSync(f, 'utf8'), snapText);
  } finally { await s.stop(); fake.close(); fs.rmSync(d, { recursive: true, force: true }); }
});

test('A42d concurrent refresh -> second gets 409', async () => {
  const http = await import('node:http');
  const fake = http.createServer((q, r) => setTimeout(() => { r.writeHead(500); r.end('x'); }, 1500));
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const d = tmpDir(); const f = path.join(d, 's.json'); fs.writeFileSync(f, snapText);
  const s = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f, GLACIER_API_BASE: `http://127.0.0.1:${fake.address().port}` } });
  try {
    const p1 = fetch(s.base + '/api/refresh', { method: 'POST' });
    await sleep(300);
    const r2 = await fetch(s.base + '/api/refresh', { method: 'POST' });
    assert.equal(r2.status, 409);
    await p1.catch(() => {});
  } finally { await s.stop(); fake.close(); fs.rmSync(d, { recursive: true, force: true }); }
}, { timeout: 120000 });

test('A43 fetch-data CLI with unreachable API -> non-zero exit, snapshot unchanged', () => {
  const d = tmpDir(); const f = path.join(d, 's.json'); fs.writeFileSync(f, snapText);
  const r = spawnSync(process.execPath, ['scripts/fetch-data.mjs'], { cwd: ROOT, env: { ...process.env, GLACIER_API_BASE: 'http://127.0.0.1:9', GLACIER_SNAPSHOT_PATH: f }, encoding: 'utf8', timeout: 180000 });
  try {
    assert.notEqual(r.status, 0, 'exit code ' + r.status + ' ' + r.stdout + r.stderr);
    assert.equal(fs.readFileSync(f, 'utf8'), snapText);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}, { timeout: 200000 });

test('A43b fetch-data CLI with unreachable API and no previous snapshot -> non-zero, no file', () => {
  const d = tmpDir(); const f = path.join(d, 'none.json');
  const r = spawnSync(process.execPath, ['scripts/fetch-data.mjs'], { cwd: ROOT, env: { ...process.env, GLACIER_API_BASE: 'http://127.0.0.1:9', GLACIER_SNAPSHOT_PATH: f }, encoding: 'utf8', timeout: 180000 });
  try { assert.notEqual(r.status, 0); assert.ok(!fs.existsSync(f)); } finally { fs.rmSync(d, { recursive: true, force: true }); }
}, { timeout: 200000 });

test('A44 npm run fetch-data online (writes to TEMP path; skipped if API unreachable)', async (t) => {
  const reach = await fetch('https://api.vedur.is/glaciers/glacier/area/total', { signal: AbortSignal.timeout(8000) }).then((r) => r.ok, () => false);
  if (!reach) return t.skip('IMO API not reachable from this machine');
  const d = tmpDir(); const f = path.join(d, 's.json');
  const r = spawnSync('npm', ['run', 'fetch-data', '--silent'], { cwd: ROOT, env: { ...process.env, GLACIER_SNAPSHOT_PATH: f }, encoding: 'utf8', timeout: 400000 });
  try {
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert.equal(j.totalArea.length, 13); assert.equal(j.glaciers.length, 302); assert.equal(j.massBalance.length, 3);
    assert.equal(j.terminus.sites.length, 89); assert.ok(j.stakes.length >= 70);
    assert.match(r.stdout, /13/); assert.match(r.stdout, /302/);
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
}, { timeout: 420000 });

test('A-last real snapshot was not modified by the suite', () => {
  assert.equal(fs.readFileSync(REAL_SNAPSHOT, 'utf8'), realHashBefore);
});
