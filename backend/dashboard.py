"""streamlit run backend/dashboard.py -- adaptive.mp4 runs/sim/weights/best.pt data/zones.json
   streamlit run backend/dashboard.py -- http://PHONE-IP:8080/video yolo11n.pt data/phone_zones.json"""
import sys, json, time, threading
import cv2, numpy as np, streamlit as st
from ultralytics import YOLO
import controller
from controller import Controller, PHASES, CAPACITY
from simulate import run, SCENARIOS, BEST_FIXED

source, weights, zone_file = (sys.argv[1:] + ["adaptive.mp4", "runs/sim/weights/best.pt", "zones.json"][len(sys.argv)-1:])[:3]
live = source.startswith("http")
st.set_page_config(page_title="Menged Signal", layout="wide")
st.markdown(f"## MENGED SIGNAL · {'PHONE CAMERA' if live else 'UPLOADED VIDEO'}")

@st.cache_data
def compare(name):
    out = {}
    controller.FIXED_GREEN = BEST_FIXED[name]
    for adaptive in (False, True):
        runs = [run(SCENARIOS[name], adaptive, s) for s in range(30)]
        out[adaptive] = [sum(x) / len(x) for x in zip(*runs)]
    return out

left, right = st.columns([3, 1])
video, status = left.empty(), left.empty()
signal, bars = right.empty(), right.empty()

st.divider()
st.markdown("#### Adaptive vs best-tuned fixed signal (queue simulation, not this video)")
for col, name in zip(st.columns(len(SCENARIOS)), SCENARIOS):
    r = compare(name)
    controller.FIXED_GREEN = 20.0       # timing used if the camera fails
    col.metric(f"{name}: average wait", f"{r[True][0]:.1f} s",
               f"{(r[True][0] / r[False][0] - 1) * 100:+.0f}% vs {r[False][0]:.1f} s", delta_color="inverse")

class Latest:
    """Keeps only the newest phone frame so the picture doesn't lag behind."""
    def __init__(self, url):
        self.url, self.cap, self.frame, self.n = url, cv2.VideoCapture(url), None, 0
        threading.Thread(target=self._loop, daemon=True).start()

    def _loop(self):
        url = self.url
        while True:
            ok, f = self.cap.read()
            if ok:
                self.frame, self.n = f, self.n + 1
            else:                       # lost the phone: keep trying to reconnect
                self.cap.release()
                time.sleep(1)
                self.cap = cv2.VideoCapture(url)

model = YOLO(weights)
sim_model = weights.endswith("best.pt")
classes = None if sim_model else [2, 3, 5, 7]       # car, motorcycle, bus, truck
imgsz = 640 if sim_model else 1280                  # bigger size finds distant cars
zones = json.load(open(zone_file))
cap = Latest(source) if live else cv2.VideoCapture(source)
fps = 10 if live else cap.get(cv2.CAP_PROP_FPS) or 10
ctl = Controller(adaptive=True)
history, waiting = {}, {}          # track id -> recent positions / time it stopped
t = last_t = 0.0
start, seen, frame_no = time.time(), 0, 0
previous, changed_at = None, 0.0

while True:
    if live:
        deadline = time.time() + 1
        while cap.n == seen and time.time() < deadline:
            time.sleep(.01)
        ok, frame = cap.n != seen, cap.frame
        seen, t = cap.n, time.time() - start
    else:
        skip = max(1, round(fps / 5))     # analyse about 5 frames per second of video
        for _ in range(skip - 1):
            cap.grab()
        ok, frame = cap.read()
        frame_no += skip
        t = frame_no / fps
    if live:
        # no new frame, a frozen picture or a covered lens all count as camera failure
        if ok and (previous is None or not np.array_equal(frame, previous)):
            previous, changed_at = frame, t
        ok = ok and t - changed_at < 2 and frame.std() > 10
    if not ok:
        if not live:
            status.warning("Video ended. Reload the page to restart.")
            break
        ctl.tick(min(t - last_t, 1.0), None)
        last_t = t
        status.error(f"CAMERA LOST: fixed-time mode · {ctl.phase} {ctl.state}")
        signal.empty()
        bars.empty()
        continue
    h, w = frame.shape[:2]
    polys = {a: (np.array(p) * [w, h]).astype(np.int32) for a, p in zones.items()}
    r = model.track(frame, persist=True, tracker="bytetrack.yaml", classes=classes, imgsz=imgsz, conf=.3, verbose=False)[0]
    view = r.plot(line_width=1, labels=False)
    queues, waits = {a: 0 for a in zones}, {a: 0.0 for a in zones}
    if r.boxes.id is not None:
        for tid, (x1, y1, x2, y2) in zip(r.boxes.id.int().tolist(), r.boxes.xyxy.tolist()):
            c = ((x1 + x2) / 2, (y1 + y2) / 2)
            past = history.setdefault(tid, [])
            past.append((t, c))
            while len(past) > 2 and t - past[1][0] >= 1:
                past.pop(0)
            span = t - past[0][0]
            # still = moved less than 1% of the picture width per second
            still = span >= .5 and np.hypot(c[0] - past[0][1][0], c[1] - past[0][1][1]) / span < .01 * w
            zone = next((a for a, p in polys.items() if cv2.pointPolygonTest(p, c, False) >= 0), None)
            if still and zone:
                queues[zone] += 1
                waits[zone] = max(waits[zone], t - waiting.setdefault(tid, t))
            else:
                waiting.pop(tid, None)
    ctl.tick(min(t - last_t, 1.0), {a: queues.get(a, 0) for a in PHASES["NS"] + PHASES["EW"]})
    last_t = t
    for a, p in polys.items():
        cv2.polylines(view, [p], True, (0, 255, 255), 2)
        cv2.putText(view, a.upper(), tuple(p.mean(0).astype(int).tolist()), 0, .8, (0, 255, 255), 2)
    video.image(view, channels="BGR", width="stretch")
    color = {"GREEN": "#22c55e", "YELLOW": "#eab308", "ALL_RED": "#ef4444"}[ctl.state]
    left_s = {"GREEN": ctl.target, "YELLOW": 3, "ALL_RED": 2}[ctl.state] - ctl.elapsed
    clock = f"{left_s:.0f} s" if left_s > 0 else "holding"
    signal.markdown(f"<div style='background:{color};color:black;border-radius:12px;text-align:center;padding:12px'>"
                    f"<div style='font-size:56px;font-weight:700'>{ctl.phase}</div>"
                    f"<div style='font-size:28px'>{ctl.state} · {clock}</div></div>", unsafe_allow_html=True)
    with bars.container():
        for a in zones:
            st.progress(min(1.0, queues[a] / CAPACITY * 3),
                        text=f"**{a.upper()}** · {queues[a]} queued · wait {waits[a]:.0f} s")
    status.caption(f"t = {t:.1f} s · processing {frame_no / max(time.time() - start, .1) if not live else seen / max(t, .1):.0f} frames/s")
