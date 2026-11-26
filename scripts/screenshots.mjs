// Capture README screenshots from a running Glacier Watch server.
// Usage: node scripts/screenshots.mjs [baseUrl]   (default http://127.0.0.1:8787)
// Needs Google Chrome (override path with CHROME_BIN) and network access for map tiles.
import fs from 'node:fs';
import path from 'node:path';
import { launchChrome, ROOT, sleep } from '../tests/acceptance/helpers.mjs';

const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const OUT = path.join(ROOT, 'docs', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });

async function shotElement(c, selector, file, pad = 8) {
  await c.eval(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'start'})`);
  await sleep(600);
  const r = await c.eval(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return {x:b.left+scrollX,y:b.top+scrollY,w:b.width,h:b.height};})()`);
  const clip = { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.w + 2 * pad, height: r.h + 2 * pad, scale: 1 };
  const res = await c.send('Page.captureScreenshot', { format: 'png', clip, captureBeyondViewport: true });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(res.data, 'base64'));
  console.log('saved', file);
}

async function shotViewport(c, file) {
  await c.screenshot(path.join(OUT, file));
  console.log('saved', file);
}

const waitTiles = (c) => c.waitFor(`[...document.querySelectorAll('.leaflet-tile')].filter(t=>t.complete).length > 6`, 20000).catch(() => {});

// Desktop
const c = await launchChrome({ width: 1440, height: 900 });
try {
  await c.open(BASE, { blockTiles: false });
  await waitTiles(c);
  await c.setSlider(2025); await sleep(1500);
  await shotViewport(c, '01-overview.png');

  // Timeline: same map early in the record vs. today
  await c.setSlider(1945); await waitTiles(c); await sleep(800);
  await shotElement(c, '#map', '02-map-1945.png', 0);
  await c.setSlider(2025); await sleep(800);
  await shotElement(c, '#map', '03-map-2025.png', 0);

  await shotElement(c, '#analysis-card', '05-analysis.png');
  await shotElement(c, '#card-total', '06-total-area.png');
  await shotElement(c, '#card-mb', '07-mass-balance.png');
  await shotElement(c, '#card-terminus', '08-terminus.png');
  await shotElement(c, '#card-pred', '09-predictions.png');
  if (c.errors.length) console.warn('page errors:', c.errors);
} finally { c.close(); }

// Mobile
const m = await launchChrome({ width: 390, height: 844 });
try {
  await m.open(BASE, { blockTiles: false });
  await waitTiles(m); await sleep(1500);
  await shotViewport(m, '10-mobile.png');
} finally { m.close(); }
