// How the VAZ flies: never higher than the slope it came up throws it, flat, and down again on its wheels.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning, type Surface } from '../src/sim/tuning';
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

type Ground = (x: number) => number;
const H = .25, FROM = -40, TO = 160;
/** A ramp of `deg`, `high` m, that starts over `toe` m; then level ground, or down the far side. */
function ramp(deg: number, high: number, toe: number, over: 'level' | 'hump'): Ground {
  const slope = Math.tan(deg * Math.PI / 180), ys: number[] = [];
  let y = 0, top = false;
  for (let x = FROM; x <= TO; x += H) {
    if (x > 0 && !top) { y += H * slope * (toe ? Math.min(1, x / toe) : 1); if (y >= high) { y = high; top = true; } } else if (top && over === 'hump') y = Math.max(0, y - H * .35);
    ys.push(y);
  }
  return (x) => { const k = Math.min(ys.length - 2, Math.max(0, (x - FROM) / H)), i = Math.floor(k); return ys[i] + (ys[i + 1] - ys[i]) * (k - i); };
}

function setup(ground: Ground, surface: Surface = 'gravel') {
  const world = createWorld(r), data = json('cars/vaz2108'), points: number[] = [], faces: number[] = [];
  for (let i = 0, x = FROM; x <= TO; i++, x += H) {
    points.push(x, ground(x), -60, x, ground(x), 60);
    if (i) { const a = 2 * i - 2; faces.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  }
  world.createCollider(r.ColliderDesc.trimesh(new Float32Array(points), new Uint32Array(faces), r.TriMeshFlags.FIX_INTERNAL_EDGES));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => surface, data.wheel_pos_cm);
  v.arcade = createArcade(v);
  const sim = new Simulation(world, v), run = (seconds: number, input: Partial<DriverInput>, each: () => void = () => {}) => {
    for (let t = 0; t < seconds; t += PHYSICS_DT) { sim.advance(PHYSICS_DT, { ...noInput(), ...input }); each(); }
  };
  world.step();
  const put = (x: number, y = .02) => { v.teleport(new Vector3(x, y, 0), 0); sim.snap(); };
  return { v, sim, run, put };
}

/** Off the throttle at the foot of the ramp, so that whatever it gains there comes out of nowhere. */
function jump(kmh: number, ground: Ground) {
  const { v, sim, run, put } = setup(ground), energy = () => .5 * v.velocity.lengthSq() + 9.81 * v.position.y;
  put(-10);
  run(.5, {});
  v.launch(kmh / 3.6);
  v.gear = kmh > 85 ? 4 : 3;
  sim.snap();
  let speed = 0, at = 0, gain = 0, top = 0, air = 0, tilt = 1, flights = 0, flying = false;
  run(4.5, {}, () => {
    if (v.position.x < -2.5) { speed = v.velocity.length(); at = energy(); } else gain = Math.max(gain, energy() - at);
    top = Math.max(top, v.position.y);
    air = Math.max(air, v.airTime);
    tilt = Math.min(tilt, v.up.y);
    if (v.airTime > .1 && !flying) flights++;
    flying = v.airTime > .1;
  });
  return { speed, gain, top, air, tilt, flights, v };
}

const cases = [10, 20, 30, 45].flatMap((deg) => [40, 80, 120].map((kmh) => ({ deg, kmh })));

describe('jumps', () => {
  for (const [name, high, toe, over] of [['a bank with a sharp foot', 2, 0, 'level'], ['a bank with a round foot', 2, 4, 'level'], ['a hump', 1, 3, 'hump']] as const) {
    it.each(cases)(`flies no higher than ${name} of $deg° throws it at $kmh km/h`, ({ deg, kmh }) => {
      const { speed, gain, top, air, tilt, flights, v } = jump(kmh, ramp(deg, high, toe, over));
      const up = speed * Math.sin(deg * Math.PI / 180), ballistic = high + up * up / 19.62;
      expect(top, 'apex').toBeLessThan(ballistic + .15);
      expect(air, 'airtime').toBeLessThan((up + Math.sqrt(up * up + 19.62 * high)) / 9.81 + .1);
      expect(gain, 'energy out of nowhere').toBeLessThan(1.5); // J/kg: the springs' own 15 cm
      expect(flights, 'rebounds').toBeLessThanOrEqual(2);
      expect(tilt, 'tumbling').toBeGreaterThan(deg <= 30 ? .75 : .6);
      expect(v.up.y).toBeGreaterThan(.7);
    });
  }

  it('falls like a stone, whatever the driver does', () => {
    const { v, run, put } = setup(() => 0);
    put(0, 8);
    v.body.setLinvel({ x: 20, y: 0, z: 0 }, true);
    run(.5, { throttle: 1, steer: 1 });
    expect(v.velocity.y).toBeGreaterThan(-9.81 * .5 - .25);
    expect(v.velocity.y).toBeLessThan(-9.81 * .5 + .25);
    expect(v.velocity.x).toBeLessThanOrEqual(20.01);
    expect(Math.abs(Math.asin(v.forward.y)) * 57.3).toBeLessThan(6);
  });

  it('lands heavily: one rebound at most, and no push from it', () => {
    const { v, run, put } = setup(() => 0);
    put(-20, 2);
    v.body.setLinvel({ x: 22, y: 0, z: 0 }, true);
    for (const w of v.wheels) w.omega = 22 / v.t.wheelRadius;
    let landed = 0, squat = 0, rise = 0, fast = 0, t = 0;
    run(2.5, {}, () => {
      t += PHYSICS_DT;
      if (!landed && v.wheelsInContact >= 2) landed = t;
      if (!landed) return;
      fast = Math.max(fast, v.forwardSpeed);
      squat = Math.min(squat, v.position.y);
      rise = Math.max(rise, t > landed + .25 ? v.position.y : 0);
    });
    expect(squat).toBeLessThan(-.1);
    expect(rise).toBeLessThan(.2);
    expect(fast).toBeLessThan(22.1);
    expect(Math.abs(v.velocity.y)).toBeLessThan(.1);
    expect(v.wheelsInContact).toBe(4);
  });

  it('gets its wheels under it after a crooked take-off', () => {
    const { v, run, put } = setup(() => 0);
    put(-20, 3);
    v.body.setLinvel({ x: 20, y: 3, z: 0 }, true);
    v.body.setAngvel({ x: .5, y: 0, z: -.6 }, true);
    run(4, {});
    expect(v.up.y).toBeGreaterThan(.95);
    expect(v.wheelsInContact).toBe(4);
  });
});

describe('the handbrake and the driven wheels', () => {
  const pull = (surface: Surface, handbrake: boolean) => {
    const { v, run, put } = setup(() => 0, surface);
    put(0);
    run(.5, {});
    let front = 0, rear = 0, n = 0;
    const x = v.position.x;
    run(2, { throttle: 1, handbrake }, () => { n++; front += v.wheels[0].longSlipCms / 100; rear = Math.max(rear, Math.abs(v.wheels[2].omega)); });
    return { front: front / n, rear, way: v.position.x - x };
  };
  it('holds the rear wheels still: only the front ones scrabble', () => {
    for (const on of ['tarmac', 'gravel', 'dirt', 'grass'] as const) {
      const held = pull(on, true), free = pull(on, false);
      expect(held.rear).toBeLessThan(.5);
      expect(held.way).toBeLessThan(free.way * .4);
    }
  });
  it('spins on loose ground, hardly on tarmac', () => {
    const [tarmac, gravel, dirt, grass] = (['tarmac', 'gravel', 'dirt', 'grass'] as const).map((on) => pull(on, false).front);
    expect(tarmac).toBeLessThan(.8);
    expect(gravel).toBeGreaterThan(tarmac);
    expect(dirt).toBeGreaterThan(gravel * 1.4);
    expect(grass).toBeGreaterThan(dirt);
    expect(pull('dirt', true).front).toBeGreaterThan(5);
  });
});
