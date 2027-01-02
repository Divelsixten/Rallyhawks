"""Paints the ranges on the skyline: the real Kuray basin in the Altai (50.2 N, 87.9 E), seen from its floor, with the
North Chuya range and its glaciers to the south. Where the basin is open or its rim flat, ranges around two other valleys of the Altai
stand in its place (VIEWS). Writes public/assets/mountains.webp (the three ranges,
each in two halves) and mountains.json (where they lie in it, and the height of each skyline, which src/world/mountains.ts cuts them out with).

    pip install numpy scipy pillow && python3 tools/convert/mountains.py [--draft <name>]

The heights come from the public AWS Terrarium tiles. Gullies finer than those know are carved down the slopes. Light,
cast shadows and haze are painted in for the sun and the haze of conditions.json: after a change there, run this again.
The view is cut into three ranges by distance, along the valleys between them, so that they shift against each other as the car moves.
"""
import io
import json
import math
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates, median_filter, minimum_filter1d

ROOT = Path(__file__).parents[2] / "public"
LAT, LON = 50.20, 87.95
EYE = (-5000.0, 2000.0)  # east, south of it (m)
# lat, lon, eye, how much higher than in the survey, turn: the picture's azimuth 0 (the game's east) looks this many degrees south of east there; then the directions
# of the picture in which its mountains stand: they rise from the first to the second and sink from the third to the fourth. The last one stands in front.
VIEWS = (
    (LAT, LON, EYE, 1.22, 20, ((36, 58, 142, 164), (202, 226, 322, 340))),
    (50.20, 85.75, (0.0, 0.0), 1.65, 72, ((132, 156, 208, 232),)),  # the Uimon steppe, to the Terekta range
    (50.90, 88.20, (0.0, 0.0), 1.22, 265, ((318, 342, 398, 418),)),  # towards the Shapshal range
)
DRAFT = "--draft" in sys.argv
SHEET = 1024 if DRAFT else 4096  # the picture's width
GUTTER = 8
WIDE = 2 * (SHEET - 2 * GUTTER)  # pixels around
FINE = 1 if DRAFT else 2  # samples per pixel each way
LOW = -.6  # degrees: the lowest row
BRIGHT = 1.35  # the picture's white
RANGES = ((10500, 16500), (21000, 31000))  # where the cuts between the ranges may run (m)


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


# ---------------------------------------------------------------- heights

def survey(z, half):
    """Mosaic of tiles around the eye: heights, metres per pixel, the eye's pixel."""
    n = 2 ** z
    m = 40075016.7 * math.cos(math.radians(LAT)) / 256 / n
    cx = (LON + 180) / 360 * n * 256 + EYE[0] / m
    cy = (1 - math.asinh(math.tan(math.radians(LAT))) / math.pi) / 2 * n * 256 + EYE[1] / m
    x0, x1, y0, y1 = (int(v // 256) for v in (cx - half / m, cx + half / m, cy - half / m, cy + half / m))
    keys = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]

    def tile(k):
        for attempt in range(6):
            try:
                url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{k[0]}/{k[1]}.png"
                rgb = np.asarray(Image.open(io.BytesIO(urllib.request.urlopen(url, timeout=20).read())).convert("RGB")).astype(np.float32)
                return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
            except Exception:
                if attempt == 5:
                    raise

    grid = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    with ThreadPoolExecutor(16) as pool:
        for (x, y), h in zip(keys, pool.map(tile, keys)):
            grid[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = h
    return grid, m, cx - x0 * 256, cy - y0 * 256


def square(source, half, step, order=3, blur=0.0):
    """That mosaic on a square of `half` metres to each side of the eye."""
    grid, m, cx, cy = source
    at = np.arange(-half, half + step / 2, step, dtype=np.float32)
    px, py = cx + at / m - .5, cy + at / m - .5
    i0, j0 = int(px[0]) - 4, int(py[0]) - 4
    part = grid[j0:int(py[-1]) + 6, i0:int(px[-1]) + 6]
    if blur:
        part = gaussian_filter(part, blur)
    # separable: a row of cubic splines each way is far quicker than a general lookup
    out = part
    for axis, where in ((0, py - j0), (1, px - i0)):
        i = np.floor(where).astype(int)
        f = (where - i).astype(np.float32)
        shape = [-1, 1] if axis == 0 else [1, -1]
        f = f.reshape(shape)
        p = [np.take(out, i + k, axis) for k in (-1, 0, 1, 2)]
        out = p[1] + .5 * f * (p[2] - p[0] + f * (2 * p[0] - 5 * p[1] + 4 * p[2] - p[3] + f * (3 * (p[1] - p[2]) + p[3] - p[0])))
    return out.astype(np.float32)


class Field:
    """Values on a square grid around the eye."""

    def __init__(self, a, half, step):
        self.a, self.half, self.step = a, half, step

    def at(self, x, z):
        a, n = self.a, self.a.shape[0]
        u, v = np.clip((x + self.half) / self.step, 0, n - 1.001), np.clip((z + self.half) / self.step, 0, n - 1.001)
        i, j = u.astype(np.int32), v.astype(np.int32)
        f, g = (u - i).astype(np.float32), (v - j).astype(np.float32)
        k = j * n + i
        r = a.reshape(-1)
        return (r[k] * (1 - f) + r[k + 1] * f) * (1 - g) + (r[k + n] * (1 - f) + r[k + n + 1] * f) * g


rng = np.random.default_rng(11)
LATTICE = rng.random((256, 256)).astype(np.float32)


def noise(x, z):
    """Smooth noise 0..1, one wave per unit."""
    i, j = np.floor(x).astype(np.int32), np.floor(z).astype(np.int32)
    f, g = (x - i).astype(np.float32), (z - j).astype(np.float32)
    f, g = f * f * (3 - 2 * f), g * g * (3 - 2 * g)
    a, b, c, d = (LATTICE[(j + q) & 255, (i + p) & 255] for q, p in ((0, 0), (0, 1), (1, 0), (1, 1)))
    return (a + (b - a) * f) * (1 - g) + (c + (d - c) * f) * g


def carve(h, half, step, cells, deep):
    """Gullies and ribs that run down the slopes, each octave along the slope the ones before left."""
    n = h.shape[0]
    at = (np.arange(n, dtype=np.float32) * step - half)
    out = h.copy()
    bands = [(j, min(j + 400, n)) for j in range(0, n, 400)]
    for cell in cells:
        soft = gaussian_filter(out, cell / step * .22)
        gz, gx = np.gradient(soft, step)
        steep = np.hypot(gx, gz)
        gx /= steep + 1e-4
        gz /= steep + 1e-4

        def band(b):
            s = slice(*b)
            z, x = np.meshgrid(at[s] / cell, at / cell, indexing="ij")
            i, j = np.floor(x).astype(np.int32), np.floor(z).astype(np.int32)
            sum_, all_ = np.zeros_like(x), np.zeros_like(x)
            for p in (-1, 0, 1):
                for q in (-1, 0, 1):
                    a, c = (i + p) & 255, (j + q) & 255
                    dx, dz = x - (i + p) - .5 - .8 * (LATTICE[c, a] - .5), z - (j + q) - .5 - .8 * (LATTICE[a, c] - .5)
                    w = np.exp(-2.2 * (dx * dx + dz * dz))
                    phase = (dz * gx[s] - dx * gz[s]) * 2 * math.pi
                    sum_ += w * (1 - 2 * np.abs(np.sin(phase * .5)))  # sharp ribs, wide gullies
                    all_ += w
            return sum_ / all_

        with ThreadPoolExecutor(3) as pool:
            for b, v in zip(bands, pool.map(band, bands)):
                out[slice(*b)] += v * deep * cell * smooth(.18, .9, steep[slice(*b)])
    return out


def crag(h, half, step, low=150, high=900):
    """Broken rock on what is steep."""
    at = np.arange(h.shape[0], dtype=np.float32) * step - half
    gz, gx = np.gradient(gaussian_filter(h, 30 / step), step)
    steep = smooth(.42, 1.1, np.hypot(gx, gz)) * smooth(low, high, h)

    def band(j):
        z, x = np.meshgrid(at[j:j + 400], at, indexing="ij")
        sum_ = np.zeros_like(x)
        for cell, deep in ((260, 30), (118, 17), (58, 10), (31, 6)):
            # beds lean a little, so that faces break along lines
            sum_ += (.5 - np.abs(2 * noise(x / cell + 3 + .3 * z / cell, z / cell * .8) - 1)) * deep
        return sum_

    out = h.copy()
    with ThreadPoolExecutor(3) as pool:
        for j, v in zip(range(0, len(at), 400), pool.map(band, range(0, len(at), 400))):
            out[j:j + 400] += v * steep[j:j + 400]
    return out


# ---------------------------------------------------------------- light

def sun():
    cond = json.loads((ROOT / "data/conditions.json").read_text())["defaults"]
    p, y = (math.radians(cond["sun"][k]) for k in ("pitch", "yaw"))
    fog = cond["fog"]["props"]
    # as lightDir() in src/look/conditions.ts, turned round: towards the sun
    to = np.array([-math.cos(p) * math.cos(y), -math.sin(p), -math.cos(p) * math.sin(y)])
    return to, np.array(fog["FogInscatteringLuminance"][:3]), np.array(fog["DirectionalInscatteringLuminance"][:3])


def shade(h, step, to):
    """Height of the shadow's upper edge over every point: each doubling looks twice as far towards the sun."""
    flat = math.hypot(to[0], to[2])
    dx, dz, fall = to[0] / flat, to[2] / flat, to[1] / flat
    n = h.shape[0]
    j, i = np.meshgrid(np.arange(n, dtype=np.float32), np.arange(n, dtype=np.float32), indexing="ij")

    def far(a, d):
        return map_coordinates(a, [j + dz * d / step, i + dx * d / step], order=1, mode="nearest") - d * fall

    s, d = far(h, step * 1.5), step * 1.5
    while d < 16000:
        s = np.maximum(s, far(s, d))
        d *= 2
    return s


def view(lat, lon, eye_at, steeper, turned, stands):
    """Colours and skylines (one value per sample) of the three ranges as seen from there."""
    global LAT, LON, EYE
    LAT, LON, EYE = lat, lon, eye_at
    to, haze, gold = sun()
    a = math.radians(turned)  # the game's azimuth t looks along t + `turned` in the survey
    light = np.array([to[0] * math.cos(a) - to[2] * math.sin(a), to[1], to[0] * math.sin(a) + to[2] * math.cos(a)])

    HALF, STEP = 33000, 24 if DRAFT else 12
    near, far = survey(12, 46000), survey(10, 130000)
    floor = float(square(near, 200, 20).mean())
    lift = lambda g: (g - floor) * steeper
    wide = Field(lift(square(near, 45000, 48, blur=.7)), 45000, 48)
    plain = lift(square(near, HALF, STEP, blur=.35))
    fine = crag(carve(plain, HALF, STEP, (1000, 560, 300, 160, 84), .1), HALF, STEP)
    print("carved", fine.shape, float(np.abs(fine - plain).max()))
    ground = Field(fine, HALF, STEP)
    last = Field(lift(square(far, 126000, 100)), 126000, 100)

    def stand(t):
        """How far the mountains stand up in this direction of the picture (radians)."""
        d, out = np.degrees(t) % 360, 0
        for p in stands:
            for q in (d, d + 360):
                out = np.maximum(out, smooth(p[0], p[1], q) * (1 - smooth(p[2], p[3], q)))
        return out

    def height(x, z):
        m = np.maximum(np.abs(x), np.abs(z))
        out = last.at(x, z)
        k = m < 44000
        out[k] = wide.at(x[k], z[k])
        k = m < HALF - 100
        out[k] = ground.at(x[k], z[k])
        # what stands close by in the real basin is left out: the game has its own hills there
        return out * smooth(3000, 7000, np.hypot(x, z)) * stand(np.arctan2(z, x) - a)

    # shadows and hollows, near and far
    dark = Field(shade(wide.a, 48, light), 45000, 48)
    dark_last = Field(shade(last.a, 100, light), 126000, 100)
    hollow = Field((fine - gaussian_filter(fine, 90 / STEP)) / 30, HALF, STEP)
    basin = Field((wide.a - gaussian_filter(wide.a, 700 / 48)) / 190, 45000, 48)

    eye = 50.0
    drop = lambda r: r * r / 2 / 6.371e6 * .87 * steeper
    r = np.concatenate([np.arange(3000, 33000, STEP), np.arange(33000, 44000, 36), np.arange(44000, 124000, 100)]).astype(np.float32)

    def rays(t):
        return np.cos(t + a).astype(np.float32), np.sin(t + a).astype(np.float32)

    # the cuts between the ranges: round the basin along low ground, without jumps
    rough, rr = np.radians(np.arange(0, 360, .5)), np.arange(5200, 40000, 150, dtype=np.float32)
    c, s = rays(rough)
    e = np.degrees(np.arctan2(height(c[:, None] * rr, s[:, None] * rr) - eye - drop(rr), rr))
    seen = np.maximum.accumulate(e, 1)
    cuts = []
    for lo, hi in RANGES:
        k = np.flatnonzero((rr >= lo) & (rr <= hi))
        # cheap where the ground is hidden or low
        cost = np.maximum(e[:, k] - np.minimum.accumulate(e[:, k][:, ::-1], 1)[:, ::-1], 0) + np.maximum(e[:, k], 0) * .6 - np.minimum(seen[:, k] - e[:, k], 1.5)
        cost = np.concatenate([cost, cost, cost])  # three times round, the middle one is kept: it closes
        best, back = cost[0].copy(), []
        for row in cost[1:]:
            tries = np.stack([np.roll(best, q) + .25 * abs(q) for q in range(-3, 4)])
            for q in range(-3, 4):
                if q > 0:
                    tries[q + 3, :q] = 1e9
                elif q < 0:
                    tries[q + 3, q:] = 1e9
            pick = tries.argmin(0)
            back.append(pick - 3)
            best = tries[pick, np.arange(len(k))] + row
        i, path = int(best.argmin()), []
        for q in reversed(back):
            path.append(i)
            i -= int(q[i])
        path.append(i)
        path = np.array(path[::-1])[len(rough):2 * len(rough)]
        cuts.append(gaussian_filter(rr[k[path]].astype(float), 2, mode="wrap"))

    high = WIDE * FINE
    turn = (np.arange(high) + .5) / high * 2 * math.pi
    edge = [np.full(high, r[0])] + [np.interp(turn, rough, q, period=2 * math.pi) for q in cuts] + [np.full(high, r[-1] + 1)]
    per = WIDE / 360 * FINE  # samples per degree
    rows = math.ceil((11 - LOW) * per)
    up = LOW + (np.arange(rows) + .5) / per
    print("rows", rows)

    def paint(x, z, d, t, up):
        """Colour (linear) of the ground at x, z, d metres away, seen along azimuth t, `up` degrees above the horizon."""
        y = height(x, z)
        q = np.where(d < 30000, 14, np.where(d < 44000, 50, 110)).astype(np.float32)
        nx, nz = (height(x - q, z) - height(x + q, z)) / (2 * q), (height(x, z - q) - height(x, z + q)) / (2 * q)
        ny = 1 / np.sqrt(nx * nx + nz * nz + 1)
        nx, nz = nx * ny, nz * ny
        inside = np.maximum(np.abs(x), np.abs(z)) < 44000
        over = np.where(inside, dark.at(x, z), dark_last.at(x, z))
        sunlit = smooth(-25, 45, y - over) * np.maximum(nx * light[0] + ny * light[1] + nz * light[2], 0)
        small = np.where(np.maximum(np.abs(x), np.abs(z)) < HALF - 200, hollow.at(x, z), 0)
        big = np.where(inside, basin.at(x, z), 0)
        open_ = np.clip(.72 + .30 * np.clip(big, -1, 1) + .22 * np.clip(small, -1, 1), .25, 1.1) * (.5 + .5 * ny)
        n1, n2, n3 = noise(x / 900, z / 900), noise(x / 210 + 9, z / 210), noise(x / 46, z / 46 + 5)
        mix_ = .5 * n1 + .3 * n2 + .2 * n3
        real = y / steeper + floor  # metres above the sea
        c3 = lambda *v: np.array(v, np.float32)
        lerp = lambda p, w, k: p + (w - p) * k[..., None]
        rock = lerp(c3(.085, .083, .084), c3(.20, .185, .17), np.clip(.1 + 1.15 * mix_ * (.6 + .5 * n3), 0, 1))
        rock = lerp(rock, c3(.155, .115, .085), smooth(.55, .8, n1) * .5)
        scree = lerp(rock, c3(.215, .2, .18), .75 * smooth(.70, .80, ny) * (1 - smooth(.3, 1, small)))
        alp = lerp(c3(.085, .092, .036), c3(.18, .15, .07), np.clip(1.5 * n2 - .25, 0, 1))
        steppe = lerp(c3(.135, .128, .05), c3(.25, .2, .088), np.clip(1.6 * (.5 * n1 + .5 * n2) - .3, 0, 1))
        out = lerp(steppe, alp, smooth(1700, 2200, real))
        out = lerp(out, scree, np.maximum(smooth(2420, 2880, real + 420 * (mix_ - .5) - 260 * np.clip(small, -1, 1)), smooth(.84, .72, ny) * smooth(1900, 2200, real)))
        # larch forest keeps to the shady sides and the gullies
        shady = -(nx * light[0] + nz * light[2])
        wood = smooth(1560, 1680, real) * (1 - smooth(2080, 2330, real + 320 * (n2 - .5))) * smooth(-.02, .2, shady * .8 + (n1 - .5) * .7 + (n2 - .5) * .35 - np.clip(small, -1, 1) * .16 + .07)
        out = lerp(out, lerp(c3(.016, .026, .014), c3(.06, .058, .021), n3), wood * (.75 + .35 * n3).clip(0, 1))
        line = 2740 + 330 * (mix_ - .5) - 330 * shady - 260 * np.clip(-small, -1, 1)
        snow = smooth(-110, 190, real - line) * smooth(.56, .68, ny + .05 * (n3 - .5))
        out = lerp(out, c3(.80, .82, .86), snow)
        side = np.clip(1 + .55 * (nx * light[0] + nz * light[2]) + .25 * nx * light[2] - .25 * nz * light[0], .3, 1.7)  # the sky is brighter round the sun
        glow = c3(1.9, 1.45, .95) * sunlit[..., None] + c3(.33, .40, .51) * (open_ * side)[..., None] + c3(.07, .06, .04) * (1 - ny)[..., None]
        out = out * glow * (1 + .3 * snow[..., None])
        # air: thicker low down, blue where the sun is not behind it, the game's haze towards the horizon and the sun
        deep = d / 38000 * (.3 + .8 * np.exp(-np.maximum(y, 0) / 500))
        air = 1 - np.exp(-deep[..., None] * c3(.78, 1., 1.42))
        ahead = np.clip(np.cos(np.radians(up)) * (np.cos(t) * to[0] + np.sin(t) * to[2]) + np.sin(np.radians(up)) * to[1], 0, 1) ** 4
        grey = haze * (1 - .72 * ahead[..., None]) + gold * ahead[..., None]
        veil = lerp(c3(.30, .365, .44), grey.astype(np.float32), np.clip(.12 + 1.1 * ahead, 0, 1))
        out = out * (1 - air) + veil * air
        # mist on the floor of the basin: the lake and the last hills of the game end in the same pale grey
        return lerp(out, veil * 1.35, .6 * np.exp(-np.maximum(y, 0) / 60))

    strips, lines = [], []
    for layer in range(3):
        colour, line = np.zeros((rows, high, 3), np.float32), np.zeros(high, np.float32)
        todo = [(i, min(i + 256, high)) for i in range(0, high, 256) if stand(turn[i:i + 256]).max() > .002]
        line[:] = LOW - 1

        def part(b):
            s_ = slice(*b)
            t = turn[s_]
            c, s = rays(t)
            lo, hi = edge[layer][s_], edge[layer + 1][s_]
            k = np.flatnonzero((r >= lo.min() - 50) & (r <= hi.max() + 50))
            rk = r[k]
            e = np.degrees(np.arctan2(height(c[:, None] * rk, s[:, None] * rk) - eye - drop(rk), rk))
            e[(rk < lo[:, None]) | (rk > hi[:, None])] = -90
            e = np.maximum.accumulate(e, 1)
            rows_ = np.empty((rows, len(t)), np.float32)
            hit = np.empty((rows, len(t)), bool)
            for n in range(len(t)):
                i = np.searchsorted(e[n], up)
                hit[:, n] = i < len(rk)
                i = np.clip(i, 1, len(rk) - 1)
                p, q = e[n][i - 1], e[n][i]
                rows_[:, n] = rk[i - 1] + (rk[i] - rk[i - 1]) * np.clip((up - p) / np.maximum(q - p, 1e-6), 0, 1)
            rows_ = np.clip(rows_, lo, hi)
            tt, uu = np.broadcast_to(t, rows_.shape), np.broadcast_to(up[:, None], rows_.shape)
            g = np.zeros((*rows_.shape, 3), np.float32)
            d = rows_[hit]
            co, si = np.broadcast_to(c, rows_.shape)[hit], np.broadcast_to(s, rows_.shape)[hit]
            g[hit] = paint(co * d, si * d, d, tt[hit], uu[hit])
            return s_, g, e[:, -1]

        with ThreadPoolExecutor(3) as pool:
            for s_, g, top in pool.map(part, todo):
                colour[:, s_], line[s_] = g, top
        strips.append(colour)
        lines.append(line)
    return strips, lines


def calm(pixels, parts):
    """What a range hides of the ones behind has no picture of its own, every column there repeats one colour. In clouds
    and haze the near ranges let it shine through, as stripes: here it becomes one even slope."""
    out = pixels.astype(np.float32)
    for p in parts:
        if not p["range"]:
            continue
        a = out[p["row"]:p["row"] + p["rows"]]
        line = lambda q: LOW + np.cumsum(q["line"]) / 200
        before = np.max([line(q) for q in parts if q["half"] == p["half"] and q["range"] < p["range"]], 0)
        hidden = np.clip((before - p["low"]) * WIDE / 360, 0, len(a) - 1)
        foot = np.median(a[:4], 0)
        known = np.abs(a - foot).max(2) > 16
        known[-1] = True
        begins = gaussian_filter1d(minimum_filter1d(np.minimum(known.argmax(0), hidden), 5).astype(np.float32), 2)
        even = gaussian_filter1d(median_filter(foot, (121, 1), mode="nearest"), 45, 0, mode="nearest")
        share = np.clip((begins[None] - np.arange(len(a))[:, None]) / 8 + .5, 0, 1)[..., None]
        a[:] = a * (1 - share) + even * share
    return np.clip(out + rng.random(out.shape) * .6 + .2, 0, 255).astype(np.uint8)


def main():
    to, _, _ = sun()
    views = [view(*v) for v in VIEWS]
    strips, lines = [], []
    for layer in range(3):
        # where two views meet, the mountains of one stand in front of the others
        colour, line = (q.copy() for q in (views[0][0][layer], views[0][1][layer]))
        rows = len(colour)
        up = LOW + (np.arange(rows) + .5) / (WIDE / 360 * FINE)
        for strip, edge in ((v[0][layer], v[1][layer]) for v in views[1:]):
            over = up[:, None] <= edge
            colour[over] = strip[over]
            line = np.maximum(line, edge)
        line = np.maximum(line, LOW)
        # samples to pixels; what lies just above the skyline takes its colour
        rows2 = rows // FINE * FINE
        box = lambda q: q.reshape(rows2 // FINE, FINE, WIDE, FINE, *q.shape[2:]).mean((1, 3))
        cover = (up[:rows2, None] <= line).astype(np.float32)
        alpha = box(cover)
        colour = box(colour[:rows2] * cover[..., None]) / np.maximum(alpha, 1e-3)[..., None]
        known = alpha > .3
        known[0] = True
        for j in range(1, len(colour)):
            hole = ~known[j]
            colour[j][hole] = colour[j - 1][hole]
        strips.append(colour)
        lines.append(line.reshape(WIDE, FINE).mean(1))
        print("range", layer, "up to", round(float(line.max()), 2), flush=True)

    # one sheet: each half of each range from a little below what the nearer ones leave free up to its highest peak
    per = WIDE / 360
    sheet, at, parts = [], 0, []
    for layer in range(3):
        for half in range(2):
            k = np.arange(-GUTTER, SHEET - GUTTER) + half * WIDE // 2
            k %= WIDE
            before = np.max([q[k] for q in lines[:layer]], 0) if layer else None
            low = 0 if layer == 0 else max(0, int((gaussian_filter(before, 40).min() - .9 - LOW) * per))
            top = min(len(strips[layer]), int((lines[layer][k].max() - LOW) * per) + 5)
            sheet.append(strips[layer][low:top, k])
            line = np.round((lines[layer][k] - LOW) * 200).astype(int)
            parts.append({"range": layer, "half": half, "row": at, "rows": top - low, "low": round(LOW + low / per, 4), "line": [int(line[0]), *map(int, np.diff(line))]})
            at += top - low
    sheet = np.concatenate(sheet)
    pad = -len(sheet) % 4
    sheet = np.concatenate([sheet, np.repeat(sheet[-1:], pad, 0)])
    v = np.clip(sheet / BRIGHT, 0, 1)
    v = np.where(v <= .0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - .055)
    image = Image.fromarray(calm(v * 255, parts))
    name = Path(sys.argv[sys.argv.index("--draft") + 1]) if DRAFT else ROOT / "assets/mountains"
    image.save(f"{name}.webp", quality=90, method=6)
    meta = {"source": f"AWS Terrarium DEM, Kuray basin, {LAT} N {LON} E", "sun": [round(float(q), 4) for q in to], "sheet": [image.width, image.height], "gutter": GUTTER,
            "perDegree": round(per, 5), "bright": BRIGHT, "lineFrom": LOW, "lineUnit": 1 / 200, "parts": parts}
    Path(f"{name}.json").write_text(json.dumps(meta, separators=(",", ":")) + "\n")
    print(image.size, Path(f"{name}.webp").stat().st_size, Path(f"{name}.json").stat().st_size)


if __name__ == "__main__":
    main()
