# Smart Intersection — Realistic Blender Upgrade

This project preserves the original adaptive/fixed traffic controller and vehicle animation,
while upgrading the Blender scene generator with a more realistic urban environment.

## What changed
- Procedural asphalt and concrete materials with surface variation and bump detail
- Raised sidewalks, curb stones, tile joints and pedestrian zebra crossings
- Tactile pedestrian paving, landscaped planters, trees and flowers
- Streetlights with warm luminous heads
- Modern glass-and-concrete buildings with window mullions and warm interior lights
- Bus shelter and street furniture
- More detailed animated vehicles with body panels, glass, wheels, hubs, headlights and tail lights
- Higher-quality 1920x1080 render settings, AgX color management and improved lighting
- Automatically saves an editable `.blend` file for each simulation mode

## Requirements
- Blender 4.x (Blender 4.2+ recommended)
- The original Python dependencies are only needed for the separate dashboard/training scripts.

## Run on Arch Linux
From this folder:

```bash
blender -b -P blender/blender_scene.py -- adaptive
```

For a quick preview before a full render:

```bash
SIM_SECONDS=12 STEP=5 blender -b -P blender/blender_scene.py -- adaptive
```

For fixed-time control:

```bash
SIM_SECONDS=12 STEP=5 blender -b -P blender/blender_scene.py -- fixed
```

Run it from the repository root; it saves:
- `smart_intersection_adaptive.blend` or `smart_intersection_fixed.blend`
- Rendered frames under `render/adaptive/` or `render/fixed/`
- `truth.json` with the original vehicle ground-truth annotations

For the full 60-second animation, run without `SIM_SECONDS`/`STEP` overrides.
The high-quality 1920x1080 render can be demanding; use the quick-preview command first.

## Crowded traffic preview

The Blender scene now starts with a deterministic rush-hour queue:
- North: 2 bicycles with riders
- South: 3 cars
- West: 5 cars
- East: 1 car

Additional cars arrive throughout the simulation at higher rates. All vehicles,
including bicycles, remain governed by the existing `Controller` signal phases
and queue-based logic. The traffic arrivals are seeded for repeatable previews.


## Hackathon dashboard (Blender telemetry mode)

The original `dashboard.py` remains available for the webcam/video + YOLO workflow.
For the Blender demonstration, use `dashboard_blender.py`. It reads the exact PNG
frames and `truth.json` produced by the same Blender run. It does **not** run a
second controller or infer queues from the pixels.

### 1. Generate a dashboard-ready preview

From this folder:

```bash
SIM_SECONDS=12 STEP=5 blender -b -P blender/blender_scene.py -- adaptive
```

This is a short preview. For a longer demonstration clip, increase `SIM_SECONDS`
after confirming the dashboard works. This saves frames in `render/adaptive/` and
controller telemetry in `render/adaptive/truth.json`. The telemetry includes phase, signal state, target
green duration, elapsed/remaining time, approach queues, and vehicle counts.

For the fixed-time comparison run:

```bash
SIM_SECONDS=12 STEP=5 blender -b -P blender/blender_scene.py -- fixed
```

### 2. Install dashboard dependencies

Use a virtual environment on Arch Linux:

```bash
python -m venv .venv
source .venv/bin/activate
python -m pip install -U pip
python -m pip install "streamlit>=1.37" opencv-python matplotlib
```

Blender itself is installed separately with pacman. The Blender demo dashboard
does not need Ultralytics or YOLO weights.

### 3. Launch the dashboard

```bash
streamlit run dashboard_blender.py -- render/adaptive
```

Open the local URL Streamlit prints (normally `http://localhost:8501`).
The dashboard shows the Blender render, simulation timestamp, live queue counts,
active vehicles, signal phase/state, controller timing, and per-approach queues.
Use the sidebar to pause, scrub, change playback speed, or toggle bounding boxes.

Use `render/fixed` instead of `render/adaptive` to show the fixed-time run.

### Data integrity note

The live panel is sourced from `truth.json`, which is written by the same run of
`blender_scene.py` that creates the images. The separate fixed-vs-adaptive benchmark
at the bottom runs `simulate.py` with identical random seeds per comparison pair;
it is labelled separately and must not be presented as measurements from the
selected Blender clip.


Dashboard dependencies are also listed in `requirements-dashboard.txt`.
