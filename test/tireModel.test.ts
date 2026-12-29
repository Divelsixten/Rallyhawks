import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  SURFACE_TIRE_PROFILE,
  applyInputCurve,
  applyLoadSensitivity,
  applyLsDiff,
  computeDynamicWheelLoads,
  pacejkaGrip,
} from '../src/sim/tireModel';
import { loadCarTuning } from '../src/sim/tuning';

const d = (f: string) => JSON.parse(readFileSync(`public/data/${f}`, 'utf8'));
const tuningJson = d('cars_tuning.json');

describe('tireModel & rally dynamics', () => {
  it('Pacejka curve peaks smoothly near slip=1 and loses grip progressively without snapping', () => {
    for (const surface of ['tarmac', 'gravel', 'dirt', 'snow'] as const) {
      expect(pacejkaGrip(0, surface)).toBe(0);
      const early = pacejkaGrip(0.45, surface);
      const peak = pacejkaGrip(1.0, surface);
      const past = pacejkaGrip(2.2, surface);
      expect(peak).toBeGreaterThan(early);
      expect(peak).toBeGreaterThan(0.9);
      expect(past).toBeLessThan(peak);
      expect(past).toBeGreaterThan(0.5);
    }
    // Gravel holds higher predictable sideways bite at high slip than tarmac (snap-oversteer)
    expect(pacejkaGrip(2.4, 'gravel')).toBeGreaterThan(pacejkaGrip(2.4, 'tarmac'));
  });

  it('distinguishes lateral and longitudinal surface multipliers', () => {
    expect(SURFACE_TIRE_PROFILE.tarmac.latMult).toBeGreaterThan(SURFACE_TIRE_PROFILE.gravel.latMult);
    expect(SURFACE_TIRE_PROFILE.gravel.longMult).toBeGreaterThan(SURFACE_TIRE_PROFILE.gravel.latMult);
    expect(SURFACE_TIRE_PROFILE.tarmac.longMult).toBeGreaterThan(SURFACE_TIRE_PROFILE.snow.longMult);
    expect(SURFACE_TIRE_PROFILE.water.latMult).toBeLessThan(SURFACE_TIRE_PROFILE.grass.latMult);
  });

  it('transfers load forward under braking, rearward under acceleration, and outward when cornering', () => {
    const base = {
      massKg: 1000,
      wheelbaseM: 2.5,
      trackFrontM: 1.5,
      trackRearM: 1.5,
      cgHeightM: 0.5,
      staticLoads: [2500, 2500, 2500, 2500] as const,
    };
    const braking = computeDynamicWheelLoads({ ...base, accelFwd: -9.81, accelLat: 0 });
    expect(braking[0]).toBeGreaterThan(2500);
    expect(braking[1]).toBeGreaterThan(2500);
    expect(braking[2]).toBeLessThan(2500);
    expect(braking[3]).toBeLessThan(2500);

    const accel = computeDynamicWheelLoads({ ...base, accelFwd: 8, accelLat: 0 });
    expect(accel[2]).toBeGreaterThan(2500);
    expect(accel[0]).toBeLessThan(2500);

    // Turning left accelerates car right (+accelLat), loading left-side outer tires (FL & RL)
    const turn = computeDynamicWheelLoads({ ...base, accelFwd: 0, accelLat: 7 });
    expect(turn[0]).toBeGreaterThan(turn[1]);
    expect(turn[2]).toBeGreaterThan(turn[3]);

    // Load sensitivity gives diminishing returns under heavy load
    expect(applyLoadSensitivity(5000, 2500)).toBeLessThan(5000);
    expect(applyLoadSensitivity(5000, 2500)).toBeGreaterThan(4200);
  });

  it('LSD transfers torque to the slower/planted wheel under accel and decel', () => {
    const [lSpin, rPlant] = applyLsDiff(1000, 45, 25, true, true, true);
    expect(rPlant).toBeGreaterThan(lSpin);
    expect(lSpin + rPlant).toBeCloseTo(1000, 4);

    // Lifted right wheel shifts majority of torque to grounded left wheel
    const [lGrounded, rAir] = applyLsDiff(1000, 30, 50, true, false, true);
    expect(lGrounded).toBeGreaterThan(rAir * 2);

    // Power lock is stronger than coast lock
    const [, rAccel] = applyLsDiff(1000, 40, 20, true, true, true);
    const [, rDecel] = applyLsDiff(1000, 40, 20, true, true, false);
    expect(rAccel).toBeGreaterThan(rDecel);
  });

  it('non-linear input^1.5 curve smooths small corrections while keeping full deflection crisp', () => {
    expect(applyInputCurve(0, 1.5)).toBe(0);
    expect(applyInputCurve(1, 1.5)).toBe(1);
    expect(applyInputCurve(-1, 1.5)).toBe(-1);
    expect(applyInputCurve(0.25, 1.5)).toBeCloseTo(0.125, 4);
    expect(applyInputCurve(-0.5, 1.5)).toBeCloseTo(-Math.pow(0.5, 1.5), 4);
  });

  it('ships rally tuning with soft long-travel suspension, soft sway bars, input^1.5, and 40/60 AWD split', () => {
    const quint = loadCarTuning(tuningJson, d('cars/quint.json'), 'quint');
    const kaze = loadCarTuning(tuningJson, d('cars/kaze.json'), 'kaze');
    expect(quint.frontRearSplit).toBeCloseTo(0.6, 4);
    expect(kaze.frontRearSplit).toBeCloseTo(0.6, 4);
    expect(quint.front.susp_max_raise_cm).toBeGreaterThanOrEqual(18);
    expect(quint.front.susp_max_drop_cm).toBeGreaterThanOrEqual(20);
    expect(quint.front.rollbar_scaling).toBeLessThanOrEqual(0.1);
    expect(quint.front.wheel_load_ratio).toBeGreaterThanOrEqual(0.75);
    expect(quint.steering.analog_exponent).toBeCloseTo(1.5, 4);
  });
});
