// Soil that remembers. A 4 cm height map in road coordinates (s along, l across) lies over the terrain.
// Every wheel presses, digs and pushes it; the picture, the wheels and the plants all read the same map.
// Changes only depend on the wheels' path, so clients that see the same cars get the same ground.
import * as THREE from 'three/webgpu';
import type { SoilContact, SoilHit, WheelState } from '../sim/vehicle';
import type { Course } from './course';
import { blend, ease, noise, sat } from './relief';

/** Cell size, and half the width the map covers (m). */
export const CELL = .04;
export const HALF = 8;
/** The terrain mesh below is lowered by SINK, the body's ground by BODY_SINK, within COVER of the centreline. */
const SINK = .45, COVER = 5;
export const BODY_SINK = .2;
const ROW = .5; // m between the frames along the road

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
/** Contact patch, and how far beside and behind it earth is thrown (m). */
const TYRE_HALF = .1, PATCH = .1, SPREAD = .24, REACH = .34;

interface Frame { x: number; z: number; tx: number; tz: number; half: number; bend: number }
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

  constructor(course: Course, readonly range: [number, number], private readonly base: (x: number, z: number) => number) {
    const [from, to] = range, { loop, length } = course, n = loop.length, spacing = length / n;
    this.length = to - from;
    this.ns = Math.round(this.length / CELL);
    const at = (i: number) => loop[(i % n + n) % n];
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
    this.lay();
    this.wearIn();

    this.texture = new THREE.DataTexture(new Uint16Array(4 * count), this.nl, this.ns, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.colorSpace = THREE.NoColorSpace;
    this.dirty.makeEmpty();
    this.encode(this.texture.image.data as unknown as Uint16Array, 0, 0, this.nl, this.ns, this.nl);
    this.texture.needsUpdate = true;
  }

  /** How far the terrain mesh makes room for the soil at this point of the lap. */
  static sink(s: number, dist: number, [from, to]: [number, number]): number {
    return s > from + 4 && s < to - 4 && dist < COVER ? SINK : 0;
  }

  /** 1 inside the map, easing to 0 towards its rim, where it must meet the plain ground. */
  weight(s: number, l: number): number {
    return ease(sat((HALF - .6 - Math.abs(l)) / 1.5)) * ease(sat((Math.min(s, this.length - s) - .3) / 6));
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
    for (let i = 0; i < this.frames.length; i++) {
      const f = this.frames[i], d = (x - f.x) ** 2 + (z - f.z) ** 2;
      if (d < best) { best = d; k = i; }
    }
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
   * `quick` leaves steep edges to the next stamp.
   */
  private stamp(s: number, l: number, hs: number, hl: number, roll: number, dig: number, push: number, spin: number, odo: number, quick = false): void {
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
      if (!quick) this.settle(i0, i1, j0, j1);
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

  /** The untouched forest road: hummocks, a grown middle strip, soft verges, a few old potholes. */
  private lay(): void {
    const { ns, nl } = this;
    for (let j = 0; j < ns; j++) {
      const s = (j + .5) * CELL, f = this.frame(s, this.f), S = s + this.range[0];
      for (let i = 0; i < nl; i++) {
        const l = (i + .5) * CELL - HALF, k = i + j * nl, w = this.weight(s, l), out = Math.abs(l) - f.half;
        const big = noise(S / 2.3, l / 1.7 + 50) - .5, mid = noise(S / .62, l / .55 + 90) - .5, small = noise(S / .19, l / .17 + 20) - .5;
        const verge = sat((out + .7 + big * 1.6) / 1.3), hole = sat(noise(S / 1.5 + 7, l / 1.1 + 11) * 5.2 - 4.25);
        this.h[k] = w * (big * .075 + mid * .035 + small * .016 + verge * .05 - hole * .07 * (1 - verge) + .03 * bell(l, .5));
        this.floor[k] = Math.min(0, -EARTH.depth * w * blend(1, .55, verge)) + Math.min(0, this.h[k]) * .3;
        this.pack[k] = .5 + big * .3 - verge * .25;
        const strip = bell(l - (noise(S / 9, 3) - .5) * .8, .34) * sat(noise(S / 2.7, 77) * 2.4 - .55);
        this.cover[k] = Math.max(verge, strip * .9);
      }
    }
  }

  /**
   * Yesterday's rally: cars on their own lines, braking before the bend, sliding through it and
   * digging out of it. All tracks come from the same stamp the player's wheels use.
   */
  private wearIn(): void {
    const drive = (car: number, ds: number, strength: number) => {
      const r = (n: number) => hash(car * 97 + n) - .5;
      const own = (r(1) + r(2)) * 1.7, bold = .6 + r(3) * .7;
      let odo = r(4), step = 0;
      // uneven steps, or the stamps of all cars line up into a waffle
      for (let s = .2 + (r(6) + .5) * ds; s < this.length - .2; s += step) {
        step = ds * (.6 + .8 * hash(car * 911 + Math.floor(s * 50)));
        const f = this.frame(s, this.f), ahead = this.frame(Math.min(this.length, s + 15), {} as Frame).bend, behind = this.frame(Math.max(0, s - 14), {} as Frame).bend;
        const bend = f.bend, inside = Math.sign(bend), sharp = sat(Math.abs(bend) * 34 - .2);
        const free = f.half - 1.15;
        const mid = Math.max(-free, Math.min(free, inside * sharp * free * .72 + own * (1.15 - .35 * sharp) + (noise(s / 13, car * 3.7) - .5) * 1.1 + (noise(s / 5, car * 5.3) - .5) * .35));
        const slide = sharp * sat(bold + r(5) * .4), tail = -inside * slide * .38;
        const brake = sat((Math.abs(ahead) - Math.abs(bend)) * 40) * (.35 + .65 * sat(Math.sin(s * 5.6 + own) * 1.6)), power = sat((Math.abs(behind) - Math.abs(bend)) * 45);
        odo += step;
        const slope = -inside * slide * .3, n = Math.hypot(1, slope);
        for (let q = 0; q < 4; q++) {
          const front = q < 2, side = q % 2 ? .66 : -.66;
          const dig = strength * EARTH.slide * step / (2 * PATCH) * (slide * .75 + brake * .5 + (front ? .3 : 1) * power * .6 + .035);
          this.stamp(s, mid + side + (front ? 0 : tail) + (hash(q + car * 5) - .5) * .05, 1 / n, slope / n, strength * step / (2 * PATCH) * 1.4, dig, -inside * slide, front ? 0 : power, odo, front);
        }
      }
    };
    for (let car = 0; car < 28; car++) drive(car, .16, 1.15);
    this.weather();
    for (let car = 50; car < 53; car++) drive(car, .08, .9);
  }

  /** A night of dew and wind: the lugs' print fades, sharp edges soften, torn earth dries and crumbles. */
  private weather(): void {
    const { h, fresh, pack, nl, ns, floor } = this;
    for (const reach of [1, 2, 1]) {
      const old = h.slice(), n = reach * nl;
      for (let k = 2 * nl + 2; k < h.length - 2 * nl - 2; k++) h[k] = .3 * old[k] + .175 * (old[k - reach] + old[k + reach] + old[k - n] + old[k + n]);
    }
    for (let j = 0; j < ns; j++) for (let i = 0; i < nl; i++) {
      const k = i + j * nl, w = sat(-floor[k] / .05), loose = 1 - pack[k];
      if (w > 0) h[k] = Math.max(floor[k], h[k] + w * loose * loose * ((noise(j / 2.7, i / 2.4) - .5) * .036 + (noise(j / 7, i / 5) - .5) * .05));
      fresh[k] *= .3 + .3 * noise(j / 40, i / 31);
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

  private encode(out: Uint16Array, i0: number, j0: number, w: number, d: number, stride: number): void {
    for (let j = 0; j < d; j++) for (let i = 0; i < w; i++) {
      const k = i0 + i + (j0 + j) * this.nl, o = 4 * (i + j * stride);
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
    for (let j = min.y; j < max.y; j += SIDE) for (let i = min.x; i < max.x; i += SIDE) {
      const w = Math.min(SIDE, max.x - i), d = Math.min(SIDE, max.y - j);
      this.encode(stage.image.data as unknown as Uint16Array, i, j, w, d, SIDE);
      stage.needsUpdate = true;
      region.min.set(0, 0);
      region.max.set(w, d);
      renderer.copyTextureToTexture(stage, this.texture, region, to.set(i, j));
    }
    this.dirty.makeEmpty();
  }
}
