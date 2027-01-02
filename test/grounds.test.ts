// What the ground does to each car, on living soil and on hard ground.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createArcade } from '../src/sim/arcade';
import { feelOf, knackOf } from '../src/sim/ground';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';
import { Soil } from '../src/world/soil';
import type { Station } from '../src/world/path';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8')), tuning = json('cars_tuning');
const road: Station[] = Array.from({ length: 201 }, (_, i) => ({ x: i * 4, y: 0, z: 0, tx: 1, tz: 0, s: i * 4, half: 6, curvature: 0 }));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

type Ground = 'hard' | 'gravel' | 'forest';
const CARS = ['vaz2108', 'fulvia', 'falcon'] as const;
function car(id: string, ground: Ground, wet = 0) {
  const world = createWorld(r), data = json(`cars/${id}`);
  world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, ground === 'hard' ? -1 : -1.4, 0));
  const v = new Vehicle(r, world, loadCarTuning(tuning, data, id), () => ground === 'hard' ? 'tarmac' : 'gravel', data.wheel_pos_cm);
  v.arcade = createArcade(v);
  if (ground !== 'hard') v.soil = new Soil({ stations: road, forest: ground === 'forest' ? [-100, 900] : [1900, 2000], forks: [] }, () => 0);
  v.rain(wet, null);
  const sim = new Simulation(world, v);
  world.step();
  v.teleport(new Vector3(20, .02, 1), 0);
  sim.snap();
  const run = (seconds: number, input: Partial<DriverInput>, each: () => boolean | void = () => {}) => {
    for (let t = 0; t < seconds; t += PHYSICS_DT) { sim.advance(PHYSICS_DT, { ...noInput(), digitalSteer: true, ...input }); if (each()) return t; }
    return seconds;
  };
  return { v, run };
}
const hundred = (id: string, ground: Ground, wet = 0) => { const { v, run } = car(id, ground, wet); run(.3, {}); return run(25, { throttle: 1 }, () => v.speedKmh > 100); };
const stop = (id: string, ground: Ground) => { const { v, run } = car(id, ground); run(.3, {}); v.launch(80 / 3.6); v.gear = 3; const x = v.position.x; run(9, { brake: 1 }, () => v.speedKmh < 3); return v.position.x - x; };

describe('grounds', () => {
  it('pulls away as the car and the ground allow', () => {
    const t = Object.fromEntries(CARS.map((id) => [id, { hard: hundred(id, 'hard'), gravel: hundred(id, 'gravel'), forest: hundred(id, 'forest'), mud: hundred(id, 'forest', 1) }]));
    if (process.env.SHOW) process.stdout.write(`${JSON.stringify(t)}\n`);
    for (const id of CARS) {
      expect(t[id].gravel).toBeGreaterThan(t[id].hard);
      expect(t[id].forest).toBeGreaterThan(t[id].gravel + .7);
      expect(t[id].mud).toBeGreaterThan(t[id].forest + 1.5);
    }
    expect(t.vaz2108.gravel).toBeGreaterThan(5.2);
    expect(t.vaz2108.gravel).toBeLessThan(6.7);
    // the big engine wins in the open, the light car with the weight on its driven wheels in the woods
    expect(t.falcon.gravel).toBeLessThan(t.vaz2108.gravel - .5);
    expect(t.falcon.forest).toBeGreaterThan(t.vaz2108.forest);
    expect(t.falcon.mud).toBeGreaterThan(t.fulvia.mud);
    expect(t.fulvia.mud).toBeGreaterThan(t.vaz2108.mud);
    expect(t.fulvia.hard).toBeLessThan(t.vaz2108.hard);
  }, 30_000);

  it('the heavy car needs the longest way to stop, the Lancia the shortest on hard ground', () => {
    for (const ground of ['hard', 'gravel', 'forest'] as const) expect(stop('falcon', ground)).toBeGreaterThan(stop('vaz2108', ground) * 1.05);
    expect(stop('fulvia', 'hard')).toBeLessThan(stop('vaz2108', 'hard') * .95);
  }, 20_000);

  it('gravel lets a slide run, forest floor eats its speed', () => {
    const slide = (ground: Ground) => {
      const { v, run } = car('vaz2108', ground);
      run(.3, {}); v.launch(80 / 3.6); v.gear = 3;
      run(.35, { steer: 1, throttle: 1 });
      run(.5, { steer: 1, handbrake: true });
      run(1, { steer: .3, throttle: 1 });
      return v.speedKmh;
    };
    expect(slide('gravel')).toBeGreaterThan(slide('forest') + 8);
  });

  it('the Falcon steps out on the power and comes back', () => {
    const { v, run } = car('falcon', 'gravel');
    run(.3, {}); v.launch(65 / 3.6); v.gear = 2; run(.3, { throttle: 1 });
    let slip = 0;
    run(1, { throttle: 1, steer: 1 }, () => { slip = Math.max(slip, Math.abs(v.bodySlipDeg)); });
    expect(slip).toBeGreaterThan(12);
    expect(slip).toBeLessThan(50);
    run(1.2, { throttle: .5 });
    expect(Math.abs(v.bodySlipDeg)).toBeLessThan(10);
  });

  it('asks the right knack, and nothing of a car that has none', () => {
    const one = { drive: 1, brake: 1, grip: 1 }, k = { hard: { ...one, grip: 2 }, gravel: one, forest: { ...one, grip: .5 }, loose: { ...one, grip: .5 }, mud: { ...one, grip: .5 } };
    expect(knackOf(k, 'grip', 'tarmac', -1, 1, 1)).toBe(2);
    expect(knackOf(k, 'grip', 'gravel', 0, 0, 1)).toBe(1);
    expect(knackOf(k, 'grip', 'gravel', 1, 1, 1)).toBeCloseTo(.125);
    expect(feelOf('late', 'gravel', 0)).toBeGreaterThan(feelOf('late', 'gravel', 1) * 2);
  });
});
