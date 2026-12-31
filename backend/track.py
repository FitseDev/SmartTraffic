"""Day 1 test: python track.py video.mp4   (or the phone URL http://IP:8080/video)"""
import sys, cv2
from ultralytics import YOLO

weights = sys.argv[2] if len(sys.argv) > 2 else "yolo11n.pt"
model = YOLO(weights)
classes = [2, 3, 5, 7] if weights == "yolo11n.pt" else None   # our sim model has only "car"
cap = cv2.VideoCapture(sys.argv[1])
while True:
    ok, frame = cap.read()
    if not ok:
        break
    r = model.track(frame, persist=True, tracker="bytetrack.yaml",
                    classes=classes, conf=0.35, verbose=False)[0]
    cv2.imshow("track", r.plot())
    if cv2.waitKey(1) & 0xFF == ord("q"):
        break
cap.release()
cv2.destroyAllWindows()
