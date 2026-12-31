"""
Menged Signal — Blender simulation dashboard

Run:
    streamlit run blender/dashboard_blender.py -- render/adaptive
    streamlit run blender/dashboard_blender.py -- render/fixed

This dashboard reads the Blender render frames and the matching truth.json written
by blender_scene.py. It does NOT run a second controller or estimate queues from
the rendered video: signal state and queue values come from the actual simulation.
"""
import glob
import json
import os
import sys
from pathlib import Path

import cv2
import streamlit as st

# Streamlit passes arguments after `--` to the script.
args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
SOURCE_DIR = Path(args[0] if args else "render/adaptive").expanduser()

st.set_page_config(
    page_title="Menged Signal | Live Intersection",
    page_icon="🚦",
    layout="wide",
    initial_sidebar_state="expanded",
)

st.markdown(
    """
    <style>
      .block-container {max-width: 1600px; padding-top: 1.15rem; padding-bottom: 2rem;}
      [data-testid="stMetric"] {
        background: rgba(120,130,145,.08);
        border: 1px solid rgba(128,138,150,.18);
        padding: 13px 16px; border-radius: 13px;
      }
      .muted {color: #9aa4b2; font-size: .88rem;}
      .signal-card {border-radius: 14px; padding: 18px; color: #07110b; text-align: center;}
      .signal-phase {font-size: 3rem; font-weight: 800; line-height: 1.05;}
      .signal-state {font-size: 1.05rem; font-weight: 700; letter-spacing: .08em;}
      .section-label {font-size: .78rem; letter-spacing: .12em; color: #9aa4b2; font-weight: 700;}
    </style>
    """,
    unsafe_allow_html=True,
)

def stop_with_message(message: str):
    st.error(message)
    st.info("Generate the Blender preview first, then point this dashboard at its render folder.")
    st.code("SIM_SECONDS=12 STEP=5 blender -b -P blender_scene.py -- adaptive")
    st.stop()

if not SOURCE_DIR.is_dir():
    stop_with_message(f"Render folder not found: `{SOURCE_DIR}`")

truth_path = SOURCE_DIR / "truth.json"
if not truth_path.exists():
    stop_with_message(f"Could not find `{truth_path}`. Re-run blender_scene.py to generate telemetry.")

frame_files = sorted(SOURCE_DIR.glob("*.png"))
if not frame_files:
    stop_with_message(f"No PNG frames found in `{SOURCE_DIR}`.")

try:
    with truth_path.open("r", encoding="utf-8") as fh:
        truth_rows = json.load(fh)
except (OSError, json.JSONDecodeError) as exc:
    stop_with_message(f"Could not read simulation telemetry: {exc}")

truth_by_frame = {int(row["frame"]): row for row in truth_rows if "frame" in row}
frame_numbers = []
for frame_path in frame_files:
    try:
        number = int(frame_path.stem)
    except ValueError:
        continue
    if number in truth_by_frame:
        frame_numbers.append(number)

if not frame_numbers:
    stop_with_message("The rendered PNG frames do not match frame numbers in truth.json.")

mode_name = SOURCE_DIR.name.upper()
st.title("MENGED SIGNAL")
st.caption(f"SMART INTERSECTION CONTROL  /  {mode_name} SIMULATION  /  BLENDER + ADAPTIVE CONTROLLER")

with st.sidebar:
    st.markdown("### Demo controls")
    autoplay = st.checkbox("Play simulation", value=True)
    if st.button("Restart timeline", use_container_width=True):
        st.session_state.frame_index = 0
        st.session_state.pop("manual_frame", None)
    speed = st.select_slider(
        "Playback speed",
        options=[0.25, 0.5, 1.0, 1.5, 2.0],
        value=1.0,
        format_func=lambda value: f"{value:g}×",
    )
    show_boxes = st.checkbox("Show vehicle positions (from simulation)", value=True)
    st.divider()
    st.markdown("### Simulation source")
    st.code(str(SOURCE_DIR), language="text")
    st.caption("Telemetry is read from the Blender simulation's truth.json.")

# Frame interval follows the simulation sample spacing. If STEP=5 at 10 FPS,
# each PNG represents 0.5 simulated seconds.
if len(frame_numbers) > 1:
    sample_frames = [
        truth_by_frame[frame_numbers[i + 1]]["ts"] - truth_by_frame[frame_numbers[i]]["ts"]
        for i in range(len(frame_numbers) - 1)
    ]
    sample_seconds = max(0.05, sum(sample_frames) / len(sample_frames))
else:
    sample_seconds = 0.5
refresh_seconds = max(0.08, sample_seconds / max(float(speed), 0.25))

if "frame_index" not in st.session_state:
    st.session_state.frame_index = 0
st.session_state.frame_index = max(0, min(int(st.session_state.frame_index), len(frame_numbers) - 1))
if "last_autoplay" not in st.session_state:
    st.session_state.last_autoplay = autoplay
elif st.session_state.last_autoplay != autoplay:
    if not autoplay:
        st.session_state.pop("manual_frame", None)
    st.session_state.last_autoplay = autoplay

def render_current_frame():
    if autoplay:
        frame_idx = int(st.session_state.frame_index)
        st.caption("Timeline: automatic playback · pause to scrub the simulation")
    else:
        frame_idx = st.slider(
            "Simulation timeline",
            min_value=0,
            max_value=len(frame_numbers) - 1,
            value=int(st.session_state.frame_index),
            key="manual_frame",
            help="Drag to inspect any rendered simulation frame.",
        )
        st.session_state.frame_index = frame_idx
    frame_no = frame_numbers[frame_idx]
    row = truth_by_frame[frame_no]
    signal = row.get("signal", {})
    queues = signal.get("queues", {})
    approach_order = ("north", "south", "east", "west")
    queue_total = sum(int(queues.get(a, 0)) for a in approach_order)
    active_total = int(row.get("active_vehicles", len(row.get("vehicles", []))))
    visible_total = len(row.get("vehicles", []))
    timestamp = float(row.get("ts", frame_no / 10.0))

    # Load the exact rendered frame paired with this truth.json record.
    image_path = SOURCE_DIR / f"{frame_no:05d}.png"
    frame = cv2.imread(str(image_path))
    if frame is None:
        st.error(f"Could not decode frame: {image_path}")
        return

    if show_boxes:
        for vehicle in row.get("vehicles", []):
            box = vehicle.get("bbox")
            if not box or len(box) != 4:
                continue
            box_w, box_h = row.get("bbox_resolution", [1280, 720])
            scale_x = frame.shape[1] / max(1, float(box_w))
            scale_y = frame.shape[0] / max(1, float(box_h))
            x1, y1, x2, y2 = [
                int(box[0] * scale_x), int(box[1] * scale_y),
                int(box[2] * scale_x), int(box[3] * scale_y)
            ]
            x1, y1 = max(0, x1), max(0, y1)
            x2, y2 = min(frame.shape[1] - 1, x2), min(frame.shape[0] - 1, y2)
            if x2 <= x1 or y2 <= y1:
                continue
            color = (255, 185, 45)  # BGR
            cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
            vehicle_type = vehicle.get("kind", "vehicle").upper()
            label = f'{vehicle.get("approach", "?").upper()}  {vehicle_type} #{vehicle.get("id", "?")}'
            (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, .48, 1)
            top = max(0, y1 - th - 9)
            cv2.rectangle(frame, (x1, top), (min(frame.shape[1]-1, x1+tw+8), y1), color, -1)
            cv2.putText(frame, label, (x1+4, max(12, y1-5)),
                        cv2.FONT_HERSHEY_SIMPLEX, .48, (12, 18, 26), 1, cv2.LINE_AA)

    # Four headline KPIs are all sourced from the selected Blender tick.
    k1, k2, k3, k4 = st.columns(4)
    k1.metric("ACTIVE VEHICLES", active_total)
    k2.metric("QUEUED VEHICLES", queue_total)
    k3.metric("SIGNAL PHASE", signal.get("phase", "—"))
    k4.metric("SIMULATION TIME", f"{timestamp:.1f} s")

    left, right = st.columns([3.2, 1.0], gap="large")
    with left:
        st.markdown('<div class="section-label">LIVE BLENDER INTERSECTION</div>', unsafe_allow_html=True)
        st.image(frame, channels="BGR", width="stretch")
        st.caption(
            f"Frame {frame_no} · {timestamp:.2f} simulated seconds · "
            f"{visible_total} vehicles currently inside the camera view"
        )

    with right:
        phase = signal.get("phase", "NS")
        state = signal.get("state", "RED")
        color = {"GREEN": "#39d98a", "YELLOW": "#f5c451", "ALL_RED": "#ff6b6b"}.get(state, "#ff6b6b")
        elapsed = float(signal.get("elapsed", 0.0))
        target = float(signal.get("target", 0.0))
        remaining = float(signal.get("remaining", max(0.0, target - elapsed)))
        duration_text = f"{remaining:.1f} s remaining" if remaining > 0 else "transition"
        st.markdown(
            f'<div class="signal-card" style="background:{color}">'
            f'<div class="signal-phase">{phase}</div>'
            f'<div class="signal-state">{state}</div>'
            f'<div style="margin-top:8px;font-size:1.05rem">{duration_text}</div>'
            f'</div>',
            unsafe_allow_html=True,
        )
        st.markdown("#### Approach queues")
        max_q = max(5, max([int(queues.get(a, 0)) for a in approach_order] or [5]))
        for approach in approach_order:
            count = int(queues.get(approach, 0))
            st.progress(min(1.0, count / max_q), text=f"{approach.upper()} · {count} queued")

        counts = row.get("approach_counts", {})
        if counts:
            st.markdown("#### Vehicles by approach")
            for approach in approach_order:
                st.caption(f"{approach.title()}: {counts.get(approach, 0)} active")

        if target:
            st.markdown("#### Controller timing")
            st.caption(f"Green target: {target:.1f} s")
            st.caption(f"Phase elapsed: {elapsed:.1f} s")

        decision = signal.get("decision")
        if decision:
            st.markdown("#### Why did the controller choose this?")
            st.info(decision)

        pressure = signal.get("phase_pressure", {})
        if pressure:
            st.markdown("#### Phase pressure")
            p_ns, p_ew = st.columns(2)
            p_ns.metric("NS pressure", f"{float(pressure.get('NS', 0)):.1f}")
            p_ew.metric("EW pressure", f"{float(pressure.get('EW', 0)):.1f}")

        wait_age = signal.get("wait_age", {})
        if wait_age:
            oldest = max((float(v) for v in wait_age.values()), default=0.0)
            st.caption(f"Longest continuously queued approach: {oldest:.1f} s (approach-level estimate)")

        st.caption("Signal, queues and decision explanation are read from the same controller tick that animated this frame.")

    if autoplay and len(frame_numbers) > 1:
        st.session_state.frame_index = (frame_idx + 1) % len(frame_numbers)

st.divider()
st.markdown("### Adaptive vs fixed-time benchmark")
st.caption(
    "Separate queue-simulation benchmark using the same controller.py and identical arrival seeds "
    "for each fixed/adaptive pair. These benchmark numbers are not measurements from the Blender render above."
)

@st.cache_data(show_spinner="Running 30-seed controller benchmark…")
def benchmark():
    import controller
    from simulate import run, SCENARIOS, BEST_FIXED
    result = []
    for scenario, rates in SCENARIOS.items():
        controller.FIXED_GREEN = BEST_FIXED[scenario]
        fixed_runs = [run(rates, False, seed) for seed in range(30)]
        adaptive_runs = [run(rates, True, seed) for seed in range(30)]
        fixed_avg = sum(item[0] for item in fixed_runs) / len(fixed_runs)
        adaptive_avg = sum(item[0] for item in adaptive_runs) / len(adaptive_runs)
        fixed_worst = sum(item[1] for item in fixed_runs) / len(fixed_runs)
        adaptive_worst = sum(item[1] for item in adaptive_runs) / len(adaptive_runs)
        improvement = (1 - adaptive_avg / fixed_avg) * 100 if fixed_avg else 0.0
        result.append({
            "Scenario": scenario,
            "Fixed avg wait (s)": round(fixed_avg, 1),
            "Adaptive avg wait (s)": round(adaptive_avg, 1),
            "Avg wait change": f"{improvement:+.1f}%",
            "Fixed worst wait (s)": round(fixed_worst, 1),
            "Adaptive worst wait (s)": round(adaptive_worst, 1),
        })
    controller.FIXED_GREEN = 20.0
    return result

try:
    results = benchmark()
    st.dataframe(results, hide_index=True, use_container_width=True)
except Exception as exc:
    st.warning(f"Benchmark could not be loaded: {exc}")

# Use Streamlit fragments for non-blocking autoplay, so controls remain usable.
if hasattr(st, "fragment"):
    @st.fragment(run_every=refresh_seconds if autoplay else None)
    def live_panel():
        render_current_frame()
    live_panel()
else:
    st.warning(
        "Your Streamlit version does not support timed fragments. "
        "The timeline slider still works; update Streamlit for autoplay: "
        "`python -m pip install -U streamlit`."
    )
    render_current_frame()
