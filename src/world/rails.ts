// Old guard rails on the outside of bends above a drop, and along the edge where it falls away steeply. Steel beams on
// posts, each dented in its own way, rusty, with their ends let into the ground. They hold the car and turn it along.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { events } from '../game/events';
import { fromCar } from '../game/damage';
import type { Vehicle } from '../sim/vehicle';
import type { Course, Station } from './course';
import { Mesher, TIN, WOOD, type Rgb } from './mesher';
import type { PathIndex } from './path';
import { mulberry32 } from './relief';
import { WATER_Y } from './terrain';
import { villageMaterial } from './villageLook';

type Height = (x: number, z: number) => number;
export interface RailRun { side: -1 | 1; /** Metres along the lap; `to` may lie past its end. */ from: number; to: number }

/** Metres from the edge of the road to the face of the beam, and between posts. */
const OUT = .95, GAP = 2;
const MIDDLE = .6;
/** The beam's section: height over its middle, depth towards the road. */
const SECTION = [[-.16, .01], [-.125, .075], [-.05, .075], [-.014, .01], [.014, .01], [.05, .075], [.125, .075], [.16, .01]] as const;
const FAR = 420;
/** How far the colliders reach out of the beam's line, and half the car's length and width (m). */
const FACE = .06, LONG = 1.98, WIDE = .82;
interface Panel { x: number; y: number; z: number; ux: number; uz: number; nx: number; nz: number; half: number }

/** Where the lap needs rails, on ground without its earth banks: where leaving the road ends far below or in the lake. */
export function railRuns({ loop, length, village, bridge }: Course, forest: [number, number], ground: Height): RailRun[] {
  const n = loop.length, step = length / n, out: RailRun[] = [];
  const near = (s: number, [a, b]: readonly [number, number], by: number) => s > a - by && s < b + by;
  for (const side of [-1, 1] as const) {
    const need = loop.map((p) => {
      if (near(p.s, bridge, 6) || near(p.s, village, 15) || near(p.s, forest, 0) || ground(p.x, p.z) < WATER_Y + .35) return 0;
      const low = (l: number) => p.y - ground(p.x - p.tz * side * (p.half + l), p.z + p.tx * side * (p.half + l));
      // a positive bend turns right, so the car leaves it to the left
      const bend = -side * p.curvature, drop = Math.max(low(7), low(12), low(18)), wet = [9, 14, 20].some((l) => p.y - low(l) < WATER_Y - .2);
      return (bend > .011 && drop > 2.2) || (bend > .006 && wet) || (bend > -.006 && Math.max(low(10), low(16)) > 4.2) ? 2 : drop > -1 ? 1 : 0;
    });
    // ahead of a bend and behind it they reach on, and short gaps are closed
    const on = need.map((v) => v === 2), reach = Math.round(12 / step), close = Math.round(26 / step), want = [...on];
    for (let i = 0; i < n; i++) if (on[i]) for (let k = -reach; k <= reach; k++) { const j = (i + k + n) % n; if (need[j]) want[j] = true; }
    for (let i = 0; i < n; i++) if (want[i] && !want[(i + 1) % n]) for (let k = 2; k <= close; k++) if (want[(i + k) % n]) { for (let q = 1; q < k; q++) if (!need[(i + q) % n]) { k = 0; break; } if (k) for (let q = 1; q < k; q++) want[(i + q) % n] = true; break; }
    const start = want.findIndex((v) => !v);
    for (let k = 1, from = -1; k <= n; k++) {
      const i = start + k, v = want[i % n];
      if (v && from < 0) from = i;
      if (!v && from >= 0) { if ((i - from) * step > 24) out.push({ side, from: from * step, to: (i - 1) * step }); from = -1; }
    }
  }
  return out;
}

export const railed = (runs: RailRun[], length: number) => (s: number, side: number): boolean =>
  runs.some((r) => r.side === side && [s, s + length].some((q) => q >= r.from - 1 && q <= r.to + 1));

export class Rails {
  readonly group = new THREE.Group();
  private readonly parts: THREE.Mesh[] = [];
  private readonly panels: Panel[] = [];
  /** Seconds since the last bang; scraping along is one long touch. */
  private quiet = 1;

  constructor(course: Course, runs: RailRun[], height: Height, roads: PathIndex[], detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World) {
    this.group.name = 'rails';
    const { loop, length } = course, r = mulberry32(6151), steel = villageMaterial(detail), turn = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
    const at = (s: number, side: number) => {
      const u = ((s % length) + length) % length / length * loop.length, i = Math.floor(u), t = u - i, a = loop[i % loop.length], b = loop[(i + 1) % loop.length], m = (k: keyof Station & ('x' | 'z' | 'tx' | 'tz' | 'half')) => a[k] + (b[k] - a[k]) * t;
      const l = side * (m('half') + OUT), x = m('x') - m('tz') * l, z = m('z') + m('tx') * l;
      return { x, y: height(x, z), z, s };
    };
    for (const run of runs) {
      const m = new Mesher(r), spots: (ReturnType<typeof at> & { open: boolean })[] = [];
      for (let s = run.from; s <= run.to; s += GAP) { const p = at(s, run.side); spots.push({ ...p, open: roads.some((road) => { const q = road.nearest(p.x, p.z); return q.dist - q.half < OUT + .5; }) }); }
      // an old knock every dozen metres or so: how deep, how wide
      const knocks: [number, number, number][] = [];
      for (let s = run.from + 5; s < run.to; s += 5 + r() * 22) knocks.push([s, .05 + r() ** 2 * .22, .5 + r() * 1.1]);
      const pushed = (s: number) => knocks.reduce((d, [c, deep, wide]) => Math.max(d, deep * Math.exp(-(((s - c) / wide) ** 2))), 0);
      for (let i = 0; i + 1 < spots.length; i++) {
        const a = spots[i], b = spots[i + 1];
        if (a.open || b.open) continue;
        // the first and the last beam run down into the ground
        const first = !i || spots[i - 1].open, last = i + 2 >= spots.length || spots[i + 2].open, dx = b.x - a.x, dz = b.z - a.z, flat = Math.hypot(dx, dz), ux = dx / flat, uz = dz / flat;
        const nx = uz * run.side, nz = -ux * run.side; // towards the road
        const k = .27 + r() * .15, rusty = r() * .5, tint: Rgb = [k, k * (.94 - rusty * .3), k * (.88 - rusty * .55)], seed = r() * 40, CUT = 5;
        m.ground = Math.min(a.y, b.y);
        const point = (t: number, [h, d]: readonly [number, number], back: number): [number, number, number] => {
          const s = a.s + (b.s - a.s) * t, e = (first ? 1 - t : 0) + (last ? t : 0), deep = d - back - pushed(s), y = a.y + (b.y - a.y) * t + MIDDLE - .82 * e * e + h * (1 - pushed(s) * .9) - pushed(s) * .25;
          return [a.x + dx * t + nx * deep, y, a.z + dz * t + nz * deep];
        };
        // seen from the road the lap runs left to right on the left side, and the other way round on the right
        for (let c = 0; c < CUT; c++) for (let q = 0; q + 1 < SECTION.length; q++) for (const back of [0, .006]) {
          const [t0, t1] = [c / CUT, (c + 1) / CUT], [p, o] = [SECTION[q], SECTION[q + 1]], ahead = (run.side > 0) === !back;
          const [l, e] = ahead ? [t0, t1] : [t1, t0], uv = (t: number, h: number) => [(a.s - run.from) + t * GAP, h] as const;
          m.quad(point(l, p, back), point(e, p, back), point(e, o, back), point(l, o, back), [uv(l, p[0]), uv(e, p[0]), uv(e, o[0]), uv(l, o[0])], TIN, tint, seed);
        }
        const yaw = Math.atan2(-uz, ux), lean = pushed(a.s);
        if (!first) m.at(a.x - nx * (.09 + lean), a.y, a.z - nz * (.09 + lean), yaw, () => m.box(0, .25, 0, .12, 1.1, .15, r() < .3 ? WOOD : TIN, [.36, .34, .32], 'y', 'b'), run.side * lean * .8 + (r() - .5) * .05, (r() - .5) * .07);
        // what holds the car is straight, without a seam, and higher than the beam, so that nobody tips over it
        if (!first && !last) {
          this.panels.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, ux, uz, nx, nz, half: flat / 2 });
          turn.setFromAxisAngle(UP, yaw);
          world.createCollider(rapier.ColliderDesc.cuboid(flat / 2 + .12, .95, .2).setTranslation((a.x + b.x) / 2 - nx * .14, (a.y + b.y) / 2 + .45, (a.z + b.z) / 2 - nz * .14).setRotation(turn).setFriction(.12).setRestitution(.05));
        }
      }
      if (!m.pos.length) continue;
      const mesh = new THREE.Mesh(m.build()[0], steel);
      mesh.name = 'rail';
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.geometry.computeBoundingSphere();
      this.parts.push(mesh);
      this.group.add(mesh);
    }
  }

  update(camera: THREE.Vector3): void { for (const m of this.parts) m.visible = m.geometry.boundingSphere!.distanceToPoint(camera) < FAR; }

  /**
   * Before the physics step: a car about to touch the beam is led along it instead of being stopped by it. It loses
   * speed by how squarely it came, and its nose swings round, so that the driver is back on the road a moment later.
   */
  collide(car: Vehicle, dt: number): void {
    this.quiet += dt;
    const { position: c, forward: f, right: s } = car, v = car.body.linvel();
    for (const p of this.panels) {
      const dx = c.x - p.x, dz = c.z - p.z;
      if (dx * dx + dz * dz > 16 || Math.abs(c.y - p.y) > 1.6) continue;
      const into = -(v.x * p.nx + v.z * p.nz), fn = f.x * p.nx + f.z * p.nz, sn = s.x * p.nx + s.z * p.nz;
      if (into <= .05) continue;
      // the corner that touches first
      const kf = -Math.sign(fn) * LONG, ks = -Math.sign(sn) * WIDE, gap = dx * p.nx + dz * p.nz + fn * kf + sn * ks - FACE, along = dx * p.ux + dz * p.uz + (f.x * kf + s.x * ks) * p.ux + (f.z * kf + s.z * ks) * p.uz;
      if (gap > into * dt * 1.5 + .04 || gap < -.8 || Math.abs(along) > p.half + .05) continue;
      const speed = Math.hypot(v.x, v.z), square = into / Math.max(speed, .1), way = Math.sign(v.x * p.ux + v.z * p.uz) || 1;
      if (square > .88) continue; // head on it is a wall
      const kept = speed * (1 - .45 * square * square), bounce = Math.min(1.2, into * .12);
      car.body.setLinvel({ x: p.ux * way * kept + p.nx * bounce, y: Math.min(v.y, .5), z: p.uz * way * kept + p.nz * bounce }, true);
      // nose (or tail, going backwards) towards where it is sliding
      const end = Math.sign(f.x * p.ux * way + f.z * p.uz * way) || 1, off = end * (f.z * p.ux * way - f.x * p.uz * way), w = car.body.angvel();
      car.body.setAngvel({ x: w.x * .5, y: Math.abs(off) > .05 ? Math.max(-3, Math.min(3, off * 6)) : w.y * .5, z: w.z * .5 }, true);
      if (into > 1.5 && this.quiet > .25) {
        const pos = new THREE.Vector3(c.x + f.x * kf + s.x * ks, c.y, c.z + f.z * kf + s.z * ks);
        const normal = new THREE.Vector3(p.nx, 0, p.nz);
        events.emit('impact', { speed: Math.max(20, into * 3.6), hard: into > 9, pos, normal, hit: fromCar(car, into * 3.6, normal, { points: [pos.clone().setY(c.y + .55)], by: 'iron' }, pos) });
      }
      this.quiet = 0;
      return;
    }
  }
}
