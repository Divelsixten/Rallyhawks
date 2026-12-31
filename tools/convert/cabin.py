"""The feel of the cabin's surfaces from Poly Haven (CC0): python3 cabin.py -> public/assets/grain.webp, weave.webp
red/green: slope of the surface (normal map x, y), blue: stains. grain = Leather White + Scuffed Cement, weave = Rough Linen.
Needs Pillow, numpy and curl. Lossless, because colour subsampling would smear the slopes."""
import io, json, subprocess
import numpy as np
from PIL import Image

N = 512
def curl(url): return subprocess.run(['curl', '-sfL', url], capture_output=True, check=True).stdout
def pick(asset, *maps):
    files = json.loads(curl(f'https://api.polyhaven.com/files/{asset}'))
    key = next(k for k in files if k.lower() in maps)
    return np.asarray(Image.open(io.BytesIO(curl(files[key]['1k']['jpg']['url']))).convert('RGB').resize((N, N), Image.LANCZOS), float) / 255
def slopes(asset, strong):
    n = pick(asset, 'nor_gl')[:, :, :2] - .5
    n -= n.mean((0, 1))
    return n * strong / n.std()
def even(x):
    """Stains without the picture's large light and dark halves (they would show as a repeat)."""
    f = np.fft.fft2(x); y = np.fft.fftfreq(N)[:, None] * N; z = np.fft.fftfreq(N)[None] * N
    f[(y ** 2 + z ** 2) < 5] = 0
    x = np.fft.ifft2(f).real
    return x / x.std() * .16
def save(name, n, stain):
    a = np.clip(np.dstack([n[:, :, 0] + .5, n[:, :, 1] + .5, stain + .5]), 0, 1)
    a = np.round(a * 42) * 6
    Image.fromarray(a.astype('uint8')).save(f'public/assets/{name}.webp', lossless=True, quality=100, method=6)
save('grain', slopes('leather_white', .15), even(pick('scuffed_cement', 'diffuse', 'diff', 'col').mean(2)))
save('weave', slopes('rough_linen', .15), even(pick('rough_linen', 'ao', 'arm')[:, :, 0]))
