// A car has half a million triangles, and they were drawn twice: in the picture, where most are smaller than a pixel, and
// in its shadow, whose map knows nothing finer than half a centimetre. Here every mesh gets shorter lists of triangles over
// the same corners (slimmer.ts, made in a worker), one for the shadow and one or more for the picture. Dents, dirt, bones
// and hinges move corners and meshes, so they move these too; only what has just been bent is drawn whole until a new list
// is there. Which list is used is decided for each mesh in each pass, from how many pixels its error would cover.
//
// From the chase camera much of a closed car cannot be seen at all: its engine, most of the underside, what lies between
// two sheets. Which triangles that are was found out beforehand, from all sides (tools/convert/carSight.mjs).
import * as THREE from 'three/webgpu';
import { uniform } from '../look/shared';
import { get, publicUrl } from '../data';
import { Cutout } from './cutout';
import type { Level, Packed, Packing, Slimmed } from './slimmer';

/** Most pixels the surface may be off where the car is nearest to the camera, and how far that is from its middle (m). */
const OFF = .65, ROUND = 1.2;
/** How long a mesh has to lie still before its lists are made anew (ms). */
const QUIET = 250;
/** How far the surface may be off in a shadow (m): a texel of the car's own map is twice as wide. */
const SHADOW = .003;
/** Room for the shorter lists, as shares of the whole one. A list that needs more is hardly worth it. */
const ROOMS = { shadow: .5, picture: .85 };
/** The car's triangles that can be seen from outside were looked for down to this far below the horizon (sine), and it is so high (m). */
const DOWN = .08, ROOF = 1.45;

/** Skin, which mirrors the sky, shows a bent normal sooner than what lies behind glass, under the floor or in the arches. */
const SKIN = /^(carcass_2108R|carcass_2|outer|chrome|badges|stickers|Paint\d|lights|frontlights|rearlights)$/, CLEAR = /glass|scratches|dirt|cracks|glow|bowls|shards|mirror/i;
/** Thin sheets over the paint. */
const STICKERS = /^(stickers|badges)$/;
/** What corners carry besides their place, and how much a change of it counts. The rest follows from the place. */
const MORE: [RegExp, number | readonly number[]][] = [[/^uv\d?$/, .5], [/^aLight$/, [.3, .3, .3, 8]], [/^aHarm$/, .5]];

/** 1 = the own car is so far away that the round edges of its cabin (cabin.ts) are finer than a pixel. They know their triangle and would be wrong on a longer one. */
export const plainEdges = uniform(0);

/** Triangles in all, what shape they had (`shapeOf`), and one bit for each that can be seen. Meshes of which nearly all can be seen are missing. */
export interface Hidden {
  [mesh: string]: { n: number; shape: number; seen: string };
}

/** A number for the shape of a mesh, to a fifth of a millimetre: where its corners are, and which of them make triangles. */
export function shapeOf(at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, whole: Uint32Array, scale: number): number {
  let h = 2166136261;
  const k = scale * 5000;
  for (let i = 0; i < at.count; i++) { h = Math.imul(h ^ Math.round(at.getX(i) * k), 16777619); h = Math.imul(h ^ Math.round(at.getY(i) * k), 16777619); h = Math.imul(h ^ Math.round(at.getZ(i) * k), 16777619); }
  for (let i = 0; i < whole.length; i++) h = Math.imul(h ^ whole[i], 16777619);
  return h >>> 0;
}

/** One byte per triangle, 1 = can be seen; null if the list was made for another mesh, or before this one was changed: then all of it is drawn. */
export function sighted(of: Hidden[string] | undefined, triangles: number, shape: number): Uint8Array | null {
  if (!of || of.n !== triangles || of.shape !== shape) return null;
  const bits = atob(of.seen);
  return Uint8Array.from({ length: triangles }, (_, t) => (bits.charCodeAt(t >> 3) >> (t & 7)) & 1);
}

export async function loadSight(id: string): Promise<Hidden> {
  return (await (await get(publicUrl(`assets/cars/${id}.sight.json`))).json() as { meshes: Hidden }).meshes;
}

interface Part {
  mesh: THREE.Mesh; cut: Cutout;
  /** How far its surface may be off in each list for the picture (m). */
  errors: readonly number[];
  dressed: boolean; casts: boolean;
  /** Its lists are there, or on their way. */
  has: boolean; asked: boolean;
  /** They are those of a closed car: what cannot be seen is left out. */
  closed: boolean;
  /** See `shapeOf`; as it was before the first dent. */
  shape: number;
  version: number; since: number;
}

/** One worker for all cars, one mesh at a time: taking a mesh apart costs the game a little as well. */
const waiting: { order: () => Packing | null; done: (lists: Slimmed[]) => void }[] = [];
let worker: Worker | null = null, busy: ((lists: Slimmed[]) => void) | null = null, lame = typeof Worker === 'undefined';
function next(): void {
  if (busy || lame) return;
  for (let job = waiting.shift(); job; job = waiting.shift()) {
    const o = job.order();
    if (!o) continue;
    if (!worker) {
      worker = new Worker(new URL('./slimWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }: MessageEvent<Slimmed[]>) => { const done = busy; busy = null; done?.(data); setTimeout(next); };
      worker.onerror = () => { lame = true; waiting.length = 0; };
    }
    busy = job.done;
    worker.postMessage(o, [...new Set([o.place.array.buffer, o.index.buffer, o.marks.buffer, ...o.kinds.map((k) => k.array.buffer), ...(o.lock ? [o.lock.buffer] : []), ...(o.below ? [o.below.buffer] : [])])] as Transferable[]);
    return;
  }
}

/** A copy of the numbers of one kind. */
function packed(a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Packed {
  const between = (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? a as THREE.InterleavedBufferAttribute : null, array = (between ? between.data.array : a.array) as Packed['array'];
  const most = array instanceof Float32Array ? 1 : 2 ** (8 * array.BYTES_PER_ELEMENT - (array instanceof Int8Array || array instanceof Int16Array || array instanceof Int32Array ? 1 : 0)) - 1;
  return { array: array.slice(), size: a.itemSize, stride: between ? between.data.stride : a.itemSize, offset: between?.offset ?? 0, unit: a.normalized ? 1 / most : 1 };
}

export interface SlimOptions {
  /** How far the surface may be off in the picture (m), the finest first. */
  errors: readonly number[];
  /** What can be seen from outside, and whether the car is shut. */
  sight?: Promise<Hidden | null>;
  closed?: () => boolean;
  /** The cabin has round edges, see `plainEdges`. */
  dressed?: RegExp;
  shadow?: number;
}

export class Slim {
  private readonly parts: Part[] = [];
  private readonly stickers: THREE.Mesh[] = [];
  private sight: Hidden | null = null;
  private ready = false;
  private gone = false;
  private readonly to = new THREE.Vector3();

  /** Everything is in its place, but nothing of it has been drawn yet. */
  constructor(private readonly root: THREE.Object3D, private readonly o: SlimOptions) {
    const made = new Map<THREE.BufferGeometry, Part>();
    root.traverse((m) => {
      const mesh = m as THREE.Mesh, slot = mesh.isMesh ? (mesh.material as THREE.Material).name : '';
      if (!mesh.isMesh || !mesh.geometry.attributes.normal || Array.isArray(mesh.material) || CLEAR.test(slot + mesh.name) || (mesh.material as THREE.Material).transparent) return;
      if (STICKERS.test(slot)) this.stickers.push(mesh);
      const g = mesh.geometry, whole = (g.index ?? g.attributes.position).count;
      if (whole < 900) return;
      let part = made.get(g);
      if (!part) {
        const cut = Cutout.of(g), rough = STICKERS.test(slot) ? 0 : SKIN.test(slot) ? 1 : 1.5, corners = cut.whole.length;
        part = { mesh, cut, errors: o.errors.map((e) => e * rough), dressed: !!o.dressed?.test(slot), casts: mesh.castShadow, has: false, asked: false, closed: false, shape: o.sight ? shapeOf(g.attributes.position, cut.whole, mesh.matrixWorld.getMaxScaleOnAxis()) : 0, version: 0, since: 0 };
        cut.reserve([mesh.castShadow ? ROOMS.shadow : 0, ...o.errors.map((_, i) => ROOMS.picture / (i + 1))].map((r) => Math.floor(corners * r / 3) * 3));
        made.set(g, part);
        this.parts.push(part);
      }
      const p = part;
      mesh.onBeforeRender = (renderer, scene, camera) => this.pick(p, renderer as unknown as THREE.WebGPURenderer, scene, camera);
    });
    (o.sight ?? Promise.resolve(null)).catch((e) => (console.warn('car sight', e), null)).then((s) => { this.sight = s; this.ready = true; });
  }

  dispose(): void { this.gone = true; this.parts.length = 0; }

  /** The corners of these places have moved, or carry something else. */
  changed(at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): void {
    for (const p of this.parts) if (p.mesh.geometry.attributes.position === at) this.stale(p);
  }

  private stale(p: Part): void {
    p.version++;
    p.has = p.asked = false;
    p.since = performance.now();
  }

  /** Once per frame, before anything is drawn: how the camera sees the car. */
  update(renderer: THREE.WebGPURenderer, camera: THREE.PerspectiveCamera): void {
    camera.updateMatrixWorld();
    plainEdges.value = this.level(renderer, camera) >= 0 ? 1 : 0;
  }

  /** The coarsest list that cannot be told from the whole one through this camera; -1 = none. */
  private level(renderer: THREE.WebGPURenderer, camera: THREE.Camera): number {
    if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return -1;
    const { errors } = this.o, far = this.eye(camera).setY(this.to.y - ROOF / 2).length(), px = renderer.domElement.height / 2 * camera.projectionMatrix.elements[5] / Math.max(far - ROUND, .1);
    for (let i = errors.length - 1; i >= 0; i--) if (errors[i] * px < OFF) return i;
    return -1;
  }

  /** The camera's place in the car's own coordinates. */
  private eye(camera: THREE.Camera): THREE.Vector3 {
    const e = this.root.matrixWorld.elements, c = camera.matrixWorld.elements, x = c[12] - e[12], y = c[13] - e[13], z = c[14] - e[14];
    return this.to.set(x * e[0] + y * e[1] + z * e[2], x * e[4] + y * e[5] + z * e[6], x * e[8] + y * e[9] + z * e[10]);
  }

  /** What was torn off lies somewhere else, maybe at the camera's feet. */
  private near(mesh: THREE.Object3D): boolean {
    let o: THREE.Object3D | null = mesh;
    while (o && o !== this.root) o = o.parent;
    return !!o;
  }

  /** Does the camera look from where the triangles that can be seen were looked for? */
  private above(camera: THREE.Camera): boolean {
    const { x, y, z } = this.eye(camera);
    return y > ROOF - DOWN * Math.hypot(x, z);
  }

  private pick(p: Part, renderer: THREE.WebGPURenderer, scene: THREE.Object3D, camera: THREE.Camera): void {
    const shadow = !!((scene as THREE.Scene).overrideMaterial as unknown as { isShadowPassMaterial?: boolean } | null)?.isShadowPassMaterial, closed = this.o.closed?.() ?? false;
    if (!p.asked && (!p.has || p.closed !== closed)) this.ask(p, closed);
    let list = -1;
    if (p.has && shadow) list = 0;
    else if (p.has && this.near(p.mesh) && (!p.dressed || plainEdges.value > 0) && (!p.closed || (closed && this.above(camera)))) {
      const level = this.level(renderer, camera);
      if (level >= 0) list = level + 1;
    }
    p.cut.draw(list);
  }

  /** The stickers, in the coordinates of this mesh. */
  private over(mesh: THREE.Mesh): Float32Array {
    const out: number[] = [], m = new THREE.Matrix4(), v = new THREE.Vector3();
    for (const s of this.stickers) {
      const { whole } = Cutout.of(s.geometry), at = s.geometry.attributes.position;
      m.copy(mesh.matrixWorld).invert().multiply(s.matrixWorld);
      for (const i of whole) { v.fromBufferAttribute(at, i).applyMatrix4(m); out.push(v.x, v.y, v.z); }
    }
    return Float32Array.from(out);
  }

  private ask(p: Part, closed: boolean): void {
    if (!this.ready || this.gone || lame || performance.now() - p.since < QUIET) return;
    const g = p.mesh.geometry, slot = (p.mesh.material as THREE.Material).name;
    p.asked = true;
    const version = ++p.version;
    waiting.push({
      order: () => {
        if (this.gone || p.version !== version) return null;
        const seen = closed ? sighted(this.sight?.[p.mesh.name], p.cut.triangles, p.shape) : null, weights: number[] = [], kinds: Packed[] = [];
        const normal = SKIN.test(slot) ? .5 : .25, take = (name: string, weight: number | readonly number[]) => {
          const a = g.attributes[name];
          kinds.push(packed(a));
          for (let k = 0; k < a.itemSize; k++) weights.push(typeof weight === 'number' ? weight : weight[k]);
        };
        take('normal', normal);
        for (const name of Object.keys(g.attributes)) for (const [which, weight] of MORE) if (which.test(name)) take(name, weight);
        // a joint bends where corners hang on two bones: those have to stay
        const bones = g.attributes.skinWeight, lock = bones ? Uint8Array.from({ length: bones.count }, (_, i) => +(Math.max(bones.getX(i), bones.getY(i), bones.getZ(i), bones.getW(i)) < .98)) : null;
        const levels: Level[] = [{ error: p.casts ? this.o.shadow ?? SHADOW : 0, bare: true, only: p.casts ? null : new Uint8Array(p.cut.triangles) }, ...p.errors.map((error) => ({ error, bare: false, only: seen }))];
        return { place: packed(g.attributes.position), kinds, scale: p.mesh.matrixWorld.getMaxScaleOnAxis(), index: p.cut.whole.slice(), marks: p.cut.reasons.slice(), weights, lock, below: SKIN.test(slot) && !STICKERS.test(slot) ? this.over(p.mesh) : null, levels };
      },
      done: (lists) => {
        if (this.gone || p.version !== version) return;
        lists.forEach((l, i) => p.cut.offer(i, l.index, l.marks));
        p.closed = closed;
        p.has = true;
        p.asked = false;
      },
    });
    next();
  }
}
