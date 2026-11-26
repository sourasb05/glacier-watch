# Glacier Watch: Project Spec

Owner: Agent 1 (architect). Readers: Agent 2 (developer), Agent 3 (tester), Agent 4 (local deploy).
Spec date: 2026-11-26. Data probed live on 2026-11-26 against `https://api.vedur.is/glaciers/` (OpenAPI version `2026-02-27`).

Everything below is based on real responses saved in `glacier-watch/research/`. Where this spec says MUST, it is a requirement Agent 3 will test.

---

## 1. Goal

A local web app that shows how Iceland's glaciers have changed since the first inventory (~1890) through today:

- a **map** with a timeline (date range picker + slider + animated playback) where each glacier is drawn as a circle sized by its area and colored by its % change,
- a **dashboard** of the other measurements: national total area, mass balance, terminus (front) position changes, stake measurements,
- **analysis**: rates of change, % loss, fastest-shrinking glaciers and fastest-retreating fronts, trend fits,
- **predictions**: simple statistical extrapolations to 2050/2075/2100 with 95% bands, clearly labeled as naive projections, not physical models.

It runs offline from a cached JSON snapshot. One command starts it.

### User stories

1. As a visitor, I open the app and immediately see Iceland's glaciers on a map at the latest year, with the timeline set from 1890 to today.
2. I press Play and watch circles shrink and turn red from 1890 to 2026.
3. I narrow the range (e.g. 2000-01-01 to today) and the map colors, KPIs, charts and rankings update to describe only that period.
4. I click a glacier to see its area history, % change, trend line and projection, plus mass balance and terminus sites if it has any.
5. I scroll the dashboard to see the national total-area curve, the three mass-balance series, and terminus records per site.
6. I read which glaciers lost the most (% and km²) and which fronts retreated fastest.
7. I look at the predictions panel to see where the total area is heading by 2100 under linear and exponential trends, with uncertainty bands and an explicit disclaimer.
8. I can use the app on my phone.
9. Without internet the app still works (basemap tiles may be missing, but data, markers and charts are all there).

---

## 2. Data inventory (from live probing)

Base URL: `https://api.vedur.is/glaciers`. All endpoints are GET and return JSON with `accept: application/json` (CSV with `accept: text/csv`). **An empty result returns HTTP 204 with an empty body, not `[]`.** Missing required query params return 422. Responses take 0.15 to 0.5 s; one bulk call took over 25 s, so use a 30 s timeout and 2 retries.

License: **CC BY 4.0, Veðurstofa Íslands (Icelandic Met Office, IMO)**. The UI MUST show attribution (see §4.6).

Units are not documented in the OpenAPI schemas. Area is km² (stated in endpoint description). For mass balance and stakes, use **m w.e.** (metres water equivalent, the IMO/WGMS convention). For terminus variation, use **m**. Label both "(assumed unit)" in a footnote.

### 2.1 `/glacier/area/total`: national total glacier area (used)

- Fields: `yr` (int), `timestmp` (string|null, e.g. `"~1890"`, `"1945/1946"`, `"2010-2012"`), `area` (km²).
- 13 rows: 1890, 1945, 1963, 1964, 1973, 2000, 2010, 2014, 2017, 2019, 2021, 2023, 2025. 1890: 12594 km², 2025: 10099 km² (−19.8%).
- Caveats: irregular spacing. 1890 is approximate (`~1890`). **1963 → 1964 shows +144 km²**, which is an inventory/method artifact and not real growth. Show this as a caveat note. Use this endpoint for national figures. **Do not sum per-glacier areas**: that sum gives 12332 km² for 1890 and 10087 km² for 2025, which does not match.
- Sample: `research/area_total.json`.

### 2.2 `/glacier/area/dated?min_area=0&max_area=100000`: per-glacier area series (used, map's main layer)

- Both query params are required (422 otherwise). They filter on the pre-1900 area. `0..100000` returns everything.
- Fields: `glims_id`, `fullname` (string|null), `area` (km²), `timestr` (string), `yr` (int).
- 1759 rows, **302 glaciers**. No null areas/years, no duplicate (id, yr). 48 glaciers have `fullname = null` for all rows.
- Years: 1850 (1 glacier: Drangajökull), 1890 (301), then mostly 2000 (203), 2014 (199), 2017 (204), 2019 (222), 2023 (221), 2025 (220), with scattered other years (1910, 1945/46, 1959–1999, 2002–2013, 2020, 2021).
- Points per glacier: 1 point: 38 glaciers (1890 only). 2 points: 30 glaciers (27 of them have only 1890 and 2000). 7 points: 146. Up to 15 (Snæfellsjökull).
- Last observation year: 2025 for 220 glaciers. 2000 for 27, 1890 for 38, others scattered.
- Only 2 glaciers grew (tiny ones, < 0.25 km²). Largest: Vatnajökull 8788 → 7569 km², Langjökull 1094 → 811, Hofsjökull 1038 → 788, Mýrdalsjökull 736 → 502.
- **No geometry and no lat/lon fields.** The GLIMS ID encodes a reference point, and this is our map location:
  `G341164E64838N` → lonE = 341.164 → lon = 341.164 − 360 = **−18.836**, lat = **64.838**.
  Regex `^G(\d{6})E(\d{5})N$`: lonE = g1/1000, lon = lonE > 180 ? lonE − 360 : lonE. lat = g2/1000. All 302 IDs match. Bounds: lat 63.62–66.40, lon −23.78 to −13.92.
- Caveats: the point is a GLIMS reference point, not a centroid or outline. **The API has no outlines per year**, so the map uses scaled circles. Glaciers whose last observation is 1890 or 2000 are *unobserved* after that. Never label them as "vanished".
- Sample: `research/area_dated_0_100000.json` (full dataset).

### 2.3 `/glacier/area/{glims_id}` and `/glacier/group/{glims_id}`

- `area/{id}`: same rows as `area/dated` filtered to one glacier. **Not needed** because `area/dated` has everything. Unknown ID → 204.
- `group/{id}` → `[{fullname, glgroup_fullname, glgroup_fulltnafn, glims_id}]`, e.g. Hofsjökull → `"C-Iceland"`. **Used optionally** to show region in the glacier detail panel. Fetch once per glacier (302 calls, concurrency 4). On failure set `group: null`.
- Samples: `research/area_G341164E64838N.json`, `research/group_G341164E64838N.json`.

### 2.4 `/glacier/mass_balance?glims_id=...` (used)

- `glims_id` is a repeatable query param: `?glims_id=A&glims_id=B...`. 204 if none match.
- Fields: `glims_id`, `yr`, `ba` (annual), `bw` (winter), `bs` (summer), `ela` (equilibrium-line altitude, m a.s.l.). All are nullable.
- **Only 3 glaciers have data** (all 302 IDs were queried in batches of 50):
  - Vatnajökull `G343222E64409N`: 1992–2024 (33 yrs). `ela` is always null.
  - Langjökull `G339764E64629N`: 1997–2024 (28 yrs). `ela` is always null.
  - Hofsjökull `G341164E64838N`: 1988–2025 (38 yrs). 1 null `bw`, 9 null `ela`. 1988 has only `ba`.
- No missing years inside each series. Most years are negative. Hofsjökull 2025 ba = −2.14.
- Samples: `research/mass_balance_all.json`, `research/mass_balance_G341164E64838N.json`.

### 2.5 `/terminus/plots` (used as the terminus-site catalogue)

- 10 plot groups (`multiterminusplot` id, `heading`, `explanation` long English text, `sequences[]`). Each sequence has `terminusobsloc`, `fullname`, `seqnumber`. **89 unique sites.** No coordinates.
- Sample: `research/terminus_plots.json`.

### 2.6 `/terminus/variation?terminusobsloc=a&terminusobsloc=b...` (used)

- Fields: `terminusobsloc`, `variation` (m, + = advance, − = retreat), `yr1`, `yr2` (the change happened between autumn yr1 and autumn yr2).
- All 89 sites in one call → 3523 rows, about 256 KB. Years 1838–2024. 46 sites have data through 2024. Others ended earlier, the oldest in 1936.
- 527 rows span more than one year (`yr2 − yr1 > 1`).
- **Data defects to clean (MUST):**
  - `{kirkjuj, yr1: 202, yr2: 2021, variation: -36}` is an invalid year. Drop rows where `yr1 < 1700`, `yr2 > currentYear`, `yr1 >= yr2`, or `variation` is null.
  - 6 exact duplicate rows (breidamj-fell 2015–16, leirufjj 2017–18 and 2018–19, oldufellsj 2013–19 and 2019–23, skeidararj-aIV 2019–20). Drop exact duplicates (same loc, yr1, yr2, variation).
  - After cleaning there are no overlapping intervals. Record each dropped row in `meta.warnings`.
- Biggest cumulative retreat: breidamj-nygrd −5055 m, hagafellsja −4833 m, breidamj-fell −4826 m. Eyjabakkajökull is net +2683 m because of surges. Surges cause large single-year advances (e.g. +2170 m).
- Sample: `research/terminus_variation_all.json` (full dataset), `research/terminus_variation_solheimaj-v.json`.

### 2.7 Terminus site locations (derived, approximate)

- `/photo-locations` returns 189 photo sites, each with `lat`, `lon`, `glacierphotoloc` and parent `glacier {glims_id, fullname, glgroup_fullname}`.
- Match each terminus site to a photo site in this order: (1) exact id, (2) alias table below, (3) prefix before the first `-` (e.g. `solheimaj-v` → `solheimaj`). Result: **77 of 89 located** (30 exact, 12 alias, 35 prefix). **12 unlocated:** eyvindstj, svinhorn-3, hoffellsdalsj, jokulhals, nordurkinnsnaef, jokulkrokur-1, jokulkrokur-2, nordurkinn-a, nordurkinn-m, nordurkinn-v, nordvesturj, lodmundarj. These still appear in the dashboard and rankings, marked "no map location".
- Alias table (MUST be used verbatim):
  ```
  breidamj-brmfj, breidamj-fell, breidamj-nygrd, breidamj-skali, breidamj-stemma -> breidamerkurj
  hagafellsja -> hagafellsj-e     hagafellsjv-2 -> hagafellsj-v
  leirufjj -> leirufjardarj       reykjarfjj -> reykjarfjardarj
  rjupnabrj -> rjupnabrekkuj      fallj, virkisj -> fallj-virkisj
  ```
- Several sites share a coordinate (12 shared points, up to 5 sites per point). Spread them deterministically: the k-th site (0-based, sorted by id) of n sharing a point is offset by 0.006° × (k > 0 ? 1 : 0) at angle 2πk/n.
- Coordinates are approximate (photo viewpoint, not the measured front). Tooltip MUST say "approx. location".
- Precomputed result: `research/terminus_locations.json`. The fetch script MUST recompute it from live photo-locations using the same rules.
- `/terminus/variation/count` (`[{count, yr2}]`, the number of sites measured per year) can be used for the "measurement effort" chart (optional). `/terminus/observers/{loc}` (observer names per period) is **not used** (sample kept).
- `/photo-locations/{id}/photos` is **not used** (out of scope).

### 2.8 `/stake/{stake}/measurements` (used, partial)

- **There is no endpoint listing stakes.** IDs were found by probing. Lowercase series are unpadded, uppercase series are zero-padded to 2 digits. Confirmed 200 responses:
  `h18; hn9..hn17; hsa9 hsa10 hsa11 hsa13 hsa15 hsa16 hsa17; hsv9 hsv11 hsv13 hsv15 hsv17; L01..L22, L25; B01..B19; T01..T08, T14; K01..K07`
  (Not tested: L23, L24, hsv10/12/14/16, hn18+ (hn18 = 204).) Unknown ID → 204.
- Fields per row: `stake`, `yr`, `lat`, `lon`, `elevation` (m), `fall_elevation`, `d1/d2/d3` (ISO dates: previous autumn, spring, autumn visits), `bw_/bs_/ba_stratigraphic`, `bw_/bs_/ba_floating_date` (m w.e.), plus mostly-null `ds, dw, rhos, rhow, swes, swew, nswe_fall, ice_melt_*, snow_melt_fall`.
- Coverage: 1 to 38 years per stake, 1986–2025. Some stakes have only 1 year (hn9 1990, B01 1993). Coordinates change slightly year to year (stakes are re-drilled). **Use the most recent row's lat/lon** for the map. Use the `*_stratigraphic` values. Nulls exist (1 to 2 per stake).
- Samples: `research/stake_h18.json`, `research/stakes_sample.json` (11 stakes).

### 2.9 Coverage summary vs "today" (2026-11-26)

| Dataset | First | Last | Map-able |
|---|---|---|---|
| Total area | 1890 | 2025 | no (national) |
| Per-glacier area (302) | 1850 / 1890 | 2025 | yes, GLIMS-ID point |
| Mass balance (3 ice caps) | 1988 | 2024/2025 | yes, via GLIMS point |
| Terminus (89 sites) | 1838 | 2024 | 77 approx. via photo-locations |
| Stakes (~75 found) | 1986 | 2025 | yes, lat/lon |

There is no data for 2026, so "today" is always later than the last observation. The app must handle that (§5).

---

## 3. Stack and architecture

**Decision:** Node (v26, built-ins only) static and JSON server, plus a vanilla-JS ES-module frontend using **Leaflet 1.9.4** (OSM tiles) and **Chart.js 4.4.1**. Both libraries come from npm and are served locally from `node_modules` (no CDN), so everything except basemap tiles works offline. There is no build step, no framework, and no other runtime dependencies. Tests use the built-in `node --test`.

Why not Vite or React: they add a toolchain for no benefit at this size. The analysis code is pure ES modules that run in both the browser and Node tests.

### 3.1 File layout (all under `glacier-watch/`)

```
package.json            # name glacier-watch, "type":"module", engines node>=20
                        # dependencies (exact): "leaflet":"1.9.4", "chart.js":"4.4.1"
                        # scripts: start: node server.js
                        #          fetch-data: node scripts/fetch-data.mjs
                        #          test: node --test tests/
server.js               # node:http server, no deps
scripts/fetch-data.mjs  # pulls API -> data/snapshot.json (uses global fetch)
data/snapshot.json      # COMMITTED generated snapshot (app works on first run, offline)
public/index.html
public/css/app.css
public/js/main.js       # bootstrap, state, wiring
public/js/map.js        # Leaflet layers, timeline rendering
public/js/dashboard.js  # Chart.js charts, KPIs, tables
public/js/analysis.js   # PURE functions (no DOM): validation, interpolation, stats, fits, rankings
public/js/format.js     # number/label formatting (pure)
tests/analysis.test.mjs # unit tests for analysis.js (+ format.js)
research/               # probe samples (read-only reference)
README.md               # short run instructions
```

### 3.2 Run commands (exact)

```
cd glacier-watch
npm install          # once; installs leaflet + chart.js
npm start            # serves http://127.0.0.1:8787  (PORT env var overrides)
npm run fetch-data   # optional: refresh data/snapshot.json from the live API
npm test             # unit tests
```
`npm start` MUST print `Glacier Watch running at http://127.0.0.1:8787`. It binds to 127.0.0.1 only.

### 3.3 Server routes (`server.js`)

| Route | Behavior |
|---|---|
| `GET /` | `public/index.html` |
| `GET /css/*`, `/js/*` | static from `public/` with correct Content-Type |
| `GET /vendor/leaflet/*` | from `node_modules/leaflet/dist/*` (leaflet.js, leaflet.css, images/) |
| `GET /vendor/chart.js/*` | from `node_modules/chart.js/dist/*` (use `chart.umd.js`) |
| `GET /api/snapshot` | `data/snapshot.json`, `application/json`, `Cache-Control: no-cache`. If missing or invalid JSON → **503** `{"error":"No valid data snapshot. Run: npm run fetch-data"}` |
| `GET /api/health` | `{"ok":true,"snapshotGeneratedAt":"<iso>|null"}` |
| `POST /api/refresh` | Runs the same fetch logic in-process (import the module). Success → 200 `{ok:true, generatedAt, warnings}` and the snapshot is replaced **atomically** (write tmp, then rename). Failure (API down) → **502** `{ok:false, error}` and the old snapshot is left untouched. Concurrent refresh → 409. |
| anything else | 404. Path traversal (`..`, encoded `%2e%2e`) → 404 and never serves files outside the allowed dirs. Non-GET on static routes → 405. |

### 3.4 Fetch script (`scripts/fetch-data.mjs`)

Exports `async function buildSnapshot({previous})` (used by `/api/refresh`) and runs as a CLI when executed directly.

1. Fetch in order: area/total, area/dated (0..100000), terminus/plots, photo-locations, terminus/variation (all 89 site ids from plots in one request), terminus/variation/count, mass_balance (all glacier IDs in batches of 50, merge; a 204 batch is empty, not an error), stakes (the confirmed list in §2.8; a 204 is skipped), groups (one per glacier, concurrency 4, best effort).
2. Use a timeout of 30 s per request and 2 retries with 1 s backoff. Treat 204 as `[]`.
   Base URL = `process.env.GLACIER_API_BASE || 'https://api.vedur.is/glaciers'` (MUST be honored. The tests use it to simulate the API being down).
3. Clean as in §2 (drop invalid/duplicate rows, record them in `meta.warnings`).
4. If a section fails and `previous` snapshot exists, keep the previous section and add a warning `"<section>: live fetch failed, kept data from <previous generatedAt>"`. If there is no previous snapshot, use an empty section plus a warning.
5. If **totalArea or glaciers** end up empty, the CLI exits with code 1 and **does not overwrite** an existing snapshot. Otherwise it writes atomically and exits 0, printing row counts and warnings.

### 3.5 Snapshot schema (`data/snapshot.json`), the frontend contract

```jsonc
{
  "meta": {
    "generatedAt": "2026-11-26T21:00:00.000Z",
    "source": "https://api.vedur.is/glaciers/",
    "license": "CC BY 4.0",
    "attribution": "Glacier data: Icelandic Met Office (Veðurstofa Íslands), CC BY 4.0",
    "endpoints": { "areaTotal": {"url": "...", "status": 200, "rows": 13}, "...": {} },
    "coverage": { "minYear": 1838, "maxObsYear": 2025, "defaultStartYear": 1890 },
    "warnings": ["terminus: dropped invalid row kirkjuj yr1=202 yr2=2021", "..."]
  },
  "totalArea": [ { "year": 1890, "label": "~1890", "areaKm2": 12594.0 } ],   // label = timestmp ?? String(yr)
  "glaciers": [ {
      "id": "G341164E64838N", "name": "Hofsjökull" /* null allowed */,
      "lat": 64.838, "lon": -18.836 /* null if id unparseable */, "group": "C-Iceland" /* or null */,
      "series": [ { "year": 1890, "label": "~1890", "areaKm2": 1038.45 } ]   // sorted asc, unique years
  } ],
  "massBalance": [ { "id": "G341164E64838N", "name": "Hofsjökull",
      "series": [ { "year": 1989, "ba": 0.28, "bw": 1.95, "bs": -1.32, "ela": 1124 } ] } ],
  "terminus": {
    "plots": [ { "id": "ms-savatnaj", "heading": "...", "explanation": "..." } ],
    "sites": [ { "id": "solheimaj-v", "name": "Sólheimajökull, vestur", "plotId": "ms-eyjafj-myrdalsj-ofl",
                 "lat": 63.53, "lon": -19.34 /* null if unlocated; after spread offset */, "locationMatch": "prefix|exact|alias|null",
                 "parentGlacierId": "G340925E63656N" /* from photo-location, or null */ } ],
    "variations": { "solheimaj-v": [ { "yr1": 1930, "yr2": 1931, "m": -3.0 } ] },   // cleaned, sorted by yr2
    "countsPerYear": [ { "year": 1930, "count": 8 } ]
  },
  "stakes": [ { "id": "h18", "lat": 64.809, "lon": -18.869, "elevation": 1790.0,
      "series": [ { "year": 1988, "ba": 3.19, "bw": 2.79, "bs": 0.4, "d1": "1987-09-20", "d2": "1988-04-12", "d3": "1988-09-24" } ] } ]
}
```
- `coverage.minYear` = the earliest year across cleaned totalArea, glaciers, terminus yr1, massBalance and stakes (currently 1838).
- `coverage.defaultStartYear` = the first year of totalArea (1890).
- `coverage.maxObsYear` = the latest observation year across datasets (2025).
- Display name for null `name`: `Unnamed glacier (G336653E64895N)`.

### 3.6 Data flow

`API → fetch-data.mjs (clean + derive locations) → data/snapshot.json → GET /api/snapshot → main.js state → analysis.js (pure) → map.js / dashboard.js render`.

The frontend never calls the IMO API directly. All filtering, interpolation, stats and fits happen client-side in `analysis.js`.

### 3.7 `analysis.js` API (pure, unit-tested; names are binding)

```js
parseYear(dateStr)                       // "YYYY-MM-DD" -> int; anything else -> null. Uses string parsing, never new Date(str).
todayISO(now = new Date())               // local-date "YYYY-MM-DD"
validateRange(startStr, endStr, { minYear, today })
  // -> { ok, start, end, startYear, endYear, errors: string[], notices: string[] }   (rules in §5.1)
valueAtYear(series, year)
  // -> { areaKm2, kind: 'observed'|'interpolated'|'stale'|'none', fromYear?, toYear? }   (rules in §4.1)
pctChange(from, to)                      // (to-from)/from*100; null if from is 0/null
linearFit(points /* [{x,y}] */)          // null if n<3 or all x equal; else
  // { slope, intercept, r2, n, s /*resid std err*/, predict(x) -> { y, lo, hi } }  95% prediction interval
expFit(points)                           // fits ln(y)=a+bx (drops y<=0); null if <3 usable; same shape;
  // predict returns exp of y/lo/hi; adds annualPct = (exp(b)-1)*100
tCrit95(df)                              // two-sided 95% Student t; table for df 1..30, 1.96 beyond
summarizeTotal(totalArea, startYear, endYear)
rankGlaciers(glaciers, startYear, endYear, { minAreaKm2 = 1 })
terminusCumulative(rows, startYear, endYear)   // { totalM, years, ratePerYr, rowsUsed, series:[{year, cumM}] }
rankTerminus(terminus, startYear, endYear)
massBalanceSummary(mb, startYear, endYear)
projectGlacier(series, fitStartYear, fitEndYear, year)  // for map projection mode (§4.1.4)
```

---

## 4. Features

### 4.1 Map (Leaflet)

- Initial view fits Iceland bounds `[[63.2,-24.6],[66.6,-13.3]]`. OSM tiles with standard attribution.
- **Layers** (Leaflet layer control): *Glaciers* (on), *Terminus sites* (on), *Stakes* (off).

#### 4.1.1 Glacier circles

- One `L.circleMarker` per glacier with non-null lat/lon. Create once and update per frame with `setRadius`/`setStyle`. **Never recreate markers per frame.** Add them in descending order of max area so small glaciers sit on top.
- **Value at frame year Y** (`valueAtYear`):
  - Y < first observation → `none`, marker hidden.
  - Y equals an observation year → `observed`.
  - Between two observations → `interpolated` (linear).
  - Y > last observation → `stale`: last value, drawn with `dashArray: '3'` and fillOpacity 0.25.
- **Radius (px)** = `clamp(3, 2.2 * areaKm2 ** 0.4, 40)`.
- **Baseline** = value at the range start year. If that is `none`, use the glacier's first observation.
- **Color** = `pctChange(baseline, value)` bucket:
  - < −50: `#7f0000`
  - −50 to −30: `#c62828`
  - −30 to −15: `#ef6c00`
  - −15 to −5: `#fbc02d`
  - −5 to +5: `#9e9e9e`
  - > +5: `#1e88e5`
  - Stroke `#333` 1px. A legend with these buckets is always visible.
- **Tooltip (hover/tap):** name, area at Y (km², 1 decimal or 3 significant figures if < 1), kind (e.g. "interpolated between 2019 and 2023" / "last observed 2000"), % change since baseline year.
- **Click** opens the Glacier detail panel (§4.2.6).

#### 4.1.2 Terminus markers

- Small square `L.marker` with divIcon (10px) for located sites.
- Color = cumulative change from range start to Y, using rows with `yr1 >= startYear && yr2 <= Y`:
  - < −500 m dark red
  - −500 to −50 red
  - −50 to +50 grey
  - > +50 blue
  - no rows: white with grey border
- Tooltip: name, plot heading, "approx. location", cumulative m in range, last interval measured.

#### 4.1.3 Stake markers

- Small circle markers at the latest lat/lon.
- Color by mean `ba` in range: < 0 red, ≥ 0 blue, no data grey.
- Tooltip: id, elevation, years available, mean ba.
- Click selects that stake in the dashboard stake chart.

#### 4.1.4 Timeline controls (above map)

- Two `<input type="date">` (Start, End).
  - Defaults: `${defaultStartYear}-01-01` (1890-01-01) and today (local date).
  - `min = ${minYear}-01-01`, `max = today`.
- **Apply** button. Inputs are validated on change. The range is applied on Apply or Enter.
- Preset buttons: "All (1890–today)", "Since 2000", "Last 10 years".
- Year **slider** (`<input type="range">`, step 1) from startYear to endYear. A large label shows the current frame year and a sub-label "Observed this year: N glaciers".
  - After applying a range, the slider jumps to **endYear**. On first load it shows today's year, i.e. the latest values.
- **Play/Pause** button and speed select: 0.5× = 500 ms/frame, 1× = 250 ms (default), 2× = 125 ms.
  - Play from the last frame restarts at startYear.
  - Playback stops at the last frame and the button returns to "Play".
  - Changing the range or dragging the slider while playing pauses playback.
- **Banner** when frame Y > `maxObsYear`: "No observations after 2025. Showing latest known values."
- **Projection mode** checkbox "Extend into the future (projection)":
  - When on, the slider max becomes the prediction horizon (§4.4).
  - Frames > today use `projectGlacier`: linear fit on that glacier's observations in [fitStartYear, maxObsYear], needing ≥ 3 points. The value is clamped ≥ 0.
  - A glacier projected to 0 is drawn as a grey ring of radius 3 with tooltip "projected to reach 0 km² by YYYY".
  - A glacier without enough points shows its last value faded, with tooltip "No projection (insufficient data)".
  - Projected frames have a dotted outline and a visible **PROJECTION** badge on the map.
  - Turning projection off returns the slider max to endYear (and clamps the current frame).
- The slider and buttons are keyboard accessible: arrow keys move one year, Space toggles play when the button has focus.

### 4.2 Dashboard (Chart.js; all x-axes are **linear year scales**, not categories, because years are irregular)

All dashboard charts and KPIs reflect the applied range [startYear, endYear]: the x-axis is limited to that range and data is filtered. A vertical line marks the current frame year on time-series charts. Every chart that has no data in the range shows the empty state "No data in the selected range" instead of a blank canvas.

1. **KPI row**:
   - Total area at the last observation in range
   - Δ km² and Δ % between first and last observation in range
   - average loss rate km²/yr
   - "% lost since ~1890" (always relative to the 1890 total)
   - data freshness ("Latest observation: 2025 · snapshot <date>")
2. **Total glacier area**: line with point markers (13 points), a caveat note on the 1963/1964 jump, and point tooltips showing `label` (e.g. "1945/1946").
3. **Loss rate by period**: bars at the midpoint of each consecutive pair of total observations in range, value = Δarea/Δyears (km²/yr). This shows acceleration.
4. **Mass balance**: a select chooses the ice cap (Vatnajökull / Langjökull / Hofsjökull, default Hofsjökull) or "All (ba only)".
   - For a single ice cap: bars for bw (blue) and bs (orange), a line for ba, and a second axis for cumulative ba.
   - Nulls leave gaps (`spanGaps:false`). ELA shows as an optional toggled line only if any non-null value exists.
   - Footnote on units.
5. **Terminus variation**: grouped select (optgroups = plot headings) of all 89 sites, default `solheimaj-v`.
   - Chart: cumulative position (m, starting at 0 at the first row in range, plotted at yr2) as a stepped line, plus annual variation bars. Multi-year intervals are plotted at yr2 with a tooltip "measured over yr1–yr2".
   - The plot group's `explanation` text is shown below the chart, collapsible.
   - Below that, a small chart of advancing vs retreating site counts per year in range, using only 1-year intervals.
6. **Glacier detail panel** (opens on map click; side panel on desktop, bottom sheet on mobile; closable with × and Esc):
   - name, id, group, coordinates
   - area series chart (observed points + linear and exponential projection lines with 95% band to horizon, dashed)
   - observation table (year, label, km²)
   - Δ since first obs (km², %)
   - mass balance mini-chart if the id is in massBalance
   - list of terminus sites with `parentGlacierId === id`
7. **Stakes**: select a stake (default `h18`) → bars of bw/bs and a line of ba per year, plus elevation and coordinates. Footnote: "Stake list discovered by probing; may be incomplete."
8. **Caveats & sources** card, always visible at the bottom: the caveats from §2 in plain language, plus attribution, license link, snapshot `generatedAt` and `meta.warnings` (collapsible).

### 4.3 Analysis (range-dependent; card "What changed in this period")

- **Total area summary** (`summarizeTotal`):
  - uses observations with startYear ≤ yr ≤ endYear
  - first/last year and area, Δ km², Δ %, rate km²/yr = Δ/(lastYr − firstYr)
  - linear trend over in-range observations (slope ± s, R², n), shown only if n ≥ 3
- **Glacier ranking** (`rankGlaciers`):
  - for each glacier, use its first and last observation inside the range. It needs ≥ 2 observations in range, otherwise it is excluded and counted as "insufficient data".
  - Columns: name, first yr, last yr, first km², last km², Δ km², Δ %, %/yr.
  - Default sort is Δ % ascending (biggest loss first). Columns are sortable on click.
  - Filter checkbox "Only glaciers ≥ 1 km²" (on by default; applies to first in-range area). Text search by name or id.
  - Shows top 10 with a "Show all" toggle.
  - Header line: "N glaciers ranked, M with insufficient data in this range."
- **Fastest-retreating fronts** (`rankTerminus`):
  - per site, sum `m` over rows with yr1 ≥ startYear and yr2 ≤ endYear
  - rate = sum/(max yr2 − min yr1)
  - Top 10 most negative, plus a count of advancing sites (sum > 0)
  - Sites with no rows in range are excluded
- **Mass balance summary** (`massBalanceSummary`): per ice cap: n years in range, mean ba, cumulative ba, number of negative years / n.

### 4.4 Predictions (card "Where is this heading? (naive projection)")

- Controls:
  - Fit window start: 1890 / 1945 / 1990 / **2000 (default)** / "Range start"
  - Horizon: **2050 (default)** / 2075 / 2100
  - Model: Linear / Exponential / **Both (default)**
- The fit uses observations in [fitStartYear, endYear of the applied range].
- **Total area chart:** observed points, fitted line(s) through observed years, dashed projection from the last observation to the horizon, and shaded 95% prediction band (OLS: `ŷ ± t(n−2) · s · sqrt(1 + 1/n + (x−x̄)²/Sxx)`; exponential: the same in log space, then exponentiated). Values and bands are clamped at ≥ 0.
- **Text outputs:**
  - projected area at horizon with [lo–hi]
  - linear slope km²/yr and R²
  - exponential annual % change
  - linear "year reaching 0 km²" if slope < 0 and the year is ≤ 2300, else "not within 2300"
  - % of 1890 area remaining at horizon
- **Mass balance projection:** linear fit of ba per ice cap over the same window → projected ba at horizon with 95% PI. One line each.
- **Per-glacier projection** in the detail panel uses the same functions.
- **Mandatory disclaimer**, always visible on the card and in the detail panel: "These are naive statistical extrapolations of past observations (linear / exponential trend fits). They are not glaciological or climate models and ignore physics, climate scenarios and feedbacks. Uncertainty bands reflect only statistical scatter."
- If fewer than 3 points are available: show "Not enough observations to fit a trend (need at least 3, found N)" and draw no projection lines (observed points still shown).

### 4.5 Layout and responsiveness

- **Desktop (≥ 1024px):** header (title "Glacier Watch", subtitle, snapshot date, Refresh button); timeline bar; map (left, ~60%, height 70vh) next to the KPI row and analysis (right); dashboard grid of cards below (2 columns).
- **Tablet and mobile (< 1024px):** everything is one column. Map height is 55vh. The timeline controls wrap. Tables scroll horizontally **inside their card**. At 360px width there MUST be no horizontal page scroll, and all controls must be reachable and at least 40px tall for touch.
- **Refresh button:** calls `POST /api/refresh`. While running it shows a spinner and is disabled. On success it reloads the snapshot and shows a toast "Data refreshed (generatedAt)". On failure it shows the toast "Could not reach the IMO API; still showing data from <generatedAt>" and the app keeps working.

### 4.6 Attribution

The footer shows "Glacier data © Icelandic Met Office (Veðurstofa Íslands), CC BY 4.0 · Snapshot <generatedAt local> · Basemap © OpenStreetMap contributors", with links to `https://www.vedur.is` and the license.

---

## 5. Edge-case behavior (binding)

### 5.1 Date range validation (`validateRange`)

Only the **year** of each date is used, because observations are annual. Month and day matter only for ordering and validation. Parse `YYYY-MM-DD` by string. Never use `new Date("YYYY-MM-DD")`, which parses as UTC and can shift the day. "Today" is the browser's local date.

| Case | Behavior |
|---|---|
| Start or end empty / unparseable | `ok:false`, error "Please choose both a start and an end date." Apply is disabled. Map/dashboard keep the last valid range. |
| Start > end (full date compare) | `ok:false`, error "Start date must be on or before the end date." No auto-swap. |
| Start == end, or both dates in the same year | `ok:true`, single frame. Slider disabled, Play disabled. Analysis says "This range covers a single year; rates need observations in at least two different years." |
| Start before `minYear-01-01` | Clamp to `minYear-01-01`. Notice "Data begins in 1838; start date moved to 1838-01-01." |
| End after today (future) | Clamp to today. Notice "End date can't be in the future; use Projection mode or the Predictions panel for future years." |
| Start in future | Treat as start > today: clamp start to today (with notice). If end then < start, it fails the start>end rule. |
| Year boundaries | 2025-12-31 → 2025. 2026-01-01 → 2026. A range 2025-12-31 to 2026-01-01 is two frames (2025, 2026). |
| Timezone | Test with TZ set to e.g. `Pacific/Honolulu` and `Asia/Tokyo`. The derived years must be identical. |
| Very large range | Max is 1838 → today (189 frames). Must play smoothly; each frame update < 50 ms for 302 + 89 + ~75 markers. |
| Range with no observations (e.g. 1900–1940) | Map shows interpolated values (tooltips say "interpolated between 1890 and 1945"), "Observed this year: 0 glaciers". Analysis says "No total-area observations between 1900 and 1940 (nearest: 1890 and 1945)." Glacier ranking is empty with "No glacier has two observations in this range." Charts with no data show the empty state. Terminus ranking still works if terminus rows exist. |

### 5.2 Data edge cases

- **Glacier with a single observation (38 glaciers, 1890 only):**
  - It is shown at its 1890 value at Y = 1890 and as `stale` afterwards.
  - It is excluded from rankings, with the text "insufficient data".
  - The detail panel shows "Only one observation (1890); no change or projection can be computed."
- **Glacier with 2 observations:** change is computed. No projection (needs ≥ 3).
- **Missing coordinates:** a glacier with an unparseable id is not drawn but still appears in tables and detail. A terminus site with null lat/lon is not drawn, appears in the select and rankings with the tag "(no map location)", and is counted in the legend note "12 sites have no map location."
- **Null values:**
  - Mass balance/stake nulls create gaps and are excluded from means and sums. "n" counts only non-null values.
  - Null `ela` everywhere means the ELA toggle is hidden.
  - Null `name` uses the fallback label.
  - Null `label` uses the year.
- **Zero or negative values:** the exponential fit drops y ≤ 0. `pctChange` with from = 0 returns null and the UI shows "n/a".
- **Prediction with too few points:** the message from §4.4 is shown and no lines are drawn. In projection mode those glaciers are shown "faded, no projection".
- **Fit degenerate:** if all x are equal, the fit returns null. If the residual is 0 (perfect fit), the band has width 0 and that is fine (no NaN).
- **API down / offline:**
  - The app never needs the API at runtime.
  - Snapshot missing or corrupt → `/api/snapshot` 503 → full-page message "No data snapshot found. Run `npm run fetch-data` (needs internet)."
  - Refresh failure → toast; the old data stays.
  - The fetch CLI fails without destroying the existing snapshot.
- **Basemap tiles fail (offline):** on the first `tileerror`, show a dismissible banner "Basemap tiles unavailable (offline?). Glacier data is still shown." Markers still render on the grey background.
- **Future dates:** they are not allowed in the date pickers (clamped). They are only reachable via projection mode (slider up to horizon) and the Predictions panel, and are always badged "PROJECTION".
- **Years after the last observation (2026):** the banner from §4.1.4 is shown and glaciers are styled stale.
- **Snapshot warnings:** shown in the Caveats card. The count is shown as a small badge.

---

## 6. Acceptance test plan (Agent 3)

Setup: `npm install && npm start`, then open `http://127.0.0.1:8787`. Use a desktop browser (1280×800) unless the test says otherwise. "Snapshot" means the committed `data/snapshot.json`. Expected numbers come from the 2026-11-26 data. If a refreshed snapshot differs, compare against the snapshot's own values.

### A. Setup and server

1. `npm install` completes. `npm start` prints `Glacier Watch running at http://127.0.0.1:8787`. `PORT=9999 npm start` serves on 9999.
2. `npm test` passes (≥ 25 unit tests covering every function in §3.7, including the edge cases of §5).
3. `GET /api/health` → 200 `{"ok":true,"snapshotGeneratedAt":...}`.
4. `GET /api/snapshot` → 200, valid JSON that matches §3.5. It has 13 totalArea rows, 302 glaciers, 3 massBalance entries, 89 terminus sites (77 with lat/lon), ≥ 70 stakes, and a `meta.warnings` entry mentioning `kirkjuj`.
5. Snapshot data integrity:
   - no terminus row has yr1 < 1700 or a duplicate (loc, yr1, yr2, m)
   - `glaciers[id=G341164E64838N]` has lat 64.838, lon −18.836, 12 series points
   - all glacier lat in [63.5, 66.5] and lon in [−24, −13.5]
6. `GET /js/../server.js`, `GET /%2e%2e/package.json`, `GET /vendor/leaflet/../../../package.json` → 404, and the file is never served. `GET /nope` → 404. `POST /` → 405 (or 404).
7. `GET /vendor/leaflet/leaflet.js` and `/vendor/chart.js/chart.umd.js` → 200. The page loads with no requests to any CDN (check the network tab: only localhost plus `tile.openstreetmap.org`).

### B. Map and timeline

8. On load: the date inputs show 1890-01-01 and today (2026-11-26), the slider is at 2026, and the banner "No observations after 2025…" is visible. About 302 circles are visible. The legend is visible.
9. Hover Vatnajökull (≈ 64.41, −16.78) at frame 2026: tooltip shows ≈ 7569 km², "last observed 2025", and ≈ −13.9% vs 1890.
10. Drag the slider to 1890: all 301 glaciers with 1890 data are grey (0% change), and Drangajökull shows its 1890 value (interpolated between 1850 and 1946). "Observed this year: 301 glaciers".
11. Slider at 1945 → "Observed this year" = 20.
12. Press Play from 1890 at 1×: the frame year advances about 4 per second, circles shrink and redden, and playback stops at 2026 with the button back to "Play". Pressing Play again restarts at 1890.
13. Pause mid-way, then change speed to 2×, then Play: it continues from the paused year at about 8 frames/s.
14. While playing, change the range and Apply: playback stops and the slider moves to the new endYear.
15. A glacier with only 1890 data (e.g. `G336653E64895N`) at frame 2000 is dashed/faded and its tooltip says "last observed 1890".
16. Range 2000-01-01 → today: Vatnajökull's color reflects change vs 2000 (8127 → 7569 km², ≈ −6.9%: yellow bucket) and no longer vs 1890.
17. Click Hofsjökull: the detail panel opens with 12 observations, a mass-balance mini-chart, linked terminus sites, and a projection chart with bands. Esc closes it.
18. Terminus layer: hover Sólheimajökull markers and see "approx. location". Toggling layers off/on works. Stakes layer is off by default. Turning it on shows ~75 stakes, and clicking `h18` selects it in the stake chart.
19. Projection mode on (horizon 2050): the slider max is 2050 and the PROJECTION badge shows for frames > 2026. At 2050 many small glaciers (≈ 95 with the default 2000 fit window) show as "projected to reach 0 km²" rings. Turning it off returns the max to 2026.

### C. Dashboard and analysis

20. Default range KPI: total area 10099 km² (2025), Δ −2495 km² / −19.8% vs 1890, "% lost since ~1890" −19.8%.
21. Total-area chart has 13 points on a linear year axis (the gap 1890→1945 is visibly wider than 2017→2019). The 1963/64 caveat note is present.
22. Loss-rate-by-period bars: 12 bars for the default range. The 1963→1964 bar is positive (+144.6 km²/yr) and is annotated.
23. Mass balance: Hofsjökull default shows 1988–2025 and the bar for 1988 has no bw/bs (only ba). Langjökull shows 1997–2024. The ELA toggle is absent for Vatnajökull and Langjökull and present for Hofsjökull.
24. Terminus select lists 89 sites grouped under 10 headings, with unlocated ones tagged "(no map location)". `solheimaj-v` cumulative chart ends strongly negative. The `kirkjuj` series contains no 202–2021 interval.
25. Glacier ranking (default range, ≥ 1 km² filter on): the header shows N ranked and M insufficient. All ranked rows have first-yr < last-yr. Sorting by Δ km² puts Vatnajökull first (≈ −1219 km²). The search "Snæfells" filters to Snæfellsjökull.
26. Terminus ranking (default range): top includes breidamj-nygrd, hagafellsja, breidamj-fell (each ≤ −4600 m; after cleaning: −5055, −4833, −4696). The advancing count is ≥ 1 (eyjabakkaj).
27. Mass balance summary for range 2000–today: three rows, all with mean ba < 0.

### D. Predictions

28. Defaults (fit 2000, horizon 2050, both models): the total-area projection shows two dashed lines with shaded bands. The text gives a 2050 value below 10099 km² with a [lo–hi] interval (linear fit on 2000–2025 totals: slope ≈ −40.2 km²/yr, 2050 ≈ 9117 km²). The disclaimer text is visible.
29. Horizon 2100: lines extend to 2100. The linear projection is never below 0 (clamped). "Year reaching 0 km²" for the linear total-area fit (fit 2000) reads ≈ 2277.
30. Fit window "Range start" with range 2023-01-01 → today: only 2 total observations (2023, 2025) → "Not enough observations to fit a trend (need at least 3, found 2)" and no lines.
31. Per-glacier: a glacier with 2 observations (e.g. one with only 1890 and 2000) shows "Not enough observations…". A single-observation glacier shows the single-observation message.

### E. Edge cases

32. Clear the start date → error "Please choose both a start and an end date.", Apply disabled, and the map/charts unchanged.
33. Start 2010-05-01, end 2000-01-01 → error "Start date must be on or before the end date."
34. Start = end = 2014-06-01 → single frame 2014. Slider and Play disabled. Analysis shows the single-year message.
35. Start 1700-01-01 (typed) → clamped to 1838-01-01 with notice. End 2030-01-01 → clamped to today with notice.
36. Range 1900-01-01 → 1940-12-31: "Observed this year: 0" on all frames. The total-area chart shows the empty state. The analysis says no total-area observations (nearest 1890 and 1945). The glacier ranking is empty with its message. Terminus ranking is populated.
37. Range 2025-12-31 → 2026-01-01 → two frames (2025, 2026).
38. Timezone: run the unit tests with `TZ=Pacific/Honolulu npm test` and `TZ=Asia/Tokyo npm test`. Both pass. `parseYear('2026-01-01') === 2026`.
39. Full range 1838-01-01 → today at 2×: plays smoothly with no console errors. (Optional perf check: no frame update > 50 ms in the Performance panel.)
40. Offline tiles: block `tile.openstreetmap.org` (DevTools request blocking) and reload → tile banner appears, markers and charts all work.
41. Snapshot missing: temporarily rename `data/snapshot.json` → `/api/snapshot` returns 503 and the page shows the "No data snapshot found…" message, with no JS crash. Restore the file afterwards.
42. Refresh with API unreachable (e.g. disconnect network, or run the server with env `GLACIER_API_BASE=http://127.0.0.1:9` which the fetch module MUST honor) → `POST /api/refresh` returns 502, the toast appears, the old snapshot is unchanged (same `generatedAt`), and the app keeps working.
43. `npm run fetch-data` with `GLACIER_API_BASE=http://127.0.0.1:9` → exits non-zero and `data/snapshot.json` is unchanged.
44. `npm run fetch-data` online → exits 0, prints counts (13 / 302 / 3 / 89 / ≥ 70) and the warnings, and the snapshot validates against §3.5.
45. Mobile at 360×740 (DevTools): no horizontal page scroll, the layout is one column, map height ≈ 55vh, timeline controls wrap and are usable, the detail panel opens as a bottom sheet, and the tables scroll inside their cards.
46. No console errors or unhandled promise rejections during tests 8–45.
47. The footer shows the IMO attribution, CC BY 4.0 link, snapshot date, and OSM attribution. The Caveats card lists: area ≠ mass, irregular years, ~1890 approximate, 1963/64 artifact, GLIMS point not outline, unobserved ≠ vanished, terminus locations approximate, assumed units, stake list incomplete.

---

## 7. Out of scope / known limitations

- No glacier outlines or polygons over time: the API has none, so circles are used. IMO GIS outline layers (see notebook 06) could be a future enhancement.
- Photos (`/photo-locations/{id}/photos`) and terminus observers are not shown.
- Projections are statistical only. There are no climate scenarios.
- The stake list is incomplete by construction (no catalogue endpoint).
- The terminus coordinates of 12 sites are unknown. The other 77 are approximate.

## 8. Research files (`glacier-watch/research/`)

| File | Content |
|---|---|
| `area_total.json` | /glacier/area/total (13 rows) |
| `area_dated_0_100000.json` | /glacier/area/dated, all 302 glaciers, 1759 rows |
| `area_G341164E64838N.json`, `group_G341164E64838N.json` | per-glacier area and group samples |
| `mass_balance_all.json`, `mass_balance_G341164E64838N.json` | all mass balance (3 glaciers) |
| `terminus_plots.json` | 10 plots / 89 sites catalogue |
| `terminus_variation_all.json` | all 3523 raw variation rows (uncleaned) |
| `terminus_variation_solheimaj-v.json`, `terminus_observers_solheimaj-v.json`, `terminus_variation_count.json` | samples |
| `terminus_locations.json` | derived site → lat/lon match table (rules in §2.7) |
| `photo_locations.json` | 189 photo sites with lat/lon |
| `stake_h18.json`, `stakes_sample.json` | stake samples (11 stakes) |
