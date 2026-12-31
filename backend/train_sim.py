"""python train_sim.py   -> learns the Blender cars from renders + truth.json"""
import json, glob, os, shutil
from ultralytics import YOLO

files = sorted(glob.glob("render/adaptive/*.png"))
truth = json.load(open("render/adaptive/truth.json"))
picked = files[::int(os.environ.get("EVERY", 4))]
shutil.rmtree("data", ignore_errors=True)
for i, f in enumerate(picked):
    # test on the last 20% of the video, not on neighbours of training frames
    split = "val" if i >= int(len(picked) * .8) else "train"
    os.makedirs(f"data/images/{split}", exist_ok=True)
    os.makedirs(f"data/labels/{split}", exist_ok=True)
    name = os.path.basename(f)[:-4]
    shutil.copy(f, f"data/images/{split}/{name}.png")
    with open(f"data/labels/{split}/{name}.txt", "w") as out:
        for v in truth[int(name)]["vehicles"]:
            x1, y1, x2, y2 = v["bbox"]
            out.write(f"0 {(x1+x2)/2560} {(y1+y2)/1440} {(x2-x1)/1280} {(y2-y1)/720}\n")
with open("data.yaml", "w") as fh:
    fh.write(f"path: {os.path.abspath('data')}\ntrain: images/train\nval: images/val\nnames: [car]\n")
YOLO("yolo11n.pt").train(data="data.yaml", epochs=int(os.environ.get("EPOCHS", 20)), imgsz=640,
                         batch=8, project=os.path.abspath("runs"), name="sim", exist_ok=True)
