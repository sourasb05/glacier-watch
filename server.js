import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSnapshot, readSnapshotFile, writeSnapshotAtomic, snapshotUsable, snapshotPath } from './scripts/fetch-data.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.map': 'application/json', '.jpg': 'image/jpeg', '.gif': 'image/gif',
};

// Static mounts: URL prefix -> directory
const MOUNTS = [
  ['/vendor/leaflet/', path.join(ROOT, 'node_modules', 'leaflet', 'dist')],
  ['/vendor/chart.js/', path.join(ROOT, 'node_modules', 'chart.js', 'dist')],
  ['/css/', path.join(ROOT, 'public', 'css')],
  ['/js/', path.join(ROOT, 'public', 'js')],
];

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  res.writeHead(status, { 'Content-Length': buf.length, 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(buf);
}
const json = (res, status, obj, headers = {}) => send(res, status, JSON.stringify(obj), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache', ...headers });

function serveFile(req, res, file) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  });
}

function resolveStatic(pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const segs = decoded.split('/');
  if (segs.includes('..') || segs.includes('.')) return null;
  for (const [prefix, dir] of MOUNTS) {
    if (decoded.startsWith(prefix)) {
      const rel = decoded.slice(prefix.length);
      if (!rel) return null;
      const full = path.resolve(dir, rel);
      if (full !== dir && !full.startsWith(dir + path.sep)) return null;
      return full;
    }
  }
  return null;
}

let refreshing = false;

async function handleRefresh(res) {
  if (refreshing) return json(res, 409, { ok: false, error: 'A refresh is already running' });
  refreshing = true;
  try {
    const previous = readSnapshotFile();
    const snap = await buildSnapshot({ previous });
    if (!snapshotUsable(snap)) return json(res, 502, { ok: false, error: 'IMO API returned no usable data; old snapshot kept' });
    writeSnapshotAtomic(snap);
    return json(res, 200, { ok: true, generatedAt: snap.meta.generatedAt, warnings: snap.meta.warnings });
  } catch (e) {
    return json(res, 502, { ok: false, error: String(e && e.message ? e.message : e) });
  } finally {
    refreshing = false;
  }
}

export function createServer() {
  return http.createServer(async (req, res) => {
    let pathname;
    try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { return send(res, 404, 'Not found'); }
    const m = req.method;
    try {
      if (pathname === '/api/health') {
        if (m !== 'GET') return json(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
        const s = readSnapshotFile();
        return json(res, 200, { ok: true, snapshotGeneratedAt: s && s.meta ? s.meta.generatedAt : null });
      }
      if (pathname === '/api/snapshot') {
        if (m !== 'GET') return json(res, 405, { error: 'Method not allowed' }, { Allow: 'GET' });
        let text;
        try { text = fs.readFileSync(snapshotPath(), 'utf8'); const o = JSON.parse(text); if (!snapshotUsable(o) || !o.meta) throw new Error('bad shape'); }
        catch { return json(res, 503, { error: 'No valid data snapshot. Run: npm run fetch-data' }); }
        return send(res, 200, text, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
      }
      if (pathname === '/api/refresh') {
        if (m !== 'POST') return json(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
        return await handleRefresh(res);
      }
      if (pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });
      if (pathname === '/') {
        if (m !== 'GET' && m !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
        return serveFile(req, res, path.join(ROOT, 'public', 'index.html'));
      }
      const file = resolveStatic(pathname);
      if (!file) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
      if (m !== 'GET' && m !== 'HEAD') return send(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
      return serveFile(req, res, file);
    } catch (e) {
      return json(res, 500, { error: 'Internal error' });
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  createServer().listen(PORT, HOST, () => {
    console.log(`Glacier Watch running at http://${HOST}:${PORT}`);
  });
}
