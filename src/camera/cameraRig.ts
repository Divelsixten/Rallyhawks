// Pure mathematical rig for the dynamic rally chase camera:
//   - Critically damped SmoothDamp spring-damper follow with accel/brake lag
//   - Drift & slip-angle look-at offset toward the velocity vector
//   - Dynamic speed FOV curve (e.g. 60° -> 75° for chase view)
//   - Deterministic Perlin-noise rotational shake (roughness, slip, RPM)
//   - G-force roll, braking/accel pitch, suspension sway
//   - Downward landing & impact spring jolts
//   - Lens telemetry (motion blur, chromatic aberration, splash/gravel dirt)
//
// Zero Three.js renderer dependency so every formula is directly unit-testable.
import type { Surface } from '../sim/tuning';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface SpringState1D {
  value: number;
  vel: number;
}

export interface RigTelemetry {
  position: Vec3Like;
  forward: Vec3Like;
  velocity: Vec3Like;
  /** Normalized engine RPM (0..1+). */
  rpmNorm?: number;
  /** Combined wheel slip intensity (0..1+). */
  slip?: number;
  /** Current dominant surface roughness (0..1). */
  roughness?: number;
  /** Movement of the ground under the wheels (game/groundFeel.ts): up (m), pitch and roll (rad). */
  ground?: { up: number; pitch: number; roll: number };
  /** Dominant surface under the wheels. */
  surface?: Surface;
  /** Number of wheels in contact with the ground (0..4). */
  wheelsInContact?: number;
  /** Driver throttle input (0..1). */
  throttle?: number;
  /** Driver brake input (0..1). */
  brake?: number;
  /** Car yaw rate (deg/s, + = right). */
  yawRateDeg?: number;
  /** True while driving through a water ford. */
  inWater?: boolean;
  /** Car body slip angle (deg, + = right). */
  bodySlipDeg?: number;
}

export interface RigOutput {
  aimOffsetX: number;
  aimOffsetY: number;
  aimOffsetZ: number;
  /** Positive = pull camera back under hard acceleration; negative = catch up under braking (m). */
  armLagM: number;
  /** Vertical offset applied to camera rig from landing jolt & suspension sway (m). */
  rigOffsetY: number;
  /** Local additive Euler offsets in radians. */
  pitchRad: number;
  yawRad: number;
  rollRad: number;
  /** Lens & post-processing strengths (0..1). */
  motionBlur: number;
  chroma: number;
  lensDirt: number;
  dirtR: number;
  dirtG: number;
  dirtB: number;
}

export const SURFACE_ROUGHNESS: Record<Surface, number> = {
  tarmac: 0.08,
  snow: 0.28,
  gravel: 0.58,
  dirt: 0.74,
  grass: 0.88,
  rock: 1.0,
  water: 0.65,
  none: 0.22,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Critically damped spring-damper (Unity SmoothDamp).
 * Smoothly converges without erratic overshoot and stays stable at any frame rate.
 */
export function smoothDamp(
  current: number,
  target: number,
  state: SpringState1D,
  smoothTime: number,
  dt: number,
  maxSpeed = Infinity,
): number {
  if (dt <= 0) {
    state.value = current;
    return current;
  }
  const st = Math.max(0.0001, smoothTime);
  const omega = 2 / st;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

  let change = current - target;
  const originalTo = target;
  const maxChange = maxSpeed * st;
  change = clamp(change, -maxChange, maxChange);
  const clampedTarget = current - change;

  const temp = (state.vel + omega * change) * dt;
  state.vel = (state.vel - omega * temp) * exp;
  let output = clampedTarget + (change + temp) * exp;

  if ((originalTo - current > 0) === (output > originalTo)) {
    output = originalTo;
    state.vel = (output - originalTo) / dt;
  }
  state.value = output;
  return output;
}

// Deterministic 1D gradient Perlin noise (zero heap allocations, zero Math.random).
const PERLIN_GRAD = new Float32Array(256);
(() => {
  let s = 133791;
  for (let i = 0; i < 256; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    PERLIN_GRAD[i] = (s / 4294967296) * 2 - 1;
  }
})();

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/** Smooth deterministic 1D Perlin noise returning roughly [-1, 1]. */
export function perlin1D(x: number): number {
  const xi = Math.floor(x);
  const xf = x - xi;
  const i0 = xi & 255;
  const i1 = (xi + 1) & 255;
  const g0 = PERLIN_GRAD[i0] * xf;
  const g1 = PERLIN_GRAD[i1] * (xf - 1);
  return lerp(g0, g1, fade(xf)) * 2;
}

/** Dynamic vertical FOV curve: smoothly widens FOV from baseFov by up to maxAddDeg as speed rises. */
export function computeDynamicFov(baseFov: number, speedKmh: number, speedRefKmh: number, maxAddDeg: number): number {
  const t = clamp(Math.abs(speedKmh) / Math.max(speedRefKmh, 1), 0, 1);
  // gentle ease-in-out so cruising stays calm while top-speed gravel runs feel visceral
  const curve = t * t * (3 - 2 * t) * 0.75 + t * 0.25;
  return baseFov + maxAddDeg * clamp(curve, 0, 1);
}

/**
 * Shift the look-at target toward the car's horizontal velocity vector during a slide,
 * keeping the corner apex in frame instead of staring at the outside bank.
 */
export function computeSlipLookOffset(
  fwdX: number,
  fwdZ: number,
  velX: number,
  velZ: number,
  speedKmh: number,
  maxOffsetM = 3.2,
): { x: number; z: number; slipFactor: number } {
  const hSpeed = Math.hypot(velX, velZ);
  if (hSpeed < 1.5 || speedKmh < 12) return { x: 0, z: 0, slipFactor: 0 };

  const fLen = Math.hypot(fwdX, fwdZ) || 1;
  const fx = fwdX / fLen;
  const fz = fwdZ / fLen;
  const vx = velX / hSpeed;
  const vz = velZ / hSpeed;

  const forwardDot = fx * vx + fz * vz;
  if (forwardDot <= 0.1) return { x: 0, z: 0, slipFactor: 0 }; // reversing or spinning backward

  const diffX = vx - fx;
  const diffZ = vz - fz;
  const slipMag = Math.hypot(diffX, diffZ); // 0 straight .. ~1.3 big drift
  const speedWeight = smoothstep(14, 75, speedKmh);
  const slipFactor = clamp(slipMag * speedWeight * 1.15, 0, 1);
  const amount = slipFactor * maxOffsetM;
  const dLen = slipMag || 1;
  return {
    x: (diffX / dLen) * amount,
    z: (diffZ / dLen) * amount,
    slipFactor,
  };
}

/**
 * High-frequency deterministic Perlin shake angles driven by surface roughness, wheel slip, and RPM.
 * Attenuated naturally when airborne or stationary.
 */
export function computeShakeAngles(
  time: number,
  speedKmh: number,
  roughness: number,
  slip: number,
  rpmNorm: number,
  grounded: boolean,
  scale = 1,
): { pitch: number; yaw: number; roll: number } {
  const speedW = smoothstep(3, 55, Math.abs(speedKmh));
  const airFactor = grounded ? 1 : 0.12;
  const surfaceAmp = (roughness * 0.0042 + clamp(slip, 0, 1.5) * 0.0038) * speedW * airFactor;
  const rpmAmp = smoothstep(0.45, 1.0, rpmNorm) * 0.0014;
  const total = (surfaceAmp + rpmAmp) * scale;

  if (total < 1e-6) return { pitch: 0, yaw: 0, roll: 0 };

  const fSurface = 11.5 + roughness * 7.5;
  const fRpm = 24 + clamp(rpmNorm, 0, 1.2) * 18;

  const pitch = (perlin1D(time * fSurface + 1.3) * surfaceAmp + perlin1D(time * fRpm + 31.7) * rpmAmp) * scale;
  const yaw = (perlin1D(time * (fSurface * 0.85) + 17.9) * surfaceAmp * 0.72) * scale;
  const roll = (perlin1D(time * (fSurface * 1.08) + 47.1) * surfaceAmp * 1.15) * scale;

  return { pitch, yaw, roll };
}

export class CameraRig {
  private time = 0;
  private initialized = false;
  private prevSpeedFwd = 0;
  private accelSmooth = 0;
  private latGSmooth = 0;

  // Critically damped springs
  private lagSpring: SpringState1D = { value: 0, vel: 0 };
  private rollSpring: SpringState1D = { value: 0, vel: 0 };
  private pitchSpring: SpringState1D = { value: 0, vel: 0 };
  private swaySpring: SpringState1D = { value: 0, vel: 0 };
  private slipXSpring: SpringState1D = { value: 0, vel: 0 };
  private slipZSpring: SpringState1D = { value: 0, vel: 0 };

  // Downward landing / impact jolt oscillator
  private joltY = 0;
  private joltVelY = 0;
  private joltPitch = 0;
  private joltPitchVel = 0;

  // Lens dirt & optical effects
  private dirtLevel = 0;
  private dirtR = 0.62;
  private dirtG = 0.54;
  private dirtB = 0.42;
  private gravelAccum = 0;
  private motionBlur = 0;
  private chroma = 0;

  reset(): void {
    this.initialized = false;
    this.prevSpeedFwd = 0;
    this.accelSmooth = 0;
    this.latGSmooth = 0;
    this.lagSpring = { value: 0, vel: 0 };
    this.rollSpring = { value: 0, vel: 0 };
    this.pitchSpring = { value: 0, vel: 0 };
    this.swaySpring = { value: 0, vel: 0 };
    this.slipXSpring = { value: 0, vel: 0 };
    this.slipZSpring = { value: 0, vel: 0 };
    this.joltY = 0;
    this.joltVelY = 0;
    this.joltPitch = 0;
    this.joltPitchVel = 0;
    this.dirtLevel = 0;
    this.gravelAccum = 0;
    this.motionBlur = 0;
    this.chroma = 0;
  }

  /** Trigger a sharp downward spring jolt when landing from a jump or crest. */
  triggerLanding(strength: number): void {
    const s = clamp(strength, 0.25, 1.5);
    this.joltVelY -= 5.8 * s;
    this.joltPitchVel -= 0.42 * s;
  }

  /** Trigger a lighter rig kick on a hard collision. */
  triggerImpact(strength: number): void {
    const s = clamp(strength, 0.15, 1.5);
    this.joltVelY -= 2.1 * s;
    this.joltPitchVel -= 0.24 * s;
  }

  /** Trigger water/mud/gravel lens splatter. */
  triggerDirt(amount: number, kind: 'water' | 'mud' | 'gravel'): void {
    const next = clamp(this.dirtLevel + amount, 0, 1);
    const blend = next > 1e-4 ? clamp(amount / Math.max(next, 0.001), 0, 1) : 1;
    let tr = 0.64, tg = 0.56, tb = 0.43; // warm gravel dust
    if (kind === 'mud') {
      tr = 0.40; tg = 0.30; tb = 0.20;
    } else if (kind === 'water') {
      tr = 0.80; tg = 0.88; tb = 0.94;
    }
    this.dirtR = lerp(this.dirtR, tr, blend);
    this.dirtG = lerp(this.dirtG, tg, blend);
    this.dirtB = lerp(this.dirtB, tb, blend);
    this.dirtLevel = next;
  }

  /** Advance the rig by dt seconds. `effectScale` dials back sway/shake on overhead presets. */
  step(dtRaw: number, t: RigTelemetry, effectScale = 1): RigOutput {
    const dt = clamp(dtRaw, 0, 0.1);
    this.time += dt;

    const fwdX = t.forward.x;
    const fwdZ = t.forward.z;
    const fLen = Math.hypot(fwdX, fwdZ) || 1;
    const fx = fwdX / fLen;
    const fz = fwdZ / fLen;
    const fwdSpeed = t.velocity.x * fx + t.velocity.z * fz;
    const hSpeed = Math.hypot(t.velocity.x, t.velocity.z);
    const speedKmh = hSpeed * 3.6;

    const surface = t.surface ?? 'gravel';
    const roughness = t.roughness ?? SURFACE_ROUGHNESS[surface];
    const slip = clamp(t.slip ?? 0, 0, 1.6);
    const rpmNorm = clamp(t.rpmNorm ?? 0, 0, 1.2);
    const grounded = t.wheelsInContact === undefined ? true : t.wheelsInContact >= 1;
    const throttle = clamp(t.throttle ?? 0, 0, 1);
    const brake = clamp(t.brake ?? 0, 0, 1);
    const yawRateRad = ((t.yawRateDeg ?? 0) * Math.PI) / 180;

    if (!this.initialized || dt === 0) {
      this.prevSpeedFwd = fwdSpeed;
      this.initialized = true;
    } else {
      const rawAccel = clamp((fwdSpeed - this.prevSpeedFwd) / Math.max(dt, 0.001), -22, 22);
      this.prevSpeedFwd = fwdSpeed;
      this.accelSmooth = lerp(this.accelSmooth, rawAccel, clamp(dt * 8, 0, 1));
    }

    // 1. Longitudinal accel / brake spring-damper arm lag
    const accelG = clamp(this.accelSmooth / 9.81, -1.6, 1.4);
    const targetLag = (accelG * 1.9 + throttle * 0.35 - brake * 0.6) * effectScale;
    const armLagM = smoothDamp(this.lagSpring.value, targetLag, this.lagSpring, 0.24, dt, 18);

    // 2. Drift & slip-angle look-at offset toward velocity vector
    const slipOff = computeSlipLookOffset(fx, fz, t.velocity.x, t.velocity.z, speedKmh, 3.0 * effectScale);
    const aimOffsetX = smoothDamp(this.slipXSpring.value, slipOff.x, this.slipXSpring, 0.16, dt, 25);
    const aimOffsetZ = smoothDamp(this.slipZSpring.value, slipOff.z, this.slipZSpring, 0.16, dt, 25);

    // 3. G-force roll & braking/accel pitch + suspension sway
    const rawLatG = clamp((fwdSpeed * yawRateRad) / 9.81, -2.0, 2.0);
    this.latGSmooth = lerp(this.latGSmooth, rawLatG, clamp(dt * 9, 0, 1));
    // Tilt gently into turns (~±3.2° max in chase view)
    const targetRoll = clamp(this.latGSmooth * 0.05, -0.075, 0.075) * effectScale;
    // Pitch down under heavy braking, gently up under hard throttle
    const targetPitch = clamp(accelG * 0.034 - brake * 0.026 + throttle * 0.009, -0.062, 0.04) * effectScale;
    const rollG = smoothDamp(this.rollSpring.value, targetRoll, this.rollSpring, 0.16, dt, 2.0);
    const pitchG = smoothDamp(this.pitchSpring.value, targetPitch, this.pitchSpring, 0.18, dt, 2.0);

    // Subtle vertical suspension breathing on uneven gravel/dirt
    const swayAmp = grounded ? roughness * smoothstep(8, 80, speedKmh) * 0.045 * effectScale : 0;
    const swayTarget = (perlin1D(this.time * 4.8 + 73.1) * swayAmp) + (perlin1D(this.time * 11.2 + 12.7) * swayAmp * 0.45);
    const swayY = smoothDamp(this.swaySpring.value, swayTarget, this.swaySpring, 0.09, dt, 4.0);

    // 4. Downward landing / impact jolt spring (stiff drop, smooth recovery)
    if (dt > 0) {
      const kY = 105;
      const dY = 14.5;

      const kP = 92;
      const dP = 13.0;
      // a long frame in parts: in one go the springs would swing up instead of calming down
      const parts = Math.ceil(dt / 0.034), h = dt / parts;
      for (let i = 0; i < parts; i++) {
        this.joltVelY += (-kY * this.joltY - dY * this.joltVelY) * h;
        this.joltY = clamp(this.joltY + this.joltVelY * h, -0.75, 0.35);
        this.joltPitchVel += (-kP * this.joltPitch - dP * this.joltPitchVel) * h;
        this.joltPitch = clamp(this.joltPitch + this.joltPitchVel * h, -0.09, 0.06);
      }
    }

    // 5. Perlin noise shake (wheel slip, surface roughness, engine RPM)
    const shake = computeShakeAngles(this.time, speedKmh, roughness, slip, rpmNorm, grounded, effectScale);

    // 6. Lens feedback: motion blur, top-speed chromatic aberration, water/gravel lens dirt
    const mbTarget = smoothstep(50, 195, speedKmh) * (0.45 + 0.55 * effectScale);
    this.motionBlur = lerp(this.motionBlur, mbTarget, clamp(dt * 5.5, 0, 1));

    const caTarget = smoothstep(115, 210, speedKmh) * clamp(effectScale, 0.15, 1);
    this.chroma = lerp(this.chroma, caTarget, clamp(dt * 4.5, 0, 1));

    // Gentle passive gravel/dirt kick-up splatter when sliding fast on loose surfaces
    if (grounded && (surface === 'gravel' || surface === 'dirt') && speedKmh > 55 && slip > 0.35) {
      this.gravelAccum += dt * (slip - 0.3) * smoothstep(55, 140, speedKmh) * 0.28;
      if (this.gravelAccum > 0.35) {
        this.triggerDirt(0.24, surface === 'dirt' ? 'mud' : 'gravel');
        this.gravelAccum = 0;
      }
    } else if (t.inWater && speedKmh > 18) {
      this.triggerDirt(dt * 0.3, 'water');
    } else {
      this.gravelAccum = Math.max(0, this.gravelAccum - dt * 0.25);
    }
    // Natural decay of lens dirt/droplets over ~3 s
    this.dirtLevel = Math.max(0, this.dirtLevel - dt * 0.32);

    return {
      aimOffsetX,
      aimOffsetY: 0,
      aimOffsetZ,
      armLagM,
      rigOffsetY: (this.joltY + swayY + (t.ground?.up ?? 0)) * effectScale,
      pitchRad: pitchG + this.joltPitch * effectScale + shake.pitch + (t.ground?.pitch ?? 0) * effectScale,
      yawRad: shake.yaw,
      rollRad: rollG + shake.roll + (t.ground?.roll ?? 0) * effectScale,
      motionBlur: this.motionBlur,
      chroma: this.chroma,
      lensDirt: this.dirtLevel,
      dirtR: this.dirtR,
      dirtG: this.dirtG,
      dirtB: this.dirtB,
    };
  }
}
