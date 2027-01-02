// How the VAZ drives in the rain and through puddles, on a flat plane without the world.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { CarEvents, splashForce } from '../src/game/carEvents';
import { events, type GameEvents } from '../src/game/events';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning, type Surface } from '../src/sim/tuning';
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';
import { Soil } from '../src/world/soil';
import { afloat } from '../src/sim/wet';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

function car(ground: Surface) {
  const world = createWorld(r), data = json('cars/vaz2108');
  world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => ground, data.wheel_pos_cm);
  v.arcade = createArcade(v);
  const sim = new Simulation(world, v);
  world.step();
  v.teleport(new Vector3(0, .02, 0), 0);
  sim.snap();
  const run = (seconds: number, input: Partial<DriverInput>, each: () => void = () => {}) => {
    for (let t = 0; t < seconds; t += PHYSICS_DT) { sim.advance(PHYSICS_DT, { ...noInput(), digitalSteer: true, ...input }); each(); }
  };
  return { v, run };
}
/** Pulls away, bends, slides on the handbrake and stops: where it ends up. */
function lap(ground: Surface, before: (v: Vehicle) => void = () => {}) {
  const { v, run } = car(ground);
  before(v);
  run(4, { throttle: 1 });
  run(1, { throttle: .6, steer: .7 });
  run(.6, { steer: -1, handbrake: true });
  run(1, { throttle: 1 });
  run(.8, { brake: 1 });
  return [v.position.x, v.position.z, v.yawDeg, v.speedKmh, v.rpm];
}

/** What the same drive comes to in dry weather (SHOW=1 prints it, for when the car or the ground was changed on purpose). */
const BEFORE: Partial<Record<Surface, number[]>> = {
  gravel: [82.12795, 37.91869, 85.31294, 43.22156, 1983.87057], tarmac: [85.61877, 42.40879, 74.83242, 43.22405, 2017.62449], grass: [51.70495, 13.66398, 31.25372, 28.37359, 1233.7217],
};

describe('clear weather', () => {
  it.each(Object.entries(BEFORE) as [Surface, number[]][])('drives on %s exactly as before', (ground, before) => {
    const never = lap(ground);
    if (process.env.SHOW) process.stdout.write(`${ground} ${JSON.stringify(never.map((x) => +x.toFixed(5)))}\n`);
    never.forEach((x, i) => expect(x).toBeCloseTo(before[i], 2));
    expect(lap(ground, (v) => v.rain(0, null))).toEqual(never);
    // and once it has rained and dried again
    expect(lap(ground, (v) => { v.rain(.8, () => .05); v.rain(0, null); })).toEqual(never);
  });
});

/** Rolling at this speed, straight ahead along x. */
function rolling(ground: Surface, kmh: number, wet: number, water: ((x: number, z: number) => number) | null = null) {
  const c = car(ground), { v, run } = c;
  v.rain(wet, water);
  run(.5, {});
  v.launch(kmh / 3.6);
  v.gear = kmh > 85 ? 4 : kmh > 55 ? 3 : 2;
  run(.3, { throttle: 1 });
  return c;
}

describe('rain', () => {
  const stop = (ground: Surface, wet: number) => {
    const { v, run } = rolling(ground, 100, wet), from = v.position.x;
    let far = 0, held = false;
    run(7, { brake: 1 }, () => { held ||= v.speedKmh < 3; if (!held) far = v.position.x - from; });
    return far;
  };
  it('makes the way to a stop longer, most of all on tarmac, a little with each bit of wetness', () => {
    const tarmac = [0, .5, 1].map((wet) => stop('tarmac', wet)), gravel = [0, 1].map((wet) => stop('gravel', wet));
    expect(tarmac[1]).toBeGreaterThan(tarmac[0] * 1.1);
    expect(tarmac[2]).toBeGreaterThan(tarmac[1] * 1.1);
    expect(tarmac[2]).toBeLessThan(tarmac[0] * 1.7); // wet, not ice
    expect(gravel[1]).toBeGreaterThan(gravel[0] * 1.06);
    expect(gravel[1] / gravel[0]).toBeLessThan(tarmac[2] / tarmac[0]);
  });

  it('widens the bend and loosens the tail, and the car still comes back by itself', () => {
    const bend = (ground: Surface, wet: number) => {
      const { v, run } = rolling(ground, 80, wet);
      let slip = 0;
      run(2.5, { steer: 1, throttle: .5 }, () => { slip = Math.max(slip, Math.abs(v.bodySlipDeg)); });
      const turned = v.yawDeg;
      run(1, { throttle: .6 });
      return { turned, slip, after: Math.abs(v.bodySlipDeg) };
    };
    for (const ground of ['tarmac', 'gravel', 'grass'] as const) {
      const dry = bend(ground, 0), wet = bend(ground, 1);
      expect(wet.turned).toBeLessThan(dry.turned * .96);
      expect(wet.turned).toBeGreaterThan(dry.turned * .6);
      expect(wet.slip).toBeGreaterThan(dry.slip * 1.3);
      expect(wet.slip).toBeLessThan(25);
      expect(wet.after).toBeLessThan(3);
    }
  });

  it('takes some of the pull and of the top speed, most in soaked grass', () => {
    const top = (ground: Surface, wet: number) => { const { v, run } = car(ground); v.rain(wet, null); run(25, { throttle: 1 }); return v.speedKmh; };
    const gravel = top('gravel', 1) / top('gravel', 0), grass = top('grass', 1) / top('grass', 0);
    expect(gravel).toBeLessThan(.995);
    expect(gravel).toBeGreaterThan(.9);
    expect(grass).toBeLessThan(gravel);
    expect(grass).toBeGreaterThan(.7);
  });
});

describe('soaked soil', () => {
  /** Wheels that spin and then slide on the real forest floor. */
  const plough = (wet: number) => {
    const { v, run } = car('gravel'), soil = v.soil = new Soil({ stations: Array.from({ length: 81 }, (_, i) => ({ x: i * 4, y: 0, z: 0, tx: 1, tz: 0, s: i * 4, half: 6, curvature: 0 })), forest: [-100, 500], forks: [] }, () => 0);
    v.teleport(new Vector3(20, .02, 1), 0);
    v.rain(wet, null);
    run(.05, {});
    // the first metres, where the wheels spin: this much of the road is in memory from the start
    const cells: number[] = [];
    for (let at = 18; at < 30; at += .04) for (let l = -1; l < 3; l += .04) cells.push(soil.index(at, l));
    const before = cells.map((k) => soil.h[k]);
    run(3, { throttle: 1 });
    let moved = 0, deepest = 0;
    cells.forEach((k, n) => { moved += Math.abs(soil.h[k] - before[n]); deepest = Math.max(deepest, before[n] - soil.h[k]); expect(soil.h[k]).toBeGreaterThan(soil.floor[k] - .001); });
    return { moved, deepest, kmh: v.speedKmh };
  };
  it('is torn up deeper and slows the car, but lets it go', () => {
    const dry = plough(0), wet = plough(1);
    expect(wet.moved).toBeGreaterThan(dry.moved * 1.15);
    expect(wet.deepest).toBeGreaterThan(dry.deepest);
    expect(wet.kmh).toBeLessThan(dry.kmh * .93);
    expect(wet.kmh).toBeGreaterThan(dry.kmh * .5);
  });
});

describe('a puddle', () => {
  const edge = 30, end = 36;
  /** Through 6 m of water, `deep` on the left and on the right. */
  const through = (kmh: number, left: number, right = left) => {
    const c = rolling('gravel', kmh, .8, (x, z) => x > edge && x < end ? z < 0 ? left : right : 0), { v, run } = c;
    let swims = 0, blow = 0, last = v.speedKmh;
    for (let n = 0; v.position.x < end + 3 && n < 2000; n++) run(PHYSICS_DT / 2, { throttle: .5 }, () => { swims = Math.max(swims, v.wheels[0].afloat); blow = Math.max(blow, (last - v.speedKmh) / 3.6 / PHYSICS_DT); last = v.speedKmh; });
    return { kmh: v.speedKmh, yaw: v.yawDeg, swims, blow };
  };

  it('holds the car back, more the deeper it is and the faster the car', () => {
    const dry = through(90, 0), shallow = through(90, .02), deep = through(90, .08), slow = through(40, .08), slowDry = through(40, 0);
    expect(shallow.kmh).toBeLessThan(dry.kmh - .8);
    expect(deep.kmh).toBeLessThan(shallow.kmh - 1.5);
    expect(deep.blow).toBeGreaterThan(slow.blow);
    expect(slow.kmh).toBeGreaterThan(slowDry.kmh * .85);
    // never a wall: the crash detector starts at 42 m/s2
    expect(through(150, .3).blow).toBeLessThan(20);
  });

  it('on one side pulls the car to that side, no more than a driver can hold', () => {
    const left = through(80, .06, 0).yaw, right = through(80, 0, .06).yaw;
    expect(left).toBeLessThan(-2);
    expect(left).toBeGreaterThan(-12);
    expect(right).toBeCloseTo(-left, 0);
  });

  it('lets the tyres swim for a moment, only fast and only in deep water', () => {
    expect(afloat(.08, 50 / 3.6, .1)).toBe(0);
    expect(through(110, .008).swims).toBe(0);
    expect(through(110, .08).swims).toBeGreaterThan(.4);
    expect(afloat(.08, 30, 2)).toBeLessThan(afloat(.08, 30, .1) * .5);
  });

  it('never keeps a car, however deep and wherever it stands', () => {
    for (const deep of [.1, .5]) {
      const { v, run } = car('gravel');
      v.rain(1, () => deep);
      run(4, { throttle: 1 });
      expect(v.speedKmh).toBeGreaterThan(17);
      run(4, { brake: 1 });
      expect(v.forwardSpeedKmh).toBeLessThan(-5);
    }
  });

  it('is told once for each wheel that runs into it', () => {
    const { v, run } = rolling('gravel', 60, .8, (x) => x > edge && x < end ? .05 : 0), watch = new CarEvents(), seen: GameEvents['puddle'][] = [], off = events.on('puddle', (e) => seen.push(e));
    watch.step(v, PHYSICS_DT);
    run(3, { throttle: .5 }, () => watch.step(v, PHYSICS_DT));
    off();
    expect(seen.map((e) => e.wheel).sort()).toEqual([0, 1, 2, 3]);
    expect(watch.impacts).toBe(0);
    for (const e of seen) {
      expect(e.depth).toBeGreaterThan(.03);
      expect(e.depth).toBeLessThanOrEqual(.05);
      expect(e.strength).toBeGreaterThan(.2);
      expect(e.pos.x).toBeGreaterThan(edge - .5);
    }
    // a small one at the same speed is a smaller splash
    expect(splashForce(.02, 60)).toBeLessThan(splashForce(.05, 60) * .7);
  });
});
