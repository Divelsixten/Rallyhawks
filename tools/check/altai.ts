// Repeatable Rapier runs. No renderer, browser, network or dependency on a local save.
// node --import tsx tools/check/altai.ts [steady|fast|crests|soil|climbs|banks]   one part of the check, all by default
import { readFileSync } from 'node:fs';
import { CircuitClock, outsideTerrain } from '../../src/game/circuit';
import { Road } from '../../src/sim/road';
import { createArcade } from '../../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../../src/sim/physics';
import { Simulation } from '../../src/sim/simulation';
import { loadCarTuning } from '../../src/sim/tuning';
import { noInput, Vehicle } from '../../src/sim/vehicle';
import { ROWS } from '../../src/world/soilTrack';
import { buildPlayground } from '../../src/world/playground';

const json = (name: string) => JSON.parse(readFileSync('public/data/' + name + '.json', 'utf8'));
const binary = (name: string) => {
  const b = readFileSync('public/data/' + name + '.bin');
  return new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2);
};
const r = await initPhysics();
const world = createWorld(r);
const pg = buildPlayground({ meta: json('altai-dem'), valley: binary('altai-dem'), horizon: binary('altai-horizon'), course: json('altai-course') }, r, world);
const car = json('cars/vaz2108');
const t = loadCarTuning(json('cars_tuning'), car, process.env.CAR ?? 'vaz2108');
const road = pg.road;
const L = road.length;
const step = PHYSICS_DT;
const idle = noInput();
const rounded = (n: number) => Number(n.toFixed(3));

function start(s: number) {
  const v = new Vehicle(r, world, t, pg.surfaceAt, car.wheel_pos_cm);
  v.arcade = createArcade(v);
  v.soil = pg.soils;
  const sim = new Simulation(world, v);
  world.step();
  const p = s === 0 ? pg.spawn() : road.pose(s, 1, 0, .30);
  v.teleport(p.position, p.yawDeg);
  sim.snap();
  for (let i = 0; i < 180; i++) sim.advance(step, idle);
  return { v, sim };
}

// Simple pursuit controller, kept outside the game. Use the actual analogue steering curve.
function drive(v: Vehicle, sim: Simulation, s: number, target: number, path = road) {
  const speed = v.speedKmh;
  const look = Math.max(7, speed / 3.6 * .52);
  const vec = path.sampleAt(path === road ? (s + look) % L : s + look).p.sub(v.position);
  const angle = Math.atan2(v.forward.x * vec.z - v.forward.z * vec.x, v.forward.x * vec.x + v.forward.z * vec.z);
  const wheel = Math.atan(2 * t.wheelbase * Math.sin(angle) / look) * 180 / Math.PI;
  const goal = wheel / (t.steering.max_angle_deg * v.steerLockScale(speed));
  const steer = Math.sign(goal) * Math.pow(Math.abs(goal) * 1.35, 1 / t.steering.analog_exponent);
  const throttle = Math.min(1, Math.max(0, (target + 1 - speed) * .2));
  const brake = Math.min(1, Math.max(0, (speed - target - 2) * .12));
  sim.advance(step, { ...idle, throttle, steer, brake });
}

/** Speed (m/s) per metre of the lap: `grip` m/s² sideways, 7 m/s² on the brakes, the engine out of the bends. */
function paceNotes(grip: number, top = 44): Float64Array {
  const n = Math.floor(L), v = new Float64Array(n);
  const { loop } = pg.course;
  for (let i = 0; i < n; i++) {
    const at = i / L * loop.length, k = Math.floor(at), a = Math.abs(loop[k].curvature), b = Math.abs(loop[(k + 1) % loop.length].curvature);
    v[i] = Math.min(top, Math.sqrt(grip / Math.max(a + (b - a) * (at - k), 1e-5)));
  }
  for (let turn = 0; turn < 2; turn++) {
    for (let i = 0; i < n; i++) { const p = v[(i + n - 1) % n]; v[i] = Math.min(v[i], Math.sqrt(p * p + 2 * Math.max(.8, 5.5 * (1 - p / 50)))); }
    for (let i = n - 1; i >= 0; i--) { const p = v[(i + 1) % n]; v[i] = Math.min(v[i], Math.sqrt(p * p + 14)); }
  }
  return v;
}

function crest(s0: number, target: number) {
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
  if (!count || !ended || !Number.isFinite(peak)) throw new Error(`Incomplete run at ${Math.round(s0)} m, ${target} km/h`);
  return { crest_m: Math.round(s0), target_kmh: target, mean_kmh: rounded(sum / count), max_offset_m: rounded(lateral), air_s: rounded(peak) };
}

const only = process.argv[2], part = (name: string) => !only || only === name;
if (part('crests')) {
console.log('Lap length (m)', rounded(L));
console.table(pg.course.crests.flatMap(f => [90, 110, 130].map(speed => crest(f, speed))));
}

// Off the road and into whatever lies there: banks, hill feet and hummocks may lift the car no higher than their own slope does.
if (part('banks')) {
  const rows = [], high: number[] = [], air: number[] = [], every = Number(process.env.EVERY ?? 250);
  let over = 0, tipped = 0, runs = 0;
  for (let s = 100; s < L - 50; s += every) for (const turn of [-70, -35, 35, 70]) for (const kmh of [70, 110]) {
    const { v, sim } = start(s), pose = road.pose(s, 1, 0, .3), yaw = pose.yawDeg + turn, dx = Math.cos(yaw * Math.PI / 180), dz = Math.sin(yaw * Math.PI / 180);
    v.teleport(pose.position, yaw);
    for (let i = 0; i < 40; i++) sim.advance(step, idle);
    v.launch(kmh / 3.6);
    v.gear = kmh > 90 ? 4 : 3;
    sim.snap();
    let up = 0, top = 0, fly = 0, allowed = 0, tilt = 1, at = 0, flips = 0;
    for (let i = 0; i < 4 / step; i++) {
      const p = v.position;
      if (outsideTerrain(p) || v.up.y < .2) { flips = Number(v.up.y < .2); break; }
      // the steepest rise over a car's length that it has come across, at the speed it had
      const hx = v.velocity.x, hz = v.velocity.z, h = Math.hypot(hx, hz) || 1, rise = (pg.heightAt(p.x + hx / h * 1.3, p.z + hz / h * 1.3) - pg.heightAt(p.x - hx / h * 1.3, p.z - hz / h * 1.3)) / 2.6;
      if (v.airTime < .05) allowed = Math.max(allowed * .995, h * rise / Math.hypot(1, rise));
      sim.advance(step, { ...idle, throttle: 1 });
      const o = p.y - pg.heightAt(p.x, p.z);
      if (v.velocity.y - allowed > up - .001 && v.velocity.y > 2) up = Math.max(up, v.velocity.y - allowed);
      if (o > top) { top = o; at = i * step; }
      fly = Math.max(fly, v.airTime);
      tilt = Math.min(tilt, v.up.y);
    }
    world.removeRigidBody(v.body);
    void dx; void dz; void at;
    runs++; tipped += flips; high.push(top); air.push(fly); if (up > 1) over++;
    rows.push({ s, turn, kmh, over_ground_m: rounded(top), air_s: rounded(fly), faster_up_than_slope_ms: rounded(up), tilt: rounded(tilt) });
  }
  const q = (a: number[], k: number) => rounded([...a].sort((x, y) => x - y)[Math.floor(k * (a.length - 1))]);
  console.table(rows.sort((a, b) => b.over_ground_m - a.over_ground_m).slice(0, 14));
  console.log({ runs, higher_than_slope: over, tipped_over: tipped, height_p50: q(high, .5), height_p90: q(high, .9), height_max: q(high, 1), air_p50: q(air, .5), air_p90: q(air, .9), air_max: q(air, 1) });
}

// Out of a slow bend and up the longest climbs: the car must gain speed all the way.
if (part('climbs')) console.table([[404, 604], [2777, 2889], [3293, 3369], [3621, 3729], [6454, 6586]].map(([from, to]) => {
  const { v, sim } = start(from), pace = paceNotes(8), y = v.position.y;
  v.launch(35 / 3.6);
  sim.snap();
  let time = 0, sum = 0, floored = 0, slowest = 99;
  for (; time < 40; time += step) {
    const p = road.project(v.position), want = pace[Math.floor(p.s + v.speedKmh / 3.6 * .35) % pace.length] * 3.6;
    if (p.s >= to) break;
    if (want > v.speedKmh + 5) floored += step;
    sum += v.speedKmh * step;
    if (time > 1) slowest = Math.min(slowest, v.speedKmh);
    drive(v, sim, p.s, want);
  }
  world.removeRigidBody(v.body);
  return { from, rise_m: rounded(v.position.y - y), seconds: rounded(time), flat_out_s: rounded(floored), mean_kmh: rounded(sum / time), slowest_kmh: rounded(slowest), top_kmh: rounded(v.speedKmh), gear: v.gear };
}));

for (const [style, grip] of [['steady', 5], ['fast', 8]] as const) if (part(style)) {
  const pace = paceNotes(grip);
  const { v, sim } = start(0);
  const clock = new CircuitClock(road);
  clock.snap(v.position);
  sim.onStep = dt => clock.step(dt, v.position, v.velocity);
  const laps: number[] = [];
  let off = 0, where = 0, air = 0;
  for (let i = 0; i < 960 / step && clock.lap < 3; i++) {
    const p = road.project(v.position), over = Math.abs(p.lateral) - p.halfWidth;
    if (over > off) { off = over; where = p.s; }
    air = Math.max(air, v.airTime);
    if (outsideTerrain(v.position) || over > 30) throw new Error(`${style}: left the course at ${Math.round(p.s)} m`);
    const last = clock.lap, time = clock.elapsed;
    drive(v, sim, p.s, pace[Math.floor(p.s + v.speedKmh / 3.6 * .35) % pace.length] * 3.6);
    if (last !== clock.lap) laps.push(rounded(time + step - clock.elapsed));
  }
  world.removeRigidBody(v.body);
  console.log({ style, laps_s: laps, beyond_edge_m: rounded(off), at_m: Math.round(where), longest_air_s: rounded(air) });
  if (laps.length !== 2) throw new Error('Two laps expected');
}

// The living soil remembers every pass. After a long race it must still carry a car at speed:
// 24 passes through the tight bend, then the whole forest and a stretch of gravel in both styles.
if (part('soil')) for (const [[from, to], passes] of [[[1456, 1566], 24], [json('altai-course').forest, 4], [[2500, 3000], 6]] as const) {
  const { soil } = pg, tile = Math.floor((from + to) / 2 / soil.track.step / ROWS), at = () => { soil.need(tile); return soil.h.slice(tile % soil.track.ring * ROWS * 400, (tile % soil.track.ring + 1) * ROWS * 400); };
  const first = at(), rows = [];
  for (let pass = 1; pass <= passes; pass++) {
    const { v, sim } = start(from - 25), pace = paceNotes(pass % 2 ? 8 : 5);
    v.launch(14);
    sim.snap();
    let time = 0, off = -99, slowest = 99, tilt = 1, airborne = 0, wall = 0;
    for (; time < 90; time += step) {
      const p = road.project(v.position);
      if (p.s > to + 5) break;
      const t0 = performance.now();
      drive(v, sim, p.s, pace[Math.floor(p.s + v.speedKmh / 3.6 * .35)] * 3.6);
      wall += performance.now() - t0;
      if (p.s < from) continue;
      off = Math.max(off, Math.abs(p.lateral) - p.halfWidth);
      slowest = Math.min(slowest, v.speedKmh);
      tilt = Math.min(tilt, v.up.y);
      if (v.wheelsInContact < 2) airborne += step;
    }
    world.removeRigidBody(v.body);
    if (time >= 90 || off > .3 || tilt < .85) throw new Error(`Soil pass ${pass}: ${rounded(time)} s, ${rounded(off)} m beyond the edge, tilt ${rounded(tilt)}`);
    if (pass < 5 || pass > 22) rows.push({ pass, seconds: rounded(time), slowest_kmh: rounded(slowest), beyond_edge_m: rounded(off), airborne_s: rounded(airborne), step_ms: rounded(wall / (time / step)) });
  }
  console.table(rows);
  let deepest = 0, moved = 0;
  at().forEach((h, k) => { deepest = Math.min(deepest, h); if (Math.abs(h - first[k]) > .01) moved++; });
  console.log({ deepest_m: rounded(deepest), reshaped_m2: Math.round(moved * .0016) });
}

// The forks are rough and narrow, but must stay drivable from end to end.
if (part('crests')) for (const [i, f] of pg.course.forks.entries()) {
  const path = new Road({ p: f.flatMap(q => [q.x, pg.heightAt(q.x, q.z), q.z]), half_width: f.map(q => q.half), s: f.map(q => q.s), surface: f.map(() => 0), surfaces: ['gravel'] });
  const { v, sim } = start(1);
  const p = path.pose(2, 1, 0, .3);
  v.teleport(p.position, p.yawDeg);
  sim.snap();
  let time = 0, off = 0;
  for (; time < 60; time += step) {
    const q = path.project(v.position);
    if (q.s > path.length - 10) break;
    off = Math.max(off, Math.abs(q.lateral));
    drive(v, sim, q.s, 65, path);
  }
  world.removeRigidBody(v.body);
  console.log({ fork: i, length_m: Math.round(path.length), seconds: rounded(time), max_offset_m: rounded(off) });
  if (time >= 60 || off > 4) throw new Error(`Fork ${i} is blocked or too tight`);
}
world.free();
