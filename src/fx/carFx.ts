// The car's ground effects, from fx.json's values: a dust plume behind the car on dry ground, earth and needles
// in the woods, stones while sliding, spray in the ford, skid marks, the ring of a landing and the sparks of
// a crash. It only reads the vehicle; nothing here reaches the simulation.
import * as THREE from 'three/webgpu';
import type { Color } from 'three';
import type { Vehicle } from '../sim/vehicle';
import type { Surface } from '../sim/tuning';
import { hexLinear, hexList, lerp, ramp, type DustSurface, type FxJson, type Rng } from './config';
import type { Pool } from './pool';
import type { SkidMarks } from './skids';

const CM = 0.01;
/** Needles and birch leaves of the forest floor. */
const LITTER = ['#8a5a2c', '#6e4524', '#a5803a', '#4f5a2a'];
/** Torn grass: straw, and the green parts near the root. */
const STALKS = ['#dcc078', '#cdb066', '#b9a552', '#93a046', '#74893a'];
/** Clods torn out of living soil (world/soil.ts), damp humus to dry crust. */
const CLODS = ['#2b1a11', '#38241a', '#4a3021', '#63442d'];

/** The haze of water that tyres tear off a wet road: clean off concrete, tinted by what it washes out of gravel. */
const HAZE = ['#c9d0d4', '#bcc4c9'], SILT = ['#b3aa9c', '#a69b8b'];
const HAZE_PUFF: Pick<DustSurface, 'size0_cm' | 'size1_cm' | 'life_s'> = { size0_cm: [16, 30], size1_cm: [150, 330], life_s: [.6, 1.5] };
/** How much of it each ground gives; soil and grass swallow the water. */
const HAZES: Partial<Record<Surface, number>> = { tarmac: 1, rock: 1, gravel: .8, dirt: .3, grass: .12 };
/** Water of a puddle: clear, and with the mud that it stood on. */
type Tone = readonly [number, number, number];
const CLEAR: Tone = [1, 1, 1], MUDDY: Tone = [.62, .48, .34];

export interface CarFxPools {
  dust: Pool;
  chip: Pool;
  spark: Pool;
  spray?: Pool;
  /** Stalks, needles and leaves. */
  scrap?: Pool;
}

export class CarFx {
  /** 0..1: how moist the ground is here (under the trees). */
  dampAt: (x: number, z: number) => number = () => 0;
  /** Condition colour multiplier (fx.json condition_tint) and night (0/1). */
  tint = new THREE.Color(1, 1, 1);
  night = 0;
  /** Height of the water the wheels stand in (m). */
  level = 0;
  /** Share of the water that is drawn (quality). */
  spray = 1;
  private sprayAcc = [0, 0, 0, 0];
  private dustAcc = [0, 0, 0, 0];
  private veilAcc = [0, 0, 0, 0];
  private chipAcc = [0, 0, 0, 0];
  private hazeAcc = [0, 0, 0, 0];
  private scrapAcc = [0, 0, 0, 0];
  /** 1 = the wheel comes straight out of the water. */
  private wet = [0, 0, 0, 0];
  private skidActive = [false, false, false, false];
  private skidLast = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  private dt = 0;
  private lastPos = new THREE.Vector3(1e9, 0, 0);
  private colours = new Map<string, Color[]>();
  private c = new THREE.Color();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private dir = new THREE.Vector3();

  constructor(private cfg: FxJson, private pools: CarFxPools, private skids: SkidMarks, private rng: Rng, private wheelWidth: number) {}

  private cols(key: string, v: string[] | string | undefined): Color[] {
    let c = this.colours.get(key);
    if (!c) this.colours.set(key, (c = hexList(v)));
    return c;
  }

  /** After a teleport (reset, recover, restart): no mark or trail across the jump. */
  resetTrails(): void {
    this.dustAcc.fill(0);
    this.veilAcc.fill(0);
    this.chipAcc.fill(0);
    this.scrapAcc.fill(0);
    this.sprayAcc.fill(0);
    this.hazeAcc.fill(0);
    this.wet.fill(0);
    this.skidActive.fill(false);
  }

  update(veh: Vehicle, dt: number, now: number, handbrake: boolean): void {
    if (dt <= 0) return;
    this.dt = dt;
    const p = veh.position;
    const jump = Math.max(8, veh.velocity.length() * dt * 4);
    if (p.distanceToSquared(this.lastPos) > jump * jump) this.resetTrails();
    this.lastPos.copy(p);
    this.dust(veh, dt);
    this.marks(veh, now, handbrake);
  }

  // ------------------------------------------------------------------ dust, chips, flecks
  private dust(veh: Vehicle, dt: number): void {
    const D = this.cfg.dust, chips = this.cfg.chips, flecks = this.cfg.flecks, rng = this.rng;
    const kmh = veh.speedKmh, soaked = veh.wet || 0;
    const V = veh.velocity, F = veh.forward, R = veh.right;
    for (let i = 0; i < 4 && i < veh.wheels.length; i++) {
      const w = veh.wheels[i];
      if (!w.inContact) continue;
      const surface = w.surface;
      // a spinning wheel digs and throws; a locked one only scrapes along, and a standing one does nothing
      const turning = Math.max(0, w.longSlipCms - 60), locked = Math.max(0, -w.longSlipCms - 150), dragged = locked / (locked + turning + Math.abs(w.latSlipCms) + 1);
      const slip = Math.abs(w.latSlipCms) + turning + .3 * locked;
      const slip01 = ramp(slip, D.slip_start_cms, D.slip_full_cms);
      const cp = w.contactPoint;

      // ---- dust: a thin veil at every wheel, and the plume the rear wheels leave hanging behind the car
      if (surface === 'water') {
        this.wet[i] = 1;
        this.splash(veh, i, dt);
        continue;
      }
      const S = D.surfaces[surface];
      this.wet[i] = Math.max(0, this.wet[i] - dt / D.dry_s);
      const deep = w.deep || 0;
      if (deep > .004) {
        this.wet[i] = Math.max(this.wet[i], ramp(deep, .004, .03));
        this.fan(veh, i, deep, dt);
      }
      if (soaked > .05) this.haze(veh, i, soaked, dt);
      const damp = Math.max(w.soilEarth, this.dampAt(cp.x, cp.z), soaked);
      if (S) {
        // under the trees and in the rain the ground is moist: earth flies there, dust doesn't
        const dry = (1 - this.wet[i]) * (1 - ramp(damp, 0.05, 0.35));
        const speed01 = ramp(kmh, S.min_kmh ?? D.min_kmh, D.full_kmh), level = S.slip_only ? speed01 * slip01 : Math.min(1, 0.45 * speed01 + slip01);
        // one unbroken trail at any speed: how much dust there is shows in how thick it is, not in how many clouds
        // grass holds the earth together: only tyres that tear it open raise dust
        const flowing = S.slip_only ? level : Math.max(level, speed01);
        const cols = this.cols(`dust:${surface}`, S.color);
        // thrown the way the tyre scrapes
        const side = Math.sign(w.latSlipCms) * ramp(Math.abs(w.latSlipCms), 80, 600), spin = ramp(w.longSlipCms, 60, 800) - .35 * ramp(-w.longSlipCms, 150, 1500);
        // it leaves the ground behind the tyre, at its outer edge
        const out = i % 2 ? 1 : -1, rear = i >= 2, back = rear ? 0.34 : 0.2, wide = rear ? 0.04 : 0.17, flow = rear ? 0.5 : 2.2;
        const at = this.v2.set(cp.x - F.x * back + R.x * out * wide, cp.y, cp.z - F.z * back + R.z * out * wide);
        const tx = (R.x * side - F.x * spin) * D.throw_cms * CM + R.x * out * flow, tz = (R.z * side - F.z * spin) * D.throw_cms * CM + R.z * out * flow;
        this.veilAcc[i] += S.veil * dry * flowing * dt;
        while (this.veilAcc[i] >= 1) {
          this.veilAcc[i] -= 1;
          this.puff(at, S.opacity * D.veil.opacity * lerp(0.3, 1, level), cols, D.veil, D.veil.inherit, V, tx, tz, 5, 0.1, rear ? 1 : 0.7);
        }
        if (rear) this.dustAcc[i] += S.rate * dry * flowing * dt;
        while (this.dustAcc[i] >= 1) {
          this.dustAcc[i] -= 1;
          this.puff(at, S.opacity * lerp(0.18, 1, level) * lerp(0.6, 1, dry) * rng.range(0.6, 1.15), cols, S, D.inherit, V, tx, tz, 12, 0.03, lerp(0.6, 1, level) * rng.range(0.75, 1.2));
        }
      }

      // ---- gravel chips (sliding / wheelspin) and grass flecks (off the road at speed)
      const chipS = chips.surfaces[surface];
      const fleckS = chipS ? undefined : flecks.surfaces[surface];
      const src = chipS ?? fleckS;
      let rate = 0;
      const soft = w.soilEarth >= 0, wet = damp > 0.35 || surface === 'grass';
      if (chipS) rate = soft ? chipS.rate * (2.6 * slip01 + 0.25 * ramp(kmh, 25, 90)) : chipS.rate * slip01 * ramp(Math.max(kmh, turning * .036), 8, 40);
      else if (fleckS) rate = fleckS.rate * slip01 * ramp(Math.max(kmh, turning * .036), 6, 30); // clods under the torn grass
      this.chipAcc[i] += rate * (wet ? 1.8 : 1) * (1 + .7 * soaked * slip01) * dt;
      const woods = soft ? w.soilEarth > .3 : Math.max(w.soilEarth, this.dampAt(cp.x, cp.z)) > .4, grass = surface === 'grass' && !soft;
      // earth and stalks: torn out by sliding, a few loose ones picked up by rolling over them
      if (woods || grass) this.scraps(veh, i, slip01, ramp(kmh, 15, 90), woods, dt);
      if (this.wet[i] > .2) this.drip(veh, i, dt);
      if (src && this.chipAcc[i] >= 1) {
        const cols = wet ? this.cols('clods', CLODS) : this.cols(`chip:${surface}`, src.colors);
        // pushed the way the tyre slides, outwards in a bend, plus the wheel's backward spray
        const side = Math.sign(w.latSlipCms) * Math.min(1, Math.abs(w.latSlipCms) / 400);
        // a turning wheel throws backwards, as fast as it slips; a locked one pushes its heap ahead of it, low and slow
        const aft = dragged > .5 ? -1 : 1, most = (dragged > .5 ? .25 : 1) * slip * CM * 1.1 + .6, carried = dragged > .5 ? .6 : .45;
        const sd = this.dir.set(R.x * side - F.x * aft, R.y * side - F.y * aft, R.z * side - F.z * aft).normalize();
        while (this.chipAcc[i] >= 1) {
          this.chipAcc[i] -= 1;
          const u = rng.unit(this.v2);
          const spread = this.v.set(sd.x + u.x * 0.45, sd.y + u.y * 0.45, sd.z + u.z * 0.45).normalize().multiplyScalar(Math.min(rng.pick(src.speed_cms, 350, 900) * CM, most));
          const col = cols[rng.int(0, cols.length - 1)];
          const size = rng.pick(src.size_cm, 4, 11) * CM * (wet ? 0.16 + 0.75 * rng.next() ** 3 : soft ? 0.35 + 1.3 * rng.next() ** 3 : 1); // earth crumbles
          this.pools.chip.emit({
            x: cp.x + rng.range(-15, 15) * CM, y: cp.y + 8 * CM, z: cp.z + rng.range(-15, 15) * CM,
            // horizontal spread (three y is up), plus the upward flick
            vx: V.x * carried + spread.x, vy: V.y * 0.45 + Math.min(rng.pick(src.up_cms, 200, 550) * CM, most), vz: V.z * carried + spread.z,
            life: rng.pick(src.life_s, 0.9, 1.6),
            size0: size, size1: size, stretch: 1,
            r: col.r * this.tint.r, g: col.g * this.tint.g, b: col.b * this.tint.b,
            emissive: chips.night_emissive * this.night,
            drag: 0.6,
            gravity: 9.8,
            spin: rng.range(400, 1200),
            floorY: cp.y + 1 * CM,
            fadeIn: 0.01,
            fadeOutStart: 0.7,
          });
        }
      }
    }
  }

  /** Stalks on grass, needles and leaves in the woods: light things that fly up, turn over and sail back down. */
  private scraps(veh: Vehicle, i: number, slip: number, roll: number, woods: boolean, dt: number): void {
    const pool = this.pools.scrap, w = veh.wheels[i], rng = this.rng, { velocity: V, forward: F, right: R } = veh, cp = w.contactPoint;
    if (!pool) return;
    this.scrapAcc[i] += (woods ? 14 * roll + 110 * slip * Math.max(.3, roll) : 45 * roll + 210 * slip * Math.max(.3, roll)) * (i < 2 ? .5 : 1) * dt;
    const cols = woods ? this.cols('litter', LITTER) : this.cols('stalks', STALKS), side = Math.sign(w.latSlipCms) * slip, aft = w.longSlipCms < -150 ? -.25 : .5;
    for (; this.scrapAcc[i] >= 1; this.scrapAcc[i]--) {
      const col = cols[rng.int(0, cols.length - 1)], size = (woods ? rng.range(1.6, 3.6) : rng.range(4, 10)) * CM, throwing = (1.2 + 4.5 * slip) * rng.range(.4, 1.1), ago = rng.range(0, dt);
      pool.emit({
        x: cp.x - V.x * ago + rng.range(-.12, .12), y: cp.y + .05, z: cp.z - V.z * ago + rng.range(-.12, .12),
        vx: V.x * .4 + R.x * side * throwing - F.x * throwing * aft + rng.range(-.9, .9), vy: ((woods ? 1.3 : 2.6) + 2.8 * slip + 1.2 * roll) * rng.range(.5, 1.25), vz: V.z * .4 + R.z * side * throwing - F.z * throwing * aft + rng.range(-.9, .9),
        life: rng.range(1.3, 2.6), size0: size, size1: size, r: col.r * this.tint.r, g: col.g * this.tint.g, b: col.b * this.tint.b,
        drag: 1.5, gravity: 5.5, spin: rng.range(200, 900), floorY: cp.y + .015, fadeIn: .01, fadeOutStart: .75,
      });
    }
  }

  /** A wheel fresh out of the water throws its last drops. */
  private drip(veh: Vehicle, i: number, dt: number): void {
    const w = veh.wheels[i], V = veh.velocity, rng = this.rng, size = rng.range(.07, .16);
    if (!this.pools.spray || rng.next() > 34 * this.wet[i] ** 2 * Math.min(1, V.length() / 6) * dt) return;
    this.pools.spray.emit({
      x: w.contactPoint.x - veh.forward.x * .25, y: w.contactPoint.y + .08, z: w.contactPoint.z - veh.forward.z * .25,
      vx: V.x * .5 + rng.range(-.5, .5), vy: rng.range(.6, 2), vz: V.z * .5 + rng.range(-.5, .5),
      life: .4, size0: size, size1: size * 2.4, stretch: 1.4, r: 1, g: 1, b: 1, opacity: .5 * this.wet[i], gravity: 9.8, drag: .7, fadeIn: .05, fadeOutStart: .5,
    });
  }

  /** A wheel in the water: the front ones cut it open and throw it aside, the rear ones drag it up behind them. */
  private splash(veh: Vehicle, i: number, dt: number): void {
    const w = veh.wheels[i], V = veh.velocity, rng = this.rng, speed = Math.hypot(V.x, V.z), slip = Math.hypot(w.latSlipCms, w.longSlipCms) * CM;
    const force = Math.min(1, speed / 21 + slip / 16), deep = ramp(this.level - w.contactPoint.y, .02, .22);
    if (force < .07 || !deep || !this.pools.spray) return;
    this.sprayAcc[i] += (i < 2 ? 25 + 175 * force : 14 + 60 * force) * this.spray * deep * dt;
    for (; this.sprayAcc[i] >= 1; this.sprayAcc[i]--) this.drops(veh, i, force, rng.range(0, dt));
  }

  /**
   * One burst of water off wheel `i`, `ago` seconds old. The front wheels throw up a wall on each side that leans
   * outwards and falls back behind the car; every fourth burst is mist, which hangs in the air above it.
   */
  private drops(veh: Vehicle, i: number, force: number, ago: number): void {
    const { velocity: V, forward: F, right: R } = veh, w = veh.wheels[i], rng = this.rng, front = i < 2, out = (i % 2 ? 1 : -1) * (front ? 1 : .4), mist = rng.next() < .25;
    const high = .12 + .88 * rng.next() ** .85, side = (.6 + 2.3 * force) * out * rng.range(.3, 1.25) - w.latSlipCms * CM * .35, up = (.6 + 8.2 * force ** 1.2 * high) * (front ? 1 : .5), along = front ? rng.range(.3, .62) : rng.range(.15, .45);
    const ahead = front ? .1 : -.22, size = lerp(.2, .5, force) * rng.range(.75, 1.3) * (mist ? 1.5 : 1);
    this.pools.spray!.emit({
      x: w.contactPoint.x + F.x * ahead + R.x * out * .12 - V.x * ago, y: this.level + .03 + up * ago, z: w.contactPoint.z + F.z * ahead + R.z * out * .12 - V.z * ago,
      vx: V.x * along + R.x * side + rng.range(-.5, .5), vy: up, vz: V.z * along + R.z * side + rng.range(-.5, .5),
      life: Math.min(1.5, 2 * up / 9.8 + .15) * (mist ? 1.25 : 1), size0: size, size1: size * rng.range(2.4, 3.6), stretch: mist ? 1.1 : 1.7, r: 1, g: 1, b: 1,
      opacity: lerp(.6, 1, force), gravity: mist ? 6 : 9.8, drag: mist ? 1.6 : .8, emissive: mist ? 1 : 0, fadeIn: .06, fadeOutStart: .55,
    });
  }

  /** The fine water that hangs behind every tyre on a wet road, thicker the faster it turns. */
  private haze(veh: Vehicle, i: number, soaked: number, dt: number): void {
    const w = veh.wheels[i], V = veh.velocity, F = veh.forward, R = veh.right, rng = this.rng, rear = i >= 2, out = i % 2 ? 1 : -1, fast = ramp(veh.speedKmh, 18, 115), earth = Math.max(0, w.soilEarth);
    const much = soaked * fast * (HAZES[w.surface] ?? 0) * (1 - .8 * earth), clean = w.surface === 'tarmac' || w.surface === 'rock';
    if (much < .01) return;
    const at = this.v2.set(w.contactPoint.x - F.x * .36 + R.x * out * .05, w.contactPoint.y + .06, w.contactPoint.z - F.z * .36 + R.z * out * .05), cols = clean ? this.cols('haze', HAZE) : this.cols('silt', SILT);
    this.hazeAcc[i] += (rear ? 44 : 16) * (.35 + .65 * fast) * Math.min(1, much * 3) * dt;
    for (; this.hazeAcc[i] >= 1; this.hazeAcc[i]--) this.puff(at, (.1 + .36 * much) * rng.range(.6, 1.15), cols, HAZE_PUFF, .34, V, R.x * out * .7, R.z * out * .7, 7, .05, .6 + .5 * fast);
    // and the drops that the tread flings off its back
    if (!this.pools.spray || rng.next() > (rear ? 46 : 30) * much * this.spray * dt) return;
    const size = rng.range(.1, .24) * (.6 + .6 * fast), ago = rng.range(0, dt), up = rng.range(.4, 1.1) + 2.4 * fast * rng.next();
    this.pools.spray.emit({
      x: at.x - V.x * ago, y: at.y + up * ago, z: at.z - V.z * ago, vx: V.x * rng.range(.35, .6) + R.x * out * rng.range(-.2, .9), vy: up, vz: V.z * rng.range(.35, .6) + R.z * out * rng.range(-.2, .9),
      life: rng.range(.25, .5), size0: size, size1: size * 2.6, stretch: 1.5, r: 1, g: 1, b: 1, opacity: .28 + .3 * much, gravity: 9.8, drag: 1, fadeIn: .08, fadeOutStart: .4,
    });
  }

  /** A wheel ploughs through a puddle: two sheets of water that fly off to the sides, lower and wider than in the lake, and brown with what lay below. */
  private fan(veh: Vehicle, i: number, deep: number, dt: number): void {
    const V = veh.velocity, force = Math.min(1, Math.hypot(V.x, V.z) / 24);
    if (force < .07 || !this.pools.spray) return;
    this.sprayAcc[i] += (i < 2 ? 24 + 150 * force : 12 + 62 * force) * this.spray * ramp(deep, .003, .04) * dt;
    for (; this.sprayAcc[i] >= 1; this.sprayAcc[i]--) this.sheet(veh, i, force, deep, this.rng.range(0, dt));
  }

  private sheet(veh: Vehicle, i: number, force: number, deep: number, ago: number): void {
    const { velocity: V, forward: F, right: R } = veh, w = veh.wheels[i], rng = this.rng, front = i < 2, much = .45 + .55 * ramp(deep, .01, .07), mist = rng.next() < .28;
    // most of it leaves outwards, a little under the car, and the edge of the sheet rises highest
    const edge = rng.next(), out = (i % 2 ? 1 : -1) * (rng.next() < .14 ? -.5 : 1) * (front ? 1 : .55), side = (.5 + (1.2 + 5 * force) * much * (.25 + .75 * edge)) * out, up = (.35 + 4.4 * force * much * (.25 + .75 * edge) * rng.range(.6, 1.1)) * (front ? 1 : .7);
    const along = rng.range(.3, .68), clean = w.surface === 'tarmac' || w.surface === 'rock', muddy = mist ? .25 : clean ? .2 * rng.next() : .35 + .65 * rng.next(), size = lerp(.14, .48, force * much) * rng.range(.7, 1.35) * (mist ? 1.7 : 1);
    const tint = (k: 0 | 1 | 2): number => lerp(CLEAR[k], MUDDY[k], muddy), y = w.contactPoint.y + deep;
    this.pools.spray!.emit({
      x: w.contactPoint.x + F.x * .08 + R.x * out * .13 - V.x * ago, y: y + .02 + up * ago, z: w.contactPoint.z + F.z * .08 + R.z * out * .13 - V.z * ago,
      vx: V.x * along + R.x * side + rng.range(-.35, .35), vy: up, vz: V.z * along + R.z * side + rng.range(-.35, .35),
      life: Math.min(1.1, 2 * up / 9.8 + .14) * (mist ? 1.4 : 1), size0: size, size1: size * rng.range(2.4, 3.8), stretch: mist ? 1.1 : 1.7, r: tint(0), g: tint(1), b: tint(2),
      opacity: lerp(.45, .95, force * much), gravity: mist ? 5 : 9.8, drag: mist ? 1.8 : .7, emissive: mist ? 1 : 0, fadeIn: .06, fadeOutStart: .5,
    });
  }

  /** Wheel `i` runs into a puddle: the first burst, and lumps of mud with it. */
  burst(veh: Vehicle, i: number, deep: number, strength: number): void {
    const w = veh.wheels[i], V = veh.velocity, rng = this.rng, cols = this.cols('clods', CLODS);
    if (this.pools.spray) for (let k = 0; k < 2 + 22 * strength * this.spray; k++) this.sheet(veh, i, Math.min(1, V.length() / 24) * rng.range(.7, 1.15), deep, 0);
    if (w.surface !== 'tarmac' && w.surface !== 'rock') for (let k = 0; k < 10 * strength; k++) {
      const col = cols[rng.int(0, cols.length - 1)], size = rng.range(.6, 2.2) * CM, side = (i % 2 ? 1 : -1) * rng.range(.5, 4.5);
      this.pools.chip.emit({
        x: w.contactPoint.x, y: w.contactPoint.y + deep + .03, z: w.contactPoint.z, vx: V.x * .5 + veh.right.x * side, vy: rng.range(1, 4.2) * strength + .5, vz: V.z * .5 + veh.right.z * side,
        life: rng.range(.7, 1.3), size0: size, size1: size, r: col.r * this.tint.r, g: col.g * this.tint.g, b: col.b * this.tint.b, drag: .5, gravity: 9.8, floorY: w.contactPoint.y, spin: rng.range(200, 900), fadeIn: .01, fadeOutStart: .7,
      });
    }
  }

  /** The car runs into the water: one big splash off its front wheels. */
  plunge(veh: Vehicle, level: number): void {
    const force = ramp(veh.speedKmh, 8, 75);
    this.level = level;
    if (this.pools.spray) for (let k = 0; k < 10 + 60 * force * this.spray; k++) this.drops(veh, k % 2, Math.min(1, force * this.rng.range(.6, 1.25)), 0);
  }

  private puff(at: THREE.Vector3, opacity: number, cols: Color[], shape: Pick<DustSurface, 'size0_cm' | 'size1_cm' | 'life_s'>, inherit: number, V: THREE.Vector3, tx: number, tz: number, jitter: number, fadeIn: number, big = 1): void {
    const D = this.cfg.dust, rng = this.rng, col = cols[rng.int(0, cols.length - 1)], some = () => rng.range(-1, 1);
    const size0 = rng.pick(shape.size0_cm, 60, 110) * CM, ago = rng.next() * this.dt; // spread along the way since the last frame
    this.pools.dust.emit({
      x: at.x - V.x * ago + some() * jitter * CM, y: at.y - V.y * ago, z: at.z - V.z * ago + some() * jitter * CM,
      vx: V.x * inherit + tx + some() * D.spread_cms * CM, vy: Math.max(0, V.y) * inherit + rng.pick(D.rise_cms, 30, 90) * CM, vz: V.z * inherit + tz + some() * D.spread_cms * CM,
      life: rng.pick(shape.life_s, 1, 2), size0, size1: rng.pick(shape.size1_cm, 200, 400) * big * CM,
      r: col.r * this.tint.r, g: col.g * this.tint.g, b: col.b * this.tint.b,
      opacity, emissive: D.night_emissive * this.night, drag: D.drag, fadeIn, fadeOutStart: 0.25,
    });
  }

  // ------------------------------------------------------------------ skid marks
  private marks(veh: Vehicle, now: number, handbrake: boolean): void {
    const K = this.cfg.skid;
    const seg = K.segment_cm * CM;
    const kmh = veh.speedKmh;
    const width = this.wheelWidth * K.width_scale;
    for (let i = 0; i < 4 && i < veh.wheels.length; i++) {
      const w = veh.wheels[i];
      const S = K.surfaces[w.surface];
      let mark = 0;
      // wet rubber hardly marks concrete, and nothing stays in a puddle
      const kept = veh.wet > 0 ? (w.deep > .01 ? 0 : 1) * (1 - (w.surface === 'tarmac' ? .92 : .3) * veh.wet) : 1;
      if (w.inContact && S && kmh > K.min_kmh && w.soilEarth < 0) { // soft soil keeps real tracks
        mark = Math.max(ramp(Math.abs(w.latSlipCms), K.lat_start_cms, K.lat_full_cms), ramp(Math.abs(w.longSlipCms), K.long_start_cms, K.long_full_cms));
        if (handbrake && i >= 2) mark = Math.max(mark, K.handbrake_mark);
        mark = Math.max(mark, S.always ?? 0);
        mark *= S.strength ?? 1;
        mark *= kept;
      }
      // hysteresis: a running mark continues down to half the start threshold (no dashed marks)
      if (mark < K.min_mark * (this.skidActive[i] ? 0.5 : 1)) {
        this.skidActive[i] = false;
        continue;
      }
      const P = w.contactPoint;
      if (!this.skidActive[i]) {
        this.skidActive[i] = true;
        this.skidLast[i].copy(P);
        continue;
      }
      if (P.distanceToSquared(this.skidLast[i]) < seg * seg) continue;
      const col = this.cols(`skid:${w.surface}`, S!.color)[0];
      this.skids.add(this.skidLast[i], P, w.normal, width, col, S!.opacity * lerp(0.55, 1, mark) * kept, now);
      this.skidLast[i].copy(P);
    }
  }

  // ------------------------------------------------------------------ landing ring, impact sparks
  /** The dust ring of a landing (the original's TickLanding), `strength` = fall speed / 7 m/s, 0.3..1.5. */
  landing(veh: Vehicle, strength: number, surface: Surface): void {
    const L = this.cfg.landing, D = this.cfg.dust, rng = this.rng;
    const S = D.surfaces[surface];
    const dry = surface === 'water' ? 0 : 1 - ramp(Math.max(this.dampAt(veh.position.x, veh.position.z), ...veh.wheels.map((w) => w.soilEarth), veh.wet || 0), 0.1, 0.65);
    const count = Math.round(L.count * strength * ((S?.slip_only ?? 0) > 0.5 ? 0.4 : 1) * dry);
    const cols = this.cols(`dust:${surface}`, S?.color ?? '#8C8073');
    const C = veh.position, V = veh.velocity;
    for (let k = 0; k < count; k++) {
      const a = (2 * Math.PI * (k + rng.next() * 0.5)) / Math.max(1, count);
      // UE's ring direction (cos, sin) in its X/Y plane -> three x/z
      const dx = Math.cos(a), dz = Math.sin(a);
      const sp = rng.pick(L.speed_cms, 250, 500) * CM;
      const col = cols[rng.int(0, cols.length - 1)];
      this.pools.dust.emit({
        x: C.x + dx * L.ring_cm * CM, y: C.y - 25 * CM, z: C.z + dz * L.ring_cm * CM,
        vx: dx * sp + V.x * 0.3, vy: V.y * 0.3 + 60 * CM, vz: dz * sp + V.z * 0.3,
        life: rng.pick(L.life_s, 1.2, 2.2),
        size0: rng.pick(L.size0_cm, 80, 130) * CM,
        size1: rng.pick(L.size1_cm, 260, 380) * CM,
        r: col.r * this.tint.r, g: col.g * this.tint.g, b: col.b * this.tint.b,
        opacity: S?.opacity ?? 0.5,
        emissive: D.night_emissive * this.night,
        drag: 2,
        fadeIn: 0.05,
        fadeOutStart: 0.3,
      });
    }
  }

  /** Sparks and a puff of debris dust where the car hit something (the original's ImpactSparks). */
  impact(veh: Vehicle, pos: THREE.Vector3, normal: THREE.Vector3, kmh: number, by = 'wall'): void {
    const I = this.cfg.impact_sparks, rng = this.rng;
    // steel strikes sparks from stone and iron, not from wood or earth
    const count = by === 'wood' || by === 'earth' ? 0 : Math.min(Math.max(Math.round(kmh * I.per_kmh), I.min), I.max);
    const col = this.cols('impact', I.color)[0];
    const V = veh.velocity;
    for (let k = 0; k < count; k++) {
      const u = rng.unit(this.v2);
      const d = this.v.set(normal.x + u.x * 0.9, normal.y + u.y * 0.9 + 0.4, normal.z + u.z * 0.9).normalize().multiplyScalar(rng.range(4, 12));
      const size = rng.range(.6, 1.3) * CM;
      this.pools.spark.emit({
        x: pos.x + normal.x * 0.1, y: pos.y + normal.y * 0.1, z: pos.z + normal.z * 0.1,
        vx: d.x + V.x * 0.3, vy: d.y + V.y * 0.3, vz: d.z + V.z * 0.3,
        life: rng.range(0.15, 0.6), size0: size, size1: size * .5, stretch: rng.range(8, 16),
        r: col.r, g: col.g, b: col.b, emissive: I.emissive, drag: 1, gravity: 9.8, floorY: pos.y - 0.8, fadeIn: 0.01, fadeOutStart: 0.6,
      });
    }
    const puffs = Math.min(Math.max(Math.round(kmh / 15), 1), 6);
    const dc = this.c.copy(hexLinear(I.dust_color)).multiply(this.tint);
    for (let k = 0; k < puffs; k++) {
      const u = rng.unit(this.v2);
      const s = rng.range(1, 3);
      this.pools.dust.emit({
        x: pos.x + u.x * 0.4, y: pos.y + u.y * 0.4, z: pos.z + u.z * 0.4,
        vx: normal.x * s, vy: normal.y * s + 0.8, vz: normal.z * s,
        life: rng.range(1, 1.8), size0: 0.6, size1: rng.range(1.8, 2.8),
        r: dc.r, g: dc.g, b: dc.b, opacity: 0.35 * (1 - .8 * (veh.wet || 0)), drag: 2, fadeOutStart: 0.35,
      });
    }
  }

  /** Small cubes of safety glass burst out round `pos` (`at`: the same place in the car's coordinates) and lie on the ground for a while. */
  crumbs(veh: Vehicle, pos: THREE.Vector3, at: THREE.Vector3, count: number, spread: number): void {
    const rng = this.rng, V = veh.velocity, F = veh.forward, R = veh.right;
    // windscreen, rear window and lamps burst forwards or backwards, the side windows sideways
    const tail = Math.abs(at.x) > 1.1 || Math.abs(at.z) < .5, out = tail ? F : R, side = Math.sign(tail ? at.x : at.z) || 1, wide = tail ? R : F;
    let floor = veh.position.y;
    for (const w of veh.wheels) if (w.inContact) floor = Math.min(floor, w.contactPoint.y);
    for (let k = 0; k < count; k++) {
      const u = rng.unit(this.v2), a = rng.range(-spread, spread), b = rng.range(-.35, .35) * spread, away = side * rng.range(.3, 2.6), size = rng.range(.9, 1.9) * CM, tone = rng.range(.55, 1);
      this.pools.chip.emit({
        x: pos.x + wide.x * a + out.x * side * .06, y: pos.y + b, z: pos.z + wide.z * a + out.z * side * .06,
        vx: V.x * .8 + out.x * away + u.x * .9, vy: V.y * .5 + rng.range(-.3, 1.6), vz: V.z * .8 + out.z * away + u.z * .9,
        life: rng.range(4, 9), size0: size, size1: size,
        r: .62 * tone * this.tint.r, g: .78 * tone * this.tint.g, b: .74 * tone * this.tint.b,
        emissive: .25 * tone, drag: .25, gravity: 9.8, floorY: floor + .008, spin: rng.range(300, 1400), fadeOutStart: .8,
      });
    }
  }
}
