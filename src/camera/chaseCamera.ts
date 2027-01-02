// Dynamic rally chase camera (camera.json + cameraRig.ts).
// Spring-damper follow, slip-angle look offset, dynamic FOV (60° -> 75° on chase),
// Perlin shake (roughness / slip / RPM), G-force roll/pitch sway, landing & impact jolts,
// and lens telemetry for the post-processing stack.
import * as THREE from 'three/webgpu';
import type { CameraData } from '../data';
import type { Surface } from '../sim/tuning';
import { kmh } from '../ue';
import { Cockpit, type Neck } from './cockpit';
import { CameraRig, computeDynamicFov, smoothDamp, type SpringState1D } from './cameraRig';

/** UE FMath::FInterpTo. */
export function interpTo(cur: number, target: number, dt: number, speed: number): number {
  if (speed <= 0) return target;
  return cur + (target - cur) * Math.min(Math.max(dt * speed, 0), 1);
}

function interpAngle(cur: number, target: number, dt: number, speed: number): number {
  let d = target - cur;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  return cur + d * Math.min(Math.max(dt * speed, 0), 1);
}

/** How near the chase camera may come to the car's middle (m): behind it, above it, above the ground. */
const KEEP = { back: 5, up: 2.1, ground: 1.5 };
/** It stays this far from a wall, and comes no nearer to the car than this, wall or not (m). */
const WALL = .45, NEAREST = 2.7;
/** The larger of two, rounded off over `k` on both sides, so that a limit is never felt as a stop. */
const soft = (x: number, floor: number, k: number) => x >= floor + k ? x : x <= floor - k ? floor : floor + (x - floor + k) ** 2 / (4 * k);

export interface CarState {
  position: THREE.Vector3;
  /** Horizontal unit vector the nose points along. */
  forward: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Optional dynamic telemetry for shake, sway, slip-angle framing, and lens effects. */
  rpmNorm?: number;
  slip?: number;
  roughness?: number;
  /** Movement of the ground under the wheels (game/groundFeel.ts). */
  ground?: { up: number; pitch: number; roll: number };
  surface?: Surface;
  wheelsInContact?: number;
  throttle?: number;
  brake?: number;
  /** Pull of the engine on the steering, -1..1. */
  tug?: number;
  yawRateDeg?: number;
  inWater?: boolean;
  bodySlipDeg?: number;
  /** Looking round with the mouse (rad, + = right / up). */
  free?: { yaw: number; pitch: number };
  /** Acceleration (m/s²) ahead and to the right, as felt in the car. */
  accel?: { ahead: number; right: number };
  /** How the driver holds his head (car/driver.ts). */
  neck?: Neck;
}

export interface LensTelemetry {
  motionBlur: number;
  chroma: number;
  lensDirt: number;
  dirtR: number;
  dirtG: number;
  dirtB: number;
  carScreenX: number;
  carScreenY: number;
  isChase: boolean;
  /** From the driver's seat: nothing sticks to the lens and nothing is out of focus. */
  inside: boolean;
}

export class ChaseCamera {
  readonly camera: THREE.PerspectiveCamera;
  readonly rig = new CameraRig();
  readonly lens: LensTelemetry = {
    motionBlur: 0,
    chroma: 0,
    lensDirt: 0,
    dirtR: 0.64,
    dirtG: 0.56,
    dirtB: 0.43,
    carScreenX: 0.5,
    carScreenY: 0.35,
    isChase: true,
    inside: false,
  };
  preset: number;
  /** The driver's eyes in the car; without it there is no view from inside. */
  seat: THREE.Object3D | null = null;
  private readonly cockpit = new Cockpit();

  private heading = 0; // horizontal look angle: atan2(z, x)
  private alpha = 0; // smoothed speed effect, v / speed_ref
  private aim = new THREE.Vector3();
  private aimXS: SpringState1D = { value: 0, vel: 0 };
  private aimYS: SpringState1D = { value: 0, vel: 0 };
  private aimZS: SpringState1D = { value: 0, vel: 0 };
  private snapped = false;

  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private readonly tmpFrom = new THREE.Vector3();
  private readonly tmpWay = new THREE.Vector3();
  private proj = new THREE.Vector3();
  private euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private shakeQ = new THREE.Quaternion();

  constructor(private cfg: CameraData, aspect: number) {
    this.preset = cfg.default_preset;
    this.camera = new THREE.PerspectiveCamera(cfg.presets[this.preset].fov_v_deg, aspect, 0.5, 10500);
    this.lens.isChase = this.presetName === 'chase';
  }

  get inside(): boolean {
    return this.presetName === 'cockpit';
  }

  get presetName(): string {
    return this.cfg.presets[this.preset].name;
  }

  cycle(): void {
    do this.preset = (this.preset + 1) % this.cfg.presets.length;
    while (this.inside && !this.seat);
    this.cockpit.reset();
    this.lens.isChase = this.presetName === 'chase';
  }

  /** The settings' camera row (-1 = camera.json's default preset). */
  setPreset(i: number): void {
    this.preset = i >= 0 && i < this.cfg.presets.length ? i : this.cfg.default_preset;
    this.lens.isChase = this.presetName === 'chase';
  }

  /** Reset spring velocities when teleporting / restarting a stage. */
  snap(): void {
    this.snapped = false;
    this.rig.reset();
    this.cockpit.reset();
    this.aimXS = { value: 0, vel: 0 };
    this.aimYS = { value: 0, vel: 0 };
    this.aimZS = { value: 0, vel: 0 };
  }

  triggerLanding(strength: number): void {
    this.rig.triggerLanding(strength);
  }

  triggerImpact(strength: number): void {
    this.rig.triggerImpact(strength);
  }

  triggerSplash(strength = 0.75): void {
    this.rig.triggerDirt(strength, 'water');
  }

  triggerDirt(amount: number, kind: 'water' | 'mud' | 'gravel' = 'gravel'): void {
    this.rig.triggerDirt(amount, kind);
  }

  /** Height of the ground, to stay above it. */
  groundAt: ((x: number, z: number) => number) | null = null;

  /** How far the way is clear of walls from a point along a direction, at most `most` (m). */
  clear: ((from: THREE.Vector3, way: THREE.Vector3, most: number) => number) | null = null;
  /** Share of its way back that the camera keeps because of a wall, 1 = all of it. */
  private room = 1;

  /** The settings' field of view (vertical degrees; 0 = the preset's own). */
  fovOverride = 0;

  update(dt: number, car: CarState): void {
    const c = this.cfg;
    const p = c.presets[this.preset];
    const isChase = p.name === 'chase';
    const near = this.inside ? .06 : .5;
    if (this.camera.near !== near) {
      this.camera.near = near;
      this.camera.updateProjectionMatrix();
    }
    const effectScale = 1;

    const vel = this.tmp.set(car.velocity.x, 0, car.velocity.z);
    const speed = vel.length();
    const speedKmh = kmh(speed);
    const forwardMoving = vel.dot(car.forward) > 0;

    // Step physical rig (springs, slip offset, Perlin shake, G-force sway, landing jolt, lens FX)
    const rigOut = this.rig.step(dt, car, effectScale);

    // Yaw: follow mostly the velocity vector above threshold so drifts frame the apex naturally
    const dir = this.tmp2.copy(car.forward);
    if (speedKmh > c.yaw_follow_min_kmh && forwardMoving) {
      const slipBoost = Math.min(Math.abs(car.bodySlipDeg ?? 0) / 40, 1) * 0.14 * effectScale;
      const w = Math.min(c.yaw_velocity_weight + slipBoost, 0.96);
      dir.multiplyScalar(1 - w).addScaledVector(vel, w / speed).normalize();
    }
    const targetHeading = Math.atan2(dir.z, dir.x);

    const alphaTarget = Math.min(speedKmh / c.speed_ref_kmh, 1);
    if (!this.snapped) {
      this.heading = targetHeading;
      this.alpha = alphaTarget;
    } else {
      this.heading = interpAngle(this.heading, targetHeading, dt, c.yaw_follow_speed);
      this.alpha = interpTo(this.alpha, alphaTarget, dt, c.speed_smoothing);
    }

    const hx = Math.cos(this.heading);
    const hz = Math.sin(this.heading);

    // Aim point: pivot ahead along heading + velocity look-ahead + drift slip-angle apex offset
    const look = vel.multiplyScalar(p.look_ahead_s);
    if (look.length() > p.look_ahead_max_m) look.setLength(p.look_ahead_max_m);
    const ax = car.position.x + hx * p.pivot_ahead_m + look.x + rigOut.aimOffsetX;
    const ay = car.position.y + rigOut.aimOffsetY;
    const az = car.position.z + hz * p.pivot_ahead_m + look.z + rigOut.aimOffsetZ;

    if (!this.snapped || dt === 0) {
      this.aim.set(ax, ay, az);
      this.aimXS = { value: ax, vel: 0 };
      this.aimYS = { value: ay, vel: 0 };
      this.aimZS = { value: az, vel: 0 };
      this.snapped = true;
    } else {
      // SmoothDamp critically damped spring-damper follow (lags subtly on launch, catches up cleanly)
      const smoothXZ = Math.max(0.05, 1.05 / Math.max(c.position_lag_speed, 1));
      const smoothY = Math.max(0.08, 0.52 / Math.max(c.height_damping, 0.5));
      // the spring trails by speed x smoothXZ; keep a little of that, or the car runs away from the camera at speed
      const lead = smoothXZ * .8, lx = car.velocity.x * lead, lz = car.velocity.z * lead;
      this.aim.x = smoothDamp(this.aim.x, ax + lx, this.aimXS, smoothXZ, dt, 180);
      this.aim.z = smoothDamp(this.aim.z, az + lz, this.aimZS, smoothXZ, dt, 180);
      // up a hill the aim would sink below the car; in the air it may trail, so that a jump shows
      const climb = (car.wheelsInContact ?? 4) > 0 ? car.velocity.y * smoothY * .75 : 0;
      this.aim.y = smoothDamp(this.aim.y, ay + climb, this.aimYS, smoothY, dt, 60);
    }

    const a = this.alpha;
    // Dynamic arm: subtle base pull-back at speed + spring-damper acceleration lag / braking catch-up
    const arm = Math.max(4, p.arm_m * (1 + c.speed_arm_scale * a) + rigOut.armLagM);
    // looking round, the camera circles the car itself instead of the point ahead of it
    const round = car.free?.yaw ?? 0, tilt = car.free?.pitch ?? 0, about = Math.min(1, Math.abs(round) / 1.2);
    const pitch = Math.min(Math.max(((p.pitch_deg + c.speed_pitch_add_deg * a) * Math.PI) / 180 + tilt, -1.25), Math.max(.05, tilt * .3));
    const aim = this.tmp2.set(hx, 0, hz).multiplyScalar(-p.pivot_ahead_m * about).add(this.aim);
    const vx = Math.cos(this.heading + round), vz = Math.sin(this.heading + round);
    const cp = Math.cos(pitch);

    // Camera sits back along the look direction with downward landing jolt & suspension breathing
    this.camera.position.set(
      aim.x - vx * cp * arm,
      aim.y - Math.sin(pitch) * arm + rigOut.rigOffsetY,
      aim.z - vz * cp * arm,
    );
    if (isChase) {
      const at = this.camera.position, back = (car.position.x - at.x) * vx + (car.position.z - at.z) * vz, more = soft(back, KEEP.back, .7) - back;
      at.x -= vx * more;
      at.z -= vz * more;
      at.y = car.position.y + soft(at.y - car.position.y, KEEP.up - Math.max(0, tilt) * 2, .4);
      if (this.groundAt) { const g = this.groundAt(at.x, at.z); at.y = g + soft(at.y - g, KEEP.ground, .3); }
      if (this.clear) {
        // not into a house: close up at once, and back again without haste
        const from = this.tmpFrom.copy(car.position).setY(car.position.y + 1.1), way = this.tmpWay.subVectors(at, from), far = way.length(), free = this.clear(from, way.divideScalar(far), far + WALL) - WALL;
        const fits = Math.min(1, Math.max(free, NEAREST) / far);
        this.room = dt === 0 || fits < this.room ? fits : Math.min(fits, this.room + (fits - this.room) * (1 - Math.exp(-dt * 3)));
        if (this.room < .999) at.copy(from).addScaledVector(way, far * this.room).setY(at.y + (1 - this.room) * .9);
      }
    }
    this.camera.lookAt(aim);
    // Leave some clear sky above the ridge line without lowering the camera over crests.
    if (isChase) this.camera.rotateX(.057);

    // Apply local camera-space rotational feedback: G-force roll, braking pitch, landing kick, Perlin shake
    this.euler.set(rigOut.pitchRad, rigOut.yawRad, rigOut.rollRad + (car.tug ?? 0) * .0035 * effectScale, 'YXZ');
    this.shakeQ.setFromEuler(this.euler);
    this.camera.quaternion.multiply(this.shakeQ);

    // the outside view keeps running underneath, so that switching back finds it in place
    if (this.inside && this.seat) {
      const f = car.forward, v = car.velocity, along = f.x * v.x + f.z * v.z;
      this.cockpit.place(dt, this.camera, this.seat, {
        ahead: car.accel?.ahead ?? 0, right: car.accel?.right ?? 0, speedKmh, yawRateDeg: car.yawRateDeg ?? 0, rig: rigOut, free: car.free, neck: car.neck,
        drift: along > 1 ? Math.atan2(f.x * v.z - f.z * v.x, along) * 180 / Math.PI : 0,
      });
    }

    // Dynamic FOV: widens smoothly with speed (e.g. 60° -> 75° on chase preset)
    const baseFov = this.fovOverride > 1 ? this.fovOverride : p.fov_v_deg;
    const maxFovAdd = p.speed_fov_add_deg ?? c.speed_fov_add_deg;
    const fov = computeDynamicFov(baseFov, speedKmh, c.speed_ref_kmh, maxFovAdd);
    if (Math.abs(this.camera.fov - fov) > 1e-4) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }

    // Project car center into normalized screen UV [0..1] for car-protected radial motion blur
    this.camera.updateMatrixWorld(false);
    this.proj.copy(car.position);
    this.proj.y += 0.85;
    this.proj.project(this.camera);
    const sx = Math.min(Math.max(this.proj.x * 0.5 + 0.5, 0.05), 0.95);
    const sy = Math.min(Math.max(this.proj.y * 0.5 + 0.5, 0.05), 0.95);

    const outside = this.inside ? 0 : 1;
    this.lens.motionBlur = rigOut.motionBlur * outside;
    this.lens.chroma = rigOut.chroma * outside;
    this.lens.lensDirt = rigOut.lensDirt * outside;
    this.lens.inside = this.inside;
    this.lens.dirtR = rigOut.dirtR;
    this.lens.dirtG = rigOut.dirtG;
    this.lens.dirtB = rigOut.dirtB;
    this.lens.carScreenX = sx;
    this.lens.carScreenY = sy;
    this.lens.isChase = isChase;
  }
}
