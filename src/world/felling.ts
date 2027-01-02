// Small trees give way, grown ones never do. A sapling folds over and hardly slows the car, a young birch costs it more.
// Whether a trunk breaks is a matter of the speed it is struck with and of its thickness; the energy it takes is missing
// from the car afterwards. A felled tree stays down until the car is far away.
import type RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { events } from '../game/events';
import type { Vehicle } from '../sim/vehicle';
import type { Breaks, Broken } from './broken';
import type { Tree } from './forest';
import { TREES } from './trees';

/** Half length and half width of the car, with a little room (m). */
const LONG = 1.98, WIDE = .84;
/** They stand up again once the car is this far away, where nobody can tell one tree from the next (m). */
const AGAIN = 420;
/** Trees from this height on stand whatever hits them (m). */
export const GROWN = 8;
/** How far over the crown lets it sink (rad from upright). */
const DOWN = 1.49, G = 9.81;

/** Speed straight at the trunk that fells it (m/s): 5 cm radius at 10 km/h, 10 cm at 27. */
export const fellSpeed = (radius: number): number => 7.5 * (radius / .1) ** 1.48;
export const heightOf = (t: Tree): number => TREES[t.variant].tall * t.scale * t.stretch;
export const trunkOf = (t: Tree): number => Math.max(.03, TREES[t.variant].trunk * t.scale);

interface Fall { tree: Tree; /** Which way (rad, in the plane), how far over, and how fast. */ way: number; angle: number; speed: number; end: number; tall: number }

/** Lean of a falling tree as the vertex shader reads it (forest.ts): above 1, whole part = direction, rest = angle / pi. */
export const WAYS = 4096;
export const packFall = (way: number, angle: number): number => 1 + (Math.round(((way / (2 * Math.PI)) % 1 + 1) % 1 * WAYS) % WAYS) + Math.min(.999, Math.max(0, angle / Math.PI));

export class Felling implements Breaks {
  stay = false;
  onBroken: ((b: Broken) => void) | null = null;
  /** Goes up whenever a tree has moved: the picture must be filled anew. */
  stamp = 0;
  readonly falling: Fall[] = [];
  private readonly down: Tree[] = [];
  private close: Tree[] = [];
  private readonly round = new Vector3(Infinity, 0, 0);
  private readonly to = new Vector3();

  constructor(private readonly trees: readonly Tree[], private readonly height: (x: number, z: number) => number) {}

  /** Before each physics step. */
  step(car: Vehicle, dt: number): void {
    const { position: c, velocity: v, forward: f, right: s } = car;
    if (!(this.round.distanceToSquared(c) < 64)) {
      this.round.copy(c);
      this.close = this.trees.filter((t) => t.solid && heightOf(t) < GROWN && (t.x - c.x) ** 2 + (t.z - c.z) ** 2 < 400);
      if (!this.stay) for (let i = this.down.length - 1; i >= 0; i--) if ((this.down[i].x - c.x) ** 2 + (this.down[i].z - c.z) ** 2 > AGAIN * AGAIN) this.raise(i);
    }
    const speed = Math.hypot(v.x, v.z);
    if (speed > .5) for (const t of this.close) if (!t.fall) this.strike(t, car, c, f, s, speed, dt);
    for (let i = this.falling.length - 1; i >= 0; i--) this.sink(i, c, dt);
  }

  private strike(t: Tree, car: Vehicle, c: Vector3, f: Vector3, s: Vector3, speed: number, dt: number): void {
    const dx = t.x - c.x, dz = t.z - c.z, along = dx * f.x + dz * f.z, aside = dx * s.x + dz * s.z, r = trunkOf(t), near = r + speed * dt * 1.5 + .03;
    if (Math.abs(along) > LONG + near || Math.abs(aside) > WIDE + near || Math.abs(c.y - t.y) > 2.2) return;
    // the face of the car that meets it: nose or tail, or a flank
    const end = Math.abs(along) - LONG > Math.abs(aside) - WIDE, n = this.to.copy(end ? f : s).multiplyScalar(Math.sign(end ? along : aside)).setY(0).normalize();
    const v = car.body.linvel(), into = v.x * n.x + v.z * n.z, need = fellSpeed(r);
    if (into < need) return;
    const left = Math.sqrt(into * into - .8 * need * need), lost = into - left;
    car.struck = { by: 'wood', points: [new Vector3(t.x - n.x * r, c.y + .55, t.z - n.z * r)] };
    car.body.setLinvel({ x: v.x - n.x * lost, y: v.y, z: v.z - n.z * lost }, true);
    // off the middle it also turns the car a little
    const spin = car.body.angvel(), arm = end ? aside * Math.sign(along) : -along * Math.sign(aside);
    car.body.setAngvel({ x: spin.x, y: spin.y + Math.max(-.5, Math.min(.5, arm * lost * .12)), z: spin.z }, true);
    // it goes the way it is pushed and off to the side on which it was struck, out of the car's way
    const side = Math.sign(aside) || 1, veer = end ? side * (.35 + Math.min(.6, r * 3)) * (Math.sign(along) || 1) : 0, way = Math.atan2(n.z, n.x) + veer;
    this.fell(t, way, into, car.speedKmh);
    this.onBroken?.({ what: 'tree', x: t.x, z: t.z, at: [t.x, t.y, t.z], v: [Math.cos(way) * into, 0, Math.sin(way) * into] });
  }

  breakAt({ x, z, v }: Broken): void {
    let t: Tree | null = null, near = .25;
    for (const o of this.trees) { const d = (o.x - x) ** 2 + (o.z - z) ** 2; if (d < near && heightOf(o) < GROWN) { near = d; t = o; } }
    if (!t || t.fall) return;
    const into = Math.hypot(v[0], v[2]);
    this.fell(t, Math.atan2(v[2], v[0]), into, into * 3.6, true);
  }

  /** `way`: where to, `into`: how fast it was struck (m/s). */
  private fell(t: Tree, way: number, into: number, kmh: number, other = false): void {
    const r = trunkOf(t);
    t.solid?.setEnabled(false);
    const tall = heightOf(t), x = Math.cos(way), z = Math.sin(way), slope = Math.atan2(this.height(t.x + x * tall * .6, t.z + z * tall * .6) - this.height(t.x, t.z), tall * .6);
    const end = Math.max(.9, Math.min(1.9, DOWN - slope)), far = (t.x - this.round.x) ** 2 + (t.z - this.round.z) ** 2 > AGAIN * AGAIN;
    this.stamp++;
    this.down.push(t);
    t.fall = packFall(way, far ? end : .03);
    if (far) return;
    this.falling.push({ tree: t, way, angle: .03, speed: Math.min(3.2, .35 + into / tall * .55), end, tall });
    events.emit('breakable', { pos: new Vector3(t.x, t.y + .6, t.z), mesh: 'tree', category: 'fence', reaction: 'fly', speed: kmh, sound: 'wood', volume: Math.min(1, .15 + r * 4), pitch: Math.max(.55, 1.25 - r * 2.6), other });
  }

  /** A rod on a hinge, held up a little by the air in its crown; it comes to rest with a soft bounce. */
  private sink(i: number, c: Vector3, dt: number): void {
    const q = this.falling[i];
    q.speed += (1.5 * G / q.tall * Math.sin(q.angle) - .35 * q.speed * Math.abs(q.speed)) * dt;
    q.angle += q.speed * dt;
    if (q.angle >= q.end && q.speed > 0) {
      const far = Math.hypot(q.tree.x - c.x, q.tree.z - c.z);
      if (q.speed > .5 && q.tall > 6 && far < 30) events.emit('thump', { strength: Math.min(.5, q.tall / 30) * (1 - far / 30) });
      q.angle = q.end;
      q.speed = q.speed > .35 ? -q.speed * .17 : 0;
      if (!q.speed) this.falling.splice(i, 1);
    }
    q.tree.fall = packFall(q.way, q.angle);
    this.stamp++;
  }

  private raise(i: number): void {
    const [t] = this.down.splice(i, 1), k = this.falling.findIndex((q) => q.tree === t);
    if (k >= 0) this.falling.splice(k, 1);
    t.fall = undefined;
    t.solid?.setEnabled(true);
    this.stamp++;
  }
}
/** A collider that can be taken away. */
export type Solid = Pick<RAPIER.Collider, 'setEnabled'>;
