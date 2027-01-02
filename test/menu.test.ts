import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CarData } from '../src/data';
import {
  clampProgress,
  routeDashOffset,
  stepSmoothProgress,
} from '../src/menu/bootScreen';
import {
  buildCarSummary,
  buildRouteSvg,
  CREDITS,
  DEFAULT_PREFS,
  sanitizePrefs,
} from '../src/menu/prefs';
import {
  ORBIT_MAX_DIST,
  ORBIT_MAX_PITCH,
  ORBIT_MIN_DIST,
  ORBIT_MIN_PITCH,
  WorkshopOrbit,
} from '../src/menu/workshop';

describe('WorkshopOrbit', () => {
  it('ignores drag and zoom outside garage mode', () => {
    const orbit = new WorkshopOrbit('main');
    const yaw0 = orbit.targetYaw;
    const dist0 = orbit.targetDist;
    orbit.drag(200, 100);
    orbit.zoom(500);
    expect(orbit.targetYaw).toBe(yaw0);
    expect(orbit.targetDist).toBe(dist0);
  });

  it('allows full 360° yaw rotation and clamps pitch and distance inside the hall', () => {
    const orbit = new WorkshopOrbit('garage');
    const yaw0 = orbit.targetYaw;
    // Full >360° drag rotates freely without clamping
    orbit.drag(2000, 0);
    expect(orbit.targetYaw - yaw0).toBeGreaterThan(Math.PI * 2);

    // Extreme vertical drags clamp safely above floor and below ceiling
    orbit.drag(0, 10000);
    expect(orbit.targetPitch).toBe(ORBIT_MAX_PITCH);
    orbit.drag(0, -10000);
    expect(orbit.targetPitch).toBe(ORBIT_MIN_PITCH);

    // Zoom clamps inside safe workshop hall radius
    orbit.zoom(-10000);
    expect(orbit.targetDist).toBe(ORBIT_MIN_DIST);
    orbit.zoom(10000);
    expect(orbit.targetDist).toBe(ORBIT_MAX_DIST);

    const { pos } = orbit.step(0.016, true);
    expect(pos[1]).toBeGreaterThan(0.5);
    expect(pos[1]).toBeLessThan(5.3);
  });

  it('locks dead-center on the VAZ-2108 front lamps for intro Match-Cut and glides out on release', () => {
    const orbit = new WorkshopOrbit('main');
    orbit.snapToIntro();
    const intro = orbit.step(0.016, false);
    expect(orbit.yaw).toBe(0);
    expect(intro.pos[2]).toBeCloseTo(0, 5);
    expect(intro.pos[0]).toBeGreaterThan(4);

    orbit.releaseIntro();
    orbit.step(0.2, false);
    expect(orbit.yaw).toBeLessThan(0);
  });
});

describe('Menu prefs and car summaries', () => {
  it('sanitizes invalid, legacy, or out-of-range stored values safely', () => {
    const clean = sanitizePrefs({
      carId: 'swift',
      liveryIndex: -4,
      quality: 'ultra',
      post: 'yes',
      transmission: 'manual',
      tractionAssist: false,
      cameraPreset: 99,
      muted: true,
      masterVolume: 5,
    });
    expect(clean).toEqual({
      ...DEFAULT_PREFS,
      transmission: 'manual',
      tractionAssist: false,
      muted: true,
      masterVolume: 1,
    });
  });

  it('builds real car specs from vaz2108.json and cars_tuning.json', () => {
    const loadJson = (rel: string) => JSON.parse(readFileSync(resolve(process.cwd(), 'public/data', rel), 'utf8'));
    const tuning = loadJson('cars_tuning.json');
    const vaz = loadJson('cars/vaz2108.json') as CarData;

    const vazSummary = buildCarSummary('vaz2108', vaz, tuning);
    expect(vazSummary.drivetrain).toBe('FWD');
    expect(vazSummary.massKg).toBe(880);
    expect(vazSummary.gears).toBe(5);
    expect(vazSummary.maxRpm).toBe(7800);
  });

  it('includes all key third-party credits moved from the boot screen', () => {
    const text = CREDITS.flatMap((g) => g.items.map((i) => `${i.title} ${i.author} ${i.license}`)).join('\n');
    expect(text).toContain('matthew0451');
    expect(text).toContain('Animal Animator');
    expect(text).toContain('Sagar Modi');
    expect(text).toContain('Dogus');
    expect(text).toContain('Poly Haven');
    expect(text).toContain('Jose A. Bernat Bacete');
  });

  it('clamps loading progress, interpolates smoothly toward milestones, and maps to route dashoffset', () => {
    expect(clampProgress(-0.5)).toBe(0);
    expect(clampProgress(1.8)).toBe(1);
    expect(clampProgress(Number.NaN)).toBe(0);
    expect(routeDashOffset(400, 0)).toBe(400);
    expect(routeDashOffset(400, 0.5)).toBe(200);
    expect(routeDashOffset(400, 1)).toBe(0);

    // Smoothly catches up to milestone target, then creeps gently without crossing ceiling
    let p = 0.06;
    for (let i = 0; i < 30; i++) p = stepSmoothProgress(p, 0.42, 0.72, 0.05);
    expect(p).toBeGreaterThan(0.42);
    expect(p).toBeLessThan(0.72);
    expect(stepSmoothProgress(1, 1, 1, 0.05)).toBe(1);
  });

  it('projects real altai-course.json points into a closed SVG loop within bounds', () => {
    const course = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/altai-course.json'), 'utf8'));
    const svg = buildRouteSvg(course.points, 260, 200, 14);
    expect(svg.path.startsWith('M')).toBe(true);
    expect(svg.path.endsWith('Z')).toBe(true);
    expect(svg.sectors).toHaveLength(2);
    expect(svg.start[0]).toBeGreaterThanOrEqual(14);
    expect(svg.start[0]).toBeLessThanOrEqual(246);
    expect(svg.start[1]).toBeGreaterThanOrEqual(14);
    expect(svg.start[1]).toBeLessThanOrEqual(186);
  });
});
