// Soil that remembers. A 4 cm height map in road coordinates (s along, l across) is the ground of every road.
// Every wheel presses, digs and pushes it; the picture, the wheels and the plants all read the same map.
// Only the 320 m around the car are in memory, as a ring of tiles. soilMaker.ts makes each tile when it is needed;
// what wheels changed is kept and laid over it again. A side road has a map only while a car is near (see `rest`).
import { textureWriter } from '../look/textureWriter';
import type { Trodden } from './trodden';
import * as THREE from 'three/webgpu';
import type { SoilContact, SoilHit, WheelState } from '../sim/vehicle';
import { blend, cellHash as hash, sat, toHalf } from './numbers';
import { WET } from '../sim/wet';
import { EARTH, encode, LAYERS, PATCH, REACH, SoilMaker, SPREAD, TYRE_HALF, type Layers, type Tile } from './soilMaker';
import { CELL, HALF, NL, ROWS, Track, type Frame, type Spot, type TrackData } from './soilTrack';
import { lowered, NONE, PuddleField } from './puddleField';

/** The terrain mesh below is lowered by SINK, the body's ground by BODY_SINK, within COVER of the centreline. */
const SINK = .45, COVER = 5.1;
export const BODY_SINK = .2;
/** How far the terrain mesh makes room for the soil, `dist` metres from the centreline. */
export const sinkAt = (dist: number) => dist < COVER ? SINK : 0;
/** How deep a point lies inside the map (m), for cutting the terrain away beneath it. */
export const insideAt = (dist: number) => sat((HALF - dist) / HALF) * HALF;

/** No puddles below this height over the lake (m): the shore is soaked anyway. */
const DRY_FROM = .3;

const TILE = ROWS * NL;
/** The changed columns of a tile: height in 0.05 mm, the three states in 1/255. */
interface Saved { from: number; wide: number; h: Int16Array; rest: Uint8Array }
/** What a tyre did between two places on the road (road coordinates, m and m/s): `share` of the load at rest. */
export interface Pass { s: number; l: number; ds: number; dl: number; hs: number; hl: number; lat: number; long: number; share: number; dt: number; odo: number }
/** So many passes of others are kept for a tile that is not in memory. */
const KEPT = 72;
/** A side road keeps its map this long after the last wheel was on it (ms), however far away I am. */
const LINGER = 20000;
const NOTHING = new Float32Array(0);
interface Patch { i0: number; i1: number; j0: number; j1: number }

export class Soil implements SoilContact, Layers {
  /** Height over the plain road (m), then 0..1: freshly torn up, packed hard, still overgrown. Row j of the road lies in row j % (ring * ROWS). */
  h = NOTHING;
  fresh = NOTHING;
  pack = NOTHING;
  cover = NOTHING;
  /** Lowest the soil can get: deep on the road, nothing at the map's rim, rock and roots in between. */
  floor = NOTHING;
  readonly texture: THREE.DataTexture;
  readonly track: Track;
  /** How soaked it is, 0..1. */
  wet = 0;
  /** Where rain water stands. */
  readonly puddles: PuddleField;
  /** Called with each patch of ground a wheel worked: position, travel direction (road coordinates), slip (m/s). */
  onWork: ((s: number, l: number, ds: number, dl: number, slip: number) => void) | null = null;
  /** Called when a tile takes its place in the ring, with the number of the one it replaces (or -1); null = that one only leaves. */
  readonly onTile: ((tile: Tile | null, replaced: number) => void)[] = [];

  /** Which tile lies in each slot of the ring. */
  private readonly held: Int32Array;
  private readonly size: number;
  private readonly last: (Spot & { odo: number } | null)[] = [null, null, null, null];
  /** When a wheel was last here (ms). */
  private used = -Infinity;
  /** Passes of others' cars over tiles that are not in memory. */
  private readonly missed = new Map<number, Pass[]>();
  private readonly dirty = new Map<number, Patch>();
  private readonly touched = new Map<number, [number, number]>();
  private readonly saved = new Map<number, Saved>();
  private maker: SoilMaker | null = null;
  private worker: Worker | null = null;
  private readonly asked = new Set<number>();
  private readonly ready: Tile[] = [];
  private readonly texels = new Uint16Array(4 * TILE);
  /** Tiles nothing has touched since the worker made them, as their texels. */
  private readonly made = new Map<number, Uint16Array>();

  constructor(data: TrackData, private readonly base: (x: number, z: number) => number) {
    const track = this.track = new Track(data), rows = track.ring * ROWS;
    this.puddles = new PuddleField(track, base, data.ford ? DRY_FROM : -Infinity);
    this.size = rows * NL;
    this.held = new Int32Array(track.ring).fill(-1);
    this.texture = new THREE.DataTexture(null, 1, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.colorSpace = THREE.NoColorSpace;
    if (track.closed) {
      this.texture.image.data = new Uint16Array(4 * this.size);
      this.texture.onUpdate = () => { this.texture.image.data = null; }; // everything goes through `upload`
      this.wake();
    } else {
      Object.assign(this.texture, { isStorageTexture: true }); // three makes it empty and sends nothing, which it would do while driving
      this.texture.needsUpdate = true;
    }
    if (typeof Worker !== 'undefined') {
      this.worker = new Worker(new URL('./soilWorker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = ({ data: tile }: MessageEvent<Tile>) => { this.ready.push(tile); };
      this.worker.onerror = () => { this.worker = null; this.asked.clear(); };
      this.worker.postMessage(data);
    }
  }

  // ---------------------------------------------------------------- the ring

  /** Is there memory for tiles? */
  get awake(): boolean { return this.h.length > 0; }
  /** Somebody else drives here. */
  get driven(): boolean { return performance.now() - this.used < LINGER; }

  private wake(): void {
    for (const k of LAYERS) this[k] = new Float32Array(this.size);
    this.stretch(NL, this.size / NL);
  }

  private stretch(width: number, height: number): void {
    this.texture.dispose();
    Object.assign(this.texture.image, { width, height });
    this.texture.needsUpdate = true;
  }

  /** Once per frame while nobody is near a side road: give its memory back, tile by tile. What wheels changed stays in `saved`. */
  rest(): void {
    if (this.track.closed || this.driven) return;
    for (const t of this.ready) this.asked.delete(t.tile);
    this.ready.length = 0;
    if (!this.awake) return;
    for (let slot = 0; slot < this.held.length; slot++) {
      const t = this.held[slot];
      if (t < 0) continue;
      this.save(t, slot * TILE);
      this.held[slot] = -1;
      this.dirty.delete(t);
      this.made.delete(t);
      for (const f of this.onTile) f(null, t);
      return;
    }
    for (const k of LAYERS) this[k] = NOTHING;
    this.stretch(1, 1);
  }

  has(tile: number): boolean { return this.held[tile % this.track.ring] === tile; }

  /** Have this tile now, whatever it takes. */
  need(tile: number): void {
    const t = this.track.tile(tile);
    if (t >= 0 && t < this.track.tiles && !this.has(t)) this.place((this.maker ??= new SoilMaker(this.track)).make(t));
  }

  /** Tiles from..to (beyond the ends of a lap: numbers go on) are wanted, the ones nearest to `middle` first. Places at most `few`, and returns how many. */
  follow(from: number, to: number, middle: number, few: number): number {
    const { track } = this, wanted: number[] = [];
    for (let t = from; t <= to; t++) if (track.closed || (t >= 0 && t < track.tiles)) wanted.push(t);
    wanted.sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle));
    const all = new Set(wanted.map((t) => track.tile(t)));
    let n = few;
    while (n > 0 && this.ready.length) {
      const tile = this.ready.shift()!;
      this.asked.delete(tile.tile);
      if (this.has(tile.tile) || !all.has(tile.tile)) continue;
      this.place(tile);
      n--;
    }
    for (const w of wanted) {
      const t = track.tile(w);
      if (this.has(t) || this.asked.has(t)) continue;
      if (!this.worker) { this.need(t); return few - n + 1; }
      if (this.asked.size >= 6) break;
      this.asked.add(t);
      this.worker.postMessage(t);
    }
    return few - n;
  }

  private place(tile: Tile): void {
    if (!this.awake) this.wake();
    const slot = tile.tile % this.track.ring, before = this.held[slot], to = slot * TILE;
    if (before >= 0) this.save(before, to);
    for (const k of LAYERS) this[k].set(tile[k], to);
    this.held[slot] = tile.tile;
    const old = this.saved.get(tile.tile);
    if (old) {
      for (let j = 0; j < ROWS; j++) for (let i = 0; i < old.wide; i++) {
        const k = to + j * NL + old.from + i, q = j * old.wide + i;
        this.h[k] = Math.max(this.floor[k], old.h[q] / 20000);
        this.fresh[k] = old.rest[3 * q] / 255;
        this.pack[k] = old.rest[3 * q + 1] / 255;
        this.cover[k] = old.rest[3 * q + 2] / 255;
      }
      this.touched.set(tile.tile, [old.from, old.from + old.wide]);
    }
    this.dirty.delete(before);
    this.made.delete(before);
    if (tile.texels && !old) this.made.set(tile.tile, tile.texels);
    this.dirty.set(tile.tile, { i0: 0, i1: NL, j0: 0, j1: ROWS });
    for (const f of this.onTile) f(tile, before);
    if (this.missed.size) for (let t = tile.tile - 1; t <= tile.tile + 1; t++) this.catchUp(this.track.tile(t));
  }

  /** All rows a pass over this tile may touch are in memory. */
  private whole(t: number): boolean {
    for (let k = -1; k <= 1; k++) if (!this.has(this.track.tile(t + k))) return false;
    return true;
  }

  /** Others have driven here while I was elsewhere. */
  private catchUp(t: number): void {
    const list = this.missed.get(t);
    if (!list || !this.whole(t)) return;
    this.missed.delete(t);
    for (const p of list) this.pass(p);
  }

  private save(tile: number, at: number): void {
    const cols = this.touched.get(tile);
    if (!cols) return;
    const [from, to] = cols, wide = to - from, out: Saved = { from, wide, h: new Int16Array(ROWS * wide), rest: new Uint8Array(3 * ROWS * wide) };
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < wide; i++) {
      const k = at + j * NL + from + i, q = j * wide + i;
      out.h[q] = Math.round(this.h[k] * 20000);
      out.rest[3 * q] = this.fresh[k] * 255 + .5;
      out.rest[3 * q + 1] = this.pack[k] * 255 + .5;
      out.rest[3 * q + 2] = this.cover[k] * 255 + .5;
    }
    this.saved.set(tile, out);
    this.touched.delete(tile);
  }

  /** The changed cells i0..i1 of rows j0..j1, noted per tile. */
  private mark(i0: number, i1: number, j0: number, j1: number): void {
    for (let t = Math.floor(j0 / ROWS); t <= Math.floor((j1 - 1) / ROWS); t++) {
      const tile = this.track.tile(t), a = Math.max(0, j0 - t * ROWS), b = Math.min(ROWS, j1 - t * ROWS), p = this.dirty.get(tile), c = this.touched.get(tile);
      this.dirty.set(tile, p ? { i0: Math.min(p.i0, i0), i1: Math.max(p.i1, i1), j0: Math.min(p.j0, a), j1: Math.max(p.j1, b) } : { i0, i1, j0: a, j1: b });
      this.made.delete(tile);
      this.touched.set(tile, c ? [Math.min(c[0], i0), Math.max(c[1], i1)] : [i0, i1]);
    }
  }

  /** First cell of a row. */
  private rowAt(j: number): number { return this.track.row(j) * NL % this.size; }

  index(s: number, l: number): number {
    return Math.min(NL - 1, Math.max(0, Math.floor((l + HALF) / CELL))) + this.rowAt(Math.floor(s / this.track.step));
  }

  /** Height between the cells. */
  private lift(s: number, l: number): number {
    const u = Math.min(Math.max((l + HALF) / CELL - .5, 0), NL - 1.001), v = s / this.track.step - .5;
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = i + this.rowAt(j), n = i + this.rowAt(j + 1), h = this.h;
    return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[n] * (1 - a) + h[n + 1] * a) * b;
  }

  /** The height a tyre feels: it bridges what is smaller than its contact patch. */
  private felt(s: number, l: number): number {
    const { slabs } = this.track, near = slabs && s > slabs.from - .2 && s < slabs.to + .2 ? slabs : null, lift = (u: number, v: number) => near ? Math.max(this.lift(u, v), near.felt(u, v)) : this.lift(u, v);
    let sum = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) sum += lift(s + a * .12, l + b * .065) * (a && b ? 1 : a || b ? 2 : 4);
    return sum / 16;
  }

  /** Where a wheel is, with the ground around it in memory. */
  private find(x: number, z: number): Spot | null {
    const at = this.track.locate(x, z);
    if (at) {
      const t = Math.floor(at.s / this.track.step / ROWS);
      if (this.track.bare(t)) return null;
      for (let k = -1; k <= 1; k++) this.need(t + k);
      this.used = performance.now();
    }
    return at;
  }

  // ---------------------------------------------------------------- puddles

  /** Places looked at lately: a wheel is never far from where it was a step ago, which saves the search along the whole road. */
  private readonly lately = Array.from({ length: 6 }, () => ({ x: Infinity, z: Infinity, s: 0 }));
  private latest = 0;

  /** Depth of the water (m) at a place while the puddles are this `full` (0..1); undefined = not on this map. */
  water(x: number, z: number, full: number): number | undefined {
    const near = this.lately.find((p) => Math.abs(p.x - x) + Math.abs(p.z - z) < 1.5), { track } = this;
    const at = near ? track.refine(x, z, near.s) : track.locate(x, z);
    if (!at || (!track.closed && track.margin(at.s, at.l) < 0)) return undefined;
    const p = near ?? this.lately[this.latest = (this.latest + 1) % this.lately.length];
    p.x = x;
    p.z = z;
    p.s = at.s;
    const level = this.puddles.at(at.s, at.l) - lowered(full);
    if (level <= NONE || !this.has(track.tile(Math.floor(at.s / track.step / ROWS)))) return 0;
    return Math.max(0, level - Math.max(this.lift(at.s, at.l), track.slabs?.top(at.s, at.l) ?? -1));
  }

  // ---------------------------------------------------------------- the wheels

  private readonly f = {} as Frame;
  private readonly hit: SoilHit = { distance: 0, normal: new THREE.Vector3(), grip: 1, drag: 0, earth: 0, loose: 0, rut: 0, rutX: 0, rutZ: 0 };

  contact(top: THREE.Vector3, down: THREE.Vector3, reach: number): SoilHit | null | undefined {
    if (down.y > -.3) return undefined;
    let t = reach * .7, at: Spot | null = null;
    for (let i = 0; i < 2; i++) {
      const x = top.x + down.x * t, z = top.z + down.z * t;
      at = this.find(x, z);
      if (!at || (!this.track.closed && this.track.margin(at.s, at.l) < 0)) return undefined;
      t += (top.y + down.y * t - this.base(x, z) - this.felt(at.s, at.l)) / -down.y;
    }
    if (t > reach) return null;
    const { s, l } = at!, x = top.x + down.x * t, z = top.z + down.z * t, e = .13, f = this.track.frame(s, this.f);
    const along = (this.felt(s + e, l) - this.felt(s - e, l)) / (2 * e), side = (this.felt(s, l + e) - this.felt(s, l - e)) / (2 * e);
    const bx = (this.base(x + .6, z) - this.base(x - .6, z)) / 1.2, bz = (this.base(x, z + .6) - this.base(x, z - .6)) / 1.2;
    const loose = 1 - this.pack[this.index(s, l)], inside = this.track.weight(s, l), earth = this.track.earth(s);
    this.hit.distance = Math.max(t, .02);
    this.hit.normal.set(-bx - along * f.tx + side * f.tz, 1, -bz - along * f.tz - side * f.tx).normalize();
    const packed = blend(EARTH.gripPackedGravel, EARTH.gripPacked, earth), slippery = blend(EARTH.gripLooseGravel, EARTH.gripLoose, earth);
    this.hit.grip = blend(1, blend(packed, slippery, loose), inside);
    this.hit.drag = loose * blend(EARTH.dragGravel, EARTH.drag, earth) * inside;
    this.hit.earth = earth;
    this.hit.loose = loose * inside;
    this.hit.surface = undefined;
    this.hit.rut = side * inside;
    this.hit.rutX = f.tz;
    this.hit.rutZ = -f.tx;
    if (this.track.slabs && this.track.slabs.felt(s, l) > this.lift(s, l) - .006) { // concrete, a little dusty
      this.hit.surface = 'tarmac';
      this.hit.earth = -1;
      this.hit.grip = .92;
      this.hit.drag = this.hit.rut = this.hit.loose = 0;
    }
    return this.hit;
  }

  /** One physics step of one wheel on (or off) the soil. */
  /** Upward speed a loose slab gives a car this step (m/s). */
  hop(wheels: readonly WheelState[], v: { x: number; z: number }, dt: number): number {
    const { slabs } = this.track;
    let up = 0;
    if (slabs) for (const w of wheels.slice(0, 2)) {
      const at = w.inContact && w.surface === 'tarmac' ? this.find(w.contactPoint.x, w.contactPoint.z) : null;
      if (!at) continue;
      const f = this.track.frame(at.s), along = v.x * f.tx + v.z * f.tz;
      up += slabs.hop(at.s, at.l, along * dt, Math.abs(along)) / 2;
    }
    return up;
  }

  work(i: number, w: WheelState, forward: THREE.Vector3, loadShare: number, dt: number): void {
    const spot = w.inContact ? this.find(w.contactPoint.x, w.contactPoint.z) : null, at = w.surface === 'tarmac' ? null : spot, last = this.last[i], { track } = this;
    if (spot && !at) track.slabs?.press(spot.s, spot.l, w.load);
    if (!at) {
      this.last[i] = null;
      return;
    }
    const f = track.frame(at.s, this.f);
    const hs = forward.x * f.tx + forward.z * f.tz, hl = forward.z * f.tx - forward.x * f.tz, n = Math.hypot(hs, hl) || 1;
    const lat = w.latSlipCms / 100, long = w.longSlipCms / 100, slip = Math.hypot(lat, long);
    const ds = last ? track.way(last.s, at.s) : 0, dl = last ? at.l - last.l : 0, moved = Math.hypot(ds, dl);
    if (!last || moved > 3) {
      this.last[i] = { ...at, odo: 0 };
      return;
    }
    this.pass({ s: last.s, l: last.l, ds, dl, hs: hs / n, hl: hl / n, lat, long, share: loadShare, dt, odo: last.odo });
    if (moved > .02 || slip > 1) this.onWork?.(at.s, at.l, ds, dl, slip);
    this.last[i] = { ...at, odo: (last.odo + moved) % 1e4 };
  }

  /**
   * A wheel of somebody else's car, number `i` from 4 on, stands at x, z and looks along `fx`, `fz`; it slips `lat` to its right and
   * `long` ahead (m/s). Nowhere (Infinity) lifts it off. On ground that is not in memory it is noted, and done when I get there.
   */
  other(i: number, x: number, z: number, fx: number, fz: number, lat: number, long: number, dt: number): void {
    const { track } = this, last = this.last[i] ?? null;
    this.last[i] = null;
    if (!Number.isFinite(x + z)) return;
    const at = (last && track.refine(x, z, last.s)) ?? track.locate(x, z);
    if (!at || (!track.closed && track.margin(at.s, at.l) < 0)) return;
    const t = track.tile(Math.floor(at.s / track.step / ROWS));
    if (track.bare(t) || track.slabs && track.slabs.top(at.s, at.l) > -.02) return;
    const ds = last ? track.way(last.s, at.s) : 0, dl = last ? at.l - last.l : 0, moved = Math.hypot(ds, dl);
    this.last[i] = { ...at, odo: last ? (last.odo + moved) % 1e4 : 0 };
    this.used = performance.now();
    if (!last || moved > 4 || moved < .005 && Math.abs(long) < 1) return;
    const f = track.frame(at.s, this.f), hs = fx * f.tx + fz * f.tz, hl = fz * f.tx - fx * f.tz, n = Math.hypot(hs, hl) || 1;
    const p: Pass = { s: last.s, l: last.l, ds, dl, hs: hs / n, hl: hl / n, lat, long, share: 1, dt, odo: last.odo };
    if (this.whole(t)) {
      this.pass(p);
      this.onWork?.(at.s, at.l, ds, dl, Math.hypot(lat, long));
      return;
    }
    const list = this.missed.get(t) ?? [];
    if (!list.length) this.missed.set(t, list);
    list.push(p);
    if (list.length > KEPT) list.shift();
  }

  private pass({ s, l, ds, dl, hs, hl, lat, long, share: loadShare, dt, odo }: Pass): void {
    const { track } = this, moved = Math.hypot(ds, dl), slip = Math.hypot(lat, long);
    const steps = Math.max(1, Math.ceil(moved / (PATCH * .8))), speed = moved / dt, soft = blend(EARTH.gravel, 1, track.earth(s + ds));
    // share of the contact patch's passage in one of these stamps
    const share = moved / steps / (2 * PATCH);
    const sliding = sat((slip - .8) / (speed * .45 + 2.5)), load = Math.min(1.7, .35 + .65 * loadShare) * (1 + WET.press * this.wet);
    const dig = load * (1 + WET.dig * this.wet) * (EARTH.slide * sliding * share + EARTH.spin * sat((slip - 1) / 6) * dt / steps);
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      this.stamp(s + ds * t, l + dl * t, hs, hl, load * share, dig, soft, sat(Math.abs(lat) / 2) * Math.sign(lat), sat(long / 4), odo + moved * t);
    }
    if (speed < 3) this.sit(s + ds, l + dl, hs, hl, loadShare * soft * soft, dt * (1 - speed / 3));
  }

  /**
   * Press one contact patch into the soil. `roll` settles it, `dig` (m) moves earth: out to the side the
   * tyre slides towards (`push` -1..1, + = the tyre's right) and backwards under wheelspin (`spin` 0..1).
   */
  private stamp(s: number, l: number, hs: number, hl: number, roll: number, dig: number, soft: number, push: number, spin: number, odo: number): void {
    const { h, fresh, pack, cover, floor } = this, { step } = this.track;
    const wide = SPREAD * Math.abs(hs) + REACH * Math.abs(hl), far = SPREAD * Math.abs(hl) + REACH * Math.abs(hs);
    const i0 = Math.max(1, Math.floor((l + HALF - wide) / CELL)), i1 = Math.min(NL - 2, Math.ceil((l + HALF + wide) / CELL));
    const j0 = Math.floor((s - far) / step), j1 = Math.ceil((s + far) / step);
    if (i0 >= i1 || (!this.track.closed && (j0 < 1 || j1 > this.track.ns - 2))) return;
    const slip = sat(dig / (EARTH.slide * .25));
    let volume = 0, room = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0, row = this.rowAt(j); i <= i1; i++) {
      const k = i + row, ds = (j + .5) * step - s, dl = (i + .5) * CELL - HALF - l;
      const along = ds * hs + dl * hl, across = dl * hs - ds * hl, side = Math.abs(across);
      if (side > SPREAD || along > .2) continue;
      if (side < TYRE_HALF && Math.abs(along) < PATCH) {
        const w = (1 - (side / TYRE_HALF) ** 4) * (1 - (along / PATCH) ** 2);
        // the lugs print a chevron that stays put on the ground while the patch rolls over it
        const lug = .5 + .5 * Math.sin((odo + along) * 48 + side * 26);
        const crumble = .5 + hash(k) , left = Math.max(0, h[k] - floor[k]);
        const give = sat(left / EARTH.depth * 1.5);
        const settle = roll * EARTH.roll * soft * (1.15 - pack[k]) * (.35 + 1.3 * lug) * w * give, gouge = dig * soft * crumble * w * give;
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
      for (let j = j0; j <= j1; j++) for (let i = i0, row = this.rowAt(j); i <= i1; i++) {
        const k = i + row, ds = (j + .5) * step - s, dl = (i + .5) * CELL - HALF - l;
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
    this.mark(i0, i1 + 1, j0, j1 + 1);
  }

  /** A wheel at rest sinks in until the earth under it is packed hard; some of the earth rises beside the tyre. */
  private sit(s: number, l: number, hs: number, hl: number, load: number, dt: number): void {
    const { h, pack, cover, floor } = this, { step } = this.track, LONG = .18, reach = SPREAD + .02;
    const i0 = Math.max(1, Math.floor((l + HALF - reach) / CELL)), i1 = Math.min(NL - 2, Math.ceil((l + HALF + reach) / CELL)), j0 = Math.floor((s - reach) / step), j1 = Math.ceil((s + reach) / step);
    if (i0 >= i1 || (!this.track.closed && (j0 < 1 || j1 > this.track.ns - 2))) return;
    const share = 1 - Math.exp(-dt / EARTH.sinkTime);
    let volume = 0, most = 0;
    const each = (f: (k: number, along: number, side: number) => void) => {
      for (let j = j0; j <= j1; j++) for (let i = i0, row = this.rowAt(j); i <= i1; i++) {
        const ds = (j + .5) * step - s, dl = (i + .5) * CELL - HALF - l;
        f(i + row, Math.abs(ds * hs + dl * hl), Math.abs(dl * hs - ds * hl));
      }
    };
    each((k, along, side) => {
      if (side >= TYRE_HALF + .02 || along >= LONG) return;
      const give = (1 - pack[k]) * share * (1 - (along / LONG) ** 2), d = Math.min(Math.max(0, h[k] - floor[k]), EARTH.sink * (1 + WET.press * this.wet) * Math.min(1.5, load) * give);
      h[k] -= d;
      pack[k] += give;
      cover[k] *= 1 - give;
      volume += d;
      most = Math.max(most, d);
    });
    if (most < 1e-6) return;
    const rim = (along: number, side: number) => side > TYRE_HALF + .02 && side < SPREAD && along < LONG ? (SPREAD - side) * (1 - along / LONG) : 0;
    let room = 0;
    each((_, along, side) => { room += rim(along, side); });
    each((k, along, side) => { h[k] += volume * .4 * rim(along, side) / room * sat(-floor[k] / .05); });
    this.mark(i0, i1 + 1, j0, j1 + 1);
  }

  private throwAt(along: number, side: number, across: number, push: number, spin: number): number {
    const ridge = side > SPREAD ? 0 : 1 - Math.abs(side - .155) / .085;
    const beside = ridge > 0 && Math.abs(along) < .2 ? ridge * (1 - Math.abs(along) / .2) * (1 + .9 * push * Math.sign(across)) : 0;
    const back = spin > 0 && along < -PATCH && side < .16 ? spin * 1.6 * (1 - side / .16) * (1 - sat((-along - PATCH) / .24)) : 0;
    return beside + back;
  }

  /** Loose earth slides off slopes that are too steep. */
  private settle(i0: number, i1: number, j0: number, j1: number): void {
    const { h, floor } = this, hold = EARTH.repose * CELL;
    for (let j = j0; j < j1; j++) for (let i = i0, a = this.rowAt(j), b = this.rowAt(j + 1); i < i1; i++) {
      const k = i + a;
      for (const q of [k + 1, i + b]) {
        const d = h[k] - h[q], over = Math.abs(d) - hold;
        if (over <= 0) continue;
        const m = Math.sign(d) * over * .3;
        h[k] = Math.max(floor[k], h[k] - m);
        h[q] = Math.max(floor[q], h[q] + m);
      }
    }
  }

  // ---------------------------------------------------------------- to the GPU

  /** Send the cells that changed since the last frame. */
  upload(renderer: THREE.Renderer): void {
    if (!this.dirty.size) return;
    const write = textureWriter(renderer, this.texture), out = this.texels;
    for (const [tile, { i0, i1, j0, j1 }] of this.dirty) if (this.has(tile)) {
      const first = tile % this.track.ring * ROWS, wide = i1 - i0, made = this.made.get(tile);
      if (!made) for (let j = j0; j < j1; j++) encode(out.subarray(4 * (j - j0) * wide), this, (first + j) * NL + i0, wide, toHalf);
      write(made ?? out, i0, first + j0, wide, j1 - j0);
    }
    this.made.clear();
    this.dirty.clear();
  }
}

/** Several maps as one ground for the wheels. Where two meet, the first one counts. */
export class Soils implements SoilContact {
  /** What grows beside the roads gets run over too. */
  grass: Trodden | null = null;

  constructor(readonly maps: Soil[]) {}

  set wet(share: number) { for (const m of this.maps) m.wet = share; }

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

  /** See Soil.other. */
  other(i: number, x: number, z: number, fx: number, fz: number, lat: number, long: number, dt: number): void {
    for (const m of this.maps) m.other(i, x, z, fx, fz, lat, long, dt);
    this.grass?.wheel(i, x, z, long);
  }

  /** Depth of a puddle (m), see puddles.ts. */
  water(x: number, z: number, full: number): number {
    if (full > 0) for (const m of this.maps) {
      const deep = m.water(x, z, full);
      if (deep !== undefined) return deep;
    }
    return 0;
  }

  upload(renderer: THREE.Renderer): void {
    for (const m of this.maps) m.upload(renderer);
  }
}
