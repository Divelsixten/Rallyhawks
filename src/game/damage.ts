// What a hit does to the car. It listens for crashes and decides: how deep the dent is, what paint, glass and lamps it
// costs, and how much the car feels it. Others draw it (car/dents.ts, car/glazing.ts) and play it (src/audio).
//
// The car can always go on: engine, wheels and cabin survive anything, and however much it is beaten up, it loses no more
// than a tenth of its power (bent wheels, wheelDamage.ts, included) and pulls a little to one side.
import { Quaternion, Vector3 } from 'three';
import type { Struck } from '../sim/vehicle';
import { events, type Lamp, type Pane, type Side } from './events';

/** The car loses this much power at most, and its steering is never further off than this (share of full lock). */
export const MOST_POWER_LOST = .07, MOST_PULL = .05;
/** Hits below this leave no dent (km/h). */
const SOFT = 11;
/** Hits on the same side within this time (s) are one crash. */
const SAME = .35;

/** Every window as a box in the car's coordinates (min, max), and the shock at which it gives way (km/h at the glass). */
const PANES: Record<Pane, { box: number[]; most: number }> = {
  windscreen: { box: [.26, .94, -.68, .82, 1.33, .68], most: 15 },
  rear: { box: [-1.78, .89, -.59, -1.19, 1.3, .59], most: 25 },
  doorLeft: { box: [-.43, .85, -.76, .54, 1.28, -.56], most: 42 },
  doorRight: { box: [-.43, .85, .56, .54, 1.28, .76], most: 42 },
  quarterLeft: { box: [-1.55, .84, -.74, -.58, 1.25, -.54], most: 38 },
  quarterRight: { box: [-1.55, .84, .54, -.58, 1.25, .74], most: 38 },
};
/** A windscreen that has taken this much (1 = all it can) works itself loose while the car is driven, from a fresh bad crack in about two minutes (s). */
const LOOSE = .2, FALLS = 90;
/** What the thing is made of: how deep it goes into the metal, how much paint it takes, and how wide the dent is at least (m). */
const MADE: Record<Struck, { deep: number; paint: number; wide: number }> = {
  earth: { deep: .55, paint: .3, wide: .5 }, // gives way itself
  wood: { deep: 1, paint: .6, wide: .2 },
  stone: { deep: 1.05, paint: 1.2, wide: .22 },
  wall: { deep: .9, paint: 1, wide: .4 },
  iron: { deep: .75, paint: 1.3, wide: .3 },
  car: { deep: .6, paint: 1.35, wide: .35 }, // both give way, and door rubs against door
};
const LAMPS: Record<Lamp, number[]> = {
  frontLeft: [1.85, .66, -.58], frontRight: [1.85, .66, .58], rearLeft: [-1.83, .63, -.58], rearRight: [-1.83, .63, .58],
  extraLeftTop: [2.07, .58, -.19], extraRightTop: [2.07, .58, .19], extraLeftLow: [2.07, .39, -.29], extraRightLow: [2.07, .39, .29], fogLeft: [1.93, .37, -.51], fogRight: [1.93, .37, .51] };
const LAMP_BREAKS = 15;
/** Along the windscreen from the bonnet to the roof. */
const UP_THE_GLASS = new Vector3(-.559, .394, 0).normalize();
const sat = (v: number) => Math.min(Math.max(v, 0), 1);

export interface Hit {
  /** How much speed the car lost at once (km/h), and how fast it scraped along the thing. */
  kmh: number; along: number;
  /** In the car's coordinates: where, and which way the metal is pushed (length 1). */
  at: Vector3; dir: Vector3;
  by: Struck;
  /** Width of what was touched (m). */
  wide: number;
  /** In the world. */
  pos: Vector3;
}

export interface Mark extends Hit { depth: number; scrape: number; side: Side }

interface Driven { position: Vector3; quaternion: Quaternion; velocity: Vector3 }

export class Damage {
  readonly glass: Record<Pane, 'whole' | 'cracked' | 'gone'> = { windscreen: 'whole', rear: 'whole', doorLeft: 'whole', doorRight: 'whole', quarterLeft: 'whole', quarterRight: 'whole' };
  readonly lamps = Object.fromEntries(Object.keys(LAMPS).map((l) => [l, true])) as Record<Lamp, boolean>;
  /** How much each lamp has taken; from 1 on nothing is left to break. */
  private readonly worn = Object.fromEntries(Object.keys(LAMPS).map((l) => [l, 0])) as Record<Lamp, number>;
  /** The same for the windows. */
  private readonly strain = Object.fromEntries(Object.keys(PANES).map((p) => [p, 0])) as Record<Pane, number>;
  private car: Driven | null = null;
  /** How beaten each side is, 0..1. */
  readonly sides: Record<Side, number> = { front: 0, rear: 0, left: 0, right: 0, roof: 0 };
  /** What is left of the engine's power, and where the steering pulls (share of full lock, + = right). */
  power = 1;
  pull = 0;
  /** 0 = off, 1 = full. */
  level = 1;
  private lean = 0;
  private last = { side: '' as Side | '', ago: 9, kmh: 0, scratched: 9 };

  constructor(private readonly random: () => number = Math.random) {}

  step(dt: number, car: Driven | null = null): void {
    this.car = car;
    this.last.ago += dt;
    this.last.scratched += dt;
    if (!car || this.glass.windscreen !== 'cracked' || this.strain.windscreen < LOOSE) return;
    // a badly cracked windscreen does not last: the shaking of the road brings it down
    this.strain.windscreen *= 1 + dt / FALLS * sat(car.velocity.length() / 17);
    if (this.strain.windscreen >= 1) this.fall(.3);
  }

  /** The windscreen drops out of its frame. */
  private fall(force: number, pos?: Vector3): void {
    const at = new Vector3(.55, 1.13, 0);
    this.glass.windscreen = 'gone';
    events.emit('glass', { pane: 'windscreen', gone: true, force, pos: this.car ? at.clone().applyQuaternion(this.car.quaternion).add(this.car.position) : pos ?? at.clone(), at });
  }

  /** Returns what there is to draw, or null if it left no trace. */
  take(h: Hit): Mark | null {
    const { last } = this, kmh = h.kmh * this.level, side = sideOf(h.at, h.dir);
    if (this.level <= 0) return null;
    // a crash arrives in pieces: only what is harder than the first counts again
    const same = last.side === side && last.ago < SAME, was = same ? last.kmh : 0;
    const made = MADE[h.by], wide = Math.max(h.wide, made.wide), depth = made.deep * Math.max(0, dentDepth(kmh, wide) - dentDepth(was, wide)), scrape = Math.min(.9, made.paint * sat(.08 + kmh / 150 + h.along / 130) * (depth > .004 ? 1 : .5));
    last.ago = 0;
    if (kmh > was) last.kmh = kmh;
    last.side = side;
    if (depth <= .004) {
      if (kmh < 2 || last.scratched < .4) return null;
      last.scratched = 0;
    }
    const mark: Mark = { ...h, wide, kmh, depth, scrape, side };
    this.sides[side] = sat(this.sides[side] + depth * 2.2);
    events.emit('damage', { side, kmh, depth, scrape, pos: h.pos, at: h.at, dir: h.dir });
    if (depth > 0) {
      this.shock(h, kmh);
      this.feel(h, depth);
    }
    return mark;
  }

  private shock(h: Hit, kmh: number): void {
    const p = new Vector3();
    for (const pane of Object.keys(PANES) as Pane[]) {
      const { box: b, most } = PANES[pane];
      if (this.glass[pane] === 'gone') continue;
      p.set(Math.min(Math.max(h.at.x, b[0]), b[3]), Math.min(Math.max(h.at.y, b[1]), b[4]), Math.min(Math.max(h.at.z, b[2]), b[5]));
      const felt = kmh * Math.exp(-p.distanceTo(h.at)) * (.88 + .24 * this.random());
      const screen = pane === 'windscreen';
      // glass remembers: several hits that it survived break it in the end
      if (!screen && felt > most * .6) this.strain[pane] += .34 * (felt / most) ** 2;
      if (felt < most && (screen || this.strain[pane] < 1)) continue;
      const force = sat((screen ? .3 : .15) + (felt - most) / 32);
      if (screen && (this.strain[pane] += .1 + (felt - most) / 60) >= 1) { this.fall(force, h.pos); continue; }
      this.glass[pane] = screen ? 'cracked' : 'gone';
      // the frame twists and the glass gives way somewhere above its edge, not always at the same spot
      if (screen) p.addScaledVector(UP_THE_GLASS, .06 + .3 * this.random()).z += (this.random() - .5) * .5;
      events.emit('glass', { pane, gone: !screen, force, pos: h.pos, at: p.clone() });
    }
    for (const lamp of Object.keys(LAMPS) as Lamp[]) {
      if (this.worn[lamp] >= 1) continue;
      p.fromArray(LAMPS[lamp]);
      const felt = kmh * Math.exp(-Math.max(0, p.distanceTo(h.at) - h.wide * .6) / .35);
      if (felt < LAMP_BREAKS) continue;
      const force = sat(.2 + (felt - LAMP_BREAKS) / 40);
      this.lamps[lamp] = false;
      this.worn[lamp] += force;
      events.emit('lamp', { lamp, pos: h.pos, at: p.clone(), force });
    }
  }

  private feel(h: Hit, depth: number): void {
    const front = sat((h.at.x + .4) / 1.6);
    this.power = Math.max(1 - MOST_POWER_LOST, this.power - depth * .18 * front);
    // it pulls towards the corner that was hit
    this.lean += depth * front * Math.max(-1, Math.min(1, h.at.z / .5));
    this.pull = MOST_PULL * Math.tanh(this.lean * 2.4);
  }

  repair(): void {
    for (const k of Object.keys(this.glass) as Pane[]) { this.glass[k] = 'whole'; this.strain[k] = 0; }
    for (const k of Object.keys(this.lamps) as Lamp[]) { this.lamps[k] = true; this.worn[k] = 0; }
    for (const k of Object.keys(this.sides) as Side[]) this.sides[k] = 0;
    this.power = 1;
    this.pull = this.lean = 0;
    this.last = { side: '', ago: 9, kmh: 0, scratched: 9 };
    events.emit('repair', {});
  }
}

/** How deep a hit dents the metal (m), before the body's own limits. Something narrow goes in deeper. */
export function dentDepth(kmh: number, wide: number): number {
  return kmh <= SOFT ? 0 : .42 * (1 - Math.exp(-(kmh - SOFT) / 48)) * (1.25 - .5 * sat((wide - .2) / .6));
}

export function sideOf(at: Vector3, dir: Vector3): Side {
  const x = -dir.x * .9 + at.x / 2 * .6, y = -dir.y + (at.y - .7) * .3, z = -dir.z + at.z * .6;
  if (y > Math.abs(x) && y > Math.abs(z)) return 'roof';
  return Math.abs(x) >= Math.abs(z) ? (x > 0 ? 'front' : 'rear') : z > 0 ? 'right' : 'left';
}

const back = new Quaternion();
/** A crash seen from the car. `normal` points from the thing to the car; `points` is where they touch, if that is known. */
export function fromCar(car: { position: Vector3; quaternion: Quaternion; velocity: Vector3 }, kmh: number, normal: Vector3, { points, by }: { points: readonly Vector3[]; by: Struck }, guess: Vector3): Hit {
  back.copy(car.quaternion).invert();
  const at = new Vector3(), dir = normal.clone().applyQuaternion(back).normalize();
  let local = points.map((p) => p.clone().sub(car.position).applyQuaternion(back));
  // of a deep contact some points lie far inside: it was the foremost ones that hit
  const front = Math.min(...local.map((p) => p.dot(dir)));
  local = local.filter((p) => p.dot(dir) < front + .15);
  if (local.length) for (const p of local) at.addScaledVector(p, 1 / local.length); else at.copy(guess).sub(car.position).applyQuaternion(back);
  // the box that collides is a little smaller than the car
  at.set(Math.min(Math.max(at.x * 1.03, -1.95), 2), Math.min(Math.max(at.y, .3), 1.37), Math.min(Math.max(at.z * 1.05, -.92), .92));
  let wide = .2;
  for (const p of local) wide = Math.max(wide, Math.min(.95, Math.abs((p.x - at.x) * dir.z) + Math.abs((p.z - at.z) * dir.x)));
  // and out to the car's skin, against the push
  if (Math.abs(dir.y) < .6) {
    const flat = Math.hypot(dir.x, dir.z), x = Math.abs(dir.x) / flat, z = Math.abs(dir.z) / flat;
    const far = Math.min(x > .05 ? (dir.x < 0 ? 1.95 - at.x : at.x + 1.9) / x : 9, z > .05 ? (dir.z < 0 ? .88 - at.z : at.z + .88) / z : 9);
    if (far > 0) { at.x -= dir.x / flat * far; at.z -= dir.z / flat * far; }
  }
  const v = car.velocity, into = v.dot(normal), along = Math.sqrt(Math.max(0, v.lengthSq() - into * into)) * 3.6;
  // mostly upright things: the push is level unless it comes from above
  if (dir.y > -.5) { dir.y *= .3; dir.normalize(); }
  return { kmh, along, at, dir, wide, by, pos: local.length ? at.clone().applyQuaternion(car.quaternion).add(car.position) : guess.clone() };
}
