"""Shapes and paints the hills between the drivable square and the ranges on the skyline. Writes public/assets/hills.bin (heights
of a mesh in rings, read by src/world/hills.ts) and hills.webp (its colours, light and shadow included, one column per direction).

Between the woods and the mountains lies open steppe: trees thin out from closed stands to single ones, a braided river comes out of
a valley between its old terraces, pale fans spread below the gullies, and two cart tracks lead away.

    pip install numpy scipy pillow && python3 tools/convert/hills.py [--draft]

The heights are those around the track (public AWS Terrarium tiles, as altai-dem.bin), raised behind the square, with gullies, rock and
woods that the survey does not know. The light is the sun of conditions.json: after a change there, run this again.
"""
import json
import math
import sys
import types
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree

import mountains as m
from mountains import Field, carve, crag, gaussian_filter, noise, shade, smooth, square, survey

ROOT = m.ROOT
HALF, OUT = 900, 6480  # the drivable square, the last ring (m)
COLUMNS, ROWS = 1536, 65  # of the mesh: square tiles of 64, which are thinned where the land is even
COARSE = .0018  # what may be wrong with its shape (m per m of distance)
WIDE, HIGH = (2048, 256) if "--draft" in sys.argv else (4096, 512)  # of the picture
FINE = 2
STEP = 4.0
RIVERS = ((3500., -2300.), (-900., -5600.))  # where they enter
HERDS = ((1330., -120., 26, 34, (.62, .58, .50)), (-560., -1290., 15, 42, (.11, .075, .05)), (1650., 620., 30, 30, (.60, .57, .50)))
TRACKS = (((905., -240.), (3100., -3300.)), ((-420., -905.), (-1500., -4300.)))  # from, to


def rings(u, v):
    """Where a point of the picture or of the mesh lies: u once round the border of the square, v from there to the last ring. As in hills.ts."""
    side = np.minimum(np.floor(u * 4), 3).astype(int)
    d = (2 * (u * 4 - side) - 1) * HALF
    x, z = np.choose(side, (HALF + 0 * d, -d, -HALF + 0 * d, d)), np.choose(side, (d, HALF + 0 * d, -d, -HALF + 0 * d))
    far = np.hypot(x, z)
    k = (OUT / far) ** v
    return (x * k).astype(np.float32), (z * k).astype(np.float32)


def plant(x, z, dens):
    """Trees at `dens` (1 = closed wood), one at most per cell of 9 m: height of their crowns over the ground (m), and where they
    stand: x, z, size, 1 for one that stands free."""
    cell, out = 9.0, np.zeros_like(x)
    i0, j0 = np.floor(x / cell).astype(np.int32), np.floor(z / cell).astype(np.int32)
    lo, n = int(i0.min()) - 1, int(i0.max() - i0.min()) + 3
    pick = np.random.default_rng(7).random((4, n, n)).astype(np.float32)
    jj, ii = np.mgrid[lo:lo + n, lo:lo + n].astype(np.float32)
    tx, tz = (ii + .15 + .7 * pick[0]) * cell, (jj + .15 + .7 * pick[1]) * cell
    here = Field(dens.astype(np.float32), -float(x[0, 0]), STEP).at(tx, tz)
    size = .62 + .5 * pick[3] ** 1.4
    size[pick[2] > here * .92] = 0

    def band(b):
        s = slice(b, b + 300)
        for p in (-1, 0, 1):
            for q in (-1, 0, 1):
                j, i = j0[s] - lo + q, i0[s] - lo + p
                g = size[j, i]
                d = np.hypot(x[s] - tx[j, i], z[s] - tz[j, i]) / (5.2 * np.maximum(g, .1))
                out[s] = np.maximum(out[s], np.where(g > 0, 17 * g * np.clip(1.15 - d, 0, 1), 0))

    with ThreadPoolExecutor(3) as pool:
        list(pool.map(band, range(0, len(x), 300)))
    k = size > 0
    return out, np.stack([tx[k], tz[k], size[k], here[k] < .45], 1)


def way(h, half, start, goal, hard):
    """The easiest way over the land from a point to one of `goal` (a mask on the coarse grid), as smooth points 4 m apart.
    hard(height, climb per metre) is what a metre costs."""
    k = 7
    a = h[::k, ::k]
    n, step = len(a), STEP * k
    ids = np.arange(n * n).reshape(n, n)
    rows, cols, cost = [], [], []
    for dj, di in ((0, 1), (1, 0), (1, 1), (1, -1)):
        p = (slice(0, n - dj), slice(max(0, -di), n - max(0, di)))
        q = (slice(dj, n), slice(max(0, di), n + min(0, di)))
        long = step * math.hypot(di, dj)
        up = (a[q] - a[p]) / long
        rows += [ids[p].ravel(), ids[q].ravel()]
        cols += [ids[q].ravel(), ids[p].ravel()]
        cost += [(long * hard(a[q], up)).ravel(), (long * hard(a[p], -up)).ravel()]
    graph = coo_matrix((np.concatenate(cost), (np.concatenate(rows), np.concatenate(cols))), (n * n, n * n)).tocsr()
    i, j = (int(round((v + half) / step)) for v in start)
    far, back = dijkstra(graph, indices=j * n + i, return_predecessors=True)
    at = int(np.where(goal(a, np.arange(n) * step - half).ravel(), far, np.inf).argmin())
    path = []
    while at >= 0:
        path.append(at)
        at = back[at]
    path = np.array(path[::-1])
    p = np.stack([path % n, path // n], 1) * step - half
    p = gaussian_filter(np.repeat(p, k, 0).astype(float), (9, 0), mode="nearest")
    return p


def corners(tile):
    """Every triangle of a tile halved again and again along its longest side: that side's ends, its middle and the middles of the halves."""
    out = []

    def split(a, b, c):
        size = abs(a[0] - c[0]) + abs(a[1] - c[1])
        if size < 2:
            return
        mid = ((a[0] + b[0]) // 2, (a[1] + b[1]) // 2)
        finer = abs(c[0] - mid[0]) + abs(c[1] - mid[1]) > 1
        out.append((a, b, mid, ((a[0] + c[0]) // 2, (a[1] + c[1]) // 2) if finer else None, ((b[0] + c[0]) // 2, (b[1] + c[1]) // 2) if finer else None, size))
        split(c, a, mid)
        split(b, c, mid)

    split((0, 0), (tile, tile), (tile, 0))
    split((tile, tile), (0, 0), (0, tile))
    return sorted(out, key=lambda t: t[5])  # the smallest first


def thin(heights):
    """The points of the mesh that are needed for its shape as seen from the square: where one is, the triangle around it is halved."""
    tile = ROWS - 1
    closed = np.concatenate([heights, heights[:, :1]], 1)
    x, z = rings(*np.meshgrid(np.arange(COLUMNS + 1) / COLUMNS, np.arange(ROWS) / tile))
    away = np.maximum(np.hypot(np.maximum(np.abs(x) - HALF, 0), np.maximum(np.abs(z) - HALF, 0)), 60)
    plan, wrong = corners(tile), np.zeros_like(closed)
    wrong[0] = 9  # the border itself stays as it is
    for turn in range(6):
        before = wrong.copy()
        for c in range(0, COLUMNS, tile):
            h, w, d = (q[:, c:c + tile + 1].tolist() for q in (closed, wrong, away))
            for a, b, m_, l, r, _ in plan:
                e = abs(h[m_[1]][m_[0]] - (h[a[1]][a[0]] + h[b[1]][b[0]]) / 2) / d[m_[1]][m_[0]]
                if l:
                    e = max(e, w[l[1]][l[0]], w[r[1]][r[0]])
                if e > w[m_[1]][m_[0]]:
                    w[m_[1]][m_[0]] = e
            wrong[:, c:c + tile + 1] = w
        # neighbours agree along their common side, or there would be cracks
        wrong[:, 0] = wrong[:, -1] = np.maximum(wrong[:, 0], wrong[:, -1])
        if turn and (wrong == before).all():
            break
    return wrong[:, :-1] > COARSE


def main():
    m.LAT, m.LON, m.EYE = 49.305, 84.1113, (0.0, 0.0)  # the track (altai-dem.json)
    to, _, _ = m.sun()
    half = 7000
    at = np.arange(-half, half + STEP / 2, STEP, dtype=np.float32)
    z, x = np.meshgrid(at, at, indexing="ij")
    r = np.hypot(x, z)
    h = np.maximum(square(survey(13, half + 800), half, STEP, blur=.8) * .8 - 311.5, -8)  # as altai-horizon.bin
    # behind the square the land rises higher than in the survey, and its broad backs break into ridges
    out = smooth(950, 2700, r)
    swell = np.maximum(h - 22, 0)
    ridge = 1 - np.abs(2 * noise(x / 1150 + 4.3, z / 1150 + 1.7) - 1)
    spur = 1 - np.abs(2 * noise(x / 480 + .3 * z / 480, z / 480 + 8.1) - 1)
    h = h + swell * out * (.10 + .95 * ridge + .38 * spur - .35)
    plain = h
    h = carve(h, half, STEP, (620, 340, 190, 104, 56), .15)
    h = crag(h, half, STEP, 60, 300)
    h = plain + (h - plain) * smooth(920, 1120, r) * smooth(3, 30, plain)
    # two rivers run down to the lake on beds of gravel; what they cut when they were higher stands as terraces beside them
    wet = lambda a, _: a < -1
    down = lambda a, up: .2 + (np.maximum(a, 0) / 45) ** 2 + 60 * np.maximum(up, 0) + 3 * np.abs(up)
    runs = [way(gaussian_filter(h, 10), half, s, wet, down) for s in RIVERS]
    near = np.full(h.shape, 9e3, np.float32)
    for p in runs:
        level = np.minimum.accumulate(Field(gaussian_filter(h, 12), half, STEP).at(*(p.T.astype(np.float32))))
        level = gaussian_filter(np.maximum(level, 0), 25)
        d, i = cKDTree(p).query(np.stack([x, z], -1)[r < 6800], distance_upper_bound=700, workers=2)
        i = np.minimum(i, len(p) - 1)
        full = np.full(h.shape, 9e3, np.float32)
        full[r < 6800] = np.where(np.isfinite(d), d, 9e3)
        base = np.zeros(h.shape, np.float32)
        base[r < 6800] = level[i]
        # the banks wander
        e = full + 90 * (noise(x / 170, z / 170 + 3) - .5) + 30 * (noise(x / 47 + 5, z / 47) - .5)
        step = base + .6 + 5 * smooth(95, 112, e) + 7 * smooth(205, 226, e) + 9 * smooth(330, 356, e) + np.maximum(e - 356, 0) * .25
        cut = np.minimum(h, step)
        h = np.where(full < 690, h + (cut - h) * smooth(930, 1200, r), h)
        near = np.minimum(near, e)
        print("river", p[0].round(), p[-1].round(), len(p))
    # cart tracks look for flat ground
    flat = lambda a, up: 1 + 160 * up * up + 30 * (a < 1)
    lanes = [way(gaussian_filter(h, 6), half, s, lambda a, at, e=e: np.hypot(at[None] - e[0], at[:, None] - e[1]) < 60, flat) for s, e in TRACKS]
    h = np.where(r > 5300, np.minimum(h, 8) + np.maximum(h - 8, 0) * (1 - smooth(5500, 6700, r)), h)

    big = (h - gaussian_filter(h, 160 / STEP)) / 30
    small = (h - gaussian_filter(h, 28 / STEP)) / 6
    gz, gx = np.gradient(gaussian_filter(h, 1.5), STEP)
    ny = 1 / np.sqrt(gx * gx + gz * gz + 1)
    loose = gaussian_filter(smooth(.72, .9, 1 - ny + .5) * smooth(30, 60, h), 130 / STEP)  # rubble comes from above
    shady = (gx * to[0] + gz * to[2]) * ny
    n1, n2, n3 = noise(x / 640, z / 640), noise(x / 150 + 9, z / 150), noise(x / 33, z / 33 + 5)
    # woods on the slopes that look away from the sun and in the gullies, never on the sunny backs
    wood = smooth(28, 60, h + 24 * (n2 - .5)) * smooth(.06, .26, shady * 1.15 + (n1 - .5) * .62 + (n2 - .5) * .26 + (n3 - .5) * .12 - np.clip(big, -1, 1) * .30 + .15)
    wood *= smooth(.62, .74, ny) * smooth(930, 1050, r)
    # closed stands, groups at their edges, single trees far out on the steppe; the nearer woods reach on from those in the square
    wood = np.maximum(wood, smooth(52, 74, h) * smooth(200, 420, x) * smooth(420, 300, z) * smooth(2100, 1000, r) * smooth(.34, .62, .6 * n1 + .4 * n2 + .1 * shady) * smooth(.6, .7, ny))
    wood *= smooth(60, 120, near)
    halo = gaussian_filter(wood, 42 / STEP)
    dens = np.maximum(smooth(.30, .75, wood), np.clip(halo * .55, 0, .3) * smooth(.35, .7, n3 * .6 + n2 * .5) + .006 * smooth(10, 20, h))
    dens = np.maximum(dens, .22 * smooth(64, 76, near) * smooth(125, 95, near) * smooth(.45, .62, n3)) * smooth(905, 925, np.maximum(np.abs(x), np.abs(z)) + r * .0)
    canopy, trees = plant(x, z, dens)
    wood = smooth(.25, .8, wood)
    top = h + canopy
    over = shade(top, STEP, to)

    ground = {k: Field(v.astype(np.float32), half, STEP) for k, v in dict(h=h, top=top, over=over, big=big, small=small, wood=wood, canopy=canopy, near=near, loose=loose).items()}
    u, v = np.meshgrid(np.arange(COLUMNS) / COLUMNS, np.arange(ROWS) / (ROWS - 1))
    px, pz = rings(u, v)
    # far stands lift the land a little, close ones are trees of their own
    heights = (h_ := ground["h"].at(px, pz)) + Field(gaussian_filter(wood, 6), half, STEP).at(px, pz) * 9 * smooth(1500, 2400, np.hypot(px, pz))
    kept = thin(heights)
    print("points kept", kept.mean())
    heights = np.clip(np.round((heights + 20) * 64), 0, 65535).astype("<u2")
    print("heights", h_.min(), h_.max())
    # the trees next to the square as x, z (m), size and kind
    far = np.hypot(trees[:, 0], trees[:, 1])
    square_ = np.maximum(np.abs(trees[:, 0]), np.abs(trees[:, 1]))
    keep = (square_ > HALF + 4) & (far < 2000) & (m.rng.random(len(far)) < (1 - smooth(1000, 1900, far)) * np.where(trees[:, 3] > 0, 1, .55))
    trees = trees[keep]
    print("trees", len(trees))
    trees = np.stack([np.round(trees[:, 0] * 8), np.round(trees[:, 1] * 8), np.round(trees[:, 2] * 100) + 256 * trees[:, 3]], 1).astype("<i2")
    (ROOT / "assets/hills.bin").write_bytes(heights.tobytes() + np.packbits(kept, bitorder="little").tobytes() + trees.tobytes())

    u, v = np.meshgrid((np.arange(WIDE * FINE) + .5) / WIDE / FINE, (np.arange(HIGH * FINE) + .5) / HIGH / FINE)
    x, z = rings(u, v)
    r = np.hypot(x, z)
    get = lambda k: ground[k].at(x, z)
    h, wood, big, small = get("h"), get("wood"), np.clip(get("big"), -1.5, 1.5), np.clip(get("small"), -1.5, 1.5)
    q = np.clip(r * .0022, 3, 12)
    tall = smooth(980, 1500, r)  # nearer trees stand there themselves, the picture has only their ground and shade
    top = types.SimpleNamespace(at=lambda a, b: ground["h"].at(a, b) + ground["canopy"].at(a, b) * tall)
    gx, gz = (top.at(x + q, z) - top.at(x - q, z)) / 2 / q, (top.at(x, z + q) - top.at(x, z - q)) / 2 / q
    ny = 1 / np.sqrt(gx * gx + gz * gz + 1)
    nx, nz = -gx * ny, -gz * ny
    bare = ground["h"]
    gx, gz = (bare.at(x + q, z) - bare.at(x - q, z)) / 2 / q, (bare.at(x, z + q) - bare.at(x, z - q)) / 2 / q
    steep = 1 / np.sqrt(gx * gx + gz * gz + 1)
    sunlit = smooth(-5, 7, top.at(x, z) - get("over")) * np.maximum(nx * to[0] + ny * to[1] + nz * to[2], 0)
    n1, n2, n3, n4 = noise(x / 560 + 2, z / 560), noise(x / 140 + 9, z / 140), noise(x / 36, z / 36 + 5), noise(x / 11, z / 11)
    c3 = lambda *w: np.array(w, np.float32)
    lerp = lambda p, w, k: p + (w - p) * k[..., None]
    far = smooth(900, 1700, r)
    # the steppe: as the ground in the square where it meets it, farther out dry on the backs and green where the water runs
    mixed = .34 * n1 + .3 * n2 + .22 * n3 + .14 * n4
    dry = np.clip(.5 + (1.5 + 1.1 * far) * (mixed - .5) + far * (.32 * np.clip(big, -1, 1) + .22 * np.clip(small, -1, 1)) + .18 * sunlit, 0, 1)
    grass = lerp(c3(.135, .195, .070), c3(.285, .295, .115), dry)
    hill = lerp(c3(.112, .138, .048), c3(.365, .285, .125), dry)
    out = lerp(grass, hill, far * .92)
    # bushes in the gullies
    near, loose = get("near"), np.clip(get("loose") * 2.2, 0, 1)
    # fans of rubble below the gullies, pale and dry
    fan = loose * smooth(.955, .985, steep) * smooth(.42, .68, .45 * n2 + .55 * n3) * smooth(5, 14, h)
    out = lerp(out, c3(.36, .315, .225), fan * .62)
    # lush along the water: the lake, the rivers and their lower terraces
    lush = np.maximum(smooth(7, 1.5, h), smooth(200, 110, near)) * smooth(900, 1100, r) * smooth(.25, .6, .5 * n2 + .5 * n3 + .1)
    out = lerp(out, lerp(c3(.085, .150, .040), c3(.170, .215, .068), n3), lush * .75)
    bush = smooth(.56, .70, n4 * .5 + n3 * .32 + n2 * .18 - .15 * np.clip(big + small, -1, 1)) * smooth(15, 50, h) * smooth(950, 1400, r)
    out = lerp(out, c3(.058, .078, .030), bush * .55)
    # where it is steep the ground is broken: scree, and rock in beds
    beds = noise((h + .25 * x) / 7 + n3 * 1.5, n2 * 6)
    rock = lerp(c3(.125, .115, .105), c3(.305, .275, .240), np.clip(.15 + .5 * beds + .5 * n3, 0, 1))
    scree = lerp(out, c3(.285, .255, .205), np.full_like(r, .8))
    out = lerp(out, scree, smooth(.86, .76, steep + .10 * (n3 - .5)) * smooth(.30, .62, n2 * .5 + n3 * .5 + .25 * np.clip(small, -1, 1)) * smooth(25, 70, h))
    out = lerp(out, rock, smooth(.79, .70, steep + .09 * (n3 - .5) - .035 * np.clip(small, -1, 1)) * smooth(20, 60, h))
    # the bed of the river: bars of gravel between threads of water that part and meet
    bed = smooth(66, 54, near) * smooth(930, 1000, r)
    out = lerp(out, lerp(c3(.235, .220, .195), c3(.46, .43, .38), np.clip(.5 * n3 + .5 * n4 + .1, 0, 1)), bed * (.55 + .45 * smooth(.3, .5, n4 * .4 + n3 * .6)))
    thread = lambda a, b, w: 1 - smooth(w, w + .05, np.abs(noise(x / a + b, z / a - b) - .5))
    water = bed * np.maximum(thread(74, 3.7, .035), thread(41, 9.2, .03) * .9) * smooth(62, 48, near)
    # cart tracks: two ruts, worn through here and there
    points = np.concatenate([np.repeat(p, 4, 0) + np.diff(np.concatenate([p, p[-1:]]), axis=0).repeat(4, 0) * np.tile(np.arange(4) / 4, len(p))[:, None] for p in lanes])
    off = np.minimum(cKDTree(points).query(np.stack([x, z], -1).reshape(-1, 2), distance_upper_bound=14, workers=2)[0].reshape(x.shape), 99)
    rut = np.where(r < 1900, smooth(1.0, .5, np.abs(off - 1.0)), .6 * smooth(2.8, 1.6, off)) * (.55 + .45 * n3)
    out = lerp(out, c3(.40, .335, .235), rut * .8 * (1 - bed))
    canopy = get("canopy") * tall
    crowns = lerp(c3(.032, .052, .022), c3(.135, .150, .046), np.clip(.55 * noise(x / 23, z / 23 + 3) + .25 * n4 + .07 * (canopy - 9), 0, 1))
    out = lerp(out, crowns, smooth(.6, 2.6, canopy))
    out = lerp(out, c3(.075, .085, .036), (wood * .5) * (1 - smooth(.6, 2.6, canopy)))  # the ground in the wood
    # herds: cattle and sheep as specks
    for cx, cz, many, wide, tone in HERDS:
        g = np.random.default_rng(int(abs(cx + cz)))
        for hx, hz in np.stack([cx + g.normal(0, wide, many), cz + g.normal(0, wide * .7, many)], 1):
            near_ = (np.abs(x - hx) < 3) & (np.abs(z - hz) < 3)
            out[near_] = lerp(out[near_], np.array(tone, np.float32) * (.7 + .6 * g.random()), smooth(1.5, .8, np.hypot(x[near_] - hx, z[near_] - hz)))
    open_ = np.clip(.80 + .24 * np.clip(big, -1, 1) + .24 * np.clip(small, -1, 1), .3, 1.15) * (.5 + .5 * ny)
    side = np.clip(1 + .5 * (nx * to[0] + nz * to[2]), .4, 1.6)  # the sky is brighter round the sun
    glow = c3(1.95, 1.50, 1.0) * sunlit[..., None] + c3(.40, .46, .55) * (open_ * side)[..., None] + c3(.05, .05, .03) * (1 - ny)[..., None]
    out = out * glow * GAIN
    # the haze of the game lies over all this: what is to be seen through it needs stronger contrasts
    hazy = (1.3 * smooth(950, 2200, r) - .7 * smooth(2400, 4200, r))[..., None]
    light = out @ c3(.25, .6, .15)
    out = out * np.maximum(1 + (1 - .115 / np.maximum(light, .02)) * hazy[..., 0], .42)[..., None]
    # water mirrors the sky, brightest towards the sun
    gleam = np.clip((x * to[0] + z * to[2]) / r, 0, 1)[..., None]
    out = lerp(out, c3(.36, .42, .48) * (1 - gleam) + c3(.80, .66, .45) * gleam, np.clip(water, 0, 1) * .9)
    # the air up to there is the game's own haze; only the blue of it is missing there
    air = 1 - np.exp(-np.maximum(r - 1200, 0)[..., None] / 26000 * c3(.5, .9, 1.5))
    out = out * (1 - air) + c3(.30, .37, .46) * air
    out = out.reshape(HIGH, FINE, WIDE, FINE, 3).mean((1, 3))
    print("colour", out.reshape(-1, 3).mean(0), out.max())
    w = np.clip(out, 0, 1)
    w = np.where(w <= .0031308, w * 12.92, 1.055 * w ** (1 / 2.4) - .055)
    image = Image.fromarray((w * 255 + m.rng.random(w.shape) * .6 + .2).astype(np.uint8))
    image.save(ROOT / "assets/hills.webp", quality=90, method=6)
    (ROOT / "assets/hills.json").write_text(json.dumps({"source": "AWS Terrarium DEM, 49.305 N 84.1113 E", "sun": [round(float(q), 4) for q in to], "columns": COLUMNS, "rows": ROWS, "out": OUT, "low": -20, "unit": 1 / 64, "trees": len(trees)}) + "\n")
    print(image.size, *(Path(ROOT / f"assets/hills.{e}").stat().st_size for e in ("webp", "bin", "json")))


GAIN = 1.0

if __name__ == "__main__":
    main()
