"""Menged Signal landing page: choose one of three demonstrations."""
import streamlit as st

st.set_page_config(page_title="Menged Signal", layout="wide", initial_sidebar_state="collapsed")

st.markdown(
    """
    <style>
      .block-container {max-width: 1180px; padding-top: 3.2rem;}
      .hero-kicker {font-size: .8rem; letter-spacing: .18em; color: #8b98a8; font-weight: 700;}
      .hero-title {font-size: 3.4rem; font-weight: 800; line-height: 1.05; margin: .3rem 0 .8rem;}
      .hero-sub {color: #9aa4b2; font-size: 1.08rem; max-width: 760px; line-height: 1.55;}
      .mode-card {
        background: rgba(120,130,145,.08); border: 1px solid rgba(128,138,150,.18);
        border-radius: 16px; padding: 22px 22px 8px; min-height: 245px;
      }
      .mode-name {font-size: 1.28rem; font-weight: 700; margin-bottom: .35rem;}
      .mode-copy {color: #9aa4b2; font-size: .92rem; line-height: 1.5; min-height: 96px;}
      div[data-testid="stButton"] > button {width: 100%; border-radius: 10px; font-weight: 700;}
    </style>
    """,
    unsafe_allow_html=True,
)

st.markdown('<div class="hero-kicker">SMART INTERSECTION CONTROL</div>', unsafe_allow_html=True)
st.markdown('<div class="hero-title">MENGED SIGNAL</div>', unsafe_allow_html=True)
st.markdown(
    '<div class="hero-sub">An adaptive traffic-signal dashboard that reads vehicle queues '
    'from a realistic Blender intersection simulation, an uploaded street video, or a live '
    'phone camera. Choose a demonstration below.</div>',
    unsafe_allow_html=True,
)
st.write("")

cols = st.columns(3, gap="large")
modes = [
    (
        "Blender Demonstration",
        "Watch the smart controller run a realistic simulated intersection with baked "
        "vehicle models, live queue estimates, and signal phases driven by simulation telemetry.",
        "Open Blender demonstration",
        "pages/1_Blender_Demo.py",
    ),
    (
        "Uploaded Video Demonstration",
        "Run YOLO tracking on the uploaded street clip. The dashboard detects stopped vehicles "
        "inside the approach zones and adapts the signal timing from the observed queues.",
        "Open video demonstration",
        "pages/2_Uploaded_Video.py",
    ),
    (
        "Live Camera Demonstration",
        "Connect to an iPhone IP-camera stream, detect vehicles in real time, and let the "
        "controller adapt to live queues. Falls back to fixed timing if the camera drops out.",
        "Open live camera demonstration",
        "pages/3_Live_Camera.py",
    ),
]

for col, (name, copy, button, page) in zip(cols, modes):
    with col:
        st.markdown(
            f'<div class="mode-card"><div class="mode-name">{name}</div>'
            f'<div class="mode-copy">{copy}</div></div>',
            unsafe_allow_html=True,
        )
        if st.button(button, key=page, use_container_width=True):
            st.switch_page(page)

st.write("")
st.caption("Uploaded-video and live modes use YOLO detection plus zone-based queue estimation. "
           "The Blender mode uses simulation telemetry directly.")
