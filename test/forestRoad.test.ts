// What forest floor does to the car, against gravel: the VAZ on a straight, level road with the real soil on it.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';
import type { Station } from '../src/world/path';
import { Soil } from '../src/world/soil';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

const road: Station[] = Array.from({ length: 81 }, (_, i) => ({ x: i * 4, y: 0, z: 0, tx: 1, tz: 0, s: i * 4, half: 6, curvature: 0 }));

function car(ground: 'forest' | 'gravel', kmh = 0) {
  const world = createWorld(r), data = json('cars/vaz2108');
  world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1.4, 0));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm);
  v.arcade = createArcade(v);
  const soil = v.soil = new Soil({ stations: road, forest: ground === 'forest' ? [-100, 500] : [900, 1000], forks: [] }, () => 0);
  const sim = new Simulation(world, v);
  world.step();
  v.teleport(new Vector3(20, .02, 1), 0);
  sim.snap();
  const run = (seconds: number, input: Partial<DriverInput>, each: (t: number) => boolean | void = () => {}) => {
    for (let t = 0; t < seconds; t += PHYSICS_DT) {
      sim.advance(PHYSICS_DT, { ...noInput(), digitalSteer: true, ...input });
      if (each(t)) return t;
    }
    return seconds;
  };
  if (kmh) {
    run(.4, {});
    v.launch(kmh / 3.6);
    v.gear = kmh > 55 ? 3 : 2;
    sim.snap();
  }
  return { v, run, soil };
}

describe('the forest road', () => {
  it('sinks under a parked car within seconds, much more than gravel, and then holds it', () => {
    const sunk = (ground: 'forest' | 'gravel') => {
      const { v, run, soil } = car(ground);
      run(.05, {});
      const at = v.wheels.map((w) => soil.index(w.contactPoint.x, w.contactPoint.z)), before = at.map((k) => soil.h[k]);
      const deep = () => at.reduce((sum, k, i) => sum + before[i] - soil.h[k], 0) / 4;
      run(3, {});
      const soon = deep();
      run(3, {});
      return { soon, later: deep() };
    };
    const forest = sunk('forest'), gravel = sunk('gravel');
    expect(forest.soon).toBeGreaterThan(.01);
    expect(forest.soon).toBeGreaterThan(gravel.soon * 2.5);
    expect(forest.later - forest.soon).toBeLessThan(.004);
    expect(forest.later).toBeLessThan(.07);
  });

  it('is more slippery than gravel and holds the car back, but lets it go', () => {
    const drive = (ground: 'forest' | 'gravel') => {
      const stop = car(ground, 80), x = stop.v.position.x, roll = car(ground, 60), start = car(ground);
      stop.run(8, { brake: 1 }, () => stop.v.speedKmh < 2);
      roll.run(2, {});
      start.run(3, {}); // it has sunk in by now
      return { brake: stop.v.position.x - x, roll: roll.v.speedKmh, start: start.run(9, { throttle: 1 }, () => start.v.speedKmh > 60) };
    };
    const forest = drive('forest'), gravel = drive('gravel');
    expect(forest.brake / gravel.brake).toBeGreaterThan(1.08);
    expect(forest.brake / gravel.brake).toBeLessThan(1.35);
    expect(forest.roll).toBeLessThan(gravel.roll - 2);
    expect(forest.start).toBeLessThan(5);
  }, 20_000); // six drives
});
