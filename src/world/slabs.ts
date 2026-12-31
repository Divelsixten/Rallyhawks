// The old concrete strip: slabs of 6 × 2 m in six rows, laid like bricks. Decades of frost have tilted them, broken their
// corners and taken a few away. Some lie hollow and rock like a seesaw: wheels press one end down and the other comes up.
// Where the slabs lie is plain data and hashes, so the soil's worker, the wheels and the picture agree on it.
import { events } from '../game/events';
import { cellHash, noise, sat } from './numbers';

export const LONG = 6, WIDE = 2, ROWS_ACROSS = 6;
const GAP = .012; // half the joint between two slabs (m)
export interface Slab { row: number; column: number; /** Middle of the slab in road coordinates (m). */ s: number; l: number; lift: number; pitch: number; roll: number; /** Which corner is off (0..3, -1 = none), and how much of it (m). */ corner: number; off: number; seed: number; loose?: { rest: number; speed: number; torque: number } }

/** How loose slabs rock. They are far lighter than real ones (4 t), or a car would be across before they move. */
export const ROCK = {
  /** Steepest tilt (rise per metre; an end is 3 m from the middle). */
  most: .046,
  /** Moment of inertia (kg m²), pull back to rest (1/s²), damping (1/s). */
  inertia: 900, back: 7, damping: 4,
  /** Slope with which a tyre climbs a raised end. */
  lip: .4,
  /** A car that meets a raised end hops: share of (height × speed) that turns upwards, and the most of it (m/s). More than real, for fun. */
  hop: 1.1, hopMost: 3,
};

export class Slabs {
  private readonly rows: (Slab | null)[][] = [];
  readonly from: number;
  readonly to: number;

  constructor([from, to]: [number, number]) {
    this.from = from;
    const n = Math.round((to - from) / LONG);
    this.to = from + n * LONG;
    for (let c = 0; c < ROWS_ACROSS; c++) {
      // every other row starts half a slab later
      const late = c % 2, count = n - late, list: (Slab | null)[] = [];
      let gone = true;
      for (let k = 0; k < count; k++) {
        const r = (q: number) => cellHash(k * 131 + c * 7919 + q * 104729 + 17), end = Math.min(k, count - 1 - k);
        gone = !gone && r(1) < (end < 1 ? .5 : end < 2 ? .25 : .055);
        const sunk = r(2) < .12 ? .028 : 0;
        // only where the ground below has room for them
        const loose = !gone && c > 0 && c < 5 && end > 0 && r(10) < .24 && !list[k - 1]?.loose, nose = r(11) < .3;
        list.push(gone ? null : loose ? {
          row: k, column: c, s: from + (k + .5 + late / 2) * LONG, l: (c + .5 - ROWS_ACROSS / 2) * WIDE, lift: .05, pitch: nose ? -.028 : .007, roll: (r(5) - .5) * .006, corner: -1, off: 0, seed: r(9) * 40,
          loose: { rest: nose ? -.028 : .007, speed: 0, torque: 0 },
        } : {
          row: k, column: c, s: from + (k + .5 + late / 2) * LONG, l: (c + .5 - ROWS_ACROSS / 2) * WIDE, lift: .034 + (r(3) - .5) * .016 - sunk,
          pitch: (r(4) - .5) * .0075, roll: (r(5) - .5) * .014, corner: r(6) < .26 ? Math.floor(r(7) * 4) : -1, off: .45 + r(8) * .8, seed: r(9) * 40,
        });
      }
      this.rows.push(list);
    }
  }

  get all(): Slab[] { return this.rows.flat().filter((q): q is Slab => !!q); }

  /** The slab under a point, or null where there is earth. */
  at(s: number, l: number): Slab | null {
    const c = Math.floor(l / WIDE + ROWS_ACROSS / 2), list = this.rows[c];
    if (!list || s < this.from || s >= this.to) return null;
    const q = list[Math.floor((s - this.from) / LONG - (c % 2) / 2)];
    if (!q) return null;
    const a = LONG / 2 - Math.abs(s - q.s), b = WIDE / 2 - Math.abs(l - q.l);
    if (a < GAP || b < GAP) return null;
    return q.corner >= 0 && (s > q.s) === (q.corner < 2) && (l > q.l) === (q.corner % 2 === 0) && a + b < q.off ? null : q;
  }

  /** Metres to the nearest joint. */
  joint(s: number, l: number): number {
    const c = Math.floor(l / WIDE + ROWS_ACROSS / 2), u = (s - this.from) / LONG - (Math.abs(c) % 2) / 2, v = l / WIDE;
    return Math.min(Math.abs(u - Math.round(u)) * LONG, Math.abs(v - Math.round(v)) * WIDE);
  }

  /** Height of the concrete over the plain road, or -1. */
  top(s: number, l: number): number {
    const q = this.at(s, l);
    return q ? q.lift + (s - q.s) * q.pitch + (l - q.l) * q.roll : -1;
  }

  /** The same as a tyre meets it: it climbs the raised end of a loose slab instead of hitting a step. */
  felt(s: number, l: number): number {
    let top = this.top(s, l);
    for (const side of [-1, 1]) {
      const c = Math.floor(l / WIDE + ROWS_ACROSS / 2), q = this.rows[c]?.[Math.floor((s + side * .4 - this.from) / LONG - (c % 2) / 2)];
      if (!q?.loose) continue;
      const out = Math.abs(s - q.s) - LONG / 2 + GAP;
      if (out > 0) top = Math.max(top, q.lift - side * (LONG / 2) * q.pitch - out * ROCK.lip);
    }
    return top;
  }

  /** Upward speed for a wheel that has just rolled `ds` metres and so met the raised end of a loose slab, else 0. */
  hop(s: number, l: number, ds: number, speed: number): number {
    const q = this.at(s, l), side = Math.sign(ds);
    if (!q?.loose || (s - ds - q.s) * side > -LONG / 2 + GAP) return 0;
    const rise = -side * q.pitch * LONG / 2 + q.lift - .034;
    return rise > .05 ? Math.min(ROCK.hopMost, rise * speed * ROCK.hop) : 0;
  }

  /** A wheel stands on the slab here with `load` newtons until the next step. */
  press(s: number, l: number, load: number): void {
    const q = this.at(s, l);
    if (q?.loose) q.loose.torque -= load * (s - q.s);
  }

  step(dt: number): void {
    for (const list of this.rows) for (const q of list) if (q?.loose) {
      const { loose } = q;
      if (!loose.torque && !loose.speed && q.pitch === loose.rest) continue;
      loose.speed += (loose.torque / ROCK.inertia - ROCK.back * (q.pitch - loose.rest)) * dt;
      loose.speed *= Math.exp(-ROCK.damping * dt);
      loose.torque = 0;
      q.pitch += loose.speed * dt;
      if (Math.abs(q.pitch) > ROCK.most) {
        q.pitch = Math.sign(q.pitch) * ROCK.most;
        if (loose.speed * q.pitch > 0) {
          if (Math.abs(loose.speed) > .12) events.emit('thump', { strength: Math.min(1, Math.abs(loose.speed) / 1.2), from: 'slab' });
          loose.speed *= -.12;
        }
      }
      if (Math.abs(loose.speed) < 1e-4 && Math.abs(q.pitch - loose.rest) < 1e-4) { q.pitch = loose.rest; loose.speed = 0; }
    }
  }

  /** 0..1: how much earth the wind and the wheels have left on the concrete here, most at its ends and rims. */
  drift(s: number, l: number, x: number, z: number): number {
    const end = 1 - sat(Math.min(s - this.from, this.to - s) / 9), rim = sat((Math.abs(l) - 3.7) / 2.3);
    return sat((noise(x / 2.7 + 5, z / 2.7) * .62 + noise(x / .8, z / .8 + 60) * .38 + end * .32 + rim * .2 - .61) * 4);
  }
}
