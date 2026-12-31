"""python set_zones.py http://PHONE-IP:8080/video
Click 4 corners of each waiting area. Name only the roads you can see:
python set_zones.py street.mp4 north east"""
import sys, json, cv2

ok, frame = cv2.VideoCapture(sys.argv[1]).read()
assert ok, "Could not read from the camera or video"
h, w = frame.shape[:2]
points = []

def click(event, x, y, *_):
    if event == cv2.EVENT_LBUTTONDOWN and len(points) < 4 * len(names):
        points.append([x / w, y / h])
        cv2.circle(frame, (x, y), 5, (0, 255, 255), -1)

cv2.namedWindow("zones", cv2.WINDOW_NORMAL)
cv2.setMouseCallback("zones", click)
names = sys.argv[2:] or ["north", "south", "east", "west"]
while len(points) < 4 * len(names):
    view = frame.copy()
    cv2.putText(view, f"click 4 corners: {names[len(points) // 4]}", (20, 40), 0, 1, (0, 255, 255), 2)
    cv2.imshow("zones", view)
    if cv2.waitKey(20) == 27:
        sys.exit("cancelled")
from pathlib import Path

out = Path("data") / "phone_zones.json"
out.parent.mkdir(parents=True, exist_ok=True)
json.dump({n: points[i*4:i*4+4] for i, n in enumerate(names)}, open(out, "w"))
print(f"saved {out}")
