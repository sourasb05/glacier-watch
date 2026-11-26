// Builds data/snapshot.json from the IMO glaciers API. Uses only built-ins.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_SNAPSHOT_PATH = path.join(__dirname, '..', 'data', 'snapshot.json');
// GLACIER_SNAPSHOT_PATH overrides the location (used by tests).
export function snapshotPath() { return process.env.GLACIER_SNAPSHOT_PATH || DEFAULT_SNAPSHOT_PATH; }

const ALIASES = {
  'breidamj-brmfj': 'breidamerkurj', 'breidamj-fell': 'breidamerkurj', 'breidamj-nygrd': 'breidamerkurj',
  'breidamj-skali': 'breidamerkurj', 'breidamj-stemma': 'breidamerkurj',
  'hagafellsja': 'hagafellsj-e', 'hagafellsjv-2': 'hagafellsj-v',
  'leirufjj': 'leirufjardarj', 'reykjarfjj': 'reykjarfjardarj', 'rjupnabrj': 'rjupnabrekkuj',
  'fallj': 'fallj-virkisj', 'virkisj': 'fallj-virkisj',
};

const STAKE_IDS = (() => {
  const ids = ['h18'];
  for (let i = 9; i <= 17; i++) ids.push('hn' + i);
  for (const i of [9, 10, 11, 13, 15, 16, 17]) ids.push('hsa' + i);
  for (const i of [9, 11, 13, 15, 17]) ids.push('hsv' + i);
  const pad = (n) => String(n).padStart(2, '0');
  for (let i = 1; i <= 22; i++) ids.push('L' + pad(i));
  ids.push('L25');
  for (let i = 1; i <= 19; i++) ids.push('B' + pad(i));
  for (let i = 1; i <= 8; i++) ids.push('T' + pad(i));
  ids.push('T14');
  for (let i = 1; i <= 7; i++) ids.push('K' + pad(i));
  return ids;
})();

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function apiBase() {
  return (process.env.GLACIER_API_BASE || 'https://api.vedur.is/glaciers').replace(/\/+$/, '');
}

async function getJson(pathAndQuery, { timeoutMs = 30000, retries = 2 } = {}) {
  const url = apiBase() + pathAndQuery;
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(1000);
    try {
      const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 204) return { status: 204, data: [], url };
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      const text = await res.text();
      return { status: res.status, data: text ? JSON.parse(text) : [], url };
    } catch (e) {
      lastErr = e;
    }
  }
  throw new Error(`${url}: ${lastErr && lastErr.message ? lastErr.message : lastErr}`);
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function parseGlimsId(id) {
  const m = /^G(\d{6})E(\d{5})N$/.exec(id || '');
  if (!m) return { lat: null, lon: null };
  const lonE = Number(m[1]) / 1000;
  return { lat: Number(m[2]) / 1000, lon: Math.round((lonE > 180 ? lonE - 360 : lonE) * 1000) / 1000 };
}

const round = (v, d = 6) => (v == null ? v : Math.round(v * 10 ** d) / 10 ** d);

export function cleanTerminus(rows, currentYear, warnings) {
  const out = {};
  const seen = new Set();
  for (const r of rows) {
    const loc = r.terminusobsloc;
    const bad =
      r.variation == null || !Number.isFinite(r.variation) ||
      !Number.isInteger(r.yr1) || !Number.isInteger(r.yr2) ||
      r.yr1 < 1700 || r.yr2 > currentYear || r.yr1 >= r.yr2;
    if (bad) {
      warnings.push(`terminus: dropped invalid row ${loc} yr1=${r.yr1} yr2=${r.yr2} variation=${r.variation}`);
      continue;
    }
    const key = `${loc}|${r.yr1}|${r.yr2}|${r.variation}`;
    if (seen.has(key)) {
      warnings.push(`terminus: dropped duplicate row ${loc} yr1=${r.yr1} yr2=${r.yr2} variation=${r.variation}`);
      continue;
    }
    seen.add(key);
    (out[loc] ||= []).push({ yr1: r.yr1, yr2: r.yr2, m: r.variation });
  }
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.yr2 - b.yr2 || a.yr1 - b.yr1);
  return out;
}

export function locateSites(sites, photos) {
  const byId = new Map(photos.map((p) => [p.glacierphotoloc, p]));
  const matched = sites.map((s) => {
    let photo = null, how = null;
    if (byId.has(s.id)) { photo = byId.get(s.id); how = 'exact'; }
    else if (ALIASES[s.id] && byId.has(ALIASES[s.id])) { photo = byId.get(ALIASES[s.id]); how = 'alias'; }
    else {
      const pre = s.id.split('-')[0];
      if (pre !== s.id && byId.has(pre)) { photo = byId.get(pre); how = 'prefix'; }
    }
    return { s, photo, how };
  });
  // group by shared point, spread deterministically
  const groups = new Map();
  for (const m of matched) {
    if (!m.photo || m.photo.lat == null || m.photo.lon == null) continue;
    const key = `${m.photo.lat}|${m.photo.lon}`;
    (groups.get(key) || groups.set(key, []).get(key)).push(m);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => (a.s.id < b.s.id ? -1 : a.s.id > b.s.id ? 1 : 0));
    const n = g.length;
    g.forEach((m, k) => {
      const off = k > 0 ? 0.006 : 0;
      const ang = (2 * Math.PI * k) / n;
      m.lat = m.photo.lat + off * Math.sin(ang);
      m.lon = m.photo.lon + off * Math.cos(ang);
    });
  }
  return matched.map((m) => ({
    ...m.s,
    lat: m.lat != null ? round(m.lat) : null,
    lon: m.lon != null ? round(m.lon) : null,
    locationMatch: m.lat != null ? m.how : null,
    parentGlacierId: m.photo && m.photo.glacier ? m.photo.glacier.glims_id : null,
  }));
}

export async function buildSnapshot({ previous = null } = {}) {
  const warnings = [];
  const endpoints = {};
  const currentYear = new Date().getFullYear();
  const prevAt = previous && previous.meta ? previous.meta.generatedAt : null;

  async function section(name, endpointKey, fn, prevValue, empty) {
    try {
      const r = await fn();
      return r;
    } catch (e) {
      endpoints[endpointKey] = { status: 'error', error: String(e.message || e).slice(0, 200), rows: 0 };
      if (prevValue !== undefined && prevValue !== null) {
        warnings.push(`${name}: live fetch failed, kept data from ${prevAt}`);
        return prevValue;
      }
      warnings.push(`${name}: live fetch failed (${String(e.message || e).slice(0, 120)}); section is empty`);
      return empty;
    }
  }
  const note = (key, r, rows) => { endpoints[key] = { url: r.url, status: r.status, rows }; };

  // 1 total area
  const totalArea = await section('totalArea', 'areaTotal', async () => {
    const r = await getJson('/glacier/area/total');
    note('areaTotal', r, r.data.length);
    return r.data.map((d) => ({ year: d.yr, label: d.timestmp ?? String(d.yr), areaKm2: d.area })).sort((a, b) => a.year - b.year);
  }, previous && previous.totalArea, []);

  // 2 glaciers
  const glaciers = await section('glaciers', 'areaDated', async () => {
    const r = await getJson('/glacier/area/dated?min_area=0&max_area=100000', { timeoutMs: 30000 });
    note('areaDated', r, r.data.length);
    const map = new Map();
    for (const d of r.data) {
      if (d.area == null || d.yr == null) continue;
      let g = map.get(d.glims_id);
      if (!g) {
        const { lat, lon } = parseGlimsId(d.glims_id);
        g = { id: d.glims_id, name: null, lat, lon, group: null, series: [] };
        map.set(d.glims_id, g);
      }
      if (!g.name && d.fullname) g.name = d.fullname;
      if (!g.series.some((s) => s.year === d.yr)) g.series.push({ year: d.yr, label: d.timestr ?? String(d.yr), areaKm2: d.area });
    }
    const list = [...map.values()];
    list.forEach((g) => g.series.sort((a, b) => a.year - b.year));
    list.sort((a, b) => (a.id < b.id ? -1 : 1));
    return list;
  }, previous && previous.glaciers, []);

  if (endpoints.areaTotal && endpoints.areaTotal.status === 'error' && endpoints.areaDated && endpoints.areaDated.status === 'error') {
    throw new Error('IMO API unreachable: ' + endpoints.areaTotal.error);
  }

  // 3 plots
  const plotsRaw = await section('terminus plots', 'terminusPlots', async () => {
    const r = await getJson('/terminus/plots');
    note('terminusPlots', r, r.data.length);
    return r.data;
  }, null, []);
  const plots = plotsRaw.map((p) => ({ id: p.multiterminusplot, heading: p.heading, explanation: p.explanation }));
  const siteBase = [];
  const seenSite = new Set();
  for (const p of plotsRaw) {
    for (const s of p.sequences || []) {
      if (seenSite.has(s.terminusobsloc)) continue;
      seenSite.add(s.terminusobsloc);
      siteBase.push({ id: s.terminusobsloc, name: s.fullname || s.terminusobsloc, plotId: p.multiterminusplot });
    }
  }

  // 4 photo locations and site locating
  const photos = await section('photo locations', 'photoLocations', async () => {
    const r = await getJson('/photo-locations');
    note('photoLocations', r, r.data.length);
    return r.data;
  }, null, []);

  // 5 terminus variation
  let variations = {};
  if (siteBase.length) {
    variations = await section('terminus variation', 'terminusVariation', async () => {
      const q = siteBase.map((s) => 'terminusobsloc=' + encodeURIComponent(s.id)).join('&');
      const r = await getJson('/terminus/variation?' + q, { timeoutMs: 30000 });
      note('terminusVariation', r, r.data.length);
      return cleanTerminus(r.data, currentYear, warnings);
    }, previous && previous.terminus && previous.terminus.variations, {});
  }

  let sites;
  if (siteBase.length) sites = locateSites(siteBase, photos);
  else if (previous && previous.terminus && previous.terminus.sites && previous.terminus.sites.length) {
    sites = previous.terminus.sites;
    warnings.push(`terminus plots: live fetch failed, kept data from ${prevAt}`);
  } else sites = [];
  if (!siteBase.length && previous && previous.terminus && previous.terminus.plots && previous.terminus.plots.length) {
    plots.push(...previous.terminus.plots);
  }
  if (!photos.length && siteBase.length && previous && previous.terminus && previous.terminus.sites) {
    // photo-locations failed: reuse located sites from previous
    const prevMap = new Map(previous.terminus.sites.map((s) => [s.id, s]));
    sites = sites.map((s) => (prevMap.has(s.id) ? { ...s, ...pick(prevMap.get(s.id), ['lat', 'lon', 'locationMatch', 'parentGlacierId']) } : s));
  }

  // 6 counts
  const countsPerYear = await section('terminus counts', 'terminusCount', async () => {
    const r = await getJson('/terminus/variation/count');
    note('terminusCount', r, r.data.length);
    return r.data.map((d) => ({ year: d.yr2, count: d.count })).sort((a, b) => a.year - b.year);
  }, previous && previous.terminus && previous.terminus.countsPerYear, []);

  // 7 mass balance
  const massBalance = await section('massBalance', 'massBalance', async () => {
    const ids = glaciers.map((g) => g.id);
    const rows = [];
    let status = 204;
    for (let i = 0; i < ids.length; i += 50) {
      const q = ids.slice(i, i + 50).map((id) => 'glims_id=' + encodeURIComponent(id)).join('&');
      const r = await getJson('/glacier/mass_balance?' + q);
      if (r.status === 200) status = 200;
      rows.push(...r.data);
    }
    endpoints.massBalance = { url: apiBase() + '/glacier/mass_balance', status, rows: rows.length };
    const nameOf = new Map(glaciers.map((g) => [g.id, g.name]));
    const by = new Map();
    for (const d of rows) {
      if (!by.has(d.glims_id)) by.set(d.glims_id, { id: d.glims_id, name: nameOf.get(d.glims_id) ?? null, series: [] });
      by.get(d.glims_id).series.push({ year: d.yr, ba: d.ba ?? null, bw: d.bw ?? null, bs: d.bs ?? null, ela: d.ela ?? null });
    }
    const list = [...by.values()];
    list.forEach((g) => g.series.sort((a, b) => a.year - b.year));
    return list;
  }, previous && previous.massBalance, []);

  // 8 stakes
  const stakes = await section('stakes', 'stakes', async () => {
    let rowCount = 0;
    const res = await mapLimit(STAKE_IDS, 6, async (id) => {
      const r = await getJson(`/stake/${encodeURIComponent(id)}/measurements`);
      return { id, rows: r.data };
    });
    const out = [];
    for (const { id, rows } of res) {
      if (!rows.length) continue;
      rowCount += rows.length;
      const sorted = rows.slice().sort((a, b) => a.yr - b.yr);
      const latest = sorted[sorted.length - 1];
      out.push({
        id, lat: latest.lat ?? null, lon: latest.lon ?? null, elevation: latest.elevation ?? null,
        series: sorted.map((d) => ({
          year: d.yr, ba: d.ba_stratigraphic ?? null, bw: d.bw_stratigraphic ?? null, bs: d.bs_stratigraphic ?? null,
          d1: d.d1 ?? null, d2: d.d2 ?? null, d3: d.d3 ?? null,
        })),
      });
    }
    endpoints.stakes = { url: apiBase() + '/stake/{stake}/measurements', status: 200, rows: rowCount, stakes: out.length };
    if (!out.length) throw new Error('no stake data returned');
    return out;
  }, previous && previous.stakes, []);

  // 9 groups (best effort)
  const prevGroup = new Map(((previous && previous.glaciers) || []).map((g) => [g.id, g.group]));
  let groupFail = 0;
  await mapLimit(glaciers, 4, async (g) => {
    try {
      const r = await getJson(`/glacier/group/${encodeURIComponent(g.id)}`, { retries: 1 });
      g.group = r.data[0] ? r.data[0].glgroup_fullname ?? null : null;
    } catch {
      groupFail++;
      g.group = prevGroup.get(g.id) ?? null;
    }
  });
  endpoints.group = { url: apiBase() + '/glacier/group/{id}', status: groupFail === glaciers.length && glaciers.length ? 'error' : 200, rows: glaciers.length - groupFail };
  if (groupFail) warnings.push(`group: ${groupFail} of ${glaciers.length} group lookups failed (region left empty)`);

  // coverage
  const years = [];
  totalArea.forEach((d) => years.push(d.year));
  glaciers.forEach((g) => g.series.forEach((s) => years.push(s.year)));
  massBalance.forEach((g) => g.series.forEach((s) => years.push(s.year)));
  stakes.forEach((g) => g.series.forEach((s) => years.push(s.year)));
  const minYears = years.slice();
  const maxYears = years.slice();
  for (const rows of Object.values(variations)) for (const r of rows) { minYears.push(r.yr1); maxYears.push(r.yr2); }
  const coverage = {
    minYear: minYears.length ? Math.min(...minYears) : null,
    maxObsYear: maxYears.length ? Math.max(...maxYears) : null,
    defaultStartYear: totalArea.length ? totalArea[0].year : (minYears.length ? Math.min(...minYears) : null),
  };

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      source: 'https://api.vedur.is/glaciers/',
      license: 'CC BY 4.0',
      attribution: 'Glacier data: Icelandic Met Office (Veðurstofa Íslands), CC BY 4.0',
      endpoints, coverage, warnings,
    },
    totalArea,
    glaciers,
    massBalance,
    terminus: { plots, sites, variations, countsPerYear },
    stakes,
  };
}

function pick(o, keys) { const r = {}; for (const k of keys) r[k] = o[k]; return r; }

export function readSnapshotFile() {
  try { return JSON.parse(fs.readFileSync(snapshotPath(), 'utf8')); } catch { return null; }
}

export function writeSnapshotAtomic(snap, file = snapshotPath()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(snap));
  fs.renameSync(tmp, file);
}

export function snapshotUsable(s) {
  return !!(s && s.totalArea && s.totalArea.length && s.glaciers && s.glaciers.length);
}

export function summarize(s) {
  return {
    totalArea: s.totalArea.length, glaciers: s.glaciers.length, massBalance: s.massBalance.length,
    terminusSites: s.terminus.sites.length, located: s.terminus.sites.filter((x) => x.lat != null).length,
    terminusRows: Object.values(s.terminus.variations).reduce((a, r) => a + r.length, 0), stakes: s.stakes.length,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  (async () => {
    const previous = readSnapshotFile();
    try {
      const snap = await buildSnapshot({ previous });
      if (!snapshotUsable(snap)) {
        console.error('Fetch failed: total area or glaciers are empty. Existing snapshot left untouched.');
        for (const w of snap.meta.warnings) console.error(' - ' + w);
        process.exit(1);
      }
      writeSnapshotAtomic(snap);
      const c = summarize(snap);
      console.log(`Snapshot written to ${snapshotPath()}`);
      console.log(`totalArea=${c.totalArea} glaciers=${c.glaciers} massBalance=${c.massBalance} terminusSites=${c.terminusSites} (located ${c.located}) terminusRows=${c.terminusRows} stakes=${c.stakes}`);
      console.log(`Warnings (${snap.meta.warnings.length}):`);
      for (const w of snap.meta.warnings) console.log(' - ' + w);
      process.exit(0);
    } catch (e) {
      console.error('Fetch failed:', e.message || e);
      process.exit(1);
    }
  })();
}
