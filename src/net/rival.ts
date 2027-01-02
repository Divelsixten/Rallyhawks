// Another player's car in this world's physics. It weighs what it weighs and can be pushed, but it is always drawn back to
// where its own driver says it is. So two cars that meet push each other as real ones do: each browser works out what the
// crash does to its own car, and hears from the other what it did to that one.
import type RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import type { CarState } from './wire';
import { CAR_GROUP as CAR, type Vehicle } from '../sim/vehicle';

/** Only the cars, loose stones and the like meet it; the ground and all that stands on it do not: where it drives, its own browser knows best. */
const GROUND = 0x0008;
/** How fast it is drawn to its place (1/s), and how hard (m/s²): normally, and right after a crash, so that the push shows. */
const PULL = 9, FORCE = 400, SOFT = 22, RECOIL = .45;
/** Further off than this it is put there (m); older news than this are not carried on (s). */
const LOST = 6, STALE = .35;

/** All that stands in the world for good is no obstacle for the others' cars. Call once, before any of them is made. */
export function groundOnly(world: RAPIER.World): void {
  const mark = (c: RAPIER.Collider) => { if (!c.parent()) c.setCollisionGroups(((GROUND << 16) | (0xffff & ~CAR)) >>> 0); };
  world.forEachCollider(mark);
  const make = world.createCollider.bind(world);
  world.createCollider = ((desc: RAPIER.ColliderDesc, parent?: RAPIER.RigidBody) => { const c = make(desc, parent); mark(c); return c; }) as typeof world.createCollider;
}

export class Rival {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;
  state: CarState | null = null;
  /** Pose for the eye. */
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  /** How old the last news is (s). */
  age = 0;
  /** Angle of each wheel (rad). */
  readonly wheels = [0, 0, 0, 0];
  private recoil = 0;
  /** It stands in another car and must get out first. */
  private ghost = true;
  private readonly goal = new Vector3();
  private readonly turn = new Quaternion();
  private readonly q = new Quaternion();
  private readonly v = new Vector3();

  constructor(rapier: typeof RAPIER, private readonly world: RAPIER.World, private readonly own: Vehicle, hull: RAPIER.ColliderDesc, massKg: number, com: Vector3, inertia: { x: number; y: number; z: number }) {
    this.body = world.createRigidBody(rapier.RigidBodyDesc.dynamic().setCanSleep(false).setGravityScale(0).setTranslation(0, -500, 0));
    this.collider = world.createCollider(hull.setDensity(0).setFriction(.35).setRestitution(.08).setCollisionGroups(((CAR << 16) | (0xffff & ~GROUND & ~CAR)) >>> 0), this.body);
    this.body.setAdditionalMassProperties(massKg, com, inertia, { x: 0, y: 0, z: 0, w: 1 }, true);
    this.collider.setSensor(true);
    own.others.add(this.collider.handle);
  }

  /** News from its driver. */
  hear(c: CarState): void {
    const { state } = this;
    if (state && c.time <= state.time) return;
    const jumped = !state || state.jump !== c.jump;
    this.state = c;
    if (jumped) {
      this.body.setTranslation(c, true);
      this.body.setRotation({ x: c.qx, y: c.qy, z: c.qz, w: c.qw }, true);
      this.position.set(c.x, c.y, c.z);
      this.quaternion.set(c.qx, c.qy, c.qz, c.qw);
      this.ghost = true;
      this.collider.setSensor(true);
    }
  }

  /** Before each step of the world. `now` is the host's clock (s). */
  step(dt: number, now: number): void {
    const { state: c, body, goal, turn, q, v } = this;
    if (!c) return;
    this.age = now - c.time;
    const on = Math.min(STALE, Math.max(0, this.age));
    goal.set(c.x + c.vx * on, c.y + c.vy * on, c.z + c.vz * on);
    const spin = Math.hypot(c.wx, c.wy, c.wz) * on;
    turn.set(c.qx, c.qy, c.qz, c.qw);
    if (spin > 1e-4) turn.premultiply(q.setFromAxisAngle(v.set(c.wx, c.wy, c.wz).normalize(), spin));
    // no news: the car stands still where it was last carried to
    const live = this.age < STALE ? 1 : 0, p = body.translation(), r = body.rotation(), lv = body.linvel(), av = body.angvel();
    const met = this.touches();
    if (this.ghost && !this.near()) { this.ghost = false; this.collider.setSensor(false); }
    this.recoil = met ? RECOIL : Math.max(0, this.recoil - dt);
    const dx = goal.x - p.x, dy = goal.y - p.y, dz = goal.z - p.z;
    if (dx * dx + dy * dy + dz * dz > LOST * LOST) {
      body.setTranslation(goal, true);
      body.setRotation(turn, true);
      body.setLinvel({ x: c.vx * live, y: c.vy * live, z: c.vz * live }, true);
      body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      if (this.near()) { this.ghost = true; this.collider.setSensor(true); }
      return;
    }
    const most = (this.recoil > 0 ? SOFT : FORCE) * dt;
    v.set(c.vx * live + dx * PULL - lv.x, c.vy * live + dy * PULL - lv.y, c.vz * live + dz * PULL - lv.z);
    const need = v.length();
    if (need > most) v.multiplyScalar(most / need);
    body.setLinvel({ x: lv.x + v.x, y: lv.y + v.y, z: lv.z + v.z }, true);
    // the shortest turn to where it looks
    q.set(r.x, r.y, r.z, r.w).invert().premultiply(turn);
    if (q.w < 0) q.set(-q.x, -q.y, -q.z, -q.w);
    v.set(q.x, q.y, q.z).multiplyScalar(2 * PULL);
    v.set(c.wx * live + v.x - av.x, c.wy * live + v.y - av.y, c.wz * live + v.z - av.z);
    const twist = v.length(), mostTwist = (this.recoil > 0 ? SOFT : FORCE) * dt;
    if (twist > mostTwist) v.multiplyScalar(mostTwist / twist);
    body.setAngvel({ x: av.x + v.x, y: av.y + v.y, z: av.z + v.z }, true);
  }

  private touches(): boolean {
    let met = false;
    if (!this.collider.isSensor()) this.world.contactPair(this.own.body.collider(0), this.collider, (m) => { if (m.numSolverContacts()) met = true; });
    return met;
  }

  private near(): boolean {
    const a = this.own.body.translation(), b = this.body.translation(), c = this.own.body.collider(0);
    if (Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) > 7) return false;
    return c.shape.intersectsShape(c.translation(), c.rotation(), this.collider.shape, this.collider.translation(), this.collider.rotation());
  }

  /** Once per picture. */
  show(dt: number): void {
    const { state: c, body, v, q } = this;
    if (!c) return;
    const p = body.translation(), r = body.rotation(), ease = 1 - Math.exp(-dt * 25);
    this.position.lerp(v.set(p.x, p.y, p.z), this.position.distanceTo(v) > LOST ? 1 : ease);
    this.quaternion.slerp(q.set(r.x, r.y, r.z, r.w), ease);
    c.omega.forEach((w, i) => { this.wheels[i] = (this.wheels[i] + (this.age < STALE ? w : 0) * dt) % (2 * Math.PI); });
  }

  remove(): void {
    this.own.others.delete(this.collider.handle);
    this.world.removeRigidBody(this.body);
  }
}
