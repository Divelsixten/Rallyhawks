// Rain on the windows, worked out drop by drop. Small drops land where the rain hits, grow by what falls on them, flow
// together and hold on to the glass until they are too heavy for it. Then they run: gravity pulls them down, the wind of
// the drive up the windscreen and back along the sides, braking and bends push them too. A drop on its way swallows what
// it meets, wobbles, and leaves a lane and a row of beads behind until it is too small to go on.
// Two things come out of it for the graphics card (rainGlass.ts): the few hundred drops large enough to be seen as such,
// and the sheet, a coarse map of how densely the fine ones stand everywhere else. Only numbers here, no drawing.
import { mulberry32 } from '../world/relief';
import { BLADES, polar } from './wipers';

/** The four sheets of glass: windscreen, left (z < 0), right, rear. */
export const SCREEN = 0, LEFT = 1, RIGHT = 2, REAR = 3;
export type XYZ = readonly [number, number, number];
/** Where on the glass: `u` and `v` in metres along `right` and `up` from `low` (car coordinates); the map covers `wide` x `high` from (u0, v0). */
export interface Frame { low: XYZ; right: XYZ; up: XYZ; u0: number; v0: number; wide: number; high: number }
const dot = (a: XYZ, b: XYZ) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const SLOPE = 1 / Math.hypot(1.56, 1);
/** The windscreen's is the one of the wipers; the rear window lies flat, 1.56 m along for 1 m up. */
export const FRAMES: readonly Frame[] = [
  { low: [.822, .941, 0], right: [0, 0, 1], up: [-.8174, .5761, 0], u0: -.7, v0: -.02, wide: 1.4, high: .7 },
  { low: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], u0: -1.5, v0: .85, wide: 2.3, high: .5 },
  { low: [0, 0, 0], right: [1, 0, 0], up: [0, 1, 0], u0: -1.5, v0: .85, wide: 2.3, high: .5 },
  { low: [-1.9, .825, 0], right: [0, 0, 1], up: [1.56 * SLOPE, SLOPE, 0], u0: -.7, v0: -.05, wide: 1.4, high: .9 },
];
/** The map: one strip of rows for each sheet of glass, the windscreen's twice as fine. */
export const COLS = 256, ROWS = [128, 64, 64, 64] as const, FIRST = [0, 128, 192, 256] as const, HEIGHT = 320;
/** The glass itself, sampled: points per strip across and up. */
const GX = 64, GY = 32;
export const MOST = 1024;
/** Radius (mm) up to which a drop holds on to clean upright glass; once it runs it takes far less to keep it going. */
const HOLDS = 2.1, SLIDES = .5;
/** The wind's push: m/s² per (m/s)² on a drop of 1 mm. At some 50 km/h it holds a drop on the windscreen against its weight. */
const WIND = [.085, .06, .06, .004] as const;
const RUN = .0048, FASTEST = .8;
/** Drops (1/s) landing on a square metre in a cloudburst that are large enough to be followed. */
const LANDING = 260;

/** What happens to the car this moment. */
export interface Drive {
  rain: number;
  /** Metres per second. */
  speed: number;
  /** What pulls on everything in the car (m/s², car coordinates): gravity, and against every acceleration. */
  pull: XYZ;
  /** The wipers, 0 parked .. 1 turning back. */
  swing: number;
}

/** The glass as it is: a list of triangles, 9 car coordinates each, and which sheet each belongs to. */
export class Glass {
  /** Places on the surface, and where there is glass at all. */
  readonly at = new Float32Array(4 * GX * GY * 3);
  readonly is = new Uint8Array(COLS * HEIGHT);
  readonly area = [0, 0, 0, 0];

  constructor(tri: ArrayLike<number>, sheet: ArrayLike<number>) {
    const known = new Uint8Array(4 * GX * GY), P = [[0, 0], [0, 0], [0, 0]];
    for (let t = 0; t < sheet.length; t++) {
      const s = sheet[t], f = FRAMES[s], c = (k: number): XYZ => [tri[9 * t + 3 * k], tri[9 * t + 3 * k + 1], tri[9 * t + 3 * k + 2]], e = [c(0), c(1), c(2)];
      e.forEach((p, k) => { const d: XYZ = [p[0] - f.low[0], p[1] - f.low[1], p[2] - f.low[2]]; P[k] = [(dot(d, f.right) - f.u0) / f.wide, (dot(d, f.up) - f.v0) / f.high]; });
      const area = (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (P[1][1] - P[0][1]);
      if (Math.abs(area) < 1e-9) continue;
      this.area[s] += Math.abs(area) * f.wide * f.high / 2;
      const over = (nx: number, ny: number, slack: number, put: (i: number, j: number, a: number, b: number, c: number) => void) => {
        const [x0, x1, y0, y1] = [Math.min(P[0][0], P[1][0], P[2][0]), Math.max(P[0][0], P[1][0], P[2][0]), Math.min(P[0][1], P[1][1], P[2][1]), Math.max(P[0][1], P[1][1], P[2][1])];
        for (let j = Math.max(0, Math.floor(y0 * ny - 1)); j <= Math.min(ny - 1, y1 * ny + 1); j++) for (let i = Math.max(0, Math.floor(x0 * nx - 1)); i <= Math.min(nx - 1, x1 * nx + 1); i++) {
          const x = (i + .5) / nx, y = (j + .5) / ny, b = ((x - P[0][0]) * (P[2][1] - P[0][1]) - (P[2][0] - P[0][0]) * (y - P[0][1])) / area, g = ((P[1][0] - P[0][0]) * (y - P[0][1]) - (x - P[0][0]) * (P[1][1] - P[0][1])) / area;
          if (b >= -slack && g >= -slack && b + g <= 1 + slack) put(i, j, 1 - b - g, b, g);
        }
      };
      over(COLS, ROWS[s], 1e-4, (i, j) => { this.is[(FIRST[s] + j) * COLS + i] = 1; });
      over(GX, GY, 1e-4, (i, j, a, b, g) => {
        const k = s * GX * GY + j * GX + i;
        known[k] = 1;
        for (let q = 0; q < 3; q++) this.at[3 * k + q] = a * e[0][q] + b * e[1][q] + g * e[2][q];
      });
    }
    // beyond the edge it goes on as it was going there
    for (let pass = 0; pass < GX; pass++) {
      const was = known.slice();
      for (let s = 0; s < 4; s++) for (let j = 0; j < GY; j++) for (let i = 0; i < GX; i++) {
        const k = s * GX * GY + j * GX + i;
        if (was[k]) continue;
        let n = 0;
        const sum = [0, 0, 0];
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const a = i + di, b = j + dj, a2 = a + di, b2 = b + dj;
          if (a < 0 || b < 0 || a >= GX || b >= GY) continue;
          const q = s * GX * GY + b * GX + a;
          if (!was[q]) continue;
          const on = a2 >= 0 && b2 >= 0 && a2 < GX && b2 < GY && was[q + di + dj * GX], q2 = q + di + dj * GX;
          for (let c = 0; c < 3; c++) sum[c] += on ? 2 * this.at[3 * q + c] - this.at[3 * q2 + c] : this.at[3 * q + c];
          n++;
        }
        if (!n) continue;
        known[k] = 1;
        for (let c = 0; c < 3; c++) this.at[3 * k + c] = sum[c] / n;
      }
    }
  }

  /** Is there glass? */
  on(s: number, u: number, v: number): boolean {
    const f = FRAMES[s], i = Math.floor((u - f.u0) / f.wide * COLS), j = Math.floor((v - f.v0) / f.high * ROWS[s]);
    return i >= 0 && j >= 0 && i < COLS && j < ROWS[s] && this.is[(FIRST[s] + j) * COLS + i] === 1;
  }

  /** Writes the place on the surface (car coordinates). */
  place(s: number, u: number, v: number, out: { [k: number]: number }, o: number): void {
    const f = FRAMES[s], x = Math.min(Math.max((u - f.u0) / f.wide * GX - .5, 0), GX - 1.001), y = Math.min(Math.max((v - f.v0) / f.high * GY - .5, 0), GY - 1.001), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, k = 3 * (s * GX * GY + j * GX + i), { at } = this;
    for (let c = 0; c < 3; c++) out[o + c] = (at[k + c] * (1 - a) + at[k + 3 + c] * a) * (1 - b) + (at[k + 3 * GX + c] * (1 - a) + at[k + 3 * GX + 3 + c] * a) * b;
  }
}

const BUCKETS = 192, GRID = 1009;
export class RainDrops {
  /** The drops: place on their sheet (m), radius (mm), speed (m/s) and where to (rad, 0 = right, up = π/2), drawn out 0..1. */
  readonly sheet = new Uint8Array(MOST);
  readonly u = new Float32Array(MOST);
  readonly v = new Float32Array(MOST);
  readonly r = new Float32Array(MOST);
  readonly pace = new Float32Array(MOST);
  readonly way = new Float32Array(MOST);
  readonly long = new Float32Array(MOST);
  readonly seed = new Float32Array(MOST);
  count = 0;
  /** Of these at most so many are kept (a slow computer draws fewer). */
  room = MOST;
  /** Fine drops everywhere, 0..1, and the thin film where a drop or the rubber has just been. */
  readonly fine = new Float32Array(COLS * HEIGHT);
  readonly film = new Float32Array(COLS * HEIGHT);
  readonly px = new Uint8Array(COLS * HEIGHT * 2);
  changed = false;
  /** A windscreen of its own for each drop: how well it holds there, how far it still goes straight on, and until the next bead. */
  private readonly grip = new Float32Array(MOST);
  private readonly turn = new Float32Array(MOST);
  private readonly bead = new Float32Array(MOST);
  /** Which sheets or doors are missing or open. */
  private readonly away = [false, false, false, false, false, false];
  private readonly head = new Int32Array(GRID);
  private readonly next = new Int32Array(MOST);
  /** The cells the blades cross, in the order they do. */
  private readonly swept: number[][][];
  private swing = 0;
  private stripe = 0;
  private since = 0;
  private due = [0, 0, 0, 0];
  private time = 0;

  constructor(readonly glass: Glass, private readonly random: () => number = mulberry32(5)) {
    const f = FRAMES[SCREEN];
    this.swept = BLADES.map((b) => {
      const out: number[][] = Array.from({ length: BUCKETS + 1 }, () => []);
      for (let j = 0; j < ROWS[0]; j++) for (let i = 0; i < COLS; i++) {
        const p = polar(b, f.u0 + (i + .5) / COLS * f.wide, f.v0 + (j + .5) / ROWS[0] * f.high), s = p.swing / b.swing;
        if (p.far > b.from && p.far < b.to && s >= 0 && s <= 1) out[Math.round(s * BUCKETS)].push(j * COLS + i);
      }
      return out;
    });
  }

  /** Anything to be seen? */
  get any(): boolean { return this.count > 0 || this.since > 0; }

  /** windscreen, rear, left door, right door, left and right quarter window: gone, or not where they belong. */
  missing(list: readonly boolean[]): void {
    let more = false;
    list.forEach((on, k) => { more ||= on && !this.away[k]; this.away[k] = on; });
    if (more) for (let i = this.count - 1; i >= 0; i--) if (this.bare(this.sheet[i], this.u[i])) this.drop(i);
  }

  private bare(s: number, u: number): boolean { return this.away[s === SCREEN ? 0 : s === REAR ? 1 : (u > -.5 ? 1 : 3) + s]; }

  clear(): void {
    this.count = this.since = 0;
    this.fine.fill(0);
    this.film.fill(0);
    this.px.fill(0);
    this.changed = true;
  }

  add(s: number, u: number, v: number, r: number): number {
    if (this.count >= this.room) return -1;
    const i = this.count++, { random } = this;
    this.sheet[i] = s;
    this.u[i] = u;
    this.v[i] = v;
    this.r[i] = r;
    this.pace[i] = this.long[i] = this.bead[i] = this.turn[i] = 0;
    this.way[i] = -Math.PI / 2;
    this.seed[i] = random();
    this.grip[i] = .75 + .6 * random();
    return i;
  }

  private drop(i: number): void {
    const n = --this.count;
    if (i === n) return;
    for (const a of [this.sheet, this.u, this.v, this.r, this.pace, this.way, this.long, this.seed, this.grip, this.turn, this.bead]) a[i] = a[n];
  }

  /** How much rain meets this sheet, per area of ground: the windscreen gets more the faster the car is, the rear window less. */
  static meets(s: number, speed: number): number {
    return s === SCREEN ? .82 + .058 * speed : s === REAR ? Math.max(.04, .84 - .05 * speed) : .14 + .004 * speed;
  }

  step(dt: number, now: Drive): void {
    const { rain } = now;
    if (!rain && !this.any) { this.swing = now.swing; return; }
    dt = Math.min(dt, .1);
    this.time += dt;
    this.since = rain ? 6 : Math.max(0, this.since - dt * .1);
    this.wipe(now.swing);
    this.land(dt, now);
    this.sort();
    this.move(dt, now);
    this.settle(dt, now);
  }

  private land(dt: number, { rain, speed }: Drive): void {
    const { random, glass } = this;
    if (!rain) return;
    for (let s = 0; s < 4; s++) {
      const f = FRAMES[s];
      this.due[s] += LANDING * rain * RainDrops.meets(s, speed) * f.wide * f.high * dt * this.room / MOST;
      for (; this.due[s] >= 1; this.due[s]--) {
        const u = f.u0 + random() * f.wide, v = f.v0 + random() * f.high;
        if (!glass.on(s, u, v) || this.bare(s, u)) continue;
        // most are small; in a cloudburst there are big ones among them, which burst when they hit at speed
        const r = (.8 + 2.2 * random() ** 2.5 * (.6 + .6 * rain)) * (1 - .25 * Math.min(1, speed / 30));
        const hit = this.near(s, u, v, r);
        // with no room for more, those that are there grow
        if (hit >= 0) this.feed(hit, r);
        else if (this.add(s, u, v, r) < 0) this.feed(Math.floor(random() * this.count), r);
      }
    }
  }

  private feed(i: number, r: number): void { this.r[i] = Math.min(5.2, Math.cbrt(this.r[i] ** 3 + r ** 3)); }

  // ---- who is near whom: cells of 12 mm, wide enough for two of the largest
  private static key(s: number, u: number, v: number): number { return ((Math.floor(u * 83) * 92821 + Math.floor(v * 83) * 689287 + s * 31) % GRID + GRID) % GRID; }
  private sort(): void {
    this.head.fill(-1);
    for (let i = 0; i < this.count; i++) {
      const k = RainDrops.key(this.sheet[i], this.u[i], this.v[i]);
      this.next[i] = this.head[k];
      this.head[k] = i;
    }
  }
  /** A drop that touches one of radius `r` there; the grid is as old as the last `sort`. */
  private near(s: number, u: number, v: number, r: number, not = -1): number {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let i = this.head[RainDrops.key(s, u + a * .012, v + b * .012)], n = 0; i >= 0 && n < 60; i = this.next[i], n++) {
      if (i === not || i >= this.count || this.sheet[i] !== s || this.r[i] <= 0) continue;
      const x = this.u[i] - u, y = this.v[i] - v, reach = (this.r[i] + r) * .00088;
      if (x * x + y * y < reach * reach) return i;
    }
    return -1;
  }

  private clean(c: number, left: number, film: number): void {
    this.px[2 * c] = (this.fine[c] *= left) * 255;
    this.px[2 * c + 1] = (this.film[c] = Math.max(this.film[c], film)) * 255;
  }

  private cell(s: number, u: number, v: number): number {
    const f = FRAMES[s], i = Math.floor((u - f.u0) / f.wide * COLS), j = Math.floor((v - f.v0) / f.high * ROWS[s]);
    return i < 0 || j < 0 || i >= COLS || j >= ROWS[s] ? -1 : (FIRST[s] + j) * COLS + i;
  }

  private move(dt: number, { speed, pull, rain }: Drive): void {
    const { random, glass } = this, n = this.count;
    for (let i = 0; i < n; i++) {
      let r = this.r[i];
      if (r <= 0) continue;
      const s = this.sheet[i], f = FRAMES[s], blow = WIND[s] * speed * speed / r;
      // round the sides of the windscreen the air turns outwards, along the doors it goes straight back
      const wu = s === LEFT || s === RIGHT ? -1 : s === SCREEN ? this.u[i] * .9 : 0, wv = s === LEFT || s === RIGHT ? .05 : 1;
      // most of them are far too small for anything to move them
      if (!this.pace[i] && (16 + 1.5 * blow) * r * r < 9.8 * HOLDS * HOLDS * this.grip[i]) {
        if (!rain || r < .9) this.r[i] = r - dt * (rain ? .012 : .02 + .004 * speed);
        if (r < .3) this.r[i] = 0;
        continue;
      }
      // in the whirls it comes and goes, so that a drop that is held in balance trembles
      const gust = 1 + .4 * Math.sin(this.time * (17 + 9 * this.seed[i]) + 40 * this.seed[i]) * Math.min(1, speed / 12);
      const au = dot(pull, f.right) + blow * wu * gust, av = dot(pull, f.up) + blow * wv * gust, a = Math.hypot(au, av), runs = this.pace[i] > .004;
      const hold = 9.8 * HOLDS * HOLDS * this.grip[i], over = a * r * r - hold * (runs ? SLIDES : 1);
      const want = over > 0 ? Math.min(FASTEST, RUN * over * (.6 + .8 * this.grip[i]) + .015) : 0;
      this.pace[i] += (want - this.pace[i]) * (1 - Math.exp(-dt * (want > this.pace[i] ? 7 : 14)));
      if (this.pace[i] < .003) {
        this.pace[i] = 0;
        this.long[i] *= Math.exp(-dt * 2.5);
        // held, but leaning where it is pulled to
        const lean = Math.min(1, a * r * r / hold) * .22;
        if (this.long[i] < lean) { this.long[i] = lean; this.way[i] = Math.atan2(av, au); }
        if (!rain || r < .9) this.r[i] = r -= dt * (rain ? .012 : .02 + .004 * speed);
        if (r < .3) this.r[i] = 0;
        continue;
      }
      // it follows the pull, but every now and then something on the glass turns it aside
      const to = Math.atan2(av, au);
      if ((this.turn[i] -= this.pace[i] * dt) <= 0) {
        this.turn[i] = .006 + .03 * random();
        this.bead[i] = Math.abs(this.bead[i]) * (random() < .5 ? -1 : 1);
        this.grip[i] = .6 + .75 * random();
      }
      const bend = Math.sin(this.turn[i] * 260 + 20 * this.seed[i]) * .55;
      let off = to + bend - this.way[i];
      off -= 2 * Math.PI * Math.round(off / (2 * Math.PI));
      this.way[i] += off * (1 - Math.exp(-this.pace[i] * dt * 190));
      this.long[i] += (Math.min(1, .3 + this.pace[i] * 2.2) - this.long[i]) * (1 - Math.exp(-dt * 8));
      const parts = Math.max(1, Math.ceil(this.pace[i] * dt / .004)), ds = this.pace[i] * dt / parts, cu = Math.cos(this.way[i]), cv = Math.sin(this.way[i]);
      for (let p = 0; p < parts && r > 0; p++) {
        const u = this.u[i] += cu * ds, v = this.v[i] += cv * ds;
        if (!glass.on(s, u, v)) { r = 0; break; }
        // the fine drops in its way are gone, and a wet lane is left
        for (const side of [-1, 0, 1]) {
          const c = this.cell(s, u - cv * side * r * .0009, v + cu * side * r * .0009);
          if (c < 0) continue;
          r = Math.cbrt(r ** 3 + this.fine[c] * ds * 500);
          this.clean(c, side ? .35 : .05, side ? .5 : 1);
        }
        const met = this.near(s, u, v, r, i);
        if (met >= 0) {
          r = Math.min(5.2, Math.cbrt(r ** 3 + this.r[met] ** 3));
          // drawn towards what it swallows
          this.u[i] += (this.u[met] - u) * .35;
          this.v[i] += (this.v[met] - v) * .35;
          this.r[met] = 0;
        }
        const was = Math.abs(this.bead[i]), now = was - ds;
        if (now <= 0) {
          // what the lane cannot hold together draws itself up into beads
          const small = Math.min(1.25, r * (.2 + .28 * random())), b = small > .34 ? this.add(s, u - cu * r * .0016 + cv * (random() - .5) * r * .0007, v - cv * r * .0016 - cu * (random() - .5) * r * .0007, small) : -1;
          if (b >= 0) this.next[b] = -1;
          r = Math.cbrt(Math.max(.02, r ** 3 - small ** 3 - r * r * .12));
          this.bead[i] = r * (.0018 + .0065 * random());
        } else this.bead[i] = now;
      }
      this.r[i] = r > .3 ? Math.min(r, 5.2) : 0;
    }
    for (let i = this.count - 1; i >= 0; i--) if (this.r[i] <= 0) this.drop(i);
  }

  /** The blades go from where they were to here. */
  private wipe(to: number): void {
    const from = this.swing;
    this.swing = to;
    if (from === to || this.away[0]) return;
    const a = Math.min(from, to), b = Math.max(from, to), { random } = this;
    for (const cells of this.swept) for (let k = Math.round(a * BUCKETS); k <= Math.round(b * BUCKETS); k++) for (const c of cells[k]) this.clean(c, .04, 1);
    for (let i = this.count - 1; i >= 0; i--) if (this.sheet[i] === SCREEN) for (const blade of BLADES) {
      const p = polar(blade, this.u[i], this.v[i]), s = p.swing / blade.swing;
      if (p.far < blade.from - .002 || p.far > blade.to + .002 || s < a || s > b) continue;
      // now and then a little slips through under the rubber
      if (random() < .04) { this.r[i] = Math.min(this.r[i], .6); this.pace[i] = this.long[i] = 0; } else this.drop(i);
      break;
    }
    // where they turn back, the water they have pushed along stays and runs off
    if (to < .985 || from >= .985 || this.since < 5) return;
    for (const blade of BLADES) for (let k = 0; k < 7; k++) {
      const far = blade.from + (blade.to - blade.from) * random(), t = blade.swing * 1.03 + blade.lie + Math.asin(blade.off / far), u = blade.u + far * Math.cos(t), v = blade.v + far * Math.sin(t);
      if (this.glass.on(SCREEN, u, v)) this.add(SCREEN, u, v, 1 + 1.5 * random());
    }
  }

  /** The fine ones come back, the film goes: a quarter of the rows each time. */
  private settle(dt: number, { rain, speed }: Drive): void {
    const part = this.stripe = (this.stripe + 1) % 4, { fine, film, px } = this, t = dt * 4;
    for (let s = 0; s < 4; s++) {
      const come = 1 - Math.exp(-t * .5 * rain * RainDrops.meets(s, speed)), most = Math.min(1, .35 + rain), go = Math.exp(-t * (rain ? 0 : .035 + .004 * speed)), thin = Math.exp(-t * (s === SCREEN ? 2.2 : 1.1));
      for (let j = part; j < ROWS[s]; j += 4) for (let c = (FIRST[s] + j) * COLS, end = c + COLS; c < end; c++) {
        const f = fine[c];
        px[2 * c] = (fine[c] = f < most ? (f + (most - f) * come) * go : f * go) * 255;
        px[2 * c + 1] = (film[c] *= thin) * 255;
      }
    }
    this.changed = true;
  }
}
