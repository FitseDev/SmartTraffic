# Menged Signal — Smart Traffic

Adaptive traffic-signal dashboard for a four-way intersection. A pressure-aware
NS/EW controller reads vehicle queues from a Blender intersection simulation,
an uploaded street video, a live phone camera, or the browser camera, then
adapts green times and explains each phase decision.

![Menged Signal dashboard](docs/assets/dashboard.png)

## Repository layout

```
.
├── traffic-light-controller/   React + Vite dashboard (deployed to Vercel)
│   ├── src/                    UI, NS/EW controller port, benchmark simulation
│   ├── test/                   Node test suite
│   └── vite.config.js
├── backend/                    Starlette backend + Python controller
│   ├── backend_server.py       REST + WebSocket API, serves the built frontend
│   ├── controller.py           Pressure-aware adaptive controller
│   ├── simulate.py             Closed-loop queue simulation benchmark
│   ├── dashboard.py            Streamlit video/live dashboard
│   └── set_zones.py, track.py, train_sim.py
├── blender/                    Blender scene generator + render dashboard
├── streamlit_app/              Streamlit landing page + demo pages
├── data/                       Zone polygons + committed Blender demo frames (WebP)
├── docs/                       Screenshots and design notes
├── requirements.txt
├── requirements-render.txt     Lightweight API-only deps for the Render backend
├── render.yaml                 Render blueprint (API + Blender demo, free plan)
├── run.sh
└── vercel.json                 One-click Vercel config (root directory = repo root)
```

Large local assets (`*.blend`, `*.mp4`, `render/`, `Items/`, `*.pt`, `*.zip`)
are git-ignored. Regenerate them locally with the scripts in `blender/` and
`backend/`.

## Quick start (local, full feature set)

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

# 1. Backend API + built frontend on http://127.0.0.1:8000
./run.sh

# 2. Or hot-reload dev mode (backend :8000 + Vite :5173)
./run.sh dev
```

The backend serves Blender frames/telemetry from `render/<mode>/`, runs YOLO +
ByteTrack on `street.mp4` / uploaded clips, and proxies the live phone camera.
Those assets are local-only, so generate them first:

```bash
blender -b -P blender/blender_scene.py -- adaptive
streamlit run streamlit_app/app.py
```

Frontend tests and production build:

```bash
npm --prefix traffic-light-controller test
npm --prefix traffic-light-controller run build
```

## Deploying the frontend to Vercel

1. Push this repo to GitHub.
2. In Vercel, **Add New → Project**, import the repo.
3. Leave the Root Directory as `.` — the root `vercel.json` installs and builds
   `traffic-light-controller` and publishes `traffic-light-controller/dist`.
4. Deploy. No environment variables are required for the static demo.

What works on Vercel with no server:

- **Simulation** — per-lane adaptive signal playground.
- **Browser Vision** — in-browser TF.js `coco-ssd` detection + offline NS/EW controller.
- **Benchmark & what-if playground** — bundled snapshot + browser simulation port.

What needs the Python backend (`backend/backend_server.py`, deploy it on any
host that supports WebSockets, e.g. Render/Railway/Fly):

- **Blender 3D** — rendered frames + `truth.json` telemetry.
- **Uploaded Video / Live Camera** — YOLO11 + ByteTrack WebSocket stream.

If you host the backend elsewhere, set these Vercel environment variables and
redeploy:

- `VITE_API_BASE` — e.g. `https://your-backend.example.com`
- `VITE_WS_BASE` — optional, defaults to `wss://` derived from `VITE_API_BASE`
  (or use `ws://localhost:8000` for local `vite dev` against a remote backend).

Locally, Vite proxies `/api` and `/ws` to `http://127.0.0.1:8000`, so no env
vars are needed for development.

## Hosting the backend on Render

The repo ships a Render blueprint (`render.yaml`) that runs the API-only build
(`requirements-render.txt`: Starlette, Uvicorn, OpenCV headless, NumPy — no
PyTorch) on Render's free plan. It serves `/api/health`, `/api/benchmark`,
`/api/benchmark/custom`, and the Blender 3D demo from the committed
`data/blender/` WebP frames + `truth.json`.

1. In Render: **New + → Blueprint**, connect `FitseDev/SmartTraffic`, click **Apply**.
   Render reads `render.yaml` and creates `menged-signal-backend`.
2. Wait for the deploy, then open `https://<your-service>.onrender.com/api/health`
   and confirm `"ok": true` and `"blenderAvailable": true`.
3. In Vercel: project → **Settings → Environment Variables**, add
   `VITE_API_BASE = https://<your-service>.onrender.com` (for the Production
   environment). `VITE_WS_BASE` is optional — WebSocket URLs are derived as
   `wss://<host>` automatically.
4. Redeploy the Vercel project so Vite bakes in the new env var.

Notes and limits:

- Render's free instance sleeps after ~15 minutes of inactivity; the first
  request after sleep takes ~30–60 s to wake. Upgrade to a paid instance if
  that is a problem.
- The Render build intentionally omits `ultralytics` / PyTorch. Uploaded-video
  and live-camera YOLO streaming stay local (torch needs far more than the free
  512 MB, and the live phone camera is on your LAN, unreachable from the cloud).
  For those, run the full stack locally with `./run.sh` and `requirements.txt`.
- Uploads and zone edits on Render are ephemeral on the free plan (filesystem
  resets on deploy/sleep).
- If you later want YOLO in the cloud, switch the build to `requirements.txt`,
  include `yolo11n.pt` (or download it at startup) and a sample `street.mp4`
  on a paid instance with 2 GB+ RAM.
