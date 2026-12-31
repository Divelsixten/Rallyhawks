"""The surfaces of the cabin from Poly Haven (CC0): python3 tools/convert/cabin.py -> public/assets/cabin.webp
One column per surface (SURFACES, in the order of src/car/cabin.ts), three rows of grey: slope to the side, slope upwards,
and how light or dark each spot is. Brushed metal is drawn here; the last column holds stains, chips and scratches.
Needs Pillow, numpy and curl."""
import io, json, subprocess
import numpy as np
from PIL import Image

N = 512
SURFACES = [('leather_white', 1), ('poly_wool_herringbone', 1), ('dirty_carpet', 1), ('polar_fleece', 1), ('velour_velvet', 1), ('rubberized_track', 1), None, ('rough_linen', 1)]
def curl(url): return subprocess.run(['curl', '-sfL', url], capture_output=True, check=True).stdout
def pick(asset, *maps):
    files = json.loads(curl(f'https://api.polyhaven.com/files/{asset}'))
    key = next(k for m in maps for k in files if k.lower() == m)
    return np.asarray(Image.open(io.BytesIO(curl(files[key]['1k']['jpg']['url']))).convert('RGB').resize((N, N), Image.LANCZOS), float) / 255
def even(x, slow=5):
    """Without the picture's large light and dark halves, which would show as a repeat; mean 0, spread 1."""
    f = np.fft.fft2(x); y = np.fft.fftfreq(N)[:, None] * N; z = np.fft.fftfreq(N)[None] * N
    f[(y ** 2 + z ** 2) < slow ** 2] = 0
    x = np.fft.ifft2(f).real
    return x / x.std()
def surface(asset):
    n = pick(asset, 'nor_gl')[:, :, :2] - .5
    n -= n.mean((0, 1))
    # hollows are dark, whatever the colour of the cloth
    return [n[:, :, 0] / n.std() * .15, n[:, :, 1] / n.std() * .15, even(pick(asset, 'diffuse').mean(2)) * .13 + even(pick(asset, 'ao')[:, :, 0] + 1e-4 * np.random.default_rng(1).random((N, N))) * .05]
def brushed():
    r = np.random.default_rng(7)
    line = sum(np.repeat(r.normal(size=(N // k, 1)), k, 0) for k in (1, 2, 4)) + r.normal(size=(N, N)).cumsum(1) * .02
    line = even(line, 3)
    return [np.zeros((N, N)), even(np.roll(line, 1, 0) - line, 3) * .12, line * .1]
def marks():
    c = even(pick('scuffed_cement', 'diffuse').mean(2)); g = even(pick('green_metal_rust', 'diffuse').mean(2), 8)
    r = np.random.default_rng(3); s = np.zeros((N, N))
    for _ in range(260): # scratches, wrapping round the borders
        x, y, a, l, b, w = r.random() * N, r.random() * N, r.normal(0, .5) + (np.pi / 2 if r.random() < .3 else 0), r.exponential(60) + 12, r.normal(0, .004), r.random() ** 3 * .8 + .2
        for t in np.arange(0, l, .5): s[int(y) % N, int(x) % N] = max(s[int(y) % N, int(x) % N], w * np.sin(np.pi * t / l) ** .5); x += np.cos(a) * .5; y += np.sin(a) * .5; a += b * .5
    return [c * .16, g * .12, s - .5]
def column(rows): return np.vstack([np.clip(x + .5, 0, 1) for x in rows])
sheet = np.hstack([column(brushed() if s is None else surface(s[0])) for s in SURFACES] + [column(marks())])
Image.fromarray(np.round(sheet * 255).astype('uint8')).convert('RGB').save('public/assets/cabin.webp', quality=45, method=6)
