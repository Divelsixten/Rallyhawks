import { describe, expect, it } from 'vitest';
import {
  computeAirRotationControl,
  computeDriftForwardPush,
  computeLandingAlignWeight,
  computeLandingBoostDuration,
  computeLaunchImpulse,
  computeMagneticDownforce,
  computeWallDeflection,
} from '../src/sim/arcadeHero';

describe('arcadeHero physics', () => {
  it('fires boosted launch impulse only when leaving a crest at high speed', () => {
    expect(computeLaunchImpulse({
      wasGrounded: true, isGrounded: true, forwardSpeedMs: 30, verticalVelMs: 3, forwardUpY: 0.2, cooldownS: 0,
    })).toBe(0);
    expect(computeLaunchImpulse({
      wasGrounded: true, isGrounded: false, forwardSpeedMs: 8, verticalVelMs: 3, forwardUpY: 0.2, cooldownS: 0,
    })).toBe(0);
    expect(computeLaunchImpulse({
      wasGrounded: true, isGrounded: false, forwardSpeedMs: 30, verticalVelMs: 3, forwardUpY: 0.2, cooldownS: 0.2,
    })).toBe(0);
    const imp = computeLaunchImpulse({
      wasGrounded: true, isGrounded: false, forwardSpeedMs: 30, verticalVelMs: 3.2, forwardUpY: 0.2, cooldownS: 0,
    });
    expect(imp).toBeGreaterThan(2.5);
    expect(imp).toBeLessThanOrEqual(4.8);
  });

  it('rewards meaningful airtime with a landing compression boost', () => {
    expect(computeLandingBoostDuration(0.1)).toBe(0);
    expect(computeLandingBoostDuration(0.5)).toBeGreaterThanOrEqual(0.4);
    expect(computeLandingBoostDuration(2.0)).toBeLessThanOrEqual(0.78);
  });

  it('applies magnetic downforce on ground and cuts it immediately airborne', () => {
    expect(computeMagneticDownforce(1200, 30, 0)).toBe(0);
    expect(computeMagneticDownforce(1200, 2, 4)).toBe(0);
    const f = computeMagneticDownforce(1200, 32, 4);
    expect(f).toBeGreaterThan(8000);
  });

  it('pushes forward during sideways throttle drifts without activating on straights', () => {
    expect(computeDriftForwardPush(2, 1, 20, 4)).toBe(0);
    expect(computeDriftForwardPush(25, 0, 20, 4)).toBe(0);
    expect(computeDriftForwardPush(25, 1, 20, 0)).toBe(0);
    const push = computeDriftForwardPush(28, 1, 22, 4);
    expect(push).toBeGreaterThan(3.0);
  });

  it('maps throttle/brake and steering to mid-air pitch, roll and yaw control', () => {
    const c = computeAirRotationControl(1, 0, 0.5);
    expect(c.pitchAccel).toBeGreaterThan(0);
    expect(c.rollAccel).toBeLessThan(0);
    expect(c.yawAccelDeg).toBeGreaterThan(0);
  });

  it('ramps landing alignment weight up near the ground while descending', () => {
    expect(computeLandingAlignWeight(null, -4)).toBe(0);
    expect(computeLandingAlignWeight(14, -4)).toBe(0);
    const near = computeLandingAlignWeight(2.0, -5);
    const far = computeLandingAlignWeight(7.0, -5);
    expect(near).toBeGreaterThan(far);
    expect(near).toBeGreaterThan(0.6);
  });

  it('deflects wall impacts cleanly preserving tangential momentum instead of dead-stopping', () => {
    // Glancing hit along -Z wall (normal predominantly -Z): friction drags speed down, deflection preserves fast slide
    const glance = computeWallDeflection(
      22, 0, 8,
      14, 0, -1,
      1,
    );
    expect(glance.deflected).toBe(true);
    expect(glance.impactKmh).toBeGreaterThan(40);
    expect(Math.hypot(glance.vx, glance.vz)).toBeGreaterThan(12);

    // Near-head-on hit: bounces outward instead of dead-stopping at 0
    const headOn = computeWallDeflection(20, 0, 12, 2, 0, 1, 1);
    expect(headOn.deflected).toBe(true);
    expect(Math.hypot(headOn.vx, headOn.vz)).toBeGreaterThan(4);
  });

  it('ignores upward ground landings in wall deflection', () => {
    const res = computeWallDeflection(
      22, -6, 0,
      22, 2, 0,
      1,
    );
    expect(res.deflected).toBe(false);
  });
});
