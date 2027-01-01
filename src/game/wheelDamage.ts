// Bent suspension. A very hard landing or a hit beside a wheel leaves that wheel a little crooked: tilted, turned in or
// out, pushed back, and its rim no longer runs true. Each wheel bends up to a limit and no further, so the car always
// drives on; it only looks tired and wants to go to one side.
import type { Quaternion, Vector3 } from 'three';
import { events as bus, type Emitter, type GameEvents } from './events';

const RAD = Math.PI / 180;
/** Tilt and turn together, and the rim's own wobble on top: 4 degrees at the very most. */
export const MOST_BEND = 3 * RAD, MOST_WOBBLE = 1 * RAD;
/** How far the axle can be pushed along the car and in towards it (m). */
const MOST_BACK = .015, MOST_IN = .008;
/**
 * Speed (m/s) at which a wheel meets the ground after a jump, square to it. At race pace on the circuit it stays under 7.
 * Crests taken at 130-165 km/h, up to 1.6 s in the air, bring 9, and once 10.5 on a single wheel. Only from BEND_FROM on,
 * a drop of 7 m onto the flat or a tumble, does the strut give. BEND_FULL bends it all the way.
 */
export const BEND_FROM = 12, BEND_FULL = 20;
/** Shorter hops are the road's own bumps (s). */
const HOP = .2;
/** A crash beside a wheel: from this speed change (km/h), at its worst at the other, and only this near (m). */
const HIT_FROM = 30, HIT_FULL = 110, REACH = .6;

/** How one wheel stands. Angles in rad: camber + = top to the right, toe + = turned to the right. `back` along the car, `side` to the right (m). */
export interface Bent { camber: number; toe: number; wobble: number; back: number; side: number }
interface Falling {
  velocity: Vector3; angularVelocity: Vector3; quaternion: Quaternion;
  wheels: { inContact: boolean; normal: Vector3; angle: number }[];
}
const sat = (v: number) => Math.min(Math.max(v, 0), 1);
const cap = (v: number, most: number) => Math.min(Math.max(v, -most), most);

export class WheelDamage {
  /** Front left, front right, rear left, rear right. */
  readonly bent: Bent[];
  /**
   * Where the crooked wheels steer the car, -1 (left) .. 1 (right), and what they cost in rolling, 0..1. Both are shares:
   * the game multiplies them by the little it grants them (`damageSteerPull`, `damageTorqueScale`).
   */
  pull = 0;
  drag = 0;
  private readonly air = [0, 0, 0, 0];
  /** Speed of each wheel's place one step ago; once the ground is felt the springs have already slowed it. */
  private readonly was: [number, number, number][];
  private readonly off: (() => void)[];

  /** `at`: the wheels' centres in the car's own coordinates (m): ahead, up, right. */
  constructor(private readonly at: readonly { x: number; y: number; z: number }[], events: Emitter<GameEvents> = bus) {
    this.bent = at.map(() => ({ camber: 0, toe: 0, wobble: 0, back: 0, side: 0 }));
    this.was = at.map(() => [0, 0, 0]);
    this.off = [events.on('damage', (e) => this.hit(e.at, e.dir, e.kmh)), events.on('repair', () => this.repair())];
  }

  dispose(): void { for (const f of this.off) f(); }

  /** Once per physics step, before it. */
  step(car: Falling, dt: number): void {
    const { velocity: v, angularVelocity: w, quaternion: q } = car;
    car.wheels.forEach((wheel, i) => {
      const was = this.was[i], n = wheel.normal;
      if (wheel.inContact) {
        if (this.air[i] > HOP) this.land(i, -(was[0] * n.x + was[1] * n.y + was[2] * n.z));
        this.air[i] = 0;
      } else this.air[i] += dt;
      const { x, y, z } = this.at[i], r = { x, y, z };
      turn(r, q);
      was[0] = v.x + w.y * r.z - w.z * r.y;
      was[1] = v.y + w.z * r.x - w.x * r.z;
      was[2] = v.z + w.x * r.y - w.y * r.x;
    });
  }

  /** After a teleport nothing has fallen. */
  snap(): void { this.air.fill(0); }

  /** Wheel `i` met the ground at `speed` m/s: the strut is pushed in at the top. */
  land(i: number, speed: number): void {
    const k = sat((speed - BEND_FROM) / (BEND_FULL - BEND_FROM));
    if (!k) return;
    const out = Math.sign(this.at[i].z) || 1;
    // a landing seldom bends both sides alike
    this.bend(i, k, -out, (i % 3 ? .45 : -.3) * out, 0, 0);
  }

  /** A crash at `at`, pushing along `dir` (both in the car's own coordinates). */
  hit(at: { x: number; y: number; z: number }, dir: { x: number; y: number; z: number }, kmh: number): void {
    const hard = sat((kmh - HIT_FROM) / (HIT_FULL - HIT_FROM));
    if (!hard) return;
    this.at.forEach((c, i) => {
      const dx = at.x - c.x, dz = at.z - c.z, near = sat(1.25 * (1 - Math.hypot(dx, dz * .8, Math.max(0, at.y - c.y - .3)) / REACH));
      if (!near) return;
      // pushed in below the axle the wheel leans out at the top; pushed ahead of it, it turns in
      const camber = dir.z * (at.y < c.y + .1 ? -.7 : .7), toe = dir.z * Math.sign(dx || 1) * .7 - dir.x * Math.sign(c.z) * .7;
      this.bend(i, hard * near, camber, toe, dir.x, dir.z);
    });
  }

  private bend(i: number, k: number, camber: number, toe: number, back: number, side: number): void {
    const b = this.bent[i], long = Math.hypot(camber, toe) || 1;
    b.camber += k * MOST_BEND * camber / long;
    b.toe += k * MOST_BEND * toe / long;
    const over = Math.hypot(b.camber, b.toe) / MOST_BEND;
    if (over > 1) { b.camber /= over; b.toe /= over; }
    b.wobble = Math.min(MOST_WOBBLE, b.wobble + k * MOST_WOBBLE);
    b.back = cap(b.back + k * MOST_BACK * back, MOST_BACK);
    b.side = cap(b.side + k * MOST_IN * side, MOST_IN);
    this.sum();
  }

  private sum(): void {
    let pull = 0, drag = 0;
    this.bent.forEach((b, i) => {
      // a tilted wheel rolls towards the side it leans to; turned rear wheels swing the tail, and the nose goes the other way
      pull += (i < 2 ? b.toe : -.5 * b.toe) + .35 * b.camber;
      drag += (Math.abs(b.toe) + .5 * Math.abs(b.camber)) / MOST_BEND / 4;
    });
    this.pull = cap(pull / (2 * MOST_BEND), 1);
    this.drag = sat(drag);
  }

  /** What the front rims' wobble does to the steering wheel, -1..1: nothing at a walk, a fine tremble at speed. */
  tremble(angles: readonly { angle: number }[], kmh: number): number {
    const shake = (i: number) => this.bent[i].wobble / MOST_WOBBLE * Math.sin(angles[i].angle);
    return .5 * (shake(0) + shake(1)) * sat((kmh - 15) / 60);
  }

  repair(): void {
    for (const b of this.bent) b.camber = b.toe = b.wobble = b.back = b.side = 0;
    this.pull = this.drag = 0;
  }
}

/** Turn `v` by the unit quaternion `q`, in place. */
function turn(v: { x: number; y: number; z: number }, q: { x: number; y: number; z: number; w: number }): void {
  const tx = 2 * (q.y * v.z - q.z * v.y), ty = 2 * (q.z * v.x - q.x * v.z), tz = 2 * (q.x * v.y - q.y * v.x);
  const { x, y, z } = v;
  v.x = x + q.w * tx + q.y * tz - q.z * ty;
  v.y = y + q.w * ty + q.z * tx - q.x * tz;
  v.z = z + q.w * tz + q.x * ty - q.y * tx;
}
