# Convert Chris Kuhn & Sven Neubert's Interceptor_BlendSwap.blend into a faithful
# 1975 Ford Falcon XB GT Off-Road / Safari Rally Restomod (HotCars look + hood Supercharger)
# in Rallyhawks coordinates (+X forward, +Y up, +Z right, y = 0 ground, x = 0 mid-axles, LHD).
import bpy
import bmesh
import math
import mathutils
import os
import sys

OUT_DIR = "/tmp/interceptor/out"
os.makedirs(OUT_DIR, exist_ok=True)
EXTRA_ARGS = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
PREVIEW_ONLY = "--preview-only" in EXTRA_ARGS
NO_PREVIEW = "--no-preview" in EXTRA_ARGS
POS_ARGS = [a for a in EXTRA_ARGS if not a.startswith("--")]
PREVIEW_DIR = POS_ARGS[0] if POS_ARGS else OUT_DIR

# ── Exact scaling & Baja/Safari lifted stance ──
S = 0.725
Y_MID = -0.3065
WHEEL_SCALE = 1.22       # big 31-32" chunky All-Terrain off-road tires (r = 0.395 m)
WHEEL_R = 0.447 * S * WHEEL_SCALE
BODY_LIFT = 0.215        # high lifted Safari off-road stance matching HotCars reference!
Z_GROUND_RAW = -0.931
X_FACE = 2.16            # authentic flat Ford Falcon XB GT front grille plane (removes Mad Max pointy snout!)

def to_car(p, lift=BODY_LIFT):
    return mathutils.Vector((
        -(p.y - Y_MID) * S,
        -p.x * S,
        (p.z - Z_GROUND_RAW) * S + lift,
    ))

# ── 1. Delete all Mad Max junk objects ──
JUNK = {
    "Coiled_Rope", "Rear_Ropes", "Net", "Internal_Junk",
    "Side_Blankets", "Roof_Blanket",
    "Black_Tank", "Red_Tank", "Yellow_Tank",
    "Jerry_Can_1", "Jerry_Can_2", "Jerry_Can_3",
    "Trunk_Carpet", "Rear_Cabin_Carpet",
}
for obj in list(bpy.data.objects):
    if obj.type != "MESH" or obj.name in JUNK:
        bpy.data.objects.remove(obj, do_unlink=True)

# ── 2. Bake modifiers & transform into car coords (Blender X=fwd, Y=left, Z=up -> glTF X=fwd, Y=up, Z=right) ──
deps = bpy.context.evaluated_depsgraph_get()
converted = {}

for obj in list(bpy.data.objects):
    if obj.type != "MESH":
        continue
    name = obj.name
    eval_obj = obj.evaluated_get(deps)
    me = bpy.data.meshes.new_from_object(eval_obj)
    mw = obj.matrix_world.copy()
    new_obj = bpy.data.objects.new(name + "_clean", me)
    bpy.context.collection.objects.link(new_obj)
    bpy.data.objects.remove(obj, do_unlink=True)
    new_obj.name = name

    bm = bmesh.new()
    bm.from_mesh(me)
    is_wheel = name in ("Front_Wheels", "Rear_Wheels")
    x_fix = 0.0925 if name == "Rear_Wheels" else 0.0
    for v in bm.verts:
        p = mw @ v.co
        p.x += x_fix
        v.co = to_car(p, lift=0.0 if is_wheel else BODY_LIFT)
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    converted[name] = new_obj

# Remove Mad Max side exhaust pipes from Frame_Assy (|Y| > 0.72)
if "Frame_Assy" in converted:
    fa = converted["Frame_Assy"]
    bm = bmesh.new()
    bm.from_mesh(fa.data)
    pipes = [f for f in bm.faces if abs(f.calc_center_median().y) > 0.72]
    if pipes:
        bmesh.ops.delete(bm, geom=pipes, context="FACES")
    bm.to_mesh(fa.data)
    bm.free()

# Remove Mad Max rear roof wing from Body_Accessories
if "Body_Accessories" in converted:
    ba = converted["Body_Accessories"]
    bm = bmesh.new()
    bm.from_mesh(ba.data)
    del_faces = [f for f in bm.faces if f.calc_center_median().z > 1.24 and f.calc_center_median().x < -0.3]
    if del_faces:
        bmesh.ops.delete(bm, geom=del_faces, context="FACES")
    bm.to_mesh(ba.data)
    bm.free()

# Clean up Main_Body:
# 1) Remove Mad Max big square recessed HeadlighGlass covers
# 2) Trim pointy Mad Max Concorde fiberglass nose overhang past X_FACE so the true flat Falcon XB GT grille sits clean!
mb = converted["Main_Body"]
bm = bmesh.new()
bm.from_mesh(mb.data)
hl_slots = {i for i, m in enumerate(mb.data.materials) if m and m.name == "HeadlighGlass"}
del_f = []
for f in bm.faces:
    c = f.calc_center_median()
    if f.material_index in hl_slots:
        del_f.append(f)
    elif c.x > X_FACE + 0.02:
        # Remove the pointy Mad Max Concorde nosecone overhang
        del_f.append(f)
    elif c.x > X_FACE - 0.16 and c.z < 0.74:
        # Remove the low Mad Max front air dam / chin spoiler so the chrome bumper & aluminum skid plate show cleanly!
        del_f.append(f)
    elif c.x > X_FACE - 0.14 and abs(c.y) < 0.825 and c.z < 0.952:
        # Clear the front grille opening so zero yellow inner fender/snout shows behind the black grille
        del_f.append(f)
if del_f:
    bmesh.ops.delete(bm, geom=del_f, context="FACES")
# Clamp any front boundary verts cleanly onto X_FACE
for v in bm.verts:
    if v.co.x > X_FACE:
        v.co.x = X_FACE
bm.normal_update()
bm.to_mesh(mb.data)
bm.free()

# ── 3. Split and scale the 4 chunky All-Terrain off-road wheels cleanly around their true axle centers ──
wheel_objs = {}
spare_template = None

for wn, prefix in [("Front_Wheels", "f"), ("Rear_Wheels", "r")]:
    src = converted.pop(wn)
    for side, cond in [("l", lambda y: y > 0), ("r", lambda y: y < 0)]:
        wname = f"wheel_{prefix}{side}"
        me = src.data.copy()
        bm = bmesh.new()
        bm.from_mesh(me)
        del_f = [f for f in bm.faces if not cond(f.calc_center_median().y)]
        bmesh.ops.delete(bm, geom=del_f, context="FACES")
        xs = [v.co.x for v in bm.verts]; ys = [v.co.y for v in bm.verts]; zs = [v.co.z for v in bm.verts]
        cx = (min(xs) + max(xs)) / 2
        cy = (min(ys) + max(ys)) / 2
        cz = (min(zs) + max(zs)) / 2
        for v in bm.verts:
            v.co.x = (v.co.x - cx) * WHEEL_SCALE
            v.co.y = (v.co.y - cy) * 1.24
            v.co.z = (v.co.z - cz) * WHEEL_SCALE
        bm.normal_update()
        bm.to_mesh(me)
        bm.free()
        wobj = bpy.data.objects.new(wname, me)
        track_push = 0.055 if side == "l" else -0.055
        wobj.location = (cx, cy + track_push, WHEEL_R)
        bpy.context.collection.objects.link(wobj)
        wheel_objs[wname] = wobj
        if spare_template is None and wname == "wheel_rl":
            spare_template = me.copy()
    bpy.data.objects.remove(src, do_unlink=True)

for k, o in sorted(wheel_objs.items()):
    print(f"WHEEL_POS {k} gx={o.location.x:.4f} gy={o.location.z:.4f} gz={-o.location.y:.4f} r={WHEEL_R:.4f}")

# ── 4. Extract Steering Wheel from Dash_Controls & duplicate Co-Driver Seat ──
if "Dash_Controls" in converted:
    dc = converted["Dash_Controls"]
    bm = bmesh.new()
    bm.from_mesh(dc.data)
    sw_faces = []
    for f in bm.faces:
        c = f.calc_center_median()
        if 0.08 < c.x < 0.36 and 0.19 < c.y < 0.62 and (0.76 + 0.11) < c.z < (1.14 + 0.11):
            sw_faces.append(f)
    if sw_faces:
        sw_bm = bmesh.new()
        vmap = {}
        for f in sw_faces:
            nvs = []
            for v in f.verts:
                if v.index not in vmap:
                    vmap[v.index] = sw_bm.verts.new(v.co)
                nvs.append(vmap[v.index])
            try:
                sw_bm.faces.new(nvs)
            except ValueError:
                pass
        bmesh.ops.delete(bm, geom=sw_faces, context="FACES")
        bm.to_mesh(dc.data)
        bm.free()

        xs = [v.co.x for v in sw_bm.verts]; ys = [v.co.y for v in sw_bm.verts]; zs = [v.co.z for v in sw_bm.verts]
        sw_c = mathutils.Vector(((min(xs)+max(xs))/2, (min(ys)+max(ys))/2, (min(zs)+max(zs))/2))
        for v in sw_bm.verts:
            v.co -= sw_c
        sw_bm.normal_update()
        sw_me = bpy.data.meshes.new("steering_wheel")
        sw_bm.to_mesh(sw_me)
        sw_bm.free()
        sw_obj = bpy.data.objects.new("steering_wheel", sw_me)
        sw_obj.location = sw_c
        bpy.context.collection.objects.link(sw_obj)
        converted["steering_wheel"] = sw_obj
        print(f"STEERING_WHEEL gx={sw_c.x:.4f} gy={sw_c.z:.4f} gz={-sw_c.y:.4f} r={(max(zs)-min(zs))/2:.4f}")
    else:
        bm.free()

if "Seat" in converted:
    seat = converted["Seat"]
    p_me = seat.data.copy()
    bm = bmesh.new()
    bm.from_mesh(p_me)
    for v in bm.verts:
        v.co.y = -v.co.y
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.normal_update()
    bm.to_mesh(p_me)
    bm.free()
    p_obj = bpy.data.objects.new("Seat_Passenger", p_me)
    bpy.context.collection.objects.link(p_obj)
    converted["Seat_Passenger"] = p_obj

# ── 5. Clean PBR Materials & Sculpted Automotive Geometry Helpers ──
MATS = {}
def get_mat(name):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    if name == "carcass_2108R":
        bsdf.inputs["Base Color"].default_value = (0.72, 0.34, 0.032, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.28
        bsdf.inputs["Roughness"].default_value = 0.20
    elif name == "outer":
        bsdf.inputs["Base Color"].default_value = (0.018, 0.019, 0.021, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.20
        bsdf.inputs["Roughness"].default_value = 0.44
    elif name == "chrome":
        bsdf.inputs["Base Color"].default_value = (0.84, 0.86, 0.88, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.94
        bsdf.inputs["Roughness"].default_value = 0.14
    elif name == "wheels":
        bsdf.inputs["Base Color"].default_value = (0.032, 0.032, 0.035, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.15
        bsdf.inputs["Roughness"].default_value = 0.72
    elif name == "suspention":
        bsdf.inputs["Base Color"].default_value = (0.05, 0.05, 0.055, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.55
        bsdf.inputs["Roughness"].default_value = 0.50
    elif name == "glass":
        bsdf.inputs["Base Color"].default_value = (0.45, 0.56, 0.62, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.15
        bsdf.inputs["Roughness"].default_value = 0.05
        bsdf.inputs["Alpha"].default_value = 0.32
    elif name == "outer_glass_FRONT":
        bsdf.inputs["Base Color"].default_value = (0.98, 0.98, 1.0, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = 0.08
        bsdf.inputs["Emission Color"].default_value = (0.95, 0.97, 1.0, 1.0)
        bsdf.inputs["Emission Strength"].default_value = 3.5
    elif name == "outer_glass_REAR":
        bsdf.inputs["Base Color"].default_value = (0.76, 0.12, 0.02, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = 0.14
    elif name == "tubes":
        bsdf.inputs["Base Color"].default_value = (0.028, 0.028, 0.032, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.4
        bsdf.inputs["Roughness"].default_value = 0.46
    elif name in ("salon_1", "salon_2", "salon_3", "carcass_inner"):
        bsdf.inputs["Base Color"].default_value = (0.05, 0.05, 0.055, 1.0)
        bsdf.inputs["Metallic"].default_value = 0.1
        bsdf.inputs["Roughness"].default_value = 0.72
    MATS[name] = m
    return m

def add_mesh(name, bm, mat_name, smooth=True, auto_smooth_deg=38):
    me = bpy.data.meshes.new(name)
    for f in bm.faces:
        f.smooth = smooth
    bm.normal_update()
    bm.to_mesh(me)
    bm.free()
    if smooth and auto_smooth_deg is not None and hasattr(me, "use_auto_smooth"):
        me.use_auto_smooth = True
        me.auto_smooth_angle = math.radians(auto_smooth_deg)
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(get_mat(mat_name))
    converted[name] = obj
    return obj

def smooth_poly(pts, iterations=2):
    """Chaikin corner-rounding for smooth mandrel-bent automotive steel tubing."""
    cur = [mathutils.Vector(p) for p in pts]
    for _ in range(iterations):
        nxt = [cur[0]]
        for i in range(len(cur) - 1):
            a, b = cur[i], cur[i + 1]
            if i > 0:
                nxt.append(a.lerp(b, 0.22))
            if i < len(cur) - 2:
                nxt.append(a.lerp(b, 0.78))
        nxt.append(cur[-1])
        cur = nxt
    return cur

def make_tube(bm, pts, radius, segs=14, bend_iters=0):
    if bend_iters > 0:
        pts = smooth_poly(pts, iterations=bend_iters)
    rings = []
    for i, p in enumerate(pts):
        p = mathutils.Vector(p)
        if i == 0:
            t = (mathutils.Vector(pts[1]) - p).normalized()
        elif i == len(pts) - 1:
            t = (p - mathutils.Vector(pts[-2])).normalized()
        else:
            t = (mathutils.Vector(pts[i+1]) - mathutils.Vector(pts[i-1])).normalized()
        up = mathutils.Vector((0, 0, 1)) if abs(t.z) < 0.9 else mathutils.Vector((1, 0, 0))
        u = t.cross(up).normalized()
        v = t.cross(u).normalized()
        ring = []
        for k in range(segs):
            a = 2 * math.pi * k / segs
            ring.append(bm.verts.new(p + (u * math.cos(a) + v * math.sin(a)) * radius))
        rings.append(ring)
    for i in range(len(rings) - 1):
        r0, r1 = rings[i], rings[i+1]
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new((r0[k], r0[k2], r1[k2], r1[k]))
    bm.faces.new(rings[0][::-1])
    bm.faces.new(rings[-1])

def make_ring_x(bm, cx, cy, cz, r_in, r_out, depth, segs=28, front_bevel=0.0):
    """Sculpted circular bezel/ring facing +X with optional chamfered front rim."""
    profile = []
    if front_bevel > 0:
        b = min(front_bevel, (r_out - r_in) * 0.45, depth * 0.35)
        profile = [
            (-depth/2, r_in),
            ( depth/2 - b, r_in),
            ( depth/2, r_in + b),
            ( depth/2, r_out - b),
            ( depth/2 - b, r_out),
            (-depth/2, r_out),
        ]
    else:
        profile = [
            (-depth/2, r_in),
            ( depth/2, r_in),
            ( depth/2, r_out),
            (-depth/2, r_out),
        ]
    rings = []
    for k in range(segs):
        a = 2 * math.pi * k / segs
        dy, dz = math.cos(a), math.sin(a)
        rings.append([bm.verts.new((cx + dx, cy + dy * r, cz + dz * r)) for dx, r in profile])
    np = len(profile)
    for k in range(segs):
        k2 = (k + 1) % segs
        A, B = rings[k], rings[k2]
        for j in range(np):
            j2 = (j + 1) % np
            bm.faces.new((A[j], A[j2], B[j2], B[j]))

def add_box(bm, center, size, rot_euler=(0, 0, 0)):
    mat = mathutils.Matrix.Translation(center) @ mathutils.Euler(rot_euler).to_matrix().to_4x4() @ mathutils.Matrix.Diagonal((size[0], size[1], size[2], 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat)

def add_bevel_box(bm, center, size, bevel=0.008, segs=2, rot_euler=(0, 0, 0)):
    """Automotive beveled rectangular solid — zero Roblox sharp 90° cubes!"""
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    for v in tmp.verts:
        v.co.x *= size[0]; v.co.y *= size[1]; v.co.z *= size[2]
    b = min(bevel, min(size) * 0.38)
    if b > 1e-4:
        bmesh.ops.bevel(tmp, geom=list(tmp.edges), offset=b, offset_type="OFFSET", segments=segs, profile=0.5, affect="EDGES", clamp_overlap=True)
    xform = mathutils.Matrix.Translation(center) @ mathutils.Euler(rot_euler).to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=xform, verts=tmp.verts)
    vmap = [bm.verts.new(v.co) for v in tmp.verts]
    for f in tmp.faces:
        try:
            bm.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()

def add_cyl_y(bm, center, radius, length, segs=20):
    """Cylinder aligned along Y (for winch drum / roller)."""
    mat = mathutils.Matrix.Translation(center) @ mathutils.Euler((math.radians(90), 0, 0)).to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=radius, radius2=radius, depth=length, matrix=mat)

def add_dome_x(bm, center, radius, depth, segs=16, rings=5):
    """Smooth dark projector lens dome facing +X."""
    cx, cy, cz = center
    ring_vs = []
    for r_i in range(rings):
        phi = (math.pi / 2) * (r_i / rings)
        x = cx + math.sin(phi) * depth
        rad = math.cos(phi) * radius
        ring = []
        for k in range(segs):
            a = 2 * math.pi * k / segs
            ring.append(bm.verts.new((x, cy + math.cos(a) * rad, cz + math.sin(a) * rad)))
        ring_vs.append(ring)
    tip = bm.verts.new((cx + depth, cy, cz))
    for r_i in range(rings - 1):
        A, B = ring_vs[r_i], ring_vs[r_i + 1]
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new((A[k], A[k2], B[k2], B[k]))
    last = ring_vs[-1]
    for k in range(segs):
        k2 = (k + 1) % segs
        bm.faces.new((last[k], last[k2], tip))

mb_pts = [v.co for v in mb.data.vertices]
X_NOSE = X_FACE
X_TAIL = min(p.x for p in mb_pts)
Z_ROOF = max(p.z for p in mb_pts)
print(f"CAR_BOUNDS X=[{X_TAIL:.3f},{X_NOSE:.3f}] Z_ROOF={Z_ROOF:.3f}")

# ── 6. SCULPTED 1975 FORD FALCON XB GT FACE (Rounded Fascia + Deep Black Grille + Parabolic X-Headlights + Curved Chrome Bumper + Real Winch + Slotted Skid Plate) ──
def brow_z(y):
    return 0.990 - 0.034 * ((y / 0.85) ** 2)

def nose_sweep_x(y):
    # Subtle classic Ford Falcon XB forward V-sweep at center curving smoothly back at fenders
    return X_NOSE + 0.016 - 0.044 * ((y / 0.86) ** 2)

# 6a. Deep matte-black recessed Falcon XB GT grille + twin nostrils + dark parabolic headlamp bowls
grille_bm = bmesh.new()
# Curved solid matte-black radiator backing plate following the V-sweep (zero see-through)
g_n = 16
for i in range(g_n):
    y0 = -0.82 + 1.64 * (i / g_n)
    y1 = -0.82 + 1.64 * ((i + 1) / g_n)
    x0, x1 = nose_sweep_x(y0) - 0.085, nose_sweep_x(y1) - 0.085
    v0 = grille_bm.verts.new((x0, y0, 0.725))
    v1 = grille_bm.verts.new((x1, y1, 0.725))
    v2 = grille_bm.verts.new((x1, y1, 0.965))
    v3 = grille_bm.verts.new((x0, y0, 0.965))
    grille_bm.faces.new((v0, v1, v2, v3))

# Beveled recessed outer perimeter frame + crisp center vertical Falcon XB GT divider + inner twin-nostril frames
add_bevel_box(grille_bm, (X_NOSE - 0.024, 0.0, 0.730), (0.075, 1.64, 0.016), bevel=0.004, segs=2)
add_bevel_box(grille_bm, (X_NOSE - 0.018, 0.0, 0.846), (0.075, 0.026, 0.235), bevel=0.005, segs=2)
for sy in (-0.355, 0.355):
    add_bevel_box(grille_bm, (X_NOSE - 0.032, sy, 0.846), (0.055, 0.016, 0.228), bevel=0.003, segs=2)
# Subtle horizontal inner grille divider bar (clean dark XB GT look like image_3)
add_bevel_box(grille_bm, (X_NOSE - 0.044, 0.0, 0.846), (0.026, 1.56, 0.009), bevel=0.002, segs=1)
# Fine subtle dark vertical louver fins inside the twin center nostrils
for sy in (-0.28, -0.21, -0.14, -0.07, 0.07, 0.14, 0.21, 0.28):
    add_box(grille_bm, (X_NOSE - 0.062, sy, 0.846), (0.018, 0.005, 0.21))

# 4 deep recessed dark headlamp housings + dark center projector lens domes!
HEADLAMPS = [(-0.695, 0.086), (-0.480, 0.071), (0.480, 0.071), (0.695, 0.086)]
for hy, hr in HEADLAMPS:
    hx = nose_sweep_x(hy)
    make_ring_x(grille_bm, hx - 0.022, hy, 0.846, hr * 0.84, hr * 1.10, 0.085, segs=28, front_bevel=0.005)
    add_dome_x(grille_bm, (hx - 0.030, hy, 0.846), hr * 0.26, 0.028, segs=16, rings=4)

# Sculpted continuous rounded-shoulder Amber-Gold Falcon XB GT Nose Fascia (zero sharp square yellow sticks!)
brow_bm = bmesh.new()
# Build a smooth U-arch path from left bottom fender cheek -> rounded top-left shoulder -> arched top brow -> rounded top-right shoulder -> right bottom cheek
arch_pts = []
# Left vertical cheek curving smoothly into top brow
for i in range(6):
    t = i / 5
    z = 0.725 + 0.165 * t
    arch_pts.append((-0.855, z))
# Rounded top-left corner arc (radius 0.065)
for i in range(1, 7):
    a = math.pi - (math.pi / 2) * (i / 6)
    y = -0.790 + math.cos(a) * 0.065
    z = 0.892 + math.sin(a) * 0.066
    arch_pts.append((y, z))
# Gently arched top hood brow across center
for i in range(1, 14):
    y = -0.790 + 1.580 * (i / 14)
    arch_pts.append((y, brow_z(y)))
# Rounded top-right corner arc
for i in range(7):
    a = (math.pi / 2) * (1.0 - i / 6)
    y = 0.790 + math.cos(a) * 0.065
    z = 0.892 + math.sin(a) * 0.066
    arch_pts.append((y, z))
# Right vertical cheek down to bumper
for i in range(1, 6):
    t = i / 5
    z = 0.890 - 0.165 * t
    arch_pts.append((0.855, z))

# Sweep a smoothly beveled 6-point cross-section around the entire U-arch!
u_rings = []
n_ap = len(arch_pts)
for i, (py, pz) in enumerate(arch_pts):
    # Tangent in (Y, Z) plane -> outward normal points AWAY from grille center (0, 0.80)
    p_prev = mathutils.Vector((arch_pts[max(0, i-1)][0], arch_pts[max(0, i-1)][1]))
    p_next = mathutils.Vector((arch_pts[min(n_ap-1, i+1)][0], arch_pts[min(n_ap-1, i+1)][1]))
    tang = (p_next - p_prev).normalized()
    nrm = mathutils.Vector((-tang.y, tang.x))   # outward normal in YZ
    if nrm.dot(mathutils.Vector((py, pz - 0.80))) < 0:
        nrm = -nrm
    xf = nose_sweep_x(py) + 0.010
    xb = X_NOSE - 0.155
    thick = 0.030 if pz > 0.90 else 0.036
    # Cross section: (x_off, inward_off along -nrm)
    sec = [
        (xb,    0.000),   # rear outer (blends into fender/hood)
        (xf - 0.014, 0.000),  # front bevel outer
        (xf,    0.009),   # front nose lip outer
        (xf,    thick - 0.007), # front nose lip inner
        (xf - 0.012, thick),    # recessed grille edge
        (xb,    thick),   # rear inner
    ]
    ring = []
    for sx, si in sec:
        ry_p = py - nrm.x * si
        rz_p = pz - nrm.y * si
        ring.append(brow_bm.verts.new((sx, ry_p, rz_p)))
    u_rings.append(ring)
for i in range(n_ap - 1):
    A, B = u_rings[i], u_rings[i + 1]
    for k in range(6):
        k2 = (k + 1) % 6
        brow_bm.faces.new((A[k], A[k2], B[k2], B[k]))
brow_bm.faces.new(u_rings[0][::-1])
brow_bm.faces.new(u_rings[-1])
add_mesh("Falcon_NoseBrow", brow_bm, "carcass_2108R", smooth=True, auto_smooth_deg=42)
add_mesh("Falcon_Grille", grille_bm, "outer", smooth=True, auto_smooth_deg=35)

# 6b. SCULPTED CHROME HEADLIGHT RINGS + CURVED C-SECTION CHROME BUMPER + BRUSHED ALUMINUM SKID PLATE + FLUSH CHROME WINDOW TRIM
chrome_bm = bmesh.new()
# 4 beveled round chrome headlight bezels
for hy, hr in HEADLAMPS:
    hx = nose_sweep_x(hy)
    make_ring_x(chrome_bm, hx - 0.004, hy, 0.846, hr * 0.86, hr, 0.044, segs=32, front_bevel=0.006)
# Subtle slim chrome center-grille badge bar (matching HotCars image_3!)
for sy in (-0.175, 0.175):
    add_bevel_box(chrome_bm, (nose_sweep_x(sy) - 0.024, sy, 0.785), (0.012, 0.27, 0.007), bevel=0.002, segs=1)

# Sculpted Curved 1975 Falcon XB C-Section Chrome Front Bumper (swept V-curve + rounded wrap-around corners!)
b_pts = []
# Left wrap-around side wing -> smooth front corner curve -> swept V-front -> right front corner -> right wrap-around wing
b_pts.append((X_NOSE - 0.17, -0.890))
b_pts.append((X_NOSE - 0.08, -0.892))
b_pts.append((X_NOSE - 0.02, -0.885))
for i in range(25):
    t = i / 24
    y = -0.865 + 1.730 * t
    x = nose_sweep_x(y) + 0.044
    b_pts.append((x, y))
b_pts.append((X_NOSE - 0.02,  0.885))
b_pts.append((X_NOSE - 0.08,  0.892))
b_pts.append((X_NOSE - 0.17,  0.890))
b_pts_s = smooth_poly([(p[0], p[1], 0.688) for p in b_pts], iterations=2)

# Automotive C-profile cross-section (8 rounded points: tucked top lip, gleaming beveled upper face, center crown, lower lip)
C_PROF = [
    (-0.048,  0.032),
    ( 0.016,  0.036),
    ( 0.038,  0.024),
    ( 0.046,  0.004),
    ( 0.044, -0.016),
    ( 0.024, -0.034),
    (-0.042, -0.032),
    (-0.052,  0.000),
]
b_rings = []
nbp = len(b_pts_s)
for i, p in enumerate(b_pts_s):
    if i == 0:
        t = (b_pts_s[1] - p).normalized()
    elif i == nbp - 1:
        t = (p - b_pts_s[-2]).normalized()
    else:
        t = (b_pts_s[i + 1] - b_pts_s[i - 1]).normalized()
    out_n = mathutils.Vector((t.y, -t.x, 0.0)).normalized()
    if out_n.x < -0.1 and abs(p.y) < 0.7:
        out_n = -out_n
    # Make sure outward normal points outward (+X in front, ±Y on sides)
    if i < 4 and out_n.y > 0:
        out_n = -out_n
    elif i > nbp - 5 and out_n.y < 0:
        out_n = -out_n
    elif 4 <= i <= nbp - 5 and out_n.x < 0:
        out_n = -out_n
    ring = []
    for po, pz in C_PROF:
        ring.append(chrome_bm.verts.new((p.x + out_n.x * po, p.y + out_n.y * po, p.z + pz)))
    b_rings.append(ring)
for i in range(nbp - 1):
    A, B = b_rings[i], b_rings[i + 1]
    for k in range(len(C_PROF)):
        k2 = (k + 1) % len(C_PROF)
        chrome_bm.faces.new((A[k], B[k], B[k2], A[k2]))
chrome_bm.faces.new(b_rings[0][::-1])
chrome_bm.faces.new(b_rings[-1])

# Brushed Aluminum Hawse Fairlead Plate right on the front of the winch!
add_bevel_box(chrome_bm, (X_NOSE + 0.132, 0.0, 0.618), (0.016, 0.19, 0.052), bevel=0.005, segs=2)

# Sculpted Brushed-Aluminum Front Skid Plate with chamfered edges & rounded bottom corners (zero sharp raw slab!)
skid_tmp = bmesh.new()
# Tapered rounded-corner trapezoidal plate built cleanly in local space then tilted
y_top, y_bot, t_pl = 0.64, 0.50, 0.018
pts_f = [
    (X_NOSE + 0.025,  y_top,        0.565),
    (X_NOSE + 0.025, -y_top,        0.565),
    (X_NOSE - 0.180, -y_bot - 0.04, 0.405),
    (X_NOSE - 0.235, -y_bot,        0.365),
    (X_NOSE - 0.235,  y_bot,        0.365),
    (X_NOSE - 0.180,  y_bot + 0.04, 0.405),
]
pts_b = [(x - t_pl, y, z - t_pl * 0.65) for (x, y, z) in pts_f]
vf = [skid_tmp.verts.new(p) for p in pts_f]
vb = [skid_tmp.verts.new(p) for p in pts_b]
skid_tmp.faces.new(vf)
skid_tmp.faces.new(vb[::-1])
for i in range(len(vf)):
    i2 = (i + 1) % len(vf)
    skid_tmp.faces.new((vf[i], vb[i], vb[i2], vf[i2]))
bmesh.ops.bevel(skid_tmp, geom=list(skid_tmp.edges), offset=0.006, offset_type="OFFSET", segments=2, profile=0.5, affect="EDGES", clamp_overlap=True)
svmap = [chrome_bm.verts.new(v.co) for v in skid_tmp.verts]
for f in skid_tmp.faces:
    try:
        chrome_bm.faces.new([svmap[v.index] for v in f.verts])
    except ValueError:
        pass
skid_tmp.free()
# Underbody belly pan
add_bevel_box(chrome_bm, (X_NOSE - 0.56, 0.0, 0.365), (0.64, 0.96, 0.022), bevel=0.005, segs=1)

# Flush Chrome Window Trim Surround & Beveled Chrome Door Handles
for side in (-1.0, 1.0):
    make_tube(chrome_bm, [
        (0.50,  side * 0.805, 1.135),
        (0.10,  side * 0.840, 1.115),
        (-0.36, side * 0.860, 1.115),
        (-0.72, side * 0.850, 1.168),
        (-0.95, side * 0.800, 1.225),
    ], 0.0075, 10, bend_iters=1)
    make_tube(chrome_bm, [
        (0.50,  side * 0.805, 1.135),
        (0.25,  side * 0.715, 1.345),
        (0.05,  side * 0.668, 1.434),
        (-0.20, side * 0.674, 1.434),
        (-0.48, side * 0.690, 1.422),
        (-0.74, side * 0.722, 1.375),
        (-0.95, side * 0.800, 1.225),
    ], 0.0075, 10, bend_iters=1)
    make_tube(chrome_bm, [(-0.36, side * 0.855, 1.115), (-0.42, side * 0.686, 1.426)], 0.0065, 8)
    add_bevel_box(chrome_bm, (-0.36, side * 0.942, 0.975), (0.105, 0.018, 0.036), bevel=0.005, segs=2)
add_mesh("Falcon_Chrome", chrome_bm, "chrome", smooth=True, auto_smooth_deg=35)

# 6c. 4 SLEEK X-DRL HEADLIGHTS + GRIDDED 2x7 BUMPER LED PODS + 2x4 ROOF LED PODS (`outer_glass_FRONT`)
led_bm = bmesh.new()
for hy, hr in HEADLAMPS:
    hx = nose_sweep_x(hy)
    # Crisp thin halo ring
    make_ring_x(led_bm, hx + 0.006, hy, 0.846, hr * 0.79, hr * 0.85, 0.005, segs=28)
    # 4 crisp X-DRL spokes stopping cleanly at the dark center projector lens (matching image_3!)
    for ang_deg in (45, 135, 225, 315):
        a = math.radians(ang_deg)
        r_mid = hr * 0.54
        seg_l = hr * 0.50
        cy_s = hy + math.cos(a) * r_mid
        cz_s = 0.846 + math.sin(a) * r_mid
        add_box(led_bm, (hx + 0.005, cy_s, cz_s), (0.005, seg_l, hr * 0.11), rot_euler=(a, 0, 0))

# 2 gridded 2x7 individual LED lens diode pods on the front bumper (exact HotCars image_3 look!)
for sy in (-0.375, 0.375):
    lx = nose_sweep_x(sy) + 0.106
    for row_z in (-0.014, 0.014):
        for col in range(7):
            cy_d = sy - 0.078 + col * 0.026
            add_box(led_bm, (lx, cy_d, 0.618 + row_z), (0.008, 0.019, 0.019))

# 2 gridded 2x4 roof rack LED pods
rx0, rx1, ry, rz = -0.84, 0.16, 0.53, Z_ROOF + 0.024
for sy in (-0.41, 0.41):
    for row_z in (-0.009, 0.009):
        for col in range(4):
            cy_d = sy - 0.030 + col * 0.020
            add_box(led_bm, (rx1 + 0.044, cy_d, rz + 0.048 + row_z), (0.008, 0.014, 0.013))
add_mesh("Falcon_FrontLEDs", led_bm, "outer_glass_FRONT", smooth=False)

# Sculpted beveled amber corner turn signals + tiny red Warn winch badge (`outer_glass_REAR`)
amber_bm = bmesh.new()
for sy in (-0.72, 0.72):
    add_bevel_box(amber_bm, (nose_sweep_x(sy) + 0.048, sy, 0.612), (0.034, 0.145, 0.036), bevel=0.006, segs=2)
# Small red Warn badge on top of winch control box (exact HotCars image_3 detail!)
add_bevel_box(amber_bm, (X_NOSE + 0.128, 0.0, 0.688), (0.010, 0.046, 0.026), bevel=0.002, segs=1)
add_mesh("Falcon_FrontSignals", amber_bm, "outer_glass_REAR", smooth=True, auto_smooth_deg=35)

# 6d. Mandrel-Bent Front Bull-Bar + Real Cylindrical 3D Winch + Recessed Flush Skid-Plate Slots + LED Housings (`outer`)
front_hw_bm = bmesh.new()
# Flush dark recessed laser-cut vertical air slots on skid plate (flat thin dark recess, NOT protruding pegs!)
# Skid plate front face runs from (X_NOSE+0.025, 0.565) to (X_NOSE-0.235, 0.365) -> slope dz/dx = 0.20/0.26 = 0.769, tilt around Y = atan2(0.26, 0.20) = 0.915 rad
for sy in (-0.36, -0.24, -0.12, 0.12, 0.24, 0.36):
    # Thin beveled slot lying flush on the sloped face (only 2mm proud so it reads as a crisp dark cutout!)
    add_bevel_box(front_hw_bm, (X_NOSE - 0.098, sy, 0.467), (0.006, 0.020, 0.096), bevel=0.002, segs=1, rot_euler=(0, 0.915, 0))

# Smooth mandrel-bent tubular bull-bar hoop in front of grille center (bend_iters=3 -> buttery round tube bends!)
make_tube(front_hw_bm, [
    (X_NOSE + 0.02,  0.46, 0.58),
    (X_NOSE + 0.10,  0.41, 0.69),
    (X_NOSE + 0.11,  0.30, 0.805),
    (X_NOSE + 0.11, -0.30, 0.805),
    (X_NOSE + 0.10, -0.41, 0.69),
    (X_NOSE + 0.02, -0.46, 0.58),
], 0.019, segs=16, bend_iters=3)

# Lower tubular winch guard bar
make_tube(front_hw_bm, [
    (X_NOSE - 0.02,  0.76, 0.608),
    (X_NOSE + 0.08,  0.50, 0.615),
    (X_NOSE + 0.08, -0.50, 0.615),
    (X_NOSE - 0.02, -0.76, 0.608),
], 0.018, segs=14, bend_iters=2)

# REAL 3D WARN-STYLE WINCH (cylindrical horizontal cable spool + end motor/gear housings + solenoid box + recessed fairlead slot!)
add_cyl_y(front_hw_bm, (X_NOSE + 0.045,  0.0,   0.625), 0.048, 0.16, segs=20)   # center cable spool drum
add_cyl_y(front_hw_bm, (X_NOSE + 0.045, -0.115, 0.625), 0.056, 0.07, segs=18)   # left motor cylinder
add_cyl_y(front_hw_bm, (X_NOSE + 0.045,  0.115, 0.625), 0.056, 0.07, segs=18)   # right gearbox cylinder
add_bevel_box(front_hw_bm, (X_NOSE + 0.068, 0.0, 0.688), (0.11, 0.15, 0.046), bevel=0.008, segs=2)  # top solenoid control box
add_bevel_box(front_hw_bm, (X_NOSE + 0.141, 0.0, 0.618), (0.004, 0.12, 0.016), bevel=0.001, segs=1) # dark cable fairlead slot
# Lower winch cradle mounting tray
add_bevel_box(front_hw_bm, (X_NOSE + 0.045, 0.0, 0.578), (0.16, 0.32, 0.020), bevel=0.004, segs=1)

# Beveled dark aluminum housings for the 2 bumper LED pods & 2 corner turn signals
for sy in (-0.375, 0.375):
    lx = nose_sweep_x(sy) + 0.074
    add_bevel_box(front_hw_bm, (lx, sy, 0.618), (0.062, 0.212, 0.072), bevel=0.008, segs=2)
for sy in (-0.72, 0.72):
    add_bevel_box(front_hw_bm, (nose_sweep_x(sy) + 0.026, sy, 0.612), (0.048, 0.162, 0.048), bevel=0.006, segs=2)

# Thin whip antenna on right front fender
make_tube(front_hw_bm, [(1.02, -0.78, 1.07), (0.99, -0.78, 1.68)], 0.003, 6)
add_mesh("Safari_FrontBar", front_hw_bm, "outer", smooth=True, auto_smooth_deg=35)

# 6e. Sleek Matte-Black Safari Fender Flares (hugging lifted arches cleanly, exact image.png!)
flares_bm = bmesh.new()
for wkey, wobj in wheel_objs.items():
    wx = wobj.location.x
    side = 1.0 if wobj.location.y > 0 else -1.0
    az = WHEEL_R + 0.115
    r_in = WHEEL_R + 0.045
    r_out = WHEEL_R + 0.125
    y_body = side * 0.90
    y_outer = side * 1.03
    steps = 32
    a0, a1 = -0.02 * math.pi, 1.02 * math.pi
    rings = []
    for i in range(steps + 1):
        t = i / steps
        a = a0 + (a1 - a0) * t
        ca, sa = math.cos(a), math.sin(a)
        taper = 0.72 + 0.28 * math.sin(t * math.pi)
        yo = y_body + (y_outer - y_body) * taper
        z_in = max(0.45, az + sa * r_in)
        z_out = max(0.45, az + sa * r_out)
        p0 = flares_bm.verts.new((wx + ca * r_in, y_body, z_in))
        p1 = flares_bm.verts.new((wx + ca * r_out, y_body, z_out))
        p2 = flares_bm.verts.new((wx + ca * (r_out - 0.012), yo, z_out - 0.012))
        p3 = flares_bm.verts.new((wx + ca * (r_in + 0.012), yo, z_in + 0.008))
        rings.append((p0, p1, p2, p3))
    for i in range(steps):
        A, B = rings[i], rings[i+1]
        for k in range(4):
            k2 = (k + 1) % 4
            if side > 0:
                flares_bm.faces.new((A[k], B[k], B[k2], A[k2]))
            else:
                flares_bm.faces.new((A[k], A[k2], B[k2], B[k]))
    flares_bm.faces.new(rings[0] if side < 0 else rings[0][::-1])
    flares_bm.faces.new(rings[-1] if side > 0 else rings[-1][::-1])
add_mesh("Safari_Flares", flares_bm, "outer", smooth=True, auto_smooth_deg=42)

# 6f. Low-Profile Safari Roof Rack + Beveled Overland Hardcase Cargo Box
rack_bm = bmesh.new()
for zoff in (0.0, 0.048):
    make_tube(rack_bm, [
        (rx1,  ry, rz + zoff),
        (rx0,  ry, rz + zoff),
        (rx0, -ry, rz + zoff),
        (rx1, -ry, rz + zoff),
        (rx1,  ry, rz + zoff),
    ], 0.011, 10, bend_iters=1)
for sx in (rx0 + 0.04, (rx0 + rx1) / 2, rx1 - 0.04):
    for sy in (-ry, ry):
        make_tube(rack_bm, [(sx, sy, Z_ROOF - 0.03), (sx, sy, rz + 0.048)], 0.010, 8)
for sx in (-0.76, -0.44, -0.14, 0.10):
    make_tube(rack_bm, [(sx, -ry, rz), (sx, ry, rz)], 0.009, 8)
# Sculpted beveled Pelican-style overland roof hardcase (base + slightly stepped lid!)
add_bevel_box(rack_bm, (-0.36, 0.0, rz + 0.044), (0.80, 0.84, 0.062), bevel=0.014, segs=2)
add_bevel_box(rack_bm, (-0.36, 0.0, rz + 0.082), (0.76, 0.80, 0.028), bevel=0.010, segs=2)
for sy in (-0.41, 0.41):
    add_bevel_box(rack_bm, (rx1 + 0.018, sy, rz + 0.048), (0.048, 0.096, 0.052), bevel=0.007, segs=2)
add_mesh("Safari_RoofRack", rack_bm, "outer", smooth=True, auto_smooth_deg=35)

# 6g. Tinted Side Window Glass (sits 100% flush inside the measured door & quarter window opening!)
side_glass_bm = bmesh.new()
for side in (-1.0, 1.0):
    # Door glass following the A-pillar slope (0.50 -> 0.25 -> 0.05) and B-pillar (-0.36 -> -0.42)
    pts = [
        (0.50,  side * 0.800, 1.135),
        (-0.36, side * 0.855, 1.115),
        (-0.42, side * 0.682, 1.425),
        (0.05,  side * 0.664, 1.432),
        (0.25,  side * 0.712, 1.344),
    ]
    vs = [side_glass_bm.verts.new(p) for p in pts]
    side_glass_bm.faces.new(vs if side < 0 else vs[::-1])
    # Rear quarter glass tucked flush into C-pillar
    pts2 = [
        (-0.36, side * 0.855, 1.115),
        (-0.72, side * 0.845, 1.168),
        (-0.95, side * 0.795, 1.225),
        (-0.74, side * 0.718, 1.375),
        (-0.48, side * 0.686, 1.420),
        (-0.42, side * 0.682, 1.425),
    ]
    vs2 = [side_glass_bm.verts.new(p) for p in pts2]
    side_glass_bm.faces.new(vs2 if side < 0 else vs2[::-1])
add_mesh("Falcon_SideGlass", side_glass_bm, "glass", smooth=False)

# 6h. Dual Vertical Spare Off-Road Tires tucked nicely in Open Rear Trunk Bay + Clean Tubular Rear Cage
if spare_template is not None:
    spare_bm = bmesh.new()
    for sy in (-0.22, 0.22):
        tmp = bmesh.new()
        tmp.from_mesh(spare_template)
        rot = mathutils.Euler((0.0, -0.22, 0.0)).to_matrix().to_4x4()
        for v in tmp.verts:
            p = mathutils.Vector((v.co.x * 0.88, v.co.y * 0.86, v.co.z * 0.88))
            p = rot @ p + mathutils.Vector((-1.62, sy, 1.09))
            v.co = p
        verts_new = [spare_bm.verts.new(v.co) for v in tmp.verts]
        for f in tmp.faces:
            try:
                spare_bm.faces.new([verts_new[v.index] for v in f.verts])
            except ValueError:
                pass
        tmp.free()
    add_mesh("Safari_SpareTires", spare_bm, "wheels", smooth=True)

rear_cage_bm = bmesh.new()
make_tube(rear_cage_bm, [
    (X_TAIL + 0.08,  0.52, 0.73),
    (X_TAIL - 0.03,  0.50, 0.75),
    (X_TAIL - 0.06,  0.46, 0.99),
    (X_TAIL - 0.07,  0.32, 1.07),
    (X_TAIL - 0.07, -0.32, 1.07),
    (X_TAIL - 0.06, -0.46, 0.99),
    (X_TAIL - 0.03, -0.50, 0.75),
    (X_TAIL + 0.08, -0.52, 0.73),
], 0.023, 14, bend_iters=2)
make_tube(rear_cage_bm, [
    (X_TAIL - 0.04,  0.49, 0.83),
    (X_TAIL - 0.04, -0.49, 0.83),
], 0.020, 12)
for sy in (-0.18, 0.18):
    make_tube(rear_cage_bm, [(X_TAIL - 0.04, sy, 0.83), (X_TAIL - 0.07, sy, 1.07)], 0.018, 12)
for sy in (-0.46, 0.46):
    make_tube(rear_cage_bm, [(-0.78, sy, 1.35), (-1.70, sy * 1.04, 0.97)], 0.019, 12)
add_mesh("Safari_RearCage", rear_cage_bm, "outer", smooth=True, auto_smooth_deg=38)

# 6i. Decimate over-subdivided Roll_Cage so cabinLight & GLB stay super fast!
if "Roll_Cage" in converted:
    rc = converted["Roll_Cage"]
    mod = rc.modifiers.new("Decimate", "DECIMATE")
    mod.ratio = 0.08
    bpy.context.view_layer.objects.active = rc
    bpy.ops.object.modifier_apply(modifier="Decimate")

# ── 7. Reassign original object materials cleanly to our rust-free PBR Rallyhawks slots ──
MAT_MAP = {
    "Car_Paint": "carcass_2108R",
    "BlackPaint": "outer",
    "Black_Metal": "outer",
    "Brown_Metal": "outer",
    "Rubber/Plastic": "outer",
    "GreyRubber": "outer",
    "Brighter_Metal": "chrome",
    "Mirror": "chrome",
    "Red_Metal": "carcass_2108R",
    "Yellow_Metal": "carcass_2108R",
    "HeadlighGlass": "outer_glass_FRONT",
    "redglass": "outer_glass_REAR",
    "ornageglass": "outer_glass_REAR",
    "Windshield_Mat": "glass",
    "Tire": "wheels",
    "CarpetBase": "salon_1",
    "Cloth": "salon_1",
    "Stitch_Mat": "salon_2",
    "gauge": "salon_3",
    "Gauge_Needle": "salon_3",
    "Light_Plastic": "salon_3",
}
CABIN_OBJS = {"Cabin_Interior", "Dash", "Dash_Controls", "Seat", "Seat_Passenger", "steering_wheel"}

for name, obj in list(converted.items()) + list(wheel_objs.items()):
    me = obj.data
    if name == "Roll_Cage":
        me.materials.clear()
        me.materials.append(get_mat("tubes"))
        continue
    if name == "Frame_Assy":
        me.materials.clear()
        me.materials.append(get_mat("suspention"))
        continue
    if name == "Engine_Assy":
        for i, old in enumerate(list(me.materials)):
            on = old.name if old else ""
            if on == "Brighter_Metal":
                me.materials[i] = get_mat("chrome")
            elif on == "Red_Metal":
                me.materials[i] = get_mat("carcass_2108R")
            else:
                me.materials[i] = get_mat("outer")
        continue
    if name.startswith("wheel_"):
        me.materials.clear()
        me.materials.append(get_mat("wheels"))
        continue
    if name in CABIN_OBJS:
        slot = "salon_3" if name in ("Dash", "Dash_Controls", "steering_wheel") else "salon_2" if name.startswith("Seat") else "salon_1"
        me.materials.clear()
        me.materials.append(get_mat(slot))
        continue
    if not me.materials:
        me.materials.append(get_mat("outer"))
    else:
        for i, old in enumerate(list(me.materials)):
            on = old.name if old else ""
            if on in MATS:
                continue
            me.materials[i] = get_mat(MAT_MAP.get(on, "outer"))

# ── 8. Build 3D Livery Shader on carcass_2108R (Amber-Gold + Gloss Black Lower Sill + Hood Stripe + GT 351!) ──
paint_mat = get_mat("carcass_2108R")
nt = paint_mat.node_tree
nt.nodes.clear()
out_node = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
bsdf.inputs["Metallic"].default_value = 0.28
bsdf.inputs["Roughness"].default_value = 0.20
nt.links.new(bsdf.outputs["BSDF"], out_node.inputs["Surface"])

geom = nt.nodes.new("ShaderNodeNewGeometry")
sep = nt.nodes.new("ShaderNodeSeparateXYZ")
nt.links.new(geom.outputs["Position"], sep.inputs["Vector"])

def math_op(op, a, b=None):
    n = nt.nodes.new("ShaderNodeMath")
    n.operation = op
    if isinstance(a, (int, float)): n.inputs[0].default_value = a
    else: nt.links.new(a, n.inputs[0])
    if b is not None:
        if isinstance(b, (int, float)): n.inputs[1].default_value = b
        else: nt.links.new(b, n.inputs[1])
    return n.outputs["Value"]

abs_y = math_op("ABSOLUTE", sep.outputs["Y"])
# Gloss black lower rocker sill stripe (lifted coords: Z < 0.65)
sill_z = math_op("LESS_THAN", sep.outputs["Z"], 0.65)
sill_y = math_op("GREATER_THAN", abs_y, 0.72)
sill_x1 = math_op("GREATER_THAN", sep.outputs["X"], -1.75)
sill_x2 = math_op("LESS_THAN", sep.outputs["X"], 1.75)
is_sill = math_op("MULTIPLY", math_op("MULTIPLY", sill_z, sill_y), math_op("MULTIPLY", sill_x1, sill_x2))

# Hood center charcoal stripe framing the Supercharger (stops cleanly behind the golden nose brow!)
hood_x1 = math_op("GREATER_THAN", sep.outputs["X"], 0.68)
hood_x2 = math_op("LESS_THAN", sep.outputs["X"], 2.07)
hood_x = math_op("MULTIPLY", hood_x1, hood_x2)
hood_z = math_op("GREATER_THAN", sep.outputs["Z"], 0.99)
hood_y = math_op("LESS_THAN", abs_y, 0.43)
is_hood_stripe = math_op("MULTIPLY", math_op("MULTIPLY", hood_x, hood_z), hood_y)

pin_y1 = math_op("GREATER_THAN", abs_y, 0.455)
pin_y2 = math_op("LESS_THAN", abs_y, 0.478)
is_pinstripe = math_op("MULTIPLY", math_op("MULTIPLY", hood_x, hood_z), math_op("MULTIPLY", pin_y1, pin_y2))

is_black = math_op("MAXIMUM", is_sill, math_op("MAXIMUM", is_hood_stripe, is_pinstripe))

# Project crisp "GT351" decal cleanly onto both front fenders behind the front flares (X in [0.50, 0.84], Z in [0.68, 0.84], |Y| > 0.82)
gt_img = bpy.data.images.load(os.path.join(OUT_DIR, "gt351.png"))
gt_tex = nt.nodes.new("ShaderNodeTexImage")
gt_tex.image = gt_img
gt_tex.extension = "CLIP"
u_raw = math_op("DIVIDE", math_op("SUBTRACT", sep.outputs["X"], 0.50), 0.34)
is_right = math_op("LESS_THAN", sep.outputs["Y"], 0.0)
u_flip = math_op("SUBTRACT", 1.0, u_raw)
u_side = math_op("ADD", math_op("MULTIPLY", u_raw, is_right), math_op("MULTIPLY", u_flip, math_op("SUBTRACT", 1.0, is_right)))
v_raw = math_op("DIVIDE", math_op("SUBTRACT", sep.outputs["Z"], 0.68), 0.16)
comb = nt.nodes.new("ShaderNodeCombineXYZ")
nt.links.new(u_side, comb.inputs["X"])
nt.links.new(v_raw, comb.inputs["Y"])
nt.links.new(comb.outputs["Vector"], gt_tex.inputs["Vector"])
on_fender = math_op("GREATER_THAN", abs_y, 0.82)
gt_mask = math_op("MULTIPLY", gt_tex.outputs["Alpha"], on_fender)

mix_col = nt.nodes.new("ShaderNodeMix")
mix_col.data_type = "RGBA"
mix_col.inputs["A"].default_value = (0.72, 0.33, 0.028, 1.0)   # rich Ford Falcon XB GT Amber-Gold
mix_col.inputs["B"].default_value = (0.015, 0.015, 0.017, 1.0) # gloss black sill / charcoal hood stripe
nt.links.new(is_black, mix_col.inputs["Factor"])

mix_gt = nt.nodes.new("ShaderNodeMix")
mix_gt.data_type = "RGBA"
nt.links.new(gt_mask, mix_gt.inputs["Factor"])
nt.links.new(mix_col.outputs["Result"], mix_gt.inputs["A"])
mix_gt.inputs["B"].default_value = (0.018, 0.014, 0.010, 1.0)
nt.links.new(mix_gt.outputs["Result"], bsdf.inputs["Base Color"])

# ── 9. Render 3 crisp Cycles verification shots (Front 3/4, Dead-Front, Rear 3/4) ──
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = 16
scene.cycles.use_denoising = False
scene.render.resolution_x = 1024
scene.render.resolution_y = 576
scene.render.image_settings.file_format = "PNG"

world = bpy.data.worlds.new("PreviewWorld")
scene.world = world
world.use_nodes = True
wn = world.node_tree.nodes
wn.clear()
wout = wn.new("ShaderNodeOutputWorld")
wbg = wn.new("ShaderNodeBackground")
wsky = wn.new("ShaderNodeTexSky")
wsky.sky_type = "NISHITA"
wsky.sun_elevation = math.radians(14)
wsky.sun_rotation = math.radians(42)
wbg.inputs["Strength"].default_value = 0.20
world.node_tree.links.new(wsky.outputs["Color"], wbg.inputs["Color"])
world.node_tree.links.new(wbg.outputs["Background"], wout.inputs["Surface"])

bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, 0))
floor = bpy.context.active_object
floor.name = "_preview_floor"
fmat = bpy.data.materials.new("_floor")
fmat.use_nodes = True
fmat.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.28, 0.22, 0.16, 1.0)
fmat.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.85
floor.data.materials.append(fmat)

cam_data = bpy.data.cameras.new("PreviewCam")
cam_data.lens = 45
cam = bpy.data.objects.new("PreviewCam", cam_data)
bpy.context.collection.objects.link(cam)
scene.camera = cam

def look_at(obj, target):
    d = mathutils.Vector(target) - obj.location
    obj.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()

if not NO_PREVIEW:
    # Shot 1: Low 3/4 Front-Right (matching HotCars hero angle image.png!)
    cam.location = (4.8, -3.2, 0.82)
    look_at(cam, (0.15, 0.0, 0.82))
    scene.render.filepath = os.path.join(PREVIEW_DIR, "falcon_preview_front.png")
    bpy.ops.render.render(write_still=True)

    # Shot 2: Dead-Front low angle (matching HotCars image_3.png!)
    cam.location = (5.4, 0.0, 0.82)
    look_at(cam, (0.0, 0.0, 0.82))
    scene.render.filepath = os.path.join(PREVIEW_DIR, "falcon_preview_face.png")
    bpy.ops.render.render(write_still=True)

    # Shot 3: Rear 3/4 (matching HotCars image_4.png!)
    cam.location = (-4.8, -1.5, 0.95)
    look_at(cam, (-0.3, 0.0, 0.85))
    scene.render.filepath = os.path.join(PREVIEW_DIR, "falcon_preview_rear.png")
    bpy.ops.render.render(write_still=True)

bpy.data.objects.remove(floor, do_unlink=True)
bpy.data.objects.remove(cam, do_unlink=True)

if PREVIEW_ONLY:
    print("PREVIEW_ONLY DONE")
    sys.exit(0)

# ── 10. Bake the 3D carcass_2108R livery shader onto 2048x2048 PNG & export GLB ──
paint_objs = [o for o in converted.values() if o.type == "MESH" and any(m and m.name == "carcass_2108R" for m in o.data.materials)]
bpy.ops.object.select_all(action="DESELECT")
for o in paint_objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = converted["Main_Body"]
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.008)
bpy.ops.object.mode_set(mode="OBJECT")

bake_img = bpy.data.images.new("carcass_2108R_bake", width=2048, height=2048)
bake_node = nt.nodes.new("ShaderNodeTexImage")
bake_node.image = bake_img
nt.nodes.active = bake_node

scene.cycles.samples = 4
scene.render.bake.use_pass_direct = False
scene.render.bake.use_pass_indirect = False
scene.render.bake.use_pass_color = True
scene.render.bake.margin = 8
bpy.ops.object.bake(type="DIFFUSE")

bake_path = os.path.join(OUT_DIR, "carcass_2108R.png")
bake_img.filepath_raw = bake_path
bake_img.file_format = "PNG"
bake_img.save()

nt.nodes.clear()
out_n = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf_n = nt.nodes.new("ShaderNodeBsdfPrincipled")
bsdf_n.inputs["Metallic"].default_value = 0.28
bsdf_n.inputs["Roughness"].default_value = 0.22
tex_n = nt.nodes.new("ShaderNodeTexImage")
tex_n.image = bake_img
nt.links.new(tex_n.outputs["Color"], bsdf_n.inputs["Base Color"])
nt.links.new(bsdf_n.outputs["BSDF"], out_n.inputs["Surface"])

SOLID_TEX = {
    "outer": (30, 31, 33, 255),
    "chrome": (214, 218, 224, 255),
    "wheels": (34, 34, 37, 255),
    "suspention": (42, 42, 45, 255),
    "tubes": (28, 28, 30, 255),
    "salon_1": (38, 38, 42, 255),
    "salon_2": (34, 32, 30, 255),
    "salon_3": (44, 44, 48, 255),
    "carcass_inner": (36, 36, 38, 255),
    "glass": (165, 188, 195, 72),
    "outer_glass_FRONT": (250, 252, 255, 200),
    "outer_glass_REAR": (195, 28, 16, 220),
}
for mname, rgba in SOLID_TEX.items():
    if mname not in MATS:
        continue
    bimg = bpy.data.images.new(f"{mname}_tex", width=16, height=16, alpha=True)
    bimg.pixels = [rgba[0] / 255.0, rgba[1] / 255.0, rgba[2] / 255.0, rgba[3] / 255.0] * (16 * 16)
    p = os.path.join(OUT_DIR, f"{mname}.png")
    bimg.filepath_raw = p
    bimg.file_format = "PNG"
    bimg.save()
    mat = MATS[mname]
    mnt = mat.node_tree
    mbsdf = mnt.nodes.get("Principled BSDF")
    mtex = mnt.nodes.new("ShaderNodeTexImage")
    mtex.image = bimg
    mnt.links.new(mtex.outputs["Color"], mbsdf.inputs["Base Color"])
    if rgba[3] < 255:
        mnt.links.new(mtex.outputs["Alpha"], mbsdf.inputs["Alpha"])

for obj in bpy.data.objects:
    if obj.type == "MESH" and not obj.data.uv_layers:
        obj.data.uv_layers.new(name="UVMap")

raw_glb = os.path.join(OUT_DIR, "falcon_raw.glb")
bpy.ops.export_scene.gltf(
    filepath=raw_glb,
    export_format="GLB",
    export_yup=True,
    export_apply=False,
    export_texcoords=True,
    export_normals=True,
    export_materials="EXPORT",
)
print("EXPORTED:", raw_glb)
