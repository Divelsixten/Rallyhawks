// Stones, from the outcrops of the steppe to the boulders of the shore: five scanned ones (tools/convert/stones.py), known by
// what one sees of them in every direction. So their colour and fine relief fit any number of triangles, and the plainest
// model of a stone is lit like the full one. All stones of one level of detail are one draw: the vertex shader looks up the
// shape a stone has. Without the scans the same is done with shapes made at boot.
import { soaking } from '../look/wetLook';
import * as THREE from 'three/webgpu';
import {
  Fn, abs, attribute, cameraViewMatrix, cross, dFdx, dFdy, dot, float, fract, ivec2, mix, normalLocal, normalize, positionGeometry, positionWorld, pow,
  saturate, smoothstep, step, texture, textureLoad, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { imagePixels, publicUrl } from '../data';
import { ON_CHANGE } from '../look/buffers';
import type { PlantQuality } from '../look/quality';
import { mulberry32, sat } from './numbers';
import { inSight } from './sight';
import { WATER_Y } from './terrain';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;
type Rng = () => number;

// ---------------------------------------------------------------- made shapes

const LATTICE = Float32Array.from({ length: 4096 }, (_, i) => { let h = Math.imul(i ^ (i >>> 7), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; });
/** Smooth noise in space, 0..1, with a period of 16. */
function noise3(x: number, y: number, z: number): number {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), a = x - i, b = y - j, c = z - k;
  const u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b), w = c * c * (3 - 2 * c);
  const i0 = i & 15, i1 = i + 1 & 15, j0 = (j & 15) << 4, j1 = (j + 1 & 15) << 4, k0 = (k & 15) << 8, k1 = (k + 1 & 15) << 8, L = LATTICE;
  const p = L[i0 | j0 | k0], q = L[i0 | j1 | k0], r = L[i0 | j0 | k1], s = L[i0 | j1 | k1];
  const e = p + (L[i1 | j0 | k0] - p) * u, f = q + (L[i1 | j1 | k0] - q) * u, g = r + (L[i1 | j0 | k1] - r) * u, h = s + (L[i1 | j1 | k1] - s) * u;
  const m = e + (f - e) * v, n = g + (h - g) * v;
  return m + (n - m) * w;
}

interface Plane { x: number; y: number; z: number }
/** A stone as a function of direction: how far its surface is from its middle. */
export class Sculpture {
  /** Cutting planes, as normal / distance. */
  private readonly cuts: Plane[] = [];
  private readonly seed: number;

  /**
   * `axes`: half its size; `cuts`: broken faces; `edge`: how often the sum of powers is squared, 3 worn round .. 5 freshly
   * split; `rough`: lumps and hollows; `beds`: layers through its height.
   */
  constructor(r: Rng, readonly axes: [number, number, number], cuts: number, private readonly edge: number, private readonly rough: number, private readonly beds = 0) {
    this.seed = r() * 16;
    // granite splits along three sets of joints, roughly square to each other; the rest are chance breaks
    const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler((r() - .5) * .5, r() * 6.283, (r() - .5) * .5)), v = new THREE.Vector3();
    for (let i = 0; i < cuts; i++) {
      if (i < 6) v.setComponent(i % 3, i < 3 ? 1 : -1).setComponent((i + 1) % 3, (r() - .5) * .7).setComponent((i + 2) % 3, (r() - .5) * .7);
      else v.set(r() - .5, (r() - .5) * .9, r() - .5);
      v.normalize().applyQuaternion(turn);
      const wide = Math.hypot(v.x * axes[0], v.y * axes[1], v.z * axes[2]) * ((i < 6 ? .62 : .76) + r() * .26);
      this.cuts.push({ x: v.x / wide, y: v.y / wide, z: v.z / wide });
    }
  }

  /** Distance to the surface along the unit vector; `fine` with all its relief. */
  at(x: number, y: number, z: number, fine = true): number {
    const [a, b, c] = this.axes, edge = this.edge, e = x / a, f = y / b, g = z / c, { cuts } = this;
    // the nearest of all faces, with rounded edges between them
    let sum = e * e + f * f + g * g;
    for (let i = 1; i < edge; i++) sum *= sum;
    for (let k = 0; k < cuts.length; k++) {
      const q = cuts[k];
      let t = q.x * x + q.y * y + q.z * z;
      if (t < .4) continue;
      for (let i = 0; i < edge; i++) t *= t;
      sum += t;
    }
    for (let i = 0; i < edge; i++) sum = Math.sqrt(sum);
    let r = 1 / sum;
    const s = this.seed, k = this.rough, px = x * r, py = y * r, pz = z * r;
    const big = noise3(px * 1.9 + s, py * 1.9 + 3, pz * 1.9 + s), mid = noise3(px * 4.3 + 7, py * 4.3 + s, pz * 4.3);
    r *= 1 + k * ((big - .5) * .34 + (mid - .5) * .13);
    if (this.beds) {
      // soft layers weather back, hard ones stand out as ledges; no ledge runs all the way round
      const layer = py * this.beds + big * .9 + s, t = layer - Math.floor(layer), hard = noise3(Math.floor(layer) * 3.7, 2, s);
      const notch = Math.exp(-((t - .5) ** 2) * 90) * (.35 + hard * .65) * sat(mid * 2.4 - .55);
      r *= 1 - (.13 * notch + .07 * (hard - .5)) * (1 - y * y);
    }
    if (!fine) return r;
    const f1 = noise3(px * 10 + s, py * 10, pz * 10 + 5), f2 = noise3(px * 23, py * 23 + s, pz * 23);
    // cracks: thin valleys where a slow noise crosses its middle
    const crack = Math.max(0, 1 - Math.abs(noise3(px * 2.7 + 9, py * 2.7 + s, pz * 2.7 + 4) - .5 + (f1 - .5) * .09) * 42) * sat(big * 4 - 1.9);
    return r * (1 + k * ((f1 - .5) * .062 + (f2 - .5) * .04) - crack * .035);
  }

  /** Slides a direction onto the edge between two faces if one is within `reach`, so that few triangles keep the edges straight. */
  snap(v: THREE.Vector3, reach: number): void {
    let p: Plane | null = null, q: Plane | null = null, a = 0, b = 0;
    for (const c of this.cuts) {
      const t = c.x * v.x + c.y * v.y + c.z * v.z;
      if (t > a) { q = p; b = a; p = c; a = t; } else if (t > b) { q = c; b = t; }
    }
    if (!p || !q || b * this.at(v.x, v.y, v.z, false) < .82) return;
    const g = new THREE.Vector3(p.x - q.x, p.y - q.y, p.z - q.z);
    g.addScaledVector(v, -g.dot(v));
    const far = (b - a) / g.lengthSq();
    if (Math.abs(far) * g.length() < reach) v.addScaledVector(g, far).normalize();
  }
}

/** Half the size along x, height, and z of each; the middle of a stone lies a little above its foot. */
export function sculptures(): Sculpture[] {
  const r = mulberry32(51907), one = (long: number, tall: number, wide: number, cuts: number, edge: number, rough: number, beds = 0) => new Sculpture(r, [long, tall, wide], cuts, edge, rough, beds);
  return [
    // bedded outcrops of the steppe: broad, with ledges
    one(1.12, .92, 1.02, 11, 5, .8, 3.1), one(1.18, .86, .98, 9, 5, 1, 4.2),
    // split granite
    one(1.2, .8, 1, 13, 5, .8), one(1.08, .92, 1.05, 11, 5, .9), one(1.3, .74, .92, 14, 5, .75), one(1.1, .84, 1.08, 10, 4, 1),
    // worn by ice and water
    one(1.06, .7, .88, 5, 3, 1), one(.98, .78, .9, 3, 3, 1.1),
  ];
}
export type Sort = 'outcrop' | 'broken' | 'worn';
/** Which shapes a stone of each sort may have, of the made ones and of the scans. */
const MADE: Record<Sort, number[]> = { outcrop: [0, 1, 2], broken: [2, 3, 4, 5], worn: [5, 6, 7] }, SCANNED: Record<Sort, number[]> = { outcrop: [0, 1, 2], broken: [1, 2, 3, 5], worn: [2, 3, 4, 5] };

/** One shape as an ordinary mesh with exact normals, for stones that lie on the road or fly off the wheels. */
export function pebble(shape: Sculpture, detail: number): THREE.BufferGeometry {
  const { at, index } = ball(detail), p: number[] = [], n: number[] = [], a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), side = new THREE.Vector3();
  const on = (v: THREE.Vector3) => v.normalize().multiplyScalar(shape.at(v.x, v.y, v.z, false)), step = .25 / (detail + 1);
  for (const v of at) {
    shape.snap(v, .3 / (detail + 1));
    side.set(-v.z, 0, Math.abs(v.x) + Math.abs(v.z) < 1e-3 ? 1 : v.x).normalize();
    const up = new THREE.Vector3().crossVectors(v, side), slope = (d: THREE.Vector3, to: THREE.Vector3) => to.copy(on(b.copy(v).addScaledVector(d, step))).sub(on(c.copy(v).addScaledVector(d, -step)));
    const s = slope(side, new THREE.Vector3()), u = slope(up, new THREE.Vector3());
    on(a.copy(v));
    s.cross(u).normalize();
    if (s.dot(v) < 0) s.negate();
    p.push(a.x, a.y, a.z);
    n.push(s.x, s.y, s.z);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  geo.setIndex(index);
  return geo;
}

/** 720, 180, 80 and 20 triangles. */
const DETAIL = [5, 2, 1, 0];
/** The sphere that every shape of one level is pulled from. */
function ball(detail: number): { at: THREE.Vector3[]; index: number[] } {
  const p = new THREE.IcosahedronGeometry(1, detail).getAttribute('position'), seen = new Map<string, number>(), at: THREE.Vector3[] = [], index: number[] = [];
  for (let i = 0; i < p.count; i++) {
    const v = new THREE.Vector3().fromBufferAttribute(p, i).normalize(), key = [v.x, v.y, v.z].map((q) => Math.round(q * 1e4) + 0).join();
    let k = seen.get(key);
    if (k === undefined) { k = at.length; seen.set(key, k); at.push(v); }
    index.push(k);
  }
  return { at, index };
}

const TILE = 112, RIM = 8, CELL = TILE + 2 * RIM, ACROSS = 4, DOWN = 2;
/** The direction a texel of the relief map stands for: the upper half in the middle diamond, the lower folded into the corners. */
function facing(u: number, v: number, to: THREE.Vector3): THREE.Vector3 {
  const y = 1 - Math.abs(u) - Math.abs(v);
  if (y < 0) to.set((1 - Math.abs(v)) * (u < 0 ? -1 : 1), y, (1 - Math.abs(u)) * (v < 0 ? -1 : 1));
  else to.set(u, y, v);
  return to.normalize();
}

/** rgb: the normal in the stone's own space; a: above .5 a worn ridge, below a hollow. With three smaller copies, as far as the rims last. */
function reliefMap(shapes: Sculpture[]): THREE.DataTexture {
  const width = CELL * ACROSS, high = CELL * DOWN, bytes = new Uint8Array(width * high * 4), d = new THREE.Vector3();
  const pos = new Float32Array(3 * TILE * TILE), far = new Float32Array(TILE * TILE);
  // over the rim the map goes on folded: the same texel from the other half of that side
  const fold = (i: number, j: number) => {
    if ((i | j) >= 0 && i < TILE && j < TILE) return i + j * TILE;
    if (i < 0 || i >= TILE) { i = i < 0 ? -1 - i : 2 * TILE - 1 - i; j = TILE - 1 - j; }
    if (j < 0 || j >= TILE) { j = j < 0 ? -1 - j : 2 * TILE - 1 - j; i = TILE - 1 - i; }
    return i + j * TILE;
  };
  shapes.forEach((shape, n) => {
    for (let j = 0; j < TILE; j++) for (let i = 0; i < TILE; i++) {
      const k = i + j * TILE;
      facing((i + .5) / TILE * 2 - 1, (j + .5) / TILE * 2 - 1, d);
      const r = far[k] = shape.at(d.x, d.y, d.z);
      pos[3 * k] = d.x * r; pos[3 * k + 1] = d.y * r; pos[3 * k + 2] = d.z * r;
    }
    const x0 = n % ACROSS * CELL, y0 = Math.floor(n / ACROSS) * CELL;
    for (let v = 0; v < TILE; v++) for (let u = 0; u < TILE; u++) {
      const k = u + v * TILE;
      const a = 3 * fold(u + 1, v), b = 3 * fold(u - 1, v), c = 3 * fold(u, v + 1), e = 3 * fold(u, v - 1);
      const ax = pos[a] - pos[b], ay = pos[a + 1] - pos[b + 1], az = pos[a + 2] - pos[b + 2], bx = pos[c] - pos[e], by = pos[c + 1] - pos[e + 1], bz = pos[c + 2] - pos[e + 2];
      const x = by * az - bz * ay, y = bz * ax - bx * az, z = bx * ay - by * ax;
      const l = (x * pos[3 * k] + y * pos[3 * k + 1] + z * pos[3 * k + 2] < 0 ? -127.5 : 127.5) / (Math.sqrt(x * x + y * y + z * z) || 1);
      const round = (far[fold(u + 4, v)] + far[fold(u - 4, v)] + far[fold(u, v + 4)] + far[fold(u, v - 4)]) / 4, o = 4 * (x0 + u + RIM + (y0 + v + RIM) * width);
      bytes[o] = 127.5 + x * l; bytes[o + 1] = 127.5 + y * l; bytes[o + 2] = 127.5 + z * l;
      bytes[o + 3] = 255 * sat(.5 + (far[k] / round - 1) * 7);
    }
    for (let j = -RIM; j < TILE + RIM; j++) for (let i = -RIM; i < TILE + RIM; i++) {
      if ((i | j) >= 0 && i < TILE && j < TILE) continue;
      const k = fold(i, j), u = k % TILE, from = 4 * (x0 + u + RIM + (y0 + (k - u) / TILE + RIM) * width);
      bytes.copyWithin(4 * (x0 + i + RIM + (y0 + j + RIM) * width), from, from + 4);
    }
  });
  const mips: { data: Uint8Array; width: number; height: number }[] = [{ data: bytes, width, height: high }];
  for (let m = 1; m <= Math.log2(RIM); m++) {
    const from = mips[m - 1], w = from.width / 2, h = from.height / 2, data = new Uint8Array(w * h * 4);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) for (let c = 0; c < 4; c++) {
      const o = 4 * (2 * i + 2 * j * from.width) + c;
      data[4 * (i + j * w) + c] = (from.data[o] + from.data[o + 4] + from.data[o + 4 * from.width] + from.data[o + 4 * from.width + 4] + 2) >> 2;
    }
    mips.push({ data, width: w, height: h });
  }
  const map = new THREE.DataTexture(bytes, width, high, THREE.RGBAFormat);
  map.mipmaps = mips as never;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.needsUpdate = true;
  return map;
}

const GRAIN = 256;
/** The face of a stone from close by, tileable. rg: slope of the grain, b: its tone with crystals, a: blotches for lichen. */
function grainMap(): THREE.DataTexture {
  const n = GRAIN, bytes = new Uint8Array(n * n * 4), high = new Float32Array(n * n), tone = new Float32Array(n * n), r = mulberry32(7103);
  const at = (i: number, j: number) => (i & n - 1) + (j & n - 1) * n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = i + j * n, f = (w: number, s: number) => noise3(i * w * 16 / n, j * w * 16 / n, s);
    const a = f(1, 3.5), b = f(3, 5.5), c = f(7, 8.5), d = r();
    // pits where softer grains fell out
    const pit = Math.max(0, c - .66) * 2.2;
    high[k] = a * .5 + b * .34 + c * .16 + d * .03 - pit * .3;
    tone[k] = .5 + (a - .5) * .34 + (b - .5) * .36 + (c - .5) * .3 + (d - .5) * .2 - pit * .4;
    bytes[4 * k + 3] = 255 * sat((f(2, 11.5) * .72 + b * .18 + a * .2 - .3) * 1.9);
  }
  // crystals, dark mica and pale feldspar
  for (let q = 0; q < 2600; q++) {
    const x = Math.floor(r() * n), y = Math.floor(r() * n), wide = .7 + r() * 1.5, by = r() < .55 ? -.17 - r() * .2 : .12 + r() * .2, c = Math.cos(q), s = Math.sin(q);
    for (let j = -3; j <= 3; j++) for (let i = -3; i <= 3; i++) if (Math.max(Math.abs(i * c + j * s), Math.abs(j * c - i * s) * 1.6) < wide) tone[at(x + i, y + j)] += by;
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = i + j * n, slope = (a: number, b: number) => 255 * sat(.5 + (high[a] - high[b]) * 2);
    bytes[4 * k] = slope(at(i + 1, j), at(i - 1, j));
    bytes[4 * k + 1] = slope(at(i, j + 1), at(i, j - 1));
    bytes[4 * k + 2] = 255 * sat(tone[k]);
  }
  const map = new THREE.DataTexture(bytes, n, n, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

export interface Quarry {
  /** Where the points of all models lie: a column for each point, a row for each shape. */
  points: THREE.DataTexture;
  levels: THREE.BufferGeometry[];
  relief: THREE.DataTexture;
  /** Only the scans have one. */
  colour: THREE.DataTexture | null;
  grain: THREE.DataTexture;
  /** How the shapes lie in the maps: texels of each and of the rim around it, and how many side by side and below each other. */
  tile: number; rim: number; across: number; down: number;
  sorts: Record<Sort, number[]>;
}

function models(kinds: number, point: (kind: number, level: number, i: number, d: THREE.Vector3) => THREE.Vector3): Pick<Quarry, 'points' | 'levels'> {
  const balls = DETAIL.map(ball), columns = balls.reduce((n, b) => n + b.at.length, 0), points = new Float32Array(4 * columns * kinds);
  let first = 0;
  const levels = balls.map(({ at, index }, level) => {
    const geo = new THREE.BufferGeometry(), from = first, spot = new THREE.Float32BufferAttribute(at.flatMap((d) => [d.x, d.y, d.z]), 3);
    for (let kind = 0; kind < kinds; kind++) at.forEach((d, i) => point(kind, level, i, d).toArray(points, 4 * (from + i + kind * columns)));
    geo.setAttribute('position', spot);
    geo.setAttribute('normal', spot);
    geo.setAttribute('aPoint', new THREE.Float32BufferAttribute(at.map((_, i) => from + i), 1));
    geo.setIndex(index);
    first += at.length;
    return geo;
  });
  const map = new THREE.DataTexture(points, columns, kinds, THREE.RGBAFormat, THREE.FloatType);
  map.needsUpdate = true;
  return { points: map, levels };
}

/** The stones made at boot, for want of scans. */
export function madeQuarry(shapes = sculptures()): Quarry {
  const v = new THREE.Vector3(), made = models(shapes.length, (kind, level, _i, d) => {
    shapes[kind].snap(v.copy(d), [.07, .14, .2, .28][level]);
    // flat faces between few points would shrink the plain models
    return v.multiplyScalar(shapes[kind].at(v.x, v.y, v.z, false) * [1, 1.015, 1.04, 1.12][level]);
  });
  return { ...made, relief: reliefMap(shapes), colour: null, grain: grainMap(), tile: TILE, rim: RIM, across: ACROSS, down: DOWN, sorts: MADE };
}

export interface Scans { tile: number; rim: number; stones: { from: string; points: number[][] }[] }
/** From the files of tools/convert/stones.py; the pictures are red, green, blue, and normal x, y, z and hollows below each other. */
export function scannedQuarry({ tile, rim, stones }: Scans, colours: Uint8Array, planes: Uint8Array): Quarry {
  const across = 3, down = 2, cell = tile + 2 * rim, width = across * cell, height = down * cell, n = width * height, v = new THREE.Vector3(), relief = new Uint8Array(4 * n);
  for (let c = 0; c < 4; c++) for (let k = 0, o = c, from = 4 * n * c; k < n; k++, o += 4, from += 4) relief[o] = planes[from];
  const map = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
  };
  const colour = map(colours);
  colour.colorSpace = THREE.SRGBColorSpace;
  return { ...models(stones.length, (kind, level, i) => v.fromArray(stones[kind].points[level], 3 * i).divideScalar(1000)), relief: map(relief), colour, grain: grainMap(), tile, rim, across, down, sorts: SCANNED };
}

let quarry: Quarry | undefined;
/** Everything all stones share. */
export const getQuarry = (): Quarry => quarry ??= madeQuarry();

/** Fetch the scans. Call it before the first stone is drawn; without them the stones are made. */
export async function loadStones(): Promise<void> {
  const [scans, colours, planes] = await Promise.all([fetch(publicUrl('assets/stones.json')).then((r) => { if (!r.ok) throw new Error(`stones: ${r.status}`); return r.json() as Promise<Scans>; }), imagePixels('assets/stones.webp'), imagePixels('assets/stonesRelief.webp')]);
  quarry = scannedQuarry(scans, colours.data, planes.data);
}

/** One of the shapes as an ordinary mesh, for the stones of the road; its look needs to know which (aKind). */
export function model(kind: number, level: number): THREE.BufferGeometry {
  const { points, levels } = getQuarry(), { data, width } = points.image as unknown as { data: Float32Array; width: number }, from = levels[level].getAttribute('aPoint'), geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(Array.from({ length: 3 * from.count }, (_, k) => data[4 * (from.getX(Math.floor(k / 3)) + kind * width) + k % 3]), 3));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(new Float32Array(from.count).fill(kind), 1));
  geo.setIndex(levels[level].index);
  geo.computeVertexNormals();
  return geo;
}

// ---------------------------------------------------------------- look

/** What the look of a stone is made from; all per pixel. */
export interface Face {
  /** In the stone's own space, as sculpted: its normal and hollows are found from there. */
  at: V3;
  /** Half its size along its axes (m). */
  scale: V3;
  /** Shape (whole number), and a number of its own, 0..1. */
  kind: N; seed: N;
  /** 0 grey granite .. 1 warm sandstone. */
  warm: N;
  /** How damp and grown over the place is, 0 steppe .. 1 forest. */
  moss: N;
  /** Height over the ground, as a share of the stone's size. */
  high: N;
  /** From the stone's own axes to the world's. */
  turn: (v: V3) => V3;
}

/** Colour and world normal of a stone. `plain`: one look at the fine grain instead of three, and no relief from it. */
export function stoneLook(f: Face, plain: boolean): { colour: V3; normal: V3 } {
  const { relief, colour, grain, tile, rim, across, down } = getQuarry(), d = f.at.div(abs(f.at.x).add(abs(f.at.y)).add(abs(f.at.z)));
  const side = (v: unknown) => step(0, v as N).mul(2).sub(1), folded = vec2(abs(d.z).oneMinus().mul(side(d.x)), abs(d.x).oneMinus().mul(side(d.z)));
  const spot = mix(folded, d.xz, step(0, d.y)).mul(.5).add(.5).mul(tile).add(rim), cell = tile + 2 * rim, size = vec2(cell * across, cell * down);
  // the map is folded below: how fast it goes by has to come from the direction
  const spotted = spot.add(vec2(f.kind.mod(across), f.kind.div(across).floor()).mul(cell)).div(size).toVar(), gx = dFdx(d.xz).mul(tile / 2).div(size).toVar(), gy = dFdy(d.xz).mul(tile / 2).div(size).toVar();
  const seen = (map: THREE.Texture) => (texture(map, spotted) as unknown as { grad(x: unknown, y: unknown): V4 }).grad(gx, gy);
  const carved = seen(relief).toVar() as unknown as V4;
  let n = normalize(carved.xyz.mul(2).sub(1).div(f.scale)).toVar() as unknown as V3;
  // the grain is laid over the stone in metres, elsewhere on each
  const hollow = carved.w.mul(2).sub(1) as unknown as N, m = f.at.mul(f.scale).add(vec3(f.seed.mul(17), f.seed.mul(29), f.seed.mul(41)));
  const broad = texture(grain, vec2(m.x.add(m.y.mul(.7)), m.z.sub(m.y.mul(.6))).div(2.7)).toVar() as unknown as V4;
  let fine: V4;
  if (plain) fine = texture(grain, vec2(m.x.add(m.y.mul(.8)), m.z.add(m.y.mul(.6))).div(.62)).toVar() as unknown as V4;
  else {
    const w0 = pow(abs(n), vec3(5)), w = w0.div(w0.x.add(w0.y).add(w0.z)).toVar(), q = m.div(.62);
    const x = texture(grain, q.zy).toVar() as unknown as V4, y = texture(grain, q.xz).toVar() as unknown as V4, z = texture(grain, q.xy).toVar() as unknown as V4;
    fine = x.mul(w.x).add(y.mul(w.y)).add(z.mul(w.z)).toVar() as unknown as V4;
    const slope = (t: V4, k: unknown) => t.xy.mul(2).sub(1).mul(k as N) as unknown as V2, sx = slope(x, w.x), sy = slope(y, w.y), sz = slope(z, w.z);
    const lean = vec3(sy.x.add(sz.x), sx.y.add(sz.y), sx.x.add(sy.y));
    n = normalize(n.sub(lean.sub(n.mul(dot(lean, n))).mul(.85))).toVar() as unknown as V3;
  }
  const normal = f.turn(n).toVar() as unknown as V3, up = normal.y as unknown as N, tone = fine.z.mul(.62).add(broad.z.mul(.38)).toVar() as unknown as N;

  let c: V3;
  const lay = (colour: unknown, share: unknown) => { c = mix(c, colour as V3, share as N) as unknown as V3; };
  if (colour) {
    // the scans are red and brown stones of Africa: here they are greyer
    const scan = seen(colour).rgb.toVar(), grey = dot(scan, vec3(.3, .55, .15));
    c = mix(vec3(1.06, 1, .9).mul(grey), scan, f.warm.mul(.5).add(.3)).mul(f.seed.mul(.45).add(1.2)).mul(tone.mul(.8).add(.6)) as unknown as V3;
  } else {
    const granite = mix(vec3(.085, .08, .074), vec3(.4, .375, .335), tone), sandstone = mix(vec3(.14, .092, .058), vec3(.49, .365, .235), tone);
    c = mix(granite, sandstone, f.warm).mul(f.seed.mul(.35).add(.82)) as unknown as V3;
    // old faces carry crusts of lichen: pale grey-green, here and there orange, and black streaks where water runs down
    const open = smoothstep(-.35, .35, up), blotch = broad.w.mul(.72).add(fine.w.mul(.34)).toVar();
    lay(c.mul(.42), smoothstep(.55, .8, broad.z.mul(.6).add(fract(f.seed.mul(7.3)).mul(.35))).mul(up.oneMinus()).mul(.6));
    lay(mix(vec3(.33, .345, .265), vec3(.5, .49, .41), fine.z), smoothstep(.5, .68, blotch.add(fine.z.sub(.5).mul(.3))).mul(open).mul(.62));
    lay(vec3(.3, .145, .04).mul(fine.z.add(.5)), smoothstep(.76, .86, blotch.add(fine.z.sub(.5).mul(.24)).add(f.seed.sub(.7).mul(.3))).mul(open).mul(f.moss.oneMinus()).mul(.7));
  }
  // edges are worn bright, hollows keep dirt and shade
  c = c.mul(hollow.mul(colour ? .32 : .5).add(1).clamp(.45, 1.35)) as unknown as V3;
  // dust lies on top where it is dry; moss grows there where it is damp
  lay(vec3(.3, .235, .155).mul(fine.z.mul(.4).add(.8)), saturate(up.sub(.66).mul(2.4).sub(hollow.mul(.7)).add(fine.z.sub(.5).mul(.5))).mul(f.moss.oneMinus()).mul(.42));
  const grown = smoothstep(.5, .78, up.mul(.5).add(broad.w.mul(.42)).add(fine.w.mul(.2)).sub(hollow.mul(.3)).sub(smoothstep(.1, .9, f.high).mul(.14))).mul(f.moss);
  lay(mix(vec3(.03, .042, .011), vec3(.13, .15, .038), fine.z.mul(1.2).sub(.1)), grown.mul(.94));
  // the foot: earth splashed against it, and little light from the sky
  const foot = f.high.add(tone.sub(.5).mul(.34)).add(hollow.mul(.1));
  lay(mix(vec3(.25, .195, .13), vec3(.075, .05, .03), f.moss), smoothstep(.02, .36, foot).oneMinus().mul(.68));
  return { colour: c.mul(mix(float(.5), float(1), smoothstep(-.1, .42, f.high.add(up.mul(.16))))) as unknown as V3, normal };
}

const spun = (v: V3, q: V4): V3 => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2)) as unknown as V3;

/** aAt: place and shape; aTurn: quaternion; aSize: half its size, seed; aSoil: height of the ground under its middle and its slope, warmth + 8 x moss. */
function stonesMaterial(plain: boolean): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial(), four = (k: string) => attribute(k, 'vec4') as unknown as V4;
  const place = four('aAt'), turn = four('aTurn'), size = four('aSize'), soil = four('aSoil');
  const point = textureLoad(getQuarry().points, ivec2((attribute('aPoint', 'float') as unknown as N).toInt(), place.w.toInt())).xyz as unknown as V3;
  const turned = spun(point.mul(size.xyz) as unknown as V3, turn);
  mat.positionNode = Fn(() => {
    normalLocal.assign(spun(normalize((positionGeometry as unknown as V3).div(size.xyz)) as unknown as V3, turn) as never);
    return place.xyz.add(turned);
  })() as never;
  const still = (v: unknown, name: string) => (varying(v as never, name) as unknown as { setInterpolation(t: string): unknown }).setInterpolation('flat');
  const q = still(turn, 'v_stoneTurn') as V4, s = still(size, 'v_stoneSize') as V4, sort = still(vec3(place.w, fract(soil.w), soil.w.floor().div(8)), 'v_stoneSort') as V3;
  const high = varying(turned.y.sub(soil.x).sub(dot(turned.xz, soil.yz)).div(size.y), 'v_stoneHigh') as unknown as N;
  const { colour, normal } = stoneLook({
    at: varying(point, 'v_stoneAt') as unknown as V3, scale: s.xyz as unknown as V3, seed: s.w as unknown as N, kind: sort.x as unknown as N, warm: sort.y as unknown as N, moss: sort.z as unknown as N, high, turn: (v) => spun(v, q),
  }, plain);
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(normal, 0)).xyz);
  // at the lake: wet up to the reach of the waves, and a green skin below them
  const over = positionWorld.y.sub(WATER_Y);
  mat.colorNode = mix(colour.mul(mix(vec3(.34, .4, .27), vec3(.47, .45, .42), smoothstep(-.3, 0, over))), colour, smoothstep(.04, .22, over.sub(colour.y.mul(.2))));
  return mat;
}

// ---------------------------------------------------------------- placing

export interface Stone {
  /** Something else sees to what happens when the car hits it; otherwise Nearby does (playground.ts). */
  solid?: boolean;
  x: number; y: number; z: number;
  /** Half its size along its axes (m). */
  size: [number, number, number];
  turn: THREE.Quaternion;
  sort: Sort;
  /** 0..1: grey to warm, dry to mossy. */
  warm: number; moss: number;
}
interface Laid extends Stone { seed: number; radius: number; soil: [number, number, number] }

/** The models of the field, and up to how many times its size away a stone has each. */
const MODELS = [0, 1, 3], UNTIL = [13, 60, 230];
/** Size of the cells the stones are sorted into, and how far the camera moves before they are chosen anew (m). */
const GRID = 32, STRIDE = 4;

class Level {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material>;
  readonly data: THREE.InstancedInterleavedBuffer;
  count = 0;

  constructor(shape: THREE.BufferGeometry, material: THREE.Material, readonly most: number, shadows: boolean) {
    const g = new THREE.InstancedBufferGeometry().setIndex(shape.index) as THREE.InstancedBufferGeometry;
    for (const name in shape.attributes) g.setAttribute(name, shape.attributes[name]);
    this.data = new THREE.InstancedInterleavedBuffer(new Float32Array(most * 16), 16, 1);
    this.data.setUsage(ON_CHANGE);
    ['aAt', 'aTurn', 'aSize', 'aSoil'].forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(this.data, 4, 4 * i)));
    g.instanceCount = 0;
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'stones';
    this.mesh.frustumCulled = false; // they lie all around the camera
    this.mesh.castShadow = shadows;
    this.mesh.receiveShadow = true;
  }

  write(i: number, s: Laid): void {
    const shapes = getQuarry().sorts[s.sort], kind = shapes[Math.floor(s.seed * 997) % shapes.length];
    this.data.array.set([s.x, s.y, s.z, kind, s.turn.x, s.turn.y, s.turn.z, s.turn.w, ...s.size, s.seed, ...s.soil, Math.min(s.warm, .99) + Math.round(s.moss * 8)], 16 * i);
  }
}

const UP = new THREE.Vector3(0, 1, 0), NORMAL = new THREE.Vector3(), LEAN = new THREE.Quaternion();
/** Leans a stone of this size with the ground it lies on, so that no end hangs in the air. */
export function bedded(turn: THREE.Quaternion, size: number, x: number, z: number, height: (x: number, z: number) => number): THREE.Quaternion {
  NORMAL.set(height(x - size, z) - height(x + size, z), 2 * size, height(x, z - size) - height(x, z + size)).normalize();
  return turn.clone().premultiply(LEAN.setFromUnitVectors(UP, NORMAL));
}

/** All stones off the road. Those around the camera are drawn, in fewer triangles the smaller they appear. */
export class Stones {
  readonly group = new THREE.Group();
  readonly all: Laid[] = [];
  private readonly cells = new Map<number, Laid[]>();
  private readonly slots = new Map<Laid, [Level, number]>();
  private readonly looks: THREE.Material[] = [];
  private levels: Level[] = [];
  private readonly settled = new THREE.Vector3(Infinity, 0, 0);
  private reach = 1;

  constructor(private readonly height: (x: number, z: number) => number) { this.group.name = 'stones'; }

  /** Lays one down. Returns what to call after its place or turn has changed. */
  add(s: Stone): () => void {
    const seed = (this.all.length * .61803 + .137) % 1;
    const laid: Laid = Object.assign(s, { seed, radius: Math.max(...s.size) * 1.2, soil: [0, 0, 0] as [number, number, number] });
    this.all.push(laid);
    this.soil(laid);
    const cell = () => Math.floor(s.x / GRID) + 500 + 1000 * (Math.floor(s.z / GRID) + 500), into = (k: number) => { const list = this.cells.get(k); if (list) list.push(laid); else this.cells.set(k, [laid]); };
    let key = cell();
    into(key);
    return () => {
      const now = cell();
      if (now !== key) {
        const list = this.cells.get(key)!;
        list.splice(list.indexOf(laid), 1);
        into(key = now);
      }
      this.soil(laid);
      const slot = this.slots.get(laid);
      if (!slot) return;
      const [level, i] = slot;
      level.write(i, laid);
      level.data.addUpdateRange(i * 16, 16);
      level.data.needsUpdate = true;
    };
  }

  /** The plane of the ground under a stone, relative to its middle. */
  private soil(s: Laid): void {
    const w = Math.max(.4, s.radius * .6), h = (x: number, z: number) => this.height(s.x + x * w, s.z + z * w), a = h(1, 0), b = h(-1, 0), c = h(0, 1), d = h(0, -1);
    s.soil = [(a + b + c + d) / 4 - s.y, (a - b) / (2 * w), (c - d) / (2 * w)];
  }

  setQuality(q: PlantQuality): void {
    this.reach = q.reach;
    this.settled.x = Infinity;
    const look = this.looks[q.plain ? 1 : 0] ??= soaking(stonesMaterial(!!q.plain));
    if (!this.levels.length) {
      const { levels } = getQuarry();
      this.levels = MODELS.map((k, i) => new Level(levels[k], look, [64, 256, this.all.length][i], i < 2));
      this.group.add(...this.levels.map((l) => l.mesh));
    }
    for (const l of this.levels) l.mesh.material = look;
  }

  /** After the camera moved. */
  update({ position: eye }: THREE.Camera): void {
    if (Math.hypot(this.settled.x - eye.x, this.settled.z - eye.z) < STRIDE || !this.levels.length) return;
    this.settled.copy(eye);
    this.slots.clear();
    for (const l of this.levels) l.count = 0;
    for (const [key, list] of this.cells) {
      const x = (key % 1000 - 499.5) * GRID, z = (Math.floor(key / 1000) - 499.5) * GRID, wide = GRID * .71, far = Math.hypot(x - eye.x, z - eye.z) - wide;
      let big = 0, top = -Infinity;
      for (const s of list) { big = Math.max(big, s.radius); top = Math.max(top, s.y + s.size[1]); }
      if (far > big * UNTIL[2] * this.reach || !inSight(this.height, eye, x, z, wide, top)) continue;
      for (const s of list) {
        // a little early, for the way until they are chosen again
        const d = (Math.hypot(s.x - eye.x, s.y - eye.y, s.z - eye.z) - STRIDE) / s.radius;
        let i = d < UNTIL[0] ? 0 : d < UNTIL[1] ? 1 : d < UNTIL[2] * this.reach ? 2 : 3;
        while (i < 2 && this.levels[i].count === this.levels[i].most) i++;
        if (i > 2) continue;
        const level = this.levels[i];
        this.slots.set(s, [level, level.count]);
        level.write(level.count++, s);
      }
    }
    for (const l of this.levels) {
      l.mesh.geometry.instanceCount = l.count;
      l.mesh.visible = l.count > 0;
      l.data.clearUpdateRanges();
      l.data.addUpdateRange(0, l.count * 16);
      l.data.needsUpdate = true;
    }
  }
}
