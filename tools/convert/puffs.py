# Eight clouds of dust, modelled as volumes and lit from six sides, so that the game can light them from wherever its sun stands.
# python3 tools/convert/puffs.py public/assets
# dust.webp: 4 x 2 clouds; below each other their coverage and how bright they are with light from the right, left, top, bottom,
# front (the viewer's side) and back, all grey.
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

out, W, D, SIDE = sys.argv[1], 144, 96, 256
rng = np.random.default_rng(21)

def noise(cells):
    """Smooth noise around 0 on the grid (y, x, z), with `cells` lumps across."""
    n = (cells + 3, cells + 3, max(2, cells * D // W) + 3); g = rng.standard_normal(n)
    at = [np.linspace(1, n[0] - 2, W), np.linspace(1, n[1] - 2, W), np.linspace(1, n[2] - 2, D)]
    return ndimage.map_coordinates(g, np.meshgrid(*at, indexing='ij'), order=2, prefilter=False)

y, x, z = np.meshgrid(np.linspace(-1, 1, W), np.linspace(-1, 1, W), np.linspace(-D / W, D / W, D), indexing='ij')

def cloud(i):
    # many overlapping billows around a core, torn at the rim
    field = np.full(x.shape, -9.)
    for k in range(34):
        d = rng.standard_normal(3); d /= np.linalg.norm(d); q = .62 * rng.random() ** .6; r = .29 * (1 - .75 * q) * rng.uniform(.75, 1.25) + .06
        field = np.maximum(field, 1 - np.sqrt((x - d[0] * q * 1.05) ** 2 + (y - d[1] * q * .9) ** 2 + (z - d[2] * q * .75) ** 2) / r)
    n = noise(7) * .17 + noise(15) * .12 + noise(31) * .1 + noise(60) * .06
    d = np.clip((ndimage.gaussian_filter(field, 1.6) + n * 1.5 + .12) * 1.5, 0, 1)
    d *= np.clip((.93 - np.sqrt(x * x + y * y + (z * 1.25) ** 2)) * 5, 0, 1) * np.clip(.75 + noise(5) * .35, .25, 1.2)
    k = 5.2 / W * 2  # how thick the dust is
    def lit(axis, far):  # light that arrives after its way through the dust, softened as if it had bounced
        s = np.flip(np.cumsum(np.flip(d, axis), axis), axis) if far else np.cumsum(d, axis)
        t = np.exp(-s * k * 1.15); return .62 * t + .38 * ndimage.gaussian_filter(np.exp(-s * k * .4), 5)
    seen = np.exp(-(np.cumsum(d, 2) - d) * k * 1.9); w = d * seen; a = 1 - np.exp(-d.sum(2) * k * 1.9)
    sides = [lit(1, True), lit(1, False), lit(0, False), lit(0, True), lit(2, False), lit(2, True)]
    shades = [(w * s).sum(2) / np.maximum(w.sum(2), 1e-4) for s in sides]
    # carry the brightness on beyond the rim, where there is nothing to see
    far = ndimage.distance_transform_edt(a < .02, return_indices=True, return_distances=False)
    big = lambda q: ndimage.zoom(q, SIDE / W, order=3)
    return [np.clip(big(a), 0, 1)] + [np.clip(big(ndimage.gaussian_filter(q[tuple(far)], .6)), 0, 1) for q in shades]

clouds = [cloud(i) for i in range(8)]
sheet = np.concatenate([np.concatenate([np.concatenate([clouds[r * 4 + c][p] for c in range(4)], 1) for r in range(2)], 0) for p in range(7)], 0)
Image.fromarray((sheet * 255).astype('uint8')).save(f'{out}/dust.webp', quality=86, method=6)
