// What the simulated car reports when it runs into something: the whole way from the collision to the dent.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { CarEvents } from '../src/game/carEvents';
import { Damage, type Mark } from '../src/game/damage';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle } from '../src/sim/vehicle';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

/** Rolls at `kmh` along +x over ground that rises by `slope` from x = 0, or into a wall there. */
function drive(kmh: number, what: 'wall' | number): Mark[] {
  const world = createWorld(r), data = json('cars/vaz2108'), points: number[] = [], faces: number[] = [];
  const high = (x: number) => typeof what === 'number' ? Math.min(3, Math.max(0, x) * what) : 0;
  for (let i = 0, x = -40; x <= 80; i++, x += .25) {
    points.push(x, high(x), -40, x, high(x), 40);
    if (i) { const a = 2 * i - 2; faces.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  world.createCollider(r.ColliderDesc.trimesh(new Float32Array(points), new Uint32Array(faces), r.TriMeshFlags.FIX_INTERNAL_EDGES));
  if (what === 'wall') world.createCollider(r.ColliderDesc.cuboid(.5, 2, 40).setTranslation(.5, 2, 0));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm);
  v.arcade = createArcade(v);
  const sim = new Simulation(world, v), events = new CarEvents(), damage = new Damage(() => .5), marks: Mark[] = [];
  events.onHit = (h) => { const m = damage.take(h); if (m) marks.push(m); return !!m; };
  world.step();
  v.teleport(new Vector3(-12, .02, 0), 0);
  sim.snap();
  for (let t = 0; t < .4; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput());
  v.launch(kmh / 3.6);
  sim.snap();
  sim.onStep = (dt) => { events.step(v, dt); damage.step(dt); };
  for (let t = 0; t < 2.5; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput());
  return marks;
}
const deepest = (m: Mark[]) => Math.max(0, ...m.map((x) => x.depth));

describe('hits', () => {
  it('dents the nose at a wall, deeper the faster', () => {
    const slow = drive(25, 'wall'), fast = drive(70, 'wall');
    expect(slow.every((m) => m.side === 'front')).toBe(true);
    expect(deepest(fast)).toBeGreaterThan(.1);
    // where the metal is, not somewhere under the bonnet
    for (const m of [...slow, ...fast]) expect(m.at.x).toBeGreaterThan(1.7);
    expect(deepest(fast)).toBeGreaterThan(1.4 * deepest(slow));
  });
  it('leaves the car whole on slopes it can drive up', () => {
    for (const slope of [.1, .25]) expect(deepest(drive(80, slope)), `${slope}`).toBe(0);
  });
  it('crumples the nose at a steep bank of earth', () => {
    expect(deepest(drive(90, 1.4))).toBeGreaterThan(.03);
  });
});
