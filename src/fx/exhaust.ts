// Exhaust pops and flames, ported from the original's TickExhaust / EmitPop with fx.json `exhaust`:
// a pop sequence on a quick lift-off at revs, on hard upshifts and on downshifts off throttle, and
// the turbo cars' anti-lag crackle for a while after a lift. Every pop emits a `backfire` event
// (audio) and, when effects are on, flames and sparks at each pipe. Reads the car, never writes it.
import * as THREE from 'three/webgpu';
import type { Vehicle } from '../sim/vehicle';
import { events } from '../game/events';
import { hexList, lerp, ramp, type FxJson, type Rng } from './config';
import type { Pool } from './pool';

const CM = 0.01;
type Ex = Record<string, number | number[] | string | string[]>;

export class Exhaust {
  /** Draw flames and sparks (events fire either way). */
  visible = true;
  pops = 0;
  antilagPops = 0;
  private ex: Ex;
  private popScale: number;
  private extraPops: number;
  private antilag: boolean;
  /** Mouth and direction of each pipe, in the car's own axes. */
  private pipes: { at: THREE.Vector3; out: THREE.Vector3 }[];
  private nextPipe = 0;
  private smokeCfg: FxJson['smoke'];
  private smokeCols;
  private smokeAcc = 0;
  /** What a pop still has to come: a second tongue (`long` in m) or its smoke (0), in `wait` seconds. */
  private later: { wait: number; pipe: number; long: number }[] = [];
  /** 0..1: the engine runs rich, just after the throttle opened at low revs or a hard shift. */
  private soot = 0;
  private sparkCol;
  private popCooldown = 0;
  private sequenceCooldown = 0;
  private antilagCooldown = 0;
  private throttleHigh = 0;
  private prevThrottle = 0;
  private prevGear = 1;
  private pending = 0;
  private popTimer = 0;
  private liftTimer = -1;
  private antilagTimer = 0;
  private at = new THREE.Vector3();
  private back = new THREE.Vector3();
  private u = new THREE.Vector3();

  constructor(cfg: FxJson, carId: string, exhaustPosCm: number[][] | undefined, lengthM: number,
    private flames: Pool, private sparks: Pool, private smoke: Pool, private rng: Rng) {
    this.ex = cfg.exhaust;
    const car = cfg.cars[carId] ?? {};
    this.popScale = car.backfire_scale ?? 1;
    this.extraPops = this.popScale > 1.05 ? 1 : 0;
    this.antilag = !!car.antilag;
    // car-local UE cm (X forward, Y right, Z up) -> three metres (x forward, y up, z right)
    const pipes = exhaustPosCm?.length ? exhaustPosCm : [[(-lengthM * 100) / 2, 40, 25]];
    // a pipe in the flank blows to its side and a little back, any other straight back
    this.pipes = pipes.map(([x, y, z, flank]) => ({ at: new THREE.Vector3(x * CM, z * CM, y * CM), out: flank ? new THREE.Vector3(-0.45, 0.05, Math.sign(y)).normalize() : new THREE.Vector3(-1, 0, 0) }));
    this.smokeCfg = cfg.smoke;
    this.smokeCols = hexList(cfg.smoke.colors);
    this.sparkCol = hexList(this.ex.spark_color as string)[0];
  }

  private n(k: string, d: number): number {
    const v = this.ex[k];
    return typeof v === 'number' ? v : d;
  }
  private r(k: string, lo: number, hi: number): number {
    return this.rng.pick(this.ex[k] as [number, number] | undefined, lo, hi);
  }

  /** Once a frame: `pos`/`rot` = the drawn car pose. */
  update(veh: Vehicle, dt: number, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    if (dt <= 0) return;
    const t = veh.t, rng = this.rng;
    const rpm01 = veh.rpm / Math.max(1, t.maxRpm);
    const throttle = veh.input.throttle;
    const gear = veh.gear;
    this.popCooldown = Math.max(0, this.popCooldown - dt);
    this.sequenceCooldown = Math.max(0, this.sequenceCooldown - dt);
    this.throttleHigh = throttle > this.n('lift_from_throttle', 0.7) ? 0 : this.throttleHigh + dt;
    const liftTo = this.n('lift_to_throttle', 0.2);
    const lift = this.prevThrottle > liftTo && throttle <= liftTo && this.throttleHigh < this.n('lift_window_s', 0.25);
    this.antilagCooldown = Math.max(0, this.antilagCooldown - dt);
    if (lift) {
      if (this.antilagCooldown <= 0) {
        this.liftTimer = 0; // opens an anti-lag window (at most one per antilag_cooldown_s)
        this.antilagCooldown = this.n('antilag_cooldown_s', 2.5);
      }
      if (this.sequenceCooldown <= 0 && rpm01 > this.n('lift_rpm_norm', 0.6) && rng.next() < this.n('lift_chance', 0.75) * this.popScale) {
        this.sequenceCooldown = this.n('sequence_cooldown_s', 1.5);
        this.pending += rng.int(this.n('pops_min', 1), this.n('pops_max', 3) + this.extraPops);
        this.popTimer = rng.range(0.02, 0.08);
      }
    } else if (this.liftTimer >= 0) {
      this.liftTimer += dt;
    }
    if (this.later.length) this.follow(veh, dt, pos, rot);
    this.fumes(veh, dt, throttle, rpm01, gear > this.prevGear && this.prevGear >= 1, pos, rot);
    if (gear > this.prevGear && this.prevGear >= 1 && this.sequenceCooldown <= 0 && rpm01 > this.n('upshift_rpm_norm', 0.8)
      && rng.next() < this.n('upshift_chance', 0.4) * this.popScale) {
      // hard upshift
      this.sequenceCooldown = this.n('sequence_cooldown_s', 1.5);
      this.pending += 1 + this.extraPops;
      this.popTimer = 0.03;
    } else if (gear < this.prevGear && gear >= 1 && throttle < 0.5 && this.sequenceCooldown <= 0 && rpm01 > this.n('downshift_rpm_norm', 0.5)
      && rng.next() < this.n('downshift_chance', 0) * this.popScale) {
      // downshift off throttle
      this.sequenceCooldown = this.n('downshift_cooldown_s', 0.8);
      this.pending += rng.int(1, 2 + this.extraPops);
      this.popTimer = rng.range(0.05, 0.12);
    }
    this.prevGear = gear;
    this.prevThrottle = throttle;

    if (this.pending > 0 && this.popCooldown <= 0) {
      this.popTimer -= dt;
      if (this.popTimer <= 0) {
        this.pending--;
        this.popTimer = this.r('pop_gap_s', 0.07, 0.16);
        this.backfire(veh, Math.min(Math.max(rpm01 + 0.2, 0.5), 1.2), false, pos, rot);
      }
    }
    // anti-lag (turbo cars): crackle while off throttle at revs, for a while after each lift
    if (this.antilag && throttle < 0.2 && this.liftTimer >= 0 && this.liftTimer < this.n('antilag_window_s', 1.4)
      && rpm01 > this.n('antilag_rpm_norm', 0.4) && veh.speedKmh > 20) {
      this.antilagTimer -= dt;
      if (this.antilagTimer <= 0) {
        this.antilagTimer = 1 / Math.max(0.5, this.r('antilag_rate_hz', 5, 10));
        this.backfire(veh, rng.range(0.5, 0.9), true, pos, rot);
      }
    }
  }

  /** Thin blue-grey haze while it idles, a dark puff when the old carburettor gets a boot of throttle. */
  private fumes(veh: Vehicle, dt: number, throttle: number, rpm01: number, shifted: boolean, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    const S = this.smokeCfg, opened = Math.max(0, throttle - this.prevThrottle);
    this.soot = Math.min(1, Math.max(0, this.soot - dt * 1.7) + opened * (1.15 - rpm01) + (shifted ? 0.45 : 0));
    if (!this.visible) return;
    this.smokeAcc += (S.idle_rate + S.soot_rate * this.soot) * dt;
    if (this.smokeAcc < 1) return;
    while (this.smokeAcc >= 1) {
      this.smokeAcc -= 1;
      // the pipes take turns, from side to side
      const pipe = this.pipes[(this.nextPipe = (this.nextPipe + 1) % this.pipes.length)];
      this.puff(this.at.copy(pipe.at).applyQuaternion(rot).add(pos), this.back.copy(pipe.out).applyQuaternion(rot), veh.velocity, this.soot, 0.8 + 2.4 * throttle);
    }
  }

  private puff(at: THREE.Vector3, back: THREE.Vector3, V: THREE.Vector3, soot: number, push: number): void {
    const S = this.smokeCfg, rng = this.rng, [thin, dark] = this.smokeCols, some = () => rng.range(-0.25, 0.25);
    const gone = 1 - 0.92 * ramp(V.length() * 3.6, 12, 70); // the wind tears it apart
    this.smoke.emit({
      x: at.x, y: at.y, z: at.z,
      vx: V.x * 0.75 + back.x * push + some(), vy: V.y * 0.75 + 0.25 + some(), vz: V.z * 0.75 + back.z * push + some(),
      life: rng.pick(S.life_s, 0.7, 1.6) * gone, size0: rng.pick(S.size0_cm, 7, 14) * CM, size1: rng.pick(S.size1_cm, 55, 130) * CM,
      r: lerp(thin.r, dark.r, soot), g: lerp(thin.g, dark.g, soot), b: lerp(thin.b, dark.b, soot),
      opacity: lerp(S.opacity[0], S.opacity[1], soot) * gone, drag: 2.2, fadeIn: 0.06, fadeOutStart: 0.15,
    });
  }

  private backfire(veh: Vehicle, intensity: number, antilag: boolean, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    if (antilag) this.antilagPops++;
    else this.pops++;
    this.popCooldown = 0.04;
    const at = this.at.copy(this.pipes[0].at).applyQuaternion(rot).add(pos);
    this.own = true;
    events.emit('backfire', { pos: at.clone(), intensity, antilag });
    this.own = false;
    if (this.visible) this.emitPop(veh, intensity, antilag, pos, rot);
  }

  /**
   * Pops that someone else raised (the engine audio's rev-limiter pops, src/audio): draw their flames
   * too, so each pop has one sound and one flame. Called from the backfire listener (Fx).
   */
  external(veh: Vehicle, intensity: number, antilag: boolean, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    if (this.own || !this.visible) return;
    this.limiterPops++;
    this.emitPop(veh, intensity, antilag, pos, rot);
  }
  private own = false;
  limiterPops = 0;

  /**
   * A backfire is over in a few frames: a blue-white flash at the mouth and most times a ragged tongue, no two of the same
   * length or direction. Some only crack and spit sparks, some fire twice. The smoke comes after it.
   */
  private emitPop(veh: Vehicle, intensity: number, antilag: boolean, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    const rng = this.rng, V = veh.velocity, share = 1 / Math.sqrt(this.pipes.length), certain = rng.int(0, this.pipes.length - 1);
    const kind = rng.next(), dry = kind < (antilag ? 0.35 : 0.22), twice = kind > 0.8, strong = Math.min(1.15, 0.45 + 0.6 * intensity) * (antilag ? 0.75 : 1);
    for (const i of this.pipes.keys()) {
      if (i !== certain && rng.next() < 0.35) continue; // the gas does not reach every pipe
      const long = dry ? 0 : rng.range(0.24, 0.7) * strong * (i === certain ? 1 : rng.range(0.45, 0.9));
      this.burst(i, long, V, pos, rot);
      if (twice) this.later.push({ wait: rng.range(0.05, 0.1), pipe: i, long: Math.max(0.15, long * rng.range(0.4, 0.9)) });
      this.later.push({ wait: rng.range(0.05, 0.09), pipe: i, long: 0 });
      const { at, back } = this, sparks = Math.round((dry ? 7 : this.n('sparks', 2)) * intensity * share * rng.range(0.6, 1.6));
      for (let k = 0; k < sparks; k++) {
        const u = rng.unit(this.u);
        const d = u.set(back.x + u.x * 0.6, back.y + u.y * 0.6, back.z + u.z * 0.6).normalize().multiplyScalar(rng.range(3, 9));
        const size = rng.range(1.2, 2.2) * CM;
        this.sparks.emit({
          x: at.x, y: at.y, z: at.z,
          vx: V.x * 0.8 + d.x, vy: V.y * 0.8 + d.y + 1, vz: V.z * 0.8 + d.z,
          life: rng.range(0.1, 0.35), size0: size, size1: size, stretch: 4,
          r: this.sparkCol.r, g: this.sparkCol.g, b: this.sparkCol.b, emissive: this.n('spark_emissive', 40),
          drag: 2, gravity: 9.8, fadeIn: 0.01, fadeOutStart: 0.6,
        });
      }
    }
  }

  /** Point `at` and `back` at the mouth of a pipe. */
  private mouth(pipe: number, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    this.back.copy(this.pipes[pipe].out).applyQuaternion(rot);
    this.at.copy(this.pipes[pipe].at).applyQuaternion(rot).add(pos).addScaledVector(this.back, 0.015);
  }

  private follow(veh: Vehicle, dt: number, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    this.later = this.later.filter((l) => {
      if ((l.wait -= dt) > 0) return true;
      if (this.visible) {
        if (l.long) this.burst(l.pipe, l.long, veh.velocity, pos, rot);
        else { this.mouth(l.pipe, pos, rot); this.puff(this.at, this.back, veh.velocity, 0.95, 2.5); }
      }
      return false;
    });
  }

  /** Flash, light and, if `long` (m) is not 0, the tongue of one pipe. They move with the car: they burn at the pipe. */
  private burst(pipe: number, long: number, V: THREE.Vector3, pos: THREE.Vector3, rot: THREE.Quaternion): void {
    this.mouth(pipe, pos, rot);
    const { rng, at, back } = this, life = rng.range(0.045, 0.075) + 0.06 * long;
    const fire = (size0: number, size1: number, stretch: number, last: number, bright: number, bend = 0) => {
      const u = rng.unit(this.u);
      this.flames.emit({
        x: at.x, y: at.y, z: at.z, vx: V.x, vy: V.y, vz: V.z, life: last, size0, size1, stretch, along: { x: back.x + u.x * bend, y: back.y + u.y * bend + 0.05, z: back.z + u.z * bend },
        r: 1, g: 1, b: 1, emissive: bright, fadeIn: 0.01, fadeOutStart: 0.55,
      });
    };
    fire(1.4 + long, 1.6 + 1.6 * long, 0, life, 0.35 + 0.6 * long);
    fire(0.1, 0.16 + 0.12 * long, 1, 0.04, 1);
    if (!long) return;
    const wide = long * rng.range(0.42, 0.6);
    fire(wide * 0.6, wide, long / wide, life, 1, 0.22);
    if (rng.next() < 0.5) fire(wide * 0.35, wide * 0.6, (long * rng.range(0.5, 0.8)) / (wide * 0.6), life * 0.8, 0.8, 0.5);
  }
}
