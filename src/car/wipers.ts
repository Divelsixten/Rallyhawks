// The windscreen wipers and what they do to the dirt. Each blade has a map of its own over the part of the glass it
// sweeps: across runs its swing, up the distance from its axle, so a blade is always one column and works on just the
// columns it crosses. It takes dust and mud along, smears what is only damp, pushes the rest before it and leaves it
// where it turns back and beyond its tip. Everything that lands on the glass afterwards fills the maps up again.
// While nothing has been wiped the maps are not used at all (`wipeU.live`), and idle wipers cost nothing.
import * as THREE from 'three/webgpu';
import { attribute, float, positionLocal, smoothstep, texture, varying, vec3 } from 'three/tsl';
import { uniform } from '../look/shared';
import { mulberry32 } from '../world/relief';
import { U } from '../look/uniforms';
import type { N, V2, V3 } from '../world/vegetation';
import { Cutout } from './cutout';
import type { Coat } from './dirt';
import { onShape, SHAPE } from './shape';

const DEG = Math.PI / 180;
/**
 * A blade, in metres on the glass (u to the right from the middle, v up from the lower edge): its axle, how far from it
 * the rubber begins and ends, and its swing. The rubber passes `off` beside the axle and lies at `lie` when parked.
 */
export interface Blade { u: number; v: number; from: number; to: number; off: number; lie: number; swing: number }
/** The driver's blade and the other one. */
export let BLADES: readonly [Blade, Blade];
onShape((s) => { BLADES = s.blades; });
/** Size of a blade's map, and how much glass it covers beyond the swing (rad) and beyond both ends of the rubber (m). */
export const COLS = 96, ROWS = 64, MORE = 4.5 * DEG, INNER = .012, OUTER = .03;

export const spanOf = (b: Blade) => ({ turn: b.swing + 2 * MORE, low: b.from - INNER, long: b.to - b.from + INNER + OUTER });
/** The swing at which the blade lies over this spot, and the spot's distance from the axle. */
export function polar(b: Blade, u: number, v: number): { swing: number; far: number } {
  const x = u - b.u, y = v - b.v, far = Math.hypot(x, y);
  return { far, swing: Math.atan2(y, x) - b.lie - Math.asin(Math.min(1, b.off / Math.max(far, b.off))) };
}
/** The other way round. */
export function spot(b: Blade, swing: number, far: number): { u: number; v: number } {
  const a = swing + b.lie + Math.asin(Math.min(1, b.off / far));
  return { u: b.u + far * Math.cos(a), v: b.v + far * Math.sin(a) };
}

const sat = (v: number) => Math.min(Math.max(v, 0), 1), mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** What comes onto the glass: how fast each coat fills up (1/s), and how hard water washes it. */
export interface Arrival { dust: number; mud: number; wet: number; wash: number }

/** The maps. Mud goes up to 2: from 1 on it lies as a ridge. `smear` is a thin film of it that the rubber has spread. */
export class Film {
  readonly dust = new Float32Array(2 * COLS * ROWS);
  readonly mud = new Float32Array(2 * COLS * ROWS);
  readonly smear = new Float32Array(2 * COLS * ROWS);
  readonly wet = new Float32Array(2 * COLS * ROWS);
  readonly px = new Uint8Array(2 * COLS * ROWS * 4);
  live = false;
  /** The picture has changed since it was last sent. */
  changed = false;
  /** What each part of a blade pushes along. */
  private readonly load = [0, 1].map(() => ({ mud: new Float32Array(ROWS), wet: new Float32Array(ROWS) }));
  private readonly rows: { first: number; last: number }[];
  /** Nicks in the rubber: here it lets dirt through. */
  private readonly nicks: Float32Array[];
  private readonly places: { u: number; v: number }[] = [];

  constructor(random: () => number = mulberry32(77)) {
    this.rows = BLADES.map((b) => {
      const { low, long } = spanOf(b), row = (r: number) => Math.round((r - low) / long * ROWS - .5);
      return { first: row(b.from), last: row(b.to) };
    });
    this.nicks = BLADES.map(() => Float32Array.from({ length: ROWS }, () => random() < .14 ? .25 + .6 * random() : .06 * random()));
    BLADES.forEach((b) => {
      const s = spanOf(b);
      for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) this.places.push(spot(b, (c + .5) / COLS * s.turn - MORE, s.low + (r + .5) / ROWS * s.long));
    });
  }

  private start(g: Coat): void {
    this.live = true;
    this.dust.fill(g.dust);
    this.mud.fill(g.mud);
    this.wet.fill(g.wet);
    this.smear.fill(0);
    for (const l of this.load) { l.mud.fill(0); l.wet.fill(0); }
    for (let k = 0; k < 2; k++) this.show(k, 0, COLS - 1);
  }

  /** The glass is as clean or dirty as the rest again (a new windscreen). */
  forget(): void { this.live = false; }

  static column(b: Blade, swing: number): number { return (swing + MORE) / (b.swing + 2 * MORE) * COLS - .5; }

  /** One blade moves from one swing angle to another. */
  sweep(k: 0 | 1, from: number, to: number, g: Coat): void {
    if (!this.live) this.start(g);
    const a = Film.column(BLADES[k], from), b = Film.column(BLADES[k], to), way = Math.sign(b - a);
    if (!way) return;
    // a column is wiped when the blade crosses its middle
    for (let c = way > 0 ? Math.floor(a) + 1 : Math.ceil(a) - 1; way > 0 ? c <= b : c >= b; c += way) if (c >= 0 && c < COLS) this.wipe(k, c);
  }

  private wipe(k: number, c: number): void {
    const { dust, mud, smear, wet } = this, load = this.load[k], { first, last } = this.rows[k], nicks = this.nicks[k], base = k * COLS * ROWS + c;
    for (let r = first; r <= last; r++) {
      const i = base + r * COLS, grip = 1 - nicks[r], water = sat(wet[i] * .9 + load.wet[r] * .5), soak = Math.sqrt(water);
      // dried mud holds on, soaked mud slides off
      const taken = mud[i] * mix(.3, .93, soak) * grip, fine = dust[i] * mix(.72, .96, soak) * grip;
      mud[i] -= taken;
      dust[i] -= fine;
      load.mud[r] += taken + fine * .25;
      // damp is the worst: it neither rubs off nor runs off
      const damp = sat(water * 7) * (1 - .82 * sat(water * 1.5 - .25)), spread = sat(load.mud[r] * .9) * (.06 + .5 * damp);
      smear[i] = sat(smear[i] * mix(.86, .42, soak) * mix(1, grip, .4) + spread * mix(.6, 1, grip));
      const left = wet[i] * (.05 + .35 * nicks[r]);
      load.wet[r] += wet[i] - left;
      wet[i] = left;
      // the heap gives way towards the tip, and what is too much slips through under the rubber
      const slide = load.mud[r] * .035, run = load.wet[r] * .06;
      load.mud[r] -= slide;
      load.wet[r] -= run;
      if (r < last) { load.mud[r + 1] += slide; load.wet[r + 1] += run; } else for (let q = last + 1; q < ROWS; q++) {
        const far = 1 - (q - last) / (ROWS - last);
        mud[base + q * COLS] = Math.min(1.9, mud[base + q * COLS] + slide * far * .9);
        wet[base + q * COLS] = Math.min(1, wet[base + q * COLS] + run * far * .6);
      }
      if (load.mud[r] > 1.6) { mud[i] += (load.mud[r] - 1.6) * .5 * (1 - soak); load.mud[r] = 1.6; }
      load.wet[r] = Math.min(load.wet[r], 1.5);
    }
    this.show(k, c, c);
  }

  /** The blade turns back: what it has pushed along stays there. `way`: + = it was on its way up. */
  turn(k: 0 | 1, swing: number, way: number): void {
    if (!this.live) return;
    const load = this.load[k], { first, last } = this.rows[k], c0 = Math.round(Film.column(BLADES[k], swing)), base = k * COLS * ROWS;
    for (let r = first; r <= last; r++) {
      for (let n = 1; n <= 3; n++) {
        const c = c0 + way * n;
        if (c < 0 || c >= COLS) continue;
        const i = base + c + r * COLS, part = [.62, .3, .08][n - 1];
        this.mud[i] = Math.min(1.9, this.mud[i] + load.mud[r] * part * 1.3);
        this.wet[i] = Math.min(1, this.wet[i] + load.wet[r] * part * .8);
      }
      load.mud[r] *= .12;
      load.wet[r] *= .25;
    }
    this.show(k, Math.max(0, Math.min(c0, c0 + way * 3)), Math.min(COLS - 1, Math.max(c0, c0 + way * 3)));
  }

  /** What falls on the glass, dries (1/s) and is washed off, for `dt` seconds. The same rules as for the whole window (dirt.ts). */
  weather(dt: number, a: Arrival, dry: number): void {
    if (!this.live) return;
    const { dust, mud, smear, wet } = this, fd = 1 - Math.exp(-a.dust * dt), fm = 1 - Math.exp(-a.mud * dt), fw = 1 - Math.exp(-a.wet * dt), wash = Math.exp(-.75 * a.wash * dt), dries = Math.exp(-dry * dt);
    for (let i = 0; i < dust.length; i++) {
      dust[i] = (dust[i] + (1 - dust[i]) * fd) * wash;
      mud[i] = (mud[i] < 1 ? mud[i] + (1 - mud[i]) * fm : mud[i]) * wash;
      // a thin sheet of water is gone at once, drops stay longer
      wet[i] = (wet[i] + (1 - wet[i]) * fw) * (wet[i] < .12 ? dries * dries * dries : dries);
      smear[i] *= wash;
    }
    for (let k = 0; k < 2; k++) this.show(k, 0, COLS - 1);
  }

  /** The washer's jets hit the glass: `strength` 0..1. */
  spray(dt: number, strength: number, g: Coat): void {
    if (!this.live) this.start(g);
    const { places, wet, mud, smear, dust } = this;
    for (let i = 0; i < places.length; i++) {
      const { u, v } = places[i], x = (Math.abs(u) - .31) / .2, y = (v - SHAPE.jets.to) / .13, hit = Math.max(0, 1 - x * x - y * y), runs = v < SHAPE.jets.to ? Math.max(0, 1 - x * x * 1.6) * .55 : 0, much = Math.max(hit, runs) * strength;
      if (!much) continue;
      wet[i] = Math.min(1, wet[i] + much * 3.2 * dt);
      const off = Math.exp(-much * .9 * dt);
      mud[i] *= off;
      dust[i] *= off;
      smear[i] *= off;
    }
    for (let k = 0; k < 2; k++) this.show(k, 0, COLS - 1);
  }

  private show(k: number, from: number, to: number): void {
    const { px } = this, put = (i: number, v: number) => {
      const b = Math.round(255 * sat(v));
      if (px[i] !== b) { px[i] = b; this.changed = true; }
    };
    for (let r = 0; r < ROWS; r++) for (let c = from; c <= to; c++) {
      const i = k * COLS * ROWS + r * COLS + c;
      put(4 * i, this.dust[i]);
      put(4 * i + 1, this.mud[i] / 2);
      put(4 * i + 2, this.smear[i]);
      put(4 * i + 3, this.wet[i]);
    }
  }

  /** What the driver looks through, on average. */
  sight(g: Coat): { dust: number; mud: number; smear: number; wet: number } {
    if (!this.live) return { dust: g.dust, mud: g.mud, smear: 0, wet: g.wet };
    const out = { dust: 0, mud: 0, smear: 0, wet: 0 };
    let n = 0;
    for (let r = 4; r < 44; r += 3) for (let c = 14; c < COLS - 12; c += 3, n++) {
      const i = r * COLS + c;
      out.dust += this.dust[i];
      out.mud += Math.min(1, this.mud[i]);
      out.smear += this.smear[i];
      out.wet += this.wet[i];
    }
    for (const q of Object.keys(out) as (keyof typeof out)[]) out[q] /= n;
    return out;
  }
}

export type WiperMode = 'auto' | 'off' | 'interval' | 'slow' | 'fast';
export const MODES: readonly WiperMode[] = ['auto', 'off', 'interval', 'slow', 'fast'];
/** Strokes there and back per minute, and the pause of the interval (s). */
const PACE = { slow: 45, fast: 65 }, PAUSE = 3.5;
/** How long the jets run at one press, or when the driver cleans the screen himself (s). */
const SQUIRT = .9;

export interface WiperEvents {
  /** The blades turned back at the top (`up`) or came home; `dry` 0..1 makes them squeal. */
  turn?(up: boolean, dry: number): void;
  washer?(on: boolean): void;
}

/** When they wipe, and where the blades are. Nobody has to care: in `auto` the driver does it. */
export class Wipers {
  readonly film = new Film();
  mode: WiperMode = 'auto';
  /** 0 parked .. 1 turning back, of the whole swing. */
  swing = 0;
  /** The jets, 0..1. */
  jet = 0;
  on: WiperEvents = {};
  /** How hard it rains on the windscreen, 0..1: the driver does not wait until he sees nothing. */
  rain = 0;
  /** What they do now. */
  pace: 'off' | 'interval' | 'slow' | 'fast' = 'off';
  /** Of one stroke there and back, 0..1. */
  private phase = 0;
  private rest = 0;
  private squirt = 0;
  private after = 0;
  private look = 0;
  private calm = 0;
  private wait = 0;
  private held = false;

  /** The windscreen is gone: there is nothing to wipe. */
  bare = false;

  get moving(): boolean { return this.phase > 0; }

  next(): WiperMode {
    this.mode = MODES[(MODES.indexOf(this.mode) + 1) % MODES.length];
    this.look = this.rest = 0;
    return this.mode;
  }

  /** Water on the screen, and a few strokes after it. `held`: as long as the switch is pressed. */
  wash(held?: boolean): void {
    this.held = !!held;
    if (held !== false) this.squirt = Math.max(this.squirt, SQUIRT);
  }

  step(dt: number, glass: Coat, arrival: Arrival, dry: number): void {
    const { film } = this;
    if (this.bare) {
      // they come home and rest
      this.pace = 'off';
      this.jet = this.squirt = this.after = 0;
      if (this.phase > 0) this.move(dt, glass);
      return;
    }
    this.look -= dt;
    this.calm -= dt;
    if (this.look <= 0) {
      this.look = .25;
      const s = film.sight(glass);
      if (this.mode !== 'auto') this.pace = this.mode;
      else {
        const busy = this.pace !== 'off';
        this.pace = this.rain > .03 ? this.rain > .75 ? 'fast' : this.rain > .2 ? 'slow' : 'interval' : s.wet > .5 || arrival.wet > 1.5 ? 'fast' : s.wet > (busy ? .05 : .12) ? 'slow' : 'off';
        if (!this.squirt && this.calm <= 0 && this.rain < .2 && s.wet < .2 && (s.dust > .42 || s.mud > .17 || s.smear > .3)) { this.wash(); this.calm = 9; }
      }
      if (this.pace === 'off' && this.after > 0) this.pace = 'slow';
    }
    // the jets, and the strokes that follow them
    if (this.squirt > 0) {
      const was = this.jet;
      this.squirt = this.held ? SQUIRT : Math.max(0, this.squirt - dt);
      this.jet = Math.min(1, this.jet + dt * 9);
      if (!was) this.on.washer?.(true);
      this.after = 4.2;
      film.spray(dt, this.jet, glass);
    } else if (this.jet > 0) {
      this.jet = Math.max(0, this.jet - dt * 7);
      if (!this.jet) this.on.washer?.(false);
    } else this.after = Math.max(0, this.after - dt);

    this.rest -= dt;
    if (this.phase > 0 || (this.pace !== 'off' && this.rest <= 0)) this.move(dt, glass);

    // what lands on the glass meanwhile; a slow business, so a few times a second will do
    this.wait += dt;
    if (!film.live) this.wait = 0;
    else if (this.wait > (this.phase > 0 || arrival.wash || this.jet ? .05 : .25)) {
      film.weather(this.wait, arrival, dry);
      this.wait = 0;
    }
  }

  private move(dt: number, glass: Coat): void {
    const was = this.phase, pace = PACE[this.pace === 'fast' ? 'fast' : 'slow'], to = Math.min(1, was + Math.min(dt, .25) * pace / 60);
    for (const [from, end] of was < .5 && to > .5 ? [[was, .5], [.5, to]] : [[was, to]]) {
      const a = Wipers.at(from), b = Wipers.at(end);
      for (const k of [0, 1] as const) this.film.sweep(k, a * BLADES[k].swing, b * BLADES[k].swing, glass);
      const top = from < .5 && end >= .5;
      if (!top && end < 1) continue;
      for (const k of [0, 1] as const) this.film.turn(k, top ? BLADES[k].swing : 0, top ? 1 : -1);
      this.on.turn?.(top, 1 - sat(this.film.sight(glass).wet * 6));
    }
    this.phase = to;
    this.swing = Wipers.at(to);
    if (to < 1) return;
    // home: pause, stop, or go on without a break
    this.phase = this.pace === 'slow' || this.pace === 'fast' ? 1e-6 : 0;
    if (this.pace === 'interval') this.rest = PAUSE;
  }

  /** The crank turns evenly, so the blades slow down at both ends. */
  static at(phase: number): number { return .5 - .5 * Math.cos(2 * Math.PI * phase); }

  repair(): void {
    this.bare = false;
    this.film.forget();
    this.squirt = this.after = this.calm = 0;
  }
}

// ------------------------------------------------------------------ on the graphics card
const picture = new THREE.DataTexture(new Uint8Array(2 * COLS * ROWS * 4), COLS, 2 * ROWS);
picture.magFilter = picture.minFilter = THREE.LinearFilter;
picture.needsUpdate = true;
/** `live`: 0 as long as nothing was wiped; `at`: where both blades are (rad). */
export const wipeU = { film: picture, live: uniform(0), at: uniform(new THREE.Vector2()) };
export const filmAt = (uv: THREE.Node<'vec2'>) => texture(picture, uv);

/** Hand the maps to the shader (windscreen.ts). Sends only what has changed. */
export function showFilm(w: Wipers): void {
  wipeU.live.value = w.film.live ? 1 : 0;
  wipeU.at.value.set(w.swing * BLADES[0].swing, w.swing * BLADES[1].swing);
  if (!w.film.live || !w.film.changed) return;
  w.film.changed = false;
  (picture.image.data as Uint8Array).set(w.film.px);
  picture.needsUpdate = true;
}

// ------------------------------------------------------------------ the arms
/** The plane `u` and `v` are measured in: its lower middle, the way up along the glass and out of it (car coordinates). */
const LOW = new THREE.Vector3(), UP = new THREE.Vector3(), OUT = new THREE.Vector3();
onShape(({ screen: { low, up } }) => { LOW.set(...low); UP.set(...up); OUT.set(up[1], -up[0], 0); });

/** How far the real glass stands out of that plane. Beyond its edges it goes on straight. */
function bulge(glass: THREE.Mesh): (u: number, v: number) => number {
  const at = glass.geometry.getAttribute('position'), index = glass.geometry.index!, p = new THREE.Vector3(), list: number[][] = [];
  for (let t = 0; t < index.count; t += 3) {
    const c: number[] = [], mid = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      p.fromBufferAttribute(at, index.getX(t + k)).applyMatrix4(glass.matrixWorld);
      p.toArray().forEach((v, i) => { mid[i] += v / 3; });
      c.push(p.sub(LOW).z, p.dot(UP), p.dot(OUT));
    }
    if (SHAPE.pane(mid[0], mid[1], mid[2]) !== 'windscreen') continue;
    // only the windscreen lies near this plane
    if (Math.max(Math.abs(c[2]), Math.abs(c[5]), Math.abs(c[8])) > SHAPE.screen.deep || Math.min(c[1], c[4], c[7]) < -.02 || Math.max(c[1], c[4], c[7]) > .7) continue;
    const area = (c[3] - c[0]) * (c[7] - c[1]) - (c[6] - c[0]) * (c[4] - c[1]);
    if (Math.abs(area) > 1e-6) list.push([...c, area]);
  }
  return (u, v) => {
    let best = -Infinity, h = 0;
    for (const c of list) {
      const a = ((c[3] - u) * (c[7] - v) - (c[6] - u) * (c[4] - v)) / c[9], b = ((c[6] - u) * (c[1] - v) - (c[0] - u) * (c[7] - v)) / c[9], e = 1 - a - b, inner = Math.min(a, b, e);
      if (inner > best) { best = inner; h = a * c[2] + b * c[5] + e * c[8]; if (inner >= 0) break; }
    }
    return h;
  };
}

export interface Loose { /** Least and greatest x, y and z in the car's coordinates (m). */ box: [number, number, number, number, number, number] }
/** The separate pieces a mesh consists of: which one each corner belongs to, and where it is. */
export function loose(mesh: THREE.Mesh): { of: (corner: number) => Loose; whole: Uint32Array } {
  const at = mesh.geometry.getAttribute('position'), { whole } = Cutout.of(mesh.geometry), p = new THREE.Vector3(), ids = new Map<string, number>(), up: number[] = [], own = new Int32Array(at.count), list: Loose[] = [];
  const top = (i: number): number => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < at.count; i++) {
    p.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld);
    const key = `${Math.round(p.x * 2000)},${Math.round(p.y * 2000)},${Math.round(p.z * 2000)}`;
    let id = ids.get(key);
    if (id === undefined) { ids.set(key, (id = up.length)); up.push(id); list.push({ box: [p.x, p.x, p.y, p.y, p.z, p.z] }); }
    own[i] = id;
  }
  for (let t = 0; t < whole.length; t += 3) for (const k of [1, 2]) {
    const a = top(own[whole[t]]), b = top(own[whole[t + k]]);
    if (a === b) continue;
    up[b] = a;
    for (let q = 0; q < 6; q += 2) { list[a].box[q] = Math.min(list[a].box[q], list[b].box[q]); list[a].box[q + 1] = Math.max(list[a].box[q + 1], list[b].box[q + 1]); }
  }
  return { of: (i) => list[top(own[i])], whole };
}

/** Which triangles belong to which wiper: 0 none, 1 the driver's, 2 the other one. */
function findWipers(mesh: THREE.Mesh): Uint8Array {
  const { of, whole } = loose(mesh), out = new Uint8Array(whole.length / 3), { box: [a0, a1, b0, b1], first } = SHAPE.wipers;
  for (let t = 0; t < out.length; t++) {
    const [x0, x1, y0, y1, z0, z1] = of(whole[3 * t]).box;
    if (x0 > a0 && x1 < a1 && y0 > b0 && y1 < b1) out[t] = first((x0 + x1) / 2, (z0 + z1) / 2) ? 1 : 2;
  }
  return out;
}

const STEPS = 24;
/** Both wipers as parts that swing, resting on the curved glass all the way. They share the car's own buffers and material. */
export class WiperArms {
  readonly root = new THREE.Group();
  private readonly arms: { pivot: THREE.Object3D; turns: THREE.Quaternion[]; places: THREE.Vector3[] }[] = [];
  private shown = -1;

  /** `outer` and `glass` must stand in the car's own coordinates. */
  constructor(outer: THREE.Mesh, glass: THREE.Mesh) {
    outer.updateWorldMatrix(true, false);
    glass.updateWorldMatrix(true, false);
    const height = bulge(glass), which = findWipers(outer), cut = Cutout.of(outer.geometry);
    const point = (u: number, v: number) => new THREE.Vector3(0, 0, u).add(LOW).addScaledVector(UP, v).addScaledVector(OUT, height(u, v));
    if (!outer.geometry.boundingSphere) outer.geometry.computeBoundingSphere();
    BLADES.forEach((b, k) => {
      cut.mark(`wiper${k}`, (_a, _b, _c, t) => which[t] === k + 1);
      const g = new THREE.BufferGeometry();
      for (const [name, a] of Object.entries(outer.geometry.attributes)) g.setAttribute(name, a);
      g.setIndex(new THREE.BufferAttribute(cut.take(`wiper${k}`), 1));
      g.boundingSphere = outer.geometry.boundingSphere!.clone();
      const frames = Array.from({ length: STEPS + 1 }, (_, i) => {
        // lay the rubber on the glass: both ends touch, and it stands upright on what lies between them
        const s = i / STEPS * b.swing, [p, m, q] = [b.from, (b.from + b.to) / 2, b.to].map((r) => { const e = spot(b, s, r); return { ...e, p: point(e.u, e.v) }; });
        const along = q.p.clone().sub(p.p).normalize(), e = .05, n = point(m.u + e, m.v).sub(point(m.u - e, m.v)).cross(point(m.u, m.v + e).sub(point(m.u, m.v - e)));
        if (n.dot(OUT) < 0) n.negate();
        n.addScaledVector(along, -n.dot(along)).normalize();
        // it must not cut through where the glass bulges
        const sag = Math.max(0, m.p.clone().sub(p.p).dot(n));
        return new THREE.Matrix4().makeBasis(along, n, along.clone().cross(n)).setPosition(p.p.clone().addScaledVector(n, sag * .5));
      });
      const home = frames[0].clone().invert(), pivot = new THREE.Group(), mesh = new THREE.Mesh(g, outer.material), no = new THREE.Vector3();
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(home).multiply(outer.matrixWorld);
      mesh.castShadow = outer.castShadow;
      mesh.receiveShadow = outer.receiveShadow;
      mesh.layers.mask = outer.layers.mask;
      mesh.name = `wiper${k}`;
      pivot.add(mesh);
      this.root.add(pivot);
      const turns: THREE.Quaternion[] = [], places: THREE.Vector3[] = [];
      for (const f of frames) {
        const t = new THREE.Quaternion(), o = new THREE.Vector3();
        f.decompose(o, t, no);
        turns.push(t);
        places.push(o);
      }
      this.arms.push({ pivot, turns, places });
      cut.hide(`wiper${k}`, true);
    });
    this.pose(0);
  }

  /** `swing` 0..1. */
  pose(swing: number): void {
    if (swing === this.shown) return;
    this.shown = swing;
    const f = Math.min(swing, 1) * STEPS, i = Math.min(Math.floor(f), STEPS - 1);
    for (const { pivot, turns, places } of this.arms) {
      pivot.quaternion.slerpQuaternions(turns[i], turns[i + 1], f - i);
      pivot.position.lerpVectors(places[i], places[i + 1], f - i);
    }
  }
}

/** The washer's water on its way from the nozzles on the bonnet to the glass: thin arcs, hidden unless they spray. */
export class Jets {
  readonly mesh: THREE.Mesh;
  private readonly strength = uniform(0);
  private readonly flow = uniform(0);

  constructor() {
    const pos: number[] = [], along: number[] = [], index: number[] = [], PARTS = 12, { from: [x, y, z], to: high } = SHAPE.jets;
    for (const side of [-1, 1]) for (const fan of [-1, 1]) for (const across of [0, 1]) {
      const from = new THREE.Vector3(x, y, side * z), to = new THREE.Vector3(0, 0, side * .31 + fan * .085).add(LOW).addScaledVector(UP, high + fan * side * .03).addScaledVector(OUT, .03);
      for (let i = 0; i <= PARTS; i++) {
        const t = i / PARTS, p = from.clone().lerp(to, t), w = .0015 + .011 * t * t, n = pos.length / 3;
        p.y += .2 * t * (1 - t);
        for (const s of [-1, 1]) { pos.push(p.x, p.y + (across ? s * w : 0), p.z + (across ? 0 : s * w)); along.push(s, t); }
        if (i) index.push(n - 2, n - 1, n, n - 1, n + 1, n);
      }
    }
    const g = new THREE.BufferGeometry(), mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 2));
    g.setIndex(index);
    const q = varying(attribute('aAlong', 'vec2')) as unknown as V2, at = varying((positionLocal as unknown as V3).z) as unknown as N, t = q.y as unknown as N;
    // it breaks up into drops on the way
    const beads = t.mul(34).sub(this.flow as unknown as N).add(at.mul(40)).sin().mul(.5).add(.5) as unknown as N, whole = smoothstep(.9, .2, t);
    mat.colorNode = (U.skyColor as unknown as V3).mul(1.7).add(vec3(.12));
    mat.opacityNode = (q.x.abs().oneMinus() as unknown as N).mul(whole.mul(.5).add(beads.mul(float(1).sub(whole.mul(.6))).mul(.6))).mul(this.strength as unknown as N);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'washer-jets';
    this.mesh.renderOrder = 5;
    this.mesh.visible = false;
    g.computeBoundingSphere();
  }

  show(jet: number, dt: number): void {
    this.mesh.visible = jet > 0;
    if (!jet) return;
    this.strength.value = jet;
    this.flow.value = (this.flow.value + dt * 70) % (2 * Math.PI);
  }
}
