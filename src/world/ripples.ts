// The water around the car as a small wave tank: a square of 16 m that goes along with it in whole cells. Wheels push
// water ahead of them and leave a hollow behind; the waves run on, cross and die away, and foam stays where it was
// churned up. lake.ts reads the map. The physics does not know about it.
import * as THREE from 'three/webgpu';
import { uniform } from '../look/shared';
import { mulberry32 } from './relief';

export const TANK = 128, TANK_CELL = .125;
/** Speed of the waves (m/s), and the share of them left after a second. */
const PACE = 1.5, LEFT = .32, FOAM_LEFT = .42;
const STEP = 1 / 60, SPAN = TANK * TANK_CELL;
const toHalf = THREE.DataUtils.toHalfFloat;

export interface Paddle { x: number; z: number; /** Movement over the ground (m/s). */ vx: number; vz: number; /** 0..1: how much of it is in the water. */ deep: number; /** Slip (m/s) churns up foam. */ slip: number; /** The side it throws water to: -1 left, 1 right. */ out: number }

export class Ripples {
  readonly h = new Float32Array(TANK * TANK);
  readonly foam = new Float32Array(TANK * TANK);
  private readonly v = new Float32Array(TANK * TANK);
  private readonly calm = new Float32Array(TANK * TANK);
  readonly map = new THREE.DataTexture(new Uint16Array(2 * TANK * TANK), TANK, TANK, THREE.RGFormat, THREE.HalfFloatType);
  readonly centre = uniform(new THREE.Vector2());
  /** First cell of the square, counted from the middle of the world. */
  private i0 = NaN;
  private j0 = NaN;
  private readonly rng = mulberry32(907);
  private falling = 0;
  private rest = 0;
  /** Seconds the water still moves after the last wheel left it. */
  private awake = 0;

  constructor() {
    this.map.wrapS = this.map.wrapT = THREE.RepeatWrapping;
    this.map.magFilter = this.map.minFilter = THREE.LinearFilter;
    this.map.needsUpdate = true;
  }

  private static wrap(i: number): number { return (i % TANK + TANK) % TANK; }

  /** Height of the water at a place (m), for checks. */
  at(x: number, z: number): number { return this.h[Ripples.wrap(Math.floor(x / TANK_CELL)) + Ripples.wrap(Math.floor(z / TANK_CELL)) * TANK]; }

  private follow(x: number, z: number): void {
    const i = Math.floor(x / TANK_CELL) - TANK / 2, j = Math.floor(z / TANK_CELL) - TANK / 2;
    const clear = (k: number) => { this.h[k] = this.v[k] = this.foam[k] = 0; };
    const di = i - this.i0, dj = j - this.j0;
    if (!(Math.abs(di) < TANK && Math.abs(dj) < TANK)) for (let k = 0; k < TANK * TANK; k++) clear(k);
    else {
      // what comes in on one side takes the place of what went out on the other
      for (let a = 0; a < Math.abs(di); a++) { const c = Ripples.wrap(di > 0 ? this.i0 + TANK + a : this.i0 - 1 - a); for (let b = 0; b < TANK; b++) clear(c + b * TANK); }
      for (let a = 0; a < Math.abs(dj); a++) { const c = Ripples.wrap(dj > 0 ? this.j0 + TANK + a : this.j0 - 1 - a) * TANK; for (let b = 0; b < TANK; b++) clear(b + c); }
    }
    this.i0 = i;
    this.j0 = j;
    this.centre.value.set((i + TANK / 2) * TANK_CELL, (j + TANK / 2) * TANK_CELL);
  }

  private paddle(p: Paddle, dt: number): void {
    const speed = Math.hypot(p.vx, p.vz), pushed = Math.min(speed, 14) * p.deep, churn = Math.min(1, pushed / 11 + p.slip * p.deep / 14);
    if (pushed < .15 && churn < .02) return;
    const parts = Math.max(1, Math.ceil(speed * dt / .12)), ux = speed > .1 ? p.vx / speed : 0, uz = speed > .1 ? p.vz / speed : 0, R = 3;
    for (let k = 0; k < parts; k++) {
      const x = p.x - p.vx * dt * k / parts, z = p.z - p.vz * dt * k / parts, ci = Math.floor(x / TANK_CELL), cj = Math.floor(z / TANK_CELL);
      for (let b = -R; b <= R; b++) for (let a = -R; a <= R; a++) {
        const dx = (ci + a + .5) * TANK_CELL - x, dz = (cj + b + .5) * TANK_CELL - z, g = Math.exp(-(dx * dx + dz * dz) / .034), q = Ripples.wrap(ci + a) + Ripples.wrap(cj + b) * TANK;
        this.v[q] += g * (dx * ux + dz * uz) * pushed * 70 * dt / parts;
        this.foam[q] = Math.min(.72, this.foam[q] + g * churn * 9 * dt / parts * Math.max(1, speed / 6));
      }
    }
  }

  /** What a wheel threw up comes down again beside its track: rings and flecks of foam. */
  private rain({ x, z, vx, vz, deep, out }: Paddle, dt: number): void {
    const speed = Math.hypot(vx, vz), force = Math.min(1, speed / 21) * deep;
    if (force < .12) return;
    for (this.falling += force * 90 * dt; this.falling > 0; this.falling--) {
      const aside = out * (.25 + 2.6 * force * this.rng()), back = 3 * force * this.rng() - .3, i = Math.floor((x - vx / speed * back - vz / speed * aside) / TANK_CELL), j = Math.floor((z - vz / speed * back + vx / speed * aside) / TANK_CELL);
      for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) { const q = Ripples.wrap(i + a) + Ripples.wrap(j + b) * TANK; this.v[q] -= .5; this.foam[q] = Math.min(.72, this.foam[q] + .3); }
    }
  }

  private wave(): void {
    const { h, v, foam } = this, c = (PACE / TANK_CELL) ** 2 * STEP, keep = LEFT ** STEP, fades = FOAM_LEFT ** STEP;
    for (let b = 0; b < TANK; b++) {
      const j = Ripples.wrap(this.j0 + b) * TANK, up = Ripples.wrap(this.j0 + b + 1) * TANK, down = Ripples.wrap(this.j0 + b - 1) * TANK, side = Math.min(b, TANK - 1 - b);
      for (let a = 0; a < TANK; a++) {
        const i = Ripples.wrap(this.i0 + a), l = i ? i - 1 : TANK - 1, r = i < TANK - 1 ? i + 1 : 0, k = i + j, edge = Math.min(side, a, TANK - 1 - a);
        this.calm[k] = (h[l + j] + h[r + j] + h[i + up] + h[i + down] - 4 * h[k]) * c;
        foam[k] += (foam[l + j] + foam[r + j] + foam[i + up] + foam[i + down] - 4 * foam[k]) * .012; // it drifts apart
        if (edge < 10) { v[k] *= .8 + .02 * edge; h[k] *= .8 + .02 * edge; }
      }
    }
    for (let k = 0; k < TANK * TANK; k++) {
      v[k] = (v[k] + this.calm[k]) * keep;
      h[k] = Math.min(.16, Math.max(-.16, h[k] + v[k] * STEP));
      foam[k] *= fades;
    }
  }

  /** Once a frame. `paddles`: the wheels that stand or roll in the water. */
  update(dt: number, x: number, z: number, paddles: readonly Paddle[]): void {
    if (paddles.length) this.awake = 6;
    if ((this.awake -= dt) < 0) return;
    this.follow(x, z);
    for (const p of paddles) { this.paddle(p, dt); this.rain(p, dt); }
    this.rest = Math.min(this.rest + dt, 3 * STEP);
    for (; this.rest >= STEP; this.rest -= STEP) this.wave();
    const to = this.map.image.data as unknown as Uint16Array;
    if (this.awake - dt < 0) { this.h.fill(0); this.v.fill(0); this.foam.fill(0); } // still water, and the last map says so
    for (let k = 0; k < TANK * TANK; k++) { to[2 * k] = toHalf(this.h[k]); to[2 * k + 1] = toHalf(this.foam[k]); }
    this.map.needsUpdate = true;
  }

  static readonly span = SPAN;
}
