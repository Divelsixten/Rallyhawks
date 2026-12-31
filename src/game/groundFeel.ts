// What the ground does to a driver's seat, read from the wheels after each physics step and passed on to the camera
// and the sound. Forest floor rocks the car slowly and thumps under roots; gravel makes it tremble. Nothing here
// reaches the physics.
import { events } from './events';

export interface FeltWheel { inContact: boolean; compression: number; soilEarth: number; surface?: string; latSlipCms?: number; longSlipCms?: number }

/** The one place to tune how strongly the ground shows. Each three: gravel, forest floor, concrete slabs. */
export const FEEL = {
  /** Slow movement of the wheels (up to 2 Hz): the camera's rise per metre, and its roll (rad per metre across the car). */
  sway: [.25, 1.5, .3], roll: [.05, .4, .1],
  /** Quick movement (up to 14 Hz): the camera's pitch (rad per metre). */
  tremble: [.42, .13, .5],
  /** Sliding or spinning in forest floor, the car shudders through the earth it shoves along: camera pitch (rad) and rise (m). */
  churn: .0035, shove: .012,
  /** A wheel thrown up faster than this (m/s) thumps, and the least time between two thumps (s). */
  thump: 2.6, rest: .42,
  /** The same for the joints between slabs. */
  joint: .45, beat: .045,
};
const mix = ([gravel, wood, slab]: number[], earth: number, hard: number) => (gravel + (wood - gravel) * earth) * (1 - hard) + slab * hard;
const limit = (x: number, most: number) => most * Math.tanh(x / most);

/** Low-pass of one signal. */
class Smooth {
  value = 0;
  step(x: number, hz: number, dt: number): number { return this.value += (x - this.value) * (1 - Math.exp(-6.283 * hz * dt)); }
}

export class GroundFeel {
  /** Camera offsets: up (m), pitch and roll (rad). */
  up = 0;
  pitch = 0;
  roll = 0;
  /** 1 = damp forest floor, 0 = dry gravel; and the share of the wheels on such ground. */
  earth = 0;
  share = 0;
  /** 1 = on the concrete slabs. */
  hard = 0;

  private readonly mean = [new Smooth(), new Smooth(), new Smooth()];
  private readonly tilt = [new Smooth(), new Smooth()];
  private readonly last = [NaN, NaN, NaN, NaN];
  private side = -1;
  private quiet = 0;
  /** How much earth the tyres shove along, 0..1, and the way they slid (m). */
  private dig = 0;
  private slid = 0;

  step(wheels: readonly FeltWheel[], kmh: number, dt: number): void {
    const [rest, slow, fast] = this.mean, [rolling, level] = this.tilt;
    let heave = 0, across = 0, earth = 0, soft = 0, stone = 0, hit = 0, slip = 0;
    wheels.forEach((w, i) => {
      const slab = w.surface === 'tarmac', on = w.inContact && (slab || w.soilEarth >= 0);
      if (on) {
        soft++;
        if (slab) stone++;
        else {
          earth += w.soilEarth;
          slip += w.soilEarth * Math.hypot(w.latSlipCms ?? 0, w.longSlipCms ?? 0) / 400;
        }
        heave += w.compression / 4;
        across += w.compression * (i % 2 ? -.5 : .5);
        if (this.last[i] === this.last[i]) hit = Math.max(hit, (w.compression - this.last[i]) / dt);
      }
      this.last[i] = on ? w.compression : NaN;
    });
    this.share += (soft / 4 - this.share) * Math.min(1, dt * 8);
    if (soft) this.hard += (stone / soft - this.hard) * Math.min(1, dt * 8);
    if (soft > stone) this.earth += (earth / (soft - stone) - this.earth) * Math.min(1, dt * 6);
    if (soft === 4) {
      slow.step(heave, 2, dt);
      rest.step(heave, .35, dt);
      fast.step(heave - slow.value, 14, dt);
      rolling.step(across, 2, dt);
      level.step(across, .35, dt);
    } else fast.step(0, 6, dt);
    const speed = this.share * Math.min(1, kmh / 35);
    this.up = limit((slow.value - rest.value) * mix(FEEL.sway, this.earth, this.hard), .09) * speed;
    this.roll = limit((rolling.value - level.value) * mix(FEEL.roll, this.earth, this.hard), .022) * speed;
    this.pitch = limit(fast.value * mix(FEEL.tremble, this.earth, this.hard), .006) * speed;

    this.dig += (Math.min(1, Math.max(0, slip / 5 - .12)) - this.dig) * Math.min(1, dt * 10);
    this.slid += slip * dt;
    const lumps = .6 * Math.sin(this.slid * 5.1) + .4 * Math.sin(this.slid * 8.3 + 1);
    this.pitch += FEEL.churn * this.dig * lumps;
    this.up += FEEL.shove * this.dig * Math.sin(this.slid * 3.7);

    this.quiet -= dt;
    // from one ground to the other the car drops in, or climbs out
    const side = this.earth > .6 ? 1 : this.earth < .4 ? 0 : this.side;
    if (side !== this.side && this.share > .9) {
      if (this.side >= 0 && kmh > 20) this.thump(.8);
      this.side = side;
    }
    if (hit > FEEL.joint && this.hard > .7 && kmh > 12 && this.quiet < 0) {
      this.quiet = FEEL.beat;
      events.emit('thump', { strength: Math.min(1, hit / 3), from: 'joint' });
    } else if (hit > FEEL.thump && this.hard < .3 && this.earth > .5 && kmh > 20 && this.quiet < 0) this.thump(Math.min(1, .3 + (hit - FEEL.thump) / 4));
  }

  private thump(strength: number): void {
    this.quiet = FEEL.rest;
    events.emit('thump', { strength });
  }
}
