"""Build an MP4 from Blender PNG frames while preserving simulation timing.

Usage:
    python make_video.py adaptive
    python make_video.py fixed

The simulation runs at 10 FPS. If frames were sampled with STEP=5, for example,
the output video uses 2 FPS so playback duration matches the simulation time.
"""
import glob
import os
import re
import sys

import cv2

mode = sys.argv[1] if len(sys.argv) > 1 else "adaptive"
files = sorted(glob.glob(f"render/{mode}/*.png"))
if not files:
    raise SystemExit(f"No PNG frames found in render/{mode}/")

def frame_number(path):
    match = re.search(r"(\d+)\.png$", os.path.basename(path))
    return int(match.group(1)) if match else 0

numbers = [frame_number(path) for path in files]
steps = [b - a for a, b in zip(numbers, numbers[1:]) if b > a]
sample_step = sorted(steps)[len(steps) // 2] if steps else 1
fps = max(0.5, 10.0 / sample_step)

first = cv2.imread(files[0])
if first is None:
    raise SystemExit(f"Could not read {files[0]}")
height, width = first.shape[:2]

output = f"{mode}.mp4"
writer = cv2.VideoWriter(
    output, cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height)
)
if not writer.isOpened():
    raise SystemExit("Could not initialize MP4 writer. Check OpenCV/video codec support.")

for path in files:
    frame = cv2.imread(path)
    if frame is None:
        continue
    if frame.shape[1] != width or frame.shape[0] != height:
        frame = cv2.resize(frame, (width, height))
    writer.write(frame)

writer.release()
print(f"{len(files)} frames -> {output} at {fps:.2f} FPS ({width}x{height})")
