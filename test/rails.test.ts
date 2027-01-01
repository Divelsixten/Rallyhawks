import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle } from '../src/sim/vehicle';
import { buildPlayground, type Playground } from '../src/world/playground';
import { railRuns, type RailRun } from '../src/world/rails';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8')), u16 = (f: string) => { const b = readFileSync(`public/data/${f}.bin`); return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
let pg: Playground, runs: RailRun[], sim: Simulation, car: Vehicle;
beforeAll(async () => {
  const rapier = await initPhysics(), world = createWorld(rapier), course = json('altai-course'), data = json('cars/vaz2108');
  pg = buildPlayground({ meta: json('altai-dem'), valley: u16('altai-dem'), horizon: u16('altai-horizon'), course }, rapier, world);
  runs = railRuns(pg.course, course.forest, pg.heightAt);
  car = new Vehicle(rapier, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), pg.surfaceAt, data.wheel_pos_cm);
  car.arcade = createArcade(car);
  sim = new Simulation(world, car);
  world.step();
}, 40_000);

describe('guard rails', () => {
  it('stand where a bend hangs over a drop, and leave most of the lap open', () => {
    const all = runs.reduce((sum, q) => sum + q.to - q.from, 0);
    expect(all).toBeGreaterThan(500);
    expect(all).toBeLessThan(1800);
    // the long bend over the lake
    expect(runs.some((q) => q.side === -1 && q.from < 3960 && q.to > 4060)).toBe(true);
    for (const { from, to } of runs) for (const [a, b] of [pg.course.bridge, pg.course.village]) expect(to < a || from > b).toBe(true);
  });

  it('hold a car that runs into them, and let it slide on', () => {
    for (const q of runs) for (const [kmh, deg] of [[90, 25], [120, 40]]) {
      const s = (q.from + q.to) / 2 - 8, o = pg.road.pose(s, 1, 0, .1);
      car.teleport(o.position, o.yawDeg);
      sim.snap();
      for (let t = 0; t < .2; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput());
      const k = kmh / 3.6, a = deg * Math.PI / 180 * q.side, f = car.forward.clone(), r = car.right.clone(), v = f.multiplyScalar(Math.cos(a) * k).add(r.multiplyScalar(Math.sin(a) * k));
      car.body.setLinvel({ x: v.x, y: v.y, z: v.z }, true);
      let out = 0, high = 0;
      for (let t = 0; t < 1.2; t += PHYSICS_DT) {
        sim.advance(PHYSICS_DT, { ...noInput(), throttle: .5 }, (dt, i) => (pg.collide(car, dt), i));
        const p = car.position, near = pg.course.loop.reduce((m, e) => (Math.hypot(e.x - p.x, e.z - p.z) < Math.hypot(m.x - p.x, m.z - p.z) ? e : m));
        if (near.s < q.from + 3 || near.s > q.to - 3) break;
        out = Math.max(out, q.side * ((p.x - near.x) * -near.tz + (p.z - near.z) * near.tx) - near.half);
        high = Math.max(high, p.y - pg.heightAt(near.x, near.z));
      }
      const where = `${Math.round(s)} m at ${kmh} km/h, ${deg} degrees: ${out.toFixed(2)} ${high.toFixed(2)} ${Math.round(car.speedKmh)}`;
      if (process.env.SHOW) console.log(where, car.bodySlipDeg.toFixed(0));
      expect(out, where).toBeLessThan(1.3);
      expect(high, where).toBeLessThan(2.2);
      expect(car.velocity.length() * 3.6, where).toBeGreaterThan(deg > 30 ? 20 : 45);
      expect(new THREE.Vector3(0, 1, 0).applyQuaternion(sim.renderRot).y, where).toBeGreaterThan(.5);
    }
  }, 40_000);
});
