"""Live iPhone camera demonstration page."""
import os
import runpy
import sys
from pathlib import Path

import streamlit as st

ROOT = Path(__file__).resolve().parents[2]
WEIGHTS = ROOT / "yolo11n.pt"
ZONES = ROOT / "data" / "phone_zones.json"

DEFAULT_URL = os.environ.get("PHONE_URL", "http://admin:admin@PHONE-IP:8081/video")

if "live_url" not in st.session_state:
    st.markdown("## Live iPhone Camera")
    st.caption("Start IP Camera Lite on the iPhone (MJPEG server on port 8081), join the same "
               "Wi-Fi network, then enter the phone's address below.")
    url = st.text_input("Phone camera URL", value=DEFAULT_URL)
    st.code(f"python backend/set_zones.py {url} north east", language="bash")
    if st.button("Connect to live camera", type="primary", use_container_width=True):
        st.session_state.live_url = url
        st.rerun()
    st.stop()

st.sidebar.button(
    "Change camera URL",
    on_click=lambda: st.session_state.pop("live_url", None),
    use_container_width=True,
)

sys.path.insert(0, str(ROOT / "backend"))
sys.argv = [str(ROOT / "backend" / "dashboard.py"), st.session_state.live_url, str(WEIGHTS), str(ZONES)]
runpy.run_path(str(ROOT / "backend" / "dashboard.py"), run_name="__main__")
