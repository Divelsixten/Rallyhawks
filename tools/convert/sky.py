"""Turns a sky panorama (Radiance .hdr, 2:1) into the game's sky picture.

  python3 tools/convert/sky.py sky.hdr public/assets/sky.webp [width]

Keeps 90 to -2 degrees of elevation, turns the sun to the middle, and rolls off the brightest part: the game draws
the sun's disc and glow itself. Needs numpy and Pillow.
"""
import sys
import numpy as np
from PIL import Image

LOW = 2  # degrees below the horizon, as in src/world/panorama.ts


def read(path):
    raw = open(path, 'rb').read()
    head = raw.index(b'\n\n') + 2
    end = raw.index(b'\n', head)
    _, h, _, w = raw[head:end].split()
    h, w, at, data = int(h), int(w), end + 1, np.frombuffer(raw, np.uint8)
    out = np.empty((h, 4, w), np.uint8)
    for y in range(h):
        assert data[at] == 2 and data[at + 1] == 2, 'run-length encoded scanlines expected'
        at += 4
        for c in range(4):
            x = 0
            while x < w:
                n = int(data[at])
                if n > 128:
                    out[y, c, x:x + n - 128] = data[at + 1]
                    x, at = x + n - 128, at + 2
                else:
                    out[y, c, x:x + n] = data[at + 1:at + 1 + n]
                    x, at = x + n, at + 1 + n
    scale = np.ldexp(1.0, out[:, 3].astype(int) - 136).astype(np.float32)
    return np.stack([out[:, c] * scale for c in range(3)], -1)


source, target, width = sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 6144
sky = read(source)
h, w, _ = sky.shape
light = sky.sum(-1)
rows, cols = np.nonzero(light > light.max() * .5)
sun = int(np.median(cols))
print('sun at', round(90 - np.median(rows) / h * 180, 1), 'degrees of elevation')
sky = np.roll(sky[:round(h * (90 + LOW) / 180)], w // 2 - sun, 1)
white = np.percentile(sky.max(-1), 90)
sky = 1 - np.exp(-1.5 * sky / white)
srgb = np.where(sky < .0031308, sky * 12.92, 1.055 * sky ** (1 / 2.4) - .055)
srgb += (np.random.default_rng(1).random(srgb.shape) - .5) / 255
image = Image.fromarray((np.clip(srgb, 0, 1) * 255 + .5).astype(np.uint8))
image.resize((width, round(width / 360 * (90 + LOW))), Image.LANCZOS).save(target, quality=92, method=6)
