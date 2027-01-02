// The glass of the lamps. Each breaks on its own and never twice alike: cracks run from the place of the hit, harder hits
// knock pieces out, and in the end only shards along the rim are left. The pieces are cut out of the lamp's own triangles,
// so they keep its ribs, its colour and its material.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Lamp } from '../game/events';
import { ON_CHANGE } from '../look/buffers';
import { uniform } from '../look/shared';
import { mulberry32 } from '../world/relief';
import { Cutout } from './cutout';
import { onShape, SHAPE, type CarShape } from './shape';

export const LAMPS: readonly Lamp[] = ['frontLeft', 'frontRight', 'rearLeft', 'rearRight', 'extraLeftTop', 'extraRightTop', 'extraLeftLow', 'extraRightLow', 'fogLeft', 'fogRight'];

export type LampStage = 'whole' | 'cracked' | 'holed' | 'dead';
export interface LampState {
  stage: LampStage;
  /** How much of its light still comes out, 1 .. 0. */
  glow: number;
  /** How far the broken glass strews it, 0 .. 1: the beam gets wider, patchy and streaked. */
  scatter: number;
  /** 0..1, its own for every break: where the patches and streaks lie. */
  seed: number;
}

const four = () => uniform(new THREE.Vector4(1, 0, 0, 0));
/** The same for shaders, as (glow, scatter, seed, 0). `extra`: the four round driving lamps together. */
export const lampGlassU = { left: four(), right: four(), extra: four() };

/** Which lamp a triangle belongs to, by its corners in the car's own coordinates. `loose`: the mesh has other parts than lamp glass as well. */
function lampAt(p: readonly THREE.Vector3[], loose: boolean): Lamp | null {
  const z = (p[0].z + p[1].z + p[2].z) / 3, y = (p[0].y + p[1].y + p[2].y) / 3, left = z < 0;
  if (!loose) return SHAPE.lampAt(p[0].x, y, z);
  if (p.every((v) => v.x > 2.055 && BOWLS.some(([cy, cz]) => Math.hypot(v.y - cy, v.z - cz) < .0708))) return y > .485 ? (left ? 'extraLeftTop' : 'extraRightTop') : left ? 'extraLeftLow' : 'extraRightLow';
  if (p.every((v) => Math.abs(v.x - 1.932) < .006 && Math.abs(Math.abs(v.z) - .51) < .083 && Math.abs(v.y - .365) < .037)) return left ? 'fogLeft' : 'fogRight';
  return null;
}

export interface Break { at: THREE.Vector3; harm: number; seed: number }
type Flat = readonly [z: number, y: number];
/** A piece of glass between two cracks and two arcs, in the plane across the car. */
export interface Piece { corners: Flat[]; mid: Flat; tilt: THREE.Vector3; back: number; /** Which of its sides show as a crack. */ open: boolean[] }
/** The four round lamps in front: a bowl behind the glass, seen once there is a hole in it. Middle (m) and where its rim is. */
const RIM = 2.05;
let BOWLS: CarShape['bowls'];
onShape((s) => { BOWLS = s.bowls; });
const isBack = (v: THREE.Vector3) => v.x > RIM - .012 && v.x <= RIM + .006 && BOWLS.some(([y, z]) => Math.hypot(v.y - y, v.z - z) < .0708);

interface Corner { v: THREE.Vector3; w: readonly [number, number, number] }

/** How a lamp of this outline breaks: the pieces that are left. */
export function pieces({ at, harm, seed }: Break, box: THREE.Box3): Piece[] {
  const r = mulberry32(seed), count = 6 + Math.round(3 * r() + 3 * harm), turn = r() * 6.283, size = box.getSize(new THREE.Vector3()), wide = Math.hypot(size.z, size.y), out: Piece[] = [];
  const angles = Array.from({ length: count }, (_, i) => turn + (i + (r() - .5) * .75) / count * 6.283);
  // arcs at odd distances, each crack crossing them where it likes
  const rings = [0, .05 + .03 * r(), .12 + .05 * r(), .22 + .07 * r(), .36 + .1 * r(), .55 + .1 * r(), 1.3].map((e) => e * wide), last = rings.length - 1;
  const net = angles.map((a) => rings.map((d, k): Flat => { const b = a + (k ? (r() - .5) * .24 : 0), l = d * (k && k < last ? .82 + .36 * r() : 1); return [at.z + Math.cos(b) * l, at.y + Math.sin(b) * l]; }));
  const mid = box.getCenter(new THREE.Vector3()), side = angles.map(() => .7 + .6 * r()), hole = harm < .4 ? 0 : wide * (.07 + .35 * (harm - .4));
  // an arc only joins two cracks here and there
  const arcs = angles.map(() => rings.map((_, k) => r() < (k < 2 ? .8 : .22 + .4 * harm)));
  for (let i = 0; i < count; i++) {
    const a = net[i], b = net[(i + 1) % count];
    for (let k = 0; k + 1 < rings.length; k++) {
      const go = r(), corners = k ? [a[k], a[k + 1], b[k + 1], b[k]] : [a[0], a[1], b[1]];
      const z = corners.reduce((s, c) => s + THREE.MathUtils.clamp(c[0], box.min.z, box.max.z), 0) / corners.length, y = corners.reduce((s, c) => s + THREE.MathUtils.clamp(c[1], box.min.y, box.max.y), 0) / corners.length;
      const tilt = new THREE.Vector3(0, r() - .5, r() - .5).multiplyScalar(.03 + .4 * harm), back = r() * .0035 * harm, far = Math.hypot(z - at.z, y - at.y), rim = Math.max(Math.abs(z - mid.z) / size.z, Math.abs(y - mid.y) / size.y) * 2;
      if (harm >= .4 && far < hole * side[i]) continue;
      // a lamp that took a full blow keeps little more than its rim
      if (harm >= .8 ? go > (rim > .6 ? .62 : .1) : harm >= .4 && go < .25 * (harm - .2)) continue;
      // the middle of the corners themselves: surely inside, for the cut
      out.push({ corners, mid: [corners.reduce((s, c) => s + c[0], 0) / corners.length, corners.reduce((s, c) => s + c[1], 0) / corners.length], tilt, back, open: k ? [true, arcs[i][k + 1], true, arcs[i][k]] : [true, arcs[i][1], true] });
    }
  }
  return out;
}

const stageOf = (harm: number): LampStage => harm <= 0 ? 'whole' : harm < .4 ? 'cracked' : harm < .8 ? 'holed' : 'dead';

/** One mesh with lamp glass in it, and the mesh that shows its broken pieces. */
class Source {
  readonly shards: THREE.Mesh;
  readonly lamps: Lamp[];
  readonly box = new Map<Lamp, THREE.Box3>();
  private readonly cut: Cutout;
  private readonly place: THREE.Matrix4;
  private readonly lists: { name: string; from: THREE.BufferAttribute; to: THREE.BufferAttribute }[];
  private readonly room: number;
  /** Opaque glass shows its cracks as thin dark gaps. */
  private readonly gap: number;
  /** Where in the buffers the next corner goes; every lamp has a part of its own. */
  private used = 0;

  constructor(private readonly mesh: THREE.Mesh, loose: boolean) {
    mesh.updateWorldMatrix(true, false);
    this.place = mesh.matrixWorld.clone();
    this.gap = loose ? .0005 : 0;
    this.cut = Cutout.of(mesh.geometry);
    const p = [0, 1, 2].map(() => new THREE.Vector3());
    const whose = Array.from({ length: this.cut.triangles }, (_, t) => {
      const lamp = lampAt(this.corners(t, p), loose);
      if (lamp) {
        const box = this.box.get(lamp) ?? new THREE.Box3();
        p.forEach((v) => box.expandByPoint(v));
        this.box.set(lamp, box);
      }
      return lamp;
    });
    this.lamps = [...this.box.keys()];
    for (const l of this.lamps) this.cut.mark(`lamp:${l}`, (_a, _b, _c, t) => whose[t] === l);
    if (loose) this.cut.mark('lamp-backs', (_a, _b, _c, t) => !whose[t] && this.corners(t, p).every(isBack));
    // cutting makes up to four triangles out of one
    this.room = Math.max(3000, 12 * Math.ceil(whose.filter((l) => l).length / this.lamps.length));
    const g = new THREE.BufferGeometry();
    this.lists = Object.entries(mesh.geometry.attributes).map(([name, from]) => {
      const to = new THREE.BufferAttribute(new Float32Array(this.room * this.lamps.length * from.itemSize), from.itemSize).setUsage(ON_CHANGE);
      g.setAttribute(name, to);
      return { name, from: from as THREE.BufferAttribute, to };
    });
    g.setDrawRange(0, 0);
    this.shards = new THREE.Mesh(g);
    // whatever the lamp is given to shine with, its pieces shine with too
    Object.defineProperty(this.shards, 'material', { get: () => mesh.material, set: () => {} });
    this.shards.name = `shards-${mesh.name}`;
    this.shards.renderOrder = mesh.renderOrder;
    this.shards.receiveShadow = mesh.receiveShadow;
    this.shards.frustumCulled = false;
    this.shards.visible = false;
  }

  private corners(t: number, to: THREE.Vector3[]): THREE.Vector3[] {
    const at = this.mesh.geometry.getAttribute('position');
    return to.map((v, k) => v.fromBufferAttribute(at, this.cut.whole[3 * t + k]).applyMatrix4(this.place));
  }

  bare(on: boolean): void { this.cut.hide('lamp-backs', on); }

  /** Replace the lamp's glass by what `left` cuts out of it, null = whole again. `edge` is told of every crack. */
  set(lamp: Lamp, left: Piece[] | null, edge: (a: THREE.Vector3, b: THREE.Vector3, mid: Flat, n: THREE.Vector3) => void): void {
    const from = this.lamps.indexOf(lamp) * this.room;
    this.cut.hide(`lamp:${lamp}`, !!left);
    this.used = from;
    if (left) this.fill(lamp, left, edge);
    // what is left of its part are triangles without a size
    for (const { name, to } of this.lists) {
      if (name === 'position') (to.array as Float32Array).fill(0, this.used * 3, (from + this.room) * 3);
      to.addUpdateRange(from * to.itemSize, this.room * to.itemSize);
      to.needsUpdate = true;
    }
  }

  private fill(lamp: Lamp, left: Piece[], edge: (a: THREE.Vector3, b: THREE.Vector3, mid: Flat, n: THREE.Vector3) => void): void {
    const own = this.cut.take(`lamp:${lamp}`), p = [0, 1, 2].map(() => new THREE.Vector3()), n = new THREE.Vector3(), e = new THREE.Vector3(), at = this.mesh.geometry.getAttribute('position');
    // attributes may have been replaced since (dents.ts)
    for (const l of this.lists) l.from = this.mesh.geometry.getAttribute(l.name) as THREE.BufferAttribute;
    for (let t = 0; t < own.length; t += 3) {
      const ids = [own[t], own[t + 1], own[t + 2]];
      p.forEach((v, k) => v.fromBufferAttribute(at, ids[k]).applyMatrix4(this.place));
      n.subVectors(p[1], p[0]).cross(e.subVectors(p[2], p[0])).normalize();
      if (n.x * p[0].x < 0) n.negate();
      const zs = p.map((v) => v.z), ys = p.map((v) => v.y), z0 = Math.min(...zs), z1 = Math.max(...zs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      for (const piece of left) {
        const c = piece.corners, side = (k: number) => [c[k], c[(k + 1) % c.length]] as const;
        if (c.every((q) => q[0] < z0) || c.every((q) => q[0] > z1) || c.every((q) => q[1] < y0) || c.every((q) => q[1] > y1)) continue;
        let poly: Corner[] = p.map((v, k) => ({ v: v.clone(), w: [+(k === 0), +(k === 1), +(k === 2)] as const }));
        for (let s = 0; s < c.length && poly.length > 2; s++) poly = clip(poly, ...side(s), piece.mid, this.gap);
        if (poly.length < 3) continue;
        for (const q of poly) q.v.x -= Math.sign(q.v.x) * piece.back;
        for (let k = 1; k + 1 < poly.length; k++) this.triangle(ids, [poly[0], poly[k], poly[k + 1]], piece);
        poly.forEach((a, k) => {
          const b = poly[(k + 1) % poly.length];
          if (c.some((_, s) => piece.open[s] && off(a.v, ...side(s)) < this.gap + 2e-5 && off(b.v, ...side(s)) < this.gap + 2e-5)) edge(a.v, b.v, piece.mid, n);
        });
      }
    }
  }

  private triangle(ids: number[], of: Corner[], piece: Piece): void {
    if (this.used % this.room > this.room - 4) return;
    const n = new THREE.Vector3();
    for (const { v, w } of of) {
      const i = this.used++;
      for (const { name, from, to } of this.lists) {
        if (name === 'position') to.setXYZ(i, v.x, v.y, v.z);
        else if (name === 'normal') {
          n.set(0, 0, 0);
          w.forEach((f, k) => { n.x += f * from.getX(ids[k]); n.y += f * from.getY(ids[k]); n.z += f * from.getZ(ids[k]); });
          n.normalize().add(piece.tilt).normalize();
          to.setXYZ(i, n.x, n.y, n.z);
        } else for (let d = 0; d < from.itemSize; d++) to.setComponent(i, d, w[0] * from.getComponent(ids[0], d) + w[1] * from.getComponent(ids[1], d) + w[2] * from.getComponent(ids[2], d));
      }
    }
  }

  show(on: boolean): void {
    this.shards.visible = on;
    this.shards.geometry.setDrawRange(0, on ? this.room * this.lamps.length : 0);
  }
}

/** Distance from the line through two corners, across the car. */
const off = (v: THREE.Vector3, a: Flat, b: Flat) => Math.abs((b[0] - a[0]) * (v.y - a[1]) - (b[1] - a[1]) * (v.z - a[0])) / (Math.hypot(b[0] - a[0], b[1] - a[1]) || 1);

/** What of `poly` lies on the same side of a-b as `mid`, and at least `gap` away from it. */
function clip(poly: Corner[], a: Flat, b: Flat, mid: Flat, gap: number): Corner[] {
  const dz = b[0] - a[0], dy = b[1] - a[1], cross = (z: number, y: number) => dz * (y - a[1]) - dy * (z - a[0]), way = Math.sign(cross(...mid)) || 1, keep = gap * Math.hypot(dz, dy), out: Corner[] = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length], dp = way * cross(p.v.z, p.v.y) - keep, dq = way * cross(q.v.z, q.v.y) - keep;
    if (dp >= 0) out.push({ v: p.v.clone(), w: p.w });
    if ((dp > 0 && dq < 0) || (dp < 0 && dq > 0)) {
      const t = dp / (dp - dq);
      out.push({ v: p.v.clone().lerp(q.v, t), w: [p.w[0] + (q.w[0] - p.w[0]) * t, p.w[1] + (q.w[1] - p.w[1]) * t, p.w[2] + (q.w[2] - p.w[2]) * t] });
    }
  });
  return out;
}

/** Corners of crack edges per lamp. */
const EDGES = 6 * 500;

/** The mirrors of the extra lamps, each with its bulb. */
function bowls(): THREE.Mesh | null {
  if (!BOWLS.length) return null;
  const profile = [[.001, 0], [.014, .002], [.032, .012], [.05, .028], [.064, .046]].map(([r, x]) => new THREE.Vector2(r, x)), parts: THREE.BufferGeometry[] = [];
  for (const [y, z] of BOWLS) {
    // both turn round y at first, and then point ahead
    parts.push(new THREE.LatheGeometry(profile, 20).rotateZ(-Math.PI / 2).translate(RIM - .046, y, z));
    parts.push(new THREE.SphereGeometry(.009, 8, 6).scale(1.9, 1, 1).translate(RIM - .03, y, z));
  }
  // the yellow ones have a flat back, closer to the glass
  for (const z of [-.51, .51]) parts.push(new THREE.PlaneGeometry(.136, .056).rotateY(Math.PI / 2).translate(1.9125, .366, z), new THREE.SphereGeometry(.006, 8, 6).scale(1, 1, 2.6).translate(1.917, .366, z));
  const m = new THREE.Mesh(mergeGeometries(parts), new THREE.MeshStandardNodeMaterial({ color: '#b9bcc0', metalness: .9, roughness: .32, side: THREE.DoubleSide }));
  m.name = 'lamp-bowls';
  m.visible = false;
  return m;
}

export class LampGlass {
  /** The pieces of all broken lamps and the bright edges of their cracks. In the car's own coordinates. */
  readonly group = new THREE.Group();
  private readonly sources: Source[];
  private readonly edges: THREE.Mesh;
  private readonly bowls = bowls();
  /** Lamps whose pieces have to be cut anew. */
  private readonly stale = new Set<Lamp>();
  private readonly broken = new Map<Lamp, Break>();
  private readonly states = new Map<Lamp, LampState>();

  /** `meshes`: all that have lamp glass in them, standing in the car's own coordinates. `look`: the material of broken edges (glazing.ts). */
  constructor(meshes: THREE.Mesh[], look: THREE.Material) {
    this.sources = meshes.map((m) => new Source(m, !/glass/.test((m.material as THREE.Material).name)));
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['aRight', 3], ['aUp', 3], ['aCrumb', 1]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(EDGES * LAMPS.length * size), size).setUsage(ON_CHANGE));
    g.setDrawRange(0, 0);
    this.edges = new THREE.Mesh(g, look);
    this.edges.name = 'lamp-cracks';
    this.edges.renderOrder = 4.5;
    this.edges.frustumCulled = false;
    this.edges.visible = false;
    this.group.name = 'lamp-shards';
    this.group.add(...this.sources.map((s) => s.shards), this.edges, ...(this.bowls ? [this.bowls] : []));
  }

  /** A hit at `at` (car coordinates at rest). Hits add up. */
  hit(lamp: Lamp, at: THREE.Vector3, force: number): LampStage {
    const was = this.broken.get(lamp), box = this.sources.find((s) => s.box.has(lamp))?.box.get(lamp);
    if (!box) return 'whole';
    if (was) was.harm = Math.min(1, was.harm + .7 * force);
    else {
      // somewhere on the glass, near where the blow came from
      const r = mulberry32(Math.floor(Math.abs(at.x * 7919 + at.y * 104729 + at.z * 1299709)) + LAMPS.indexOf(lamp) * 977), p = at.clone(), room = box.getSize(new THREE.Vector3());
      p.y = THREE.MathUtils.clamp(p.y + (r() - .5) * room.y * .7, box.min.y + room.y * .22, box.max.y - room.y * .22);
      p.z = THREE.MathUtils.clamp(p.z + (r() - .5) * room.z * .6, box.min.z + room.z * .2, box.max.z - room.z * .2);
      this.broken.set(lamp, { at: p, harm: Math.min(1, Math.max(.1, force)), seed: 1 + Math.floor(r() * 1e9) });
    }
    this.states.delete(lamp);
    this.later(lamp);
    return this.state(lamp).stage;
  }

  state(lamp: Lamp): LampState {
    const known = this.states.get(lamp); // asked for every frame
    if (known) return known;
    const b = this.broken.get(lamp), harm = b?.harm ?? 0, stage = stageOf(harm), state: LampState = { stage, glow: stage === 'dead' ? 0 : 1 - .8 * harm, scatter: stage === 'dead' ? 1 : Math.min(1, harm * 1.3), seed: b ? b.seed / 1e9 : 0 };
    this.states.set(lamp, state);
    return state;
  }

  /** One blow may hit a lamp more than once, and dent the metal round it: its glass is cut once, when all of that is done, and where many break at once one lamp a frame (`step`). */
  private later(lamp: Lamp): void {
    if (!this.stale.size) queueMicrotask(() => this.settle(false, 1));
    this.stale.add(lamp);
  }

  /** Once a frame. */
  step(): void { this.settle(false, 1); }

  /** Cut the glass of broken lamps anew, from where their corners are now. `all`: dents have moved them; `most`: how many now, the others follow in `step`. */
  settle(all = false, most = Infinity): void {
    if (all) for (const l of this.broken.keys()) this.stale.add(l);
    if (!this.stale.size) return;
    const g = this.edges.geometry, list = (name: string) => g.getAttribute(name) as THREE.BufferAttribute, pos = list('position'), normal = list('normal'), uv = list('uv'), crumb = list('aCrumb'), lists = [pos, normal, uv, crumb];
    const along = new THREE.Vector3(), into = new THREE.Vector3(), v = new THREE.Vector3(), glint = mulberry32(3);
    for (const lamp of this.stale) {
      if (most-- <= 0) break;
      this.stale.delete(lamp);
      const b = this.broken.get(lamp), from = LAMPS.indexOf(lamp) * EDGES;
      let used = from;
      for (const s of this.sources) if (s.box.has(lamp)) s.set(lamp, b ? pieces(b, s.box.get(lamp)!) : null, (a, c, mid, n) => {
        if (used + 6 > from + EDGES || along.subVectors(c, a).lengthSq() < 1e-8) return;
        into.crossVectors(n, along).normalize();
        if (into.dot(v.set(a.x, mid[1], mid[0]).sub(a)) < 0) into.negate();
        const thick = .0002 + .0005 * glint(), bright = .12 + .6 * glint() ** 2;
        for (const [q, l] of [[a, 0], [c, 0], [c, 1], [a, 0], [c, 1], [a, 1]] as const) {
          v.copy(q).addScaledVector(into, l * thick).addScaledVector(n, .0012);
          pos.setXYZ(used, v.x, v.y, v.z);
          normal.setXYZ(used, n.x, n.y, n.z);
          uv.setXY(used, 9, 9);
          crumb.setX(used++, bright);
        }
      });
      (pos.array as Float32Array).fill(0, used * 3, (from + EDGES) * 3);
      for (const a of lists) a.addUpdateRange(from * a.itemSize, EDGES * a.itemSize);
    }
    for (const a of lists) a.needsUpdate = true;
    for (const s of this.sources) {
      s.show(s.lamps.some((l) => this.broken.has(l)));
      if (this.bowls && s.box.has('extraLeftTop')) s.bare((this.bowls.visible = s.lamps.some((l) => (this.broken.get(l)?.harm ?? 0) >= .4)));
    }
    this.edges.visible = this.broken.size > 0;
    g.setDrawRange(0, this.edges.visible ? EDGES * LAMPS.length : 0);
    const put = (u: { value: THREE.Vector4 }, all: Lamp[]) => {
      const s = all.map((l) => this.state(l)), mean = (f: (e: LampState) => number) => s.reduce((n, e) => n + f(e), 0) / s.length;
      u.value.set(mean((e) => e.glow), mean((e) => e.scatter), mean((e) => e.seed), 0);
    };
    put(lampGlassU.left, ['frontLeft']);
    put(lampGlassU.right, ['frontRight']);
    put(lampGlassU.extra, ['extraLeftTop', 'extraRightTop', 'extraLeftLow', 'extraRightLow']);
  }

  reset(): void {
    for (const l of this.broken.keys()) this.stale.add(l);
    this.broken.clear();
    this.states.clear();
    this.settle();
  }
}
