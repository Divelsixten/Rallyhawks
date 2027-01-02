import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CarData } from '../src/data';
import { SHAPES } from '../src/car/shape';
import { AVAILABLE_CARS, buildCarSummary, isCarId } from '../src/menu/prefs';

describe('Ford Falcon XB GT Safari integration', () => {
  const readJson = (rel: string) => JSON.parse(readFileSync(resolve(process.cwd(), 'public/data', rel), 'utf8'));

  it('registers falcon in menu catalog, CarShape, tuning, and FX data', () => {
    expect(AVAILABLE_CARS).toContain('falcon');
    expect(isCarId('falcon')).toBe(true);
    expect(SHAPES.falcon).toBeDefined();
    expect(SHAPES.falcon.axles).toEqual([1.377, -1.377]);

    const car = readJson('cars/falcon.json') as CarData;
    const tuning = readJson('cars_tuning.json');
    const fx = readJson('fx.json');
    const summary = buildCarSummary('falcon', car, tuning);

    expect(summary.drivetrain).toBe('RWD');
    expect(summary.massKg).toBe(1280);
    expect(summary.torqueNm).toBe(480);
    expect(summary.gears).toBe(5);
    expect(fx.cars.falcon).toBeDefined();
  });

  it('ships a valid compressed falcon.glb with required Rallyhawks nodes', () => {
    const buf = readFileSync(resolve(process.cwd(), 'public/assets/cars/falcon.glb'));
    expect(buf.subarray(0, 4).toString('ascii')).toBe('glTF');
    const jsonLen = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
      nodes: { name?: string }[];
      materials: { name?: string }[];
    };
    const names = new Set(gltf.nodes.map((n) => n.name));
    for (const req of ['falcon', 'body', 'hub_fl', 'hub_fr', 'hub_rl', 'hub_rr', 'wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr', 'steering_wheel']) {
      expect(names.has(req), `missing GLB node ${req}`).toBe(true);
    }
    const mats = new Set(gltf.materials.map((m) => m.name));
    expect(mats.has('carcass_2108R')).toBe(true);
    expect(mats.has('outer_glass_FRONT')).toBe(true);
  });
});
