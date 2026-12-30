// How the VAZ drives, on a flat gravel plane without the world.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

const DOCS = !!process.env.SHOW;
function car(kmh = 0, height = .02) {
  const world = createWorld(r), data = json('cars/vaz2108');
  world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0));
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
