// The minds of the horses, without anything you see. A herd grazes somewhere along the lap. Most of the time it stands
// far off; now and then it is close to the road, takes fright when the car comes, gallops along beside it for a while and
// turns away into the steppe. Nobody can hit a horse: they keep clear of the car faster than it can turn.
import { mulberry32, sat } from './numbers';

/** What a horse does, as steps on a ladder; in between it does both by halves. */
export const GRAZE = 0, STAND = 1, TROT = 2, GALLOP = 3;
/** Fastest gallop (m/s), and the speeds at which a trot begins to turn into a gallop and has done so. */
const FAST = 16, TROTS = 4.6, GALLOPS = 7.5;
/** The herd lifts its heads when the car is this near (m), runs when it is this near, and keeps at least this far from it. */
const HEAR = 120, FLEE = 78, CLEAR = 9, DODGE = 5.5;
/** Once per lap it is taken to another pasture, when the car is further away than this; the new one lies at least so far ahead on the lap. */
const GONE = 260, AHEAD = 150;
const SPACE = 3.1;

export interface Horse {
  x: number; z: number;
  /** Direction it faces (rad, atan2(z, x)) and how fast it goes that way (m/s). */
  yaw: number; speed: number;
  /** See GRAZE; where in its movement it is (0..1), in the idle ones and in the steps. */
  gait: number; idle: number; stride: number;
  size: number;
  /** How it leans into a bend (rad). */
  lean: number;
  /** Its place in the herd: metres ahead, metres away from the road. */
  ahead: number; out: number;
  nerve: number;
}
/** A place where a herd can be: on the lap at `s`, `off` metres from its middle on `side`. With `run`, there is open ground to run along the road for that many metres. */
export interface Pasture { s: number; side: 1 | -1; off: number; run: number }
export interface Way { length: number; at(s: number): { x: number; z: number; tx: number; tz: number } }
type Mood = 'graze' | 'alert' | 'run' | 'leave';

const turnTo = (from: number, to: number, most: number) => { const d = Math.atan2(Math.sin(to - from), Math.cos(to - from)); return from + Math.min(most, Math.max(-most, d)); };

/** Looks for pastures along the lap. `open`: could a horse stand there? */
export function findPastures(way: Way, open: (x: number, z: number) => boolean): { near: Pasture[]; far: Pasture[] } {
  const STEP = 12, n = Math.floor(way.length / STEP), near: Pasture[] = [], far: Pasture[] = [];
  const free = (s: number, side: number, off: number, wide: number, shut = 0) => {
    const p = way.at(s);
    for (let d = -wide; d <= wide; d += 4) if (!open(p.x - p.tz * side * (off + d), p.z + p.tx * side * (off + d)) && --shut < 0) return false;
    return true;
  };
  for (const side of [1, -1] as const) {
    const lane = Array.from({ length: n }, (_, i) => free(i * STEP, side, RUN_AT + 6, 8, 2)) /* they run round a pole or a tree */;
    for (let i = 0; i < n; i += 2) {
      let k = 0;
      while (k < 34 && lane[(i + k) % n]) k++;
      const run = (k - 1) * STEP;
      // it must find its way out at the end, too
      if (run >= 150 && free(i * STEP + run, side, RUN_AT + 24, 8) && (!near.length || Math.abs(near[near.length - 1].s - i * STEP) > 60)) near.push({ s: i * STEP + 24, side, off: RUN_AT + 6, run: run - 24 });
    }
    for (let i = 0; i < n; i += 6) for (const off of [62, 95, 130]) if (free(i * STEP, side, off, 16) && free(i * STEP + 14, side, off, 12)) { far.push({ s: i * STEP, side, off, run: 0 }); break; }
  }
  return { near, far };
}
/** How far from the middle of the road they run (m). */
export const RUN_AT = 15.5;

export class Herd {
  readonly horses: Horse[] = [];
  mood: Mood = 'graze';
  /** Whether the herd will be by the road next time; null = not drawn yet. */
  private run: boolean | null = null;
  /** Times it has been taken to another place. */
  moves = 0;
  private place: Pasture | null = null;
  /** The lap the car is on, the lap the herd was last moved for, and where the car was a moment ago. */
  private round = 0;
  private moved = -1;
  private was: number | null = null;
  private readonly r: () => number;
  /** How far along the road the herd has come, and how long it has been in this mood (s). */
  private s = 0;
  private time = 0;
  private pace = 0;
  private away = { x: 1, z: 0 };

  /** `often`: the share of laps on which the herd stands by the road and runs along. */
  constructor(private readonly way: Way, private readonly open: (x: number, z: number) => boolean, private readonly pastures: { near: Pasture[]; far: Pasture[] }, count: number, seed: number, private readonly often = 1 / 3) {
    this.r = mulberry32(seed);
    for (let i = 0; i < count; i++) {
      // the last one is a foal and stays beside its mother
      const foal = i === count - 1 && count > 4, row = Math.floor(i / 2);
      this.horses.push({
        x: 0, z: 0, yaw: 0, speed: 0, gait: GRAZE, idle: this.r(), stride: this.r(), size: foal ? .62 : .93 + .14 * this.r(), lean: 0,
        ahead: foal ? this.horses[0].ahead - 2.4 : (count / 4 - row) * 4.6 + 2.2 * (this.r() - .5), out: foal ? this.horses[0].out + 1.7 : (i % 2 ? 2.4 : -2.4) + 2.6 * (this.r() - .5), nerve: this.r(),
      });
    }
  }

  /** Where the herd is, roughly. */
  get centre(): { x: number; z: number } {
    let x = 0, z = 0;
    for (const h of this.horses) { x += h.x; z += h.z; }
    return { x: x / this.horses.length, z: z / this.horses.length };
  }

  /** `car`: where it is, how far along the lap, and how fast along it (m/s). `seen`: would it show if the herd vanished? */
  update(dt: number, car: { x: number; z: number; s: number; speed: number }, seen: (x: number, z: number) => boolean): void {
    if (!dt) return;
    this.time += dt;
    const { horses } = this, c = this.centre, far = Math.hypot(c.x - car.x, c.z - car.z);
    // over the line: forwards a lap more, backwards one less
    if (this.was !== null && Math.abs(car.s - this.was) > this.way.length / 2) this.round += car.s < this.was ? 1 : -1;
    this.was = car.s;
    if (!this.place || (this.round > this.moved && far > GONE && !seen(c.x, c.z))) this.settle(car, seen);
    const place = this.place;
    if (!place) return;
    let near = Infinity;
    for (const h of horses) near = Math.min(near, Math.hypot(h.x - car.x, h.z - car.z));
    const moving = Math.abs(car.speed) > 3;
    if (this.mood === 'graze' && near < HEAR && moving) this.go('alert');
    else if (this.mood === 'alert') {
      if (near < FLEE && moving) { this.s = place.s; this.pace = 5; this.go(place.run ? 'run' : 'leave'); } else if (near > HEAR + 30 || (!moving && this.time > 12)) this.go('graze');
    } else if (this.mood === 'run') {
      const gone = this.s - place.s, lead = this.lap(this.s - car.s);
      // as fast as the car, a little ahead of it: then they are beside you for as long as they can
      const want = Math.min(FAST, Math.max(7, car.speed + (9 - lead) * .35));
      this.pace += Math.max(-4 * dt, Math.min(5 * dt, want - this.pace));
      this.s += this.pace * dt;
      if (gone > place.run || (lead < -45 && this.time > 4) || (!moving && this.time > 6)) this.go('leave');
    } else if (this.mood === 'leave' && this.time > 7 && near > 55) this.go('graze');
    if (this.mood === 'leave' && this.time <= dt) {
      const p = this.way.at(this.s), { side } = place, out = Math.atan2(p.tz * .6 + p.tx * side, p.tx * .6 - p.tz * side), at = this.centre;
      // where the steppe goes on for longest, rather away from the road than along it
      let best = -1;
      for (let k = 0; k < 16; k++) {
        const turn = (k % 2 ? 1 : -1) * Math.ceil(k / 2) * Math.PI / 8, x = Math.cos(out + turn), z = Math.sin(out + turn);
        let far = 6;
        while (far < 100 && this.open(at.x + x * far, at.z + z * far)) far += 4;
        const worth = far * (1.3 + Math.cos(turn));
        if (worth > best) { best = worth; this.away = { x, z }; }
      }
    }
    for (const h of horses) this.step(h, dt, car, place);
  }

  private lap(d: number): number { const { length } = this.way; return d - length * Math.round(d / length); }
  private go(mood: Mood): void { this.mood = mood; this.time = 0; }

  /** To a new pasture, out of sight. */
  private settle(car: { x: number; z: number; s: number }, seen: (x: number, z: number) => boolean): void {
    const { near, far } = this.pastures, { length } = this.way;
    // drawn once per lap, however long it takes to find a place nobody looks at
    this.run ??= this.r() < this.often;
    // a car just behind the line has the whole lap before it
    const from = (car.s > length - AHEAD ? car.s - length : car.s) + AHEAD;
    for (const all of this.run ? [near, far] : [far, near]) for (let tries = 0, list = all.filter((p) => p.s > from); tries < 20 && list.length; tries++) {
      const p = list[Math.floor(this.r() * list.length)], q = this.way.at(p.s), x = q.x - q.tz * p.side * p.off, z = q.z + q.tx * p.side * p.off;
      if (Math.hypot(x - car.x, z - car.z) < (this.place ? 260 : 130) || seen(x, z)) continue;
      this.place = p;
      this.s = p.s;
      this.moves++;
      this.moved = Math.max(this.round, 0);
      this.run = null;
      this.go('graze');
      const wide = p.run ? 1 : 2.2;
      for (const h of this.horses) {
        for (let k = 0; k < 6; k++) {
          const a = (h.ahead * wide + 3 * (this.r() - .5)) * (1 - k / 7), o = (h.out * wide + 2 * (this.r() - .5)) * (1 - k / 7);
          h.x = x + q.tx * a - q.tz * p.side * o;
          h.z = z + q.tz * a + q.tx * p.side * o;
          if (this.open(h.x, h.z)) break;
        }
        h.yaw = this.r() * Math.PI * 2;
        h.speed = h.lean = 0;
        h.gait = GRAZE;
      }
      return;
    }
  }

  private step(h: Horse, dt: number, car: { x: number; z: number; speed: number }, place: Pasture): void {
    const late = .15 + .75 * h.nerve; // not all of them notice at once
    let want = 0, yaw = h.yaw, head = this.mood === 'graze' ? GRAZE : STAND;
    if (this.mood === 'alert') { if (this.time < late) head = GRAZE; } else if (this.mood === 'run' && this.time > late * .5) {
      const q = this.way.at(this.s + h.ahead), off = RUN_AT + h.out, dx = q.x - q.tz * place.side * off - h.x, dz = q.z + q.tx * place.side * off - h.z;
      // towards its place in the herd, looking ahead
      const along = dx * q.tx + dz * q.tz;
      want = Math.min(FAST + 1, Math.max(3.5, this.pace + along * .6));
      yaw = Math.atan2(dz + q.tz * 9, dx + q.tx * 9);
    } else if (this.mood === 'leave') {
      want = this.time < 3.5 ? Math.max(this.pace, 8) * (1 - .35 * this.time / 3.5) : Math.max(0, 5.2 - (this.time - 3.5) * 1.3 - h.nerve);
      yaw = Math.atan2(this.away.z, this.away.x) + (h.nerve - .5) * .35;
      if (!want && this.time > 7.5 + 3 * h.nerve) head = GRAZE;
    }
    if (want > 1) {
      // keep off each other, off the car, and off whatever stands in the way
      let px = Math.cos(yaw), pz = Math.sin(yaw);
      for (const o of this.horses) if (o !== h) { const dx = h.x - o.x, dz = h.z - o.z, d = Math.hypot(dx, dz) || 1; if (d < SPACE) { px += dx / d * (1 - d / SPACE) * 1.1; pz += dz / d * (1 - d / SPACE) * 1.1; } }
      const dx = h.x - car.x, dz = h.z - car.z, d = Math.hypot(dx, dz) || 1, fear = sat((CLEAR + 7 - d) / 7);
      px += dx / d * fear * 2.5;
      pz += dz / d * fear * 2.5;
      yaw = Math.atan2(pz, px);
      const free = [0, .5, -.5, 1, -1, 1.6, -1.6, 2.4, -2.4, Math.PI].find((side) => [4, 9].every((d) => this.open(h.x + Math.cos(yaw + side) * d, h.z + Math.sin(yaw + side) * d)));
      if (free !== undefined) yaw += free;
      // never onto the road: rather stop and turn
      if (this.open(h.x, h.z) && !this.open(h.x + Math.cos(h.yaw) * 4, h.z + Math.sin(h.yaw) * 4)) want = Math.min(want, 2.5);
    } else if (Math.hypot(h.x - car.x, h.z - car.z) < CLEAR) { // a car that comes right up to it
      want = 5;
      yaw = Math.atan2(h.z - car.z, h.x - car.x);
    }
    // the steps follow from the speed, the speed from what the legs do already
    const wish = want < .3 ? head : want < TROTS ? TROT : TROT + sat((want - TROTS) / (GALLOPS - TROTS));
    h.gait += Math.min(2.6 * dt, Math.max(-1.5 * dt, wish - h.gait));
    const most = h.gait <= STAND ? 0 : h.gait < TROT ? (h.gait - STAND) * TROTS : TROTS + (h.gait - TROT) * (FAST + 1 - TROTS);
    h.speed += Math.min(6.5 * dt, Math.max(-5 * dt, Math.min(want, most) - h.speed));
    h.speed = Math.max(0, Math.min(h.speed, most + .5));
    const before = h.yaw;
    if (h.speed > .2) h.yaw = turnTo(h.yaw, yaw, dt * (h.speed < 5 ? 2.6 : 1.7));
    const bend = Math.atan2(Math.sin(h.yaw - before), Math.cos(h.yaw - before)) / dt;
    h.lean += (Math.max(-.22, Math.min(.22, bend * h.speed / 9.81 * .7)) - h.lean) * Math.min(1, dt * 5);
    let mx = Math.cos(h.yaw) * h.speed * dt, mz = Math.sin(h.yaw) * h.speed * dt;
    // the last word, against a car that chases them over the steppe: out of its way
    const ox = h.x - car.x, oz = h.z - car.z, close = Math.hypot(ox, oz) || 1;
    if (close < DODGE) { mx += ox / close * (DODGE - close) * 7 * dt; mz += oz / close * (DODGE - close) * 7 * dt; }
    // and nobody steps onto the road, into water or into a wall, but along it
    if (this.open(h.x, h.z) && !this.open(h.x + mx, h.z + mz)) {
      if (this.open(h.x + mx, h.z)) mz = 0; else if (this.open(h.x, h.z + mz)) mx = 0; else mx = mz = 0;
      h.speed *= Math.exp(-2 * dt);
    }
    h.x += mx;
    h.z += mz;
  }
}
