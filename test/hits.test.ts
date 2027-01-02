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
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';
import { events as told, type GameEvents } from '../src/game/events';
import { fromCar } from '../src/game/damage';
import { Fences } from '../src/world/fences';
import { DataTexture } from 'three';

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

/** A car standing on a wide flat field. */
function field(): { v: Vehicle; sim: Simulation; world: ReturnType<typeof createWorld> } {
  const world = createWorld(r), data = json('cars/vaz2108');
  world.createCollider(r.ColliderDesc.cuboid(400, 1, 400).setTranslation(0, -1, 0));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm);
  v.arcade = createArcade(v);
  const sim = new Simulation(world, v);
  world.step();
  v.teleport(new Vector3(-12, .02, 0), 0);
  sim.snap();
  for (let t = 0; t < .5; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput());
  return { v, sim, world };
}

describe('hits', () => {
  it('tell one crash once, whoever felt it first', () => {
    const { v, sim, world } = field(), events = new CarEvents(), seen: GameEvents['impact'][] = [];
    world.createCollider(r.ColliderDesc.cuboid(.5, 2, 40).setTranslation(.5, 2, 0));
    sim.onDeflect = (e) => told.emit('impact', { speed: e.speedKmh, hard: false, pos: e.pos, normal: e.normal, hit: fromCar(v, e.speedKmh, e.normal, { points: [], by: 'wall' }, e.pos) });
    const off = told.on('impact', (e) => { if (e.hit) events.tell(e.speed); seen.push(e); });
    v.launch(18);
    sim.snap();
    for (let t = 0; t < 1.5; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput(), (dt, i) => { events.step(v, dt); return i; });
    off();
    expect(seen.length).toBeGreaterThan(1);
    // all but the first are known to be the same one, unless much harder
    for (let i = 1; i < seen.length; i++) if (!seen[i].hit) expect(seen[i].again || seen[i].speed > seen[i - 1].speed * 1.25).toBe(true);
  });

  it('do not take a fence for a wall, however fast it goes down', () => {
    const { v, sim } = field(), events = new CarEvents(), seen: string[] = [], fences = new Fences(new DataTexture(new Uint8Array(4), 1, 1));
    for (const z of [-4, -2, 0, 2]) fences.add('picket', [0, z], [0, z + 2], () => 0, [.5, .5, .5], () => .5);
    fences.meshes();
    const offs = [told.on('impact', (e) => seen.push(`impact ${e.speed}`)), told.on('breakable', () => seen.push('fence'))];
    let hits = 0;
    events.onHit = () => { hits++; return false; };
    v.launch(150 / 3.6);
    sim.snap();
    const before = v.body.linvel().x;
    for (let t = 0; t < .6; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput(), (dt, i) => { fences.update(v, dt); events.step(v, dt); return i; });
    for (const off of offs) off();
    expect(new Set(seen)).toEqual(new Set(['fence']));
    expect(hits).toBe(0);
    expect(v.body.linvel().x).toBeLessThan(before - 1);
  });

  it('leave a car alone that is held with the brake, but help one that is stuck', () => {
    const wait = (gear: number, pedals: Partial<DriverInput>, transmission: 'manual' | 'automatic') => {
      const { v, sim, world } = field();
      // it cannot move, as in a ditch
      for (const x of [-15, -9]) world.createCollider(r.ColliderDesc.cuboid(.5, 2, 4).setTranslation(x - Math.sign(x + 12) * -.1, 2, 0));
      v.transmission = transmission as typeof v.transmission;
      v.gear = gear;
      let helped = 0;
      const arcade = v.arcade as unknown as { recover: (...a: unknown[]) => unknown };
      arcade.recover = () => { helped++; };
      for (let t = 0; t < 5; t += PHYSICS_DT) sim.advance(PHYSICS_DT, { ...noInput(), ...pedals });
      return helped;
    };
    expect(wait(1, { brake: 1 }, 'manual')).toBe(0);
    expect(wait(-1, { throttle: 1 }, 'manual')).toBe(0);
    expect(wait(1, { throttle: 1 }, 'manual')).toBeGreaterThan(0);
  });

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
