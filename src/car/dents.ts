// Dents. Every hit pushes the metal around it inwards, and it stays that way. Sheet metal does not ripple: it
// gives way in a few large, nearly flat faces with straight creases between them. The
// work is done once, on the processor, when the car hits something: afterwards the bent body is drawn like the straight one.
//
// The push is a field in the car's own coordinates, so all parts that lie there move together: paint, lamps, windows and
// what is behind them. How far anything may move depends on the place (`give`): much at the nose and the tail, little at
// the doors and next to nothing around wheels and people.
import * as THREE from 'three/webgpu';
import { SHAPE } from './shape';

export interface Dent {
  /** The middle of the hit, and which way it pushed (length 1), in the car's coordinates at rest (m). */
  at: THREE.Vector3; dir: THREE.Vector3;
  depth: number;
  /** How wide the thing was that was hit (m). */
  wide: number;
  seed: number;
}

/** What of a dent is the same for every corner of the mesh. */
interface Press { reach: number; depth: number; u: number[]; v: number[]; faces: Float64Array }
const presses = new WeakMap<Dent, Press>();
function press(d: Dent): Press {
  const reach = d.wide + .06, had = presses.get(d);
  if (had && had.reach === reach && had.depth === d.depth) return had;
  const { dir, seed } = d, level = Math.abs(dir.y) < .8, r = Math.hypot(dir.x, dir.z) || 1, ux = level ? -dir.z / r : 1, uz = level ? dir.x / r : 0;
  const faces = new Float64Array(3 * FACES);
  for (let k = 0; k < FACES; k++) {
    const turn = (k + .7 * cell(seed, k)) / FACES * 2 * Math.PI, far = .78 + .5 * cell(seed, k + 9);
    faces[3 * k] = Math.cos(turn) / far;
    faces[3 * k + 1] = Math.sin(turn) / far;
    faces[3 * k + 2] = 1.15 + .5 * cell(seed, k + 18);
  }
  const made = { reach, depth: d.depth, u: [ux, 0, uz], v: [dir.y * uz, dir.z * ux - dir.x * uz, -dir.y * ux], faces };
  presses.set(d, made);
  return made;
}

/** No more than this many: a further hit deepens the nearest one. */
const MOST = 20;
/** How far behind the surface the metal still gives way (m). */
const BEHIND = .62;
/** Milliseconds of each frame spent on bending. */
const BUDGET = 5;
/** Longest time (ms) a bent part waits for the others, when one blow follows the other. */
const PATIENCE = 600;
const sat = (v: number) => Math.min(Math.max(v, 0), 1);
const smooth = (a: number, b: number, v: number) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** Faces of a hollow, and how sharp the creases between them are. */
const FACES = 5, SHARP = 20;
const cell = (seed: number, k: number): number => { const v = Math.sin(seed * 12.9898 + k * 78.233) * 43758.5453; return v - Math.floor(v); };
const MARKS = Float64Array.from({ length: 1024 }, (_, i) => cell(3.1, i));
const mark = (i: number, j: number): number => MARKS[(i & 31) + 32 * (j & 31)];
/** 0..1, in flat triangles with straight edges between them, the way a crumpled sheet lies. */
function crumple(x: number, y: number): number {
  const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, p = mark(i, j), q = mark(i + 1, j + 1);
  return a > b ? p + (mark(i + 1, j) - p) * (a - b) + (q - p) * b : p + (mark(i, j + 1) - p) * (b - a) + (q - p) * a;
}
/** A fold `half` metres either side of its edge. */
const ridge = (v: number, half: number): number => { const t = Math.max(0, 1 - Math.abs(v - half) / half); return t > .9 ? .95 - (1 - t) ** 2 * 5 : t; };

/** How far the metal may be pushed at this place, in all (m). */
export function give(x: number, y: number, z: number): number {
  const { axles, hub, flank: [f0, f1], belt: [b0, b1], roof: [r0, r1] } = SHAPE, side = Math.abs(z), nose = .015 + .34 * smooth(.72, 1.85, x), tail = .015 + .25 * smooth(-1.2, -1.8, x), flank = .015 + .1 * smooth(f0, f1, side) * (1 - smooth(b0, b1, y)), roof = .015 + .055 * smooth(r0, r1, y);
  let most = Math.max(nose, tail, flank, roof);
  // the tyres need their room
  for (const a of axles) {
    const near = smooth(.3, .52, Math.hypot(x - a, y - hub)), arch = smooth(.42, .56, side);
    most *= 1 - arch * (1 - near) * .85;
  }
  return most;
}

const out = { x: 0, y: 0, z: 0 };
/** Where the metal at this place has gone, all dents together. The result is overwritten by the next call. */
export function bend(dents: readonly Dent[], x: number, y: number, z: number): { x: number; y: number; z: number } {
  let dx = 0, dy = 0, dz = 0;
  for (let n = 0; n < dents.length; n++) {
    const d = dents[n], { at, dir, depth, seed } = d, ax = x - at.x, ay = y - at.y, az = z - at.z;
    const along = ax * dir.x + ay * dir.y + az * dir.z;
    if (along > BEHIND || along < -.5) continue;
    const { reach, u: U, v: W, faces } = press(d), sx = ax - along * dir.x, sy = ay - along * dir.y, sz = az - along * dir.z, off = Math.sqrt(sx * sx + sy * sy + sz * sz) / reach;
    if (off >= 1.35) continue;
    const back = along < 0 ? 1 : 1 - smooth(0, BEHIND, along);
    // the hollow is a blunt pyramid with a few unlike faces; where two of them meet there is a crease
    let low = 1.1, sum = 0;
    const u = (sx * U[0] + sz * U[2]) / reach, w = (sx * W[0] + sy * W[1] + sz * W[2]) / reach;
    for (let k = 0; k < 3 * FACES; k += 3) {
      const face = (1 - u * faces[k] - w * faces[k + 1]) * faces[k + 2];
      if (face < .35) sum += Math.exp(-SHARP * face);
      if (face < low) low = face;
    }
    // the smallest face counts, with a small radius along the creases, and none goes past the thing that was hit
    const face = low >= .35 ? low : Math.min(low, -Math.log(sum) / SHARP), beside = face <= 0 ? 0 : face * smooth(0, .22, face);
    const push = depth * Math.min(1, beside * 1.25) * back * (1.25 - .6 * crumple(u * reach / .19 + seed, (w * reach + along * .7) / .17 - seed));
    // the bonnet stands up in one fold across
    const flat = 1 - Math.abs(dir.y), arch = depth * .62 * (1 - smooth(.3, 1.25, off)) * flat * smooth(.62, .8, y) * (1 - smooth(1, 1.1, y)) * ridge(along, .24);
    dx += dir.x * push;
    dy += dir.y * push + arch;
    dz += dir.z * push;
  }
  const long = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (long > 1e-5) {
    const most = give(x, y, z), k = most * Math.tanh(long / most) / long;
    dx *= k; dy *= k; dz *= k;
  }
  out.x = dx; out.y = dy; out.z = dz;
  return out;
}

/** Split every edge longer than `edge` metres, so that flat panels have something to bend. Both sides of a seam split alike. */
export function refine(g: THREE.BufferGeometry, scale: number, edge: number): void {
  const names = Object.keys(g.attributes), data = names.map((n) => {
    const a = g.attributes[n], list: number[] = [];
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) list.push(a.getComponent(i, k));
    return { n, size: a.itemSize, list };
  });
  const pos = data.find((d) => d.n === 'position')!.list, normal = data.find((d) => d.n === 'normal')?.list;
  let tris = g.index ? Array.from(g.index.array) : Array.from({ length: pos.length / 3 }, (_, i) => i), many = pos.length / 3;
  const most = (edge / scale) ** 2;
  for (let pass = 0; pass < 7; pass++) {
    const mids = new Map<number, number>(), next: number[] = [], before = many;
    const split = (a: number, b: number): number => {
      const d = (pos[3 * a] - pos[3 * b]) ** 2 + (pos[3 * a + 1] - pos[3 * b + 1]) ** 2 + (pos[3 * a + 2] - pos[3 * b + 2]) ** 2;
      if (d <= most) return -1;
      const key = Math.min(a, b) * 4194304 + Math.max(a, b), had = mids.get(key);
      if (had !== undefined) return had;
      for (const { size, list } of data) for (let k = 0; k < size; k++) list.push((list[size * a + k] + list[size * b + k]) / 2);
      if (normal) {
        const l = Math.hypot(normal[3 * many], normal[3 * many + 1], normal[3 * many + 2]) || 1;
        for (let k = 0; k < 3; k++) normal[3 * many + k] /= l;
      }
      mids.set(key, many);
      return many++;
    };
    for (let t = 0; t < tris.length; t += 3) {
      const c = [tris[t], tris[t + 1], tris[t + 2]], m = [split(c[0], c[1]), split(c[1], c[2]), split(c[2], c[0])], n = m.filter((v) => v >= 0).length;
      if (n === 0) next.push(...c);
      else if (n === 3) next.push(c[0], m[0], m[2], m[0], c[1], m[1], m[2], m[1], c[2], m[0], m[1], m[2]);
      else {
        // turn it so that the split edge is the first one, or the whole edge the last
        const r = n === 1 ? m.findIndex((v) => v >= 0) : (m.findIndex((v) => v < 0) + 1) % 3, a = c[r], b = c[(r + 1) % 3], e = c[(r + 2) % 3], p = m[r], q = m[(r + 1) % 3];
        if (n === 1) next.push(a, p, e, p, b, e);
        else next.push(p, b, q, a, p, q, a, q, e);
      }
    }
    tris = next;
    if (many === before) break;
  }
  for (const { n, size, list } of data) g.setAttribute(n, new THREE.BufferAttribute(new Float32Array(list), size));
  g.setIndex(new THREE.BufferAttribute(new Uint32Array(tris), 1));
}

interface Part {
  g: THREE.BufferGeometry;
  /** Where each corner is on the straight car, in the car's coordinates, its direction there, and how the mesh itself has them. */
  at: Float32Array; facing: Float32Array; own: Float32Array; ownFacing: Float32Array;
  /** Car to mesh, without the shift. */
  turn: THREE.Matrix3; size: number;
  /** dent, scrape, crease, bark for the paint (dirt.ts) */
  harm: THREE.BufferAttribute | null;
  box: THREE.Box3;
  /** It is seen from outside: its direction is worked out too, which takes three times as long. */
  seen: boolean;
  order: number;
}

interface Job { part: Part; from: number; near: THREE.Box3 | null; lo: number; hi: number }

export class Dents {
  readonly list: Dent[] = [];
  private readonly parts: Part[] = [];
  private jobs: Job[] = [];
  /** Bent already, but not shown yet: lamps that hang in front of a nose that has gone in would look odd. */
  private bent: { a: THREE.BufferAttribute; from: number; count: number }[] = [];
  private since = 0;
  /** Told when the corners of a mesh have moved, or the paint on them is scratched: its places. */
  changed: ((at: THREE.BufferAttribute) => void) | null = null;
  /** The time the last frame's bending took (ms), for checks. */
  lastMs = 0;

  /** Let this mesh bend. `root` is the car at rest; `order` 0 is bent first. */
  add(mesh: THREE.Mesh, root: THREE.Object3D, paint = false, order = 1, seen = paint): void {
    const g = mesh.geometry, p = g.attributes.position, n = g.attributes.normal, count = p.count;
    const m = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(mesh.matrixWorld), m3 = new THREE.Matrix3().setFromMatrix4(m), v = new THREE.Vector3();
    const at = new Float32Array(count * 3), facing = new Float32Array(count * 3), own = new Float32Array(count * 3), ownFacing = new Float32Array(count * 3), box = new THREE.Box3();
    const flip = new THREE.Matrix3().getNormalMatrix(m);
    for (let i = 0; i < count; i++) {
      v.fromBufferAttribute(p, i).toArray(own, 3 * i);
      box.expandByPoint(v.applyMatrix4(m));
      v.toArray(at, 3 * i);
      if (n) { v.fromBufferAttribute(n, i).toArray(ownFacing, 3 * i); v.applyMatrix3(flip).normalize().toArray(facing, 3 * i); }
    }
    g.setAttribute('position', new THREE.BufferAttribute(own.slice(), 3));
    if (n) g.setAttribute('normal', new THREE.BufferAttribute(ownFacing.slice(), 3));
    const harm = paint ? new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true) : null;
    if (harm) g.setAttribute('aHarm', harm);
    // the bounds hold for the bent car as well: nothing moves further than this
    g.computeBoundingSphere();
    g.boundingSphere!.radius += .35 / m.getMaxScaleOnAxis();
    this.parts.push({ g, at, facing, own, ownFacing, turn: m3.invert(), size: m.getMaxScaleOnAxis(), harm, box, seen, order });
    this.parts.sort((a, b) => a.order - b.order);
  }

  /** The outermost painted metal a push along `dir` through `at` meets, as it is now. Without any, `at` itself. */
  skin(at: THREE.Vector3, dir: THREE.Vector3): THREE.Vector3 {
    let best = Infinity, hit = at;
    for (const { harm, at: a } of this.parts) if (harm) for (let i = 0; i < a.length; i += 3) {
      const x = a[i] - at.x, y = a[i + 1] - at.y, z = a[i + 2] - at.z, along = x * dir.x + y * dir.y + z * dir.z, off = x * x + y * y + z * z - along * along;
      if (off < .03 && along + off * 4 < best) { best = along + off * 4; hit = at.clone().addScaledVector(dir, along); }
    }
    return hit;
  }

  /** Push the metal in. Returns the dent, which may be an older one grown deeper. */
  hit(at: THREE.Vector3, dir: THREE.Vector3, depth: number, wide: number, seed = Math.random() * 50): Dent {
    let near: Dent | null = null, far = this.list.length >= MOST ? Infinity : .2;
    for (const d of this.list) {
      const away = d.at.distanceTo(at) + (1 - d.dir.dot(dir)) * .5;
      if (away < far) { far = away; near = d; }
    }
    if (near) {
      near.depth = Math.min(.5, Math.hypot(near.depth, depth) + .25 * Math.min(near.depth, depth));
      near.wide = Math.max(near.wide, wide);
    } else this.list.push((near = { at: at.clone(), dir: dir.clone().normalize(), depth, wide, seed }));
    const r = (near.wide + .06) * 1.35 + .05, a = near.at, b = a.clone().addScaledVector(near.dir, BEHIND), c = a.clone().addScaledVector(near.dir, -.5);
    this.queue(new THREE.Box3().setFromPoints([a, b, c]).expandByScalar(r));
    return near;
  }

  /** Scratch the paint around `at`, where it faces the thing that did it; `long` metres to and fro along the car. */
  scrape(at: THREE.Vector3, dir: THREE.Vector3, amount: number, wide: number, long: number, bark = 0): void {
    for (const p of this.parts) {
      if (!p.harm) continue;
      const a = p.at, f = p.facing, to = p.harm.array as Uint8Array;
      let lo = -1, hi = -1;
      for (let i = 0, j = 1; i < a.length; i += 3, j += 4) {
        const x = (a[i] - at.x) / long, y = (a[i + 1] - at.y) / wide, z = (a[i + 2] - at.z) / Math.max(wide, .2), r = x * x + y * y + z * z;
        if (r >= 1) continue;
        const face = smooth(-.1, .75, -(f[i] * dir.x + f[i + 1] * dir.y + f[i + 2] * dir.z));
        if (!face) continue;
        const add = amount * face * (1 - r) ** .7;
        to[j] = Math.round(Math.min(255, to[j] + (255 - to[j]) * add));
        to[j + 2] = Math.round(Math.max(to[j + 2], 255 * bark * add));
        if (lo < 0) lo = j - 1;
        hi = j + 3;
      }
      if (lo >= 0) { p.harm.addUpdateRange(lo, hi - lo); p.harm.needsUpdate = true; this.changed?.(p.g.attributes.position as THREE.BufferAttribute); }
    }
  }

  repair(): void {
    this.list.length = 0;
    for (const p of this.parts) if (p.harm) { (p.harm.array as Uint8Array).fill(0); p.harm.addUpdateRange(0, p.harm.array.length); p.harm.needsUpdate = true; }
    this.queue(null);
    this.step(Infinity);
  }

  private queue(near: THREE.Box3 | null): void {
    // a part still waiting is bent once, for both hits
    for (const part of this.parts) {
      if (near && !part.box.intersectsBox(near)) continue;
      const had = this.jobs.find((j) => j.part === part);
      if (had) { had.near = had.near && near ? had.near.union(near) : null; had.from = 0; } else this.jobs.push({ part, from: 0, near: near?.clone() ?? null, lo: Infinity, hi: -1 });
    }
  }

  get busy(): boolean { return this.jobs.length > 0; }

  /** Once per frame. Spreads the work of a crash over a few frames. */
  step(budget = BUDGET): void {
    if (!this.jobs.length) return;
    const start = performance.now(), { list } = this, e = SHAPE.sheet.slope;
    while (this.jobs.length) {
      const job = this.jobs[0], { part, near } = job, { at, facing, own, ownFacing, turn, size } = part, m = turn.elements, count = at.length / 3;
      const pos = part.g.attributes.position.array as Float32Array, nor = part.g.attributes.normal?.array as Float32Array | undefined, harm = part.harm?.array as Uint8Array | undefined;
      let i = job.from;
      for (; i < count; i++) {
        if ((i & 127) === 127 && performance.now() - start > budget) break;
        const k = 3 * i, x = at[k], y = at[k + 1], z = at[k + 2];
        if (near && (x < near.min.x || x > near.max.x || y < near.min.y || y > near.max.y || z < near.min.z || z > near.max.z)) continue;
        job.lo = Math.min(job.lo, i);
        job.hi = i;
        let d = bend(list, x, y, z);
        const dx = d.x, dy = d.y, dz = d.z, far = Math.sqrt(dx * dx + dy * dy + dz * dz);
        pos[k] = own[k] + m[0] * dx + m[3] * dy + m[6] * dz;
        pos[k + 1] = own[k + 1] + m[1] * dx + m[4] * dy + m[7] * dz;
        pos[k + 2] = own[k + 2] + m[2] * dx + m[5] * dy + m[8] * dz;
        let turned = 0;
        if (nor && part.seen) {
          if (far < 1e-4) { nor[k] = ownFacing[k]; nor[k + 1] = ownFacing[k + 1]; nor[k + 2] = ownFacing[k + 2]; } else {
            // two short steps along the surface show how it lies now
            const nx = facing[k], ny = facing[k + 1], nz = facing[k + 2];
            let ax = 0, ay = nz, az = -ny;
            if (Math.abs(nx) > .8) { ax = -nz; ay = 0; az = nx; }
            const l = Math.hypot(ax, ay, az) || 1;
            ax /= l; ay /= l; az /= l;
            const bx = ny * az - nz * ay, by = nz * ax - nx * az, bz = nx * ay - ny * ax;
            d = bend(list, x + ax * e, y + ay * e, z + az * e);
            const ux = ax + (d.x - dx) / e, uy = ay + (d.y - dy) / e, uz = az + (d.z - dz) / e;
            d = bend(list, x + bx * e, y + by * e, z + bz * e);
            const wx = bx + (d.x - dx) / e, wy = by + (d.y - dy) / e, wz = bz + (d.z - dz) / e;
            let qx = uy * wz - uz * wy, qy = uz * wx - ux * wz, qz = ux * wy - uy * wx;
            const q = Math.hypot(qx, qy, qz) || 1;
            qx /= q; qy /= q; qz /= q;
            turned = 1 - (qx * nx + qy * ny + qz * nz);
            // the mesh is only scaled and turned against the car, so directions go over like distances
            nor[k] = (m[0] * qx + m[3] * qy + m[6] * qz) * size;
            nor[k + 1] = (m[1] * qx + m[4] * qy + m[7] * qz) * size;
            nor[k + 2] = (m[2] * qx + m[5] * qy + m[8] * qz) * size;
          }
        }
        if (harm) {
          harm[4 * i] = Math.round(255 * sat(far / .12));
          harm[4 * i + 2] = Math.round(255 * sat(turned * 1.6));
        }
      }
      job.from = i;
      if (i < count) break;
      this.jobs.shift();
      if (job.hi >= 0) for (const a of [part.g.attributes.position, part.g.attributes.normal, part.harm]) if (a) {
        if (!this.bent.length) this.since = start;
        this.bent.push({ a: a as THREE.BufferAttribute, from: job.lo * a.itemSize, count: (job.hi - job.lo + 1) * a.itemSize });
      }
      if (performance.now() - start > budget) break;
    }
    if (!this.jobs.length || start - this.since > PATIENCE) this.show();
    this.lastMs = performance.now() - start;
  }

  /** Hand what has been bent to the graphics card, all parts in the same frame. */
  private show(): void {
    for (const { a, from, count } of this.bent) {
      a.addUpdateRange(from, count);
      a.needsUpdate = true;
      this.changed?.(a);
    }
    this.bent.length = 0;
  }

  /** Dent and mend it once behind the boot screen: code that has never run is slow, and the first crash would stutter. */
  rehearse(): void {
    for (const [x, z] of [[1, 0], [0, 1]]) {
      const dir = new THREE.Vector3(-x, 0, -z), at = this.skin(new THREE.Vector3(1.9 * x, .6, .9 * z), dir);
      this.hit(at, dir, .05, .3, 1);
      this.scrape(at, dir, .5, .4, .5);
      this.step(Infinity);
    }
    this.repair();
  }
}
