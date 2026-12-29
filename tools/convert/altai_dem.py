"""Bakes the terrain around the Altai circuit (Bukhtarma reservoir, East Kazakhstan) from the
public AWS Terrarium elevation tiles into public/data/altai-{dem,horizon}.bin.

    pip install numpy scipy pillow && python3 tools/convert/altai_dem.py

Heights are metres above the lake, scaled by VERTICAL. The lake bed is invented: the source only
knows the water surface.
"""
import io
import json
import math
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, map_coordinates

LAT, LON = 49.305, 84.1113  # survey origin; the circuit's centre lies OFFSET metres from it
OFFSET = (-72, -56)  # east, south
LAKE = 388.0
VERTICAL = 0.8
OUT = Path(__file__).parents[2] / "public/data"


def tile(z, x, y):
    url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
    for attempt in range(6):
        try:
            data = urllib.request.urlopen(url, timeout=15).read()
            rgb = np.asarray(Image.open(io.BytesIO(data)).convert("RGB")).astype(float)
            return rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
        except Exception:
            if attempt == 5:
                raise


def survey(size, res, z, blur):
    """res x res heights (m above sea) over a square of `size` metres, first and last sample on its edge."""
    n = 2**z
    metres = 40075016.7 * math.cos(math.radians(LAT)) / 256 / n
    cx = (LON + 180) / 360 * n * 256
    cy = (1 - math.asinh(math.tan(math.radians(LAT))) / math.pi) / 2 * n * 256
    at = np.linspace(-size / 2, size / 2, res)
    px, py = cx + (at + OFFSET[0]) / metres, cy + (at + OFFSET[1]) / metres
    x0, x1, y0, y1 = (int(v // 256) for v in (px[0] - 4, px[-1] + 4, py[0] - 4, py[-1] + 4))
    grid = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    keys = [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]
    with ThreadPoolExecutor(8) as pool:
        for (x, y), h in zip(keys, pool.map(lambda k: tile(z, *k), keys)):
            grid[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = h
    yy, xx = np.meshgrid(py - y0 * 256 - 0.5, px - x0 * 256 - 0.5, indexing="ij")
    return map_coordinates(gaussian_filter(grid, blur), [yy, xx], order=3)


def above_lake(h, step):
    """Relative heights with a clean shoreline: land rises from the water, the bed falls away from it."""
    water = h < LAKE + 1
    land = np.maximum((h - LAKE) * VERTICAL, np.minimum(distance_transform_edt(~water) * step * 0.03, 1.2))
    return np.where(water, -np.minimum(distance_transform_edt(water) * step * 0.06, 8), land)


meta = {"source": f"AWS Terrarium DEM, Bukhtarma reservoir, {LAT} N {LON} E", "verticalScale": VERTICAL}
for name, file, size, res, z, blur in (("valley", "dem", 1800, 361, 13, 1), ("horizon", "horizon", 18000, 257, 11, 0.8)):
    h = above_lake(survey(size, res, z, blur), size / (res - 1))
    low, span = float(h.min()), float(h.max() - h.min())
    np.round((h - low) / span * 65535).astype("<u2").tofile(OUT / f"altai-{file}.bin")
    meta[name] = {"res": res, "sizeM": size, "minM": round(low, 3), "scaleM": round(span, 3)}
    print(name, meta[name])
(OUT / "altai-dem.json").write_text(json.dumps(meta, indent=2) + "\n")
