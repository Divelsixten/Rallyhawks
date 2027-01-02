// How the VAZ drives, on a flat gravel plane without the world.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { DataTexture, Quaternion, Vector3 } from 'three';
import { createArcade } from '../src/sim/arcade';
import { Boulders } from '../src/world/boulders';
import { Fences, type FenceKind } from '../src/world/fences';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { BodyLean } from '../src/car/bodyLean';
import { EngineSound } from '../src/audio/engineModel';
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

const DOCS = !!process.env.SHOW;
function car(kmh = 0, height = .02, grade = 0) {
  const world = createWorld(r), data = json('cars/vaz2108'), tilt = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), Math.atan(grade)), under = new Vector3(0, -1, 0).applyQuaternion(tilt);
  world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(under.x, under.y, under.z).setRotation(tilt));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm);
  v.arcade = createArcade(v);
  const sim = new Simulation(world, v);
  world.step();
  v.teleport(new Vector3(0, height, 0), 0);
  sim.snap();
  const run = (seconds: number, input: Partial<DriverInput>, each: () => void = () => {}) => {
    for (let t = 0; t < seconds; t += PHYSICS_DT) { sim.advance(PHYSICS_DT, { ...noInput(), digitalSteer: true, ...input }); each(); }
  };
  if (kmh) {
    run(.5, {});
    v.launch(kmh / 3.6);
    v.gear = kmh > 85 ? 4 : kmh > 55 ? 3 : 2;
    sim.snap();
    run(.5, { throttle: 1 });
  }
  return { v, run };
}
const show = (name: string, o: object) => { if (DOCS) console.log(name, JSON.stringify(o)); };

describe('VAZ-2108', () => {
  it('is light, front-driven, and wakes up above 4500 rpm', () => {
    const { v } = car();
    expect(v.t.massKg).toBeLessThanOrEqual(900);
    expect(v.t.drivetrain).toBe('FWD');
    const kw = (rpm: number) => {
      const c = v.t.torqueCurve, x = rpm / v.t.maxRpm, i = c.findIndex(([a]) => a >= x), [a, p] = c[i - 1], [b, q] = c[i];
      return v.t.maxTorqueNm * (p + (q - p) * (x - a) / (b - a)) * rpm / 9549;
    };
    const horses = Math.max(...Array.from({ length: 70 }, (_, i) => kw(800 + i * 100))) * 1.36;
    show('power', { horses });
    expect(horses).toBeGreaterThan(130);
    expect(horses).toBeLessThan(165);
    expect(kw(5500) / 5500).toBeGreaterThan(kw(3500) / 3500 * 1.3);
  });

  it('shoots away from rest and flattens out in the middle', () => {
    const { v, run } = car(), at: Record<number, number> = {};
    let time = 0;
    run(20, { throttle: 1 }, () => { time += PHYSICS_DT; for (const k of [60, 100, 130]) if (!at[k] && v.speedKmh >= k) at[k] = time; });
    show('pull', at);
    expect(at[60]).toBeLessThan(3.5);
    expect(at[130] - at[100]).toBeGreaterThan(at[60] * 1.05);
  });

  it('hardly slows down on a steep climb', () => {
    const reach = (grade: number) => { const { v, run } = car(0, .02, grade); run(6, { throttle: 1 }); return v.speedKmh; };
    const flat = reach(0), climb = reach(.25);
    show('climb', { flat, climb });
    expect(climb).toBeGreaterThan(flat * .9);
    expect(climb).toBeLessThan(flat);
  });

  it('pulls to 100 km/h briskly and straight', () => {
    const { v, run } = car();
    let time = 0, t100 = 0, top = 0;
    run(25, { throttle: 1 }, () => { time += PHYSICS_DT; if (!t100 && v.speedKmh >= 100) t100 = time; top = Math.max(top, v.speedKmh); });
    show('straight', { t100, top, drift: v.position.z });
    expect(t100).toBeGreaterThan(4);
    expect(t100).toBeLessThan(8.5);
    expect(top).toBeGreaterThan(140);
    expect(Math.abs(v.position.z)).toBeLessThan(2);
  });

  /** Into a bend at 90 km/h, then half a second on or off the power. */
  const bend = (after: Partial<DriverInput>) => {
    const { v, run } = car(90);
    run(.35, { throttle: 1, steer: 1 });
    const yaw = v.yawDeg;
    let slip = 0;
    run(.6, { steer: 1, ...after }, () => { slip = Math.max(slip, Math.abs(v.bodySlipDeg)); });
    return { v, run, turned: v.yawDeg - yaw, slip };
  };

  it('turns in when the driver lifts, and comes back under power', () => {
    const on = bend({ throttle: 1 }), off = bend({ throttle: 0 }), after = { ...noInput(), throttle: 1 };
    show('lift', { on: [on.turned, on.slip], off: [off.turned, off.slip] });
    expect(off.turned).toBeGreaterThan(on.turned * 1.25);
    expect(off.slip).toBeGreaterThan(on.slip + 4);
    expect(off.slip).toBeLessThan(45);
    off.run(1.5, after);
    show('caught', { slip: off.v.bodySlipDeg, yaw: off.v.yawRateDeg, kmh: off.v.speedKmh });
    expect(Math.abs(off.v.bodySlipDeg)).toBeLessThan(8);
    expect(off.v.speedKmh).toBeGreaterThan(65);
    // holding it off the power all the way must not spin the car either
    const long = bend({ throttle: 0 });
    let worst = 0;
    long.run(2, { steer: 1 }, () => { worst = Math.max(worst, Math.abs(long.v.bodySlipDeg)); });
    show('held', { worst });
    expect(worst).toBeLessThan(60);
  });

  // the longer it is held, the further the car comes round: no snap, and it drives off forwards
  it.each([[.5, 25, 100], [.7, 40, 140]])('swings round on the handbrake, held for %f s, and drives out again', (hold, least, most) => {
    const { v, run } = car(55);
    let turned = 0, last = v.yawDeg;
    const count = () => { turned += ((v.yawDeg - last + 540) % 360) - 180; last = v.yawDeg; };
    run(hold, { steer: 1, handbrake: true, throttle: 1 }, count);
    const at = turned, slow = v.speedKmh;
    run(1.6, { throttle: 1 }, count);
    show('handbrake', { hold, at, turned, slow, out: v.forwardSpeedKmh, slip: v.bodySlipDeg });
    expect(turned).toBeGreaterThan(least);
    expect(turned).toBeLessThan(most);
    expect(v.forwardSpeedKmh).toBeGreaterThan(30);
    expect(Math.abs(v.bodySlipDeg)).toBeLessThan(25);
  });

  it('goes where its nose points after a handbrake turn, and changes up on the way out', () => {
    const { v, run } = car(80), path = () => Math.atan2(v.velocity.z, v.velocity.x) * 180 / Math.PI;
    run(.9, { steer: 1, handbrake: true, throttle: 1 });
    run(.8, { throttle: 1 });
    expect(path()).toBeGreaterThan(60);
    expect(Math.abs(path() - v.yawDeg)).toBeLessThan(12);
    const { gear } = v;
    run(2, { throttle: 1 });
    expect(v.gear).toBeGreaterThan(gear);
    expect(v.forwardSpeedKmh).toBeGreaterThan(70);
  });

  it('sounds like the revs it has, not like the limiter, in a fast bend', () => {
    const { v, run } = car(80), mix = JSON.parse(readFileSync('public/audio/mix.json', 'utf8'));
    const e = new EngineSound(mix.engine, { car: v.t.id, idleRpm: v.t.idleRpm, maxRpm: v.t.maxRpm }, [{ ref: 1000, off: false }, { ref: 7000, off: false }], () => 1);
    let limited = 0, apart = 0;
    run(2.4, { steer: 1, throttle: 1 }, () => {
      e.update(PHYSICS_DT, { throttle: 1, simRpm: v.rpm, gear: v.gear, forwardKmh: v.forwardSpeedKmh, airTime: v.airTime, wheels: v.wheels.map((w, i) => ({ ...w, driven: v.defs[i].driven })) });
      if (e.limiter) limited++;
      apart = Math.max(apart, e.rpm - v.rpm);
    });
    expect(limited).toBe(0);
    expect(apart).toBeLessThan(900);
  });

  it('leans out of bends, dives on the brakes and settles again', () => {
    const lean = new BodyLean(), run = (n: number, f: number, r: number) => { for (let i = 0; i < n; i++) lean.step(1 / 60, f, r, 3); };
    run(60, 0, 8);
    expect(lean.roll).toBeLessThan(-.04);
    run(60, -8, 0);
    expect(lean.pitch).toBeLessThan(-.03);
    run(120, 0, 0);
    expect(Math.abs(lean.roll) + Math.abs(lean.pitch)).toBeLessThan(.003);
  });

  it('keeps pulling with the left foot on the brake', () => {
    const both = car(90), brake = car(90);
    both.run(.8, { throttle: 1, brake: .5 });
    brake.run(.8, { brake: .5 });
    show('left foot', { both: both.v.speedKmh, brake: brake.v.speedKmh, gear: both.v.gear, rpm: both.v.rpm });
    expect(both.v.speedKmh).toBeGreaterThan(brake.v.speedKmh + 6);
    expect(both.v.speedKmh).toBeLessThan(90);
  });

  it('sinks into a landing instead of bouncing off it', () => {
    const { v, run } = car(0, 1.3);
    let down = false, deep = 0, again = 0;
    run(2.5, {}, () => {
      if (v.wheelsInContact === 4) down = true;
      if (down) { deep = Math.max(deep, v.wheels[0].compression); again = Math.max(again, v.airTime); }
    });
    show('landing', { deep, again });
    expect(deep).toBeGreaterThan(.12);
    expect(again).toBeLessThan(.05);
  });
});

describe('a fence in the way', () => {
  const through = (kmh: number, kind: FenceKind = 'tall', seconds = 1.6) => {
    const world = createWorld(r), data = json('cars/vaz2108');
    world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0));
    const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm), sim = new Simulation(world, v);
    v.arcade = createArcade(v);
    const fences = new Fences(new DataTexture(new Uint8Array(4), 1, 1));
    for (let z = -6; z < 6; z += 2) fences.add(kind, [12, z], [12, z + 2], () => 0, [.5, .5, .5], () => .5);
    fences.meshes();
    world.step();
    v.teleport(new Vector3(0, .02, 0), 0);
    sim.snap();
    const run = (s: number) => { for (let t = 0; t < s; t += PHYSICS_DT) sim.advance(PHYSICS_DT, { ...noInput(), digitalSteer: true }, (dt, input) => { fences.update(v, dt); return input; }); };
    run(.4);
    v.launch(kmh / 3.6);
    run(seconds);
    return { x: v.position.x, up: v.position.y, kmh: v.speedKmh, broken: fences.broken };
  };
  it('goes to pieces whenever the car touches it, whatever kind it is, and costs a little speed', () => {
    const fast = through(70), slow = through(16, 'tall', 4);
    expect(fast.broken).toBeGreaterThan(0);
    expect(fast.x).toBeGreaterThan(20);
    expect(fast.kmh).toBeGreaterThan(45);
    expect(fast.up).toBeLessThan(1);
    expect(slow.broken).toBeGreaterThan(0);
    for (const kind of ['picket', 'rail', 'iron', 'logs', 'snow', 'gate'] as const) expect(through(70, kind).broken, kind).toBeGreaterThan(0);
  });

  it('knocks stones away and drives on', () => {
    for (const kmh of [50, 90]) for (const size of [.25, .4, .54]) for (const side of [0, .6, -.75]) {
      const { v, run } = car(kmh), stones = new Boulders(() => 0), p = v.position;
      const it = { x: p.x + 9, y: size * .12, z: p.z + side, size, yaw: 0, tilt: 0 }, x0 = it.x, z0 = it.z;
      stones.add(it);
      const before = v.speedKmh;
      let low = Infinity, high = 0, top = 0;
      run(1.5, { throttle: 1 }, () => { stones.update(v, PHYSICS_DT); low = Math.min(low, v.speedKmh); high = Math.max(high, v.position.y); top = Math.max(top, it.y); });
      show('stone', { kmh, size, side, before, low, yaw: v.yawDeg, high, top, flew: Math.hypot(it.x - x0, it.z - z0) });
      expect(Math.hypot(it.x - x0, it.z - z0)).toBeGreaterThan(3);
      expect(low).toBeGreaterThan(before * .75);
      expect(Math.abs(v.yawDeg)).toBeLessThan(25);
      expect(high).toBeLessThan(.4);
      run(12, { brake: 0 }, () => stones.update(v, PHYSICS_DT));
      const rest = it.x;
      run(1, {}, () => stones.update(v, PHYSICS_DT));
      expect(it.x).toBeCloseTo(rest, 3); // comes to rest on the ground
      expect(it.y).toBeLessThan(size * .3);
    }
  });

  // a hump across the road, `high` m in 6 m
  function hump(kmh: number, high: number) {
    const world = createWorld(r), data = json('cars/vaz2108'), n = 900, V: number[] = [], I: number[] = [], y = (x: number) => x > 0 && x < 6 ? high * Math.sin(Math.PI * x / 6) ** 2 : 0;
    for (let i = 0; i < n; i++) { const x = -60 + i * .25; V.push(x, y(x), -20, x, y(x), 20); if (i < n - 1) I.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2); }
    world.createCollider(r.ColliderDesc.trimesh(new Float32Array(V), new Uint32Array(I)));
    const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm), sim = new Simulation(world, v);
    v.arcade = createArcade(v);
    world.step();
    v.teleport(new Vector3(-25, .02, 0), 0);
    sim.snap();
    for (let i = 0; i < 60; i++) sim.advance(PHYSICS_DT, noInput());
    const sunk = Math.max(...v.wheels.map((w) => w.compression));
    v.launch(kmh / 3.6);
    v.gear = 3;
    sim.snap();
    let air = 0, top = 0, cruise = 0;
    for (let i = 0; i < 300; i++) {
      sim.advance(PHYSICS_DT, { ...noInput(), throttle: .6 });
      if (v.position.x < -3) cruise = Math.max(...v.wheels.map((w) => w.compression));
      air = Math.max(air, v.airTime);
      top = Math.max(top, v.position.y);
    }
    return { air, top, sunk, cruise };
  }

  it('hops over a bump as its speed asks, and sits no lower on its springs when it is fast', () => {
    for (const kmh of [60, 90]) {
      const o = hump(kmh, .35);
      show('hump', { kmh, ...o });
      expect(o.air).toBeLessThan(.6);
      expect(o.top).toBeLessThan(1);
      expect(o.cruise - o.sunk).toBeLessThan(.04);
    }
  });
});
