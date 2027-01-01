"""Shapes and paints the hills between the drivable square and the ranges on the skyline. Writes public/assets/hills.bin (heights
of a mesh in rings, read by src/world/hills.ts) and hills.webp (its colours, light and shadow included, one column per direction).

    pip install numpy scipy pillow && python3 tools/convert/hills.py [--draft]

The heights are those around the track (public AWS Terrarium tiles, as altai-dem.bin), raised behind the square, with gullies, rock and
woods that the survey does not know. The light is the sun of conditions.json: after a change there, run this again.
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import mountains as m
from mountains import Field, carve, crag, gaussian_filter, noise, shade, smooth, square, survey

ROOT = m.ROOT
HALF, OUT = 900, 6480  # the drivable square, the last ring (m)
COLUMNS, ROWS = 1536, 65  # of the mesh: square tiles of 64, which are thinned where the land is even
COARSE = .0018  # what may be wrong with its shape (m per m of distance)
WIDE, HIGH = (2048, 256) if "--draft" in sys.argv else (4096, 512)  # of the picture
FINE = 2
STEP = 4.0


def rings(u, v):
    """Where a point of the picture or of the mesh lies: u once round the border of the square, v from there to the last ring. As in hills.ts."""
    side = np.minimum(np.floor(u * 4), 3).astype(int)
    d = (2 * (u * 4 - side) - 1) * HALF
    x, z = np.choose(side, (HALF + 0 * d, -d, -HALF + 0 * d, d)), np.choose(side, (d, HALF + 0 * d, -d, -HALF + 0 * d))
    far = np.hypot(x, z)
    k = (OUT / far) ** v
    return (x * k).astype(np.float32), (z * k).astype(np.float32)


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
    h = carve(h, half, STEP, (620, 340, 190, 104, 56), .115)
    h = crag(h, half, STEP, 60, 300)
    h = plain + (h - plain) * smooth(930, 1500, r) * smooth(3, 30, plain)
    h = np.where(r > 5300, np.minimum(h, 8) + np.maximum(h - 8, 0) * (1 - smooth(5500, 6700, r)), h)

    big = (h - gaussian_filter(h, 160 / STEP)) / 30
    small = (h - gaussian_filter(h, 28 / STEP)) / 6
    gz, gx = np.gradient(gaussian_filter(h, 1.5), STEP)
    ny = 1 / np.sqrt(gx * gx + gz * gz + 1)
    shady = (gx * to[0] + gz * to[2]) * ny
    n1, n2, n3 = noise(x / 640, z / 640), noise(x / 150 + 9, z / 150), noise(x / 33, z / 33 + 5)
    # woods on the slopes that look away from the sun and in the gullies, never on the sunny backs
    wood = smooth(28, 60, h + 24 * (n2 - .5)) * smooth(.06, .26, shady * 1.15 + (n1 - .5) * .62 + (n2 - .5) * .26 + (n3 - .5) * .12 - np.clip(big, -1, 1) * .17 + .055)
    wood *= smooth(.62, .74, ny) * smooth(930, 1050, r)
    # single trees at their edges
    crown = noise(x / 11.5, z / 11.5)
    wood = smooth(.3, .62, wood + .9 * (crown - .5) * (1 - np.abs(2 * wood - 1)))
    canopy = gaussian_filter(wood, 1.2) * (6.5 + 7.5 * crown)
    top = h + canopy
    over = shade(top, STEP, to)

    ground = {k: Field(v.astype(np.float32), half, STEP) for k, v in dict(h=h, top=top, over=over, big=big, small=small, wood=wood).items()}
    u, v = np.meshgrid(np.arange(COLUMNS) / COLUMNS, np.arange(ROWS) / (ROWS - 1))
    px, pz = rings(u, v)
    heights = (h_ := ground["h"].at(px, pz)) + ground["wood"].at(px, pz) * 9
    kept = thin(heights)
    print("points kept", kept.mean())
    heights = np.clip(np.round((heights + 20) * 64), 0, 65535).astype("<u2")
    print("heights", h_.min(), h_.max())
    (ROOT / "assets/hills.bin").write_bytes(heights.tobytes() + np.packbits(kept, bitorder="little").tobytes())

    u, v = np.meshgrid((np.arange(WIDE * FINE) + .5) / WIDE / FINE, (np.arange(HIGH * FINE) + .5) / HIGH / FINE)
    x, z = rings(u, v)
    r = np.hypot(x, z)
    get = lambda k: ground[k].at(x, z)
    h, wood, big, small = get("h"), get("wood"), np.clip(get("big"), -1.5, 1.5), np.clip(get("small"), -1.5, 1.5)
    q = np.clip(r * .0022, 3, 12)
    top = ground["top"]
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
    far = smooth(900, 2200, r)
    # the steppe: as the ground in the square where it meets it, farther out dry on the backs and green where the water runs
    mixed = .34 * n1 + .3 * n2 + .22 * n3 + .14 * n4
    dry = np.clip(.5 + 1.5 * (mixed - .5) + far * (.32 * np.clip(big, -1, 1) + .22 * np.clip(small, -1, 1)) + .18 * sunlit, 0, 1)
    grass = lerp(c3(.135, .195, .070), c3(.285, .295, .115), dry)
    hill = lerp(c3(.120, .150, .052), c3(.330, .268, .118), dry)
    out = lerp(grass, hill, far * .85)
    # bushes in the gullies
    bush = smooth(.56, .70, n4 * .5 + n3 * .32 + n2 * .18 - .15 * np.clip(big + small, -1, 1)) * smooth(15, 50, h) * smooth(950, 1400, r)
    out = lerp(out, c3(.058, .078, .030), bush * .55)
    # where it is steep the ground is broken: scree, and rock in beds
    beds = noise((h + .25 * x) / 7 + n3 * 1.5, n2 * 6)
    rock = lerp(c3(.125, .115, .105), c3(.305, .275, .240), np.clip(.15 + .5 * beds + .5 * n3, 0, 1))
    scree = lerp(out, c3(.285, .255, .205), np.full_like(r, .8))
    out = lerp(out, scree, smooth(.86, .76, steep + .10 * (n3 - .5)) * smooth(.30, .62, n2 * .5 + n3 * .5 + .25 * np.clip(small, -1, 1)) * smooth(25, 70, h))
    out = lerp(out, rock, smooth(.79, .70, steep + .09 * (n3 - .5) - .035 * np.clip(small, -1, 1)) * smooth(20, 60, h))
    crowns = lerp(c3(.030, .050, .022), c3(.115, .135, .042), np.clip(.9 * noise(x / 9, z / 9 + 3) + .5 * (n2 - .5), 0, 1))
    out = lerp(out, crowns, wood * .96)
    open_ = np.clip(.80 + .24 * np.clip(big, -1, 1) + .24 * np.clip(small, -1, 1), .3, 1.15) * (.5 + .5 * ny)
    side = np.clip(1 + .5 * (nx * to[0] + nz * to[2]), .4, 1.6)  # the sky is brighter round the sun
    glow = c3(1.95, 1.50, 1.0) * sunlit[..., None] + c3(.40, .46, .55) * (open_ * side)[..., None] + c3(.05, .05, .03) * (1 - ny)[..., None]
    out = out * glow * GAIN
    # the air up to there is the game's own haze; only the blue of it is missing there
    air = 1 - np.exp(-np.maximum(r - 1200, 0)[..., None] / 26000 * c3(.5, .9, 1.5))
    out = out * (1 - air) + c3(.30, .37, .46) * air
    out = out.reshape(HIGH, FINE, WIDE, FINE, 3).mean((1, 3))
    print("colour", out.reshape(-1, 3).mean(0), out.max())
    w = np.clip(out, 0, 1)
    w = np.where(w <= .0031308, w * 12.92, 1.055 * w ** (1 / 2.4) - .055)
    image = Image.fromarray((w * 255 + m.rng.random(w.shape) * .6 + .2).astype(np.uint8))
    image.save(ROOT / "assets/hills.webp", quality=90, method=6)
    (ROOT / "assets/hills.json").write_text(json.dumps({"source": "AWS Terrarium DEM, 49.305 N 84.1113 E", "sun": [round(float(q), 4) for q in to], "columns": COLUMNS, "rows": ROWS, "out": OUT, "low": -20, "unit": 1 / 64}) + "\n")
    print(image.size, *(Path(ROOT / f"assets/hills.{e}").stat().st_size for e in ("webp", "bin", "json")))


GAIN = 1.0

if __name__ == "__main__":
    main()
