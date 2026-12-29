import { describe, expect, it } from 'vitest';
import {
  CameraRig,
  SURFACE_ROUGHNESS,
  computeDynamicFov,
  computeShakeAngles,
  computeSlipLookOffset,
  perlin1D,
  smoothDamp,
  type SpringState1D,
} from '../src/camera/cameraRig';

describe('cameraRig', () => {
  it('smoothDamp converges smoothly without overshoot or NaN', () => {
    const s: SpringState1D = { value: 0, vel: 0 };
    let v = 0;
    for (let i = 0; i < 60; i++) {
      v = smoothDamp(v, 10, s, 0.2, 1 / 60);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeLessThanOrEqual(10);
    }
    expect(v).toBeGreaterThan(9.5);
  });

  it('dynamic FOV widens smoothly from 60° to 75° as speed increases', () => {
    expect(computeDynamicFov(60, 0, 180, 15)).toBeCloseTo(60, 4);
    expect(computeDynamicFov(60, 90, 180, 15)).toBeGreaterThan(66);
    expect(computeDynamicFov(60, 90, 180, 15)).toBeLessThan(69);
    expect(computeDynamicFov(60, 180, 180, 15)).toBeCloseTo(75, 4);
    expect(computeDynamicFov(60, 260, 180, 15)).toBeCloseTo(75, 4);
  });

  it('drift slip-angle offset shifts look-at target toward velocity vector', () => {
    // Nose points +X, velocity drifts toward +Z (right slide)
    const straight = computeSlipLookOffset(1, 0, 25, 0, 90, 3);
    expect(straight.slipFactor).toBeCloseTo(0, 4);
    expect(straight.x).toBeCloseTo(0, 4);
    expect(straight.z).toBeCloseTo(0, 4);

    const slide = computeSlipLookOffset(1, 0, 20, 14, 88, 3);
    expect(slide.slipFactor).toBeGreaterThan(0.35);
    expect(slide.z).toBeGreaterThan(0.5);
  });

  it('Perlin noise shake is deterministic, scales with roughness/slip/RPM, and drops while airborne', () => {
    expect(perlin1D(1.73)).toBeCloseTo(perlin1D(1.73), 6);

    const tarmac = computeShakeAngles(0.42, 120, SURFACE_ROUGHNESS.tarmac, 0, 0.5, true);
    const gravel = computeShakeAngles(0.42, 120, SURFACE_ROUGHNESS.gravel, 0, 0.5, true);
    const slip = computeShakeAngles(0.42, 120, SURFACE_ROUGHNESS.gravel, 1.0, 0.9, true);
    const air = computeShakeAngles(0.42, 120, SURFACE_ROUGHNESS.gravel, 1.0, 0.5, false);

    const mag = (a: { pitch: number; yaw: number; roll: number }) => Math.hypot(a.pitch, a.yaw, a.roll);
    expect(mag(gravel)).toBeGreaterThan(mag(tarmac));
    expect(mag(slip)).toBeGreaterThan(mag(gravel));
    expect(mag(air)).toBeLessThan(mag(slip) * 0.4);
  });

  it('lags arm backward under hard acceleration and catches up under heavy braking', () => {
    const rig = new CameraRig();
    let lagAccel = 0;
    for (let i = 0; i < 40; i++) {
      const speed = i * 0.5;
      lagAccel = rig.step(1 / 60, {
        position: { x: 0, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        velocity: { x: speed, y: 0, z: 0 },
        throttle: 1,
        brake: 0,
      }).armLagM;
    }
    expect(lagAccel).toBeGreaterThan(0.4);

    let lagBrake = 0;
    for (let i = 0; i < 40; i++) {
      const speed = Math.max(0, 20 - i * 0.5);
      lagBrake = rig.step(1 / 60, {
        position: { x: 0, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        velocity: { x: speed, y: 0, z: 0 },
        throttle: 0,
        brake: 1,
      }).armLagM;
    }
    expect(lagBrake).toBeLessThan(-0.3);
  });

  it('tilts into turns (roll) and pitches downward under heavy braking', () => {
    const rig = new CameraRig();
    let out = rig.step(1 / 60, {
      position: { x: 0, y: 0, z: 0 },
      forward: { x: 1, y: 0, z: 0 },
      velocity: { x: 30, y: 0, z: 0 },
      yawRateDeg: 40,
      brake: 0,
    });
    for (let i = 0; i < 35; i++) {
      out = rig.step(1 / 60, {
        position: { x: 0, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        velocity: { x: 30, y: 0, z: 0 },
        yawRateDeg: 40,
        brake: 0,
        surface: 'tarmac',
      });
    }
    expect(Math.abs(out.rollRad)).toBeGreaterThan(0.02);

    let brakeOut = out;
    for (let i = 0; i < 35; i++) {
      brakeOut = rig.step(1 / 60, {
        position: { x: 0, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        velocity: { x: Math.max(0, 30 - i * 0.45), y: 0, z: 0 },
        yawRateDeg: 0,
        brake: 1,
        surface: 'tarmac',
      });
    }
    expect(brakeOut.pitchRad).toBeLessThan(-0.015);
  });

  it('applies sharp downward landing jolt and recovers cleanly', () => {
    const rig = new CameraRig();
    rig.triggerLanding(1.0);
    let minY = 0;
    let finalY = 0;
    for (let i = 0; i < 90; i++) {
      const o = rig.step(1 / 60, {
        position: { x: 0, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        velocity: { x: 20, y: 0, z: 0 },
        surface: 'tarmac',
      });
      if (o.rigOffsetY < minY) minY = o.rigOffsetY;
      finalY = o.rigOffsetY;
    }
    expect(minY).toBeLessThan(-0.15);
    expect(Math.abs(finalY)).toBeLessThan(0.05);
  });

  it('activates motion blur and chromatic aberration at speed and decays lens dirt after splashes', () => {
    const rig = new CameraRig();
    const slow = rig.step(1 / 60, {
      position: { x: 0, y: 0, z: 0 },
      forward: { x: 1, y: 0, z: 0 },
      velocity: { x: 5, y: 0, z: 0 },
    });
    expect(slow.motionBlur).toBeCloseTo(0, 3);
    expect(slow.chroma).toBeCloseTo(0, 3);

    let fast = slow;
    for (let i = 0; i < 60; i++) {
      fast = rig.step(1 / 60, {
        position: { x: 0, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        velocity: { x: 55, y: 0, z: 0 }, // 198 km/h
      });
    }
    expect(fast.motionBlur).toBeGreaterThan(0.75);
    expect(fast.chroma).toBeGreaterThan(0.65);

    rig.triggerDirt(0.8, 'water');
    const wet = rig.step(1 / 60, {
      position: { x: 0, y: 0, z: 0 },
      forward: { x: 1, y: 0, z: 0 },
      velocity: { x: 20, y: 0, z: 0 },
    });
    expect(wet.lensDirt).toBeGreaterThan(0.7);
    expect(wet.dirtB).toBeGreaterThan(wet.dirtR); // cool water sheen

    let dry = wet;
    for (let i = 0; i < 200; i++) {
      dry = rig.step(1 / 60, {
        position: { x: 0, y: 0, z: 0 },
        forward: { x: 1, y: 0, z: 0 },
        velocity: { x: 20, y: 0, z: 0 },
      });
    }
    expect(dry.lensDirt).toBeCloseTo(0, 4);
  });
});
