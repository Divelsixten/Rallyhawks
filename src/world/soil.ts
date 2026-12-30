// Soil that remembers. A 4 cm height map in road coordinates (s along, l across) lies over the terrain.
// Every wheel presses, digs and pushes it; the picture, the wheels and the plants all read the same map.
// Changes only depend on the wheels' path, so clients that see the same cars get the same ground.
import * as THREE from 'three/webgpu';
import type { SoilContact, SoilHit, WheelState } from '../sim/vehicle';
import type { Course, PathIndex, Station } from './course';
import { blend, ease, noise, sat } from './relief';

/** Cell size, and half the width the map covers (m). */
export const CELL = .04;
export const HALF = 8;
/** The terrain mesh below is lowered by SINK, the body's ground by BODY_SINK, within COVER of the centreline. */
const SINK = .45, COVER = 5.1;
export const BODY_SINK = .2;
const ROW = .5; // m between the frames along the road
/** The GPU's copy is cut into columns side by side, as no texture may be 22,000 cells long. PAD cells overlap. */
export const COLUMN = 5500;
const PAD = 25;

/** How the ground gives way. The one place to tune its feel (metres unless noted). */
export const EARTH = {
  /** Deepest a wheel can dig below the original ground. */
  depth: .21,
  /** Settling under one rolling pass on loose soil. */
  roll: .011,
  /** Gouge of one fully sliding pass, and per second of standing wheelspin. */
  slide: .042,
  spin: .3,
  /** Steepest slope loose earth holds (rise per metre). */
  repose: .95,
  /** Grip on packed and on loose soil, relative to gravel, and the extra rolling resistance in loose soil. */
  gripPacked: 1.05,
  gripLoose: .88,
  drag: 1.6,
};
/** Lines of the cars that wear the road in, one value every LEG cells: centre of the wheel's track (m), sideways throw, digging, wheelspin. */
const LEG = 8;
interface Way { front: boolean; mid: Float32Array; offset: number; phase: number; push: Float32Array; digs: Float32Array; power: Float32Array }
/** Contact patch, and how far beside and behind it earth is thrown (m). */
const TYRE_HALF = .1, PATCH = .1, SPREAD = .24, REACH = .34;

interface Frame { x: number; z: number; tx: number; tz: number; half: number; bend: number; /** A fork that runs into the road: its centre and half width. */ fork?: { l: number; half: number } }
export interface Spot { s: number; l: number }

const hash = (n: number) => {
  let h = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
const bell = (d: number, w: number) => Math.exp(-((d / w) ** 2));
const toHalf = THREE.DataUtils.toHalfFloat;

export class Soil implements SoilContact {
  /** Cells along and across. */
  readonly ns: number;
  readonly nl = Math.round(2 * HALF / CELL);
  /** Height over the plain road (m), then 0..1: freshly torn up, packed hard, still overgrown. */
  readonly h: Float32Array;
  readonly fresh: Float32Array;
  readonly pack: Float32Array;
  readonly cover: Float32Array;
  /** Lowest the soil can get: deep on the road, nothing at the map's rim, rock and roots in between. */
  readonly floor: Float32Array;
  readonly texture: THREE.DataTexture;
  readonly frames: Frame[] = [];
  readonly length: number;
  /** Called with each patch of ground a wheel worked: position, travel direction (road coordinates), slip (m/s). */
  onWork: ((s: number, l: number, ds: number, dl: number, slip: number) => void) | null = null;

  private readonly middle = new THREE.Vector2();
  private readonly radius: number;
  private readonly last: (Spot & { odo: number } | null)[] = [null, null, null, null];
  private readonly dirty = new THREE.Box2().makeEmpty();
  private stage: THREE.DataTexture | null = null;

  /**
   * The stretch `range` of the lap; or, with `fork`, that whole fork as far as it lies outside the map of
   * the road it leaves (`road`), where the two maps meet.
   */
  constructor(course: Course, readonly range: [number, number], private readonly base: (x: number, z: number) => number,
    private readonly fork?: { path: Station[]; road: PathIndex }) {
    const [from, to] = range, loop = fork?.path ?? course.loop, n = loop.length, spacing = fork ? loop[n - 1].s / (n - 1) : course.length / n;
    this.length = to - from;
    this.ns = Math.round(this.length / CELL);
    const at = (i: number) => loop[fork ? Math.min(n - 1, Math.max(0, i)) : (i % n + n) % n];
    const bends = (i: number) => (at(i - 1).curvature + 2 * at(i).curvature + at(i + 1).curvature) / 4;
    for (let k = 0; k <= this.length / ROW + .5; k++) {
      const u = (from + k * ROW) / spacing, i = Math.floor(u), t = u - i;
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const p = (q: 'x' | 'z') => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3);
      const v = (q: 'x' | 'z') => .5 * (c[q] - a[q] + 2 * (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t + 3 * (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t * t);
      const l = Math.hypot(v('x'), v('z'));
      this.frames.push({ x: p('x'), z: p('z'), tx: v('x') / l, tz: v('z') / l, half: blend(b.half, c.half, t), bend: blend(bends(i), bends(i + 1), t) });
    }
    const f0 = this.frames[0], f1 = this.frames.at(-1)!;
    this.middle.set((f0.x + f1.x) / 2, (f0.z + f1.z) / 2);
    this.radius = Math.max(...this.frames.map((f) => Math.hypot(f.x - this.middle.x, f.z - this.middle.y))) + HALF;

    const count = this.ns * this.nl;
    this.h = new Float32Array(count);
    this.fresh = new Float32Array(count);
    this.pack = new Float32Array(count);
    this.cover = new Float32Array(count);
    this.floor = new Float32Array(count);
    if (!fork) this.joinForks(course.forks);
    this.lay();
    this.wearIn();

    const columns = Math.ceil(this.ns / COLUMN), rows = Math.min(this.ns, COLUMN) + 2 * PAD;
    this.texture = new THREE.DataTexture(new Uint16Array(4 * columns * this.nl * rows), columns * this.nl, rows, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.NoColorSpace;
  }

  /** Once everything lies in its place: hand the whole map to the GPU. */
  seal(): void {
    const { image } = this.texture, out = image.data as unknown as Uint16Array;
    for (const [c, j0, j1] of this.columns(0, this.ns)) this.encode(out, 0, j0, this.nl, j1 - j0, image.width, c * this.nl, PAD + j0 - c * COLUMN);
    this.dirty.makeEmpty();
    this.texture.needsUpdate = true;
    this.texture.onUpdate = () => { image.data = null; }; // later changes go through `upload`
  }

  /** Columns of the texture that hold rows j0 to j1, each with its share of them. */
  private columns(j0: number, j1: number): [number, number, number][] {
    const list: [number, number, number][] = [];
    for (let c = 0; c * COLUMN < this.ns; c++) {
      const a = Math.max(j0, c * COLUMN - PAD, 0), b = Math.min(j1, (c + 1) * COLUMN + PAD, this.ns);
      if (a < b) list.push([c, a, b]);
    }
    return list;
  }

  /** Road coordinates to the texture's. Neighbouring points that must stay together name their column. */
  texel(s: number, l: number, c = Math.min(Math.floor(s / CELL / COLUMN), Math.ceil(this.ns / COLUMN) - 1)): [number, number] {
    const { width, height } = this.texture.image;
    return [(c * this.nl + (l + HALF) / CELL) / width, (PAD + s / CELL - c * COLUMN) / height];
  }

  private joinForks(forks: Course['forks']): void {
    for (const path of forks) for (let i = 0; i + 1 < path.length; i++) for (let t = 0; t < 1; t += .07) {
      const a = path[i], b = path[i + 1], at = this.locate(blend(a.x, b.x, t), blend(a.z, b.z, t), 5);
      if (at) this.frames[Math.min(this.frames.length - 1, Math.max(0, Math.round(at.s / ROW)))].fork = { l: at.l, half: a.half };
    }
  }

  /** Metres outside the driven width (negative inside), forks included. */
  edge(s: number, l: number): number {
    const u = Math.min(Math.max(s / ROW, 0), this.frames.length - 1.001), i = Math.floor(u), t = u - i, a = this.frames[i], b = this.frames[i + 1];
    const out = Math.abs(l) - blend(a.half, b.half, t), f = a.fork ?? b.fork, g = b.fork ?? f;
    return f && g ? Math.min(out, Math.abs(l - blend(f.l, g.l, t)) - f.half) : out;
  }

  /** How far the terrain mesh makes room for the soil at this point of the lap. */
  static sink(s: number, dist: number, [from, to]: [number, number]): number {
    return s > from + 4 && s < to - 4 && dist < COVER ? SINK : 0;
  }

  /** How deep a point lies inside the map (m, at most 8), for cutting the terrain away beneath it. */
  static inside(s: number, dist: number, [from, to]: [number, number]): number {
    return sat(Math.min(HALF - dist, s - from, to - s) / HALF) * HALF;
  }

  /** 1 inside the map, easing to 0 towards its rim, where it must meet the plain ground. */
  weight(s: number, l: number): number {
    return ease(sat((HALF - .6 - Math.abs(l)) / 1.5)) * this.along(this.margin(s, l));
  }

  get isFork(): boolean {
    return !!this.fork;
  }

  private along(margin: number): number {
    return ease(sat(this.fork ? (margin - .6) / 1.5 : (margin - .3) / 6));
  }

  /** Metres from the map's end: from its first or last row, or from the map of the road the fork joins (negative inside it). */
  margin(s: number, l: number): number {
    return this.fork ? this.fork.road.nearest(...this.world(s, l)).dist - HALF : Math.min(s, this.length - s);
  }

  frame(s: number, out: Frame = {} as Frame): Frame {
    const u = Math.min(Math.max(s / ROW, 0), this.frames.length - 1.001), i = Math.floor(u), t = u - i;
    const a = this.frames[i], b = this.frames[i + 1];
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.tx = a.tx + (b.tx - a.tx) * t;
    out.tz = a.tz + (b.tz - a.tz) * t;
    out.half = a.half + (b.half - a.half) * t;
    out.bend = a.bend + (b.bend - a.bend) * t;
    return out;
  }

  /** Road coordinates to the world. */
  world(s: number, l: number): [number, number] {
    const f = this.frame(s);
    return [f.x - f.tz * l, f.z + f.tx * l];
  }

  private readonly f = {} as Frame;
  /** World to road coordinates, or null when the point is off the map. */
  locate(x: number, z: number, margin = 0): Spot | null {
    if ((x - this.middle.x) ** 2 + (z - this.middle.y) ** 2 > (this.radius + margin) ** 2) return null;
    let best = Infinity, k = 0;
    const search = (from: number, to: number, step: number) => {
      for (let i = Math.max(0, from); i < Math.min(this.frames.length, to); i += step) {
        const f = this.frames[i], d = (x - f.x) ** 2 + (z - f.z) ** 2;
        if (d < best) { best = d; k = i; }
      }
    };
    search(0, Infinity, 12);
    search(k - 12, k + 13, 1);
    let s = k * ROW, l = 0;
    for (let turn = 0; turn < 2; turn++) {
      const f = this.frame(s, this.f), dx = x - f.x, dz = z - f.z;
      l = dz * f.tx - dx * f.tz;
      s += (dx * f.tx + dz * f.tz) / Math.max(1 - l * f.bend, .3);
    }
    return s < -margin || s > this.length + margin || Math.abs(l) > HALF + margin ? null : { s, l };
  }

  index(s: number, l: number): number {
    const i = Math.min(this.nl - 1, Math.max(0, Math.floor((l + HALF) / CELL)));
    return i + Math.min(this.ns - 1, Math.max(0, Math.floor(s / CELL))) * this.nl;
  }

  /** Height between the cells. */
  private lift(s: number, l: number): number {
    const u = Math.min(Math.max((l + HALF) / CELL - .5, 0), this.nl - 1.001), v = Math.min(Math.max(s / CELL - .5, 0), this.ns - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = i + j * this.nl, h = this.h;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + this.nl] * (1 - a) + h[k + this.nl + 1] * a) * b;
  }

  /** The height a tyre feels: it bridges what is smaller than its contact patch. */
  private felt(s: number, l: number): number {
    let sum = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sum += this.lift(s + a * .12, l + b * .065) * (a && b ? 1 : a || b ? 2 : 4);
    return sum / 16;
  }

  // ---------------------------------------------------------------- the wheels

  private readonly hit: SoilHit = { distance: 0, normal: new THREE.Vector3(), grip: 1, drag: 0 };

  contact(top: THREE.Vector3, down: THREE.Vector3, reach: number): SoilHit | null | undefined {
    if (down.y > -.3) return undefined;
    let t = reach * .7, at: Spot | null = null;
    for (let i = 0; i < 2; i++) {
      const x = top.x + down.x * t, z = top.z + down.z * t;
      at = this.locate(x, z);
      if (!at) return undefined;
      t += (top.y + down.y * t - this.base(x, z) - this.felt(at.s, at.l)) / -down.y;
    }
    if (t > reach) return null;
    const { s, l } = at!, x = top.x + down.x * t, z = top.z + down.z * t, e = .13, f = this.frame(s, this.f);
    const along = (this.felt(s + e, l) - this.felt(s - e, l)) / (2 * e), side = (this.felt(s, l + e) - this.felt(s, l - e)) / (2 * e);
    const bx = (this.base(x + .6, z) - this.base(x - .6, z)) / 1.2, bz = (this.base(x, z + .6) - this.base(x, z - .6)) / 1.2;
    const loose = 1 - this.pack[this.index(s, l)], inside = this.weight(s, l);
    this.hit.distance = Math.max(t, .02);
    this.hit.normal.set(-bx - along * f.tx + side * f.tz, 1, -bz - along * f.tz - side * f.tx).normalize();
    this.hit.grip = blend(1, blend(EARTH.gripPacked, EARTH.gripLoose, loose), inside);
    this.hit.drag = loose * EARTH.drag * inside;
    return this.hit;
  }

  /** One physics step of one wheel on (or off) the soil. */
  work(i: number, w: WheelState, forward: THREE.Vector3, loadShare: number, dt: number): void {
    const at = w.inContact ? this.locate(w.contactPoint.x, w.contactPoint.z) : null, last = this.last[i];
    if (!at) {
      this.last[i] = null;
      return;
    }
    const f = this.frame(at.s, this.f);
    const hs = forward.x * f.tx + forward.z * f.tz, hl = forward.z * f.tx - forward.x * f.tz, n = Math.hypot(hs, hl) || 1;
    const lat = w.latSlipCms / 100, long = w.longSlipCms / 100, slip = Math.hypot(lat, long);
    const moved = last ? Math.hypot(at.s - last.s, at.l - last.l) : 0;
    if (!last || moved > 3) {
      this.last[i] = { ...at, odo: 0 };
      return;
    }
    const steps = Math.max(1, Math.ceil(moved / (PATCH * .8))), speed = moved / dt;
    // share of the contact patch's passage in one of these stamps
    const share = moved / steps / (2 * PATCH);
    const sliding = sat((slip - .8) / (speed * .45 + 2.5)), load = Math.min(1.7, .35 + .65 * loadShare);
    const dig = load * (EARTH.slide * sliding * share + EARTH.spin * sat((slip - 1) / 6) * dt / steps);
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      this.stamp(last.s + (at.s - last.s) * t, last.l + (at.l - last.l) * t, hs / n, hl / n,
        load * share, dig, sat(Math.abs(lat) / 2) * Math.sign(lat), sat(long / 4), last.odo + moved * t);
    }
    if (moved > .02 || slip > 1) this.onWork?.(at.s, at.l, at.s - last.s, at.l - last.l, slip);
    this.last[i] = { ...at, odo: (last.odo + moved) % 1e4 };
  }

  /**
   * Press one contact patch into the soil. `roll` settles it, `dig` (m) moves earth: out to the side the
   * tyre slides towards (`push` -1..1, + = the tyre's right) and backwards under wheelspin (`spin` 0..1).
   */
  private stamp(s: number, l: number, hs: number, hl: number, roll: number, dig: number, push: number, spin: number, odo: number): void {
    const { nl, ns, h, fresh, pack, cover, floor } = this;
    const wide = SPREAD * Math.abs(hs) + REACH * Math.abs(hl), far = SPREAD * Math.abs(hl) + REACH * Math.abs(hs);
    const i0 = Math.max(1, Math.floor((l + HALF - wide) / CELL)), i1 = Math.min(nl - 2, Math.ceil((l + HALF + wide) / CELL));
    const j0 = Math.max(1, Math.floor((s - far) / CELL)), j1 = Math.min(ns - 2, Math.ceil((s + far) / CELL));
    if (i0 >= i1 || j0 >= j1) return;
    const slip = sat(dig / (EARTH.slide * .25));
    let volume = 0, room = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = i + j * nl, ds = (j + .5) * CELL - s, dl = (i + .5) * CELL - HALF - l;
      const along = ds * hs + dl * hl, across = dl * hs - ds * hl, side = Math.abs(across);
      if (side > SPREAD || along > .2) continue;
      if (side < TYRE_HALF && Math.abs(along) < PATCH) {
        const w = (1 - (side / TYRE_HALF) ** 4) * (1 - (along / PATCH) ** 2);
        // the lugs print a chevron that stays put on the ground while the patch rolls over it
        const lug = .5 + .5 * Math.sin((odo + along) * 48 + side * 26);
        const crumble = .5 + hash(k) , left = Math.max(0, h[k] - floor[k]);
        const give = sat(left / EARTH.depth * 1.5);
        const settle = roll * EARTH.roll * (1.15 - pack[k]) * (.35 + 1.3 * lug) * w * give, gouge = dig * crumble * w * give;
        const d = Math.min(left, settle + gouge);
        h[k] -= d;
        volume += Math.max(0, d - settle * .7);
        fresh[k] += (slip - fresh[k]) * w * (slip > fresh[k] ? Math.max(slip * .8, .1) : Math.min(1, roll) * .35);
        pack[k] += ((slip > .15 ? .25 : 1) - pack[k]) * w * Math.min(1, slip > .15 ? slip : roll) * .3;
        cover[k] *= 1 - w * Math.min(1, roll * .35 + slip * .8);
      } else if (dig > 0) {
        room += this.throwAt(along, side, across, push, spin) * (.25 + 1.5 * hash(k * 7 + 3));
      }
    }
    if (volume > 1e-6 && room > 1e-6) {
      const each = volume * .92 / room;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = i + j * nl, ds = (j + .5) * CELL - s, dl = (i + .5) * CELL - HALF - l;
        const along = ds * hs + dl * hl, across = dl * hs - ds * hl, side = Math.abs(across);
        if (side > SPREAD || along > .2 || (side < TYRE_HALF && Math.abs(along) < PATCH)) continue;
        const add = each * this.throwAt(along, side, across, push, spin) * (.25 + 1.5 * hash(k * 7 + 3));
        if (add < 1e-5 || h[k] > .2) continue;
        h[k] += add * sat(-floor[k] / .05);
        fresh[k] = Math.min(1, fresh[k] + add * 90);
        pack[k] *= 1 - Math.min(.6, add * 60);
        cover[k] *= 1 - Math.min(.7, add * 28);
      }
      this.settle(i0, i1, j0, j1);
    }
    this.dirty.expandByPoint(this.corner.set(i0, j0)).expandByPoint(this.corner.set(i1 + 1, j1 + 1));
  }

  private readonly corner = new THREE.Vector2();

  private throwAt(along: number, side: number, across: number, push: number, spin: number): number {
    const ridge = side > SPREAD ? 0 : 1 - Math.abs(side - .155) / .085;
    const beside = ridge > 0 && Math.abs(along) < .2 ? ridge * (1 - Math.abs(along) / .2) * (1 + .9 * push * Math.sign(across)) : 0;
    const back = spin > 0 && along < -PATCH && side < .16 ? spin * 1.6 * (1 - side / .16) * (1 - sat((-along - PATCH) / .24)) : 0;
    return beside + back;
  }

  /** Loose earth slides off slopes that are too steep. */
  private settle(i0: number, i1: number, j0: number, j1: number): void {
    const { h, nl, floor } = this, hold = EARTH.repose * CELL;
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
      const k = i + j * nl;
      for (const q of [k + 1, k + nl]) {
        const d = h[k] - h[q], over = Math.abs(d) - hold;
        if (over <= 0) continue;
        const m = Math.sign(d) * over * .3;
        h[k] = Math.max(floor[k], h[k] - m);
        h[q] = Math.max(floor[q], h[q] + m);
      }
    }
  }

  // ---------------------------------------------------------------- before the first start

  /** A slow field over the map, evaluated on every fourth cell. Returns one row at a time, in order. */
  private slowly(f: (s: number, l: number) => number): (j: number) => Float32Array {
    const STEP = 4, { nl } = this, n = Math.ceil(nl / STEP) + 1, row = new Float32Array(nl);
    let low = new Float32Array(n), high = new Float32Array(n), at = NaN;
    const fill = (out: Float32Array, q: number) => { for (let i = 0; i < n; i++) out[i] = f((q * STEP + .5) * CELL, (i * STEP + .5) * CELL - HALF); };
    return (j) => {
      const q = Math.floor(j / STEP), t = j / STEP - q;
      if (q !== at) {
        if (q === at + 1) [low, high] = [high, low];
        else fill(low, q);
        fill(high, q + 1);
        at = q;
      }
      for (let i = 0; i < nl; i++) {
        const k = i >> 2, u = (i & 3) / STEP;
        row[i] = (low[k] * (1 - u) + low[k + 1] * u) * (1 - t) + (high[k] * (1 - u) + high[k + 1] * u) * t;
      }
      return row;
    };
  }

  /** The untouched forest road: hummocks, a grown middle strip, soft verges, a few old potholes. */
  private lay(): void {
    const { ns, nl } = this, from = this.range[0];
    const bigs = this.slowly((s, l) => noise((s + from) / 2.3, l / 1.7 + 50) - .5), mids = this.slowly((s, l) => noise((s + from) / .62, l / .55 + 90) - .5);
    const holes = this.slowly((s, l) => sat(noise((s + from) / 1.5 + 7, l / 1.1 + 11) * 5.2 - 4.25)), edges = this.slowly((s, l) => this.edge(s, l));
    const across = Float32Array.from({ length: nl }, (_, i) => ease(sat((HALF - .6 - Math.abs((i + .5) * CELL - HALF)) / 1.5)));
    const margins = this.fork ? this.slowly((s, l) => Math.min(20, this.margin(s, l))) : null;
    for (let j = 0; j < ns; j++) {
      const s = (j + .5) * CELL, S = s + from, along = this.weight(s, 0), margin = margins?.(j);
      const big = bigs(j), mid = mids(j), hole = holes(j), edge = edges(j);
      const wander = (noise(S / 9, 3) - .5) * .8, grown = sat(noise(S / 2.7, 77) * 2.4 - .55);
      for (let i = 0; i < nl; i++) {
        const l = (i + .5) * CELL - HALF, k = i + j * nl, w = (margin ? this.along(margin[i]) : along) * across[i];
        const verge = sat((edge[i] + .7 + big[i] * 1.6) / 1.3);
        if (w > 0) {
          const small = noise(S / .19, l / .17 + 20) - .5;
          this.h[k] = w * (big[i] * .075 + mid[i] * .035 + small * .016 + verge * .05 - hole[i] * .07 * (1 - verge) + .03 * bell(l, .5));
          // shallower towards the rim, where the terrain mesh comes back up
          this.floor[k] = -EARTH.depth * w * blend(1, .55, verge) * (1 - .6 * sat((Math.abs(l) - 4.4) / 1.4)) + Math.min(0, this.h[k]) * .3;
        }
        this.pack[k] = .5 + big[i] * .3 - verge * .25;
        this.cover[k] = Math.max(verge, bell(l - wander, .34) * grown * .9);
      }
    }
  }

  /**
   * Yesterday's rally: cars on their own lines, braking before each bend, sliding through it and
   * digging out of it.
   */
  private wearIn(): void {
    const legs = Math.ceil(this.ns / LEG) + 1;
    const bends = Float32Array.from({ length: legs }, (_, q) => this.frame(q * LEG * CELL, this.f).bend), near = (q: number) => bends[Math.min(legs - 1, Math.max(0, q))];
    const plan = (car: number): Way[] => {
      const r = (n: number) => hash(car * 97 + n) - .5;
      const own = (r(1) + r(2)) * 1.7, bold = .6 + r(3) * .7;
      const [mid, tail, push, digs, power] = Array.from({ length: 5 }, () => new Float32Array(legs));
      for (let q = 0; q < legs; q++) {
        const s = q * LEG * CELL, bend = bends[q], ahead = near(q + 47), behind = near(q - 44);
        const inside = Math.sign(bend), sharp = sat(Math.abs(bend) * 34 - .2), free = this.frame(s, this.f).half - 1.15;
        const line = own * (1.15 - .35 * sharp) * Math.max(1, Math.min(free / 2.2, 1.9)) + (noise(s / 13, car * 3.7) - .5) * 1.1 + (noise(s / 5, car * 5.3) - .5) * .35;
        const slide = sharp * sat(bold + r(5) * .4);
        mid[q] = Math.max(-free, Math.min(free, inside * sharp * free * .72 + line));
        tail[q] = mid[q] - inside * slide * .38;
        push[q] = -inside * slide;
        power[q] = sat((Math.abs(behind) - Math.abs(bend)) * 45);
        digs[q] = slide * .75 + sat((Math.abs(ahead) - Math.abs(bend)) * 40) * (.35 + .65 * sat(Math.sin(s * 5.6 + own) * 1.6)) * .5 + .035;
      }
      return [0, 1, 2, 3].map((w) => ({ front: w < 2, mid: w < 2 ? mid : tail, offset: (w % 2 ? .66 : -.66) + (hash(w + car * 5) - .5) * .05, phase: r(4) * 6, push, digs, power }));
    };
    const drive = (first: number, count: number, strength: number, tread: number) => {
      const ways = Array.from({ length: count }, (_, i) => plan(first + i)).flat(), rough = Float32Array.from({ length: 65536 }, (_, i) => hash(i * 7 + 3)), BLOCK = 125;
      // all cars over one block of road, then the next: the block stays in the processor's cache
      for (let j = 7; j < this.ns - 2; j += BLOCK) for (const way of ways) this.pass(way, j, Math.min(j + BLOCK, this.ns - 2), strength, tread, rough);
    };
    drive(0, 28, 1.15, .8);
    this.weather();
    drive(50, 3, .9, .4);
  }

  /**
   * One wheel rolls down the whole road. The same as a row of `stamp`s, but summed up per row of cells,
   * so that the map is ready in a second or two. `tread` is the part of a contact patch between two stamps.
   */
  private pass({ front, mid, offset, phase, push: pushes, digs, power }: Way, from: number, to: number, strength: number, tread: number, rough: Float32Array): void {
    const { nl, h, fresh, pack, cover, floor } = this, BACK = 6 * nl;
    const roll = strength * .93, often = .667 / tread, thrown = new Float32Array(2 * Math.ceil(SPREAD / CELL) + 2);
    for (let j = from; j < to; j++) {
      const q = Math.floor(j / LEG), t = j / LEG - q, u = (mid[q] + (mid[q + 1] - mid[q]) * t + offset + HALF) / CELL - .5;
      const push = pushes[q] + (pushes[q + 1] - pushes[q]) * t, drive = power[q] + (power[q + 1] - power[q]) * t, spin = front ? 0 : drive;
      const work = strength * (digs[q] + (digs[q + 1] - digs[q]) * t + (front ? .3 : 1) * drive * .6), dig = work * EARTH.slide * .667, slip = sat(work * tread * 4);
      const i0 = Math.max(1, Math.ceil(u - SPREAD / CELL)), i1 = Math.min(nl - 2, Math.floor(u + SPREAD / CELL));
      const beat = phase + (j + .5) * CELL * 48;
      let volume = 0, room = 0;
      for (let i = i0; i <= i1; i++) {
        const k = i + j * nl, across = (i - u) * CELL, side = Math.abs(across);
        if (side < TYRE_HALF) {
          const x = (side / TYRE_HALF) ** 2, w = 1 - x * x, lug = .5 + .5 * Math.sin(beat + push * .3 * across * 48 + side * 26);
          const left = Math.max(0, h[k] - floor[k]), give = sat(left / EARTH.depth * 1.5);
          const settle = roll * EARTH.roll * (1.15 - pack[k]) * (.35 + 1.3 * lug) * w * give, d = Math.min(left, settle + dig * (.5 + rough[k & 65535]) * w * give);
          h[k] -= d;
          volume += Math.max(0, d - settle * .7);
          fresh[k] += (slip - fresh[k]) * Math.min(1, w * often * (slip > fresh[k] ? Math.max(slip * .8, .1) : Math.min(1, roll * tread) * .35));
          pack[k] += ((slip > .15 ? .25 : 1) - pack[k]) * Math.min(1, w * often * Math.min(1, slip > .15 ? slip : roll * tread) * .3);
          cover[k] *= 1 - Math.min(1, w * often * Math.min(1, roll * tread * .35 + slip * .8));
        }
        const ridge = 1 - Math.abs(side - .155) / .085, clump = .25 + 1.5 * rough[k & 65535];
        const add = ridge > 0 ? ridge * .2 * (1 + .9 * push * Math.sign(across)) * clump : 0;
        const back = side < .16 ? spin * .19 * (1 - side / .16) * clump : 0;
        thrown[i - i0] = side < .1 ? -back : add || -back;
        room += Math.abs(thrown[i - i0]);
      }
      if (volume < 1e-6 || room < 1e-6) continue;
      const each = volume * .92 / room;
      for (let i = i0; i <= i1; i++) {
        const part = thrown[i - i0], k = i + j * nl - (part < 0 ? BACK : 0), add = each * Math.abs(part);
        if (add < 1e-5 || h[k] > .2) continue;
        h[k] += add * sat(-floor[k] / .05);
        fresh[k] = Math.min(1, fresh[k] + add * 90);
        pack[k] *= 1 - Math.min(.6, add * 60);
        cover[k] *= 1 - Math.min(.7, add * 28);
      }
      this.settle(i0, i1, j - 1, j);
    }
  }

  /** A night of dew and wind: the lugs' print fades, sharp edges soften, torn earth dries and crumbles. */
  private weather(): void {
    const { h, fresh, pack, nl, ns, floor } = this;
    const old = new Float32Array(h.length);
    for (const reach of [1, 2, 1]) {
      const n = reach * nl;
      old.set(h);
      for (let k = 2 * nl + 2; k < h.length - 2 * nl - 2; k++) h[k] = .3 * old[k] + .175 * (old[k - reach] + old[k + reach] + old[k - n] + old[k + n]);
    }
    const drying = this.slowly((s, l) => .3 + .3 * noise(s / CELL / 40, (l + HALF) / CELL / 31));
    for (let j = 0; j < ns; j++) {
      const dry = drying(j);
      for (let i = 0; i < nl; i++) {
        const k = i + j * nl, w = sat(-floor[k] / .05), loose = 1 - pack[k], much = w * loose * loose;
        if (much > .02) h[k] = Math.max(floor[k], h[k] + much * ((noise(j / 2.7, i / 2.4) - .5) * .036 + (noise(j / 7, i / 5) - .5) * .05));
        fresh[k] *= dry[i];
      }
    }
  }

  /** Rock or root: the soil cannot sink below `top` (m over the plain road) here, and lies against it. */
  harden(s: number, l: number, radius: number, top: number): void {
    const n = Math.ceil(radius / CELL), i0 = Math.floor((l + HALF) / CELL), j0 = Math.floor(s / CELL);
    for (let j = Math.max(0, j0 - n); j <= Math.min(this.ns - 1, j0 + n); j++) for (let i = Math.max(0, i0 - n); i <= Math.min(this.nl - 1, i0 + n); i++) {
      const d = Math.hypot((i + .5) * CELL - HALF - l, (j + .5) * CELL - s) / radius;
      if (d >= 1) continue;
      const k = i + j * this.nl, dome = top - (top + .06) * d * d;
      this.floor[k] = Math.max(this.floor[k], dome);
      this.h[k] = Math.max(this.h[k], dome);
    }
    this.dirty.expandByPoint(this.corner.set(Math.max(0, i0 - n), Math.max(0, j0 - n))).expandByPoint(this.corner.set(Math.min(this.nl, i0 + n + 1), Math.min(this.ns, j0 + n + 1)));
  }

  // ---------------------------------------------------------------- to the GPU

  /** Cells i0.., j0.. (w wide, d long) into a picture `stride` wide, at x, y. */
  private encode(out: Uint16Array, i0: number, j0: number, w: number, d: number, stride: number, x = 0, y = 0): void {
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      const k = i0 + i + (j0 + j) * this.nl, o = 4 * (x + i + (y + j) * stride);
      out[o] = toHalf(this.h[k]);
      out[o + 1] = toHalf(this.fresh[k]);
      out[o + 2] = toHalf(this.pack[k]);
      out[o + 3] = toHalf(this.cover[k]);
    }
  }

  /** Send the cells that changed since the last frame, in small blocks. */
  upload(renderer: THREE.Renderer): void {
    if (this.dirty.isEmpty()) return;
    const SIDE = 128, stage = this.stage ??= Object.assign(new THREE.DataTexture(new Uint16Array(4 * SIDE * SIDE), SIDE, SIDE, THREE.RGBAFormat, THREE.HalfFloatType), { colorSpace: THREE.NoColorSpace });
    const { min, max } = this.dirty, region = new THREE.Box2(), to = new THREE.Vector2();
    for (const [c, j0, j1] of this.columns(min.y, max.y)) for (let j = j0; j < j1; j += SIDE) for (let i = min.x; i < max.x; i += SIDE) {
      const w = Math.min(SIDE, max.x - i), d = Math.min(SIDE, j1 - j);
      this.encode(stage.image.data as unknown as Uint16Array, i, j, w, d, SIDE);
      stage.needsUpdate = true;
      region.min.set(0, 0);
      region.max.set(w, d);
      renderer.copyTextureToTexture(stage, this.texture, region, to.set(c * this.nl + i, PAD + j - c * COLUMN));
    }
    this.dirty.makeEmpty();
  }
}

/** Several maps as one ground for the wheels. Where two meet, the first one counts. */
export class Soils implements SoilContact {
  constructor(readonly maps: Soil[]) {}

  contact(top: THREE.Vector3, down: THREE.Vector3, reach: number): SoilHit | null | undefined {
    for (const m of this.maps) {
      const hit = m.contact(top, down, reach);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }

  work(i: number, w: WheelState, forward: THREE.Vector3, loadShare: number, dt: number): void {
    for (const m of this.maps) m.work(i, w, forward, loadShare, dt);
  }

  upload(renderer: THREE.Renderer): void {
    for (const m of this.maps) m.upload(renderer);
  }
}
