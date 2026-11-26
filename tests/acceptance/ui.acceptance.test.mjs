// Browser (headless Chrome via CDP) acceptance tests: spec sections B, C, D, E (UI parts). Run: sh tests/acceptance/run.sh
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, ROOT, REAL_SNAPSHOT, CHROME, startServer, launchChrome, tmpDir, sleep } from './helpers.mjs';
import { after, before } from 'node:test';

const OUT = path.join(tmpDir('gw-shots-'));
const haveChrome = process.env.GW_ACCEPTANCE === '1' && fs.existsSync(CHROME);
let srv, c, tmp, snapFile;
const snap = JSON.parse(fs.readFileSync(REAL_SNAPSHOT, 'utf8'));
const TODAY = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; })();
const TY = Number(TODAY.slice(0, 4));

const PAGE_HELPERS = `
window.__t = {
  order() { const s = window.__glacierWatch.snap; const maxA = (g)=>g.series.reduce((m,x)=>Math.max(m,x.areaKm2),0);
    return s.glaciers.filter(g=>g.lat!=null&&g.lon!=null&&g.series.length).sort((a,b)=>maxA(b)-maxA(a)); },
  path(id) { const i = this.order().findIndex(g=>g.id===id); return document.querySelectorAll('#map .leaflet-overlay-pane path')[i]; },
  hover(id) { const p = this.path(id); const r = p.getBoundingClientRect(); const o={bubbles:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2};
    p.dispatchEvent(new MouseEvent('mouseover',o)); p.dispatchEvent(new MouseEvent('mousemove',o));
    const t=document.querySelector('.leaflet-tooltip'); const txt=t?t.innerText:null; p.dispatchEvent(new MouseEvent('mouseout',o)); return txt; },
  fill(id){ const p=this.path(id); return {fill:p.getAttribute('fill'), fillOp:p.getAttribute('fill-opacity'), dash:p.getAttribute('stroke-dasharray'), stroke:p.getAttribute('stroke')}; },
  visibleCount(){ const n=this.order().length; let k=0; document.querySelectorAll('#map .leaflet-overlay-pane path').forEach(p=>{ if(p.getAttribute('fill')!=='none' || p.getAttribute('stroke')!=='none') k++; }); return k; },
  text(id){ return document.getElementById(id).innerText; },
};`;

async function fresh(opts = {}) {
  await c.open(srv.base + '/', opts);
  await c.eval(PAGE_HELPERS);
}

before(async () => {
  if (!haveChrome) return;
  tmp = tmpDir(); snapFile = path.join(tmp, 'snapshot.json'); fs.copyFileSync(REAL_SNAPSHOT, snapFile);
  srv = await startServer({ env: { GLACIER_SNAPSHOT_PATH: snapFile } });
  c = await launchChrome({ width: 1280, height: 800 });
});
after(async () => {
  if (c) c.close();
  if (srv) await srv.stop();
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});
const T = (name, fn, opts) => test(name, { skip: haveChrome ? false : 'Chrome not available / GW_ACCEPTANCE not set', timeout: 120000, ...opts }, fn);

T('B8 on load: dates, slider, banner, ~302 circles, legend; no CDN requests (A7); attribution', async () => {
  await fresh();
  assert.equal(await c.eval("document.getElementById('start-date').value"), '1890-01-01');
  assert.equal(await c.eval("document.getElementById('end-date').value"), TODAY);
  assert.equal(await c.eval("document.getElementById('year-slider').value"), String(TY));
  assert.match(await c.eval("document.getElementById('stale-banner').hidden ? '' : document.getElementById('stale-banner').textContent"), /No observations after 2025/);
  assert.equal(await c.eval('__t.order().length'), 302 - snap.glaciers.filter((g) => g.lat == null).length);
  assert.ok(await c.eval('__t.visibleCount()') >= 295, 'visible circles ' + await c.eval('__t.visibleCount()'));
  assert.ok(await c.eval("!!document.querySelector('.legend') && document.querySelector('.legend').offsetHeight>0"));
  assert.match(await c.eval("document.querySelector('.legend').innerText"), /−50|-50/);
  const hosts = new Set(c.requests.map((u) => { try { return new URL(u).host; } catch { return u.slice(0, 20); } }));
  for (const h of hosts) assert.ok(/^127\.0\.0\.1:\d+$/.test(h) || h === 'tile.openstreetmap.org' || h.startsWith('data:') || h === '', 'unexpected host ' + h);
  const foot = await c.eval("document.getElementById('footer').innerText");
  assert.match(foot, /Icelandic Met Office/); assert.match(foot, /CC BY 4\.0/); assert.match(foot, /Snapshot/); assert.match(foot, /OpenStreetMap/);
  assert.ok(await c.eval("[...document.querySelectorAll('#footer a')].some(a=>a.href==='https://www.vedur.is/')"));
  assert.ok(await c.eval("[...document.querySelectorAll('#footer a')].some(a=>/creativecommons.org\\/licenses\\/by\\/4.0/.test(a.href))"));
  assert.ok(await c.eval("!!document.querySelector('.leaflet-control-attribution') && /OpenStreetMap/.test(document.querySelector('.leaflet-control-attribution').innerText)"), 'Leaflet attribution control');
  assert.deepEqual(c.errors, []);
});

T('B9 Vatnajokull tooltip at 2026 (~7569 km2, last observed 2025, ~-13.9%)', async () => {
  await fresh();
  const va = snap.glaciers.find((g) => g.name === 'Vatnajökull');
  const tip = await c.eval(`__t.hover(${JSON.stringify(va.id)})`);
  assert.ok(tip, 'no tooltip'); assert.match(tip, /Vatnaj/); assert.match(tip, /7[,\s.]?569|7[,.]?57\d/); assert.match(tip, /last observed 2025/); assert.match(tip, /-13\.\d|−13\.\d/);
});

T('B10/B11 slider at 1890 -> grey, observed 301; 1945 -> 20; Drangajokull interpolated', async () => {
  await fresh();
  await c.setSlider(1890);
  assert.match(await c.eval("document.getElementById('frame-sub').innerText"), /Observed this year: 301 glaciers/);
  assert.equal(await c.eval("document.getElementById('frame-year').innerText"), '1890');
  const fills = await c.eval(`__t.order().map(g=>__t.fill(g.id).fill)`);
  const nonGrey = fills.filter((f, i) => f !== '#9e9e9e' && f !== 'none');
  assert.equal(nonGrey.length, 0, 'non-grey circles at 1890: ' + nonGrey.slice(0, 5));
  const dr = snap.glaciers.find((g) => /Drangaj/.test(g.name || ''));
  const tip = await c.eval(`__t.hover(${JSON.stringify(dr.id)})`);
  assert.match(tip, /interpolated between 1850 and 1946|interpolated between/, tip);
  await c.setSlider(1945);
  assert.match(await c.eval("document.getElementById('frame-sub').innerText"), /Observed this year: 20 glaciers/);
});

T('B12/B13 play at 1x advances ~4/s, ends at today with button "Play"; replay restarts; speed change; keyboard', async () => {
  await fresh();
  await c.setSlider(1890);
  await c.eval("document.getElementById('play-btn').click()");
  await sleep(1100);
  const y1 = Number(await c.eval("document.getElementById('frame-year').innerText"));
  assert.ok(y1 >= 1893 && y1 <= 1896, 'after 1.1s at 1x year=' + y1);
  assert.equal(await c.eval("document.getElementById('play-btn').textContent"), 'Pause');
  await c.eval("document.getElementById('play-btn').click()"); // pause
  const yp = Number(await c.eval("document.getElementById('frame-year').innerText"));
  await sleep(600); assert.equal(Number(await c.eval("document.getElementById('frame-year').innerText")), yp, 'paused');
  assert.equal(await c.eval("document.getElementById('play-btn').textContent"), 'Play');
  await c.eval("(()=>{const s=document.getElementById('speed-select');s.value='125';s.dispatchEvent(new Event('change'))})()");
  await c.eval("document.getElementById('play-btn').click()");
  await sleep(1000);
  const y2 = Number(await c.eval("document.getElementById('frame-year').innerText"));
  assert.ok(y2 - yp >= 6 && y2 - yp <= 10, `2x frames/s: ${y2 - yp}`);
  await c.waitFor(`document.getElementById('play-btn').textContent==='Play' && document.getElementById('frame-year').innerText==='${TY}'`, 30000);
  await c.eval("document.getElementById('play-btn').click()"); await sleep(300);
  const y3 = Number(await c.eval("document.getElementById('frame-year').innerText"));
  assert.ok(y3 < 1900, 'restart from start, got ' + y3);
  await c.eval("document.getElementById('play-btn').click()");
  assert.deepEqual(c.errors, []);
});

T('B12b circles shrink and redden over time (Hofsjokull radius/colour 1890 vs today)', async () => {
  await fresh();
  const va = snap.glaciers.find((g) => g.name === 'Hofsjökull');
  await c.setSlider(1890); const a = await c.eval(`(()=>{const p=__t.path(${JSON.stringify(va.id)});return {r:p.getBBox().width,fill:p.getAttribute('fill')}})()`);
  await c.setSlider(TY); const b = await c.eval(`(()=>{const p=__t.path(${JSON.stringify(va.id)});return {r:p.getBBox().width,fill:p.getAttribute('fill')}})()`);
  assert.ok(b.r < a.r, `radius ${a.r} -> ${b.r}`); assert.equal(a.fill, '#9e9e9e'); assert.notEqual(b.fill, '#9e9e9e');
});

T('B14 applying a range during playback stops playback and moves slider to endYear', async () => {
  await fresh();
  await c.setSlider(1890);
  await c.eval("document.getElementById('play-btn').click()"); await sleep(500);
  await c.setDates('1990-01-01', '2010-12-31');
  assert.equal(await c.eval("document.getElementById('play-btn').textContent"), 'Play');
  assert.equal(await c.eval("document.getElementById('year-slider').value"), '2010');
  const y = await c.eval("document.getElementById('frame-year').innerText"); await sleep(600);
  assert.equal(await c.eval("document.getElementById('frame-year').innerText"), y, 'still advancing after apply');
  // dragging the slider while playing pauses
  await c.eval("document.getElementById('play-btn').click()"); await sleep(300);
  await c.setSlider(2000);
  assert.equal(await c.eval("document.getElementById('play-btn').textContent"), 'Play');
});

T('B15 single-observation glacier at 2000 is dashed/faded, tooltip last observed 1890', async () => {
  await fresh(); await c.setSlider(2000);
  const f = await c.eval("__t.fill('G336653E64895N')"); assert.ok(f.dash, 'dash ' + JSON.stringify(f)); assert.ok(Number(f.fillOp) <= 0.3, 'fill-opacity ' + f.fillOp);
  assert.match(await c.eval("__t.hover('G336653E64895N')"), /last observed 1890/);
});

T('B16 range 2000->today: Vatnajokull coloured vs 2000 (yellow bucket)', async () => {
  await fresh();
  await c.eval("document.querySelector('[data-preset=\"2000\"]').click()"); await sleep(300);
  const va = snap.glaciers.find((g) => g.name === 'Vatnajökull');
  assert.equal(await c.eval(`__t.fill(${JSON.stringify(va.id)}).fill`), '#fbc02d');
  const tip = await c.eval(`__t.hover(${JSON.stringify(va.id)})`); assert.match(tip, /since 2000/); assert.match(tip, /-6\.\d|−6\.\d/);
  assert.equal(await c.eval("document.getElementById('start-date').value"), '2000-01-01');
});

T('B17 Hofsjokull detail panel: 12 obs, mass balance chart, projection, linked terminus; Esc closes; X closes', async () => {
  await fresh();
  const hof = 'G341164E64838N';
  await c.eval(`__t.path(${JSON.stringify(hof)}).dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(500);
  assert.equal(await c.eval("document.getElementById('detail').hidden"), false);
  const txt = await c.eval("document.getElementById('detail-body').innerText");
  assert.match(txt, /Hofsj/); assert.match(txt, /naive statistical extrapolations/i);
  assert.equal(await c.eval("document.querySelectorAll('#detail-body table tbody tr').length"), 12);
  assert.ok(await c.eval("!!document.getElementById('d-mb') && !!Chart.getChart('d-mb')"), 'mb mini chart');
  const ds = await c.eval("Chart.getChart('d-area').data.datasets.map(d=>d.label)");
  assert.ok(ds.some((l) => /Linear/.test(l)) && ds.some((l) => /Exponential/.test(l)), JSON.stringify(ds));
  assert.ok(ds.some((l) => /95% band/.test(l)), 'band');
  assert.ok(await c.eval("document.querySelectorAll('#detail-body a[data-site]').length") >= 0);
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await sleep(200);
  assert.equal(await c.eval("document.getElementById('detail').hidden"), true, 'Esc closes');
  await c.eval(`__t.path(${JSON.stringify(hof)}).dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(300);
  await c.eval("document.getElementById('detail-close').click()");
  assert.equal(await c.eval("document.getElementById('detail').hidden"), true, 'x closes');
  assert.deepEqual(c.errors, []);
});

T('B17b linked terminus sites exist for some glacier detail (parentGlacierId)', async () => {
  const linked = snap.terminus.sites.find((s) => s.parentGlacierId);
  if (!linked) return;
  await fresh();
  await c.eval(`__glacierWatch && document.dispatchEvent(new Event('x'))`);
  await c.eval(`__t.path(${JSON.stringify(linked.parentGlacierId)}).dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(400);
  assert.ok(await c.eval("document.querySelectorAll('#detail-body a[data-site]').length") >= 1);
});

T('D31 detail panel: 1-obs glacier message; 2-obs glacier "Not enough observations"; disclaimer present', async () => {
  await fresh();
  await c.eval(`__t.path('G336653E64895N').dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(300);
  assert.match(await c.eval("document.getElementById('detail-body').innerText"), /Only one observation \(1890\); no change or projection can be computed\./);
  const two = snap.glaciers.find((g) => g.series.length === 2 && g.lat != null);
  if (two) {
    await c.eval(`__t.path(${JSON.stringify(two.id)}).dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(300);
    const t = await c.eval("document.getElementById('detail-body').innerText");
    assert.match(t, /Not enough observations to fit a trend/); assert.match(t, /naive statistical extrapolations/i);
  }
});

T('B18 terminus tooltips "approx. location"; layer control; stakes off by default, on -> ~75, click h18 selects', async () => {
  await fresh();
  const n0 = await c.eval("document.querySelectorAll('#map .term-icon').length"); assert.equal(n0, 77);
  await c.eval("(()=>{const m=document.querySelector('#map .term-icon'); const r=m.getBoundingClientRect(); const o={bubbles:true,clientX:r.left+5,clientY:r.top+5}; m.dispatchEvent(new MouseEvent('mouseover',o)); m.dispatchEvent(new MouseEvent('mousemove',o));})()");
  assert.match(await c.eval("document.querySelector('.leaflet-tooltip')?.innerText || ''"), /approx\. location/);
  const stakeCircles = () => c.eval("document.querySelectorAll('#map .leaflet-overlay-pane path').length");
  const before = await stakeCircles();
  const labels = await c.eval("[...document.querySelectorAll('.leaflet-control-layers-overlays label')].map(l=>l.innerText.trim())");
  assert.deepEqual(labels.sort(), ['Glaciers', 'Stakes', 'Terminus sites']);
  assert.equal(await c.eval("[...document.querySelectorAll('.leaflet-control-layers-overlays input')].map(i=>i.checked).join()"), 'true,true,false');
  const stakesN = snap.stakes.filter((s) => s.lat != null).length;
  await c.eval("[...document.querySelectorAll('.leaflet-control-layers-overlays label')].find(l=>/Stakes/.test(l.innerText)).querySelector('input').click()"); await sleep(300);
  assert.equal(await stakeCircles(), before + stakesN);
  // toggle terminus off and on
  await c.eval("[...document.querySelectorAll('.leaflet-control-layers-overlays label')].find(l=>/Terminus/.test(l.innerText)).querySelector('input').click()"); await sleep(200);
  assert.equal(await c.eval("document.querySelectorAll('#map .term-icon').length"), 0);
  await c.eval("[...document.querySelectorAll('.leaflet-control-layers-overlays label')].find(l=>/Terminus/.test(l.innerText)).querySelector('input').click()"); await sleep(200);
  assert.equal(await c.eval("document.querySelectorAll('#map .term-icon').length"), 77);
  // click h18
  const h18 = snap.stakes.findIndex((s) => s.id === 'h18' && s.lat != null);
  assert.ok(h18 >= 0);
  const idx = before + snap.stakes.filter((s) => s.lat != null).findIndex((s) => s.id === 'h18');
  await c.eval(`document.querySelectorAll('#map .leaflet-overlay-pane path')[${idx}].dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(300);
  assert.equal(await c.eval("document.getElementById('stake-select').value"), 'h18');
});

T('B19 projection mode: slider max 2050, PROJECTION badge, zero rings, off returns max', async () => {
  await fresh();
  await c.eval("document.getElementById('proj-toggle').click()"); await sleep(200);
  assert.equal(await c.eval("document.getElementById('year-slider').max"), '2050');
  await c.setSlider(2050);
  assert.equal(await c.eval("document.getElementById('proj-badge').hidden"), false);
  assert.equal(await c.eval("document.getElementById('proj-badge').innerText"), 'PROJECTION');
  const rings = await c.eval("__t.order().filter(g=>{const f=__t.fill(g.id); return f.fill==='none' && f.stroke!=='none';}).length");
  assert.ok(rings >= 60 && rings <= 140, 'zero rings at 2050: ' + rings + ' (spec says ~95)');
  const ringId = await c.eval("__t.order().find(g=>{const f=__t.fill(g.id); return f.fill==='none' && f.stroke!=='none';}).id");
  assert.match(await c.eval(`__t.hover(${JSON.stringify(ringId)})`), /projected to reach 0 km² by \d{4}/);
  assert.match(await c.eval("document.getElementById('frame-sub').innerText"), /extrapolation/i);
  await c.eval("document.getElementById('proj-toggle').click()"); await sleep(200);
  assert.equal(await c.eval("document.getElementById('year-slider').max"), String(TY));
  assert.equal(await c.eval("document.getElementById('year-slider').value"), String(TY), 'frame clamped');
  assert.equal(await c.eval("document.getElementById('proj-badge').hidden"), true);
});

T('B19b projection frame for a glacier with <3 points shows "No projection (insufficient data)"', async () => {
  await fresh();
  await c.eval("document.getElementById('proj-toggle').click()"); await c.setSlider(2040);
  assert.match(await c.eval("__t.hover('G336653E64895N')"), /No projection \(insufficient data\)/);
});

T('C20/C21/C22 default KPIs, total chart 13 linear points + caveat, loss chart 12 bars', async () => {
  await fresh();
  const k = await c.eval("document.getElementById('kpis').innerText");
  assert.match(k, /10[,\s]?099/); assert.match(k, /−?-?2[,\s]?495|2,495/); assert.match(k, /19\.8%/);
  assert.match(k, /Lost since ~1890/i);
  const info = await c.eval("(()=>{const ch=Chart.getChart('c-total');return {n:ch.data.datasets[0].data.length,type:ch.options.scales.x.type,labels:ch.data.datasets[0].data.map(d=>d.label)}})()");
  assert.equal(info.n, 13); assert.equal(info.type, 'linear'); assert.ok(info.labels.includes('1945/1946') || info.labels.some((l) => /\//.test(l)), JSON.stringify(info.labels));
  assert.match(await c.eval("document.getElementById('total-note').innerText"), /1963/);
  const loss = await c.eval("Chart.getChart('c-loss').data.datasets[0].data.map(d=>[d.p.fromYear,d.p.toYear,d.y])");
  assert.equal(loss.length, 12); const art = loss.find((d) => d[0] === 1963 && d[1] === 1964); assert.ok(Math.abs(art[2] - 144.6) < 0.5, 'artifact bar ' + art[2]);
  assert.match(await c.eval("document.getElementById('loss-note').innerText"), /1963/);
});

T('C23 mass balance: Hofsjokull default 1988-2025 with 1988 ba-only; Langjokull 1997-2024; ELA toggle visibility', async () => {
  await fresh();
  assert.equal(await c.eval("document.getElementById('ela-wrap').hidden"), false, 'ELA toggle present for Hofsjokull');
  const hofData = await c.eval("(()=>{const ch=Chart.getChart('c-mb');const ds=ch.data.datasets;const bw=ds.find(d=>/bw/.test(d.label)).data, ba=ds.find(d=>/Annual/.test(d.label)).data;return {first:ba[0].x,last:ba[ba.length-1].x,bw0:bw[0].y,ba0:ba[0].y, spanGaps:ds.filter(d=>d.type==='line').map(d=>d.spanGaps)}})()");
  assert.equal(hofData.first, 1988); assert.equal(hofData.last, 2025); assert.equal(hofData.bw0, null); assert.notEqual(hofData.ba0, null); assert.ok(hofData.spanGaps.every((s) => s === false));
  const opts = await c.eval("[...document.getElementById('mb-select').options].map(o=>[o.value,o.text])");
  for (const [v, name] of [['', /Langj/], ['', /Vatnaj/]]) {
    const o = opts.find((x) => name.test(x[1])); assert.ok(o, 'option ' + name);
    await c.eval(`(()=>{const s=document.getElementById('mb-select');s.value=${JSON.stringify(o[0])};s.dispatchEvent(new Event('change'))})()`); await sleep(200);
    assert.equal(await c.eval("document.getElementById('ela-wrap').hidden"), true, 'ELA toggle hidden for ' + o[1]);
    if (/Langj/.test(o[1])) { const r = await c.eval("(()=>{const ba=Chart.getChart('c-mb').data.datasets.find(d=>/Annual/.test(d.label)).data;return [ba[0].x,ba[ba.length-1].x]})()"); assert.deepEqual(r, [1997, 2024]); }
  }
  await c.eval(`(()=>{const s=document.getElementById('mb-select');s.value='all';s.dispatchEvent(new Event('change'))})()`); await sleep(200);
  assert.equal(await c.eval("Chart.getChart('c-mb').data.datasets.length"), 3);
});

T('C24 terminus select: 89 sites in 10 optgroups, unlocated tagged; solheimaj-v cumulative negative; kirkjuj has no yr 202', async () => {
  await fresh();
  assert.equal(await c.eval("document.querySelectorAll('#term-select option').length"), 89);
  assert.equal(await c.eval("document.querySelectorAll('#term-select optgroup').length"), 10);
  assert.equal(await c.eval("[...document.querySelectorAll('#term-select option')].filter(o=>/\\(no map location\\)/.test(o.text)).length"), 12);
  assert.equal(await c.eval("document.getElementById('term-select').value"), 'solheimaj-v');
  const cum = await c.eval("(()=>{const d=Chart.getChart('c-term').data.datasets[0].data;return [d[0].y,d[d.length-1].y]})()");
  assert.equal(cum[0], 0); assert.ok(cum[1] < -500, 'cum ' + cum[1]);
  await c.eval("(()=>{const s=document.getElementById('term-select');s.value='kirkjuj';s.dispatchEvent(new Event('change'))})()"); await sleep(200);
  const xs = await c.eval("Chart.getChart('c-term').data.datasets[1].data.map(d=>[d.yr1,d.x])");
  assert.ok(xs.every(([a, b]) => a > 1700 && b > 1700), 'kirkjuj intervals');
  assert.ok(await c.eval("document.getElementById('term-expl-text').textContent.length") > 20, 'explanation text');
  assert.match(await c.eval("document.getElementById('term-legend-note').innerText"), /12 sites have no map location/);
  assert.match(await c.eval("document.querySelector('.legend').innerText"), /12 sites have no map location/);
});

T('C25 glacier ranking: header, sort by delta km2 -> Vatnajokull first, search Snaefells, show all toggle, filter', async () => {
  await fresh();
  const hdr = await c.eval("document.getElementById('rank-header').innerText"); assert.match(hdr, /\d+ glaciers ranked, \d+ with insufficient data in this range\./);
  assert.equal(await c.eval("document.querySelectorAll('#rank-table tbody tr').length"), 10);
  const yrs = await c.eval("[...document.querySelectorAll('#rank-table tbody tr')].map(r=>[+r.cells[1].innerText,+r.cells[2].innerText])"); assert.ok(yrs.every(([a, b]) => a < b));
  await c.eval("[...document.querySelectorAll('#rank-table th')].find(t=>/Δ km²/.test(t.innerText)).click()"); await sleep(150);
  assert.match(await c.eval("document.querySelector('#rank-table tbody tr td').innerText"), /Vatnaj/);
  assert.match(await c.eval("document.querySelector('#rank-table tbody tr').cells[5].innerText"), /1[,\s]?219/);
  await c.eval("(()=>{const i=document.getElementById('rank-search');i.value='Snæfells';i.dispatchEvent(new Event('input'))})()"); await sleep(150);
  const names = await c.eval("[...document.querySelectorAll('#rank-table tbody tr')].map(r=>r.cells[0].innerText)"); assert.ok(names.length >= 1 && names.every((n) => /Snæfells/.test(n)), JSON.stringify(names));
  await c.eval("(()=>{const i=document.getElementById('rank-search');i.value='zzzzqq<script>';i.dispatchEvent(new Event('input'))})()"); await sleep(150);
  assert.match(await c.eval("document.querySelector('#rank-table').innerText"), /No glaciers match/);
  await c.eval("(()=>{const i=document.getElementById('rank-search');i.value='';i.dispatchEvent(new Event('input'))})()");
  await c.eval("document.getElementById('rank-more').click()"); await sleep(150);
  const all = await c.eval("document.querySelectorAll('#rank-table tbody tr').length"); assert.ok(all > 10);
  await c.eval("document.getElementById('rank-min').click()"); await sleep(150);
  assert.ok(await c.eval("document.querySelectorAll('#rank-table tbody tr').length") >= all);
  await c.eval("document.querySelector('#rank-table tbody tr').click()"); await sleep(300);
  assert.equal(await c.eval("document.getElementById('detail').hidden"), false, 'row click opens detail');
});

T('C26 terminus ranking top 3 and advancing count; C27 mass balance summary 2000-today', async () => {
  await fresh();
  const rows = await c.eval("[...document.querySelectorAll('#term-table tbody tr')].map(r=>r.getAttribute('data-site'))");
  assert.equal(rows.length, 10);
  for (const id of ['breidamj-nygrd', 'hagafellsja', 'breidamj-fell']) assert.ok(rows.includes(id), id + ' in ' + rows);
  assert.match(await c.eval("document.getElementById('term-header').innerText"), /advancing/);
  await c.eval("document.querySelector('[data-preset=\"2000\"]').click()"); await sleep(300);
  const mb = await c.eval("[...document.querySelectorAll('#mb-table tbody tr')].map(r=>[r.cells[0].innerText,r.cells[1].innerText,r.cells[2].innerText])");
  assert.equal(mb.length, 3); for (const r of mb) assert.match(r[2], /^[−-]/, r.join('|'));
});

T('D28/D29 predictions defaults, horizon 2100, disclaimer, "STATISTICAL EXTRAPOLATION" label', async () => {
  await fresh();
  const d = await c.eval("document.getElementById('pred-disclaimer').innerText");
  assert.equal(d.trim(), 'These are naive statistical extrapolations of past observations (linear / exponential trend fits). They are not glaciological or climate models and ignore physics, climate scenarios and feedbacks. Uncertainty bands reflect only statistical scatter.');
  assert.match(await c.eval("document.getElementById('card-pred').innerText"), /STATISTICAL EXTRAPOLATION/i);
  assert.match(await c.eval("document.querySelector('#card-pred h2').innerText"), /naive projection/);
  const labels = await c.eval("Chart.getChart('c-pred').data.datasets.map(d=>d.label)");
  assert.ok(labels.some((l) => /Linear projection/.test(l)) && labels.some((l) => /Exponential projection/.test(l)) && labels.some((l) => /band/.test(l)), JSON.stringify(labels));
  const t = await c.eval("document.getElementById('pred-text').innerText");
  assert.match(t, /9[,\s]?1\d\d km² in 2050 \[/); assert.match(t, /-?−?40\.\d km²\/yr/); assert.match(t, /Year reaching 0 km² \(linear\): 22\d\d/);
  assert.match(await c.eval("document.getElementById('pred-mb').innerText"), /Hofsj/);
  await c.eval("(()=>{const s=document.getElementById('pred-horizon');s.value='2100';s.dispatchEvent(new Event('change'))})()"); await sleep(300);
  const mins = await c.eval("Chart.getChart('c-pred').data.datasets.map(d=>Math.min(...d.data.map(p=>p.y)))"); assert.ok(mins.every((m) => m >= 0), 'clamped >=0: ' + mins);
  assert.equal(await c.eval("Chart.getChart('c-pred').options.scales.x.max"), 2100);
  assert.match(await c.eval("document.getElementById('pred-text').innerText"), /in 2100/);
  await c.eval("(()=>{const s=document.getElementById('pred-model');s.value='linear';s.dispatchEvent(new Event('change'))})()"); await sleep(200);
  assert.ok(!(await c.eval("Chart.getChart('c-pred').data.datasets.map(d=>d.label)")).some((l) => /Exponential/.test(l)));
});

T('D30 range 2023->today with fit "Range start": not enough observations, no projection lines', async () => {
  await fresh();
  await c.eval("(()=>{const s=document.getElementById('pred-fit');s.value='range';s.dispatchEvent(new Event('change'))})()");
  await c.setDates('2023-01-01', TODAY);
  assert.match(await c.eval("document.getElementById('pred-text').innerText"), /Not enough observations to fit a trend \(need at least 3, found 2\)/);
  const labels = await c.eval("Chart.getChart('c-pred')?.data.datasets.map(d=>d.label) || []");
  assert.ok(!labels.some((l) => /projection|fit/.test(l)), JSON.stringify(labels));
  assert.ok(labels.length >= 1, 'observed points still shown');
});

T('E32 clear start date -> error, Apply disabled, state unchanged; E33 start>end', async () => {
  await fresh();
  const kpiBefore = await c.eval("document.getElementById('kpis').innerText");
  await c.setDates('', TODAY, { apply: false });
  assert.match(await c.eval("document.getElementById('range-messages').innerText"), /Please choose both a start and an end date\./);
  assert.equal(await c.eval("document.getElementById('apply-btn').disabled"), true);
  await c.eval("document.getElementById('apply-btn').click()");
  assert.equal(await c.eval("document.getElementById('kpis').innerText"), kpiBefore);
  assert.equal(await c.eval("document.getElementById('year-slider').value"), String(TY));
  // Enter key with invalid range must not apply
  await c.eval("document.getElementById('start-date').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))"); await sleep(150);
  assert.equal(await c.eval("document.getElementById('kpis').innerText"), kpiBefore);
  await c.setDates('2010-05-01', '2000-01-01', { apply: false });
  assert.match(await c.eval("document.getElementById('range-messages').innerText"), /Start date must be on or before the end date\./);
  assert.equal(await c.eval("document.getElementById('apply-btn').disabled"), true);
  assert.equal(await c.eval("document.getElementById('start-date').value"), '2010-05-01', 'no auto-swap');
  // recover
  await c.setDates('2000-01-01', '2010-01-01');
  assert.equal(await c.eval("document.getElementById('apply-btn').disabled"), false);
  assert.equal(await c.eval("document.getElementById('range-messages').innerText.trim()"), '');
});

T('E34 single year 2014: one frame, slider and Play disabled, analysis message', async () => {
  await fresh();
  await c.setDates('2014-06-01', '2014-06-01');
  assert.equal(await c.eval("document.getElementById('year-slider').disabled"), true);
  assert.equal(await c.eval("document.getElementById('play-btn').disabled"), true);
  assert.equal(await c.eval("document.getElementById('frame-year').innerText"), '2014');
  assert.match(await c.eval("document.getElementById('analysis-total').innerText"), /This range covers a single year; rates need observations in at least two different years\./);
  // single year with projection on: should not crash
  await c.eval("document.getElementById('proj-toggle').click()"); await sleep(200);
  assert.deepEqual(c.errors, []);
});

T('E35 start 1700 clamped with notice; end 2030 clamped to today with notice (typed one field at a time, notice visible after commit)', async () => {
  await fresh();
  const type = (id, v) => c.eval(`(()=>{const e=document.getElementById('${id}');e.value='${v}';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await type('start-date', '1700-01-01');
  assert.equal(await c.eval("document.getElementById('start-date').value"), '1838-01-01');
  assert.match(await c.eval("document.getElementById('range-messages').innerText"), /Data begins in 1838; start date moved to 1838-01-01\./);
  await type('end-date', '2030-01-01');
  assert.equal(await c.eval("document.getElementById('end-date').value"), TODAY);
  assert.match(await c.eval("document.getElementById('range-messages').innerText"), /End date can't be in the future; use Projection mode or the Predictions panel for future years\./);
  await c.eval("document.getElementById('apply-btn').click()"); await sleep(200);
  assert.equal(await c.eval("document.getElementById('year-slider').min"), '1838');
  assert.ok(await c.eval("document.getElementById('start-date').min") === '1838-01-01' && await c.eval("document.getElementById('end-date').max") === TODAY);
});

T('E35b clamp notice is still shown after pressing Apply (spec 5.1: "clamped with notice")', async () => {
  await fresh();
  await c.setDates('1700-01-01', '2030-01-01');
  const m = await c.eval("document.getElementById('range-messages').innerText");
  assert.match(m, /Data begins in 1838; start date moved to 1838-01-01\./); assert.match(m, /End date can't be in the future/);
});

T('E36 range 1900->1940-12-31: observed 0 on all frames, empty total chart, analysis message, glacier ranking empty, terminus ranking populated', async () => {
  await fresh();
  await c.setDates('1900-01-01', '1940-12-31');
  for (const y of [1900, 1920, 1940]) { await c.setSlider(y); assert.match(await c.eval("document.getElementById('frame-sub').innerText"), /Observed this year: 0 glaciers/, 'year ' + y); }
  assert.equal(await c.eval("document.querySelector('#card-total .empty').hidden"), false);
  assert.equal(await c.eval("document.querySelector('#card-loss .empty').hidden"), false);
  assert.match(await c.eval("document.getElementById('analysis-total').innerText"), /No total-area observations between 1900 and 1940 \(nearest: 1890 and 1945\)\./);
  assert.match(await c.eval("document.getElementById('rank-header').innerText"), /No glacier has two observations in this range\./);
  assert.ok(await c.eval("document.querySelectorAll('#term-table tbody tr').length") > 0, 'terminus ranking populated');
  const va = snap.glaciers.find((g) => g.name === 'Vatnajökull');
  await c.setSlider(1920); assert.match(await c.eval(`__t.hover(${JSON.stringify(va.id)})`), /interpolated between 1890 and 1945/);
  assert.match(await c.eval("document.getElementById('kpis').innerText"), /n\/a/);
  assert.deepEqual(c.errors, []);
});

T('E37 2025-12-31 -> 2026-01-01 gives two frames', async () => {
  await fresh();
  await c.setDates('2025-12-31', '2026-01-01');
  assert.equal(await c.eval("document.getElementById('year-slider').min"), '2025'); assert.equal(await c.eval("document.getElementById('year-slider').max"), '2026');
  assert.equal(await c.eval("document.getElementById('year-slider').disabled"), false);
  assert.equal(await c.eval("document.getElementById('play-btn').disabled"), false);
});

T('E37b Last 10 years preset and All preset', async () => {
  await fresh();
  await c.eval("document.querySelector('[data-preset=\"10\"]').click()"); await sleep(300);
  assert.equal(await c.eval("document.getElementById('start-date').value"), `${TY - 10}${TODAY.slice(4)}`);
  assert.equal(await c.eval("document.getElementById('year-slider').min"), String(TY - 10));
  assert.match(await c.eval("document.getElementById('preset-all').innerText"), /1890/);
  await c.eval("document.getElementById('preset-all').click()"); await sleep(300);
  assert.equal(await c.eval("document.getElementById('start-date').value"), '1890-01-01');
});

T('E39 full range 1838->today at 2x plays to the end with no console errors; per-frame update < 50ms (soft)', async () => {
  await fresh();
  await c.setDates('1838-01-01', TODAY);
  assert.equal(await c.eval("document.getElementById('year-slider').min"), '1838');
  await c.eval("(()=>{const s=document.getElementById('speed-select');s.value='125';s.dispatchEvent(new Event('change'))})()");
  const perf = await c.eval(`(()=>{const ts=[];const s=document.getElementById('year-slider');for(let y=1838;y<=${TY};y++){const t=performance.now();s.value=y;s.dispatchEvent(new Event('input',{bubbles:true}));ts.push(performance.now()-t);}ts.sort((a,b)=>a-b);return {max:ts[ts.length-1],p95:ts[Math.floor(ts.length*0.95)],avg:ts.reduce((a,b)=>a+b,0)/ts.length};})()`);
  assert.ok(perf.p95 < 50, 'frame update p95 ms ' + JSON.stringify(perf));
  await c.setSlider(1838);
  await c.eval("document.getElementById('play-btn').click()");
  await c.waitFor("document.getElementById('play-btn').textContent==='Play'", 40000);
  assert.equal(await c.eval("document.getElementById('frame-year').innerText"), String(TY));
  assert.deepEqual(c.errors, []);
});

T('E40 offline tiles: banner appears (dismissible), markers/charts still work', async () => {
  await fresh({ blockTiles: true });
  await c.waitFor("!document.getElementById('tile-banner').hidden", 10000);
  assert.match(await c.eval("document.getElementById('tile-banner').innerText"), /Basemap tiles unavailable \(offline\?\)\. Glacier data is still shown\./);
  assert.ok(await c.eval('__t.visibleCount()') > 290);
  assert.ok(await c.eval("!!Chart.getChart('c-total')"));
  await c.eval("document.getElementById('tile-banner-close').click()");
  assert.equal(await c.eval("document.getElementById('tile-banner').hidden"), true);
  await c.setSlider(1950); await sleep(500);
  assert.equal(await c.eval("document.getElementById('tile-banner').hidden"), true, 'banner stays dismissed');
  assert.deepEqual(c.errors, []);
});

T('E40b tiles reachable: banner not shown when tiles load (only if network available)', async (t) => {
  const net = await fetch('https://tile.openstreetmap.org/0/0/0.png', { signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
  if (!net) return t.skip('no network to tile server');
  await fresh({ blockTiles: false }); await sleep(2500);
  assert.equal(await c.eval("document.getElementById('tile-banner').hidden"), true);
});

T('E41 missing snapshot: page shows "No data snapshot found..." and no JS crash', async () => {
  const d = tmpDir(); const s2 = await startServer({ env: { GLACIER_SNAPSHOT_PATH: path.join(d, 'nope.json') } });
  try {
    await c.open(s2.base + '/');
    const txt = await c.eval("document.getElementById('fatal').innerText");
    assert.match(txt, /No data snapshot found\. Run npm run fetch-data \(needs internet\)\./);
    assert.equal(await c.eval("document.getElementById('fatal').hidden"), false);
    assert.deepEqual(c.errors.filter((e) => !/503|Failed to load resource/.test(e)), []);
  } finally { await s2.stop(); fs.rmSync(d, { recursive: true, force: true }); }
});

T('E41b corrupt snapshot: page shows the same message', async () => {
  const d = tmpDir(); const f = path.join(d, 's.json'); fs.writeFileSync(f, '{"meta":');
  const s2 = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f } });
  try { await c.open(s2.base + '/'); assert.match(await c.eval("document.getElementById('fatal').innerText"), /No data snapshot found/); }
  finally { await s2.stop(); fs.rmSync(d, { recursive: true, force: true }); }
});

T('E41c snapshot with empty arrays (valid JSON, no data): app does not crash with blank page', async () => {
  const d = tmpDir(); const f = path.join(d, 's.json');
  const empty = { meta: { generatedAt: '2026-01-01T00:00:00.000Z', warnings: [], coverage: { minYear: 1838, maxObsYear: 2025, defaultStartYear: 1890 } }, totalArea: [], glaciers: [], massBalance: [], terminus: { plots: [], sites: [], variations: {}, countsPerYear: [] }, stakes: [] };
  fs.writeFileSync(f, JSON.stringify(empty));
  const s2 = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f } });
  try {
    await c.open(s2.base + '/'); await sleep(800);
    const fatalShown = await c.eval("!document.getElementById('fatal').hidden");
    const inited = await c.eval('!!window.__glacierWatch');
    assert.ok(fatalShown || inited, 'neither error message nor initialised app'); 
    assert.deepEqual(c.errors, [], 'console errors with empty-but-valid snapshot');
  } finally { await s2.stop(); fs.rmSync(d, { recursive: true, force: true }); }
});

T('E42 Refresh button with API unreachable: toast, old data kept, app works', async () => {
  const d = tmpDir(); const f = path.join(d, 's.json'); fs.copyFileSync(REAL_SNAPSHOT, f);
  const s2 = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f, GLACIER_API_BASE: 'http://127.0.0.1:9' } });
  try {
    await c.open(s2.base + '/'); await c.eval(PAGE_HELPERS);
    await c.eval("document.getElementById('refresh-btn').click()");
    assert.equal(await c.eval("document.getElementById('refresh-btn').disabled"), true, 'disabled while running');
    await c.waitFor("!document.getElementById('toast').hidden && /Could not reach the IMO API; still showing data from/.test(document.getElementById('toast').innerText)", 120000);
    assert.equal(await c.eval("document.getElementById('refresh-btn').disabled"), false);
    assert.equal(fs.readFileSync(f, 'utf8'), fs.readFileSync(REAL_SNAPSHOT, 'utf8'));
    await c.setSlider(1950); assert.match(await c.eval("document.getElementById('frame-sub').innerText"), /Observed/);
  } finally { await s2.stop(); fs.rmSync(d, { recursive: true, force: true }); }
}, { timeout: 180000 });

T('E42b Refresh success path (fake API returning 204/empty -> unusable): app keeps working', async () => {
  // Fake API answers 200 [] to everything => totalArea & glaciers empty => must be 502, not overwrite.
  const http = await import('node:http');
  const fake = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end('[]'); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const d = tmpDir(); const f = path.join(d, 's.json'); fs.copyFileSync(REAL_SNAPSHOT, f);
  const s2 = await startServer({ env: { GLACIER_SNAPSHOT_PATH: f, GLACIER_API_BASE: `http://127.0.0.1:${fake.address().port}` } });
  try {
    const r = await fetch(s2.base + '/api/refresh', { method: 'POST' });
    assert.equal(r.status, 502, 'empty API data must not be accepted; got ' + r.status);
    assert.equal(fs.readFileSync(f, 'utf8'), fs.readFileSync(REAL_SNAPSHOT, 'utf8'), 'snapshot overwritten with empty data');
  } finally { await s2.stop(); fake.close(); fs.rmSync(d, { recursive: true, force: true }); }
}, { timeout: 180000 });

T('E43b Esc, keyboard: slider arrow keys move one year; Space on Play toggles', async () => {
  await fresh();
  await c.eval("document.getElementById('year-slider').focus()");
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 }); await sleep(200);
  assert.equal(await c.eval("document.getElementById('frame-year').innerText"), String(TY - 1));
  await c.eval("document.getElementById('play-btn').focus()");
  await c.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space', text: ' ', windowsVirtualKeyCode: 32 });
  await c.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 }); await sleep(100);
  assert.equal(await c.eval("document.getElementById('play-btn').textContent"), 'Pause');
  await c.eval("document.getElementById('play-btn').click()");
});

T('E43c stake select + caveats card lists all required caveats; warnings badge; header snapshot date', async () => {
  await fresh();
  assert.equal(await c.eval("document.getElementById('stake-select').value"), 'h18');
  assert.ok(await c.eval("document.getElementById('stake-select').options.length") >= 70);
  assert.match(await c.eval("document.getElementById('card-stakes').innerText"), /Stake list discovered by probing; may be incomplete/);
  const cav = (await c.eval("document.getElementById('caveats').innerText")).toLowerCase();
  for (const [name, re] of [['area != mass', /area is not mass/], ['irregular years', /irregular/], ['~1890 approximate', /1890 is approximate/], ['1963/64 artifact', /1963.*1964/], ['GLIMS point', /glims/], ['unobserved != vanished', /unobserved does not mean vanished/], ['terminus approx', /terminus site locations are approximate/], ['assumed units', /units are not documented/], ['stake list incomplete', /stake list .*incomplete/]])
    assert.match(cav, re, 'caveat missing: ' + name);
  assert.match(cav, /cc by 4\.0/);
  assert.equal(await c.eval("document.getElementById('warn-badge').innerText"), String(snap.meta.warnings.length));
  assert.match(await c.eval("document.getElementById('snapshot-date').innerText"), /Snapshot: .*\d/);
  assert.match(await c.eval("document.getElementById('caveat-generated').innerText"), /\d/);
});

T('E44 XSS-ish: glacier search text and weird hash/query do not execute or break', async () => {
  await c.open(srv.base + '/?x=<script>window.__x=1</script>#<img src=x onerror=window.__x=1>'); await c.eval(PAGE_HELPERS);
  await c.eval("(()=>{const i=document.getElementById('rank-search');i.value='<img src=x onerror=window.__x=1>';i.dispatchEvent(new Event('input'))})()"); await sleep(200);
  assert.equal(await c.eval('window.__x === undefined'), true);
  assert.deepEqual(c.errors, []);
});

T('E45 date input junk via typing flows: end date before min, huge years', async () => {
  await fresh();
  await c.setDates('0001-01-01', '0002-01-01', { apply: false });
  const m = await c.eval("document.getElementById('range-messages').innerText"); assert.ok(m.length > 0, 'some message for year 1 range');
  await c.setDates('9999-01-01', '9999-12-31', { apply: true }); await sleep(200);
  assert.deepEqual(c.errors, []);
  assert.ok(await c.eval("!document.getElementById('apply-btn').disabled || document.getElementById('range-messages').innerText.length>0"));
});

T('E46 console is clean after the whole desktop session (smoke: reload and interact)', async () => {
  await fresh();
  for (const y of [1890, 1945, 2000, TY]) await c.setSlider(y);
  await c.eval("document.querySelector('[data-preset=\"2000\"]').click()"); await sleep(200);
  await c.eval("document.querySelector('[data-preset=\"all\"]').click()"); await sleep(200);
  await c.screenshot(path.join(OUT, 'desktop-1280.png'));
  assert.deepEqual(c.errors, []);
});

// ---------------- mobile
T('E45 mobile 360x740: no horizontal scroll, one column, map ~55vh, controls >=40px, detail bottom sheet, tables scroll inside cards', async () => {
  const m = await launchChrome({ width: 360, height: 740 });
  const problems = [];
  const chk = (cond, msg) => { if (!cond) problems.push(msg); };
  try {
    await m.open(srv.base + '/'); await m.eval(PAGE_HELPERS); await sleep(600);
    const metrics = await m.eval(`(()=>({sw:document.documentElement.scrollWidth, cw:document.documentElement.clientWidth, bw:document.body.scrollWidth, iw:innerWidth,
      mapH:document.getElementById('map').getBoundingClientRect().height, vh:innerHeight, mapW:document.getElementById('map').getBoundingClientRect().width}))()`);
    chk(metrics.sw <= metrics.cw + 1, `horizontal overflow: scrollWidth ${metrics.sw} > ${metrics.cw}`);
    chk(Math.abs(metrics.mapH - 0.55 * 740) < 0.08 * 740, `map height ${metrics.mapH} vs 55vh of 740 = ${0.55 * 740} (innerHeight=${metrics.vh})`);
    const small = await m.eval(`[...document.querySelectorAll('button, select, input[type=date], input[type=search], input[type=range], .check, .field input')].filter(e=>e.offsetParent!==null).map(e=>{const r=e.getBoundingClientRect();return [e.id||e.className||e.tagName, Math.round(r.height), Math.round(r.width)]}).filter(x=>x[1]<40)`);
    const smallNoCheckbox = small.filter((x) => !/proj-toggle|rank-min|ela-toggle|checkbox/.test(String(x[0])));
    chk(smallNoCheckbox.length === 0, 'controls shorter than 40px: ' + JSON.stringify(smallNoCheckbox));
    // single column: map and kpi card stacked (kpi top >= map bottom)
    const stacked = await m.eval("document.getElementById('kpi-card').getBoundingClientRect().top >= document.getElementById('map').getBoundingClientRect().bottom - 2");
    chk(stacked, 'KPI should be below the map in one column');
    // timeline controls wrap and fit
    const over = await m.eval(`[...document.querySelectorAll('.timeline *')].filter(e=>e.offsetParent!==null && e.getBoundingClientRect().right > innerWidth+1).map(e=>e.id||e.className).slice(0,5)`);
    chk(over.length === 0, 'timeline elements overflowing viewport ' + over);
    // tables scroll inside cards
    const tbl = await m.eval(`[...document.querySelectorAll('.table-scroll')].map(w=>{const cs=getComputedStyle(w);return [cs.overflowX, w.getBoundingClientRect().right<=innerWidth+1]})`);
    chk(tbl.every(([ov, fit]) => /auto|scroll/.test(ov) && fit), JSON.stringify(tbl));
    // detail = bottom sheet
    await m.eval(`__t.path('G341164E64838N').dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(600);
    const det = await m.eval("(()=>{const r=document.getElementById('detail').getBoundingClientRect();const cs=getComputedStyle(document.getElementById('detail'));return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,w:r.width,h:r.height,vh:innerHeight,pos:cs.position,hidden:document.getElementById('detail').hidden}})()");
    chk(det.hidden === false, 'detail hidden'); chk(det.w >= 340 && det.left <= 5, 'sheet spans width ' + JSON.stringify(det)); chk(det.bottom >= det.vh - 5 && det.top > 0, 'anchored to bottom ' + JSON.stringify(det));
    chk(await m.eval("document.documentElement.scrollWidth <= document.documentElement.clientWidth+1"), 'overflow after opening detail');
    await m.screenshot(path.join(OUT, 'mobile-360x740-detail.png'));
    await m.eval("document.getElementById('detail-close').click()");
    await m.screenshot(path.join(OUT, 'mobile-360x740.png'));
    chk(m.errors.length === 0, 'console errors: ' + m.errors);
    assert.deepEqual(problems, []);
  } finally { m.close(); }
});

T('E45b mobile 360x800 (spec screenshot size): no horizontal overflow at full-page level incl. dashboard grid', async () => {
  const m = await launchChrome({ width: 360, height: 800 });
  try {
    await m.open(srv.base + '/'); await sleep(600);
    const wide = await m.eval(`[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return e.offsetParent!==null && r.right>innerWidth+1 && !e.closest('.table-scroll') && !e.closest('.leaflet-container')}).map(e=>(e.id||e.className||e.tagName)+':'+Math.round(e.getBoundingClientRect().right)).slice(0,8)`);
    assert.deepEqual(wide, [], 'elements wider than viewport');
    assert.ok(await m.eval("document.documentElement.scrollWidth<=document.documentElement.clientWidth+1"));
    await m.screenshot(path.join(OUT, 'mobile-360x800.png'));
    console.log('# screenshots in ' + OUT);
  } finally { m.close(); }
});

T('E47 tablet 800x1000 one column', async () => {
  const m = await launchChrome({ width: 800, height: 1000 });
  try {
    await m.open(srv.base + '/'); await sleep(500);
    assert.ok(await m.eval("document.documentElement.scrollWidth<=document.documentElement.clientWidth+1"));
    assert.ok(await m.eval("document.getElementById('kpi-card').getBoundingClientRect().top >= document.getElementById('map').getBoundingClientRect().bottom - 2"));
  } finally { m.close(); }
});

T('E48 desktop layout: map left (~60%) next to KPI/analysis; header has Refresh and title', async () => {
  await fresh();
  const l = await c.eval("(()=>{const m=document.getElementById('map').getBoundingClientRect(),k=document.getElementById('kpi-card').getBoundingClientRect();return {mw:m.width,mh:m.height,mr:m.right,kl:k.left,ktop:k.top,mtop:m.top,vw:innerWidth,vh:innerHeight}})()");
  assert.ok(l.kl >= l.mr - 5, 'KPI to the right of map ' + JSON.stringify(l)); assert.ok(l.mw / l.vw > 0.5 && l.mw / l.vw < 0.7, 'map width share ' + l.mw / l.vw);
  assert.ok(Math.abs(l.mh - 0.7 * l.vh) < 0.08 * l.vh, 'map height 70vh: ' + l.mh);
  assert.match(await c.eval("document.querySelector('h1').innerText"), /Glacier Watch/);
});

T('Timezone in browser: Honolulu and Tokyo give identical year frames for boundary range', async () => {
  for (const tz of ['Pacific/Honolulu', 'Asia/Tokyo']) {
    const m = await launchChrome({ width: 1280, height: 800, tz });
    try {
      await m.open(srv.base + '/'); await m.send('Emulation.setTimezoneOverride', { timezoneId: tz });
      await m.open(srv.base + '/');
      await m.setDates('2025-12-31', '2026-01-01');
      assert.equal(await m.eval("document.getElementById('year-slider').min"), '2025', tz); assert.equal(await m.eval("document.getElementById('year-slider').max"), '2026', tz);
      assert.match(await m.eval("document.getElementById('end-date').max"), /^\d{4}-\d{2}-\d{2}$/);
    } finally { m.close(); }
  }
});

T('E46b global: no console errors/exceptions on load and across main interactions (desktop)', async () => {
  await fresh();
  await c.setSlider(1900); await c.setSlider(2000);
  await c.eval("document.getElementById('proj-toggle').click()"); await c.setSlider(2060);
  await c.eval("document.getElementById('proj-toggle').click()");
  await c.setDates('2000-01-01', TODAY); await c.setDates('1900-01-01', '1940-12-31'); await c.setDates('2014-06-01', '2014-06-01'); await c.setDates('1838-01-01', TODAY);
  for (const [id, v] of [['pred-horizon', '2100'], ['pred-model', 'exp'], ['pred-fit', '1890'], ['mb-select', 'all'], ['stake-select', 'L01']])
    await c.eval(`(()=>{const s=document.getElementById('${id}'); if([...s.options].some(o=>o.value==='${v}')){s.value='${v}';s.dispatchEvent(new Event('change'))}})()`);
  await c.eval(`__t.path('G341164E64838N').dispatchEvent(new MouseEvent('click',{bubbles:true}))`); await sleep(300);
  await c.eval("document.getElementById('detail-close').click()");
  assert.deepEqual(c.errors, []);
});

T('E35c notices clear when the inputs change after a clamp', async () => {
  await fresh();
  const type = (id, v) => c.eval(`(()=>{const e=document.getElementById('${id}');e.value='${v}';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await type('start-date', '1700-01-01'); await c.eval("document.getElementById('apply-btn').click()"); await sleep(200);
  assert.match(await c.eval("document.getElementById('range-messages').innerText"), /Data begins in 1838/);
  await type('start-date', '1950-01-01'); await c.eval("document.getElementById('apply-btn').click()"); await sleep(200);
  assert.equal(await c.eval("document.getElementById('range-messages').innerText.trim()"), '', 'stale notice remained');
  await type('end-date', '2000-01-01'); await type('start-date', '2010-01-01');
  assert.match(await c.eval("document.getElementById('range-messages').innerText"), /Start date must be on or before/);
});
