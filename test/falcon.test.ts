import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Box3, Vector3 } from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CarData } from '../src/data';
import { paneAt } from '../src/car/glazing';
import { piecesWithin } from '../src/car/panels';
import { setShape, SHAPE, SHAPES } from '../src/car/shape';
import { aimAt, SWITCHES } from '../src/car/switches';
import { BLADES, polar, spot } from '../src/car/wipers';
import { AVAILABLE_CARS, buildCarSummary, isCarId } from '../src/menu/prefs';
import { middlesOf, parts, type Part } from './carParts';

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
    expect(summary.massKg).toBe(1480);
    expect(summary.torqueNm).toBe(500);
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

describe('what the Falcon is fitted with', () => {
  let model: Map<string, Part>;
  beforeAll(async () => { setShape('falcon'); model = await parts('falcon'); });
  afterAll(() => setShape('vaz2108'));
  const middles = (slot: string): Vector3[] => middlesOf(model.get(slot)!);

  it('has its dials, lamps and display where the board has room for them', () => {
    const all = middles('salon_3'), { dials, signals, signalStep, display } = SHAPE;
    const close = (at: readonly number[], r: number) => all.filter((m) => m.distanceTo(new Vector3(...at as [number, number, number])) < r).length;
    for (const d of dials) {
      const out = new Vector3(-Math.cos(SHAPE.dialLean), Math.sin(SHAPE.dialLean), 0), from = all.map((m) => m.clone().sub(new Vector3(...d.at))), ring = from.filter((v) => v.length() > d.r - .002 && v.length() < d.r + .009);
      for (const way of [[0, 1], [0, -1], [1, 0], [-1, 0]]) expect(ring.some((v) => v.z * way[0] + v.y * way[1] > d.r * .9), `${d.name} ${way}`).toBe(true);
      expect(from.some((v) => { const far = v.dot(out); return far > .001 && far < .02 && v.clone().addScaledVector(out, -far).length() < d.r * .9; }), d.name).toBe(false);
    }
    for (let i = 0; i < 9; i++) expect(close([signals[0], signals[1], signals[2] + i * signalStep], .009), `lamp ${i}`).toBeGreaterThan(20);
    expect(close(display, .03)).toBeGreaterThan(10);
  });

  it('has its switches within reach of the eye', () => {
    const eye = new Vector3(-.18, 1.27, -.397);
    for (const s of SWITCHES) expect(aimAt(eye, new Vector3(...s.at).sub(eye).normalize())?.id).toBe(s.id);
  });

  it('has a lever and three pedals where the driver works them', () => {
    const { p, index } = model.get('salon_3')!;
    for (const n of ['gear', 'handbrake', 'gas', 'brake', 'clutch'] as const) {
      const c = SHAPE.controls[n], its = piecesWithin(index, p, c.box.map((v, k) => v + (k < 3 ? -.04 : .04))), box = new Box3();
      its.forEach((yes, t) => { if (yes) for (const k of [0, 1, 2]) box.expandByPoint(new Vector3().fromArray(p, 3 * index[3 * t + k])); });
      expect(box.isEmpty(), n).toBe(false);
      const at = 'grip' in c ? c.grip : 'pad' in c ? c.pad : undefined;
      expect(box.distanceToPoint(new Vector3(...at as [number, number, number])), n).toBeLessThan(.05);
    }
  });

  it('finds the lamps, and the turn signals in front are amber ones of their own', () => {
    const glass = [...middles('outer_glass_FRONT'), ...middles('outer_glass_REAR')];
    for (const [lamp, at] of Object.entries(SHAPE.lamps)) {
      expect(Math.min(...glass.map((m) => m.distanceTo(new Vector3(...at)))), lamp).toBeLessThan(.05);
      expect(SHAPE.lampAt(...at)).toBe(lamp);
    }
    for (const s of [-1, 1]) expect(middles('outer_glass_REAR').filter((m) => m.x > 2 && m.z * s > .55 && SHAPE.lensAt('outer_glass_REAR', m.y, m.z) === 'turnFront').length).toBeGreaterThan(50);
  });

  it('wipes the windscreen and nothing beside it', () => {
    const screen = middles('glass').filter((m) => paneAt(m.x, m.y, m.z) === 'windscreen'), up = new Vector3(...SHAPE.screen.up), low = new Vector3(...SHAPE.screen.low), flat = screen.map((m) => { const d = m.clone().sub(low); return [d.z, d.dot(up), d.dot(new Vector3(up.y, -up.x, 0))]; });
    for (const f of flat) expect(Math.abs(f[2])).toBeLessThan(SHAPE.screen.deep);
    for (const b of BLADES) for (let s = 0; s <= b.swing; s += b.swing / 8) for (const far of [b.from, (b.from + b.to) / 2, b.to]) {
      const { u, v } = spot(b, s, far);
      expect(Math.min(...flat.map(([x, y]) => Math.hypot(x - u, y - v))), `${u.toFixed(2)} ${v.toFixed(2)}`).toBeLessThan(.09);
    }
    const { u, v } = SHAPE.sight;
    expect(BLADES.some((b) => { const a = polar(b, u, v); return a.swing > 0 && a.swing < b.swing && a.far > b.from && a.far < b.to; })).toBe(true);
    // both pairs of rubber and arm are found
    const { p, index } = model.get('outer')!, [x0, x1, y0, y1] = SHAPE.wipers.box;
    expect(piecesWithin(index, p, [x0, y0, -.8, x1, y1, .8]).reduce((a, b) => a + b, 0)).toBeGreaterThan(300);
  });

  it('can take its doors off the body', () => {
    const { p, index } = model.get('carcass_2108R')!;
    for (const n of ['doorLeft', 'doorRight'] as const) expect(piecesWithin(index, p, SHAPE.panels[n].box).reduce((a, b) => a + b, 0), n).toBeGreaterThan(900);
  });

  it('has windows that face outwards', () => {
    const { p, index } = model.get('glass')!, at = (i: number) => new Vector3().fromArray(p, 3 * index[i]);
    for (let t = 0; t < index.length; t += 3) expect(at(t + 1).sub(at(t)).cross(at(t + 2).sub(at(t))).dot(at(t).sub(new Vector3(-.2, .9, 0)))).toBeGreaterThanOrEqual(0);
  });

  it('has its blower', () => {
    expect(middles('chrome').filter((m) => m.x > 1 && m.x < 1.75 && m.y > 1.1 && Math.abs(m.z) < .2).length).toBeGreaterThan(5000);
  });
});
