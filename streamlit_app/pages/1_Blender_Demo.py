"""Blender simulation demonstration page."""
import runpy
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RENDER_DIR = ROOT / "render" / "adaptive"

if not (RENDER_DIR / "truth.json").exists():
    import streamlit as st
    st.error(f"Render folder not ready: `{RENDER_DIR}`. Generate the Blender preview first.")
    st.stop()

sys.argv = [str(ROOT / "blender" / "dashboard_blender.py"), "--", str(RENDER_DIR)]
runpy.run_path(str(ROOT / "blender" / "dashboard_blender.py"), run_name="__main__")
