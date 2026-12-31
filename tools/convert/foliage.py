# Boughs of spruce and the bark of the trees, put together from photographs of Poly Haven (CC0, see CREDITS.md).
# python3 tools/convert/foliage.py <folder> public/assets
# The folder holds the 1k pictures fir_tree_01_diff.jpg and fir_tree_01_alpha.* (twigs), tree_bark_03.jpg, pine_bark.jpg,
# sakura_bark.jpg and bark_brown_01.jpg.
import glob, math, random, sys
from PIL import Image, ImageDraw, ImageFilter
import numpy as np
from scipy import ndimage

src, out = sys.argv[1:3]
SIDE, S = 512, 2
rnd = random.Random(5)

# ---- twigs.webp: two tiles side by side (a flat bough, hanging twigs); below each other their tone, coverage and wood, all grey
photo = Image.open(f'{src}/fir_tree_01_diff.jpg').convert('RGB')
alpha = Image.open(glob.glob(f'{src}/fir_tree_01_alpha.*')[0]).convert('L')
rgb = np.asarray(photo).astype(float) / 255
lum = rgb @ [.3, .59, .11]
wood = np.clip((rgb[..., 0] - rgb[..., 1] + .012) * 22, 0, 1)
sheet = Image.merge('RGBA', [Image.fromarray((np.clip(a, 0, 1) * 255).astype('uint8')) for a in (np.clip((lum - .1) / .46, 0, 1) ** 1.35, wood, np.zeros_like(lum))] + [alpha])
Z = 1024 / 600
def alone(twig):
    """Without the scraps of its neighbours."""
    a = np.asarray(twig).copy(); parts, n = ndimage.label(ndimage.binary_dilation(a[..., 3] > 60, iterations=2))
    a[parts != 1 + np.argmax(ndimage.sum(a[..., 3], parts, range(1, n + 1))), 3] = 0
    return Image.fromarray(a)

TWIGS = [alone(sheet.crop([round(v * Z) for v in box])) for box in [(186, 242, 384, 466), (394, 22, 562, 222), (384, 270, 572, 498), (116, 28, 247, 188)]]

def stamp(tile, twig, x, y, angle, long, shade):
    """A twig whose foot stands at x, y and that points along `angle` (0 = right, clockwise), `long` pixels of the tile."""
    k = long * S / twig.height
    t = twig.resize((max(1, round(twig.width * k)), max(1, round(twig.height * k))), Image.LANCZOS)
    if rnd.random() < .5: t = t.transpose(Image.FLIP_LEFT_RIGHT)
    r, g, b, a = t.split()
    t = Image.merge('RGBA', (r.point(lambda v: min(255, int(v * shade))), g, b, a))
    pad = Image.new('RGBA', (t.width, t.height * 2)); pad.paste(t, (0, 0))  # turns about its foot
    size = math.ceil(math.hypot(*pad.size)); big = Image.new('RGBA', (size, size)); big.paste(pad, ((size - pad.width) // 2, (size - pad.height) // 2))
    big = big.rotate(-(math.degrees(angle) + 90), Image.BICUBIC)
    tile.alpha_composite(big, (max(0, round(x * S - size / 2 + SIDE)), max(0, round(y * S - size / 2 + SIDE))))

def tile(draw):
    im = Image.new('RGBA', (SIDE * S + 2 * SIDE, SIDE * S + 2 * SIDE)); draw(im)
    im = im.crop((SIDE, SIDE, SIDE + SIDE * S, SIDE + SIDE * S))
    # coverage-weighted halving, so no black creeps in at the edges
    a = np.asarray(im).astype(float) / 255; w = a[..., 3:]; c = a[..., :3] * w
    half = lambda q: (q[::2, ::2] + q[1::2, ::2] + q[::2, 1::2] + q[1::2, 1::2]) / 4
    w, c = half(w), half(c)
    c = np.where(w > .02, c / np.maximum(w, .02), [.3, 0, 0])
    # crisp needles: single ones thin out instead of melting together, and each keeps its light
    w = np.clip((w - .3) / .5, 0, 1)
    c[..., 0] = np.clip(c[..., 0] + 1.3 * (c[..., 0] - ndimage.gaussian_filter(c[..., 0], 3)), 0, 1)
    w[:5 if draw is flat else 0], w[-5:], w[:, :0 if draw is flat else 5], w[:, -5:] = 0, 0, 0, 0
    return np.concatenate([c, w], 2)

def flat(im):
    mid = SIDE / 2; d = ImageDraw.Draw(im)
    for layer, dark, n in ((0, .4, 9), (1, 1, 17)):
        for i in range(n):
            t = .03 + .86 * (i + rnd.random() * .5) / n; side = 1 if i % 2 else -1
            l = SIDE * .5 * min(1, t * 3 + .34) * min(1, (1.12 - t) * 1.65) * rnd.uniform(.72, 1.08) * (1 if layer else .92)
            a = side * (1.0 - t * .38 + rnd.uniform(-.13, .13) + (0 if layer else .2))
            stamp(im, TWIGS[rnd.choice((0, 0, 1, 2, 2))], SIDE * t, mid, a, l, dark * (.72 + .42 * t))
        if not layer: d.line([(SIDE, SIDE + mid * S), (SIDE + SIDE * S * .9, SIDE + mid * S)], fill=(70, 255, 0, 255), width=9)
    stamp(im, TWIGS[0], SIDE * .68, mid, 0, SIDE * .31, 1.1)

def curtain(im):
    for dark, n in ((.4, 8), (.85, 12)):
        for i in range(n):
            x = SIDE * (.04 + .92 * (i + rnd.random()) / n); l = SIDE * rnd.uniform(.3, .92) * (.55 + .45 * math.sin(math.pi * (i + .5) / n)); a = math.pi / 2 + rnd.uniform(-.16, .16); y = -8
            while y < l:  # twig under twig
                step = min(SIDE * .27, max(40, (l - y) * .8)); stamp(im, TWIGS[rnd.choice((0, 1, 2, 3))], x, y, a, step * 1.25, dark * (.8 + .3 * y / SIDE)); y += step * .8; x += math.cos(a) * step * .8

both = np.concatenate([tile(flat), tile(curtain)], 1)
Image.fromarray((np.clip(np.concatenate([both[..., 0], both[..., 3], both[..., 1]], 0), 0, 1) * 255).astype('uint8')).save(f'{out}/twigs.webp', quality=88, method=6)

# ---- bark.webp: spruce, larch, birch, dead wood, one below the other; each closes on itself
def bark(name): return np.asarray(Image.open(f'{src}/{name}.jpg').convert('RGB').resize((SIDE, SIDE), Image.LANCZOS)).astype(float) / 255
grey = lambda a: (a @ [.3, .59, .11])[..., None]
spruce = bark('tree_bark_03'); spruce = np.clip((spruce - .5) * 1.12 + .5, 0, 1) * [.6, .56, .52]
larch = bark('pine_bark'); larch = np.clip((larch * .55 + grey(larch) * .45) * [1.12, .98, .88], 0, 1)
dead = bark('bark_brown_01'); dead = np.clip((dead * .3 + grey(dead) * .7) * [.92, .9, .86], 0, 1)
# birch: the fine cross grain of a cherry in white, with the dark dashes and scars of a birch
g = grey(bark('sakura_bark')); g = (g - g.mean()) / g.std()
marks = Image.new('L', (SIDE * S, SIDE * S)); d = ImageDraw.Draw(marks)
def wrapped(f):
    for dx in (-SIDE * S, 0, SIDE * S):
        for dy in (-SIDE * S, 0, SIDE * S): f(dx, dy)
for _ in range(95):
    x, y, w, h, v = rnd.random() * SIDE * S, rnd.random() * SIDE * S, 14 + 95 * rnd.random() ** 2.4, rnd.uniform(1.5, 5), rnd.randint(110, 255)
    wrapped(lambda dx, dy: d.ellipse([x + dx - w, y + dy - h, x + dx + w, y + dy + h], fill=v))
for i in range(5):
    x, y, w = rnd.random() * SIDE * S, (i + rnd.random() * .7) / 5 * SIDE * S, rnd.uniform(26, 48)
    wrapped(lambda dx, dy: d.polygon([(x + dx + w * 1.9 * c, y + dy + w * q) for c, q in ((-1, .55), (-.45, .1), (0, -.55), (.45, .1), (1, .55), (.4, .32), (0, .5), (-.4, .32))], fill=235))
ragged = np.asarray(marks.filter(ImageFilter.GaussianBlur(3)).resize((SIDE, SIDE), Image.LANCZOS)).astype(float) / 255
noise = np.random.default_rng(3)
def lumps(s): f = ndimage.gaussian_filter(noise.standard_normal((SIDE, SIDE)), s, mode='wrap'); return f / f.std()
yy, xx = np.mgrid[:SIDE, :SIDE]  # torn, not drawn
ragged = ndimage.map_coordinates(ragged, [yy + lumps(5) * 2.6 + lumps(1.6) * 1.1, xx + lumps(7) * 7 + lumps(2) * 2], order=1, mode='wrap')[..., None]
black = np.clip((ragged - .34 + g * .09 + lumps(2)[..., None] * .07) * 2.6, 0, 1) * np.clip(.85 + lumps(3)[..., None] * .12, .5, 1)
birch = np.clip(np.array([.76, .74, .69]) + g * .055, 0, 1) * (1 - black) + np.array([.17, .155, .14]) * black
Image.fromarray((np.clip(np.concatenate([spruce, larch, birch, dead], 0), 0, 1) * 255).astype('uint8')).save(f'{out}/bark.webp', quality=82, method=6)
