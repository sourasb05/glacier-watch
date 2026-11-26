# Glacier Watch

**See how Iceland's glaciers have shrunk since 1890 on an interactive map, with the measurements, analysis and trend projections behind it.**

Glacier Watch is a local web app built on open data from the [Icelandic Met Office (Veðurstofa Íslands)](https://api.vedur.is/glaciers/). Choose a time range, press **Play**, and watch about 300 glaciers and 89 glacier fronts change year by year. A dashboard alongside the map shows total ice area, mass balance, glacier-front retreat and stake measurements, plus simple statistical projections to 2050–2100.

![Glacier Watch overview](docs/screenshots/01-overview.png)

> Iceland's glaciers covered **12,594 km²** around 1890 and **10,099 km²** in 2025. That is a loss of **2,495 km² (−19.8%)**. 88 of the 89 measured glacier fronts have retreated over their record.

---

## What it does

### 1. A map with a timeline

Each **circle** is a glacier, **sized by its area** and **coloured by how much its area has changed** since the start of your selected range. Each **square** is a glacier-front (terminus) measurement site, coloured by how far that front has moved in total: red means it retreated, blue means it advanced.

- Pick a **start and end date**, or use the presets *All (1890–today)*, *Since 2000* and *Last 10 years*.
- Drag the **year slider**, or press **Play** to animate (speed 1×–4×).
- Tick **"Extend into the future"** to keep animating into projected years. Projected years are clearly marked.
- Click a glacier for its full history and its own projection.

| 1945 | 2025 |
|---|---|
| ![Map in 1945](docs/screenshots/02-map-1945.png) | ![Map in 2025](docs/screenshots/03-map-2025.png) |

*The same map at two points in the timeline. In 2025 most circles and squares have turned red: glaciers have lost area and their fronts have retreated.*

#### How to read the map legend

| Symbol | Meaning |
|---|---|
| ⚪ Circle size | Glacier area (km²) |
| ⚪ Circle colour | % area change since the range start, from dark red (< −50%) to blue (> +5%) |
| ⚪ Dashed circle | No newer measurement; the last known value is shown |
| ◼ Square colour | Total front movement in metres. **−** = retreat, **+** = advance. *< −500 m* means it retreated more than 500 m |
| ◻ White square | No front measurements in the selected years |

### 2. Analysis: what changed in the selected period

Totals and rates for the selected range:
- **Glacier ranking** by % area lost (Okjökull has lost 99.8% and is effectively gone).
- **Fastest-retreating fronts:** Breiðamerkurjökull at Nýgræður has retreated about 5 km.
- **Mass balance summary** for the three big ice caps.

![Analysis panel](docs/screenshots/05-analysis.png)

### 3. Dashboard of measurements

**Total glacier area over time** comes from the IMO's national totals, 13 surveys from 1890 to 2025.

![Total area chart](docs/screenshots/06-total-area.png)

**Mass balance** for Vatnajökull, Langjökull and Hofsjökull is the yearly gain (winter snow, blue) minus loss (summer melt, orange). The black line is the net annual balance and the dashed purple line is the running total. A negative balance means the ice cap is losing mass. Hofsjökull has lost about 35 m water-equivalent since 1988.

![Mass balance chart](docs/screenshots/07-mass-balance.png)

**Glacier-front (terminus) variation** for any of 89 sites. The bars are each year's change and the black line is the cumulative position. Sólheimajökull, for example, has retreated about 2 km since 1930, despite a re-advance from the 1970s to the 1990s. The lower chart counts how many sites advanced or retreated each year.

![Terminus chart](docs/screenshots/08-terminus.png)

**Stake measurements** are point measurements of snow gain and ice melt at about 80 stakes across the ice caps.

### 4. Predictions (statistical, not climate models)

Linear and exponential trend fits on the national total area, with **95% uncertainty bands**, out to 2050, 2075 or 2100. You choose the fit window and the model. With the 2000–2025 trend, the linear model gives about **9,117 km² in 2050**.

![Predictions](docs/screenshots/09-predictions.png)

> ⚠️ These are **naive statistical extrapolations** of past measurements. They ignore physics, climate scenarios and feedbacks, and are not forecasts. The app labels them that way everywhere.

### 5. Works on phones and offline

The layout adapts to phone screens, and all glacier data is bundled in `data/snapshot.json`. Without internet, only the background map tiles go missing.

<img src="docs/screenshots/10-mobile.png" alt="Mobile view" width="300">

---

## Quick start

```sh
npm install
npm start            # open http://127.0.0.1:8787
```

Or with Docker:

```sh
docker compose up -d --build     # open http://127.0.0.1:8787
```

## Data and caveats

| Dataset (IMO glaciers API) | Coverage |
|---|---|
| National total area | 13 surveys, ~1890–2025 |
| Area per glacier | 302 glaciers, 1,759 measurements |
| Mass balance | Vatnajökull 1992–2024, Langjökull 1997–2024, Hofsjökull 1988–2025 |
| Glacier-front variation | 89 sites, 3,523 measurements, 1838–2024 (77 placed on the map) |
| Stake measurements | ~80 stakes, 1986–2025 |

- **No glacier outlines.** The API gives no outlines, so glaciers are shown as circles at a reference point taken from their GLIMS ID.
- **Front locations are approximate.** They are matched by name to IMO photo locations. 12 sites have no map position and appear only in charts.
- **Area change is not mass change.** A glacier can thin a lot before its outline shrinks.
- **Irregular survey years.** The ~1890 values are approximate, and the 1963→1964 "increase" comes from a change in measurement method.
- **Assumed units.** The API does not state units for mass balance (assumed m w.e.) or front change (assumed m). The app labels both as assumed.
- **No 2026 measurements yet.** "Today" shows the latest (2025) values with a notice.

**Data:** © Icelandic Met Office (Veðurstofa Íslands), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). **Map tiles:** © OpenStreetMap contributors.

---

## Developer guide

### Commands

```sh
npm start                    # serve on http://127.0.0.1:8787 (PORT / HOST env vars override)
npm run fetch-data           # refresh data/snapshot.json from https://api.vedur.is/glaciers/
npm test                     # unit + API tests
sh tests/acceptance/run.sh   # full acceptance suite (headless Chrome, ~4 min)
node scripts/screenshots.mjs # regenerate the README screenshots (server must be running)
```

### Project layout

```
server.js                 Node HTTP server (built-in modules only): static files + /api/*
scripts/fetch-data.mjs    Builds data/snapshot.json from the IMO API
scripts/screenshots.mjs   Captures README screenshots via headless Chrome
data/snapshot.json        Bundled offline data snapshot
public/                   Frontend (plain JS, Leaflet 1.9.4, Chart.js 4.4.1 served locally)
  js/analysis.js          Pure analysis and projection functions (unit-tested)
  js/map.js, dashboard.js Map and charts
tests/                    Unit/API tests; tests/acceptance/ holds the end-to-end suite
PROJECT_SPEC.md           Full specification and data inventory
```

### Run in the background (without Docker)

```sh
mkdir -p logs
nohup npm start > logs/server.log 2>&1 &            # start
lsof -tiTCP:8787 -sTCP:LISTEN > logs/server.pid      # record the PID
./scripts/stop.sh                                    # stop
tail -f logs/server.log                              # logs
```

Use `PORT=8788 npm start` if port 8787 is taken.

### Docker

```sh
docker compose up -d --build     # build and start (http://127.0.0.1:8787)
docker compose ps                # status ("healthy" once ready)
docker compose logs -f           # logs
docker compose down              # stop and remove
```

The image (`node:22-alpine`, about 250 MB) bundles the data snapshot, runs as the unprivileged `node` user, and has a health check on `/api/health`. The port is published on `127.0.0.1` only. To get fresh data, either use the in-app **Refresh data** button (the data lives inside the container and is lost on rebuild) or run `npm run fetch-data` on the host and rebuild.
