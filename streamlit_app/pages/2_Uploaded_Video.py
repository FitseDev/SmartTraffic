"""Uploaded-video demonstration page."""
import runpy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VIDEO = ROOT / "street.mp4"
WEIGHTS = ROOT / "yolo11n.pt"
ZONES = ROOT / "data" / "street_zones.json"

if not VIDEO.exists():
    import streamlit as st
    st.error(f"Video not found: `{VIDEO}`")
    st.stop()

sys.path.insert(0, str(ROOT / "backend"))
sys.argv = [str(ROOT / "backend" / "dashboard.py"), str(VIDEO), str(WEIGHTS), str(ZONES)]
runpy.run_path(str(ROOT / "backend" / "dashboard.py"), run_name="__main__")
