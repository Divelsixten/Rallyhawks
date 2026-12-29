// Exaggerated "Arcade Hero" & Group B jump/airtime/deflection physics (pure math, testable without Rapier/DOM).
import { clamp, lerp, ramp } from './vehicle';

export interface LaunchInput {
  wasGrounded: boolean;
  isGrounded: boolean;
  forwardSpeedMs: number;
  verticalVelMs: number;
  /** Pitch slope of the nose (forward.y, + = pointing up). */
  forwardUpY: number;
  cooldownS: number;
}

/**
 * Boosted Group B launch impulse (m/s upward) when leaving a steep crest at speed.
 * Returns 0 if not eligible.
 */
export function computeLaunchImpulse(inp: LaunchInput): number {
  if (!inp.wasGrounded || inp.isGrounded || inp.cooldownS > 0) return 0;
  if (inp.forwardSpeedMs < 13 || inp.verticalVelMs < 0.75) return 0;
  const speedW = ramp(inp.forwardSpeedMs, 13, 36);
  const crestW = ramp(inp.verticalVelMs, 0.75, 4.8);
  const pitchBonus = clamp(inp.forwardUpY * 1.4, 0, 0.65);
  return clamp((1.9 + 2.6 * crestW + pitchBonus) * (0.45 + 0.55 * speedW), 0, 4.8);
}

/**
 * Landing compression reward: extra duration (s) of boost/grip granted after touching down from a jump.
 */
export function computeLandingBoostDuration(airTimeS: number): number {
  if (airTimeS < 0.28) return 0;
  return clamp(0.4 + (airTimeS - 0.28) * 0.35, 0.4, 0.78);
}

/**
 * Magnetic downforce (N) while wheels touch the road so bumpy corners can be taken at high speed.
 * Immediately returns 0 when airborne so jumps stay dramatic and floaty.
 */
export function computeMagneticDownforce(massKg: number, speedMs: number, wheelsInContact: number): number {
  if (wheelsInContact <= 0 || speedMs < 4) return 0;
  const contactFrac = clamp(wheelsInContact / 4, 0.35, 1);
  const speedW = ramp(speedMs, 4, 34);
  // Up to ~1.15 g extra magnetic stick at high speed on bumpy ground
  return massKg * 9.81 * 1.15 * speedW * contactFrac;
}

/**
 * Drift-snap & forward push acceleration (m/s^2 along the car's nose) while sliding sideways on throttle,
 * so drifting feels fast and propels the car out of hairpins instead of bogging down.
 */
export function computeDriftForwardPush(
  bodySlipDeg: number,
  throttle: number,
  forwardSpeedMs: number,
  wheelsInContact: number,
): number {
  if (wheelsInContact < 2 || throttle < 0.15 || forwardSpeedMs < 3) return 0;
  const absSlip = Math.abs(bodySlipDeg);
  if (absSlip < 9) return 0;
  const slipW = ramp(absSlip, 9, 34) * (1 - ramp(absSlip, 65, 95) * 0.6);
  const spdW = ramp(forwardSpeedMs, 3, 18);
  return 6.8 * slipW * clamp(throttle, 0, 1) * spdW;
}

/**
 * Mid-air pitch & roll control (rad/s^2) from throttle/brake and steering,
 * letting the player line up smooth landings like Trackmania / GTA.
 */
export function computeAirRotationControl(
  throttle: number,
  brake: number,
  steer: number,
): { pitchAccel: number; rollAccel: number; yawAccelDeg: number } {
  // Throttle pitches nose slightly down or levels back depending on feel?
  // Rally/arcade standard: throttle = gentle nose up, brake = nose down; steer = gentle roll + yaw.
  const pitchAccel = (throttle - brake) * 2.15;
  const rollAccel = -steer * 2.3;
  const yawAccelDeg = steer * 42;
  return { pitchAccel, rollAccel, yawAccelDeg };
}

/**
 * Auto-level blend strength toward the ground normal right before touchdown (vs flat world up).
 */
export function computeLandingAlignWeight(heightAboveGroundM: number | null, verticalVelMs: number): number {
  if (heightAboveGroundM === null || heightAboveGroundM > 8.5) return 0;
  const closeW = 1 - ramp(heightAboveGroundM, 1.2, 8.5);
  const descendW = verticalVelMs < 1.5 ? lerp(0.55, 1, ramp(-verticalVelMs, 0, 6)) : 0.2;
  return clamp(closeW * descendW, 0, 1);
}

export interface DeflectResult {
  vx: number;
  vy: number;
  vz: number;
  deflected: boolean;
  impactKmh: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Crash forgiveness: when a non-ground collision causes a harsh velocity drop, deflect the car along
 * the obstacle tangent, preserving 78–86% of tangential speed and bouncing gently outward instead
 * of coming to a dead stop.
 */
export function computeWallDeflection(
  prevVx: number, prevVy: number, prevVz: number,
  postVx: number, postVy: number, postVz: number,
  upY: number,
  minDeltaMs = 1.6,
): DeflectResult {
  const dx = postVx - prevVx;
  const dy = postVy - prevVy;
  const dz = postVz - prevVz;
  const dLen = Math.hypot(dx, dy, dz);
  if (dLen < minDeltaMs) {
    return { vx: postVx, vy: postVy, vz: postVz, deflected: false, impactKmh: 0, nx: 0, ny: 0, nz: 0 };
  }
  const nx = dx / dLen;
  const ny = dy / dLen;
  const nz = dz / dLen;
  // Ignore ground landings (pushing mainly upward while upright)
  if (ny > 0.62 && upY > 0.45) {
    return { vx: postVx, vy: postVy, vz: postVz, deflected: false, impactKmh: 0, nx, ny, nz };
  }
  const prevHoriz = Math.hypot(prevVx, prevVz);
  if (prevHoriz < 3.5) {
    return { vx: postVx, vy: postVy, vz: postVz, deflected: false, impactKmh: 0, nx, ny, nz };
  }
  // Only intervene if the collision wiped out a large share of forward/horizontal speed
  const postHoriz = Math.hypot(postVx, postVz);
  const lossFrac = 1 - postHoriz / prevHoriz;
  if (lossFrac < 0.28) {
    return { vx: postVx, vy: postVy, vz: postVz, deflected: false, impactKmh: 0, nx, ny, nz };
  }
  // Project previous velocity onto the tangent plane of the horizontal impact normal
  const hLen = Math.hypot(nx, nz);
  if (hLen < 0.15) {
    return { vx: postVx, vy: postVy, vz: postVz, deflected: false, impactKmh: 0, nx, ny, nz };
  }
  const hnx = nx / hLen;
  const hnz = nz / hLen;
  const vn = prevVx * hnx + prevVz * hnz;
  // Angle of impact (0 = pure side scrape, 1 = dead head-on): friction tilts inferred normal backward,
  // so also keep a strong forward tangent component based on post direction when glancing.
  const headOnFrac = clamp(Math.abs(vn) / prevHoriz, 0, 1);
  let tvx = prevVx - hnx * vn;
  let tvz = prevVz - hnz * vn;
  let tLen = Math.hypot(tvx, tvz);
  const desiredSlide = prevHoriz * lerp(0.84, 0.42, headOnFrac);
  if (tLen > 0.2) {
    const sc = Math.max(tLen * 0.85, desiredSlide) / tLen;
    tvx *= sc;
    tvz *= sc;
  } else if (postHoriz > 0.2) {
    tvx = (postVx / postHoriz) * desiredSlide;
    tvz = (postVz / postHoriz) * desiredSlide;
  }
  // Gentle outward bounce away from the wall so the car never glues into the barrier
  const bounce = clamp(Math.abs(vn) * 0.28, 1.4, 5.2);
  const vx = tvx + hnx * bounce;
  const vz = tvz + hnz * bounce;
  // Keep vertical velocity mild (avoid sky-rocketing from a wall clip)
  const vy = clamp(postVy, -8, Math.max(prevVy + 0.6, 2.2));
  return {
    vx, vy, vz,
    deflected: true,
    impactKmh: dLen * 3.6,
    nx: hnx, ny: 0, nz: hnz,
  };
}
