// Shared helpers for acceptance tests: server spawner + tiny Chrome DevTools Protocol client (no dependencies).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import nodeTest from 'node:test';

// `npm test` (node --test tests/) also discovers this folder; acceptance tests are opt-in via GW_ACCEPTANCE=1 (see run.sh).
export const test = process.env.GW_ACCEPTANCE === '1' ? nodeTest : Object.assign(() => {}, { skip() {} });

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const REAL_SNAPSHOT = path.join(ROOT, 'data', 'snapshot.json');
export const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function tmpDir(prefix = 'gw-acc-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

export function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

export async function startServer({ env = {}, port } = {}) {
  port = port || await freePort();
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(port), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  for (let i = 0; i < 100 && !out.includes('Glacier Watch running'); i++) await sleep(50);
  if (!out.includes('Glacier Watch running')) { child.kill(); throw new Error('server did not start: ' + out); }
  return { port, base: `http://127.0.0.1:${port}`, child, output: () => out, stop: () => new Promise((r) => { child.once('exit', r); child.kill(); setTimeout(r, 1500); }) };
}

export function rawRequest(port, method, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

// ---- Chrome via CDP
export async function launchChrome({ width = 1280, height = 800, tz, extraArgs = [] } = {}) {
  const dir = tmpDir('gw-chrome-');
  const args = ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0',
    `--user-data-dir=${dir}`, `--window-size=${width},${height}`, '--hide-scrollbars', ...extraArgs, 'about:blank'];
  const env = { ...process.env }; if (tz) env.TZ = tz;
  const child = spawn(CHROME, args, { env, stdio: 'ignore' });
  let wsUrl;
  for (let i = 0; i < 200; i++) {
    try {
      const f = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split('\n');
      const port = f[0];
      const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = targets.find((t) => t.type === 'page');
      if (page) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch { /* retry */ }
    await sleep(100);
  }
  if (!wsUrl) { child.kill(); throw new Error('Chrome did not expose DevTools'); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0; const pending = new Map(); const listeners = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { const { res, rej } = pending.get(msg.id); pending.delete(msg.id); msg.error ? rej(new Error(JSON.stringify(msg.error))) : res(msg.result); }
    else if (msg.method) listeners.forEach((l) => l(msg));
  };
  const send = (method, params = {}) => new Promise((res, rej) => { const i = ++id; pending.set(i, { res, rej }); ws.send(JSON.stringify({ id: i, method, params })); });
  const c = {
    send, errors: [], requests: [], width, height,
    on: (fn) => listeners.push(fn),
    async eval(expr) {
      const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error('eval failed: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text) + ' in ' + expr.slice(0, 120));
      return r.result.value;
    },
    async waitFor(expr, timeout = 15000) {
      const t0 = Date.now();
      while (Date.now() - t0 < timeout) { try { if (await c.eval(expr)) return true; } catch { /* page not ready */ } await sleep(100); }
      throw new Error('waitFor timeout: ' + expr);
    },
    async open(url, { blockTiles = true, waitReady = true } = {}) {
      c.errors.length = 0; c.requests.length = 0;
      await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Log.enable');
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
      await send('Network.setBlockedURLs', { urls: blockTiles ? ['*tile.openstreetmap.org*'] : [] });
      await send('Page.navigate', { url });
      if (waitReady) await c.waitFor('!!window.__glacierWatch || (document.getElementById("fatal") && !document.getElementById("fatal").hidden)');
      await sleep(400);
    },
    async screenshot(file) {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
    },
    async setDates(start, end, { apply = true } = {}) {
      await c.eval(`(()=>{const s=document.getElementById('start-date'),e=document.getElementById('end-date');
        s.value=${JSON.stringify(start)}; e.value=${JSON.stringify(end)};
        for(const el of [s,e]){el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}
        ${apply ? "document.getElementById('apply-btn').click();" : ''} })()`);
      await sleep(250);
    },
    async setSlider(y) { await c.eval(`(()=>{const s=document.getElementById('year-slider');s.value=${y};s.dispatchEvent(new Event('input',{bubbles:true}));})()`); await sleep(150); },
    close() { try { ws.close(); } catch { /* */ } child.kill(); try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* */ } },
  };
  c.on((m) => {
    if (m.method === 'Runtime.exceptionThrown') c.errors.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') c.errors.push('console.error: ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
    if (m.method === 'Network.requestWillBeSent') c.requests.push(m.params.request.url);
    if (m.method === 'Network.loadingFailed' && !m.params.canceled && !m.params.blockedReason) c.errors.push('loadingFailed: ' + m.params.errorText + ' ' + (m.params.blockedReason || ''));
  });
  return c;
}
