// Doors, hatch and bonnet once their locks have given way: four hinges that swing with whatever the car does. Pure
// mechanics in the car's own coordinates (x ahead, y up, z right); car/panels.ts draws them and looks for trees.
//
// Each panel is a weight on an arm. The things in a car feel gravity less the car's own acceleration, so a door swings
// out in a bend, the hatch floats up in a jump and slams when the wheels are down again, without a rule for any of it.
import { Quaternion, Vector3 } from 'three';
import { SHAPE } from '../car/shape';
import type { Panel, Side } from './events';

export type PanelName = Panel;
export const PANEL_NAMES: readonly PanelName[] = ['doorLeft', 'doorRight', 'hatch', 'bonnet'];
/** open: the lock gives way. slam: it falls shut. knock: it hits its stop. bend: it caught on something. tear: gone. */
export type PanelDoes = 'open' | 'slam' | 'knock' | 'bend' | 'tear';

export interface HingeSpec {
  /** Where it hangs, and the axis it opens about (right hand rule). */
  pivot: Vector3; axis: Vector3;
  /** From there to its middle when shut, the way it faces, and its radius of gyration squared (m^2). */
  arm: Vector3; face: Vector3; spread: number;
  /** How far it opens (rad), and how much further once it is bent. */
  stop: number; beyond: number;
  /** Share of its speed it loses in a second, and what is left of it after hitting a stop. */
  drag: number; rebound: number;
  /** What the worn strut or spring pushes it open with (rad/s^2). */
  strut: number;
  /** Air on its face: (rad/s^2) per (m/s)^2 and metre of arm. `lift`: what the wind over the car pulls it up with. */
  wind: number; lift: number;
  /** A seal holds it shut against less than this (rad/s^2). */
  seal: number;
  /** The lock gives way at this much strain (km/h); what is not harder than `firm` it does not notice. */
  lock: number; firm: number;
  tears: boolean;
  /** The wind can rip it off once its catch has gone as well. */
  flies: boolean;
}

type Rest = Omit<HingeSpec, 'pivot' | 'arm' | 'face' | 'spread'>;
const v3 = (x: number, y: number, z: number) => new Vector3(x, y, z);
const door = (out: 1 | -1): Rest => ({
  axis: v3(0, out, 0),
  stop: 1.15, beyond: .7, drag: 1.1, rebound: .28, strut: 0, wind: .012, lift: 0, seal: 2, lock: 52, firm: 22, tears: true, flies: false,
});
/** How each one behaves; where it hangs depends on the car (car/shape.ts). */
const MANNER: Record<PanelName, Rest> = {
  doorLeft: door(-1),
  doorRight: door(1),
  hatch: {
    axis: v3(0, 0, -1),
    stop: 1.2, beyond: 0, drag: .9, rebound: .24, strut: 3.4, wind: .012, lift: 0, seal: .6, lock: 26, firm: 6, tears: false, flies: false,
  },
  // the catch under its front edge holds on, a hand's breadth and no more, until the wind has worn it out
  bonnet: {
    axis: v3(0, 0, 1),
    stop: .062, beyond: .012, drag: 2, rebound: .35, strut: 0, wind: 0, lift: .021, seal: .5, lock: 28, firm: 6, tears: false, flies: true,
  },
};

function specOf(name: PanelName): HingeSpec {
  const { pivot, arm, face, spread } = SHAPE.hinges[name];
  return { ...MANNER[name], pivot: v3(...pivot), arm: v3(...arm), face: v3(...face), spread };
}

/** What the car does, in its own coordinates. */
export interface Motion {
  /** Gravity less the car's acceleration (m/s^2): what things in it feel. */
  force: Vector3;
  /** Its turning (rad/s), and how fast the air comes at it (m/s). */
  spin: Vector3; air: Vector3;
}

const STEP = 1 / 240, FASTEST = 13, clamp = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
/** A hit this hard (km/h) breaks the bonnet's catch at once. Otherwise the wind does it, above WINDY (m/s). */
const CATCH = 68, WINDY = 19;
/** Without its catch a bonnet stands up in the wind, and further than this (rad) it is gone, if there is as much wind (m/s). */
const FREE = 1.3, GONE = .4, BLOWN = 9;
/** A blow as fast as this (m/s) takes a door off at once; smaller ones add up, down to BRUSH. */
export const TEARS = 24;
const BRUSH = 6;

export class Hinge {
  /** rad, 0 = shut. */
  angle = 0;
  speed = 0;
  /** The lock has given way. */
  loose = false;
  torn = false;
  /** The bonnet's catch has gone too: the next gust takes it. */
  free = false;
  private worn = 0;
  /** 0..1: how far it has been bent out of shape. */
  bent = 0;
  /** What the lock and the hinges have taken so far. */
  strain = 0;
  private blows = 0;
  private quiet = 1;
  private time = 0;
  private readonly r = new Vector3();
  private readonly f = new Vector3();
  private readonly t = new Vector3();

  constructor(readonly name: PanelName, readonly spec: HingeSpec, private readonly tell: (h: Hinge, does: PanelDoes, strength: number) => void) {}

  /** A bent panel does not quite close, and opens further than it was made to. */
  get rest(): number { return this.spec.tears ? .06 * this.bent : 0; }
  get stop(): number { return this.free ? FREE : this.spec.stop + this.spec.beyond * this.bent; }

  /** A vector fixed to the panel, turned with it. */
  turned(v: Vector3, to = new Vector3(), angle = this.angle): Vector3 { return to.copy(v).applyAxisAngle(this.spec.axis, angle); }

  /** A crash near it; `kmh` as felt at the lock. */
  shake(kmh: number): void {
    const { lock, firm } = this.spec;
    if (this.torn || kmh < firm + 4) return;
    this.strain += kmh - firm;
    if (this.spec.flies && kmh >= CATCH) this.free = true;
    if (this.loose) { this.speed += this.free ? 5 : Math.min(4, kmh / 12); return; }
    if (this.strain + firm < lock) return;
    this.loose = true;
    this.speed = this.free ? 5 : this.spec.tears ? Math.min(5, 1.5 + kmh / 20) : Math.min(2.5, .6 + kmh / 40);
    this.tell(this, 'open', clamp(kmh / 70, .2, 1));
  }

  /** Something stands in its way. `blow`: how fast it came (m/s); `push`: the part of it that opens the panel, or shuts it if negative. */
  caught(blow: number, push: number): void {
    if (!this.loose || this.torn || blow < 1) return;
    if (blow > BRUSH) this.blows += (blow / TEARS) ** 2;
    this.bent = Math.min(this.spec.tears ? 1 : .4, this.bent + blow / 30);
    if (this.spec.tears && this.blows >= 1) {
      this.torn = true;
      this.tell(this, 'tear', clamp(blow / 22, .4, 1));
      return;
    }
    this.speed = clamp(this.speed + push * 1.1, -FASTEST, FASTEST);
    this.tell(this, 'bend', clamp(blow / TEARS, .1, 1));
  }

  repair(): void {
    this.angle = this.speed = this.bent = this.strain = this.blows = this.worn = 0;
    this.loose = this.torn = this.free = false;
  }

  step(dt: number, m: Motion): void {
    if (!this.loose || this.torn || !(dt > 0)) return;
    dt = Math.min(dt, .1);
    if (this.spec.flies && !this.free) {
      this.worn += dt * .12 * Math.max(0, (-m.air.x - WINDY) / 14);
      this.free = this.worn >= 1;
    }
    const n = Math.ceil(dt / STEP - 1e-6), h = dt / n;
    for (let i = 0; i < n && !this.torn; i++) this.tick(h, m);
  }

  /** How fast it would gather speed from here (rad/s^2). */
  urge(m: Motion): number {
    const { spec: s, r, f, t } = this;
    this.turned(s.arm, r);
    // the further from the middle of the car, the more its turning throws things outwards
    f.copy(r).add(s.pivot);
    f.y -= .4;
    t.crossVectors(m.spin, f).cross(m.spin);
    f.copy(m.force).add(t);
    const weight = t.crossVectors(r, f).dot(s.axis) / s.spread;
    this.turned(s.face, t);
    // the car drags its own wake behind the hatch: the air shuts it but never lifts it
    let along = t.dot(m.air);
    if (!s.tears) along = Math.min(along, 0);
    const wind = s.wind * along * Math.abs(along) * r.length() / s.spread;
    const flutter = s.lift && s.lift * m.air.x * m.air.x * (.8 + .5 * Math.sin(this.time * 61) * Math.sin(this.time * 23.7) + .3 * Math.sin(this.time * 97));
    // open by a finger's breadth, it catches the wind from below
    return weight + wind + flutter * (this.free ? 1 + 5 * clamp(this.angle / .08, 0, 1) : 1) + s.strut;
  }

  private tick(h: number, m: Motion): void {
    const s = this.spec, low = this.rest, high = this.stop, a = this.urge(m);
    this.time = (this.time + h) % 600;
    this.quiet += h;
    if (this.angle <= low && Math.abs(this.speed) < 1e-3 && a < s.seal) { this.angle = low; this.speed = 0; return; }
    // bent hinges grind
    this.speed = clamp(this.speed + clamp(a, -400, 400) * h, -FASTEST, FASTEST) * Math.exp(-h * (s.drag + 2.5 * this.bent));
    this.angle += this.speed * h;
    if (this.free && this.angle > GONE && m.air.x < -BLOWN) {
      this.torn = true;
      this.tell(this, 'tear', clamp(-m.air.x / 40, .4, 1));
    } else if (this.angle <= low) this.meet(low, 'slam');
    else if (this.angle >= high) this.meet(high, 'knock');
  }

  private meet(at: number, does: 'slam' | 'knock'): void {
    const hard = Math.abs(this.speed);
    this.angle = at;
    this.speed = hard > .35 ? -this.speed * this.spec.rebound : 0;
    // the bonnet moves little, so small speeds count there
    const strength = hard * this.spec.arm.length() / 4;
    if (strength < .045 || this.quiet < .09) return;
    this.quiet = 0;
    this.tell(this, does, Math.min(1, strength));
  }
}

/** How much of a hit on `side` at `at` each lock feels, 0..1. */
export function felt(name: PanelName, side: Side, at: Vector3): number {
  const near = (x: number, y: number, z: number, reach: number) => Math.exp(-(((at.x - x) / reach) ** 2 + ((at.y - y) / reach) ** 2 + ((at.z - z) / reach) ** 2));
  if (name === 'hatch') return Math.max(side === 'rear' ? 1 : .22, near(-1.8, .8, 0, .7));
  if (name === 'bonnet') return Math.max(side === 'front' ? 1 : .2, near(1.7, .8, 0, .7));
  const right = name === 'doorRight', own = side === (right ? 'right' : 'left');
  // a blow on the wing springs the door less than one beside its lock
  if (own) return .45 + .6 * Math.max(0, 1 - Math.abs(at.x + .1) / 1.3);
  return side === 'roof' ? .5 : .33;
}

export class Hinges {
  readonly all: Record<PanelName, Hinge>;
  /** Any of them loose and still there: nothing needs to be done otherwise. */
  busy = false;

  constructor(private readonly tell: (h: Hinge, does: PanelDoes, strength: number) => void, specs = Object.fromEntries(PANEL_NAMES.map((n) => [n, specOf(n)])) as Record<PanelName, HingeSpec>) {
    this.all = Object.fromEntries(PANEL_NAMES.map((n) => [n, new Hinge(n, specs[n], (h, d, s) => { this.look(); this.tell(h, d, s); })])) as Record<PanelName, Hinge>;
  }

  private look(): void { this.busy = PANEL_NAMES.some((n) => this.all[n].loose && !this.all[n].torn); }

  hit(e: { side: Side; kmh: number; at: Vector3 }): void { for (const n of PANEL_NAMES) this.all[n].shake(e.kmh * felt(n, e.side, e.at)); }

  step(dt: number, m: Motion): void { if (this.busy) for (const n of PANEL_NAMES) this.all[n].step(dt, m); }

  repair(): void {
    for (const n of PANEL_NAMES) this.all[n].repair();
    this.busy = false;
  }
}

/** A torn-off panel: a flat box that flies, tumbles over the ground and stays where it comes to rest. */
export class Tumble {
  asleep = false;
  private still = 0;
  private readonly back = new Quaternion();
  private readonly arm = new Vector3();
  private readonly rate = new Vector3();
  private readonly push = new Vector3();
  private readonly turn = new Vector3();
  private readonly up = new Vector3();
  private readonly inertia: Vector3;
  /** Across the sheet. */
  private readonly flat = new Vector3();

  /** `p` is its middle, `half` half its size along its own axes. */
  constructor(readonly half: Vector3, readonly p: Vector3, readonly q: Quaternion, readonly v: Vector3, readonly w: Vector3, private readonly ground: (x: number, z: number) => number, /** Air: deceleration per speed squared, flat against the wind. */ private readonly drag = .018) {
    this.flat.set(+(half.x <= Math.min(half.y, half.z)), +(half.y < Math.min(half.x, half.z)), +(half.z < Math.min(half.x, half.y)));
    const { x, y, z } = half;
    this.inertia = new Vector3((y * y + z * z) / 3, (x * x + z * z) / 3, (x * x + y * y) / 3).addScalar(.004);
  }

  step(dt: number): void {
    if (this.asleep || !(dt > 0)) return;
    const n = Math.min(12, Math.ceil(dt * 120 - 1e-6)), h = Math.min(dt, .1) / n;
    for (let i = 0; i < n && !this.asleep; i++) this.tick(h);
  }

  /** What a push at `arm` turns it by: the inverse inertia in the world. */
  private spun(torque: Vector3): Vector3 { return torque.applyQuaternion(this.back).divide(this.inertia).applyQuaternion(this.q); }

  private tick(h: number): void {
    const { p, q, v, w, half, arm, rate, push, turn, up, ground } = this;
    v.y -= 9.81 * h;
    const fast = v.length();
    if (fast > .1) v.multiplyScalar(1 / (1 + h * this.drag * fast * (.15 + Math.abs(turn.copy(this.flat).applyQuaternion(q).dot(v)) / fast)));
    w.multiplyScalar(1 - .5 * h).clampLength(0, 16);
    p.addScaledVector(v, h);
    const a = w.length() * h;
    if (a > 1e-7) q.premultiply(new Quaternion().setFromAxisAngle(turn.copy(w).normalize(), a)).normalize();
    this.back.copy(q).invert();
    const g = ground(p.x, p.z);
    if (p.y - half.length() > g + .4) return;
    up.set(g - ground(p.x + .3, p.z), .3, g - ground(p.x, p.z + .3)).normalize();
    let deep = 0, touching = 0;
    for (let c = 0; c < 8; c++) {
      arm.set(c & 1 ? half.x : -half.x, c & 2 ? half.y : -half.y, c & 4 ? half.z : -half.z).applyQuaternion(q);
      const sunk = (ground(p.x + arm.x, p.z + arm.z) - p.y - arm.y) * up.y;
      if (sunk < -.004) continue;
      touching++;
      deep = Math.max(deep, sunk);
      rate.crossVectors(w, arm).add(v);
      const into = rate.dot(up);
      if (into >= 0) continue;
      // earth takes most of the bounce, and grips
      const along = (d: Vector3) => { turn.crossVectors(arm, d); this.spun(turn); return 1 + turn.cross(arm).dot(d); };
      const j = -into * (into < -1.5 ? 1.25 : 1) / along(up);
      push.copy(rate).addScaledVector(up, -into);
      const slide = push.length();
      if (slide > 1e-5) { push.divideScalar(-slide); push.multiplyScalar(Math.min(.65 * j, slide / along(push))); } else push.set(0, 0, 0);
      push.addScaledVector(up, j);
      v.add(push);
      w.add(this.spun(turn.crossVectors(arm, push)));
    }
    if (deep > 0) p.addScaledVector(up, deep * .4);
    if (touching) w.multiplyScalar(1 - 2 * h);
    // lying, it still trembles from corner to corner
    this.still = v.lengthSq() < .06 && w.lengthSq() < .25 ? this.still + h : Math.max(0, this.still - 3 * h);
    if (this.still > .4) this.asleep = true;
  }
}
