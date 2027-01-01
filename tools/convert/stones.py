"""The stones from five scans of Poly Haven (CC0, see CREDITS.md): python tools/convert/stones.py <folder> public/assets

<folder> holds the unpacked .blend downloads, <name>/<name>_4k.blend with their textures. Needs the modules bpy, numpy,
scipy and pillow; scripts inside the .blend files are not run.
Every stone is seen from its middle: for each direction (octahedral map, the upper half in the middle diamond) the colour,
the normal and the distance of its surface. The game pulls its few triangles onto that, and the maps do the rest.
  stones.webp       3 x 2 stones, colour (sRGB)
  stonesRelief.webp the same, below each other normal x, y, z and ridge/hollow, grey
  stones.json       for each stone the points of its models of 720, 180, 80 and 20 triangles, in thousandths
"""
import json, os, sys
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy import ndimage
from scipy.spatial import ConvexHull, cKDTree

folder, out = sys.argv[1:3]
TILE, RIM, SUB = 480, 16, 3
CELL = TILE + 2 * RIM
# name, how high its middle lies, upside down
STONES = [('namaqualand_boulder_02', .5, False), ('namaqualand_boulder_04', .4, False), ('boulder_01', .42, False), ('rock_07', .45, False), ('stone_01', .5, False), ('rock_07', .5, True)]

def facing(u, v):
    y = 1 - abs(u) - abs(v); low = y < 0
    d = np.stack([np.where(low, (1 - abs(v)) * np.where(u < 0, -1, 1), u), y, np.where(low, (1 - abs(u)) * np.where(v < 0, -1, 1), v)], -1)
    return d / np.linalg.norm(d, axis=-1, keepdims=True)

def spot(d):  # the other way round, in texels
    q = d / abs(d).sum(-1, keepdims=True); x, y, z = q[..., 0], q[..., 1], q[..., 2]; low = y < 0
    u = np.where(low, (1 - abs(z)) * np.where(x < 0, -1, 1), x); v = np.where(low, (1 - abs(x)) * np.where(z < 0, -1, 1), z)
    return (v + 1) / 2 * TILE - .5, (u + 1) / 2 * TILE - .5

i = np.arange(-RIM, TILE + RIM); I, J = np.meshgrid(i, i); FI, FJ = I.copy(), J.copy()
for a, b in ((FI, FJ), (FJ, FI)):  # past a side the map goes on folded
    under, over = a < 0, a >= TILE
    b[under | over] = TILE - 1 - b[under | over]; a[under] = -1 - a[under]; a[over] = 2 * TILE - 1 - a[over]
rimmed = lambda m: m[FJ, FI]
blur = lambda m, s: ndimage.gaussian_filter(rimmed(m), s)[RIM:-RIM, RIM:-RIM]

def pixels(path, data):
    im = bpy.data.images.load(path); im.colorspace_settings.name = 'Non-Color' if data else 'sRGB'
    w, h = im.size; p = np.empty(w * h * im.channels, 'f4'); im.pixels.foreach_get(p)
    p = p.reshape(h, w, im.channels)[..., :3]; bpy.data.images.remove(im)
    return p.reshape(h // 2, 2, w // 2, 2, 3).mean((1, 3))  # from the bottom up, like uv

def bake(name, middle, flip):
    at = f'{folder}/{name}'; bpy.ops.wm.open_mainfile(filepath=f'{at}/{name}_4k.blend', use_scripts=False)
    me = bpy.data.objects[f'{name}_LOD0'].data; me.calc_loop_triangles(); n = len(me.loop_triangles)
    get = lambda src, key, size, kind='f4': (lambda a: (src.foreach_get(key, a), a)[1])(np.empty(len(src) * size, kind)).reshape(-1, size)
    co, loops, verts = get(me.vertices, 'co', 3), get(me.loop_triangles, 'loops', 3, 'i4'), get(me.loop_triangles, 'vertices', 3, 'i4')
    uv, nor = get(me.uv_layers.active.data, 'uv', 2)[loops], get(me.corner_normals, 'vector', 3)[loops]
    turn = np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], 'f4')  # z up to y up
    if flip: turn = np.array([[1, 0, 0], [0, -1, 0], [0, 0, -1]], 'f4') @ turn
    co, nor = co @ turn.T, nor @ turn.T
    lo, hi = co.min(0), co.max(0); co = co - [(lo[0] + hi[0]) / 2, lo[1] + (hi[1] - lo[1]) * middle, (lo[2] + hi[2]) / 2]
    co /= np.sqrt((hi - lo)[0] * (hi - lo)[2]) / 2 / .95
    co[:, 1] *= np.where(co[:, 1] < 0, 1.5, 1)  # reaches deeper into the ground, so that no end hangs over a slope
    p = co[verts]; e1, e2, d1, d2 = p[:, 1] - p[:, 0], p[:, 2] - p[:, 0], uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0]
    det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]; det[abs(det) < 1e-12] = 1e-12
    tan, bit = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) / det[:, None], (e2 * d1[:, :1] - e1 * d2[:, :1]) / det[:, None]
    tree = BVHTree.FromPolygons(co.tolist(), verts.tolist())
    diff, bump = pixels(f'{at}/textures/{name}_diff_4k.jpg', True), pixels(f'{at}/textures/{name}_nor_gl_4k.exr', True) * 2 - 1
    m = TILE * SUB; g = (np.arange(m) + .5) / m * 2 - 1; u, v = np.meshgrid(g, g); d = facing(u, v).reshape(-1, 3)
    tri, far = np.full(len(d), -1), np.zeros(len(d))
    for k, q in enumerate(d):  # from outside, so that overhangs count with their outer side
        hit = tree.ray_cast(Vector(q * 4), Vector(-q))
        if hit[0] is not None and hit[3] < 4: tri[k], far[k] = hit[2], 4 - hit[3]
    print(name, n, 'triangles, missed', round(float((tri < 0).mean()), 4))
    ok = tri >= 0; t = tri[ok]; at3 = d[ok] * far[ok][:, None]; w = at3 - p[t, 0]
    a, b, c, e, f = [(x * y).sum(1) for x, y in ((e1[t], e1[t]), (e1[t], e2[t]), (e2[t], e2[t]), (w, e1[t]), (w, e2[t]))]
    k = np.maximum(a * c - b * b, 1e-20); s, r = (c * e - b * f) / k, (a * f - b * e) / k; bar = np.stack([1 - s - r, s, r], 1)[..., None]
    tex = (uv[t] * bar).sum(1); base = (nor[t] * bar).sum(1); base /= np.linalg.norm(base, axis=1, keepdims=True)
    look = lambda im: np.stack([ndimage.map_coordinates(im[..., q], [tex[:, 1] % 1 * im.shape[0] - .5, tex[:, 0] % 1 * im.shape[1] - .5], order=1, mode='grid-wrap') for q in range(3)], 1)
    T = tan[t] - base * (tan[t] * base).sum(1, keepdims=True); T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-12
    B = np.cross(base, T); B *= np.sign((B * bit[t]).sum(1, keepdims=True)); N = look(bump); N = T * N[:, :1] + B * N[:, 1:2] + base * N[:, 2:]
    full = np.zeros((len(d), 7)); full[ok] = np.concatenate([look(diff) ** 2.2, N / np.linalg.norm(N, axis=1, keepdims=True), far[ok][:, None]], 1)
    gone = ndimage.distance_transform_edt(~ok.reshape(m, m), return_indices=True, return_distances=False)
    full = full.reshape(m, m, 7)[tuple(gone)]; under = ~ok.reshape(m, m)  # open below, where it stood in the ground
    full[under, 3:6] = 0, -1, 0; full[under, 6] = np.minimum(full[under, 6], co[:, 1].min() * -.95 / np.maximum(-d.reshape(m, m, 3)[under, 1], .05))
    full = full.reshape(TILE, SUB, TILE, SUB, 7).mean((1, 3))
    colour, normal, r = full[..., :3] ** (1 / 2.2), full[..., 3:6], full[..., 6]
    normal /= np.linalg.norm(normal, axis=-1, keepdims=True)
    ridge = np.clip(.5 + (r / blur(r, 3) - 1) * 9 + (r / blur(r, 14) - 1) * 3.2, 0, 1)
    print('  colour', (colour.mean((0, 1)) * 255).round(), 'top', r[TILE // 2, TILE // 2].round(2), 'mean', r.mean().round(2), 'most', r.max().round(2))
    return colour, normal, ridge, r

def ball(detail):  # the points of three's IcosahedronGeometry, in the order the game finds them
    t = (1 + 5 ** .5) / 2
    v = np.array([-1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, 0, 0, -1, t, 0, 1, t, 0, -1, -t, 0, 1, -t, t, 0, -1, t, 0, 1, -t, 0, -1, -t, 0, 1]).reshape(-1, 3)
    f = np.array([0, 11, 5, 0, 5, 1, 0, 1, 7, 0, 7, 10, 0, 10, 11, 1, 5, 9, 5, 11, 4, 11, 10, 2, 10, 7, 6, 7, 1, 8, 3, 9, 4, 3, 4, 2, 3, 2, 6, 3, 6, 8, 3, 8, 9, 4, 9, 5, 2, 4, 11, 6, 2, 10, 8, 6, 7, 9, 8, 1]).reshape(-1, 3)
    seen, pts, n = {}, [], detail + 1
    def add(q):
        q = q / np.linalg.norm(q); key = tuple(np.round(q * 1e4).astype(int))
        if key not in seen: seen[key] = len(pts); pts.append(q)
    for a, b, c in v[f]:
        grid = [[(lambda aj, bj: aj if i == n else aj + (bj - aj) * j / (n - i))(a + (c - a) * i / n, b + (c - b) * i / n) for j in range(n - i + 1)] for i in range(n + 1)]
        for i in range(n):
            for j in range(2 * (n - i) - 1):
                k = j // 2
                for q in ([grid[i][k + 1], grid[i + 1][k], grid[i][k]] if j % 2 == 0 else [grid[i][k + 1], grid[i + 1][k + 1], grid[i + 1][k]]): add(q)
    return np.array(pts)

def points(r, normal, detail):
    """Spread over the stone, closer together where it bends, each on the surface."""
    v = ball(detail); gap = 3.5 / np.sqrt(len(v)); s = gap / np.pi * TILE * .45
    soft = np.stack([blur(normal[..., k], min(s * .5, 15)) for k in range(3)], -1); bend = np.sqrt(sum(ndimage.sobel(soft[..., k], a) ** 2 for k in range(3) for a in (0, 1)))
    g = (np.arange(TILE) + .5) / TILE * 2 - 1; d = facing(*np.meshgrid(g, g)).reshape(-1, 3)[::3]
    weight = (.35 + bend / bend.mean()).reshape(-1)[::3]; weight = weight * (abs(d).sum(1) ** -3)
    first = v.copy()
    for _ in range(5):
        near = cKDTree(v).query(d)[1]
        to = np.stack([np.bincount(near, weight * d[:, k], len(v)) for k in range(3)], 1); to /= np.linalg.norm(to, axis=1, keepdims=True) + 1e-12
        v = v + .6 * (to - v); off = v - first; l = np.linalg.norm(off, axis=1, keepdims=True); v = first + off * np.minimum(1, gap * .33 / np.maximum(l, 1e-9)); v /= np.linalg.norm(v, axis=1, keepdims=True)
    flat = blur(r, max(s * .24, .5)); far = ndimage.map_coordinates(np.pad(flat, 1, 'edge'), [q + 1 for q in spot(v)], order=1)
    return v * far[:, None]

def volume(p, detail):
    a, b, c = p[ConvexHull(ball(detail)).simplices].transpose(1, 0, 2); return abs((np.cross(a, b) * c).sum(1)).sum() / 6

sheet, relief, data = np.zeros((2 * CELL, 3 * CELL, 3)), np.zeros((4, 2 * CELL, 3 * CELL)), []
for k, (name, middle, flip) in enumerate(STONES):
    colour, normal, ridge, r = bake(name, middle, flip); y, x = k // 3 * CELL, k % 3 * CELL
    sheet[y:y + CELL, x:x + CELL] = rimmed(colour)
    for c in range(3): relief[c, y:y + CELL, x:x + CELL] = rimmed(normal[..., c]) * .5 + .5
    relief[3, y:y + CELL, x:x + CELL] = rimmed(ridge)
    models = [(q, points(r, normal, q)) for q in (5, 2, 1, 0)]; full = volume(models[0][1], 5)
    # fewer triangles cut corners: all models of a stone are made as large as the full one
    data.append({'from': name, 'points': [(p * (full / volume(p, q)) ** (1 / 3) * 1000).round().astype(int).reshape(-1).tolist() for q, p in models]})
Image.fromarray((sheet * 255).round().astype('u1')).save(f'{out}/stones.webp', quality=80, method=6)
Image.fromarray((np.concatenate(relief, 0).clip(0, 1) * 255).round().astype('u1')).convert('RGB').save(f'{out}/stonesRelief.webp', quality=78, method=6)
json.dump({'tile': TILE, 'rim': RIM, 'stones': data}, open(f'{out}/stones.json', 'w'), separators=(',', ':'))
for f in ('stones.webp', 'stonesRelief.webp', 'stones.json'): print(f, os.path.getsize(f'{out}/{f}') // 1024, 'KB')
