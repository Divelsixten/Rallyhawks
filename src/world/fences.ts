// Fences in 2 m panels, and the gates between them. One rule for all: what the car touches goes to pieces, however fast it
// is, takes a little speed, and stands again once the car is far away. So no panel needs a collider.
//
// It breaks like wood: rails snap where the car goes through, the stretch in front of it is pushed over in lumps of pales
// and rail, single pales come off, what stays on its post leans and sags, and the next panels are pulled askew. A board
// snaps long before it is as fast as the car, so nothing sails off. Lumps are rigid bodies with their real weight; once
// they lie still they cost nothing.
import * as THREE from 'three/webgpu';
import { events } from '../game/events';
import { CABIN, HULL, keepOutside } from '../look/carSpace';
import type { Vehicle } from '../sim/vehicle';
import type { Breaks, Broken } from './broken';
import { Mesher, PAINT, TIN, WOOD, type Rgb } from './mesher';
import { mulberry32, noise } from './relief';
import { Copies, forCopies } from '../look/instances';
import { villageMaterial } from './villageLook';
import { arrow, arrowPlate, marker, PLATE, stake } from './markLook';

export type FenceKind = 'picket' | 'tall' | 'rail' | 'iron' | 'logs' | 'snow' | 'gate' | Mark;
/** What stands alone by the road: an arrow sign, a marker post, a tall stake. */
export type Mark = 'arrow' | 'marker' | 'stake';
const MARKS: Mark[] = ['arrow', 'marker', 'stake'];
/** Half as wide as they are (m). */
export const MARK_HALF: Record<Mark, number> = { arrow: PLATE.x, marker: .065, stake: .05 };
const isMark = (kind: FenceKind): kind is Mark => kind in MARK_HALF;
const HEIGHT: Record<FenceKind, number> = { picket: 1.1, tall: 1.75, rail: 1.15, iron: .75, logs: 1.2, snow: 1.7, gate: 2.3, arrow: 1.7, marker: 1, stake: 1.75 };
const PITCH: Record<FenceKind, number> = { picket: 1.1, tall: .85, rail: 1.1, iron: 1.9, logs: .7, snow: .95, gate: .75, arrow: 1.25, marker: 1.3, stake: 1.15 };
/** Share of the speed a panel costs, driven through head on; scraped along it is a third of that. */
const COST = .045, MARK_COST = .018;
const KINDS: FenceKind[] = ['picket', 'tall', 'rail', 'iron', 'logs', 'snow', 'gate', ...MARKS];
const AGAIN = 160; // m
const OLD: Rgb = [.5, .5, .5];
/** Boxes of one material, and lumps of them, that can lie about. */
const BOXES = 384, LUMPS = 110;
const G = 9.81;

/** `plate`, `marker` and `stake` are whole things, the others plain boxes. */
type Stuff = 'wood' | 'paint' | 'tin' | 'plate' | 'marker' | 'stake';
interface Panel {
  kind: FenceKind; matrix: THREE.Matrix4; paint: Rgb; x: number; y: number; z: number; ux: number; uz: number; half: number; index: number; down: boolean;
  /** Pulled askew by a neighbour that broke. */
  bent: THREE.Matrix4 | null;
  /** Drawn together, hidden together. */ part: string;
}
/** One box: its middle and size (m), first in the panel's frame, later in its lump's. */
interface Box { at: THREE.Vector3; size: THREE.Vector3; in: Stuff; paint: Rgb; /** kg per m3 */ heavy: number }
/** Something rigid: where it is, how it moves (m/s, rad/s), its outer size and its weight. */
export interface Lump { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; spin: THREE.Vector3; size: THREE.Vector3; mass?: number }
interface Piece extends Lump {
  mass: number;
  boxes: Box[];
  /** The ground below it as a plane: a point and its slope. */
  ground: { x: number; y: number; z: number; gx: number; gz: number };
  awake: boolean;
  /** Seconds it has lain still, since it broke off, and that the car has carried it along. */
  still: number; age: number; carried: number;
  /** How the air brakes it (1/m): a board is a sail. */
  drag: number;
  /** Seconds until it is gone; splinters only, and whatever has to make room. */
  life: number;
  splinter: boolean;
  /** Still fixed at one end: turns about `at` until it has reached `goal`. A stump has no way to go. */
  held: { at: THREE.Vector3; axis: THREE.Vector3; angle: number; speed: number; goal: number; p: THREE.Vector3; q: THREE.Quaternion } | 'stump' | null;
  /** Its first place in each picture of boxes. */
  slots: number[];
}

function panel(kind: FenceKind, r: () => number, nth: number): THREE.BufferGeometry {
  const m = new Mesher(r), raw = (): Rgb => { const k = .38 + r() * .2; return [k, k, k]; };
  const post = (h: number) => m.box(-1, h / 2 - .2, -.05, .12, h + .5, .12, WOOD, raw(), 'y', 'b');
  if (isMark(kind)) {
    ({ arrow, marker, stake })[kind](m);
    return m.build()[0].scale(1 / MARK_HALF[kind], 1, 1);
  }
  if (kind === 'picket') {
    post(1.05);
    for (const y of [.3, .78]) m.box(0, y, -.02, 2, .07, .045, WOOD, raw());
    for (let i = 0; i < 15; i++) {
      if (r() < .025) continue;
      const h = 1 + r() * .05, a = .043, k = .9 + r() * .2;
      m.at(-.93 + i * .133, .06, .03, 0, () => m.plate([[-a, 0], [a, 0], [a, h - .06], [0, h + .03], [-a, h - .06]], 0, .022, PAINT, [k, k, k]), 0, (r() - .5) * .05);
    }
  } else if (kind === 'tall') {
    post(1.6);
    for (const y of [.35, 1.3]) m.box(0, y, -.03, 2, .1, .05, WOOD, raw());
    for (let i = 0; i < 12; i++) {
      const h = 1.6 + r() * .16;
      m.at(-.92 + i * .167, 0, .02, 0, () => m.box(0, h / 2, 0, .15, h, .025, WOOD, raw(), 'y', 'b'), 0, (r() - .5) * .035);
    }
  } else if (kind === 'gate') {
    gate(m, 3.4, [1, 1, 1], nth % 2 > 0);
    return m.build()[0].scale(2 / 3.4, 1, 1);
  } else if (kind === 'iron') {
    const dark = (): Rgb => { const k = .3 + r() * .1; return [k, k, k * .95]; };
    m.box(-1, .4, 0, .09, .95, .09, PAINT, [.6, .6, .58], 'y');
    for (const y of [.18, .6]) m.box(0, y, 0, 2, .035, .035, TIN, dark());
    for (let i = 0; i < 9; i++) m.at(-.8 + i * .2, .4, 0, 0, () => m.box(0, 0, 0, .025, .66 + (i % 2) * .08, .025, TIN, dark(), 'y'), 0, (r() - .5) * .06);
  } else if (kind === 'logs') {
    // firewood under a sheet of tin, sawn ends to both sides
    for (let j = 0; j < 7; j++) for (let i = 0; i < 11; i++) {
      const q = .075 + r() * .02;
      m.at((i - 5 + (j % 2) * .5) * .175, .09 + j * .155, (r() - .5) * .06, Math.PI / 2, () => m.log(-.24, .24, 0, 0, q, WOOD, r() < .5 ? [.62, .5, .36] : [.5, .44, .38], 5));
    }
    m.at(0, 1.22, 0, 0, () => m.box(0, 0, 0, 2.2, .025, .85, TIN, [.5, .5, .5]), .1);
  } else {
    // long out in the weather: silver-grey and dark, crooked posts, and nobody has mended what broke
    const old = (): Rgb => { const k = .2 + r() * .2; return [k, k * (.97 + r() * .05), k * (.94 + r() * .1)]; };
    const stake = (x: number, h: number, thick: number) => m.at(x, -.3, 0, r() * .5, () => m.box(0, h / 2 + .15, 0, thick, h + .3, thick * .85, WOOD, old(), 'y', 'b'), (r() - .5) * .1, (r() - .5) * .16);
    /** A bar from -long to long: whole, gone, hanging from one nail, or snapped and sagging. */
    const bar = (y: number, z: number, long: number, wear: number, draw: (a: number, b: number) => void) => {
      const fate = r(), tilt = (r() - .5) * .07;
      if (fate < wear * .3) return;
      if (fate < wear * .65) { const end = r() < .5 ? -1 : 1, drop = Math.asin(Math.min(.9, (y - .04) / (2 * long))); m.at(end * long, y, z, 0, () => draw(end < 0 ? 0 : -2 * long, end < 0 ? 2 * long : 0), 0, end * drop); return; }
      if (fate < wear) {
        const at = (r() - .5) * long, sag = .1 + r() * .22;
        m.at(-long, y, z, 0, () => draw(0, at + long - .03), 0, -sag);
        if (r() < .7) m.at(long, y, z, 0, () => draw(at - long + .05, 0), 0, sag * .8);
        return;
      }
      m.at(0, y, z, 0, () => draw(-long, long), 0, tilt);
    };
    if (kind === 'snow') {
      // a screen of slats against the snow drifts, propped up from behind
      for (const x of [-.8, .8]) {
        stake(x, 1.6 + r() * .3, .085);
        if (r() < .8) m.at(x, .62, .42, 0, () => m.box(0, 0, 0, .06, 1.55, .05, WOOD, old(), 'y'), -.58);
      }
      for (let i = 0; i < 7; i++) bar(.28 + i * .235, -.06, .99, .3, (a, b) => m.box((a + b) / 2, 0, 0, b - a, .1 + r() * .04, .022, WOOD, old()));
    } else {
      stake(-1, 1 + r() * .32, .11 + r() * .03);
      for (const y of [.35, .68, 1.02]) bar(y + (r() - .5) * .1, .06, 1.08, .34, (a, b) => m.log(a, b, 0, 0, .036 + r() * .02, WOOD, old(), 6));
    }
  }
  return m.build()[0];
}

/** A gate of two wings, `w` metres wide; some carry a little tin roof. */
export function gate(m: Mesher, w: number, paint: Rgb, roofed: boolean): void {
  const h = 2.05, r = m.r, dim = (k: number): Rgb => [paint[0] * k, paint[1] * k, paint[2] * k];
  for (const side of [-1, 1]) {
    m.box(side * (w / 2 - .1), h / 2 - .1, 0, .2, h + .5, .2, WOOD, OLD, 'y');
    m.at(side * (w / 4 - .05), .08, .03, 0, () => {
      const a = w / 2 - .14, n = 8;
      for (let i = 0; i < n; i++) m.box((i + .5) / n * a - a / 2, h / 2 - .06, 0, a / n - .008, h - .14 + r() * .02, .03, PAINT, dim(.85 + r() * .25), 'y');
      for (const y of [.3, h - .45]) m.box(0, y, -.03, a, .11, .04, WOOD, OLD);
      // the sun of thin slats many gates carry
      for (let i = -2; i <= 2; i++) m.at(0, h * .62, .02, 0, () => m.box(0, .24, .01, .035, .42, .015, PAINT, [.74, .72, .66], 'y'), 0, -i * .42);
      m.box(0, h * .6, .03, a * .8, .05, .02, PAINT, [.74, .72, .66]);
    });
  }
  m.box(0, h + .22, 0, w + .2, .16, .16, WOOD, OLD);
  if (roofed) for (const side of [0, Math.PI]) m.at(0, h + .52, 0, side, () => { m.box(0, 0, .22, w + .5, .025, .46, TIN, OLD, 'z'); }, .5);
}

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** kg per m3: dry pine, and a welded fence of tubes and bars. */
const PINE = 520, IRON = 3800;

/** What a panel is made of, as boxes: x along it, y up, z to the far side. */
export function timber(kind: FenceKind, half: number, paint: Rgb, rnd: () => number = Math.random): { posts: Box[]; rails: Box[]; pales: Box[] } {
  const out = { posts: [] as Box[], rails: [] as Box[], pales: [] as Box[] };
  const box = (to: Box[], x: number, y: number, z: number, a: number, b: number, c: number, stuff: Stuff = 'wood', tint = paint, heavy = PINE) => { to.push({ at: V(x, y, z), size: V(a, b, c), in: stuff, paint: tint, heavy }); };
  const l = 2 * half;
  if (kind === 'arrow') {
    box(out.posts, 0, .66, -.075, .085, 2, .085);
    box(out.pales, 0, PLATE.up, 0, 2 * PLATE.x, 2 * PLATE.y, .05, 'plate', paint, 190); // a steel sheet of 6 kg
  } else if (kind === 'marker') box(out.posts, 0, .36, 0, .14, 1.28, .11, 'marker', paint, 420);
  else if (kind === 'stake') box(out.posts, 0, .71, 0, .11, 2.12, .11, 'stake');
  else if (kind === 'picket' || kind === 'tall') {
    const tall = kind === 'tall', h = tall ? 1.6 : 1.05, n = Math.max(2, Math.round(half * (tall ? 12 : 15)));
    box(out.posts, -half, h / 2 - .2, -.05, .12, h + .5, .12);
    for (const y of tall ? [.35, 1.3] : [.3, .78]) box(out.rails, 0, y, -.03, l, tall ? .1 : .07, .05);
    for (let i = 0; i < n; i++) { const k = tall ? 1.6 + rnd() * .16 : 1.03; box(out.pales, ((i + .5) / n - .5) * l, k / 2 + (tall ? 0 : .06), .02, l / n * (tall ? .9 : .65), k, .024, tall ? 'wood' : 'paint'); }
  } else if (kind === 'gate') {
    for (const side of [-1, 1]) {
      box(out.posts, side * (half - .06), .925, 0, .2, 2.55, .2);
      for (const y of [.38, 1.68]) box(out.rails, side * half / 2, y, 0, half - .2, .11, .04);
      const n = Math.max(3, Math.round(half * 4.7)), a = (half - .16) / n;
      for (let i = 0; i < n; i++) box(out.pales, side * (.02 + (i + .5) * a), 1.07, .03, a - .01, 1.92, .03, 'paint');
    }
    box(out.rails, 0, 2.27, 0, l + .15, .16, .16);
  } else if (kind === 'iron') {
    box(out.posts, -half, .4, 0, .09, .95, .09, 'tin', paint, 1500);
    for (const y of [.18, .6]) box(out.rails, 0, y, 0, l, .035, .035, 'tin', paint, IRON);
    const n = Math.round(half * 9);
    for (let i = 0; i < n; i++) box(out.pales, ((i + .5) / n - .5) * l * .9, .4, 0, .025, .66 + (i % 2) * .08, .025, 'tin', paint, IRON);
  } else if (kind === 'logs') {
    for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) box(out.pales, ((i + (j % 2) * .5 + .25) / 6 - .5) * l, .14 + j * .28, 0, .17, .17, .48);
    box(out.rails, 0, 1.22, 0, l * 1.1, .025, .85, 'tin', paint, 1900);
  } else if (kind === 'snow') {
    for (const x of [-.8, .8]) box(out.posts, x * half, .68, 0, .085, 1.95, .075);
    for (let i = 0; i < 7; i++) if (rnd() < .85) box(out.rails, 0, .28 + i * .235, -.06, l, .12, .022);
  } else {
    box(out.posts, -half, .45, 0, .12, 1.5, .1);
    for (const y of [.35, .68, 1.02]) if (rnd() < .85) box(out.rails, 0, y, .06, l * 1.04, .09, .09);
  }
  return out;
}

const weight = (b: Lump) => b.mass ?? b.size.x * b.size.y * b.size.z * 650;
const axis = V(), away = V(), rel = V(), side = V(), lever = V(), give = V(), kick = V(), turned = V(), local = new THREE.Quaternion(), step = new THREE.Quaternion();
/** What a turning blow `t` (world) does to the spin of `b`: a long board hardly turns end over end, but spins easily about its length. */
function swing(b: Lump, t: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const { x, y, z } = b.size, k = 12 / weight(b), least = .004;
  out.copy(t).applyQuaternion(local.copy(b.q).invert());
  out.set(out.x * k / (y * y + z * z + least), out.y * k / (x * x + z * z + least), out.z * k / (x * x + y * y + least));
  return out.applyQuaternion(b.q);
}
/** Kilograms a push along `n` at `r` from the middle has to move. */
const felt = (b: Lump, r: THREE.Vector3, n: THREE.Vector3): number => 1 / (1 / weight(b) + swing(b, turned.crossVectors(r, n), give).cross(r).dot(n));
/** A blow `n` times `much` (kg m/s) at `r` from its middle. */
function push(b: Lump, r: THREE.Vector3, n: THREE.Vector3, much: number): void {
  b.v.addScaledVector(n, much / weight(b));
  b.spin.add(swing(b, turned.crossVectors(r, n).multiplyScalar(much), give));
}

/**
 * A piece meets the car: the bumper presses low ones under the car, bonnet and windscreen lift high ones over it. Wood does
 * not spring back, a light slat a little. Returns how hard it was (kg m/s).
 */
export function bounce(b: Lump, car: Pick<Vehicle, 'position' | 'velocity' | 'forward' | 'right'>, dt: number): number {
  const up = side.crossVectors(car.right, car.forward), axes = [car.forward, up, car.right], light = 1 / (1 + weight(b) * 1.5);
  let blow = 0;
  for (const [mid, half] of [HULL, CABIN]) {
    rel.subVectors(b.v, car.velocity);
    away.subVectors(b.p, car.position);
    let face = -1, out = 1, deep = 0, since = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = axes[k], reach = half[k] + ([[1, 0, 0, b.size.x], [0, 1, 0, b.size.y], [0, 0, 1, b.size.z]] as const).reduce((sum, [x, y, z, s]) => sum + Math.abs(axis.set(x, y, z).applyQuaternion(b.q).dot(a)) * s / 2, 0), at = away.dot(a) - mid[k], depth = reach - Math.abs(at);
      if (depth <= 0) { face = -1; break; }
      // it came in through the face it crossed last; nothing comes up through the floor
      const sign = k === 1 ? 1 : Math.sign(at) || 1, real = k === 1 ? reach - at : depth, time = real / Math.max(-rel.dot(a) * sign, .6);
      if (time < since) { since = time; face = k; out = sign; deep = real; }
    }
    if (face < 0) continue;
    const high = away.dot(up);
    axis.copy(axes[face]).multiplyScalar(out);
    if (!face && out > 0) axis.addScaledVector(up, mid === CABIN[0] ? 1.5 : high < .55 ? -.8 : .9).normalize();
    b.p.addScaledVector(axes[face], out * Math.min(deep, Math.max(.05, rel.length() * dt * 1.5)));
    if (!face && out > 0) b.p.addScaledVector(up, Math.min(.05, Math.abs(rel.dot(axes[0])) * dt * .6) * (mid === CABIN[0] || high >= .55 ? 1 : 0));
    const into = rel.dot(axis);
    if (into >= 0) continue;
    blow = Math.max(blow, -into * weight(b));
    // it bends, breaks and slips off instead of taking all of the car's speed at once
    const hit = Math.min(-into * (1.05 + .3 * light), (24 + 50 * light) * dt);
    b.v.addScaledVector(axis, hit);
    // it grates along the metal
    rel.addScaledVector(axis, -into);
    const along = rel.length();
    if (along > 1e-3) b.v.addScaledVector(rel, -Math.min(1, .22 * hit / along));
    // over the roof, not into the sky
    const rise = b.v.dot(up) - Math.max(0, car.velocity.dot(up)), most = 2 + 2 * light;
    if (rise > most) b.v.addScaledVector(up, most - rise);
    // the long end swings round
    b.spin.addScaledVector(axis.cross(rel), .12 * light).clampLength(0, 5 + 9 * light);
  }
  return blow;
}

const UPRIGHT = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.PI / 2), THROUGH = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI / 2);
const corner = V(), normal = V(), at = V(), slip = V();
/** One step on the ground: every corner that touches is stopped and rubs. Returns the number of corners that touch. */
function land(b: Piece, dt: number): number {
  const { ground: g, size } = b;
  normal.set(-g.gx, 1, -g.gz).normalize();
  const high = (x: number, y: number, z: number) => (y - g.y - g.gx * (x - g.x) - g.gz * (z - g.z)) * normal.y;
  if (high(b.p.x, b.p.y, b.p.z) > size.length() / 2 + .02) return 0;
  let touch = 0, deep = 0;
  // each corner a little, twice, so that a board that falls flat does not start to rock
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < 8; i++) {
    corner.set(i & 1 ? size.x : -size.x, i & 2 ? size.y : -size.y, i & 4 ? size.z : -size.z).multiplyScalar(.5).applyQuaternion(b.q);
    const h = high(b.p.x + corner.x, b.p.y + corner.y, b.p.z + corner.z);
    if (h > .004) continue;
    if (!pass) { touch++; deep = Math.max(deep, -h); }
    at.crossVectors(b.spin, corner).add(b.v);
    const into = at.dot(normal);
    if (into >= 0) continue;
    // dull: earth and grass swallow most of it
    const much = -into * (into < -2.5 ? 1.16 : 1) * felt(b, corner, normal);
    push(b, corner, normal, much);
    at.crossVectors(b.spin, corner).add(b.v);
    slip.copy(at).addScaledVector(normal, -at.dot(normal));
    const fast = slip.length();
    if (fast < 1e-4) continue;
    slip.divideScalar(-fast);
    push(b, corner, slip, Math.min(.8 * much, fast * felt(b, corner, slip)));
  }
  if (touch) {
    b.p.addScaledVector(normal, Math.max(0, deep - .004) * .5);
    b.spin.multiplyScalar(Math.max(0, 1 - 3.5 * dt));
    b.v.multiplyScalar(Math.max(0, 1 - 1.2 * dt));
  }
  return touch;
}

export class Fences implements Breaks {
  stay = false;
  onBroken: ((b: Broken) => void) | null = null;
  private readonly panels: Panel[] = [];
  private readonly drawn = new Map<string, Copies[]>();
  private readonly material: THREE.Material;
  /** Everything that broke off, oldest first. */
  private readonly pieces: Piece[] = [];
  /** Pieces in the air and on the ground, by what they are made of. */
  private readonly flying: Partial<Record<Stuff, Copies>>;
  /** A piece came or went: each needs its places anew. */
  private changed = false;
  private height: (x: number, z: number) => number = () => 0;
  /** Seconds since a piece last knocked on the car. */
  private quiet = 1;
  private readonly o = new THREE.Object3D();
  private readonly near = new THREE.Vector3();
  /** The panels worth a look while the car is within 15 m of `round`, and all that are down. */
  private close: Panel[] = [];
  private readonly round = new THREE.Vector3(Infinity, 0, 0);

  /** `look`: the material, and whether these are marks by the road. */
  constructor(detail: THREE.DataTexture, look = () => villageMaterial(detail, true), marks = false) {
    this.material = forCopies(look());
    const loose = forCopies(look());
    keepOutside(loose);
    const copies = (g: THREE.BufferGeometry, most: number) => {
      const mesh = new Copies(g, loose, most, { aPaint: new THREE.InstancedBufferAttribute(new Float32Array(most * 3).fill(1), 3) });
      mesh.visible = false;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      return mesh;
    };
    const pieces = (surface: number, tint: Rgb) => {
      const m = new Mesher(mulberry32(5));
      m.box(0, 0, 0, 1, 1, 1, surface, tint);
      return copies(m.build()[0], BOXES);
    };
    /** The whole thing in a box of 1 x 1 x 1. */
    const whole = (kind: Mark, draw: (m: Mesher) => void) => {
      const m = new Mesher(mulberry32(6)), { pales, posts } = timber(kind, MARK_HALF[kind], [1, 1, 1]), { at, size } = (kind === 'arrow' ? pales : posts)[0];
      draw(m);
      const g = m.build()[0];
      if (kind !== 'arrow') g.translate(-at.x, -at.y, -at.z);
      return copies(g.scale(1 / size.x, 1 / size.y, 1 / size.z), 40);
    };
    this.flying = { wood: pieces(WOOD, [.47, .45, .42]), paint: pieces(PAINT, [1, 1, 1]), tin: pieces(TIN, [.35, .35, .33]), ...(marks ? { plate: whole('arrow', arrowPlate), marker: whole('marker', marker), stake: whole('stake', stake) } : {}) };
  }

  add(kind: FenceKind, a: [number, number], b: [number, number], height: (x: number, z: number) => number, paint: Rgb, r: () => number, part = ''): void {
    this.height = height;
    const ya = height(...a), yb = height(...b), dx = b[0] - a[0], dz = b[1] - a[1], long = Math.hypot(dx, dz), x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, y = (ya + yb) / 2, ux = dx / long, uz = dz / long;
    // the panel follows the slope by shearing, so that its pales stay upright; old ones lean
    const sway = kind === 'rail' || kind === 'snow', lean = kind === 'logs' || kind === 'gate' ? 0 : (r() - .5) * .14 + (sway ? (noise(x / 6, z / 6) - .5) * .75 : 0), k = long / 2;
    const mark = isMark(kind), tilt = mark ? (r() - .5) * .16 : 0; // a post alone stands upright on a slope, and leans to any side
    const matrix = new THREE.Matrix4().set(ux * k, uz * lean + ux * tilt, -uz, x, mark ? 0 : (yb - ya) / 2, 1, 0, y, uz * k, -ux * lean + uz * tilt, ux, z, 0, 0, 0, 1);
    this.panels.push({ kind, matrix, paint, x, y, z, ux, uz, half: k, index: -1, down: false, bent: null, part });
  }

  /** One draw per kind of fence and part. */
  meshes(): THREE.Object3D[] {
    const r = mulberry32(77), out: THREE.Object3D[] = Object.values(this.flying);
    for (const kind of KINDS) {
      const shapes = kind === 'rail' || kind === 'snow' ? 6 : isMark(kind) ? 2 : 3, shape = Array.from({ length: shapes }, (_, i) => panel(kind, r, i)), all = this.panels.filter((p) => p.kind === kind);
      for (const part of new Set(all.map((p) => p.part))) this.drawn.set(kind + part, shape.map((whole, k) => {
        const own = all.filter((p) => p.part === part).filter((_, i) => i % shapes === k), mesh = new Copies(whole, this.material, Math.max(1, own.length), { aPaint: new THREE.InstancedBufferAttribute(new Float32Array(own.length ? own.flatMap((p) => [...p.paint]) : [1, 1, 1]), 3) });
        own.forEach((p, i) => { p.index = i * shapes + k; mesh.place(i, p.matrix); });
        mesh.name = `fence-${kind}`;
        mesh.shown = own.length;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        out.push(mesh);
        return mesh;
      }));
    }
    return out;
  }

  /** Every metre of fence as a point on the ground. */
  get line(): { x: number; z: number }[] {
    return this.panels.flatMap((p) => { const n = Math.ceil(p.half * 2); return Array.from({ length: n + 1 }, (_, i) => { const t = (i / n * 2 - 1) * p.half; return { x: p.x + p.ux * t, z: p.z + p.uz * t }; }); });
  }

  private show(p: Panel, up: boolean, bent: THREE.Matrix4 | null = null): void {
    p.down = !up;
    p.bent = bent;
    const list = this.drawn.get(p.kind + p.part);
    if (!list) return;
    const mesh = list[p.index % list.length], i = Math.floor(p.index / list.length);
    mesh.place(i, up ? bent ?? p.matrix : new THREE.Matrix4().makeScale(0, 0, 0).setPosition(p.x, p.y, p.z));
  }

  /** Draw only the parts near the camera. */
  hide(camera: THREE.Vector3, reach: number): void {
    for (const meshes of this.drawn.values()) for (const m of meshes) m.visible = m.boundingSphere!.distanceToPoint(camera) < reach;
  }

  get broken(): number { return this.panels.filter((p) => p.down).length; }

  update(car: Vehicle, dt: number): void {
    const { position: c, velocity: v, forward: f, right: s } = car;
    if (this.round.distanceToSquared(c) > 15 * 15) {
      this.round.copy(c);
      for (const b of this.pieces) if (b.p.distanceToSquared(c) > AGAIN * AGAIN) b.life = 0;
      this.close = this.panels.filter((p) => p.down || p.bent || (p.x - c.x) ** 2 + (p.z - c.z) ** 2 < 21 * 21);
    }
    const speed = v.length(), ahead = Math.min(speed * dt * 1.6, 1.2) + .06;
    for (const p of this.close) {
      if (p.down && this.stay) continue;
      const dx = p.x - c.x, dz = p.z - c.z, far = dx * dx + dz * dz;
      if (!this.stay && (p.down || p.bent) && far > AGAIN * AGAIN) this.show(p, true);
      if (p.down) continue;
      if (far > 25 || c.y - p.y > HEIGHT[p.kind] || p.y - c.y > 1.8) continue;
      let hit = false;
      for (let k = -p.half; k <= p.half && !hit; k += p.half / 6) {
        const x = dx + p.ux * k, z = dz + p.uz * k;
        hit = Math.abs(x * f.x + z * f.z) < 2.05 + ahead && Math.abs(x * s.x + z * s.z) < .9 + ahead * .3;
      }
      if (!hit) continue;
      const was = p.bent ?? p.matrix;
      this.show(p, false);
      const across = Math.abs(v.x * -p.uz + v.z * p.ux) / Math.max(speed, .1), kept = 1 - (isMark(p.kind) ? MARK_COST : COST) * (.33 + .67 * across), slow = car.body.linvel();
      car.body.setLinvel({ x: slow.x * kept, y: slow.y, z: slow.z * kept }, true);
      car.lost.x += slow.x * (kept - 1);
      car.lost.z += slow.z * (kept - 1);
      this.burst(p, was, car);
      this.tell(p, speed, false);
      this.onBroken?.({ what: 'fence', x: p.x, z: p.z, at: [c.x, c.y, c.z], v: [v.x, v.y, v.z] });
    }
    this.fly(car, dt);
  }

  private tell(p: Panel, speed: number, other: boolean): void {
    events.emit('breakable', { pos: this.near.set(p.x, p.y + .5, p.z).clone(), mesh: p.kind, category: 'fence', reaction: 'fly', speed: speed * 3.6, sound: p.kind === 'iron' || p.kind === 'arrow' ? 'iron' : 'wood', volume: Math.min(1, .3 + speed / 18), pitch: PITCH[p.kind], other });
  }

  breakAt({ x, z, at, v }: Broken): void {
    const p = this.panels.find((o) => (o.x - x) ** 2 + (o.z - z) ** 2 < .04);
    if (!p || p.down) return;
    const was = p.bent ?? p.matrix, near = (p.x - this.round.x) ** 2 + (p.z - this.round.z) ** 2;
    this.show(p, false);
    // too far away to see: when I come there is a gap, as where I broke one myself a lap ago
    if (!(near < AGAIN * AGAIN)) return;
    const velocity = V(...v);
    this.burst(p, was, { position: V(...at), velocity });
    this.tell(p, velocity.length(), true);
  }

  /** The panel that goes on at this end of `p`. */
  private beside(p: Panel, end: number): Panel | undefined {
    const x = p.x + p.ux * p.half * end, z = p.z + p.uz * p.half * end;
    return this.panels.find((o) => o !== p && o.kind === p.kind && Math.min(Math.hypot(o.x + o.ux * o.half - x, o.z + o.uz * o.half - z), Math.hypot(o.x - o.ux * o.half - x, o.z - o.uz * o.half - z)) < .5);
  }

  private burst(p: Panel, matrix: THREE.Matrix4, car: Pick<Vehicle, 'position' | 'velocity'>): void {
    const { velocity: v } = car, { half, kind, paint } = p, rnd = () => Math.random() - .5, speed = v.length(), fast = Math.min(1, speed / 25), m = matrix.elements;
    const { posts, rails, pales } = timber(kind, half, paint);
    // where the car goes through, along the panel
    const across = Math.abs(v.x * -p.uz + v.z * p.ux) / Math.max(speed, .1), wide = Math.min(2.4 * half, .95 / Math.max(.25, across)), mid = Math.max(-half, Math.min(half, (car.position.x - p.x) * p.ux + (car.position.z - p.z) * p.uz));
    let lo = Math.max(-half, mid - wide), hi = Math.min(half, mid + wide);
    if (lo + half < .3) lo = -half;
    if (half - hi < .3) hi = half;
    const cuts = [-half - 1, ...(lo > -half ? [lo] : []), ...(kind !== 'iron' && hi - lo > .9 ? [(lo + hi) / 2 + rnd() * .5] : []), ...(hi < half ? [hi] : []), half + 1];

    // upright like the panel: along its rails, and leaning as it leaned
    const slope = m[1] / half, lean = m[4] * p.uz - m[6] * p.ux, stand = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(p.ux, 0, p.uz), V(0, 1, 0), V(-p.uz, 0, p.ux)));
    stand.multiply(new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), Math.atan(slope))).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -Math.atan(lean)));
    const world = (q: THREE.Vector3) => q.set(q.x / half, q.y, q.z).applyMatrix4(matrix);
    /** Make one piece of these boxes. `take`: how much of the car's speed it is given where the bumper meets it. */
    const loose = (boxes: Box[], take: number, splinter = false): Piece | null => {
      if (!boxes.length) return null;
      const all = new THREE.Box3(), q = V();
      for (const b of boxes) all.expandByPoint(q.copy(b.at).addScaledVector(b.size, .5)).expandByPoint(q.copy(b.at).addScaledVector(b.size, -.5));
      const middle = all.getCenter(V()), size = all.getSize(V());
      const piece: Piece = {
        p: world(middle.clone()), v: V(), q: stand.clone(), spin: V(), size, mass: Math.max(.03, boxes.reduce((sum, b) => sum + b.size.x * b.size.y * b.size.z * b.heavy, 0)),
        boxes: boxes.map((b) => ({ ...b, at: b.at.clone().sub(middle) })), ground: { x: Infinity, y: 0, z: 0, gx: 0, gz: 0 }, awake: true, still: 0, age: 0, carried: 0, drag: 0, life: splinter ? 2 + Math.random() * 3 : Infinity, splinter, held: null, slots: [],
      };
      piece.drag = .35 * boxes.reduce((sum, { size: q }) => sum + Math.max(q.x * q.y, q.y * q.z, q.x * q.z), 0) / piece.mass;
      if (take > 0) {
        // the bumper strikes low: a tall board's foot is kicked away and its head falls back towards the car
        const n = kick.copy(v).setY(0).normalize(), reach = size.y / 2, r = lever.set(rnd() * .3 * Math.min(1, size.x), Math.max(-reach, Math.min(reach, car.position.y + .6 - piece.p.y)), 0);
        push(piece, r, n, take * speed * felt(piece, r, n));
        piece.v.x += rnd() * 1.6 * fast;
        piece.v.z += rnd() * 1.6 * fast;
        piece.v.y += (.3 + Math.random() * 1.3) * fast;
        piece.spin.x += rnd() * 2 * fast;
        piece.spin.y += rnd() * 3 * fast;
        piece.spin.z += rnd() * 2 * fast;
      }
      this.pieces.push(piece);
      return piece;
    };
    const part = (b: Box, from: number, to: number, y0 = -Infinity, y1 = Infinity): Box | null => {
      const x0 = Math.max(from, b.at.x - b.size.x / 2), x1 = Math.min(to, b.at.x + b.size.x / 2), a = Math.max(y0, b.at.y - b.size.y / 2), c = Math.min(y1, b.at.y + b.size.y / 2);
      return x1 - x0 < .01 || c - a < .01 ? null : { ...b, at: V((x0 + x1) / 2, (a + c) / 2, b.at.z), size: V(x1 - x0, c - a, b.size.z) };
    };

    if (isMark(kind)) {
      const earth = (n: number) => { for (let i = 0; i < n; i++) { const q = .04 + Math.random() * .06; loose([{ at: V(rnd() * .25, .06, rnd() * .25), size: V(q * 1.3, q, q), in: 'paint', paint: [.13, .09, .06], heavy: 1400 }], .1 + .2 * Math.random(), true); } };
      if (kind !== 'arrow') { loose(posts, .3 + .12 * Math.random()); earth(4); this.trim(); return; }
      // the post snaps at the ground; the plate stays on it or is torn off
      const at = .05 + Math.random() * .15, stump = loose([part(posts[0], -9, 9, -9, at)!], 0), rest = part(posts[0], -9, 9, at + .01)!;
      if (stump) { stump.held = 'stump'; stump.awake = false; }
      if (Math.random() < .55 - .4 * fast) loose([rest, ...pales], .32); else { loose([rest], .28 + .1 * Math.random()); loose(pales, .3 + .15 * Math.random()); }
      earth(2);
      this.trim();
      return;
    }
    for (let k = 0; k + 1 < cuts.length; k++) {
      const from = cuts[k], to = cuts[k + 1], hit = (Math.max(from, -half) + Math.min(to, half)) / 2 > lo && (Math.max(from, -half) + Math.min(to, half)) / 2 < hi;
      const bars = rails.map((b) => part(b, from, to)).filter((b) => b !== null), stakes = posts.filter((b) => b.at.x >= from && b.at.x < to), boards = pales.filter((b) => b.at.x >= from && b.at.x < to);
      if (kind === 'logs') {
        // the pile tumbles down; only what the car pushes goes anywhere
        for (const b of boards) loose([b], hit ? .2 + Math.random() * .3 * (1.3 - b.at.y) : .05);
        for (const b of bars) loose([b], .15);
        continue;
      }
      if (!hit) { this.left(p, [...stakes, ...bars, ...boards], stakes, from < lo ? -1 : 1, v, loose, world); continue; }
      const together: Box[] = [];
      for (const b of boards) {
        if (kind === 'iron' || Math.random() > .2 + .35 * fast) { together.push(b); continue; }
        // a tall board snaps where the bumper meets it
        const snap = b.size.y > 1.2 && Math.random() < .6 * fast ? .65 + rnd() * .35 : 0;
        if (snap) { loose([part(b, -9, 9, -9, snap)!], .45); loose([part(b, -9, 9, snap)!], .3); } else loose([b], .4 + Math.random() * .15);
      }
      // without pales to hold them the bars come off one by one
      if (kind === 'rail' || kind === 'snow') for (const b of bars) loose([b], .3 + Math.random() * .18); else {
        const beam = bars.filter((b) => b.at.y > 2);
        for (const b of beam) loose([b], .12);
        loose([...bars.filter((b) => b.at.y <= 2), ...together], kind === 'iron' ? .28 : .38);
      }
      for (const b of stakes) {
        // rotten at the ground it snaps there; now and then it comes out whole, with the earth around its foot
        const out = Math.random() < .3, at = .04 + Math.random() * .16;
        if (!out) { const stump = loose([part(b, -9, 9, -9, at)!], 0); if (stump) { stump.held = 'stump'; stump.awake = false; } }
        loose([part(b, -9, 9, out ? -.3 : at + .01)!], (kind === 'iron' ? .16 : .24) + .1 * Math.random());
        if (out) for (let i = 0; i < 3; i++) { const q = .05 + Math.random() * .07; loose([{ at: V(b.at.x + rnd() * .3, .06, rnd() * .3), size: V(q * 1.3, q, q), in: 'paint', paint: [.13, .09, .06], heavy: 1400 }], .1 + .2 * Math.random(), true); }
      }
      if (kind !== 'iron') for (let i = 0; i < 2 + 3 * fast; i++) loose([{ at: V(Math.max(from, lo) + Math.random() * (Math.min(to, hi) - Math.max(from, lo)), .3 + Math.random() * .6, 0), size: V(.012 + Math.random() * .02, .08 + Math.random() * .25, .01), in: 'wood', paint, heavy: PINE }], .3 + Math.random() * .4, true);
    }

    // the next panels hang on the same rails
    if (kind !== 'logs' && kind !== 'gate') for (const end of [-1, 1]) {
      let last = p, pull = (end < 0 ? lo > -half : hi < half) ? .5 : 1;
      for (const much of [.16, .07]) {
        const next = this.beside(last, end * Math.sign(last.ux * p.ux + last.uz * p.uz));
        if (!next || next.down) break;
        const way = Math.sign(v.x * -next.uz + v.z * next.ux), sway = much * pull * (.6 + .8 * Math.random()) * (.4 + .6 * fast) * way, to = (next.bent ?? next.matrix).clone(), was = to.elements[4] * -next.uz + to.elements[6] * next.ux, by = Math.max(-.45, Math.min(.45, was + sway)) - was;
        to.elements[4] -= next.uz * by;
        to.elements[6] += next.ux * by;
        this.show(next, true, to);
        last = next;
        pull *= .8;
      }
    }
    this.trim();
  }

  private trim(): void {
    while (this.pieces.length > LUMPS) this.pieces.splice(Math.max(0, this.pieces.findIndex((b) => b.splinter || !b.awake)), 1);
    this.changed = true;
  }

  /** What the car did not touch: it leans on its own post, sags from the neighbour's, or falls over if nothing holds it. */
  private left(p: Panel, boxes: Box[], posts: Box[], end: number, v: THREE.Vector3, loose: (boxes: Box[], take: number) => Piece | null, world: (q: THREE.Vector3) => THREE.Vector3): void {
    const piece = loose(boxes, 0), next = this.beside(p, end), way = Math.sign(v.x * -p.uz + v.z * p.ux) || 1, fast = Math.min(1, v.length() / 25);
    if (!piece) return;
    const own = posts.length > 0;
    if (!own && (!next || next.down)) {
      piece.v.set(-p.uz * way * .5, 0, p.ux * way * .5);
      piece.spin.set(p.ux, 0, p.uz).multiplyScalar(way * (.6 + fast));
      return;
    }
    // about the panel's length it leans, about the way through it sags
    const lean = own ? .1 + .22 * Math.random() * fast : .08, sag = own ? .04 : .12 + .2 * Math.random(), axis = V(p.ux, 0, p.uz).multiplyScalar(lean * way).addScaledVector(V(-p.uz, 0, p.ux), sag * (end < 0 ? -1 : 1)), goal = axis.length();
    const from = own ? V(posts[0].at.x, 0, 0) : V(end * p.half, .6, 0);
    piece.held = { at: world(from), axis: axis.divideScalar(goal), angle: 0, speed: 2.5 * fast, goal, p: piece.p.clone(), q: piece.q.clone() };
  }

  private survey(b: Piece): void {
    const { ground: g, p } = b, e = .35;
    if ((p.x - g.x) ** 2 + (p.z - g.z) ** 2 < .09) return;
    const { height } = this;
    g.x = p.x; g.z = p.z; g.y = height(p.x, p.z);
    g.gx = (height(p.x + e, p.z) - height(p.x - e, p.z)) / (2 * e);
    g.gz = (height(p.x, p.z + e) - height(p.x, p.z - e)) / (2 * e);
  }

  private move(b: Piece, dt: number): void {
    const { held } = b;
    b.age += dt;
    if (held === 'stump') { b.awake = false; return; }
    if (held) {
      // wood that has given way swings once or twice and stays
      held.speed += ((held.goal - held.angle) * 90 - held.speed * 9) * dt;
      held.angle += held.speed * dt;
      b.q.copy(step.setFromAxisAngle(held.axis, held.angle)).multiply(held.q);
      b.p.copy(held.p).sub(held.at).applyQuaternion(step).add(held.at);
      if (Math.abs(held.speed) < .01 && Math.abs(held.goal - held.angle) < .002) b.awake = false;
      return;
    }
    b.v.y -= G * dt;
    b.v.multiplyScalar(1 / (1 + b.drag * b.v.length() * dt));
    b.p.addScaledVector(b.v, dt);
    const w = b.spin.length();
    if (w > .001) b.q.premultiply(step.setFromAxisAngle(slip.copy(b.spin).divideScalar(w), w * dt)).normalize();
    this.survey(b);
    const touch = land(b, dt);
    if (!touch) { b.still = 0; return; }
    // what stands on an edge tips over
    const { size } = b, thin = size.x < size.y && size.x < size.z ? slip.set(1, 0, 0) : size.y < size.z ? slip.set(0, 1, 0) : slip.set(0, 0, 1), flat = Math.abs(thin.applyQuaternion(b.q).dot(normal)), quiet = b.v.lengthSq() < .03 && b.spin.lengthSq() < .12;
    if (quiet && flat < .8 && Math.min(size.x, size.y, size.z) * 2.5 < Math.max(Math.min(size.x, size.y), Math.min(size.y, size.z), Math.min(size.x, size.z))) b.spin.addScaledVector(axis.crossVectors(thin, normal).multiplyScalar(Math.sign(thin.dot(normal)) || 1).normalize(), .5);
    else if (quiet || b.age > 9) b.still += dt; else b.still = 0;
    if (b.still > .25) {
      b.awake = false;
      b.v.set(0, 0, 0);
      b.spin.set(0, 0, 0);
    }
  }

  private fly(car: Vehicle, dt: number): void {
    const { pieces, flying } = this, meshes = Object.values(flying);
    this.quiet += dt;
    if (!pieces.length && !this.changed) return;
    for (let i = pieces.length - 1; i >= 0; i--) {
      const b = pieces[i];
      if (b.life < Infinity && (b.life -= dt) <= 0) { pieces.splice(i, 1); this.changed = true; continue; }
      if (b.held !== 'stump' && b.p.distanceToSquared(car.position) < 16 && (b.awake || car.velocity.lengthSq() > .25)) {
        const blow = bounce(b, car, dt);
        if (blow > 0) {
          // what lies across the bonnet slides off to the nearer side
          b.carried += dt;
          b.v.addScaledVector(car.right, (slip.subVectors(b.p, car.position).dot(car.right) < 0 ? -1 : 1) * Math.min(1, b.carried * 5) * 30 * dt);
          b.awake = true; b.held = null; b.still = 0; b.age = 0;
        }
        if (blow > 5 && this.quiet > .1) { this.quiet = 0; events.emit('thump', { strength: Math.min(.5, blow / 60) }); }
      }
      if (b.awake) this.move(b, dt);
    }
    if (this.changed) {
      this.changed = false;
      for (const m of meshes) m.shown = 0;
      for (const b of pieces) {
        b.slots = b.boxes.map((x) => { const m = flying[x.in]!; return m.shown < m.matrices.count ? m.shown++ : -1; });
        b.boxes.forEach((x, k) => { if (b.slots[k] >= 0) (flying[x.in]!.geometry.getAttribute('aPaint') as THREE.InstancedBufferAttribute).setXYZ(b.slots[k], ...x.paint); });
        this.draw(b);
      }
      for (const m of meshes) { m.visible = m.shown > 0; m.geometry.getAttribute('aPaint').needsUpdate = true; }
    } else for (const b of pieces) if (b.awake || b.life < 1) this.draw(b);
  }

  private draw(b: Piece): void {
    const { o } = this, small = Math.min(1, b.life * 2);
    b.boxes.forEach((x, k) => {
      if (b.slots[k] < 0) return;
      const { size } = x;
      o.position.copy(x.at).applyQuaternion(b.q).add(b.p);
      o.quaternion.copy(b.q);
      o.scale.copy(size);
      // the grain of the picture runs along x
      if (x.in === 'plate' || x.in === 'marker' || x.in === 'stake') { /* drawn as it stands */ } else if (size.y > size.x && size.y >= size.z) { o.quaternion.multiply(UPRIGHT); o.scale.set(size.y, size.x, size.z); } else if (size.z > size.x) { o.quaternion.multiply(THROUGH); o.scale.set(size.z, size.y, size.x); }
      o.scale.multiplyScalar(small);
      o.updateMatrix();
      this.flying[x.in]!.place(b.slots[k], o.matrix);
    });
  }
}
