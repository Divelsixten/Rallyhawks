// Shared by the grass and the poppies: tiled instancing, ground lookup, wind and car contact.
//
// A layer is one patch geometry (cells x cells plants) drawn once per tile. The CPU keeps the tiles
// that are in view, in range and actually grow something, nearest first. The vertex shader puts each
// plant on the ground, so a layer costs one draw call and no work for plants nobody can see.
import * as THREE from 'three/webgpu';
import { ON_CHANGE } from '../look/buffers';
import {
  Fn, attribute, cameraPosition, cameraViewMatrix, clamp, cos, cross, dot, float, floor, fract, length, max, mix, normalize, saturate, sign, sin,
  smoothstep, texture, vec2, vec3, vec4,
 varying,
} from 'three/tsl';
import type { PlantQuality } from '../look/quality';
import { U } from '../look/uniforms';
import { breeze, carAxis, carGoing } from './meadow';
import { troddenAt } from './trodden';
import { DEM_RES, HALF_WORLD, HEIGHT_RES, WORLD_SIZE } from './terrain';

export type N = THREE.Node<'float'>;
export type V2 = THREE.Node<'vec2'>;
export type V3 = THREE.Node<'vec3'>;
export type V4 = THREE.Node<'vec4'>;

/** The baked textures every ground plant reads. */
export interface Ground {
  heightTex: THREE.DataTexture;
  /** r road, g signed road distance, b dryness, a poppies. */
  maskTex: THREE.DataTexture;
  detail: THREE.DataTexture;
  /** r, g: terrain normal x, z packed to 0..1. b: metres inside the living soil / 8. a: under trees, 0..1. */
  slopeTex: THREE.DataTexture;
  minY: number;
  maxY: number;
}

/** Direction the steppe wind blows toward (x, z). The swell in `breeze` travels the same way. */
export const WIND = vec2(0.84, 0.54);

// ---------------------------------------------------------------- shader side

/** Piecewise planar interpolation on the exact triangles of the physics surface. */
export function groundHeight(g: Ground, xz: V2): N {
  const size = HEIGHT_RES;
  const f = clamp(xz.div(WORLD_SIZE).add(.5).mul(DEM_RES), 0, DEM_RES - .0001);
  const cell = floor(f);
  const uv = cell.add(.5).div(size);
  const local = f.sub(cell);
  const upper = local.x.add(local.y).greaterThan(1).select(float(1), float(0));
  const read = (at: V2) => {
    const h = texture(g.heightTex, at).level(float(0)) as unknown as V4;
    return h.r.mul(65280 / 65535).add(h.g.mul(255 / 65535));
  };
  const h10 = read(uv.add(vec2(1 / size, 0)));
  const h01 = read(uv.add(vec2(0, 1 / size)));
  const corner = read(uv.add(upper.div(size)));
  const a = mix(local.x, float(1).sub(local.y), upper);
  const b = mix(local.y, float(1).sub(local.x), upper);
  return corner.add(h10.sub(corner).mul(a)).add(h01.sub(corner).mul(b)).mul(g.maxY - g.minY).add(g.minY);
}

/** Every plant is lit as the surface it covers. The slope and the lean are painted in by `slopeLight`. */
export const upNormal = cameraViewMatrix.mul(vec4(0, 1, 0, 0)).xyz as unknown as V3;

/** Where the ground faces, in the world. */
export function groundNormal(g: Ground, xz: V2): V3 {
  const uv = clamp(xz.div(WORLD_SIZE).add(.5), 0, 1).mul(DEM_RES / HEIGHT_RES).add(.5 / HEIGHT_RES);
  const n = (texture(g.slopeTex, uv).level(float(0)) as unknown as V4).xy.sub(.5).mul(2);
  return vec3(n.x, float(1).sub(dot(n, n)).max(.05).sqrt(), n.y) as V3;
}

/** Plants are lit like the ground they stand on, a little tipped by `lean`: any other light would draw them as spots on a slope. */
export const litLikeGround = (n: V3, lean: V2): V3 => varying(cameraViewMatrix.mul(vec4(normalize(n.add(vec3(lean.x, 0, lean.y))), 0)).xyz) as unknown as V3;

/** Three stable randoms per world cell (Hoskins' hash without sine: the same on every GPU). */
export const cellRandom = Fn(([cell]: [V2]) => {
  const p = fract(vec3(cell.x, cell.y, cell.x).mul(vec3(.1031, .103, .0973))).toVar();
  p.addAssign(dot(p, p.yxz.add(33.33)));
  return fract(p.xxy.add(p.yzz).mul(p.zyx));
});

/** 0..1: is this place far enough from the piste, and inside the playable terrain? */
export function growth(xz: V2, mask: V4, from: number, to: number, ragged: N): N {
  // The packed distance only means something near the road; the road mask says where that is.
  const lateral = mask.g.sub(.5).mul(32).abs().add(ragged);
  const beside = smoothstep(from, to, lateral);
  const open = float(1).sub(smoothstep(0, .06, mask.r));
  const inside = float(1).sub(smoothstep(HALF_WORLD - 16, HALF_WORLD - 3, max(xz.x.abs(), xz.y.abs())));
  return max(beside, open).mul(inside) as N;
}

export const maskAt = (g: Ground, xz: V2): V4 =>
  texture(g.maskTex, xz.div(WORLD_SIZE).mul(DEM_RES / HEIGHT_RES).add(.5)).level(float(0)) as unknown as V4;

/** 0..1: under trees. */
export const woodAt = (g: Ground, xz: V2): N =>
  (texture(g.slopeTex, xz.div(WORLD_SIZE).mul(DEM_RES / HEIGHT_RES).add(.5)).level(float(0)) as unknown as V4).w as unknown as N;

/** 0 = lull, 1 = the crest of a gust. */
export const gustAt = (xz: V2, phase: N): N => smoothstep(-.8, .95, breeze(xz, phase)) as N;

/** Half the length and half the width of what touches the grass (m). */
const NOSE = 1.98, FLANK = .78;

/**
 * Bent by the car: x, z = which way × how far, y = how far down, 0..1. Nothing moves before the bodywork is there; the way
 * it went stays flat (trodden.ts).
 */
export function carContact(xz: V2, y: N): V3 {
  const d = xz.sub(U.carPos.xz), beside = d.x.mul(carAxis.y).sub(d.y.mul(carAxis.x)).toVar();
  const over = vec2(dot(d, carAxis).abs().sub(NOSE), beside.abs().sub(FLANK)).toVar();
  const gap = length(max(over, 0)).add(max(over.x, over.y).min(0));
  const press = float(1).sub(smoothstep(-.28, .1, gap)).mul(float(1).sub(smoothstep(.75, 1.95, U.carPos.y.sub(y)))).mul(.8).toVar();
  // under the car it is dragged along, at its flanks it is pushed aside
  const aside = vec2(carAxis.y, carAxis.x.negate()).mul(sign(beside)), way = normalize(carGoing.add(aside.mul(smoothstep(-.4, 0, over.y)).mul(.9)).add(.001));
  const was = troddenAt(xz).toVar(), lies = saturate(was.r.mul(1.6)).toVar();
  return vec3(way.x.mul(press), press, way.y.mul(press)).add(vec3(was.g.mul(lies), 0, was.b.mul(lies)).mul(press.oneMinus())).max(vec3(-2, lies, -2)) as V3;
}

/** How high a plant may reach (m): what stands right before the lens ends below it. */
export const belowLens = (distance: N, ground: N): N => mix(max(cameraPosition.y.sub(ground).sub(.14), 0), float(9), smoothstep(.9, 2.6, distance)) as N;

/**
 * Horizontal lean of a plant's tip in plant heights: a steady set downwind, the gust, and the car.
 * `supple` scales the wind part.
 */
export function plantLean(gust: N, contact: V3, supple: N | number): V2 {
  const calm = float(1).sub(contact.y.mul(.8));
  return WIND.mul(gust.mul(.55).add(.24).mul(supple).mul(calm)).add(contact.xz.mul(.85)) as V2;
}

/** Bend a stem point at relative height t along a parabola and lower it, so the stem keeps its length. */
export function bent(lean: V2, t: N, height: N, contact: N): V3 {
  const reach = lean.mul(height).mul(t.mul(t));
  const drop = clamp(dot(lean, lean).mul(.42), 0, .55).mul(t.mul(t));
  // flat grass still lies on the ground, not in it
  return vec3(reach.x, t.sub(drop).mul(height).mul(float(1).sub(contact.mul(.86))).add(contact.mul(saturate(t.mul(3))).mul(height.min(1)).mul(.045)), reach.y) as V3;
}

export const rotated = (v: V2, angle: N): V2 =>
  vec2(v.x.mul(cos(angle)).add(v.y.mul(sin(angle))), v.y.mul(cos(angle)).sub(v.x.mul(sin(angle)))) as V2;

/** Horizontal axis across the view, for blades that must never disappear edge-on. */
export const acrossView = (at: V3): V2 => normalize(cross(vec3(0, 1, 0), at.sub(cameraPosition))).xz as V2;

/** Plants shrink away over a band, each at its own distance, so no ring shows. */
export const rangeFade = (distance: N, from: number, to: number, seed: N): N =>
  float(1).sub(smoothstep(0, (to - from) * .35, distance.sub(seed.mul((to - from) * .65).add(from)))) as N;

/** The tile's first cell plus the vertex's own cell inside the patch. */
export const worldCell = (own: V2): V2 => own.add(attribute('aTile', 'vec2') as unknown as V2) as V2;

// ---------------------------------------------------------------- CPU side

/** CPU copy of the ground, for choosing tiles. */
export class GroundIndex {
  constructor(private g: Ground) {}

  height(x: number, z: number): number {
    const d = this.g.heightTex.image.data as Uint8Array;
    const at = (v: number) => Math.min(DEM_RES, Math.max(0, Math.round((v / WORLD_SIZE + .5) * DEM_RES)));
    const k = 4 * (at(x) + at(z) * HEIGHT_RES);
    return this.g.minY + (this.g.maxY - this.g.minY) * (d[k] * 256 + d[k + 1]) / 65535;
  }

  /** Mask channel 0..1 (0 road, 2 dryness, 3 poppies). */
  mask(x: number, z: number, channel: number): number {
    const at = (v: number) => Math.min(DEM_RES, Math.max(0, Math.round((v / WORLD_SIZE + .5) * DEM_RES)));
    return (this.g.maskTex.image.data as Uint8Array)[4 * (at(x) + at(z) * HEIGHT_RES) + channel] / 255;
  }

  /** 0..1: under trees. */
  wood(x: number, z: number): number {
    const at = (v: number) => Math.min(DEM_RES, Math.max(0, Math.round((v / WORLD_SIZE + .5) * DEM_RES)));
    return (this.g.slopeTex.image.data as Uint8Array)[4 * (at(x) + at(z) * HEIGHT_RES) + 3] / 255;
  }
}

export interface LayerOptions {
  name: string;
  /** Plants per tile side, and their spacing (m). */
  cells: number;
  spacing: number;
  /** Draw tiles between these distances from the camera (m). */
  inner: number;
  outer: number;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Does anything grow at this point? A tile without a single such sample is never drawn. */
  grows: (x: number, z: number) => boolean;
  ground: GroundIndex;
}

interface Seen { tx: number; tz: number; d: number }

export class TileLayer {
  readonly mesh: THREE.Mesh;
  /** Tile side (m). */
  readonly size: number;
  private readonly side: number;
  private readonly first: number;
  private readonly midY: Float32Array;
  private readonly radius: Float32Array; // 0 = nothing grows here, -1 = not measured yet
  private readonly tiles: THREE.InstancedBufferAttribute;
  private readonly geometry: THREE.InstancedBufferGeometry;
  private readonly sphere = new THREE.Sphere();
  private readonly found: Seen[] = [];
  /** One entry for each tile that was ever in view, used again in every frame. */
  private readonly seen = new Map<number, Seen>();

  constructor(private o: LayerOptions) {
    const size = (this.size = o.cells * o.spacing);
    this.first = Math.floor(-HALF_WORLD / size);
    this.side = Math.ceil(HALF_WORLD / size) - this.first;
    this.midY = new Float32Array(this.side ** 2);
    this.radius = new Float32Array(this.side ** 2).fill(-1);

    const reach = Math.ceil(o.outer / size) + 1;
    this.tiles = new THREE.InstancedBufferAttribute(new Float32Array(2 * (2 * reach + 1) ** 2), 2);
    this.tiles.setUsage(ON_CHANGE);
    const geo = (this.geometry = new THREE.InstancedBufferGeometry());
    geo.setIndex(o.geometry.index);
    for (const [k, a] of Object.entries(o.geometry.attributes)) geo.setAttribute(k, a);
    geo.setAttribute('aTile', this.tiles);
    geo.instanceCount = 0;
    this.mesh = new THREE.Mesh(geo, o.material);
    this.mesh.name = o.name;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
  }

  /** Bounds of one tile and whether anything grows on it, measured the first time it comes into range. */
  private survey(i: number, j: number, k: number): number {
    const { grows, ground } = this.o;
    const n = Math.max(3, Math.ceil(this.size / 2) + 1); // the mask has 2 m texels
    let lo = Infinity, hi = -Infinity, any = false;
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
      const x = (this.first + i + a / (n - 1)) * this.size, z = (this.first + j + b / (n - 1)) * this.size;
      const y = ground.height(x, z);
      lo = Math.min(lo, y);
      hi = Math.max(hi, y);
      any ||= grows(x, z);
    }
    this.midY[k] = (lo + hi) / 2 + .5;
    return (this.radius[k] = any ? Math.hypot(this.size * Math.SQRT1_2, (hi - lo) / 2 + 1) + .6 : 0);
  }

  /** Tiles drawn after the last update. */
  get visible(): number {
    return this.geometry.instanceCount;
  }

  update(eye: THREE.Vector3, frustum: THREE.Frustum): void {
    const { inner, outer, cells } = this.o;
    const { size, side, first, found, sphere } = this;
    found.length = 0;
    const lo = (v: number) => Math.max(0, Math.floor((v - outer) / size) - first);
    const hi = (v: number) => Math.min(side - 1, Math.floor((v + outer) / size) - first);
    for (let j = lo(eye.z); j <= hi(eye.z); j++) for (let i = lo(eye.x); i <= hi(eye.x); i++) {
      const k = i + j * side;
      const x = (first + i + .5) * size, z = (first + j + .5) * size;
      const d = Math.sqrt((x - eye.x) ** 2 + (z - eye.z) ** 2);
      if (d - size > outer) continue;
      const r = this.radius[k] < 0 ? this.survey(i, j, k) : this.radius[k];
      if (!r || d - r > outer || d + r < inner) continue;
      sphere.center.set(x, this.midY[k], z);
      sphere.radius = r;
      if (!frustum.intersectsSphere(sphere)) continue;
      let t = this.seen.get(k);
      if (!t) this.seen.set(k, t = { tx: (first + i) * cells, tz: (first + j) * cells, d });
      t.d = d;
      found.push(t);
    }
    found.sort((a, b) => a.d - b.d); // near plants hide the ones behind them before they are shaded
    const to = this.tiles.array as Float32Array;
    let changed = false;
    for (let k = 0; k < found.length; k++) {
      const { tx, tz } = found[k];
      if (to[2 * k] === tx && to[2 * k + 1] === tz) continue;
      to[2 * k] = tx;
      to[2 * k + 1] = tz;
      changed = true;
    }
    if (changed) {
      this.tiles.clearUpdateRanges();
      this.tiles.addUpdateRange(0, 2 * found.length);
      this.tiles.needsUpdate = true;
    }
    this.geometry.instanceCount = found.length;
    this.mesh.visible = found.length > 0;
  }

  dispose(): void {
    this.geometry.dispose();
    this.o.material.dispose();
  }
}

/** A few layers that share one lifetime; a quality change rebuilds them all. */
export abstract class Field {
  readonly group = new THREE.Group();
  private layers: TileLayer[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();

  protected abstract build(q: PlantQuality): TileLayer[];

  setQuality(q: PlantQuality): void {
    for (const l of this.layers) {
      this.group.remove(l.mesh);
      l.dispose();
    }
    this.layers = this.build(q);
    this.group.add(...this.layers.map((l) => l.mesh));
  }

  /** After the camera moved. */
  update(camera: THREE.PerspectiveCamera): void {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    for (const l of this.layers) l.update(camera.position, this.frustum);
  }
}
