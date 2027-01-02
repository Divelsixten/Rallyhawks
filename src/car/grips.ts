// What the driver does with his hands, each on its own: it holds the wheel and goes with it, lets the rim slip through,
// lets go and takes hold again further round, or leaves for the gear lever or the handbrake while the other one steers.
// Only decisions and timing; driver.ts turns them into arms.

export type Place = 'rim' | 'gear' | 'handbrake';

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** How far up and down the rim a hand is willing to go (rad from its usual height). Further up, an arm would hide the road. */
export const REACH = { down: -1, up: .95 };
/** Where they lie on a straight: the left higher than the right, and the left higher still when it steers alone. */
const HOME = { left: .2, right: -.12, alone: .45 };
/** From this speed on (rad/s) a wheel that runs back to the middle is let run through the hands, which hold on to this share of it. */
const RUN = { from: 4, hold: .3 };
/** Seconds a hand stays at a lever at least, and how long it waits at the gear lever for the next gear. */
const STAY = { gear: .3, handbrake: .2 };

export class Grip {
  place: Place = 'rim';
  /** How far round the rim it is (rad, + = the way the wheel turns to the right). */
  angle: number;
  /** How far on the way there it is: 1 = there. */
  way = 1;
  /** Length of the way (s), and how long it has been there. */
  takes = .3;
  there = 9;
  /** The rim slips through it: 0 = holds fast .. 1. */
  slip = 0;
  home: number;
  private nextHome = 3;

  /** `side`: 1 = left. */
  constructor(readonly side: 1 | -1, private readonly random: () => number) {
    this.home = side > 0 ? HOME.left : HOME.right;
    this.angle = side * this.home;
  }

  get up(): number { return this.side * this.angle; }
  set up(u: number) { this.angle = this.side * u; }
  /** It has hold of the rim. */
  get holds(): boolean { return this.place === 'rim' && this.way >= 1; }

  go(place: Place, up = 0, hurry = 0): void {
    const far = this.place === 'rim' && place === 'rim' ? Math.abs(up - this.up) * .15 : .4;
    this.place = place;
    if (place === 'rim') this.up = up;
    this.takes = (.15 + .32 * far) * (1 - .3 * hurry) * (.92 + .16 * this.random());
    this.way = 0;
    this.there = 0;
  }

  /** Nobody keeps his hands in exactly the same place for long. */
  rest(dt: number, alone: boolean): number {
    if ((this.nextHome -= dt) <= 0) {
      this.nextHome = 5 + this.random() * 8;
      this.home = (this.side > 0 ? HOME.left : HOME.right) + (this.random() - .5) * .3;
    }
    return alone ? HOME.alone : this.home;
  }

  step(dt: number): void {
    if (this.way < 1) this.way = Math.min(1, this.way + dt / this.takes);
    else this.there += dt;
  }
}

export class Hands {
  readonly left: Grip;
  readonly right: Grip;
  private last = NaN;
  private gear = NaN;
  /** Turning speed of the wheel (rad/s). */
  private speed = 0;
  private calm = 0;
  private wantsGear = 0;
  /** Which way the last gear goes (1 = up), and since when (s) he has been pushing the lever for it. */
  private shift = 0;
  shiftWay = 0;
  shifted = 9;

  constructor(random: () => number = Math.random) {
    this.left = new Grip(1, random);
    this.right = new Grip(-1, random);
  }

  step(dt: number, wheel: number, gear: number, handbrake: boolean): void {
    const { left, right } = this, turned = Number.isNaN(this.last) ? 0 : wheel - this.last;
    this.last = wheel;
    if (dt <= 0) return;
    this.speed += (turned / dt - this.speed) * Math.min(1, dt * 14);
    const fast = clamp(Math.abs(this.speed) / 8, 0, 1);
    for (const g of [left, right]) g.step(dt);

    // --- the right hand and its levers
    if (gear !== this.gear) {
      if (!Number.isNaN(this.gear)) { this.wantsGear = .5; this.shift = Math.sign(gear - this.gear); this.shifted = 9; }
      this.gear = gear;
    }
    this.wantsGear -= dt;
    this.shifted += dt;
    const at = right.place;
    if (right.way >= 1 || handbrake && at !== 'handbrake') {
      if (handbrake && at !== 'handbrake') right.go('handbrake', 0, 1);
      else if (!handbrake && at !== 'gear' && this.wantsGear > 0 && left.holds && (at === 'rim' || right.there > STAY.handbrake)) right.go('gear', 0, .6);
      else if (at !== 'rim' && !handbrake && this.wantsGear <= 0 && right.there > STAY[at]) right.go('rim', this.landing(right), fast);
    }
    if (right.place === 'gear' && right.way >= 1 && this.shift) { this.shifted = 0; this.shiftWay = this.shift; this.shift = 0; }

    // --- on the rim
    this.calm = Math.abs(wheel) < .5 && Math.abs(this.speed) < .5 ? this.calm + dt : 0;
    const loose = wheel * this.speed < 0 && Math.abs(wheel) > .8 ? clamp((Math.abs(this.speed) - RUN.from) / 3, 0, 1) : 0;
    for (const g of [left, right]) {
      if (!g.holds) { g.slip = 0; continue; }
      const other = g === left ? right : left, want = g.up + g.side * turned * (1 - loose * (1 - RUN.hold));
      g.up = clamp(want, REACH.down, REACH.up);
      let slip = Math.max(loose * .8, Math.min(1, Math.abs(want - g.up) * 40));
      // run out of arm: let go and take hold where there is a way to go again, one hand after the other
      const going = g.side * this.speed, left_ = going > 0 ? REACH.up - g.up : g.up - REACH.down;
      if (Math.abs(going) > .6 && left_ < .12 && other.holds && other.there > .03) { g.go('rim', this.landing(g), fast); continue; }
      const home = g.rest(dt, !other.holds), off = home - g.up;
      // on the straight again: small ways by letting the rim slip, long ones with a new grip
      if (this.calm > .25 && Math.abs(off) > .04) {
        if (Math.abs(off) > .55 && other.holds && other.there > .25) { g.go('rim', home); continue; }
        const by = Math.sign(off) * Math.min(Math.abs(off), dt * Math.min(1.1, Math.abs(off) * 3 + .06));
        g.up += by;
        slip = Math.max(slip, Math.min(.6, Math.abs(by / dt)));
      }
      g.slip += (slip - g.slip) * Math.min(1, dt * 14);
    }
  }

  /** Where to take hold: far back if the wheel keeps turning, else at ease. */
  private landing(g: Grip): number {
    const going = g.side * this.speed;
    return Math.abs(going) < 1 ? g.home : going > 0 ? REACH.down + .35 : REACH.up - .3;
  }
}
