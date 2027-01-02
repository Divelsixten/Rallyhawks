// A car on its roof or its side lies on the road that is seen, although the colliders are lower there.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle } from '../src/sim/vehicle';
import type { Station } from '../src/world/path';
import { BODY_SINK, Soil } from '../src/world/soil';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

const road: Station[] = Array.from({ length: 81 }, (_, i) => ({ x: i * 4, y: 0, z: 0, tx: 1, tz: 0, s: i * 4, half: 6, curvature: 0 }));

function lying(id: string, roll: number, drop: number, speed = 0) {
  const world = createWorld(r), data = json(`cars/${id}`);
  world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1 - BODY_SINK, 0));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, id), () => 'gravel', data.wheel_pos_cm);
  v.soil = new Soil({ stations: road, forest: [900, 1000], forks: [] }, () => 0);
  const sim = new Simulation(world, v);
  world.step();
  v.body.setTranslation({ x: 100, y: drop, z: 0 }, true);
  v.body.setRotation(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), roll), true);
  v.body.setLinvel({ x: speed, y: 0, z: 0 }, true);
  sim.snap();
  let high = -9, fast = 0;
  const run = (seconds: number) => {
    for (let t = 0; t < seconds; t += PHYSICS_DT) { sim.advance(PHYSICS_DT, noInput()); const u = v.body.linvel(); high = Math.max(high, v.body.translation().y); fast = Math.max(fast, u.y); }
  };
  return { v, run, seen: () => ({ high, fast }) };
}

describe('a car that has rolled over', () => {
  it.each(['vaz2108', 'fulvia'])('rests with the roof of the %s on the road, not in it', (id) => {
    const { v, run, seen } = lying(id, Math.PI, 1.9);
    run(3.5);
    // it lies on the front edge of the roof and on the nose
    const low = [[1.9, .9], [.2, v.t.roof], [-1.2, v.t.roof]].map(([x, y]) => new Vector3(x, y, 0).applyQuaternion(v.body.rotation() as Quaternion).add(v.body.translation() as Vector3).y);
    expect(v.up.y).toBeLessThan(-.9);
    expect(Math.min(...low)).toBeGreaterThan(-.06);
    expect(Math.min(...low)).toBeLessThan(.03);
    expect(seen().fast).toBeLessThan(1.5); // the road does not throw it
    expect(new Vector3().copy(v.body.linvel() as Vector3).length()).toBeLessThan(.15);
  });

  it('slides on and comes to a stop', () => {
    const { v, run } = lying('vaz2108', Math.PI, 1.5, 12);
    run(.5);
    expect(v.body.linvel().x).toBeGreaterThan(5);
    run(4);
    expect(Math.abs(v.body.linvel().x)).toBeLessThan(.3);
  });
});
