// Repeatable Rapier runs. No renderer, browser, network or dependency on a local save.
// node --import tsx tools/check/steppe.ts
import { readFileSync } from 'node:fs';
import { CircuitClock, outsideTerrain } from '../../src/game/circuit';
import { createArcade } from '../../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../../src/sim/physics';
import { Simulation } from '../../src/sim/simulation';
import { loadCarTuning } from '../../src/sim/tuning';
import { noInput, Vehicle } from '../../src/sim/vehicle';
import { buildPlayground, HALF_WORLD } from '../../src/world/playground';

const json = (name: string) => JSON.parse(readFileSync('public/data/' + name + '.json', 'utf8'));
const binary = (name: string) => {
  const b = readFileSync('public/data/' + name + '.bin');
  return new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2);
};
const r = await initPhysics();
const world = createWorld(r);
const pg = buildPlayground({ meta: json('steppe-dem'), valley: binary('steppe-dem'), horizon: binary('steppe-horizon') }, r, world);
const car = json('cars/swift');
const t = loadCarTuning(json('cars_tuning'), car, 'swift');
const road = pg.road;
const L = road.length;
const step = PHYSICS_DT;
const idle = noInput();
const rounded = (n: number) => Number(n.toFixed(3));

function start(s: number) {
  const v = new Vehicle(r, world, t, pg.surfaceAt, car.wheel_pos_cm);
  v.arcade = createArcade(v);
  const sim = new Simulation(world, v);
  world.step();
  const p = s === 0 ? pg.spawn() : road.pose(s, 1, 0, .30);
  v.teleport(p.position, p.yawDeg);
  sim.snap();
  for (let i = 0; i < 180; i++) sim.advance(step, idle);
  return { v, sim };
}

// Simple pursuit controller, kept outside the game. Use the actual analogue steering curve.
function drive(v: Vehicle, sim: Simulation, s: number, target: number) {
  const speed = v.speedKmh;
  const look = Math.max(7, speed / 3.6 * .52);
  const vec = road.sampleAt((s + look) % L).p.sub(v.position);
  const angle = Math.atan2(v.forward.x * vec.z - v.forward.z * vec.x, v.forward.x * vec.x + v.forward.z * vec.z);
  const wheel = Math.atan(2 * t.wheelbase * Math.sin(angle) / look) * 180 / Math.PI;
  const goal = wheel / (t.steering.max_angle_deg * v.steerLockScale(speed));
  const steer = Math.sign(goal) * Math.pow(Math.abs(goal) * 1.35, 1 / t.steering.analog_exponent);
  const throttle = Math.min(1, Math.max(0, (target + 1 - speed) * .2));
  const brake = Math.min(1, Math.max(0, (speed - target - 2) * .12));
  sim.advance(step, { ...idle, throttle, steer, brake });
}

function crest(fraction: number, target: number) {
  const s0 = fraction * L;
  const { v, sim } = start(s0 - 55);
  v.launch(target / 3.6);
  v.gear = target < 100 ? 3 : 4;
  sim.snap();
  let sum = 0, count = 0, peak = 0, lateral = 0;
  let ended = false;
  for (let i = 0; i < 8 / step; i++) {
    const p = road.project(v.position);
    if (p.s >= s0 + 63 || Math.abs(p.lateral) > 26) break;
    if (Math.abs(p.s - s0) < 12) {
      sum += v.speedKmh;
      count++;
      lateral = Math.max(lateral, Math.abs(p.lateral));
    }
    drive(v, sim, p.s, target);
    peak = Math.max(peak, v.airTime);
    ended = p.s > s0 + 20 && v.wheelsInContact > 0;
    if (peak > .25 && ended) break;
  }
  world.removeRigidBody(v.body);
  if (!count || !ended || !Number.isFinite(peak)) throw new Error('Incomplete run at ' + Math.round(s0));
  return { crest_m: Math.round(s0), target_kmh: target, mean_kmh: rounded(sum / count), max_offset_m: rounded(lateral), air_s: rounded(peak) };
}

console.log('Lap length (m)', rounded(L));
console.table([.09, .34, .61, .85].flatMap(f => [90, 110, 130, 140].map(speed => crest(f, speed))));

const { v, sim } = start(0);
const clock = new CircuitClock(road);
clock.snap(v.position);
sim.onStep = dt => clock.step(dt, v.position, v.velocity);
const laps: number[] = [];
let maxOffset = 0;
for (let i = 0; i < 250 / step && clock.lap < 3; i++) {
  const p = road.project(v.position);
  maxOffset = Math.max(maxOffset, Math.abs(p.lateral));
  if (outsideTerrain(v.position, HALF_WORLD, pg.minY)) throw new Error('Left terrain');
  const last = clock.lap;
  const time = clock.elapsed;
  drive(v, sim, p.s, 85);
  if (last !== clock.lap) laps.push(rounded(time + step - clock.elapsed));
}
world.free();
console.log({ laps_s: laps, max_offset_m: rounded(maxOffset), hud_lap: clock.lap });
if (laps.length !== 2 || maxOffset > 5.4) throw new Error('Two on-road laps expected');
