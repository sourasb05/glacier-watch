# Glacier Watch acceptance tests (Agent 3)

Automated checks for the 47-step plan in `PROJECT_SPEC.md` section 6, plus edge cases. No extra dependencies:
the browser tests drive the installed Google Chrome (headless) through a tiny Chrome DevTools Protocol client in `helpers.mjs`
(Node >= 22 global `WebSocket`).

## Run everything (one command)

    sh tests/acceptance/run.sh

(equivalent to `GW_ACCEPTANCE=1 node --test --test-concurrency=1 tests/acceptance/*.test.mjs`; takes about 4 minutes).
The tests are opt-in via `GW_ACCEPTANCE=1`, so the developer's `npm test` (which also scans `tests/`) is not affected.
Run one file or test: `GW_ACCEPTANCE=1 node --test tests/acceptance/ui.acceptance.test.mjs --test-name-pattern="E35"`.

Env: `CHROME_BIN` overrides the Chrome path (default: macOS `/Applications/Google Chrome.app/...`).

## Files

- `server.acceptance.test.mjs`: spec A (server, snapshot integrity, traversal, 405/404, missing/corrupt snapshot, refresh with API down, fetch CLI failure, online fetch to a temp path).
- `analysis.acceptance.test.mjs`: every function in `public/js/analysis.js` with edge cases, plus timezone checks (A38).
- `ui.acceptance.test.mjs`: spec B, C, D, E in headless Chrome (desktop 1280x800, mobile 360x740 and 360x800, tablet). Screenshots are saved to a temp folder printed at the end.

All tests use a temporary copy of the snapshot (`GLACIER_SNAPSHOT_PATH`) and a random free port; `data/snapshot.json` is never written.

## UNTESTED (cannot be automated here)

- Step 1 `npm install` (needs network and would mutate node_modules); `PORT=9999` is covered through other ports.
- Step 39 performance panel: replaced by an in-page timing of 189 slider updates (p95 < 50 ms).
- Visual judgement items (colours look right, "shrink and redden") are only checked through DOM attributes and screenshots.
- Real offline behaviour (unplugging the network): simulated with Chrome request blocking and `GLACIER_API_BASE=http://127.0.0.1:9`.
