// The world is the same for all in a race: what one car knocks over lies there for everybody, and the ruts of all are in the road.
import { Quaternion, Vector3 } from 'three';
import type { Breaks, Breakable, Broken } from '../world/broken';
import type { Soils } from '../world/soil';
import type { Session } from './session';
import type { CarState } from './wire';

/** Trees, fences or stones, and where what. */
export type Things = Record<Breakable, readonly Breaks[]>;

/** From now on both sides hear of each other. What was knocked over before I came lies there already. */
export function shareWorld(session: Pick<Session, 'broken' | 'onBroke' | 'broke'>, things: Things): void {
  const tell = (b: Broken) => { for (const t of things[b.what]) t.breakAt(b); };
  for (const list of Object.values(things)) for (const t of list) {
    t.stay = true;
    t.onBroken = (b) => session.broke(b);
  }
  for (const b of session.broken.values()) tell(b);
  session.onBroke = tell;
}

/** Ruts of another car: as often as its news arrives at most, and no wheel higher over the ground than this digs (m). */
const EVERY = .045, OVER = .16;

/** The wheels of another car in my soil. `nth`: which car. */
export class Ruts {
  private since = 0;
  private jump = -1;
  private readonly p = new Vector3();
  private readonly f = new Vector3();
  private readonly w = new Vector3();
  private readonly turn = new Quaternion();

  constructor(private readonly soils: Pick<Soils, 'other'>, private readonly ground: (x: number, z: number) => number, private readonly nth: number, private readonly wheels: readonly (readonly [number, number, number])[], private readonly radius: number) {}

  /** `at`, `turned`: where I see it now. */
  step(dt: number, c: CarState, at: { x: number; y: number; z: number }, turned: { x: number; y: number; z: number; w: number }, live: boolean): void {
    if ((this.since += dt) < EVERY) return;
    const time = this.since, { p, f, w, turn } = this, jumped = c.jump !== this.jump;
    this.since = 0;
    this.jump = c.jump;
    if (!live) return;
    turn.set(turned.x, turned.y, turned.z, turned.w);
    for (let i = 0; i < 4; i++) {
      const [x, , z] = this.wheels[i], id = 4 + 4 * this.nth + i;
      p.set(x, 0, z).applyQuaternion(turn);
      // the speed of the spot the wheel stands on
      const vx = c.vx + c.wy * p.z - c.wz * p.y, vz = c.vz + c.wx * p.y - c.wy * p.x;
      p.x += at.x; p.y += at.y; p.z += at.z;
      const over = p.y - this.ground(p.x, p.z);
      // far from any road: the wheel leaves the soil
      if (jumped || over > OVER || over < -1) { this.soils.other(id, Infinity, Infinity, 1, 0, 0, 0, time); continue; }
      const a = i < 2 ? c.steer : 0;
      f.set(Math.cos(a), 0, Math.sin(a)).applyQuaternion(turn).setY(0).normalize();
      w.set(-f.z, 0, f.x);
      const ahead = vx * f.x + vz * f.z;
      this.soils.other(id, p.x, p.z, f.x, f.z, vx * w.x + vz * w.z, Math.abs(c.omega[i]) * this.radius - Math.abs(ahead), time);
    }
  }
}
