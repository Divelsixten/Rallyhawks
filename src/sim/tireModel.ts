// Pure physics helpers for rally vehicle dynamics:
//   - Pacejka Magic Formula tire curves with per-surface lateral vs. longitudinal multipliers
//   - Dynamic longitudinal & lateral weight transfer (load distribution + tire load sensitivity)
//   - Acceleration / deceleration Limited-Slip Differentials (LSD) + AWD center bias coupling
//   - Non-linear input filtering curve (input^1.5)
//
// Zero Rapier or Three.js renderer dependency so every equation is cleanly unit-testable.
import type { Surface } from './tuning';

export interface SurfaceTireProfile {
  /** Pacejka stiffness factor B (controls initial slope). */
  B: number;
  /** Pacejka shape factor C (higher = sharper drop past peak, e.g. tarmac snap-oversteer). */
  C: number;
  /** Pacejka curvature factor E (shapes peak width and progressive breakaway). */
  E: number;
  /** Separate lateral grip multiplier relative to base surface friction. */
  latMult: number;
  /** Separate longitudinal grip multiplier relative to base surface friction. */
  longMult: number;
  /** Residual grip fraction kept far past peak slip (gravel stays predictable, tarmac drops harder). */
  tailFloor: number;
}

export const SURFACE_TIRE_PROFILE: Record<Surface, SurfaceTireProfile> = {
  // Tarmac: razor-sharp initial bite, highest peak, sharper drop-off past peak (snap-oversteer if overdriven)
  tarmac: { B: 1.18, C: 1.62, E: 0.42, latMult: 1.05, longMult: 1.08, tailFloor: 0.72 },
  // Gravel: forgiving wide plateau with strong predictable sideways bite at high slip angles
  gravel: { B: 1.04, C: 1.32, E: -0.35, latMult: 0.96, longMult: 1.02, tailFloor: 0.86 },
  // Dirt: slightly looser laterally, strong longitudinal braking dig
  dirt: { B: 1.06, C: 1.36, E: -0.25, latMult: 0.92, longMult: 1.00, tailFloor: 0.83 },
  // Snow: gentle progressive slide with decent straight-line braking bite
  snow: { B: 0.98, C: 1.28, E: -0.45, latMult: 0.88, longMult: 0.94, tailFloor: 0.84 },
  // Grass: slick & progressive
  grass: { B: 0.92, C: 1.24, E: -0.50, latMult: 0.80, longMult: 0.84, tailFloor: 0.76 },
  // Rock: firm grip close to rough tarmac
  rock: { B: 1.12, C: 1.54, E: 0.25, latMult: 1.00, longMult: 1.02, tailFloor: 0.76 },
  // Water: very slick hydroplaning feel
  water: { B: 0.88, C: 1.20, E: -0.60, latMult: 0.72, longMult: 0.76, tailFloor: 0.68 },
  none: { B: 1.0, C: 1.4, E: 0.0, latMult: 1.0, longMult: 1.0, tailFloor: 0.8 },
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function pacejkaRaw(s: number, B: number, C: number, E: number): number {
  const bx = B * s;
  return Math.sin(C * Math.atan(bx - E * (bx - Math.atan(bx))));
}

// Precompute exact peak value and peak slip coordinate per surface so every curve peaks cleanly at s = 1.0.
const PEAK_NORM: Record<Surface, number> = {} as Record<Surface, number>;
const PEAK_X: Record<Surface, number> = {} as Record<Surface, number>;
for (const key of Object.keys(SURFACE_TIRE_PROFILE) as Surface[]) {
  const p = SURFACE_TIRE_PROFILE[key];
  let best = 0;
  let bestX = 1;
  for (let i = 1; i <= 400; i++) {
    const sx = i / 40;
    const val = pacejkaRaw(sx, p.B, p.C, p.E);
    if (val > best) {
      best = val;
      bestX = sx;
    }
  }
  PEAK_NORM[key] = best > 1e-4 ? best : 1;
  PEAK_X[key] = bestX;
}

/**
 * Normalized Pacejka Magic Formula tire grip curve for combined slip magnitude `s >= 0`
 * (where `s = 1.0` corresponds to exact peak grip = 1.0 on that surface).
 * Rises smoothly before peak and falls off progressively afterward without binary snapping.
 */
export function pacejkaGrip(slipMag: number, surface: Surface): number {
  const s = Math.max(0, slipMag);
  if (s < 1e-5) return 0;
  const p = SURFACE_TIRE_PROFILE[surface] ?? SURFACE_TIRE_PROFILE.gravel;
  const raw = pacejkaRaw(s * PEAK_X[surface], p.B, p.C, p.E) / PEAK_NORM[surface];
  // Guarantee a realistic sliding floor at very large slip angles/ratios
  const floorWeight = clamp((s - 1.2) / 1.8, 0, 1);
  return clamp(Math.max(raw, p.tailFloor * floorWeight), 0, 1.02);
}

/** Smooth non-linear input curve preserving sign: sign(x) * |x|^exponent (default 1.5). */
export function applyInputCurve(x: number, exponent = 1.5): number {
  const v = clamp(x, -1, 1);
  if (exponent === 1 || Math.abs(v) < 1e-6) return v;
  return Math.sign(v) * Math.pow(Math.abs(v), exponent);
}

export interface WeightTransferInput {
  massKg: number;
  /** Longitudinal acceleration along the nose (+ = accelerating, - = braking), m/s^2. */
  accelFwd: number;
  /** Lateral acceleration toward the right (+ = accelerating right / left turn), m/s^2. */
  accelLat: number;
  wheelbaseM: number;
  trackFrontM: number;
  trackRearM: number;
  /** Approximate CG height above ground (m). */
  cgHeightM: number;
  /** Base static loads [FL, FR, RL, RR] in N. */
  staticLoads: readonly [number, number, number, number];
}

/**
 * Compute per-wheel dynamic target normal loads [FL, FR, RL, RR] (N) from longitudinal
 * (braking/acceleration) and lateral (cornering) weight transfer.
 * Braking loads the front tires for sharp turn-in; acceleration squats load onto the rears.
 */
export function computeDynamicWheelLoads(w: WeightTransferInput): [number, number, number, number] {
  const wb = Math.max(1.2, w.wheelbaseM);
  const tf = Math.max(0.9, w.trackFrontM);
  const tr = Math.max(0.9, w.trackRearM);
  const h = clamp(w.cgHeightM, 0.25, 0.9);

  // Positive accelFwd transfers load backward (-front, +rear); braking (negative) loads front.
  const dLong = (w.massKg * clamp(w.accelFwd, -18, 18) * h) / wb;
  // Accelerating right (+accelLat) transfers load to the left side (+left, -right).
  // Split lateral transfer gently between front and rear axles.
  const dLatF = (w.massKg * clamp(w.accelLat, -18, 18) * h * 0.52) / tf;
  const dLatR = (w.massKg * clamp(w.accelLat, -18, 18) * h * 0.48) / tr;

  const fl = Math.max(0, w.staticLoads[0] - dLong * 0.5 + dLatF);
  const fr = Math.max(0, w.staticLoads[1] - dLong * 0.5 - dLatF);
  const rl = Math.max(0, w.staticLoads[2] + dLong * 0.5 + dLatR);
  const rr = Math.max(0, w.staticLoads[3] + dLong * 0.5 - dLatR);
  return [fl, fr, rl, rr];
}

/** Gentle tire load sensitivity: heavy outer/front loads increase total force, with slight diminishing returns. */
export function applyLoadSensitivity(fz: number, staticLoad: number): number {
  const safeFz = Math.max(0, fz);
  if (staticLoad <= 1) return safeFz;
  const ratio = clamp(safeFz / staticLoad, 0, 2.5);
  const eff = 1 - 0.065 * (ratio - 1);
  return safeFz * clamp(eff, 0.85, 1.08);
}

export interface LsdConfig {
  /** Locking fraction under acceleration / throttle (0 = open, 1 = spool). */
  accelLock: number;
  /** Locking fraction under deceleration / braking (0 = open, 1 = spool). */
  decelLock: number;
  /** Angular speed difference (rad/s) where locking reaches full bias. */
  refOmegaDiff: number;
}

export const DEFAULT_AXLE_LSD: LsdConfig = {
  accelLock: 0.60,
  decelLock: 0.38,
  refOmegaDiff: 10,
};

/**
 * Limited-Slip Differential (LSD) torque split across a left/right wheel pair.
 * Shifts torque away from the faster (spinning/unloaded) wheel to the slower wheel with traction.
 * Returns adjusted [leftTorque, rightTorque] preserving total axle torque.
 */
export function applyLsDiff(
  totalTorque: number,
  omegaL: number,
  omegaR: number,
  inContactL: boolean,
  inContactR: boolean,
  accel: boolean,
  cfg: LsdConfig = DEFAULT_AXLE_LSD,
): [number, number] {
  const half = totalTorque * 0.5;
  if (Math.abs(totalTorque) < 1e-4) return [0, 0];

  // If one wheel is completely lifted off the ground, send most torque to the planted tire
  if (inContactL && !inContactR) {
    const lock = accel ? cfg.accelLock : cfg.decelLock;
    const shareL = 0.5 + 0.45 * lock;
    return [totalTorque * shareL, totalTorque * (1 - shareL)];
  }
  if (!inContactL && inContactR) {
    const lock = accel ? cfg.accelLock : cfg.decelLock;
    const shareR = 0.5 + 0.45 * lock;
    return [totalTorque * (1 - shareR), totalTorque * shareR];
  }

  const diff = omegaL - omegaR;
  const lock = accel ? cfg.accelLock : cfg.decelLock;
  // Positive diff (left spinning faster) shifts torque toward right wheel
  const bias = clamp(diff / Math.max(1, cfg.refOmegaDiff), -1, 1) * 0.42 * lock * Math.abs(totalTorque);
  return [half - bias, half + bias];
}
