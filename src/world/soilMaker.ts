// Makes the ground of a road before the first start, tile by tile: laid, worn in by yesterday's rally, weathered and
// strewn with stones and plants. Every tile depends on nothing but the road, so the worker, the main thread and
// all clients get the same one.
import { blend, cellHash, hash as lattice, mulberry32, noise, sat } from './numbers';
import { CELL, HALF, NL, ROWS, Track, type Frame } from './soilTrack';

/** How the ground gives way. The one place to tune its feel (metres unless noted). */
export const EARTH = {
  /** Deepest a wheel can dig below the original ground: in the forest, and on gravel with its hard bed. */
  depth: .21, depthGravel: .085,
  /** Settling under one rolling pass on loose soil. */
  roll: .011,
  /** Gouge of one fully sliding pass, and per second of standing wheelspin. */
  slide: .042,
  spin: .3,
  /** Gravel gives way this much less. */
  gravel: .5,
  /** How far a wheel at rest sinks into loose forest floor (m), half as firm ground lets it, and how fast it gets there (s). */
  sink: .085, sinkTime: .6,
  /** Steepest slope loose earth holds (rise per metre). */
  repose: .95,
  /** Grip on packed and on loose ground, and the extra rolling resistance on loose ground: forest, then gravel. */
  gripPacked: .92, gripLoose: .71, drag: 5,
  gripPackedGravel: 1.03, gripLooseGravel: .84, dragGravel: .6,
};
/** Contact patch, and how far beside and behind it earth is thrown (m). */
export const TYRE_HALF = .1, PATCH = .1, SPREAD = .24, REACH = .34;

export const LAYERS = ['h', 'fresh', 'pack', 'cover', 'floor'] as const;
export type Layers = Record<typeof LAYERS[number], Float32Array>;
/** Things lying on a tile, eight numbers each: s, l, scale, lift, yaw, tilt, tone, need. */
export type Lots = Record<string, Float32Array>;
export const LOT = 8;
export interface Tile extends Layers { tile: number; lots: Lots; /** The layers as the texture wants them, if they were made beside the game (see `encode`). */ texels?: Uint16Array }

const bell = (d: number, w: number) => Math.exp(-((d / w) ** 2));

const APRON = 15; // rows before and after a tile that are made with it, so that neighbours agree
const J = ROWS + 2 * APRON;
const LEG = 5; // rows between two points of a car's line
const LEGS = J / LEG + 1;
/** One car's line over a tile, a value every LEG rows: middle of the wheel's track (m), sideways throw, digging, wheelspin. */
interface Way { front: boolean; mid: Float32Array; offset: number; phase: number; push: Float32Array; digs: Float32Array; power: Float32Array }

export class SoilMaker {
  private readonly h = new Float32Array(J * NL);
  private readonly fresh = new Float32Array(J * NL);
  private readonly pack = new Float32Array(J * NL);
  private readonly cover = new Float32Array(J * NL);
  private readonly floor = new Float32Array(J * NL);
  private readonly old = new Float32Array(J * NL);
  private readonly rough = Float32Array.from({ length: 65536 }, (_, i) => cellHash(i * 7 + 3));
  private readonly soft = new Float32Array(J);
  private readonly f = {} as Frame;
  private first = 0; // the lap's row in row 0 here

  constructor(private readonly track: Track) {}

  make(tile: number): Tile {
    this.first = tile * ROWS - APRON;
    this.lay();
    this.drive(0, 28, 1.15, .8);
    this.weather();
    this.drive(50, 3, .9, .4);
    this.flood();
    this.pave();
    const lots = this.strew(tile), cut = (a: Float32Array) => a.slice(APRON * NL, (APRON + ROWS) * NL);
    return { tile, h: cut(this.h), fresh: cut(this.fresh), pack: cut(this.pack), cover: cut(this.cover), floor: cut(this.floor), lots };
  }

  /** Noise along the road that closes with the lap. */
  private along(s: number, size: number, seed: number): number {
    const { closed, length } = this.track, n = closed ? Math.max(1, Math.round(length / size)) : 0, u = closed ? s / length * n : s / size;
    const i = Math.floor(u), t = u - i, at = (k: number) => lattice(closed ? (k % n + n) % n : k, seed);
    return blend(at(i), at(i + 1), t * t * (3 - 2 * t));
  }

  /** A slow field over the tile, evaluated on every fourth cell. Returns one row at a time, in order. */
  private slowly(f: (s: number, l: number, x: number, z: number) => number): (j: number) => Float32Array {
    const STEP = 4, n = NL / STEP + 1, row = new Float32Array(NL), { track } = this;
    let low = new Float32Array(n), high = new Float32Array(n), at = NaN;
    const fill = (out: Float32Array, q: number) => {
      const s = (this.first + q * STEP + .5) * track.step, r = track.frame(s, this.f), { x, z, tx, tz } = r;
      for (let i = 0; i < n; i++) { const l = (i * STEP + .5) * CELL - HALF; out[i] = f(s, l, x - tz * l, z + tx * l); }
    };
    return (j) => {
      const q = Math.floor(j / STEP), t = j / STEP - q;
      if (q !== at) {
        if (q === at + 1) [low, high] = [high, low];
        else fill(low, q);
        fill(high, q + 1);
        at = q;
      }
      for (let i = 0; i < NL; i++) {
        const k = i >> 2, u = (i & 3) / STEP;
        row[i] = (low[k] * (1 - u) + low[k + 1] * u) * (1 - t) + (high[k] * (1 - u) + high[k + 1] * u) * t;
      }
      return row;
    };
  }

  /** How hard cars brake here for the bend ahead, 0..1. */
  private braking(s: number): number {
    const ahead = Math.abs(this.track.frame(s + 14, this.f).bend), here = Math.abs(this.track.frame(s, this.f).bend);
    return sat((ahead - here) * 45 - .1);
  }

  /**
   * The untouched road. Forest: hummocks, a grown middle strip, soft verges, old potholes. Gravel: a loose ridge in the
   * middle, windrows of swept stones along ragged edges, washboard where cars brake, gullies where rain runs down.
   */
  private lay(): void {
    const { track, h, floor, pack, cover } = this;
    const bigs = this.slowly((_s, _l, x, z) => noise(x / 2.1, z / 2.1 + 50) - .5), mids = this.slowly((_s, _l, x, z) => noise(x / .6 + 13, z / .6 + 90) - .5);
    const holes = this.slowly((_s, _l, x, z) => sat(noise(x / 1.4 + 7, z / 1.4 + 11) * 5.2 - 4.25)), edges = this.slowly((s, l) => track.verge(s, l));
    const margins = track.closed ? null : this.slowly((s, l) => track.margin(s, l));
    const across = Float32Array.from({ length: NL }, (_, i) => Track.across((i + .5) * CELL - HALF));
    for (let j = 0; j < J; j++) {
      const s = (this.first + j + .5) * track.step, big = bigs(j), mid = mids(j), hole = holes(j), edge = edges(j), margin = margins?.(j);
      const earth = track.earth(s), stony = 1 - earth, brakes = this.braking(s), f = track.frame(s, this.f), { x, z, tx, tz, half, slope } = f;
      const wander = (this.along(s, 9, 3) - .5) * .8, grown = sat(this.along(s, 2.7, 77) * 2.4 - .55), strip = sat(this.along(s, 31, 19) * 2.6 - .9);
      const wave = Math.sin(s * 9.2 + Math.sin(s * .7) * 1.4), gully = (this.along(s, 11, 41) - .5) * 1.7 * half, runs = sat(this.along(s, 47, 43) * 2.5 - 1.05) * sat(Math.abs(slope) * 14 + .15);
      this.soft[j] = blend(EARTH.gravel, 1, earth);
      const deep = blend(EARTH.depthGravel, EARTH.depth, earth);
      for (let i = 0; i < NL; i++) {
        const l = (i + .5) * CELL - HALF, k = i + j * NL, w = (margin ? Track.along(margin[i]) : 1) * across[i];
        const verge = sat((edge[i] + blend(.55, .7, earth) + big[i] * blend(2.6, 1.6, earth)) / 1.3);
        if (w > 0) {
          const small = noise((x - tz * l) / .18, (z + tx * l) / .18 + 20) - .5;
          const wood = big[i] * .075 + mid[i] * .035 + small * .016 + verge * .05 - hole[i] * .07 * (1 - verge) + .03 * bell(l, .5);
          const heap = bell(edge[i] + .3 + mid[i] * .5, .38) * (.35 + (mid[i] + big[i]) * .9);
          const stone = big[i] * .06 + mid[i] * .026 + small * .02 + verge * .035 - hole[i] * .045 * (1 - verge) + .028 * bell(l - wander * .5, .42) + .075 * Math.max(0, heap)
            + wave * .013 * brakes * (1 - verge) * sat(.9 + big[i] * 1.6) - runs * .07 * bell(l - gully - mid[i] * .12, .15 + .08 * runs) * (1 - verge * .6);
          h[k] = w * blend(stone, wood, earth);
          // shallower towards the rim, where the terrain mesh comes back up
          floor[k] = -deep * w * blend(1, .55, verge) * (1 - .6 * sat((Math.abs(l) - 4.4) / 1.4)) + Math.min(0, h[k]) * .3;
        } else h[k] = floor[k] = 0;
        this.fresh[k] = 0;
        pack[k] = .5 - stony * .1 + big[i] * .3 - verge * .25;
        cover[k] = Math.max(verge, bell(l - wander, blend(.3, .34, earth)) * grown * blend(strip, .9, earth));
      }
    }
  }

  /** Yesterday's rally: cars on their own lines, braking before each bend, sliding through it and digging out of it. */
  private plan(car: number): Way[] {
    const { track } = this, r = (n: number) => cellHash(car * 97 + n) - .5;
    const own = (r(1) + r(2)) * 1.7, bold = .6 + r(3) * .7;
    const [mid, tail, push, digs, power] = Array.from({ length: 5 }, () => new Float32Array(LEGS));
    for (let q = 0; q < LEGS; q++) {
      const s = (this.first + q * LEG) * track.step, ahead = track.frame(s + 15, this.f).bend, behind = track.frame(s - 14, this.f).bend, { bend, half } = track.frame(s, this.f);
      const inside = Math.sign(bend), sharp = sat(Math.abs(bend) * 34 - .2), free = half - 1.15;
      const line = own * (1.15 - .35 * sharp) * Math.max(1, Math.min(free / 2.2, 1.9)) + (this.along(s, 13, car * 37 + 5) - .5) * 1.1 + (this.along(s, 5, car * 53 + 9) - .5) * .35;
      const slide = sharp * sat(bold + r(5) * .4);
      mid[q] = Math.max(-free, Math.min(free, inside * sharp * free * .72 + line));
      tail[q] = mid[q] - inside * slide * .38;
      push[q] = -inside * slide;
      power[q] = sat((Math.abs(behind) - Math.abs(bend)) * 45);
      digs[q] = slide * .75 + sat((Math.abs(ahead) - Math.abs(bend)) * 40) * (.35 + .65 * sat(Math.sin(s * 5.6 + own) * 1.6)) * .5 + .035;
    }
    return [0, 1, 2, 3].map((w) => ({ front: w < 2, mid: w < 2 ? mid : tail, offset: (w % 2 ? .66 : -.66) + (cellHash(w + car * 5) - .5) * .05, phase: r(4) * 6, push, digs, power }));
  }

  private drive(first: number, count: number, strength: number, tread: number): void {
    for (let i = 0; i < count; i++) for (const way of this.plan(first + i)) this.pass(way, strength, tread);
  }

  /**
   * One wheel rolls down the tile. The same as a row of `Soil.stamp`s, but summed up per row of cells, which is
   * much faster. `tread` is the part of a contact patch between two stamps.
   */
  private pass({ front, mid, offset, phase, push: pushes, digs, power }: Way, strength: number, tread: number): void {
    const { h, fresh, pack, cover, floor, rough } = this, BACK = 6 * NL, start = this.track.row(this.first) * NL;
    const roll = strength * .93, often = .667 / tread, thrown = new Float32Array(2 * Math.ceil(SPREAD / CELL) + 2);
    for (let j = 7; j < J - 1; j++) {
      const q = Math.floor(j / LEG), t = j / LEG - q, u = (mid[q] + (mid[q + 1] - mid[q]) * t + offset + HALF) / CELL - .5, soft = this.soft[j];
      const push = pushes[q] + (pushes[q + 1] - pushes[q]) * t, drive = power[q] + (power[q + 1] - power[q]) * t, spin = front ? 0 : drive;
      const work = strength * (digs[q] + (digs[q + 1] - digs[q]) * t + (front ? .3 : 1) * drive * .6), dig = work * EARTH.slide * .667 * soft, slip = sat(work * tread * 4);
      const i0 = Math.max(1, Math.ceil(u - SPREAD / CELL)), i1 = Math.min(NL - 2, Math.floor(u + SPREAD / CELL));
      const beat = phase + (this.first + j + .5) * CELL * 48;
      let volume = 0, room = 0;
      for (let i = i0; i <= i1; i++) {
        const k = i + j * NL, across = (i - u) * CELL, side = Math.abs(across), grain = rough[(start + k) & 65535];
        if (side < TYRE_HALF) {
          const x = (side / TYRE_HALF) ** 2, w = 1 - x * x, lug = .5 + .5 * Math.sin(beat + push * .3 * across * 48 + side * 26);
          const left = Math.max(0, h[k] - floor[k]), give = sat(left / EARTH.depth * 1.5);
          const settle = roll * EARTH.roll * soft * (1.15 - pack[k]) * (.35 + 1.3 * lug) * w * give, d = Math.min(left, settle + dig * (.5 + grain) * w * give);
          h[k] -= d;
          volume += Math.max(0, d - settle * .7);
          fresh[k] += (slip - fresh[k]) * Math.min(1, w * often * (slip > fresh[k] ? Math.max(slip * .8, .1) : Math.min(1, roll * tread) * .35));
          pack[k] += ((slip > .15 ? .25 : 1) - pack[k]) * Math.min(1, w * often * Math.min(1, slip > .15 ? slip : roll * tread) * .3);
          cover[k] *= 1 - Math.min(1, w * often * Math.min(1, roll * tread * .35 + slip * .8));
        }
        const ridge = 1 - Math.abs(side - .155) / .085, clump = .25 + 1.5 * grain;
        const add = ridge > 0 ? ridge * .2 * (1 + .9 * push * Math.sign(across)) * clump : 0;
        const back = side < .16 ? spin * .19 * (1 - side / .16) * clump : 0;
        thrown[i - i0] = side < .1 ? -back : add || -back;
        room += Math.abs(thrown[i - i0]);
      }
      if (volume < 1e-6 || room < 1e-6) continue;
      const each = volume * .92 / room;
      for (let i = i0; i <= i1; i++) {
        const part = thrown[i - i0], k = i + j * NL - (part < 0 ? BACK : 0), add = each * Math.abs(part);
        if (add < 1e-5 || h[k] > .2) continue;
        h[k] += add * sat(-floor[k] / .05);
        fresh[k] = Math.min(1, fresh[k] + add * 90);
        pack[k] *= 1 - Math.min(.6, add * 60);
        cover[k] *= 1 - Math.min(.7, add * 28);
      }
      const hold = EARTH.repose * CELL;
      for (let i = i0; i < i1; i++) {
        const k = i + (j - 1) * NL;
        for (const o of [k + 1, k + NL]) {
          const d = h[k] - h[o], over = Math.abs(d) - hold;
          if (over <= 0) continue;
          const m = Math.sign(d) * over * .3;
          h[k] = Math.max(floor[k], h[k] - m);
          h[o] = Math.max(floor[o], h[o] + m);
        }
      }
    }
  }

  /** A night of dew and wind: the lugs' print fades, sharp edges soften, torn earth dries and crumbles. */
  private weather(): void {
    const { h, fresh, pack, floor, old } = this;
    for (const reach of [1, 2, 1]) {
      const n = reach * NL;
      old.set(h);
      for (let k = 2 * NL + 2; k < h.length - 2 * NL - 2; k++) h[k] = .3 * old[k] + .175 * (old[k - reach] + old[k + reach] + old[k - n] + old[k + n]);
    }
    const drying = this.slowly((_s, _l, x, z) => .3 + .3 * noise(x / 1.4, z / 1.4)), start = this.track.row(this.first);
    for (let j = 0; j < J; j++) {
      const dry = drying(j), q = (start + j) % 65536, lumps = this.soft[j];
      for (let i = 0; i < NL; i++) {
        const k = i + j * NL, w = sat(-floor[k] / .05), loose = 1 - pack[k], much = w * loose * loose * lumps;
        if (much > .02) h[k] = Math.max(floor[k], h[k] + much * ((noise(q / 2.7, i / 2.4) - .5) * .036 + (noise(q / 7, i / 5) - .5) * .05));
        fresh[k] *= dry[i];
      }
    }
  }

  /** Running water leaves no tracks: it washes the road down to packed, rounded stones with sand between them. */
  private flood(): void {
    const { track, h, floor, fresh, pack, cover } = this;
    if (!track.data.ford) return;
    for (let j = 0; j < J; j++) {
      const s = (this.first + j + .5) * track.step, wet = track.wet(s);
      if (!wet) continue;
      const { x, z, tx, tz } = track.frame(s, this.f);
      for (let i = 0; i < NL; i++) {
        const l = (i + .5) * CELL - HALF, k = i + j * NL, u = x - tz * l, v = z + tx * l, w = wet * Track.across(l);
        const bars = (noise(u / 1.7 + 31, v / 1.7) - .5) * .1, stones = Math.max(0, noise(u / .23, v / .23 + 40) - .42) * .13;
        h[k] = blend(h[k], bars + stones - .02, w);
        floor[k] = blend(floor[k], h[k] - .004, wet);
        fresh[k] *= 1 - wet;
        cover[k] *= 1 - wet;
        pack[k] = blend(pack[k], .55, wet);
      }
    }
  }

  /** Under the airstrip the earth lies below the slabs, except where it has blown over them or a slab is gone. */
  private pave(): void {
    const { track, h, floor, fresh, pack, cover } = this, { slabs } = track;
    if (!slabs) return;
    for (let j = 0; j < J; j++) {
      const s = (this.first + j + .5) * track.step;
      if (s < slabs.from || s >= slabs.to) continue;
      const { x, z, tx, tz } = track.frame(s, this.f);
      for (let i = 0; i < NL; i++) {
        const l = (i + .5) * CELL - HALF, k = i + j * NL, top = slabs.top(s, l);
        if (Math.abs(l) > 6) continue;
        const u = x - tz * l, v = z + tx * l, drift = slabs.drift(s, l, u, v);
        cover[k] = 0;
        fresh[k] = 0;
        if (slabs.at(s, l)?.loose) { // hollow
          h[k] = floor[k] = -.13;
          pack[k] = .6;
        } else if (top < 0) { // a joint or a hole
          h[k] = blend(slabs.joint(s, l) < .1 ? .012 : -.03, Math.min(h[k] * .6 - .008, .03), sat(Math.abs(h[k]) * 6 + drift));
          floor[k] = Math.min(h[k], -.05);
          pack[k] = .5;
          cover[k] = noise(u / 1.9 + 3, v / 1.9) > .4 ? .8 : .2;
        } else {
          h[k] = drift > .02 ? top - .03 + drift * (.035 + .03 * noise(u / .35, v / .35)) : -.05;
          floor[k] = -.05;
          pack[k] = .55 - drift * .3;
          if (slabs.joint(s, l) < .1) { // earth fills the joints; what grows here has its roots in them
            cover[k] = 1;
            h[k] = Math.max(h[k], top - .014);
          }
        }
      }
    }
  }

  /** Rock or root: the soil cannot sink below `top` (m over the plain road) here, and lies against it. */
  private harden(s: number, l: number, radius: number, top: number): void {
    const { h, floor, first } = this, { step } = this.track, n = Math.ceil(radius / CELL) + 1, i0 = Math.floor((l + HALF) / CELL), j0 = Math.floor(s / step) - first;
    for (let j = Math.max(0, j0 - n); j <= Math.min(J - 1, j0 + n); j++) for (let i = Math.max(0, i0 - n); i <= Math.min(NL - 1, i0 + n); i++) {
      const d = Math.hypot((i + .5) * CELL - HALF - l, (first + j + .5) * step - s) / radius;
      if (d >= 1) continue;
      const k = i + j * NL, dome = top - (top + .06) * d * d;
      floor[k] = Math.max(floor[k], dome);
      h[k] = Math.max(h[k], dome);
    }
  }

  /** Stones in four sizes, low plants, needles, twigs, cones and roots. */
  private strew(tile: number): Lots {
    const { track } = this, r = mulberry32(90210 + tile * 7919 + (track.closed ? 0 : 500009)), from = tile * ROWS * track.step, long = ROWS * track.step, lots: Lots = {};
    if (track.bare(tile)) return lots;
    const drift = (s: number, l: number, size: number, seed: number) => { const f = track.frame(s, this.f); return sat(noise((f.x - f.tz * l) / size + seed, (f.z + f.tx * l) / size + seed * 1.7) * 2.6 - .85); };
    const at = (s: number, l: number) => Math.floor((l + HALF) / CELL) + (Math.floor(s / track.step) - this.first) * NL;
    type Rule = (s: number, l: number, k: number, earth: number) => number;
    const sow = (name: string, tries: number, chance: Rule, size: () => number, more: (q: number[], k: number, earth: number) => void = () => {}, clear = .02) => {
      const out: number[] = [];
      for (let i = 0; i < tries; i++) {
        const s = from + clear + r() * (long - 2 * clear), l = (r() * 2 - 1) * (HALF - .7), keep = r();
        if (Track.across(l) < .5 || (!track.closed && track.weight(s, l) < .5)) continue;
        const k = at(s, l), earth = track.earth(s);
        if (keep >= chance(s, l, k, earth) || (track.slabs && Math.abs(l) < 6.1 && h[k] < track.slabs.top(s, l))) continue;
        const q = [s, l, size(), 0, r() * 6.283, (r() - .5) * .5, r(), earth];
        more(q, k, earth);
        out.push(...q);
      }
      if (out.length) lots[name] = Float32Array.from(out);
    };
    const { h, pack, cover, fresh } = this;

    // big ones beside the road, with a body to hit; some of them shoulder the edge
    sow('rock', 7, (s, l, _k, e) => track.verge(s, l) > .75 ? (.1 + drift(s, l, 4, 3) * .6) * blend(.45, 1, e) : 0, () => .14 + r() ** 2 * .4, (q) => {
      q[3] = q[2] * .12;
      this.harden(q[0], q[1], q[2] * .95, q[2] * .1);
    }, .5);
    // half-buried cobbles: the soil lies against them and the wheels climb them
    sow('cobble', track.wet(from) + track.wet(from + long) > 0 ? 420 : 68, (s, l, k, e) => track.wet(s) > r() ? .25 + drift(s, l, 1.6, 9) * .75 : (track.wet(s) ? .16 : 1) * (.12 + drift(s, l, 1.6, 9) * .7) * (track.verge(s, l) < 0 ? blend(.4, .55, e) : 1) * (1 - pack[k] * .5), () => .036 + r() ** 2 * .075, (q, k) => {
      q[3] = Math.max(h[k], -.06) + q[2] * .1;
      this.harden(q[0], q[1], q[2] * .9, q[3]);
      q[3] = q[2] * .02;
      if (track.wet(q[0]) > .5) q[6] *= .45; // dark and slimy
    }, .12);
    // loose stones, swept out of the tracks and gathered along their ridges
    sow('small', 2380, (s, l, k, e) => (1 - .9 * track.wet(s)) * (blend(.3, .14, e) + .86 * drift(s, l, .9, 21)) * sat(1.35 - pack[k] * 1.1) * (.35 + sat(h[k] * blend(18, 12, e) + .5)) * (1 - cover[k] * .7), () => .011 + r() ** 2.6 * .032, (q) => { q[3] = .001 + r() * .004; });

    const edge = (s: number, l: number) => track.verge(s, l), green: Record<string, [tries: number, size: number, chance: (s: number, l: number) => number]> = {
      grass: [1050, 1.25, (s, l) => .25 + drift(s, l, 1.3, 31) * .75],
      clover: [210, 1.35, (s, l) => drift(s, l, 1.5, 41) * (edge(s, l) < 1.8 ? 1 : .4)],
      plantain: [58, 1.3, (s, l) => edge(s, l) < 1.3 ? .15 + drift(s, l, 1.8, 51) : .05],
      fern: [105, 1.25, (s, l) => edge(s, l) > 1 ? drift(s, l, 3.4, 61) : 0],
      strawberry: [220, 1.35, (s, l) => edge(s, l) > .2 ? drift(s, l, 1.7, 71) * .9 : 0],
    }, dry: typeof green = {
      straw: [900, 1.3, (s, l) => .2 + drift(s, l, 1.1, 31) * .8],
      sage: [90, 1.2, (s, l) => edge(s, l) > -.3 ? drift(s, l, 2.2, 45) * .8 : 0],
    };
    const plant = (set: typeof green, share: (earth: number) => number) => {
      for (const [name, [tries, size, chance]] of Object.entries(set)) if (share(track.earth(from)) + share(track.earth(from + long)) > 0) {
        sow(name, tries, (s, l, k, e) => cover[k] > .5 && fresh[k] < .3 ? chance(s, l) * cover[k] * share(e) : 0, () => size * (.7 + r() * .65), (q) => {
          q[3] = -.006; q[5] *= .5; q[6] = .78 + r() * .45; q[7] = 1;
        });
      }
    };
    plant(green, (e) => e);
    plant(dry, (e) => 1 - e);
    if (track.slabs) { // grass and herbs in the joints
      const { slabs } = track, out: Record<string, number[]> = { straw: [], sage: [] };
      for (let i = 0; i < 420; i++) {
        const lengthwise = r() < .62, c = Math.floor(r() * 7), l = (lengthwise ? (c - 3) * 2 : (c + r() - 3) * 2) + (r() - .5) * .05;
        const s = lengthwise ? from + r() * long : slabs.from + (Math.round((from + r() * long - slabs.from) / 6 - (c % 2) / 2) + (c % 2) / 2) * 6 + (r() - .5) * .05, keep = r();
        if (s < Math.max(from, slabs.from) + .02 || s > Math.min(from + long, slabs.to) - .02 || Math.abs(l) > 6.05) continue;
        if (slabs.at(s + .06, l + .06)?.loose || slabs.at(s - .06, l - .06)?.loose) continue;
        const lanes = 1 - .75 * bell(Math.abs(l) - .8, .7);
        if (keep < (.12 + drift(s, l, 2.3, 37)) * lanes) out[r() < .07 ? 'sage' : 'straw'].push(s, l, 1 + r() * 1.1, .01, r() * 6.283, (r() - .5) * .2, .78 + r() * .45, 1);
      }
      for (const [name, list] of Object.entries(out)) if (list.length) lots[name] = Float32Array.from([...(lots[name] ?? []), ...list]);
    }
    sow('litter', 120, (_s, _l, k, e) => (.75 - pack[k] * .8) * e, () => .9 + r() * .8, (q) => { q[5] = 0; q[6] = .75 + r() * .6; q[7] = 0; });

    // here and there a root creeps across the road; the wheels feel it
    if (r() < .2 && track.earth(from) > .9 && track.margin(from, 0) > 8) {
      const s0 = from + long * (.2 + r() * .6), f = track.frame(s0, {} as Frame), l0 = (r() < .5 ? -1 : 1) * (f.half - 1.1 + r() * .5), yaw = 1.2 + r() * .55, ds = Math.cos(yaw), dl = Math.sin(yaw);
      for (let t = -1.15; t <= 1.15; t += .05) this.harden(s0 + ds * t, l0 + dl * t, .085, .008 * (1.4 - Math.abs(t)));
      lots.root = Float32Array.from([s0, l0, 1, .012, -Math.atan2(f.tz * ds + f.tx * dl, f.tx * ds - f.tz * dl), 0, 1.15, 0]);
    }
    return lots;
  }
}

/** Heights and states of a tile as the half floats of its texture: height, fresh, pack, cover. */
export function encode(out: Uint16Array, from: Layers, offset: number, count: number, half: (v: number) => number): void {
  for (let k = 0; k < count; k++) {
    out[4 * k] = half(from.h[offset + k]);
    out[4 * k + 1] = half(from.fresh[offset + k]);
    out[4 * k + 2] = half(from.pack[offset + k]);
    out[4 * k + 3] = half(from.cover[offset + k]);
  }
}
