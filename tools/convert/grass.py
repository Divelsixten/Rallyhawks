# Four tufts of grass, composed from photographed blades and panicles of Poly Haven (CC0, see CREDITS.md).
# python3 tools/convert/grass.py <folder> public/assets
# The folder holds the 2k pictures grass_medium_01_{Diffuse2,Alpha2}.* and grass_medium_02_{Diffuse2,Alpha2}.*
# grass.webp: tussock, feather grass, meadow and reed side by side; below each other their tone, coverage and ripeness
# (0 green leaf .. 1 straw and plume), all grey.
import glob, math, random, sys
from PIL import Image
import numpy as np
from scipy import ndimage

src, out = sys.argv[1:3]
SIDE, S = 512, 2
N = SIDE * S
rnd = random.Random(11)

def picture(name):
    rgb = np.asarray(Image.open(glob.glob(f'{src}/{name}_Diffuse2.*')[0]).convert('RGB').resize((2000, 2000), Image.LANCZOS)).astype(float) / 255
    a = np.asarray(Image.open(glob.glob(f'{src}/{name}_Alpha2.*')[0]).convert('L').resize((2000, 2000), Image.LANCZOS)).astype(float) / 255
    return rgb @ [.3, .59, .11], a

lum, alpha = picture('grass_medium_02')
def straight(x0, x1, y0, y1):
    """A blade pulled straight: across 24, along 256, foot first, its tone around 1."""
    rows = []
    for y in np.linspace(y1, y0, 256).astype(int):
        on = np.nonzero(alpha[y, x0:x1] > .6)[0]
        if len(on) < 6: rows.append(rows[-1]); continue
        a, b = x0 + on[0] + 1, x0 + on[-1] - 1
        rows.append(np.interp(np.linspace(a, b, 24), np.arange(x0, x1), lum[y, x0:x1]))
    t = ndimage.gaussian_filter1d(np.array(rows), .6, axis=0); return 1 + (t / t.mean() - 1) * 1.9
BLADES = [straight(66, 134, 760, 1880), straight(300, 366, 600, 1560), straight(720, 816, 560, 1400), straight(1340, 1400, 860, 1740), straight(1818, 1910, 640, 1880)]

lum1, alpha1 = picture('grass_medium_01')
def panicle(x0, x1, y0, y1):
    a = np.where((alpha1[y0:y1, x0:x1] > .3) & (lum1[y0:y1, x0:x1] > .16), alpha1[y0:y1, x0:x1], 0);  # the black fill between the pieces is not grass
    parts, _ = ndimage.label(ndimage.binary_dilation(a > .3, iterations=3))
    a = a * (parts == 1 + np.argmax(ndimage.sum(a, parts, range(1, parts.max() + 1))))
    t = lum1[y0:y1, x0:x1]; return np.stack([t / t[a > .5].mean(), a], -1)
HEADS = [panicle(1690, 1790, 20, 300), panicle(1850, 1975, 25, 400), panicle(1376, 1408, 580, 1100), panicle(1040, 1150, 610, 1000), panicle(1890, 1990, 450, 900)]

class Tuft:
    def __init__(self): self.tone, self.cover, self.ripe = (np.zeros((N, N)) for _ in range(3))

    def put(self, x, y, tone, ripe, cover=None):
        i, j = np.round(x * N).astype(int), np.round((1 - y) * N).astype(int)
        ok = (i > 5) & (i < N - 6) & (j > 5) & (j < N)
        if cover is not None: ok &= cover > .4
        i, j = i[ok], j[ok]
        self.tone[j, i] = tone[ok]; self.cover[j, i] = 1; self.ripe[j, i] = np.broadcast_to(ripe, ok.shape)[ok]

    def blade(self, x, high, over, droop, wide, tone, ripe, power=1.7, tip=1.):
        """From the foot at x, `over` to the side at the tip, sinking by `droop` of its height."""
        t = np.linspace(0, 1, int(N * (high + abs(over)) * 2.2) + 8)[:, None]; s = np.linspace(-1, 1, int(wide * 2.6) + 5)[None, :]
        px = x + over * t ** power; py = high * (t - droop * t ** 3)
        dx = over * power * np.maximum(t, 1e-3) ** (power - 1); dy = high * (1 - 3 * droop * t ** 2); l = np.hypot(dx, dy) + 1e-6
        w = wide / N / 2 * np.minimum(1, .55 + t * 3) * (1 - t ** 2.6 * tip) + .35 / N
        look = rnd.choice(BLADES); shade = ndimage.map_coordinates(look, [np.broadcast_to(t * 255, (len(t), s.shape[1])), np.broadcast_to((s + 1) * 11.5, (len(t), s.shape[1]))], order=1)
        fold = 1 + .16 * np.sign(s + .15) * rnd.choice((-1, 1))  # a blade is folded along its rib: one half faces the light
        self.put(px + dy / l * w * s, py - dx / l * w * s, tone * shade * fold * (.5 + .62 * t ** .8), np.clip(ripe + .25 * t ** 3, 0, 1))
        return px[-1, 0], py[-1, 0], math.atan2(dx[-1, 0], dy[-1, 0])

    def head(self, x, y, turn, long, tone, spread=1.):
        im = rnd.choice(HEADS); h, w = im.shape[:2]; k = long / h; n = int(max(h, w) * k * N * 1.6) + 4
        v, u = np.mgrid[0:1:complex(n), 0:1:complex(n)]; flip = rnd.choice((-1, 1))
        a = (u - .5) * w * k * flip * spread; b = v * long; c, s = math.cos(turn), math.sin(turn)
        pick = lambda q: ndimage.map_coordinates(im[..., q], [(1 - v) * (h - 1), u * (w - 1)], order=1)
        self.put(x + a * c + b * s, y - .02 * long + b * c - a * s, tone * np.clip(.35 + .75 * pick(0), .3, 1.7), 1., pick(1))

    def done(self):
        half = lambda q: (q[::2, ::2] + q[1::2, ::2] + q[::2, 1::2] + q[1::2, 1::2]) / 4
        a = half(self.cover); flat = lambda q: np.where(a > 0, half(q * self.cover) / np.maximum(a, .01), .4)
        return np.clip(flat(self.tone) * .5, 0, 1), np.clip(a * 1.25, 0, 1), np.clip(flat(self.ripe), 0, 1)

def layers(n, each):
    for i in range(n):
        f = i / (n - 1); each(f, .5 + .55 * f)  # back to front, dark to light

def tussock():
    q = Tuft()
    def one(f, light):
        side = rnd.gauss(0, 1); x = .5 + max(-.2, min(.2, side * .085)); over = max(-.42, min(.42, side * .17 + rnd.uniform(-.09, .09)))
        q.blade(x, rnd.uniform(.4, .93) * (1 - .6 * abs(over)), over, rnd.uniform(.05, .3), rnd.uniform(6, 10), light * rnd.uniform(.75, 1.25), rnd.choice((.05, .15, .3, .85)))
    layers(120, one); return q
def feather():
    q = Tuft()
    def one(f, light):
        x = rnd.uniform(.16, .84); over = rnd.gauss(.05, .1); over = max(.04 - x, min(.96 - x, over))
        if rnd.random() < .36:
            a, b, c = q.blade(x, rnd.uniform(.55, .76), over, .03, 5, light * rnd.uniform(.85, 1.2), .75, tip=.4)
            q.head(a, b, c + rnd.uniform(0, .2), rnd.uniform(.16, .25), light * rnd.uniform(.95, 1.3))
        else: q.blade(x, rnd.uniform(.35, .8), over * 1.4 if .04 < x + over * 1.4 < .96 else over, rnd.uniform(.03, .28), rnd.uniform(6, 10), light * rnd.uniform(.7, 1.25), rnd.choice((.3, .5, .7, .9)))
    layers(105, one); return q
def meadow():
    q = Tuft()
    def one(f, light):
        x = rnd.uniform(.1, .9); over = rnd.gauss(.02, .17); over = max(.03 - x, min(.97 - x, over))
        if rnd.random() < .07:
            a, b, c = q.blade(x, rnd.uniform(.68, .82), over * .5, .03, 5, light, .35, tip=.4); q.head(a, b, c, rnd.uniform(.12, .16), light * 1.05)
        else: q.blade(x, rnd.uniform(.4, .92), over, rnd.uniform(.08, .48), rnd.uniform(9, 17), light * rnd.uniform(.72, 1.25), rnd.choice((0, 0, .05, .1, .1, .2, .6)))
    layers(88, one); return q
def reed():
    q = Tuft()
    def one(f, light):
        x = rnd.uniform(.14, .86)
        if f > .25 and rnd.random() < .3:
            over = max(.1 - x, min(.86 - x, rnd.gauss(.05, .05))); a, b, c = q.blade(x, rnd.uniform(.66, .8), over, .02, 6, light, .5, tip=.3)
            for k in range(6): q.head(a - math.sin(c) * .022 * k, b - .022 * k, c + .2 + rnd.uniform(-.35, .55), rnd.uniform(.12, .18), light * rnd.uniform(.8, 1.2), 1.3)
        else:
            over = rnd.choice((-1, 1)) * rnd.uniform(.03, .2); over = max(.03 - x, min(.97 - x, over)); q.blade(x, rnd.uniform(.35, .8), over, rnd.uniform(.02, .3), rnd.uniform(8, 13), light * rnd.uniform(.7, 1.25), rnd.choice((0, .1, .2, .7)), power=2.6)
    layers(64, one); return q

tiles = [f().done() for f in (tussock, feather, meadow, reed)]
sheet = np.concatenate([np.concatenate([t[k] for t in tiles], 1) for k in range(3)], 0)
Image.fromarray((sheet * 255).astype('uint8')).save(f'{out}/grass.webp', quality=84, method=6)
