import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { attachCircuit, CircuitClock, outsideTerrain } from '../src/game/circuit';
import { fmtTime } from '../src/hud/playgroundHud';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle } from '../src/sim/vehicle';
import { buildPlayground, HALF_WORLD, WATER_Y, type Playground } from '../src/world/playground';

const data = (f: string) => readFileSync('public/data/' + f);
const json = (name: string) => JSON.parse(data(name + '.json').toString());
const binary = (name: string) => {
  const b = data(name + '.bin');
  return new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2);
};
let pg: Playground;
let world: ReturnType<typeof createWorld>;
const moving = new Vector3(20, 0, 0);

beforeAll(async () => {
  const r = await initPhysics();
  world = createWorld(r);
  pg = buildPlayground({ meta: json('altai-dem'), valley: binary('altai-dem'), horizon: binary('altai-horizon'), course: json('altai-course') }, r, world);
}, 40_000); // builds the whole world
afterAll(() => world.free());

function follow(c: CircuitClock, direction = 1, end = 1) {
  const road = pg.road;
  for (let i = 1; i <= 1000 * end; ++i) {
    const s = (direction === 1 ? i : 1000 - i) * road.length / 1000;
    c.step(.1, road.sampleAt(s).p, moving);
  }
}

describe('Steppe timing and recovery', () => {
  it('keeps every tree off the road and its boughs out of the way', () => {
    expect(pg.trees.length).toBeGreaterThan(3000);
    for (const t of pg.trees) {
      const at = pg.road.project(new Vector3(t.x, t.y, t.z));
      expect(Math.abs(at.lateral)).toBeGreaterThan(3.2);
    }
  });

  it('projects across the last segment and wraps despite a stale hint', () => {
    const road = pg.road;
    expect(road.length).toBeCloseTo(pg.lapLengthM, 6);
    let hint = road.n - 2;
    for (const s of [road.length - 4, road.length - .5, 0, 1, 12, 900]) {
      const q = road.project(road.sampleAt(s).p, hint);
      expect(q.s).toBeCloseTo(s, 5);
      hint = q.index;
    }
  });

  it('counts two consecutive laps and records a time for each', () => {
    const c = new CircuitClock(pg.road);
    follow(c);
    expect(c.lap).toBe(2);
    follow(c);
    expect(c.lap).toBe(3);
    expect(c.best).toBeCloseTo(100, 5);
    expect(c.elapsed).toBeCloseTo(0, 5);
  });

  it('ignores a lap in reverse and rocking across the finish', () => {
    const c = new CircuitClock(pg.road);
    follow(c, -1);
    for (let i = 0; i < 5; ++i) {
      c.step(.1, pg.road.sampleAt(pg.road.length - 1).p, moving);
      c.step(.1, pg.road.sampleAt(1).p, moving);
    }
    expect(c.best).toBeNull();
  });

  it('does not finish on a teleport or by driving beside the gate', () => {
    const c = new CircuitClock(pg.road);
    follow(c, 1, .95);
    c.snap(pg.road.sampleAt(1).p);
    c.step(.1, pg.road.sampleAt(2).p, moving);
    expect(c.lap).toBe(1);
    c.snap(pg.road.pose(pg.road.length - 1, 1, 10).position);
    c.step(.1, pg.road.pose(1, 1, 10).position, moving);
    expect(c.lap).toBe(1);
    c.snap(pg.road.pose(pg.road.length - 1, 1, 3).position);
    c.step(.1, pg.road.pose(1, 1, 3).position, moving);
    expect(c.lap).toBe(2);
    expect(c.elapsed).toBeCloseTo(.05, 2);
  });

  it('keeps the open steppe free and catches all four edges and the lake', () => {
    for (const [x, z] of [[0, HALF_WORLD], [0, -HALF_WORLD], [HALF_WORLD, 0], [-HALF_WORLD, 0]]) {
      expect(outsideTerrain(new Vector3(x, 10, z))).toBe(true);
    }
    expect(outsideTerrain(new Vector3(HALF_WORLD - 10, 10, HALF_WORLD - 10))).toBe(false);
    expect(outsideTerrain(new Vector3(0, WATER_Y - .3, 0))).toBe(false); // wading
    expect(outsideTerrain(new Vector3(0, WATER_Y - 1, 0))).toBe(true);
  });

  it('keeps the timer idle during the actual Rapier spawn drop and recovers from the lake', async () => {
    const r = await initPhysics();
    const car = json('cars/swift');
    const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), car, 'swift'), pg.surfaceAt, car.wheel_pos_cm);
    const arcade = createArcade(v);
    v.arcade = arcade;
    const sim = new Simulation(world, v);
    let recovered = 0;
    const { clock: c } = attachCircuit(sim, arcade, pg, () => recovered++);
    recovered = 0; // exclude initial spawn
    for (let i = 0; i < 240; i++) sim.advance(1 / 60, noInput());
    expect(c.elapsed).toBe(0);
    v.teleport(new Vector3(-500, pg.heightAt(-500, 600) + .4, 600), 0); // on the island, facing the water
    sim.snap();
    c.snap(v.position);
    for (let i = 0; i < 2400 && !recovered; i++) sim.advance(1 / 60, { ...noInput(), digitalSteer: true, throttle: 1 });
    expect(recovered).toBe(1);
    expect(c.elapsed).toBeGreaterThan(0);
    expect(c.lap).toBe(1);
    expect(v.airTime).toBe(0);
    expect(pg.surfaceAt(null as never, undefined, v.position)).toBe('gravel');
    world.removeRigidBody(v.body);
  });

  it('wades through the ford: slower than on gravel, over stones that keep no tracks', async () => {
    const r = await initPhysics(), car = json('cars/vaz2108'), [from, to] = json('altai-course').level[1];
    const run = (s: number) => {
      const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), car, 'vaz2108'), pg.surfaceAt, car.wheel_pos_cm);
      v.arcade = createArcade(v);
      v.soil = pg.soils;
      const sim = new Simulation(world, v), pose = pg.road.pose(s, 1, 0, .3);
      v.teleport(pose.position, pose.yawDeg);
      sim.snap();
      for (let i = 0; i < 60; i++) sim.advance(1 / 60, noInput());
      v.launch(22);
      let wet = 0, up = 1;
      for (let i = 0; i < 60; i++) { sim.advance(1 / 60, noInput()); wet += pg.waterAt(v.position) === null ? 0 : 1; up = Math.min(up, v.up.y); }
      world.removeRigidBody(v.body);
      return { kmh: v.speedKmh, wet, up };
    };
    const ford = run(from + 8), dry = run(2500);
    console.log(ford, dry);
    expect(ford.wet).toBeGreaterThan(55);
    expect(dry.wet).toBe(0);
    expect(ford.kmh).toBeLessThan(dry.kmh - 8);
    expect(ford.kmh).toBeGreaterThan(35);
    expect(ford.up).toBeGreaterThan(.95);
    const { soil } = pg, tile = Math.floor((from + to) / 2 / soil.track.step / 125);
    soil.need(tile);
    const at = tile % soil.track.ring * 125 * 400;
    let give = 0;
    for (let k = at; k < at + 125 * 400; k++) give = Math.max(give, soil.h[k] - soil.floor[k]);
    expect(give).toBeLessThan(.01);
  });

  it('rounds before splitting minutes and seconds', () => {
    expect(fmtTime(9.97)).toBe('0:10.0');
    expect(fmtTime(59.98)).toBe('1:00.0');
  });
});
