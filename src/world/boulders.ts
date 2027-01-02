// Stones the car can knock away. They weigh about a quarter of what real ones would, so that a hit costs a little speed
// and turns the car a little instead of ending the run. They fly, roll out, and are back once the car is far away.
import { Vector3 } from 'three';
import { events } from '../game/events';
import type { Vehicle } from '../sim/vehicle';
import type { Breaks, Broken } from './broken';

export interface Boulder { x: number; y: number; z: number; /** Radius (m). */ size: number; yaw: number; tilt: number; /** Shows it where it is now. */ draw?: () => void }
interface Loose { it: Boulder; home: [number, number, number, number, number]; vx: number; vy: number; vz: number; awake: boolean; cell: string;
  /** My car pushed it: where it comes to rest the others hear from me. */ mine: boolean }
/** Where a stone lies that is not in memory: home x and z, then as in `home`. */
type Place = [number, number, number, number, number, number, number]

/** Bigger ones than this stay put, smaller ones pass below the car. */
export const LOOSE = { from: .2, to: .56 };
const DENSITY = 820; // kg per size³
const BOUNCE = .2, AGAIN = 170, CELL = 8;
const half = (x: number, z: number) => `${Math.floor(x * 2)},${Math.floor(z * 2)}`;
const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

export class Boulders implements Breaks {
  stay = false;
  onBroken: ((b: Broken) => void) | null = null;
  /** Moved stones that are not there at the moment, by the half metre they came from. */
  private readonly places = new Map<string, Place[]>();
  private readonly cells = new Map<string, Set<Loose>>();
  private readonly all = new Map<Boulder, Loose>();
  private readonly moved = new Set<Loose>();

  constructor(private readonly height: (x: number, z: number) => number) {}

  add(it: Boulder): void {
    const b: Loose = { it, home: [it.x, it.y, it.z, it.yaw, it.tilt], vx: 0, vy: 0, vz: 0, awake: false, cell: '', mine: false }, at = this.stay ? this.place(it.x, it.z) : undefined;
    if (at) { [, , it.x, it.y, it.z, it.yaw, it.tilt] = at; this.moved.add(b); }
    this.all.set(it, b);
    this.settle(b);
  }

  remove(it: Boulder): void {
    const b = this.all.get(it);
    if (!b) return;
    this.cells.get(b.cell)?.delete(b);
    if (this.stay && this.moved.has(b)) this.keep([b.home[0], b.home[2], it.x, this.height(it.x, it.z) + it.size * .2, it.z, it.yaw, it.tilt]);
    this.moved.delete(b);
    this.all.delete(it);
  }

  private place(x: number, z: number): Place | undefined {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of this.places.get(half(x + i * .5, z + j * .5)) ?? []) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < .0025) return p;
    return undefined;
  }

  private keep(p: Place): void {
    const had = this.place(p[0], p[1]), k = half(p[0], p[1]);
    if (had) { had.splice(2, 5, ...p.slice(2)); return; }
    const list = this.places.get(k);
    if (list) list.push(p); else this.places.set(k, [p]);
  }

  breakAt({ x, z, at, v }: Broken): void {
    const home = (b: Loose) => (b.home[0] - x) ** 2 + (b.home[2] - z) ** 2 < .0025;
    let b = [...this.moved].find(home);
    if (!b) for (let i = -1; i <= 1 && !b; i++) for (let j = -1; j <= 1 && !b; j++) b = [...this.cells.get(key(x + i * CELL, z + j * CELL)) ?? []].find(home);
    if (!b) { this.keep([x, z, ...at, 0, 0]); return; }
    const { it } = b, still = Math.hypot(...v) < .01;
    [it.x, it.y, it.z] = at;
    [b.vx, b.vy, b.vz] = v;
    b.awake = !still;
    b.mine = false;
    this.moved.add(b);
    this.settle(b);
    it.draw?.();
    if (!still) this.tell(b, Math.hypot(v[0], v[2]), true);
  }

  private tell({ it }: Loose, speed: number, other: boolean): void {
    events.emit('breakable', { pos: new Vector3(it.x, it.y, it.z), mesh: 'rock', category: 'rock', reaction: 'fly', speed: speed * 3.6, sound: 'stone', volume: Math.min(1, .25 + speed * it.size / 14), pitch: 1.35 - it.size, other });
  }

  private share(b: Loose): void {
    const { it } = b;
    this.onBroken?.({ what: 'stone', x: b.home[0], z: b.home[2], at: [it.x, it.y, it.z], v: [b.vx, b.vy, b.vz] });
  }

  private settle(b: Loose): void {
    const cell = key(b.it.x, b.it.z);
    if (cell === b.cell) return;
    this.cells.get(b.cell)?.delete(b);
    let set = this.cells.get(cell);
    if (!set) this.cells.set(cell, set = new Set());
    set.add(b);
    b.cell = cell;
  }

  /** Before the physics step. */
  update(car: Vehicle, dt: number): void {
    const p = car.position;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const b of [...this.cells.get(key(p.x + i * CELL, p.z + j * CELL)) ?? []]) this.touch(b, car);
    for (const b of this.moved) {
      if (b.awake) this.roll(b, dt);
      else if (!this.stay && Math.hypot(b.it.x - p.x, b.it.z - p.z) > AGAIN && Math.hypot(b.home[0] - p.x, b.home[2] - p.z) > AGAIN) {
        [b.it.x, b.it.y, b.it.z, b.it.yaw, b.it.tilt] = b.home;
        this.moved.delete(b);
        this.settle(b);
        b.it.draw?.();
      }
    }
  }

  private touch(b: Loose, car: Vehicle): void {
    const { it } = b, { position: p, forward: f, right: s, velocity: v } = car, flat = Math.hypot(f.x, f.z) || 1;
    if (it.y + it.size * .7 < p.y + .2 || it.y > p.y + 1.3) return;
    const dx = it.x - p.x, dz = it.z - p.z, a = (dx * f.x + dz * f.z) / flat, c = dx * s.x + dz * s.z;
    const long = car.t.length * .48, wide = car.t.width * .48, radius = it.size * .72;
    const qa = Math.min(long, Math.max(-long, a)), qc = Math.min(wide, Math.max(-wide, c));
    let na = a - qa, nc = c - qc, gap = Math.hypot(na, nc);
    if (gap >= radius) return;
    if (gap < 1e-4) { na = Math.sign(a) || 1; nc = 0; gap = 1; }
    na /= gap; nc /= gap;
    const nx = na * f.x / flat + nc * s.x, nz = na * f.z / flat + nc * s.z;
    const rx = qa * f.x / flat + qc * s.x, rz = qa * f.z / flat + qc * s.z, w = car.body.angvel().y;
    const speed = (v.x + w * rz - b.vx) * nx + (v.z - w * rx - b.vz) * nz;
    // never inside the car
    const out = Math.min(.12, radius - (gap === 1 ? 0 : gap));
    it.x += nx * out;
    it.z += nz * out;
    b.awake = b.mine = true;
    this.moved.add(b);
    if (speed <= 0) return;
    const mass = DENSITY * it.size ** 3, m = car.t.massKg, arm = rz * nx - rx * nz, turn = m / 12 * (car.t.length ** 2 + car.t.width ** 2);
    const push = (1 + BOUNCE) * speed / (1 / m + arm * arm / turn + 1 / mass);
    car.body.applyImpulse({ x: -nx * push, y: 0, z: -nz * push }, true);
    car.body.applyTorqueImpulse({ x: 0, y: -arm * push, z: 0 }, true);
    // off to the side it lay on, out of the car's way
    const aside = (c >= 0 ? 1 : -1) * speed * .3;
    b.vx += nx * push / mass + s.x * aside;
    b.vz += nz * push / mass + s.z * aside;
    if (speed < 2) return;
    b.vy = Math.max(b.vy, Math.min(5.5, 1 + speed * .16) * (1.25 - it.size));
    this.tell(b, speed, false);
    this.share(b);
  }

  private roll(b: Loose, dt: number): void {
    const { it } = b, { height } = this;
    it.x += b.vx * dt;
    it.z += b.vz * dt;
    b.vy -= 9.81 * dt;
    it.y += b.vy * dt;
    const floor = height(it.x, it.z) + it.size * .2, speed = Math.hypot(b.vx, b.vz);
    if (it.y <= floor && b.vy <= 0) {
      it.y = Math.min(floor, it.y + Math.max(.01, (floor - it.y) * .25));
      b.vy = b.vy < -1.5 ? -b.vy * .32 : 0;
      const slow = Math.max(0, 1 - (6.5 * dt) / Math.max(speed, .01)), e = .5;
      b.vx = b.vx * slow - (height(it.x + e, it.z) - height(it.x - e, it.z)) * 5 * dt;
      b.vz = b.vz * slow - (height(it.x, it.z + e) - height(it.x, it.z - e)) * 5 * dt;
    }
    it.tilt -= speed / (it.size * .9) * dt * .7;
    it.yaw += speed * dt * .35;
    if (speed < .25 && it.y >= floor - .02 && it.y <= floor + .02 && b.vy <= 0) {
      b.awake = false;
      b.vx = b.vy = b.vz = 0;
      if (b.mine) { b.mine = false; this.share(b); }
    }
    this.settle(b);
    it.draw?.();
  }
}
