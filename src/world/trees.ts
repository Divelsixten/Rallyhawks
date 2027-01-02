// The trees of the Altai foothills: Siberian spruce, larch, birch and dead snags. Each is modelled three times
// (close, middle, shadow) from the same seed, and drawn once more as a small picture for the distance.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadGlb } from '../data';
import { TILE, foliageAtlas, tileUV, type Picture } from './foliage';
import { mulberry32, noise } from './relief';

/** 0 = close, 1 = middle, 2 = only the shadow. */
export type Detail = 0 | 1 | 2;
export const SPRUCE = 0, LARCH = 1, BIRCH = 2, SNAG = 3;

export interface TreeKind {
  kind: number;
  seed: number;
  /** Height, trunk radius, height of the lowest bough and longest bough (m). */
  tall: number;
  trunk: number;
  foot: number;
  reach: number;
  /** Boughs per whorl, distance between whorls at the foot (m). */
  per: number;
  gap: number;
  /** Shape of the crown: 1 = straight cone, less = fuller. */
  taper: number;
  /** Old and weather-beaten: boughs are missing, hang lower and differ in length, 0..1. */
  ragged?: number;
  /** Shape out of birches.glb, once it is loaded. */
  model?: number;
}

/** Variants, in the order of the picture strip. */
export const TREES: TreeKind[] = [
  { kind: SPRUCE, seed: 31, tall: 14, trunk: .23, foot: 1.5, reach: 2.7, per: 5, gap: .5, taper: .8 },
  { kind: SPRUCE, seed: 48, tall: 15.5, trunk: .25, foot: 2.6, reach: 2.3, per: 5, gap: .56, taper: .55 },
  { kind: SPRUCE, seed: 65, tall: 5, trunk: .075, foot: .25, reach: 1.45, per: 5, gap: .3, taper: .95 },
  { kind: LARCH, seed: 82, tall: 15, trunk: .24, foot: 3.4, reach: 2.6, per: 6, gap: .44, taper: .6 },
  { kind: LARCH, seed: 91, tall: 12.5, trunk: .2, foot: 2.4, reach: 2.7, per: 6, gap: .44, taper: .75 },
  { kind: BIRCH, seed: 17, tall: 11, trunk: .13, foot: 2.8, reach: 3.05, per: 2, gap: .3, taper: .35, model: 4 },
  { kind: BIRCH, seed: 29, tall: 9, trunk: .1, foot: 2.1, reach: 2.2, per: 2, gap: .3, taper: .4, model: 2 },
  { kind: SNAG, seed: 77, tall: 8, trunk: .2, foot: 1, reach: 1.3, per: 2, gap: .45, taper: .5 },
  { kind: SPRUCE, seed: 103, tall: 17, trunk: .25, foot: 6, reach: 3, per: 4, gap: .62, taper: .5, ragged: .34 },
  { kind: SPRUCE, seed: 121, tall: 7.5, trunk: .085, foot: .6, reach: 1.9, per: 4, gap: .4, taper: .8, ragged: .28 },
  { kind: BIRCH, seed: 37, tall: 9.5, trunk: .12, foot: .9, reach: 2.9, per: 2, gap: .3, taper: .4, model: 1 },
  { kind: BIRCH, seed: 43, tall: 4.6, trunk: .05, foot: 1.2, reach: 1.9, per: 2, gap: .3, taper: .5, model: 3 },
];

type V = [number, number, number];

/** Birches one metre high, `birch<model>_<detail>`; the modelled ones below stand in for them where there is no file. */
const birches = new Map<string, THREE.BufferGeometry>();

/** Before the first tree is built. */
export async function loadBirches(): Promise<void> {
  const { scene } = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/birches.glb');
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const from = o.geometry as THREE.BufferGeometry, geo = new THREE.BufferGeometry().setIndex(from.index);
    for (const [name, key, size] of [['position', 'position', 3], ['normal', 'normal', 3], ['uv', 'uv', 2], ['aPart', '_part', 4]] as const) {
      const a = from.attributes[key], to = new Float32Array(a.count * size);
      for (let i = 0; i < a.count; i++) for (let c = 0; c < size; c++) to[size * i + c] = a.getComponent(i, c) * (name === 'aPart' && c === 2 ? 2 : 1);
      geo.setAttribute(name, new THREE.BufferAttribute(to, size));
    }
    birches.set(o.name, geo.applyMatrix4(o.matrixWorld));
  });
}

/**
 * position, normal: soft, as if the crown were a solid body. uv: foliage atlas.
 * aPart: x 1 = wood, y light from the shaded inside to the tips, z how far the wind moves it (m at full gust / .1), w phase.
 */
export function treeGeometry(o: TreeKind, detail: Detail): THREE.BufferGeometry {
  const model = o.model && birches.get(`birch${o.model}_${detail}`);
  if (model) return model.clone().scale(o.tall, o.tall, o.tall);
  const r = mulberry32(o.seed), p: number[] = [], n: number[] = [], uv: number[] = [], part: number[] = [], index: number[] = [];
  const old = o.ragged ?? 0, crook = (r() - .5) * (.5 + old * 2), veer = r() * 6.283;
  const axis = (y: number): [number, number] => {
    const t = Math.max(0, y) / o.tall, bow = crook * Math.sin(t * Math.PI) + (o.kind === BIRCH ? t * t * .7 : 0);
    return [Math.cos(veer) * bow, Math.sin(veer) * bow];
  };
  const vertex = (q: V, normal: V, tu: [number, number], wood: number, light: number, flex: number, phase: number) => {
    const l = Math.hypot(...normal) || 1;
    p.push(...q);
    n.push(normal[0] / l, normal[1] / l, normal[2] / l);
    uv.push(...tu);
    part.push(wood, light, flex, phase);
    return p.length / 3 - 1;
  };
  const quad = (a: number, b: number, c: number, d: number) => index.push(a, b, c, b, d, c);

  // trunk, flaring into the roots; its bark repeats once around and as often up as keeps the scales in shape
  const girth = 6.2832 * o.trunk * 1.1;
  const sides = [18, 6, 3][detail], top = o.kind === SNAG ? o.tall * .97 : o.tall;
  const levels = detail === 0 ? [-.4, 0, .1, .22, .4, .65, 1, 1.8, 3, 4.5, 6, 8, 10, 12] : detail === 1 ? [-.4, .3, 1.8, 6] : [-.4, 5];
  const rings = [...levels.filter((y) => y < top - .8), top];
  const radius = (y: number) => o.trunk * ((1 - Math.max(0, y) / o.tall) ** .8 + .05 + (o.kind === SNAG ? .3 : 0) + .75 * Math.exp(-Math.max(0, y) * 4.2));
  rings.forEach((y, j) => {
    const [cx, cz] = axis(y);
    for (let i = 0; i <= sides; i++) {
      const a = i / sides * 6.2832, root = 1 + Math.exp(-Math.max(y, 0) * 4) * (.16 * Math.sin(a * 3 + o.seed) + .1 * Math.sin(a * 5 + o.seed * 3)) + (noise(Math.cos(a) * 1.4 + o.seed, Math.sin(a) * 1.4 + y * .9) - .5) * .2;
      const k = vertex([cx + Math.cos(a) * radius(y) * root, y, cz + Math.sin(a) * radius(y) * root], [Math.cos(a), 0, Math.sin(a)], [i / sides, y / girth], 1, .5, 0, 0);
      if (i && j) quad(k - sides - 2, k - 1, k - sides - 1, k);
    }
  });

  /** A bare branch: two crossed slivers. */
  const stick = (from: V, to: V, w: number, flex: number, phase: number) => {
    const dx = to[0] - from[0], dz = to[2] - from[2], l = Math.hypot(dx, dz) || 1;
    for (const [sx, sy, sz] of detail ? [[-dz / l * w, w * .5, dx / l * w]] : [[-dz / l * w, 0, dx / l * w], [0, w, 0]]) {
      const a = vertex([from[0] - sx, from[1] - sy, from[2] - sz], [dx, l, dz], [0, 0], 1, .35, 0, phase);
      vertex([from[0] + sx, from[1] + sy, from[2] + sz], [dx, l, dz], [0, 0], 1, .35, 0, phase);
      vertex(to, [dx, l, dz], [0, 0], 1, .5, flex, phase);
      index.push(a, a + 1, a + 2);
    }
  };

  /** A round branch through a few points, thin at its end; far away a plain stick. */
  const limb = (path: V[], w0: number, w1: number, flex: number, phase: number) => {
    if (detail) return stick(path[0], path[path.length - 1], w0, flex, phase);
    let far = phase;
    path.forEach((q, i) => {
      const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d) || 1, f = i / (path.length - 1), w = w0 + (w1 - w0) * f;
      const h = Math.hypot(d[0], d[2]) || 1, side = h > .05 * l ? [-d[2] / h, 0, d[0] / h] : [1, 0, 0], up = [(side[1] * d[2] - side[2] * d[1]) / l, (side[2] * d[0] - side[0] * d[2]) / l, (side[0] * d[1] - side[1] * d[0]) / l];
      if (i) far += Math.hypot(q[0] - path[i - 1][0], q[1] - path[i - 1][1], q[2] - path[i - 1][2]);
      for (let k = 0; k <= 3; k++) {
        const c = Math.cos(k * 2.0944), s = Math.sin(k * 2.0944), n = [0, 1, 2].map((e) => side[e] * c + up[e] * s) as V;
        const v = vertex([q[0] + n[0] * w, q[1] + n[1] * w, q[2] + n[2] * w], n, [k * .07 + phase, far / girth], 1, .5, flex * f * f, phase);
        if (i && k) quad(v - 5, v - 1, v - 4, v);
      }
    });
  };

  const bough = (y: number, yaw: number, length: number, t: number) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), [ox, oz] = axis(y), phase = r(), k0 = r(), k1 = r(), k2 = r();
    const soft = (q: V): V => [q[0] - ox, (.55 + .35 * t) * length + (q[1] - y) * .4, q[2] - oz];
    if (o.kind === SNAG) {
      // dead and crooked, with a fork or two
      const at = (f: number, off: number): V => [ox + c * length * f - s * off, y + length * f * (k0 * .7 - .35) + off * .4, oz + s * length * f + c * off], kink = (k1 - .5) * length * .3;
      limb([at(0, 0), at(.4, kink), at(.75, kink * .5), at(1, (k2 - .3) * length * .4)], .028, .006, .1, phase);
      if (!detail) limb([at(.4, kink), at(.62, kink + (k2 - .5) * length * .5), at(.75, kink + (k2 - .5) * length * .95)], .013, .003, .15, phase);
      return;
    }
    if (o.kind === BIRCH) {
      // up and out, then weeping sprays along the outer part
      const rise = length * (.9 - t * .2), end: V = [ox + c * length, y + rise, oz + s * length];
      limb([[ox, y, oz], [ox + c * length * .42, y + rise * .5 + length * .1, oz + s * length * .42], [ox + c * length * .78, y + rise * .85 + length * .05, oz + s * length * .78], end], .032 * (1 - t * .55), .006, .5, phase);
      // lighter models keep some of the same sprays in their places, a little larger
      const every = [1, 2, 9][detail], size = [.95, 1.24, 2.7][detail] * (.75 + k0 * .5);
      for (let i = detail === 2 ? 5 : 0; i < 9; i += every) {
        const f = .3 + .75 * i / 8, turn = yaw + i * 1.9 + k1 * 3, u = Math.cos(turn) * size / 2, w = Math.sin(turn) * size / 2;
        const x = ox + c * length * f + Math.sin(i * 2.4 + k2 * 6) * .3, h = y + rise * f + (.3 + .25 * Math.sin(i * 5.1 + k1 * 9)) * size, z = oz + s * length * f + Math.cos(i * 2.4 + k2 * 6) * .3;
        const q: V[] = [[x - u, h, z - w], [x + u, h, z + w], [x - u * .9, h - size, z - w * .9], [x + u * .9, h - size, z + w * .9]];
        const v = q.map((e, j) => vertex(e, [e[0] - ox, .6 * length + (j < 2 ? .5 : -.2), e[2] - oz], tileUV(TILE.birch, .03 + .94 * (j & 1), .01 + .96 * (j >> 1)), 0, (.35 + .6 * f) * (j < 2 ? 1 : .8), j < 2 ? .5 : 1.3, phase + i * .37));
        quad(v[0], v[2], v[1], v[3]);
      }
      return;
    }
    const larch = o.kind === LARCH, steps = [3, 1, 1][detail], start = larch ? .1 + t * .5 : -.42 + t * .95 - old * .9, curl = larch ? .3 : .7;
    const wide = length * (larch ? .27 : .4) * (larch ? [.85, .85, 1.7] : [1, 1.05, 1.7])[detail], roll = (k0 - .5) * (larch ? 1.7 : .7), sag = larch ? .12 : .38;
    let x = 0, h = y, last: number[] = [], hung: number[] = [];
    const skirt = length * (.3 + k1 * .16) * (1 + old * .8) * [1, 1.05, 1.5][detail];
    for (let i = 0; i <= steps; i++) {
      const f = i / steps, light = .1 + .9 * f ** 1.2, flex = f * f * Math.min(1.4, length * .55);
      const mid: V = [ox + c * x, h, oz + s * x];
      const edge = (q: number): V => { const e = wide * Math.cos(roll * q); return [mid[0] - s * e * q, mid[1] - wide * sag + wide * Math.sin(roll) * q, mid[2] + c * e * q]; };
      const row = [-1, 0, 1].map((q) => { const e = q ? edge(q) : mid; return vertex(e, soft(e), tileUV(larch ? TILE.larch : TILE.spruce, .012 + .975 * f, .5 + q * .485), 0, Math.min(1, light + Math.abs(q) * .12), flex + Math.abs(q) * .12 * length, phase); });
      if (i) { quad(last[0], row[0], last[1], row[1]); quad(last[1], row[1], last[2], row[2]); }
      last = row;
      if (!larch) {
        const low: V = [mid[0], mid[1] - skirt * (1 - .45 * f), mid[2]];
        const pair = [mid, low].map((e, q) => vertex(e, soft(e), tileUV(TILE.curtain, .02 + .96 * f, .005 + q * .97), 0, light * (q ? .75 : .6), flex * (1 + q * .7) + q * .25, phase + q * .13));
        if (i) quad(hung[0], pair[0], hung[1], pair[1]);
        hung = pair;
      }
      const pitch = start + curl * f * f;
      x += Math.cos(pitch) * length / steps;
      h += Math.sin(pitch) * length / steps;
    }
  };

  // dry twigs low on the trunk: broken stumps, and some that still bend down and fork
  if (detail < 2 && o.foot > 1 && o.kind !== BIRCH) {
    const dry = mulberry32(o.seed + 5);
    for (let y = .9; y < o.foot + 1; y += .34) {
      const a = dry() * 6.283, l = .12 + dry() ** 2 * 1, veer = (dry() - .5) * .9, [x, z] = axis(y), w = .007 + l * .007, phase = dry();
      const at = (f: number, off = 0): V => { const b = a + veer * f + off; return [x + Math.cos(b) * l * f, y + l * (.12 * f - .5 * f * f), z + Math.sin(b) * l * f]; };
      if (detail && l < .5) continue;
      limb([at(0), at(.35), at(.7), at(1)], w, w * .25, .1, phase);
      if (!detail && l > .4) { limb([at(.45), at(.7, .3), at(.92, .5)], w * .55, .002, .12, phase); limb([at(.65), at(.82, -.25), at(.98, -.45)], w * .45, .002, .12, phase); }
    }
  }
  // Every bough takes the same randoms at every detail, so the three trees match.
  const shape = mulberry32(o.seed + 7), skip = [1, 1, 3][detail];
  let turn = shape() * 6, whorl = 0;
  for (let y = o.foot; y < o.tall - .3; whorl++) {
    const t = (y - o.foot) / (o.tall - o.foot), here = whorl % skip === 0;
    turn += .55;
    for (let i = 0; i < o.per; i++) {
      const at = y + (shape() - .5) * o.gap * .5, yaw = turn + i / o.per * 6.283 + (shape() - .5) * .5, broken = shape() < (o.kind === SPRUCE ? .06 + old : .14);
      const under = Math.min(1, .62 + (y - o.foot) * .2), length = (.22 + (o.reach - .22) * (1 - t) ** o.taper) * under * (.74 - old + shape() * (.42 + old * 1.5)) * (o.kind === BIRCH ? .55 + Math.sin(t * Math.PI) * .5 : 1);
      if (here && !broken && !(detail === 2 && i === o.per - 1 && o.per > 3)) bough(at, yaw, length, t);
    }
    y += o.gap * (1 - t * .45);
  }
  // the leader closes the top
  if (o.kind === SPRUCE || o.kind === LARCH) for (let i = 0; i < 2; i++) {
    const [x, z] = axis(o.tall), a = i * 1.57, w = .22, tile = o.kind === LARCH ? TILE.larch : TILE.spruce;
    const v = [[-1, -.9], [1, -.9], [-1, .35], [1, .35]].map(([q, h]) => vertex([x + Math.cos(a) * w * q, o.tall + h, z + Math.sin(a) * w * q], [q * Math.cos(a), 1.2, q * Math.sin(a)], tileUV(tile, .5 + (h + .9) * .39, .5 + q * .3), 0, .9, .5, .3));
    quad(v[0], v[1], v[2], v[3]);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 4));
  geo.setIndex(index);
  return geo;
}

/** Texels of one tree in the strip of pictures, and the frame they show around its foot (m, for a tree `tall` high). */
export const SHOT = { width: 128, height: 256 };
export const frame = (o: TreeKind) => ({ half: o.reach * 1.22, tall: o.tall + .75 });

/** Turns of a tree between two pictures of it: half a circle, the other half shows them mirrored. */
export const VIEWS = 4;

/** The trees seen from the side, one beside the other, below each other turned a little further: no camera needed, so tests and server can build it too. They show the model they take over from. */
export function portraits(): Picture {
  const S = 2, w = SHOT.width * S, h = SHOT.height * S, atlas = foliageAtlas()[3];
  const strip: Picture = { data: new Uint8Array(SHOT.width * SHOT.height * TREES.length * VIEWS * 4), width: SHOT.width * TREES.length, height: SHOT.height * VIEWS };
  const depth = new Float32Array(w * h), shot = new Uint8Array(w * h * 4);
  TREES.forEach((o, t) => {
    const geo = treeGeometry(o, 1), P = geo.attributes.position.array, U = geo.attributes.uv.array, A = geo.attributes.aPart.array, I = geo.index!.array, f = frame(o), n = P.length / 3;
    const X = new Float32Array(n), Y = new Float32Array(n), Z = new Float32Array(n);
    for (let view = 0; view < VIEWS; view++) {
      const cos = Math.cos(view / VIEWS * Math.PI), sin = Math.sin(view / VIEWS * Math.PI);
      for (let k = 0; k < n; k++) {
        X[k] = ((P[3 * k] * cos - P[3 * k + 2] * sin) / f.half * .5 + .5) * w;
        Y[k] = (1 - P[3 * k + 1] / f.tall) * h;
        Z[k] = P[3 * k] * sin + P[3 * k + 2] * cos;
      }
      depth.fill(-Infinity);
      shot.fill(0);
      for (let i = 0; i < I.length; i += 3) {
        const p = I[i], q = I[i + 1], r = I[i + 2], ex = X[q] - X[p], ey = Y[q] - Y[p], fx = X[r] - X[p], fy = Y[r] - Y[p], area = ex * fy - fx * ey;
        if (Math.abs(area) < 1e-6) continue;
        const wood = A[4 * p] > .5, x1 = Math.min(w - 1, Math.max(X[p], X[q], X[r])), y1 = Math.min(h - 1, Math.max(Y[p], Y[q], Y[r]));
        for (let y = Math.max(0, Math.floor(Math.min(Y[p], Y[q], Y[r]))); y <= y1; y++) for (let x = Math.max(0, Math.floor(Math.min(X[p], X[q], X[r]))); x <= x1; x++) {
          const dx = x + .5 - X[p], dy = y + .5 - Y[p], b = (dx * fy - fx * dy) / area, c = (ex * dy - dx * ey) / area, a = 1 - b - c;
          if (a < 0 || b < 0 || c < 0) continue;
          const z = a * Z[p] + b * Z[q] + c * Z[r], k = x + y * w;
          if (z <= depth[k]) continue;
          const u = a * U[2 * p] + b * U[2 * q] + c * U[2 * r], v = a * U[2 * p + 1] + b * U[2 * q + 1] + c * U[2 * r + 1];
          const e = 4 * (Math.min(atlas.width - 1, Math.floor(u * atlas.width)) + Math.min(atlas.height - 1, Math.floor(v * atlas.height)) * atlas.width);
          if (!wood && !(atlas.data[e + 3] > 127)) continue;
          depth[k] = z;
          shot[4 * k] = wood ? 128 : atlas.data[e];
          shot[4 * k + 1] = wood ? 255 : atlas.data[e + 1];
          shot[4 * k + 2] = 255 * Math.min(1, (a * A[4 * p + 1] + b * A[4 * q + 1] + c * A[4 * r + 1]) * (.86 + .14 * Math.min(1, Math.max(-1, z / o.reach))));
          shot[4 * k + 3] = 255;
        }
      }
      for (let y = 0; y < SHOT.height; y++) for (let x = 0; x < SHOT.width; x++) {
        let r = 0, g = 0, b = 0, count = 0;
        for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
          const k = 4 * (x * S + i + (y * S + j) * w);
          if (shot[k + 3]) { r += shot[k]; g += shot[k + 1]; b += shot[k + 2]; count++; }
        }
        const to = 4 * (x + t * SHOT.width + (y + view * SHOT.height) * strip.width);
        strip.data.set(count ? [r / count, g / count, b / count] : [60, 60, 60], to);
        strip.data[to + 3] = x && x < SHOT.width - 1 && y && y < SHOT.height - 1 ? 255 * count / S ** 2 : 0;
      }
    }
  });
  return strip;
}
