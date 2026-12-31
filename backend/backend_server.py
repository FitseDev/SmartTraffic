"""Unified backend server for Menged Signal + traffic-light-controller React UI.

Serves:
- GET  /api/health
- GET  /api/blender/meta
- GET  /api/blender/frame/{frame_no}
- GET  /api/benchmark
- GET  /api/videos
- POST /api/videos/upload?filename=...   (raw binary body -> uploads/)
- GET  /api/zones/{target}             (street | phone)
- PUT  /api/zones/{target}             (save normalized polygon zones JSON)
- WS   /ws/video?file=...              (YOLO + ByteTrack + twin fixed controller)
- WS   /ws/live?url=...                (YOLO + ByteTrack + camera-loss fallback + twin)
- Static files from traffic-light-controller/dist (when built)

Run:
    python backend/backend_server.py
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import FileResponse, JSONResponse
from starlette.routing import Mount, Route, WebSocketRoute
from starlette.staticfiles import StaticFiles
from starlette.websockets import WebSocket, WebSocketDisconnect
import uvicorn

import controller as ctl_module
from controller import CAPACITY, Controller, PHASES
from simulate import BEST_FIXED, SCENARIOS, run as sim_run

ROOT = Path(__file__).resolve().parent.parent
BLENDER_DIR = ROOT / "data" / "blender"
BLENDER_EXTENSIONS = (
    (".webp", "image/webp"),
    (".png", "image/png"),
    (".jpg", "image/jpeg"),
    (".jpeg", "image/jpeg"),
)
RENDER_DIR = BLENDER_DIR / "adaptive"
TRUTH_PATH = RENDER_DIR / "truth.json"
DEFAULT_VIDEO = "street.mp4"
UPLOADS_DIR = ROOT / "uploads"
WEIGHTS_PATH = ROOT / "yolo11n.pt"
STREET_ZONES_PATH = ROOT / "data" / "street_zones.json"
PHONE_ZONES_PATH = ROOT / "data" / "phone_zones.json"
DIST_DIR = ROOT / "traffic-light-controller" / "dist"
DEFAULT_PHONE_URL = os.environ.get("PHONE_URL", "http://admin:admin@PHONE-IP:8081/video")
ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".avi", ".mkv", ".webm"}
VALID_APPROACHES = ("north", "south", "east", "west")
MAX_UPLOAD_BYTES = 250 * 1024 * 1024  # 250 MB safety cap

# Shared lazy-loaded resources
_model_lock = threading.Lock()
_yolo_model = None
_zones_lock = threading.Lock()
_benchmark_lock = threading.Lock()
_benchmark_cache: list[dict[str, Any]] | None = None
_blender_caches: dict[str, dict[str, Any]] = {}


def get_yolo_model():
    global _yolo_model
    with _model_lock:
        if _yolo_model is None:
            from ultralytics import YOLO

            _yolo_model = YOLO(str(WEIGHTS_PATH))
        return _yolo_model


def load_blender_meta(mode: str = "adaptive", force_reload: bool = False) -> dict[str, Any]:
    clean_mode = "fixed" if str(mode).lower() == "fixed" else "adaptive"
    render_dir = BLENDER_DIR / clean_mode
    truth_path = render_dir / "truth.json"

    if not force_reload and clean_mode in _blender_caches:
        cached = _blender_caches[clean_mode]
        if cached.get("available"):
            return cached

    if not render_dir.is_dir() or not truth_path.exists():
        return {"available": False, "mode": clean_mode, "error": f"Render folder not ready: {render_dir}"}

    with truth_path.open("r", encoding="utf-8") as fh:
        truth_rows = json.load(fh)

    truth_by_frame = {int(row["frame"]): row for row in truth_rows if "frame" in row}
    frame_numbers: list[int] = []
    for ext, _media_type in BLENDER_EXTENSIONS:
        for frame_path in sorted(render_dir.glob(f"*{ext}")):
            try:
                number = int(frame_path.stem)
            except ValueError:
                continue
            if number in truth_by_frame:
                frame_numbers.append(number)
        if frame_numbers:
            break

    if not frame_numbers:
        return {"available": False, "mode": clean_mode, "error": f"No rendered frames match truth.json in {render_dir}"}

    if len(frame_numbers) > 1:
        deltas = [
            truth_by_frame[frame_numbers[i + 1]]["ts"] - truth_by_frame[frame_numbers[i]]["ts"]
            for i in range(len(frame_numbers) - 1)
        ]
        sample_seconds = max(0.05, sum(deltas) / len(deltas))
    else:
        sample_seconds = 0.5

    rows = [truth_by_frame[num] for num in frame_numbers]
    meta = {
        "available": True,
        "mode": clean_mode,
        "source": clean_mode,
        "frameCount": len(frame_numbers),
        "frameNumbers": frame_numbers,
        "sampleSeconds": sample_seconds,
        "bboxResolution": rows[0].get("bbox_resolution", [1280, 720]) if rows else [1280, 720],
        "rows": rows,
    }
    _blender_caches[clean_mode] = meta
    return meta


def compute_benchmark() -> list[dict[str, Any]]:
    global _benchmark_cache
    with _benchmark_lock:
        if _benchmark_cache is not None:
            return _benchmark_cache

        old_fixed = ctl_module.FIXED_GREEN
        result: list[dict[str, Any]] = []
        try:
            for scenario, rates in SCENARIOS.items():
                ctl_module.FIXED_GREEN = BEST_FIXED[scenario]
                fixed_runs = [sim_run(rates, False, seed) for seed in range(30)]
                adaptive_runs = [sim_run(rates, True, seed) for seed in range(30)]
                fixed_avg = sum(item[0] for item in fixed_runs) / len(fixed_runs)
                adaptive_avg = sum(item[0] for item in adaptive_runs) / len(adaptive_runs)
                fixed_worst = sum(item[1] for item in fixed_runs) / len(fixed_runs)
                adaptive_worst = sum(item[1] for item in adaptive_runs) / len(adaptive_runs)
                change_pct = (adaptive_avg / fixed_avg - 1.0) * 100.0 if fixed_avg else 0.0
                result.append(
                    {
                        "scenario": scenario,
                        "bestFixedGreen": BEST_FIXED[scenario],
                        "fixedAvgWait": round(fixed_avg, 1),
                        "adaptiveAvgWait": round(adaptive_avg, 1),
                        "avgWaitChangePct": round(change_pct, 1),
                        "fixedWorstWait": round(fixed_worst, 1),
                        "adaptiveWorstWait": round(adaptive_worst, 1),
                    }
                )
        finally:
            ctl_module.FIXED_GREEN = old_fixed

        _benchmark_cache = result
        return result


def compute_custom_benchmark(
    rates: dict[str, float], fixed_green: float = 20.0, seeds: int = 15
) -> dict[str, Any]:
    safe_rates = {
        a: max(0.01, min(0.8, float(rates.get(a, 0.15))))
        for a in VALID_APPROACHES
    }
    safe_fixed = max(8.0, min(45.0, float(fixed_green)))
    safe_seeds = max(5, min(30, int(seeds)))

    with _benchmark_lock:
        old_fixed = ctl_module.FIXED_GREEN
        try:
            ctl_module.FIXED_GREEN = safe_fixed
            fixed_runs = [sim_run(safe_rates, False, seed) for seed in range(safe_seeds)]
            adaptive_runs = [sim_run(safe_rates, True, seed) for seed in range(safe_seeds)]
            fixed_avg = sum(item[0] for item in fixed_runs) / len(fixed_runs)
            adaptive_avg = sum(item[0] for item in adaptive_runs) / len(adaptive_runs)
            fixed_worst = sum(item[1] for item in fixed_runs) / len(fixed_runs)
            adaptive_worst = sum(item[1] for item in adaptive_runs) / len(adaptive_runs)
            change_pct = (adaptive_avg / fixed_avg - 1.0) * 100.0 if fixed_avg else 0.0
            return {
                "rates": safe_rates,
                "fixedGreen": safe_fixed,
                "seeds": safe_seeds,
                "fixedAvgWait": round(fixed_avg, 1),
                "adaptiveAvgWait": round(adaptive_avg, 1),
                "avgWaitChangePct": round(change_pct, 1),
                "fixedWorstWait": round(fixed_worst, 1),
                "adaptiveWorstWait": round(adaptive_worst, 1),
            }
        finally:
            ctl_module.FIXED_GREEN = old_fixed


def zones_path_for(target: str) -> Path | None:
    if target == "street":
        return STREET_ZONES_PATH
    if target == "phone":
        return PHONE_ZONES_PATH
    return None


def load_zones(path: Path) -> dict[str, list[list[float]]]:
    with _zones_lock:
        if not path.exists():
            return {}
        try:
            with path.open("r", encoding="utf-8") as fh:
                data = json.load(fh)
            return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}


def save_zones(path: Path, raw_zones: dict[str, Any]) -> dict[str, list[list[float]]]:
    cleaned: dict[str, list[list[float]]] = {}
    for key, pts in raw_zones.items():
        approach = str(key).lower().strip()
        if approach not in VALID_APPROACHES:
            continue
        if not isinstance(pts, list) or len(pts) < 3:
            raise ValueError(f"Zone '{approach}' must have at least 3 polygon points.")
        poly: list[list[float]] = []
        for pt in pts:
            if not isinstance(pt, (list, tuple)) or len(pt) != 2:
                raise ValueError(f"Invalid coordinate in zone '{approach}'.")
            x = max(0.0, min(1.0, float(pt[0])))
            y = max(0.0, min(1.0, float(pt[1])))
            poly.append([round(x, 4), round(y, 4)])
        cleaned[approach] = poly

    with _zones_lock:
        with path.open("w", encoding="utf-8") as fh:
            json.dump(cleaned, fh, indent=2)
    return cleaned


def list_videos() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for base, prefix in ((ROOT, ""), (UPLOADS_DIR, "uploads/")):
        if not base.is_dir():
            continue
        for entry in sorted(base.iterdir()):
            if not entry.is_file() or entry.suffix.lower() not in ALLOWED_VIDEO_EXTS:
                continue
            stat = entry.stat()
            items.append(
                {
                    "id": f"{prefix}{entry.name}",
                    "name": entry.name,
                    "uploaded": bool(prefix),
                    "sizeMb": round(stat.st_size / (1024 * 1024), 2),
                }
            )
    items.sort(key=lambda item: (item["id"] != DEFAULT_VIDEO, item["uploaded"], item["name"].lower()))
    return items


def resolve_video_path(video_id: str | None) -> Path | None:
    if not video_id:
        candidate = ROOT / DEFAULT_VIDEO
        return candidate if candidate.exists() else None
    clean = video_id.strip().lstrip("/")
    if ".." in Path(clean).parts:
        return None
    if clean.startswith("uploads/"):
        candidate = (UPLOADS_DIR / clean[len("uploads/"):]).resolve()
        if candidate.parent != UPLOADS_DIR.resolve():
            return None
    else:
        candidate = (ROOT / clean).resolve()
        if candidate.parent != ROOT.resolve():
            return None
    if candidate.exists() and candidate.is_file() and candidate.suffix.lower() in ALLOWED_VIDEO_EXTS:
        return candidate
    return None


def sanitize_filename(name: str) -> str:
    stem = Path(name).stem
    ext = Path(name).suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTS:
        ext = ".mp4"
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._-") or "uploaded_clip"
    return f"{stem}{ext}"


class TwinTracker:
    """Tracks a shadow fixed-time controller alongside the active adaptive controller."""

    def __init__(self):
        self.fixed = Controller(adaptive=False)
        self.adaptive_switches = 0
        self.fixed_switches = 0
        self._last_adaptive_phase = "NS"
        self._last_fixed_phase = self.fixed.phase
        self.adaptive_green_by_phase = {"NS": 0.0, "EW": 0.0}
        self.fixed_green_by_phase = {"NS": 0.0, "EW": 0.0}

    def update(self, adaptive_ctl: Controller, dt: float, queues: dict[str, int] | None):
        self.fixed.tick(dt, queues)
        if adaptive_ctl.phase != self._last_adaptive_phase:
            self.adaptive_switches += 1
            self._last_adaptive_phase = adaptive_ctl.phase
        if self.fixed.phase != self._last_fixed_phase:
            self.fixed_switches += 1
            self._last_fixed_phase = self.fixed.phase
        if adaptive_ctl.state == "GREEN":
            self.adaptive_green_by_phase[adaptive_ctl.phase] += dt
        if self.fixed.state == "GREEN":
            self.fixed_green_by_phase[self.fixed.phase] += dt

    def serialize(self, adaptive_ctl: Controller) -> dict[str, Any]:
        fixed_target = (
            self.fixed.target
            if self.fixed.state == "GREEN"
            else {"YELLOW": 3.0, "ALL_RED": 2.0}.get(self.fixed.state, 2.0)
        )
        return {
            "fixedPhase": self.fixed.phase,
            "fixedState": self.fixed.state,
            "fixedElapsed": round(self.fixed.elapsed, 1),
            "fixedTarget": round(fixed_target, 1),
            "fixedRemaining": round(max(0.0, fixed_target - self.fixed.elapsed), 1),
            "fixedReason": self.fixed.last_reason,
            "diverged": (
                self.fixed.phase != adaptive_ctl.phase or self.fixed.state != adaptive_ctl.state
            ),
            "adaptiveSwitches": self.adaptive_switches,
            "fixedSwitches": self.fixed_switches,
            "adaptiveGreenNs": round(self.adaptive_green_by_phase["NS"], 1),
            "adaptiveGreenEw": round(self.adaptive_green_by_phase["EW"], 1),
            "fixedGreenNs": round(self.fixed_green_by_phase["NS"], 1),
            "fixedGreenEw": round(self.fixed_green_by_phase["EW"], 1),
        }


def serialize_signal(
    ctl: Controller,
    queues: dict[str, int],
    waits: dict[str, float],
    twin: TwinTracker | None = None,
) -> dict[str, Any]:
    target = ctl.target if ctl.state == "GREEN" else {"YELLOW": 3.0, "ALL_RED": 2.0}.get(ctl.state, 2.0)
    remaining = max(0.0, target - ctl.elapsed)
    payload: dict[str, Any] = {
        "phase": ctl.phase,
        "state": ctl.state,
        "elapsed": round(ctl.elapsed, 2),
        "target": round(target, 2),
        "remaining": round(remaining, 2),
        "decision": ctl.last_reason,
        "pendingPriority": ctl.pending_priority,
        "phase_pressure": ctl.last_pressure,
        "wait_age": {k: round(v, 1) for k, v in ctl.wait_age.items()},
        "queues": {
            "north": int(queues.get("north", 0)),
            "south": int(queues.get("south", 0)),
            "east": int(queues.get("east", 0)),
            "west": int(queues.get("west", 0)),
        },
        "waits": {k: round(float(v), 1) for k, v in waits.items()},
        "capacity": CAPACITY,
    }
    if twin is not None:
        payload["twin"] = twin.serialize(ctl)
    return payload


def encode_jpeg_b64(frame: np.ndarray, quality: int = 72, max_width: int = 960) -> str:
    h, w = frame.shape[:2]
    if w > max_width:
        scale = max_width / float(w)
        frame = cv2.resize(frame, (max_width, int(h * scale)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), quality])
    if not ok:
        return ""
    return base64.b64encode(buf.tobytes()).decode("ascii")


def analyze_frame(
    frame: np.ndarray,
    model,
    zones: dict[str, list[list[float]]],
    history: dict[int, list[tuple[float, tuple[float, float]]]],
    waiting: dict[int, float],
    t: float,
    imgsz: int = 640,
) -> tuple[np.ndarray, dict[str, int], dict[str, float]]:
    h, w = frame.shape[:2]
    polys = {a: (np.array(p) * [w, h]).astype(np.int32) for a, p in zones.items()}
    result = model.track(
        frame,
        persist=True,
        tracker="bytetrack.yaml",
        classes=[2, 3, 5, 7],
        imgsz=imgsz,
        conf=0.3,
        verbose=False,
    )[0]
    view = result.plot(line_width=2, labels=False)

    queues = {a: 0 for a in zones}
    waits = {a: 0.0 for a in zones}
    if result.boxes.id is not None:
        for tid, (x1, y1, x2, y2) in zip(
            result.boxes.id.int().tolist(),
            result.boxes.xyxy.tolist(),
        ):
            center = ((x1 + x2) / 2.0, (y1 + y2) / 2.0)
            past = history.setdefault(tid, [])
            past.append((t, center))
            while len(past) > 2 and t - past[1][0] >= 1.0:
                past.pop(0)
            span = t - past[0][0]
            still = (
                span >= 0.5
                and np.hypot(center[0] - past[0][1][0], center[1] - past[0][1][1]) / span
                < 0.01 * w
            )
            zone = next(
                (a for a, poly in polys.items() if cv2.pointPolygonTest(poly, center, False) >= 0),
                None,
            )
            if still and zone:
                queues[zone] += 1
                waits[zone] = max(waits[zone], t - waiting.setdefault(tid, t))
            else:
                waiting.pop(tid, None)

    for approach, poly in polys.items():
        cv2.polylines(view, [poly], True, (34, 197, 94), 2)
        cx, cy = poly.mean(axis=0).astype(int).tolist()
        label = approach.upper()
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.7, 2)
        cv2.rectangle(view, (cx - 6, cy - th - 6), (cx + tw + 6, cy + 6), (17, 24, 39), -1)
        cv2.putText(view, label, (cx, cy), cv2.FONT_HERSHEY_SIMPLEX, 0.7, (255, 255, 255), 2, cv2.LINE_AA)

    return view, queues, waits


class LatestFrameReader:
    """Background reader keeping only the freshest frame from an IP camera."""

    def __init__(self, url: str):
        self.url = url
        self.cap = cv2.VideoCapture(url)
        self.frame: np.ndarray | None = None
        self.n = 0
        self.stopped = False
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def _loop(self):
        while not self.stopped:
            ok, frame = self.cap.read()
            if ok:
                self.frame = frame
                self.n += 1
            else:
                self.cap.release()
                if self.stopped:
                    break
                time.sleep(1.0)
                if not self.stopped:
                    self.cap = cv2.VideoCapture(self.url)

    def stop(self):
        self.stopped = True
        try:
            self.cap.release()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# HTTP Handlers
# ---------------------------------------------------------------------------
async def api_health(_request):
    blender = load_blender_meta()
    videos = list_videos()
    return JSONResponse(
        {
            "ok": True,
            "blenderAvailable": bool(blender.get("available")),
            "blenderFrames": blender.get("frameCount", 0),
            "videoAvailable": bool(videos),
            "videoCount": len(videos),
            "weightsAvailable": WEIGHTS_PATH.exists(),
            "streetZonesAvailable": STREET_ZONES_PATH.exists(),
            "phoneZonesAvailable": PHONE_ZONES_PATH.exists(),
            "defaultPhoneUrl": DEFAULT_PHONE_URL,
            "distAvailable": (DIST_DIR / "index.html").exists(),
        }
    )


async def api_blender_modes(_request):
    adaptive = await asyncio.to_thread(load_blender_meta, "adaptive")
    fixed = await asyncio.to_thread(load_blender_meta, "fixed")
    return JSONResponse(
        {
            "adaptive": {
                "available": bool(adaptive.get("available")),
                "frameCount": adaptive.get("frameCount", 0),
                "sampleSeconds": adaptive.get("sampleSeconds", 0.5),
            },
            "fixed": {
                "available": bool(fixed.get("available")),
                "frameCount": fixed.get("frameCount", 0),
                "sampleSeconds": fixed.get("sampleSeconds", 0.5),
            },
        }
    )


async def api_blender_meta(request):
    mode = request.query_params.get("mode", "adaptive")
    meta = await asyncio.to_thread(load_blender_meta, mode)
    if not meta.get("available"):
        return JSONResponse(meta, status_code=404)
    return JSONResponse(meta)


async def api_blender_frame(request):
    try:
        frame_no = int(request.path_params["frame_no"])
    except (KeyError, ValueError):
        return JSONResponse({"error": "Invalid frame number"}, status_code=400)

    mode = "fixed" if request.query_params.get("mode", "adaptive").lower() == "fixed" else "adaptive"
    for ext, media_type in BLENDER_EXTENSIONS:
        image_path = BLENDER_DIR / mode / f"{frame_no:05d}{ext}"
        if image_path.exists():
            return FileResponse(
                str(image_path),
                media_type=media_type,
                headers={"Cache-Control": "public, max-age=86400"},
            )
    return JSONResponse({"error": f"Frame {frame_no} not found for mode {mode}"}, status_code=404)


async def api_benchmark(_request):
    rows = await asyncio.to_thread(compute_benchmark)
    return JSONResponse(
        {
            "note": "Closed-loop queue simulation (15 min per run, mean of 30 seeds per scenario). Not measured from the video feeds.",
            "scenarios": rows,
        }
    )


async def api_benchmark_custom(request):
    try:
        body = await request.json()
        rates = body.get("rates", body)
        fixed_green = body.get("fixedGreen", 20.0)
        seeds = body.get("seeds", 15)
        result = await asyncio.to_thread(compute_custom_benchmark, rates, fixed_green, seeds)
    except Exception as exc:
        return JSONResponse({"error": f"Could not run custom benchmark: {exc}"}, status_code=400)
    return JSONResponse(result)


async def api_videos(_request):
    return JSONResponse({"default": DEFAULT_VIDEO, "videos": list_videos()})


async def api_upload_video(request):
    filename = sanitize_filename(request.query_params.get("filename", "uploaded_clip.mp4"))
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    target = (UPLOADS_DIR / filename).resolve()
    if target.parent != UPLOADS_DIR.resolve():
        return JSONResponse({"error": "Invalid filename."}, status_code=400)

    total = 0
    try:
        with target.open("wb") as fh:
            async for chunk in request.stream():
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    fh.close()
                    target.unlink(missing_ok=True)
                    return JSONResponse({"error": "File exceeds 250 MB upload limit."}, status_code=413)
                fh.write(chunk)
    except Exception as exc:
        target.unlink(missing_ok=True)
        return JSONResponse({"error": f"Upload failed: {exc}"}, status_code=500)

    if total == 0:
        target.unlink(missing_ok=True)
        return JSONResponse({"error": "Empty upload payload."}, status_code=400)

    return JSONResponse(
        {
            "ok": True,
            "video": {
                "id": f"uploads/{target.name}",
                "name": target.name,
                "uploaded": True,
                "sizeMb": round(total / (1024 * 1024), 2),
            },
        }
    )


async def api_get_zones(request):
    target = request.path_params.get("target", "")
    path = zones_path_for(target)
    if path is None:
        return JSONResponse({"error": "Unknown zone target."}, status_code=404)
    return JSONResponse({"target": target, "zones": load_zones(path)})


async def api_put_zones(request):
    target = request.path_params.get("target", "")
    path = zones_path_for(target)
    if path is None:
        return JSONResponse({"error": "Unknown zone target."}, status_code=404)
    try:
        payload = await request.json()
        raw_zones = payload.get("zones", payload)
        if not isinstance(raw_zones, dict):
            return JSONResponse({"error": "Body must be a JSON object of zones."}, status_code=400)
        saved = save_zones(path, raw_zones)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"Could not save zones: {exc}"}, status_code=500)
    return JSONResponse({"ok": True, "target": target, "zones": saved})


# ---------------------------------------------------------------------------
# WebSocket Handlers
# ---------------------------------------------------------------------------
async def ws_video(websocket: WebSocket):
    await websocket.accept()
    video_id = websocket.query_params.get("file", DEFAULT_VIDEO)
    video_path = resolve_video_path(video_id)
    if video_path is None or not WEIGHTS_PATH.exists():
        await websocket.send_json(
            {"type": "error", "message": f"Video '{video_id}' or yolo11n.pt is missing on the server."}
        )
        await websocket.close()
        return

    zones = load_zones(STREET_ZONES_PATH)
    paused = False
    restart_requested = False
    emergency_queue: list[str] = []
    closed = False

    async def recv_controls():
        nonlocal paused, restart_requested, closed, zones
        try:
            while True:
                msg = await websocket.receive_json()
                action = msg.get("action")
                if action == "pause":
                    paused = True
                elif action == "resume":
                    paused = False
                elif action == "restart":
                    restart_requested = True
                    paused = False
                elif action == "reload_zones":
                    zones = load_zones(STREET_ZONES_PATH)
                elif action == "emergency":
                    phase = str(msg.get("phase", "")).upper()
                    if phase in PHASES:
                        emergency_queue.append(phase)
        except (WebSocketDisconnect, Exception):
            closed = True

    ctrl_task = asyncio.create_task(recv_controls())
    try:
        await websocket.send_json(
            {"type": "status", "status": "loading", "message": f"Loading YOLO11 for {video_path.name}…"}
        )
        model = await asyncio.to_thread(get_yolo_model)

        cap = cv2.VideoCapture(str(video_path))
        fps = cap.get(cv2.CAP_PROP_FPS) or 10.0
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        skip = max(1, round(fps / 5.0))
        ctl = Controller(adaptive=True)
        twin = TwinTracker()
        history: dict[int, list[tuple[float, tuple[float, float]]]] = {}
        waiting: dict[int, float] = {}
        t = last_t = 0.0
        frame_no = 0
        start = time.time()

        await websocket.send_json(
            {
                "type": "status",
                "status": "running",
                "zones": list(zones.keys()),
                "zonePolys": zones,
                "source": video_path.name,
                "totalFrames": total_frames,
            }
        )

        while not closed:
            if restart_requested:
                restart_requested = False
                cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
                ctl = Controller(adaptive=True)
                twin = TwinTracker()
                history.clear()
                waiting.clear()
                t = last_t = 0.0
                frame_no = 0
                start = time.time()

            if paused:
                await asyncio.sleep(0.1)
                continue

            for _ in range(skip - 1):
                cap.grab()
            ok, frame = cap.read()
            if not ok:
                await websocket.send_json(
                    {"type": "ended", "message": "Video finished. Press Restart to replay."}
                )
                paused = True
                continue

            frame_no += skip
            t = frame_no / fps
            while emergency_queue:
                ctl.trigger_emergency(emergency_queue.pop(0))
            view, queues, waits = await asyncio.to_thread(
                analyze_frame, frame, model, zones, history, waiting, t, 640
            )
            dt = min(max(0.0, t - last_t), 1.0)
            last_t = t
            q_input = {a: queues.get(a, 0) for a in PHASES["NS"] + PHASES["EW"]}
            ctl.tick(dt, q_input)
            twin.update(ctl, dt, q_input)
            proc_fps = frame_no / max(time.time() - start, 0.1)
            image_b64 = await asyncio.to_thread(encode_jpeg_b64, view)

            await websocket.send_json(
                {
                    "type": "frame",
                    "image": image_b64,
                    "t": round(t, 1),
                    "frameNo": frame_no,
                    "totalFrames": total_frames,
                    "fps": round(proc_fps, 1),
                    "cameraLost": False,
                    "zones": list(zones.keys()),
                    "signal": serialize_signal(ctl, queues, waits, twin),
                }
            )
            await asyncio.sleep(0.04)

        cap.release()
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        ctrl_task.cancel()


async def ws_live(websocket: WebSocket):
    await websocket.accept()
    url = websocket.query_params.get("url", DEFAULT_PHONE_URL).strip()
    if not url or not url.startswith(("http://", "https://", "rtsp://")):
        await websocket.send_json(
            {"type": "error", "message": "Please enter a valid http://, https://, or rtsp:// camera URL."}
        )
        await websocket.close()
        return

    if not WEIGHTS_PATH.exists():
        await websocket.send_json({"type": "error", "message": "yolo11n.pt is missing on the server."})
        await websocket.close()
        return

    zones = load_zones(PHONE_ZONES_PATH)
    emergency_queue: list[str] = []
    closed = False

    async def recv_controls():
        nonlocal closed, zones
        try:
            while True:
                msg = await websocket.receive_json()
                action = msg.get("action")
                if action == "reload_zones":
                    zones = load_zones(PHONE_ZONES_PATH)
                elif action == "emergency":
                    phase = str(msg.get("phase", "")).upper()
                    if phase in PHASES:
                        emergency_queue.append(phase)
        except (WebSocketDisconnect, Exception):
            closed = True

    ctrl_task = asyncio.create_task(recv_controls())
    reader: LatestFrameReader | None = None
    try:
        await websocket.send_json({"type": "status", "status": "loading", "message": "Connecting & loading YOLO11…"})
        model = await asyncio.to_thread(get_yolo_model)
        reader = LatestFrameReader(url)
        ctl = Controller(adaptive=True)
        twin = TwinTracker()
        history: dict[int, list[tuple[float, tuple[float, float]]]] = {}
        waiting: dict[int, float] = {}
        seen = 0
        start = time.time()
        last_t = 0.0
        previous = None
        changed_at = 0.0

        await websocket.send_json(
            {
                "type": "status",
                "status": "running",
                "zones": list(zones.keys()),
                "zonePolys": zones,
                "source": url,
            }
        )

        while not closed:
            deadline = time.time() + 1.0
            while reader.n == seen and time.time() < deadline and not closed:
                await asyncio.sleep(0.02)
            if closed:
                break

            ok = reader.n != seen and reader.frame is not None
            frame = reader.frame
            seen = reader.n
            t = time.time() - start

            if ok and (previous is None or not np.array_equal(frame, previous)):
                previous = frame
                changed_at = t
            camera_ok = ok and (t - changed_at < 2.0) and float(frame.std()) > 10.0

            dt = min(max(0.0, t - last_t), 1.0)
            last_t = t
            while emergency_queue:
                ctl.trigger_emergency(emergency_queue.pop(0))

            if not camera_ok:
                ctl.tick(dt, None)
                twin.update(ctl, dt, None)
                await websocket.send_json(
                    {
                        "type": "frame",
                        "image": "",
                        "t": round(t, 1),
                        "fps": 0.0,
                        "cameraLost": True,
                        "zones": list(zones.keys()),
                        "signal": serialize_signal(ctl, {}, {}, twin),
                    }
                )
                continue

            view, queues, waits = await asyncio.to_thread(
                analyze_frame, frame, model, zones, history, waiting, t, 640
            )
            q_input = {a: queues.get(a, 0) for a in PHASES["NS"] + PHASES["EW"]}
            ctl.tick(dt, q_input)
            twin.update(ctl, dt, q_input)
            image_b64 = await asyncio.to_thread(encode_jpeg_b64, view)

            await websocket.send_json(
                {
                    "type": "frame",
                    "image": image_b64,
                    "t": round(t, 1),
                    "fps": round(seen / max(t, 0.1), 1),
                    "cameraLost": False,
                    "zones": list(zones.keys()),
                    "signal": serialize_signal(ctl, queues, waits, twin),
                }
            )
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        ctrl_task.cancel()
        if reader is not None:
            reader.stop()


routes = [
    Route("/api/health", api_health),
    Route("/api/blender/modes", api_blender_modes),
    Route("/api/blender/meta", api_blender_meta),
    Route("/api/blender/frame/{frame_no:int}", api_blender_frame),
    Route("/api/benchmark", api_benchmark),
    Route("/api/benchmark/custom", api_benchmark_custom, methods=["POST"]),
    Route("/api/videos", api_videos),
    Route("/api/videos/upload", api_upload_video, methods=["POST"]),
    Route("/api/zones/{target}", api_get_zones, methods=["GET"]),
    Route("/api/zones/{target}", api_put_zones, methods=["PUT"]),
    WebSocketRoute("/ws/video", ws_video),
    WebSocketRoute("/ws/live", ws_live),
]

if DIST_DIR.is_dir() and (DIST_DIR / "index.html").exists():
    routes.append(Mount("/", StaticFiles(directory=str(DIST_DIR), html=True), name="static"))

app = Starlette(
    debug=False,
    routes=routes,
    middleware=[
        Middleware(
            CORSMiddleware,
            allow_origins=["*"],
            allow_methods=["*"],
            allow_headers=["*"],
        )
    ],
)

if __name__ == "__main__":
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8000"))
    print(f"Menged Signal backend listening on http://{host}:{port}")
    uvicorn.run(app, host=host, port=port, log_level="info")
