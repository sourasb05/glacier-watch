# Glacier Watch

Local web app showing how Iceland's glaciers have changed since ~1890. Data: Icelandic Met Office (Veðurstofa Íslands), CC BY 4.0.

```
npm install
npm start            # http://127.0.0.1:8787  (PORT env var overrides)
npm run fetch-data   # refresh data/snapshot.json from https://api.vedur.is/glaciers/
npm test
```

`data/snapshot.json` is committed so the app works offline (basemap tiles excepted). Projections are naive statistical extrapolations, not climate models.

## Run locally

```
mkdir -p logs
nohup npm start > logs/server.log 2>&1 &            # start (http://127.0.0.1:8787)
lsof -tiTCP:8787 -sTCP:LISTEN > logs/server.pid      # record the server PID
./scripts/stop.sh                                    # stop (uses logs/server.pid)
npm run fetch-data                                   # refresh data/snapshot.json, then restart
tail -f logs/server.log                              # logs
```

Use `PORT=8788 npm start` if 8787 is taken.

## Run with Docker

```sh
docker compose up -d --build     # build image and start container (http://127.0.0.1:8787)
docker compose ps                # status (shows "healthy" once ready)
docker compose logs -f           # logs
docker compose down              # stop and remove the container
```

The image (`glacier-watch:latest`, node:22-alpine) bundles the offline data snapshot, runs as the unprivileged `node` user, and has a health check on `/api/health`. The port is published on `127.0.0.1` only. To pick up fresh IMO data, either use the in-app Refresh button (data lives inside the container and is lost on rebuild) or run `npm run fetch-data` on the host and then `docker compose up -d --build`.
