// Boughs, sprays, leaves and tufts of grass: spruce twigs, bark and grass from photographs (tools/convert), the rest painted at load
// time, and the tools to keep them crisp far away.
import * as THREE from 'three/webgpu';
import { publicUrl } from '../data';
import { mulberry32 } from './relief';

/** RGBA pixels: r = tone (0 dark needle .. 1 young tip), g = wood, b = light of the crown (impostors only), a = coverage. */
export interface Picture { data: Uint8Array; width: number; height: number }

/** The four tiles of the foliage atlas. In each the stalk starts in the middle of the left edge, or hangs from the whole top edge. */
export const TILE = { spruce: 0, curtain: 1, larch: 2, birch: 3 } as const;
const SIDE = 512, EDGE = 5;

type Rng = () => number;

class Brush {
  readonly data = new Uint8Array(4 * (2 * SIDE) ** 2);

  constructor(private tile: number) {}

  into(tile: number) { this.tile = tile; }

  /** One texel of the current tile (0,0 = top left). Later strokes lie on top. */
  private dab(x: number, y: number, cover: number, tone: number, wood: number) {
    if (x < EDGE || y < 0 || x >= SIDE - EDGE || y >= SIDE - EDGE || cover <= 0) return;
    const k = 4 * (x + (this.tile & 1) * SIDE + (y + (this.tile >> 1) * SIDE) * 2 * SIDE), d = this.data;
    d[k] = d[k] * (1 - cover) + tone * 255 * cover;
    d[k + 1] = d[k + 1] * (1 - cover) + wood * 255 * cover;
    d[k + 3] = Math.max(d[k + 3], cover * 255);
  }

  /** The two spruce tiles from the photograph. */
  photo({ data, width }: Picture) {
    for (let y = 0; y < SIDE; y++) for (let x = 0; x < 2 * SIDE; x++) for (const [to, row] of [[0, 0], [3, 1], [1, 2]]) this.data[4 * (x + y * 2 * SIDE) + to] = data[4 * (x + (y + row * SIDE) * width)];
  }

  /** A tapering stroke. */
  line(x0: number, y0: number, x1: number, y1: number, w0: number, w1: number, tone: number, wood = 0) {
    const w = Math.max(w0, w1) + 1, dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy || 1;
    for (let y = Math.floor(Math.min(y0, y1) - w); y <= Math.max(y0, y1) + w; y++) for (let x = Math.floor(Math.min(x0, x1) - w); x <= Math.max(x0, x1) + w; x++) {
      const t = Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / l2));
      this.dab(x, y, Math.min(1, w0 + (w1 - w0) * t + .5 - Math.hypot(x - x0 - dx * t, y - y0 - dy * t)), tone, wood);
    }
  }

  /** A pointed oval leaf with a paler midrib. */
  leaf(x: number, y: number, angle: number, long: number, wide: number, tone: number) {
    const c = Math.cos(angle), s = Math.sin(angle);
    for (let j = Math.floor(y - long); j <= y + long; j++) for (let i = Math.floor(x - long); i <= x + long; i++) {
      const u = ((i - x) * c + (j - y) * s) / long, v = ((j - y) * c - (i - x) * s) / wide;
      if (u < 0 || u > 1) continue;
      const half = Math.sin(Math.PI * u ** .75) * .5;
      this.dab(i, j, Math.min(1, (half - Math.abs(v)) * wide + .5), Math.abs(v) * wide < .8 ? tone + .15 : tone - .12 * Math.sign(v), 0);
    }
  }
}

/** Needles along a twig, all pointing to its tip. */
function needles(b: Brush, x0: number, y0: number, x1: number, y1: number, long: number, r: Rng, tone: number) {
  const l = Math.hypot(x1 - x0, y1 - y0), a = Math.atan2(y1 - y0, x1 - x0);
  b.line(x0, y0, x1, y1, 1.3, .7, .3, 1);
  for (let d = 0; d < l; d += 2.6) for (const side of [-1, 1]) {
    const x = x0 + (x1 - x0) * d / l, y = y0 + (y1 - y0) * d / l, turn = a + side * (.75 - .3 * d / l + (r() - .5) * .35), n = long * (.75 + r() * .4) * (1 - .35 * d / l);
    b.line(x, y, x + Math.cos(turn) * n, y + Math.sin(turn) * n, 1.15, .7, Math.max(.02, tone + (r() - .5) * .4 + .42 * (d / l) ** 2));
  }
}

/** Painted stand-ins for the photographed spruce. */
function spruceTiles(b: Brush, r: Rng) {
  const mid = SIDE / 2;
  // spruce: a flat fan, twigs off both sides and shorter ones off those
  b.line(0, mid, SIDE * .95, mid, 5, 1.5, .2, 1);
  for (let i = 0; i < 30; i++) {
    const t = .02 + i / 30 * .93, side = i % 2 ? 1 : -1, l = SIDE * .47 * Math.min(1, t * 3.2 + .3) * Math.min(1, (1.04 - t) * 1.9) * (.62 + r() * .44);
    const a = side * (1.02 - t * .35 + (r() - .5) * .22), x = SIDE * t, x1 = x + Math.cos(a) * l, y1 = mid + Math.sin(a) * l, tone = .12 + r() * .16 + t * .25;
    for (let k = 1; k < 5; k++) for (const q of [-1, 1]) {
      const f = k / 5 + r() * .08, n = l * .32 * (1 - f * .72), c = a + q * (.8 + r() * .2);
      needles(b, x + (x1 - x) * f, mid + (y1 - mid) * f, x + (x1 - x) * f + Math.cos(c) * n, mid + (y1 - mid) * f + Math.sin(c) * n, 12, r, tone);
    }
    needles(b, x, mid, x1, y1, 13, r, tone + .16);
  }
  needles(b, SIDE * .5, mid, SIDE * .985, mid, 15, r, .55);

  // hanging twigs, side by side along a bough
  b.into(TILE.curtain);
  for (let i = 0; i < 40; i++) {
    const x = SIDE * (.03 + .94 * i / 40 + (r() - .5) * .03), l = SIDE * (.25 + r() * .68) * (.55 + .45 * Math.sin(Math.PI * (i + .5) / 40)), x1 = x + (r() - .4) * 34;
    for (let k = 1; k < 5; k++) {
      const f = k / 5 + r() * .1, q = r() < .5 ? -1 : 1;
      needles(b, x + (x1 - x) * f, l * f, x + (x1 - x) * f + q * l * .1, l * f + l * .17, 11, r, .1 + r() * .15);
    }
    needles(b, x, 0, x1, l, 13, r, .2 + r() * .2);
  }
}

/** Photographed twigs: tone, coverage and wood below each other, the tiles `spruce` and `curtain` side by side. */
let twigs: Picture | undefined;
/** Spruce, larch, birch and dead wood, one layer each, in the order of the tree kinds. Plain colours until the photographs are there. */
let barks = barkArray({ data: new Uint8Array([78, 72, 65, 255, 96, 74, 62, 255, 188, 183, 171, 255, 108, 104, 98, 255]), width: 1, height: 4 });
export const barkPhoto = (): THREE.DataArrayTexture => barks;

function barkArray({ data, width, height }: Picture): THREE.DataArrayTexture {
  const map = new THREE.DataArrayTexture(data, width, height / 4, 4);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 4;
  map.colorSpace = THREE.SRGBColorSpace;
  map.needsUpdate = true;
  return map;
}

/** Tufts of tussock, feather grass, meadow and reed side by side: r tone (.5 = the plain colour), g 0 green .. 1 straw and plume, a coverage. Empty until the photographs are there. */
export const TUFTS = 4;
let grass: Picture[] = [{ data: new Uint8Array(4 * TUFTS), width: TUFTS, height: 1 }];
export const grassAtlas = (): Picture[] => grass;

/** Fetch the photographs. Call it before the first plant is built; without them the painted twigs stay. */
export async function loadFoliage(): Promise<void> {
  const pixels = async (file: string): Promise<Picture> => {
    const answer = await fetch(publicUrl(`assets/${file}`));
    if (!answer.ok) throw new Error(`${file}: ${answer.status}`);
    const image = await createImageBitmap(await answer.blob(), { colorSpaceConversion: 'none' }), { width, height } = image;
    const pen = new OffscreenCanvas(width, height).getContext('2d')!;
    pen.drawImage(image, 0, 0);
    return { data: new Uint8Array(pen.getImageData(0, 0, width, height).data.buffer), width, height };
  };
  const [a, b, c] = await Promise.all([pixels('twigs.webp'), pixels('bark.webp'), pixels('grass.webp')]);
  twigs = a;
  barks = barkArray(b);
  const side = c.height / 3, tufts: Picture = { data: new Uint8Array(4 * c.width * side), width: c.width, height: side };
  for (let k = 0; k < c.width * side; k++) for (const [to, row] of [[0, 0], [3, 1], [1, 2]]) tufts.data[4 * k + to] = c.data[4 * (k + row * side * c.width)];
  grass = mipChain(tufts, TUFTS, 1);
}

function paintAtlas(): Picture {
  const b = new Brush(TILE.spruce), r = mulberry32(5501), mid = SIDE / 2;
  if (twigs) b.photo(twigs); else spruceTiles(b, r);
  // larch: thin twigs with soft tufts, plenty of sky between them
  b.into(TILE.larch);
  b.line(0, mid, SIDE * .95, mid, 4.5, 1.2, .3, 1);
  for (let i = 0; i < 42; i++) {
    const t = .05 + i / 42 * .9, side = i % 2 ? 1 : -1, l = SIDE * .45 * Math.min(1, t * 3 + .3) * Math.min(1, (1.08 - t) * 1.7) * (.35 + r() * .7);
    const a = side * (1.1 - t * .4 + (r() - .5) * .35), x = SIDE * t, bow = side * 16 * r();
    const at = (f: number): [number, number] => [x + Math.cos(a) * l * f + bow * f * f, mid + Math.sin(a) * l * f];
    b.line(x, mid, ...at(1), 1.6, .8, .35, 1);
    for (let d = .06; d <= 1; d += 14 / l) {
      const [cx, cy] = at(d), n = 6 + r() * 6;
      for (let k = 0; k < 11; k++) { const c = k / 11 * 6.283 + r() * .4; b.line(cx, cy, cx + Math.cos(c) * n, cy + Math.sin(c) * n, 1.1, .75, .12 + r() * .5 + .3 * d); }
    }
  }

  // birch: weeping twigs full of small leaves
  b.into(TILE.birch);
  for (let i = 0; i < 24; i++) {
    const q = (i + .5) / 12 - 1, x = SIDE * (.5 + q * .2), l = SIDE * (.35 + r() * .6) * (1 - .5 * q * q), drift = q * SIDE * .24 + (r() - .5) * 70;
    const at = (f: number): [number, number] => [x + drift * Math.sqrt(f), 26 * q * q + l * f];
    for (let k = 0; k < 8; k++) b.line(...at(k / 8), ...at((k + 1) / 8), 1.5, 1.2, .3, 1);
    for (let d = .04; d < 1; d += 11 / l) {
      const [cx, cy] = at(d), side = r() < .5 ? -1 : 1;
      b.leaf(cx, cy, Math.PI / 2 - side * (.35 + r() * .9), 15 + r() * 10, 13 + r() * 6, .05 + r() * .75);
    }
  }
  return { data: b.data, width: 2 * SIDE, height: 2 * SIDE };
}

/** Half the size. Colours count by coverage, so the empty background never bleeds in. */
function halved({ data, width, height }: Picture): Picture {
  const w = Math.max(1, width >> 1), h = Math.max(1, height >> 1), to = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let a = 0;
    const sum = [0, 0, 0], plain = [0, 0, 0];
    for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const k = 4 * (Math.min(width - 1, 2 * x + i) + Math.min(height - 1, 2 * y + j) * width);
      a += data[k + 3];
      for (let c = 0; c < 3; c++) { sum[c] += data[k + c] * data[k + 3]; plain[c] += data[k + c]; }
    }
    const k = 4 * (x + y * w);
    for (let c = 0; c < 3; c++) to[k + c] = a ? sum[c] / a : plain[c] / 4;
    to[k + 3] = a / 4;
  }
  return { data: to, width: w, height: h };
}

/** All mip levels. Averaged needles would fade below the alpha test, so every tile keeps the share of covered texels it has close up. */
export function mipChain(first: Picture, across: number, down: number): Picture[] {
  const levels = [first];
  const share = (p: Picture, tile: number, gain: number) => {
    const w = p.width / across, h = p.height / down, x0 = (tile % across) * w, y0 = Math.floor(tile / across) * h;
    let n = 0;
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (p.data[4 * (x + y * p.width) + 3] * gain > 127) n++;
    return n / (w * h);
  };
  const goal = Array.from({ length: across * down }, (_, t) => share(first, t, 1));
  for (let p = first; p.width > 1 || p.height > 1;) {
    p = halved(p);
    const w = p.width / across, h = p.height / down, kept: Picture = { ...p, data: p.data.slice() };
    if (w >= 4 && h >= 4) goal.forEach((g, t) => {
      let lo = .5, hi = 6;
      for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (share(p, t, m) < g) lo = m; else hi = m; }
      const x0 = (t % across) * w, y0 = Math.floor(t / across) * h;
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const k = 4 * (x + y * p.width) + 3; kept.data[k] = Math.min(255, p.data[k] * hi); }
    });
    levels.push(kept);
  }
  return levels;
}

export function pictureTexture(levels: Picture[]): THREE.DataTexture {
  const { data, width, height } = levels[0];
  const map = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.mipmaps = levels as unknown as THREE.DataTexture['mipmaps'];
  map.generateMipmaps = false;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.colorSpace = THREE.NoColorSpace;
  map.needsUpdate = true;
  return map;
}

let atlas: Picture[] | undefined;
export const foliageAtlas = (): Picture[] => (atlas ??= mipChain(paintAtlas(), 2, 2));

/** Atlas coordinates of a point in a tile. */
export const tileUV = (tile: number, u: number, v: number): [number, number] => [((tile & 1) + u) / 2, ((tile >> 1) + v) / 2];
