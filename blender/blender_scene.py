"""blender -b -P blender_scene.py -- adaptive      (or: fixed)
Builds the junction, lets controller.py drive the cars, saves frames + ground truth."""
import bpy, sys, os, json, random, math
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from controller import Controller, PHASES, YELLOW, ALL_RED

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
MODE = argv[0] if argv else "adaptive"
SECONDS = int(os.environ.get("SIM_SECONDS", 60))
FPS, SPEED, STOP, GAP = 10, 9.0, 11.0, 6.0
# Busy, repeatable rush-hour arrivals. These are per-second rates per approach.
# A deterministic initial queue is seeded below so the first frame already looks busy.
RATES = dict(north=.42, south=.34, east=.28, west=.48)
INITIAL_TRAFFIC = {
    "north": {"bicycle": 2},
    "south": {"car": 3},
    "west":  {"car": 5},
    "east":  {"car": 1},
}
# unit vector pointing from the centre out along each approach
OUT = dict(north=(0, 1), south=(0, -1), east=(1, 0), west=(-1, 0))

bpy.ops.wm.read_factory_settings(use_empty=True)
try:
    bpy.context.preferences.edit.keyframe_new_interpolation_type = 'LINEAR'
except Exception:
    pass
scene = bpy.context.scene

def mat(name, rgb):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb, 1)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = .4
    return m

def box(size, loc, material, parent=None, bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object
    o.scale = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.data.materials.append(material)
    if bevel:
        mod = o.modifiers.new("b", "BEVEL")
        mod.width, mod.segments = bevel, 3
    if parent:
        o.parent = parent
    return o

ground, road, white = mat("ground", (.25, .28, .2)), mat("road", (.06, .06, .065)), mat("white", (.8, .8, .8))
# Procedural surface detail: subtle aggregate variation and roughness.
def surface_noise(material, scale=95, bump_strength=.12, roughness=.72):
    nodes = material.node_tree.nodes
    links = material.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = scale
    noise.inputs["Detail"].default_value = 4
    noise.inputs["Roughness"].default_value = .78
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = .22
    ramp.color_ramp.elements[0].color = (.018, .021, .026, 1)
    ramp.color_ramp.elements[1].position = .82
    ramp.color_ramp.elements[1].color = (.105, .115, .13, 1)
    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = bump_strength
    bump.inputs["Distance"].default_value = .035
    links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
    links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

surface_noise(road, 145, .16, .32)
surface_noise(ground, 32, .08, .9)
concrete = mat("Warm concrete paving", (.30, .31, .30))
surface_noise(concrete, 38, .08, .84)
curbmat = mat("Curb stone", (.42, .43, .41))
metal = mat("Dark powder-coated metal", (.025, .035, .04))
bark = mat("Tree bark", (.16, .075, .035))
leafmats = [mat("Foliage %d" % i, c) for i, c in enumerate(
    [(.035,.13,.055), (.055,.19,.075), (.10,.24,.09), (.12,.20,.065)])]
flower = mat("Flower accents", (.75,.12,.22))
warm_light = mat("Warm lamp emission", (1.0,.62,.24))
warm_bsdf = warm_light.node_tree.nodes["Principled BSDF"]
warm_bsdf.inputs["Emission Color"].default_value = (1.0,.42,.12,1)
warm_bsdf.inputs["Emission Strength"].default_value = 3.5

glass, tyre = mat("glass", (.02, .03, .05)), mat("tyre", (.01, .01, .01))
paints = [mat(f"p{i}", c) for i, c in enumerate(
    [(.6, .02, .02), (.02, .1, .5), (.8, .8, .8), (.35, .36, .38), (.02, .02, .02), (.7, .45, .02)])]

box((140, 140, .1), (0, 0, -.1), ground)
box((14, 120, .1), (0, 0, -.04), road)

box((120, 14, .1), (0, 0, -.038), road)

# ---- real-world streetscape: paving, curbs, crossings, planters and buildings ----
def cyl(radius, depth, loc, material, vertices=16):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices, radius=radius, depth=depth, location=loc)
    obj = bpy.context.object
    obj.data.materials.append(material)
    return obj

def sphere(radius, loc, material, scale=None):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12, ring_count=8, radius=radius, location=loc)
    obj = bpy.context.object
    obj.data.materials.append(material)
    if scale:
        obj.scale = scale
    return obj

# Raised sidewalks and continuous curb edges along each road.
for y in (-8.2, 8.2):
    box((120, 2.4, .24), (0, y, .035), concrete, bevel=.08)
    box((120, .22, .32), (0, y + (1.25 if y > 0 else -1.25), .10), curbmat, bevel=.05)
for x in (-8.2, 8.2):
    box((2.4, 120, .24), (x, 0, .035), concrete, bevel=.08)
    box((.22, 120, .32), (x + (1.25 if x > 0 else -1.25), 0, .10), curbmat, bevel=.05)

# Four zebra crossings at the approaches, with tactile paving at curb ramps.
for direction in ("north", "south", "east", "west"):
    ox, oy = OUT[direction]
    for i in range(9):
        offset = -4.0 + i * 1.0
        if oy:
            box((.62, 5.0, .035), (offset, oy * 10.5, .045), white, bevel=.025)
        else:
            box((5.0, .62, .035), (ox * 10.5, offset, .045), white, bevel=.025)
    # tactile warning strip near each pedestrian landing
    if oy:
        box((5.5, .75, .045), (0, oy * 13.1, .055), warm_light)
    else:
        box((.75, 5.5, .045), (ox * 13.1, 0, .055), warm_light)

# Sidewalk tile joints, benches/planters, litter bins and urban furniture.
for x in range(-55, 56, 4):
    for y in (-9.1, 9.1):
        box((.035, 2.0, .012), (x, y, .165), curbmat)
for y in range(-55, 56, 4):
    for x in (-9.1, 9.1):
        box((2.0, .035, .012), (x, y, .165), curbmat)

# Four landscaped corner islands beyond the junction, safely clear of vehicle lanes.
for sx in (-1, 1):
    for sy in (-1, 1):
        cx, cy = sx * 19, sy * 19
        box((13, 13, .35), (cx, cy, .10), concrete, bevel=.12)
        # raised planting bed
        box((8.0, 3.0, .65), (cx, cy, .42), curbmat, bevel=.18)
        box((7.65, 2.65, .18), (cx, cy, .78), ground, bevel=.12)
        for j in range(11):
            px = cx - 3.3 + j * .66
            sphere(.42, (px, cy + random.uniform(-.65,.65), 1.05),
                   random.choice(leafmats), (1.0, .85, .8))
            if j % 3 == 0:
                sphere(.12, (px, cy, 1.34), flower, (1.2,1.2,.65))

# Trees with trunks, layered crowns, and small planted pits.
for x in (-27, -17, 17, 27):
    for y in (-27, 27):
        cyl(.22, 3.6, (x, y, 1.9), bark, 12)
        for k in range(7):
            ang = k * math.tau / 7
            sphere(1.55, (x + math.cos(ang)*.72, y + math.sin(ang)*.62, 4.0 + (k%3)*.18),
                   leafmats[k%len(leafmats)], (1.0, .9, 1.0))
        sphere(1.35, (x, y, 4.65), leafmats[2], (1.0, .9, .9))

# Streetlight poles with warm luminous heads.
for x in (-12, 12):
    for y in (-23, 23):
        cyl(.10, 7.0, (x, y, 3.5), metal, 12)
        box((1.5, .32, .12), (x + .55, y, 6.95), metal, bevel=.06)
        sphere(.22, (x + 1.15, y, 6.82), warm_light, (1.8, .75, .35))

# Contemporary low-rise glass buildings around the outer blocks.
glass_building = mat("Blue grey architectural glass", (.045,.085,.105))
glass_bsdf = glass_building.node_tree.nodes["Principled BSDF"]
glass_bsdf.inputs["Metallic"].default_value = .48
glass_bsdf.inputs["Roughness"].default_value = .2
for sx in (-1, 1):
    for sy in (-1, 1):
        bx, by = sx * 43, sy * 43
        box((22, 20, 13), (bx, by, 6.5), glass_building, bevel=.18)
        # horizontal floor bands and vertical mullions
        for z in (3, 6, 9, 12):
            box((22.15, .12, .10), (bx, by - sy*10.05, z), curbmat)
        for xx in (-8, -4, 0, 4, 8):
            box((.10, .14, 12.5), (bx+xx, by - sy*10.08, 6.5), metal)
        # warm interior window panels
        for z in (2.0, 5.0, 8.0, 11.0):
            for xx in (-6, -2, 2, 6):
                win = mat("Lit office window", (.55,.34,.13))
                wbs = win.node_tree.nodes["Principled BSDF"]
                wbs.inputs["Emission Color"].default_value = (.9,.38,.10,1)
                wbs.inputs["Emission Strength"].default_value = .8
                box((3.0,.035,1.7), (bx+xx, by - sy*10.16, z), win)

# Bus shelter on the eastern sidewalk.
for xx in (15, 21):
    box((.12, .12, 2.7), (xx, 17, 1.35), metal)
box((6.2, .18, .16), (18, 17, 2.72), metal)
box((6.0, .12, .10), (18, 17, 1.25), curbmat)
roof = mat("Shelter translucent roof", (.12,.18,.20))
roof.node_tree.nodes["Principled BSDF"].inputs["Metallic"].default_value = .35
box((6.5, 2.4, .16), (18, 17, 2.85), roof, bevel=.08)

for ox, oy in OUT.values():
    for d in range(12, 58, 6):                    # lane dashes
        for side in (-3.5, 0, 3.5):
            length = 6 if side == 0 else 3        # solid centre line
            size = (length, .15, .02) if ox else (.15, length, .02)
            box(size, (ox*d - oy*side, oy*d + ox*side, .03), white)
    size = (.4, 7, .02) if ox else (7, .4, .02)   # stop line on the incoming half
    box(size, (ox*8.2 - (-oy)*-3.5, oy*8.2 + (-ox)*3.5, .035), white)

def lane_pos(a, d, lane):
    """d = metres from the centre (positive = still approaching). Right-hand traffic."""
    ox, oy = OUT[a]
    off = 1.75 + 3.5 * lane
    return Vector((ox*d - oy*off, oy*d + ox*off, 0))


CAR_ASSET_DIR = os.path.join(HERE, "Items", "car_assets")
CAR_VARIANTS = [
    ("AudiA8",        0.0, 1.0),
    ("BMWBlue",       0.0, 1.0),
    ("MercedesWhite", 0.0, 1.0),
    ("GTOOrange",     0.0, 1.0),
    ("ChevySUV",      0.0, 1.0),
    ("BusSetia",      0.0, 1.0),
    ("TransitBus",    0.0, 1.0),
    ("CamrySilver",   math.radians(90), 0.743),
    ("GolfBlue",      math.radians(180), 1.02),
    ("CamryWhite",    math.radians(90), 0.743),
    ("GolfWhite",     math.radians(180), 1.02),
    ("CamryBlack",    math.radians(90), 0.743),
    ("GolfDark",      math.radians(180), 1.02),
]
CAR_ASSETS = []


def load_car_assets():
    """Append the prepared realistic car collections; each vehicle is a cheap instance."""
    for name, rotz, scale in CAR_VARIANTS:
        path = os.path.join(CAR_ASSET_DIR, name + ".blend")
        if not os.path.exists(path):
            print("CAR ASSET MISSING:", path)
            continue
        with bpy.data.libraries.load(path, link=False) as (src, dst):
            if name in src.collections:
                dst.collections = [name]
            else:
                print("CAR COLLECTION MISSING:", name, "in", path)
                continue
        coll = dst.collections[0]
        # Temporarily link so transforms/bounds are evaluated, then unlink from the scene.
        scene.collection.children.link(coll)
        bpy.context.view_layer.update()
        mn = Vector((1e9, 1e9, 1e9)); mx = Vector((-1e9, -1e9, -1e9))
        for o in coll.objects:
            if o.type != "MESH":
                continue
            mw = o.matrix_world
            for corner in o.bound_box:
                v = mw @ Vector(corner)
                mn = Vector((min(mn.x, v.x), min(mn.y, v.y), min(mn.z, v.z)))
                mx = Vector((max(mx.x, v.x), max(mx.y, v.y), max(mx.z, v.z)))
        scene.collection.children.unlink(coll)
        corners = [Vector((x, y, z)) for x in (mn.x, mx.x) for y in (mn.y, mx.y) for z in (mn.z, mx.z)]
        length = max(mx.x - mn.x, mx.y - mn.y) * scale
        CAR_ASSETS.append(dict(name=name, coll=coll, rotz=rotz, scale=scale, corners=corners, length=length))
        print("CAR ASSET:", name, "size", tuple(round(v, 2) for v in (mx - mn)), "length", round(length, 2))


load_car_assets()


def make_car(asset):
    root = bpy.data.objects.new("Detailed traffic vehicle", None)
    scene.collection.objects.link(root)
    inst = bpy.data.objects.new(asset["name"] + " traffic car", None)
    scene.collection.objects.link(inst)
    inst.instance_type = "COLLECTION"
    inst.instance_collection = asset["coll"]
    inst.parent = root
    inst.location = (0, 0, 0)
    inst.rotation_euler = (0, 0, asset["rotz"])
    inst.scale = (asset["scale"],) * 3
    return root


def make_bicycle(paint):
    """Simple detailed bicycle with rider, parented for the same signal-driven animation."""
    root = bpy.data.objects.new("Bicycle with rider", None)
    scene.collection.objects.link(root)

    # Bicycle wheels: vertical in the local X/Z plane.
    wheel_mat = tyre
    for x in (-.88, .88):
        bpy.ops.mesh.primitive_torus_add(
            major_radius=.48, minor_radius=.055, major_segments=24,
            minor_segments=8, location=(x, 0, .56),
            rotation=(math.pi / 2, 0, 0)
        )
        wheel = bpy.context.object
        wheel.data.materials.append(wheel_mat)
        wheel.parent = root

    def rod(a, b, radius, material):
        va, vb = Vector(a), Vector(b)
        delta = vb - va
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=10, radius=radius, depth=delta.length,
            location=(va + vb) / 2
        )
        obj = bpy.context.object
        obj.rotation_euler = delta.to_track_quat("Z", "Y").to_euler()
        obj.data.materials.append(material)
        obj.parent = root
        return obj

    frame = metal
    rear = (-.88, 0, .56)
    front = (.88, 0, .56)
    crank = (-.12, 0, .56)
    seat = (-.38, 0, 1.12)
    handle = (.62, 0, 1.12)
    for a, b in ((rear, crank), (crank, seat), (seat, rear),
                 (seat, handle), (handle, front), (front, crank)):
        rod(a, b, .045, frame)

    # Seat, handlebar, pedals and rider.
    box((.38, .16, .08), (-.43, 0, 1.17), tyre, root, .035)
    rod((.62, -.28, 1.16), (.62, .28, 1.16), .035, metal)
    rod((-.12, -.24, .56), (-.12, .24, .56), .035, metal)
    rider_mat = paints[1]
    # Torso and head sit above the saddle; stylized but clearly human-scale.
    box((.34, .30, .62), (-.05, 0, 1.62), rider_mat, root, .10)
    rider_head = sphere(.19, (.02, 0, 2.08), paints[2])
    rider_head.parent = root
    rod((-.18, -.12, 1.82), (.48, -.10, 1.18), .055, rider_mat)
    rod((-.18, .12, 1.82), (.48, .10, 1.18), .055, rider_mat)
    rod((-.16, -.10, 1.42), (-.55, -.10, .72), .065, metal)
    rod((-.16, .10, 1.42), (-.55, .10, .72), .065, metal)
    return root


# ---- traffic, driven by the real controller ----
rng, ctl = random.Random(17), Controller(MODE == "adaptive")
cars, signal_log, dt = [], [], 1 / FPS
FRONT_STOP = STOP - 2.25
car_serial = 0


def half_length(c):
    if c.get("kind") == "bicycle":
        return .9
    return CAR_ASSETS[c["asset_idx"]]["length"] * .5


def follow_spacing(ahead, curr):
    bumper = 1.0 if (ahead.get("kind") == "bicycle" or curr.get("kind") == "bicycle") else 1.5
    return half_length(ahead) + half_length(curr) + bumper


# Seed a visible rush-hour queue at the start. Vehicle positions are staggered
# across the two incoming lanes, with realistic spacing and mixed vehicle types.
for approach, kinds in INITIAL_TRAFFIC.items():
    lane_last = {}
    for kind, count in kinds.items():
        for i in range(count):
            lane = i % 2
            entry = dict(a=approach, lane=lane, paint=rng.randrange(len(paints)), kind=kind,
                         start=0, end=None, path={})
            if kind == "bicycle":
                half = .9
            else:
                entry["asset_idx"] = car_serial % len(CAR_ASSETS)
                car_serial += 1
                half = half_length(entry)
            entry["stop_d"] = FRONT_STOP + half
            if lane in lane_last:
                prev_d, prev_half = lane_last[lane]
                init_gap = 2.8 if kind == "bicycle" else GAP
                d = prev_d + prev_half + init_gap + half
            else:
                d = FRONT_STOP + 2.5 + half
            lane_last[lane] = (d, half)
            entry["d"] = d
            cars.append(entry)

for f in range(SECONDS * FPS):
    for a, r in RATES.items():
        if rng.random() < r * dt:
            lane = rng.randint(0, 1)
            last = [c for c in cars if c["a"] == a and c["lane"] == lane and c["end"] is None]
            # Keep new arrivals behind the last vehicle in that lane.
            entry = dict(a=a, lane=lane, paint=rng.randrange(len(paints)), kind="car",
                         asset_idx=car_serial % len(CAR_ASSETS), start=f, end=None, path={})
            car_serial += 1
            half = half_length(entry)
            entry["stop_d"] = FRONT_STOP + half
            d = max([48.0] + [c["d"] + follow_spacing(c, entry) for c in last])
            entry["d"] = d
            cars.append(entry)
    queues = {a: sum(c["a"] == a and c["end"] is None and c["stop_d"] - .1 <= c["d"] < 40 for c in cars) for a in OUT}
    ctl.tick(dt, queues)
    for a in OUT:
        for lane in (0, 1):
            ahead_c = None
            for c in sorted((c for c in cars if c["a"] == a and c["lane"] == lane and c["end"] is None),
                            key=lambda c: c["d"]):
                new = c["d"] - SPEED * dt
                green = a in PHASES[ctl.phase] and ctl.state == "GREEN"
                yellow_commit = a in PHASES[ctl.phase] and ctl.state == "YELLOW" and c["d"] < c["stop_d"] + 4
                if c["d"] >= c["stop_d"] and not (green or yellow_commit):
                    new = max(new, c["stop_d"])
                if ahead_c is not None:
                    new = max(new, ahead_c["d"] + follow_spacing(ahead_c, c))
                c["d"] = min(c["d"], new)
                c["path"][f] = c["d"]
                ahead_c = c
                if c["d"] < -45:
                    c["end"] = f
    phase_duration = ctl.target if ctl.state == "GREEN" else (YELLOW if ctl.state == "YELLOW" else ALL_RED)
    remaining = max(0.0, phase_duration - ctl.elapsed)
    active_now = [c for c in cars if f in c["path"] and (c["end"] is None or f < c["end"])]
    approach_counts = {a: sum(c["a"] == a for c in active_now) for a in OUT}
    type_counts = {
        kind: sum(c.get("kind", "car") == kind for c in active_now)
        for kind in ("car", "bicycle")
    }
    signal_log.append(dict(
        phase=ctl.phase, state=ctl.state, queues=queues,
        target=ctl.target, elapsed=ctl.elapsed, remaining=remaining,
        active_vehicles=len(active_now), approach_counts=approach_counts,
        type_counts=type_counts, decision=ctl.last_reason,
        phase_pressure=ctl.last_pressure, wait_age=ctl.wait_age.copy()
    ))

# ---- keyframes ----
for c in cars:
    if c.get("kind") == "bicycle":
        o = c["obj"] = make_bicycle(paints[c["paint"]])
        c["asset"] = None
    else:
        if not CAR_ASSETS:
            raise SystemExit("No realistic car assets found in " + CAR_ASSET_DIR)
        c["asset"] = CAR_ASSETS[c["asset_idx"]]
        o = c["obj"] = make_car(c["asset"])
    ox, oy = OUT[c["a"]]
    o.rotation_euler.z = math.atan2(-oy, -ox)
    frames = sorted(c["path"])
    for f in frames:
        o.location = lane_pos(c["a"], c["path"][f], c["lane"])
        o.keyframe_insert("location", frame=f)
    for part in o.children:
        for f, hidden in ((0, frames[0] > 0), (frames[0], False), (frames[-1] + 1, True)):
            part.hide_render = part.hide_viewport = hidden
            part.keyframe_insert("hide_render", frame=f)
            part.keyframe_insert("hide_viewport", frame=f)

# ---- signal lamps: one head per approach ----
lamps = {}
for a, (ox, oy) in OUT.items():
    pos = lane_pos(a, 8.5, 2.2)
    box((.22, .22, 4.2), (pos.x, pos.y, 2.1), metal, bevel=.06)
    box((.95, .58, 1.95), (pos.x, pos.y, 4.55), metal, bevel=.14)
    for name, rgb, z in (("RED", (1, 0, 0), 5.0), ("YELLOW", (1, .6, 0), 4.4), ("GREEN", (0, 1, .1), 3.8)):
        m = mat(a + name, (.03, .03, .03))
        box((.36, .10, .36), (pos.x, pos.y - .31, z + .3), m, bevel=.12)
        lamps[a, name] = (m, rgb)
for f, s in enumerate(signal_log):
    for (a, name), (m, rgb) in lamps.items():
        state = s["state"] if a in PHASES[s["phase"]] else "RED"
        color = (*rgb, 1) if name == ("RED" if state == "ALL_RED" else state) else (.03, .03, .03, 1)
        inputs = m.node_tree.nodes["Principled BSDF"].inputs
        for key in ("Base Color", "Emission Color"):
            inputs[key].default_value = color
            inputs[key].keyframe_insert("default_value", frame=f)
        inputs["Emission Strength"].default_value = 1
        m.diffuse_color = color
        m.keyframe_insert("diffuse_color", frame=f)

# ---- camera, light, render ----
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
scene.collection.objects.link(cam)
cam.location = (42, -52, 43)
cam.rotation_euler = (-cam.location).to_track_quat("-Z", "Y").to_euler()
cam.data.lens = 42
scene.camera = cam
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy, sun.rotation_euler = 2.4, (.45, -.35, -.55)
scene.collection.objects.link(sun)
scene.world = bpy.data.worlds.new("w")
scene.world.use_nodes = True
bg = scene.world.node_tree.nodes["Background"]
bg.inputs[0].default_value, bg.inputs[1].default_value = (.075, .10, .145, 1), .5

for engine in [os.environ.get("ENGINE"), "BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"]:
    if engine:
        try:
            scene.render.engine = engine
            break
        except TypeError:          # this Blender version uses another name
            pass
if scene.render.engine == "CYCLES":
    scene.cycles.samples = 12
scene.render.resolution_x = int(os.environ.get("RES_X", 1920))
scene.render.resolution_y = int(os.environ.get("RES_Y", 1080))
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.film_transparent = False
scene.view_settings.view_transform = "AgX"
scene.render.image_settings.color_mode = "RGBA"
if scene.render.engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
    scene.eevee.taa_render_samples = int(os.environ.get("EEVEE_SAMPLES", 16))
    try:
        scene.eevee.use_raytracing = False
    except Exception:
        pass
if scene.render.engine == "CYCLES":
    scene.cycles.samples = 64
    scene.cycles.use_denoising = True
scene.frame_start, scene.frame_end = 0, SECONDS * FPS - 1
# Save a native Blender project so the scene can be opened and edited.
blend_path = os.path.join(HERE, f"smart_intersection_{MODE}.blend")
bpy.ops.wm.save_as_mainfile(filepath=blend_path)

out = os.path.join(HERE, "render", MODE)
os.makedirs(out, exist_ok=True)

truth = []
for f, s in enumerate(signal_log):
    scene.frame_set(f)
    vehicles = []
    for i, c in enumerate(cars):
        if f not in c["path"]:
            continue
        if c.get("asset"):
            corners = [part.matrix_world @ Vector(v)
                       for part in c["obj"].children for v in c["asset"]["corners"]]
        else:
            corners = [part.matrix_world @ Vector(v)
                       for part in c["obj"].children for v in part.bound_box]
        pts = [world_to_camera_view(scene, cam, p) for p in corners]
        x = [min(max(p.x, 0), 1) * scene.render.resolution_x for p in pts]
        y = [min(max(1 - p.y, 0), 1) * scene.render.resolution_y for p in pts]
        if max(x) - min(x) > 4 and max(y) - min(y) > 4:
            vehicles.append(dict(
                id=i, approach=c["a"], kind=c.get("kind", "car"),
                bbox=[round(v) for v in (min(x), min(y), max(x), max(y))]
            ))
    truth.append(dict(
        frame=f, ts=f / FPS, signal=s, vehicles=vehicles,
        active_vehicles=s.get("active_vehicles", len(vehicles)),
        approach_counts=s.get("approach_counts", {}),
        type_counts=s.get("type_counts", {}),
        bbox_resolution=[scene.render.resolution_x, scene.render.resolution_y]
    ))
with open(os.path.join(out, "truth.json"), "w") as fh:
    json.dump(truth, fh)

step = int(os.environ.get("STEP", 1))
for f in range(0, SECONDS * FPS, step):
    scene.frame_set(f)
    scene.render.filepath = os.path.join(out, f"{f:05d}.png")
    bpy.ops.render.render(write_still=True)
