// The hills between the drivable square and the ranges on the skyline. tools/convert/hills.py shapes them (the survey around
// the track, with ridges, gullies and woods) and paints them with the light of the game's sun. The mesh is a set of rings that
// starts on the border of the square; every ring has one point per direction, and the picture runs the same way: u around, v outwards.
import * as THREE from 'three/webgpu';
import { cameraPosition, float, length, mix, positionWorld, select, smoothstep, step, texture, uv, vec2, vec3, vec4 } from 'three/tsl';
import { publicUrl } from '../data';
import { airU, inWeather } from '../look/airLight';
import { fogTermsAt, fogU } from '../look/fog';
import { breeze } from './meadow';
import type { Tree } from './forest';
import { ease, mulberry32, sat } from './relief';

type V3 = THREE.Node<'vec3'>;

export interface HillsMeta {
  /** Towards the sun they are painted for. */
  sun: number[];
  columns: number;
  rows: number;
  /** Radius of the last ring (m). */
  out: number;
  /** Height = low + value * unit (m). */
  low: number;
  unit: number;
  /** Trees of their own behind the edge of the square. */
  trees: number;
}
export interface Hills {
  meta: HillsMeta;
  /** Heights, ring by ring. */
  heights: Uint16Array;
  /** One bit per point: needed for the shape. Where the land is even the triangles are larger. */
  kept: Uint8Array;
  /** x, z (1/8 m), size (1/100) + 256 for one that stands free, of each tree. */
  trees: Int16Array;
  map: THREE.Texture;
}

export function readHills(meta: HillsMeta, file: ArrayBuffer, map: THREE.Texture): Hills {
  const count = meta.columns * meta.rows, bytes = Math.ceil(count / 8);
  return { meta, heights: new Uint16Array(file, 0, count), kept: new Uint8Array(file, count * 2, bytes), trees: new Int16Array(file.slice(count * 2 + bytes, count * 2 + bytes + meta.trees * 6)), map };
}

/** Where a direction (0..1 once round, from a corner of the square) crosses the border. As `rings` in hills.py. */
export function borderPoint(half: number, u: number): [number, number] {
  const side = Math.floor(u * 4) % 4, d = (2 * (u * 4 - Math.floor(u * 4)) - 1) * half;
  return [[half, d], [-d, half], [-half, -d], [d, -half]][side] as [number, number];
}

/** Triangles this far under the lake (m) are left out. */
const DROWNED = -1.6;

/** Positions and uvs of the rings (the first column once more at the end), and the triangles of each tile. */
export function hillsGeometry({ meta, heights, kept }: Hills, half: number, edge: (x: number, z: number) => number) {
  const { columns: n, rows, out, low, unit } = meta, position = new Float32Array((n + 1) * rows * 3), uvs = new Float32Array((n + 1) * rows * 2);
  for (let i = 0; i <= n; i++) {
    const c = i % n, [bx, bz] = borderPoint(half, c / n), from = Math.hypot(bx, bz), h0 = edge(bx, bz), lift = h0 - (low + heights[c] * unit);
    for (let j = 0; j < rows; j++) {
      const v = j / (rows - 1), k = (out / from) ** v, o = i + j * (n + 1);
      // the border of the square decides where they meet, and is forgotten 140 m farther out
      position.set([bx * k, j ? low + heights[c + j * n] * unit + lift * (1 - ease(sat((k - 1) * from / 140))) : h0, bz * k], 3 * o);
      uvs.set([i / n, v], 2 * o);
    }
  }
  const tile = rows - 1, index = Array.from({ length: n / tile }, (_, t) => {
    const list: number[] = [], id = (i: number, j: number) => t * tile + i + j * (n + 1);
    const needed = (i: number, j: number) => { const k = (t * tile + i) % n + j * n; return kept[k >> 3] >> (k & 7) & 1; };
    // halved along the longest side as long as its middle is needed (thin in hills.py)
    const split = (ai: number, aj: number, bi: number, bj: number, ci: number, cj: number): void => {
      const i = (ai + bi) >> 1, j = (aj + bj) >> 1;
      if (Math.abs(ai - ci) + Math.abs(aj - cj) > 1 && needed(i, j)) { split(ci, cj, ai, aj, i, j); split(bi, bj, ci, cj, i, j); return; }
      const corners = [id(ai, aj), id(bi, bj), id(ci, cj)];
      if (corners.some((k) => position[3 * k + 1] > DROWNED)) list.push(...corners);
    };
    split(0, 0, tile, tile, tile, 0);
    split(tile, tile, 0, 0, 0, tile);
    return list;
  });
  return { position, uvs, index };
}

/** The woods do not end at the border of the square: trees for the forest (forest.ts draws them all as far pictures) that thin out into the steppe. */
export function hillTrees({ meta, heights, trees }: Hills, half: number, edge: (x: number, z: number) => number): Tree[] {
  const { columns: n, rows, out, low, unit } = meta, rng = mulberry32(911), at = (i: number, j: number) => low + heights[i % n + j * n] * unit;
  return Array.from({ length: trees.length / 3 }, (_, t) => {
    const x = trees[3 * t] / 8, z = trees[3 * t + 1] / 8, size = trees[3 * t + 2] & 255, free = trees[3 * t + 2] > 255;
    // back from the place to its ring and column
    const k = half / Math.max(Math.abs(x), Math.abs(z)), bx = x * k, bz = z * k, side = Math.abs(x) >= Math.abs(z) ? (x > 0 ? 0 : 2) : z > 0 ? 1 : 3;
    const u = (side + ([bz, -bx, -bz, bx][side] / half + 1) / 2) / 4 * n, from = Math.hypot(bx, bz), v = -Math.log(k) / Math.log(out / from) * (rows - 1);
    const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j;
    const ground = (at(i, j) * (1 - f) + at(i + 1, j) * f) * (1 - g) + (at(i, j + 1) * (1 - f) + at(i + 1, j + 1) * f) * g;
    const lift = (edge(bx, bz) - (at(i, 0) * (1 - f) + at(i + 1, 0) * f)) * (1 - ease(sat((1 / k - 1) * from / 140)));
    const pick = rng(), young = pick < (free ? .3 : .14), birch = pick > (free ? .8 : .95);
    return {
      x, z, y: ground + lift - .5, yaw: rng() * Math.PI * 2, scale: size / 100, stretch: .9 + rng() * .35, tone: .82 + rng() * .3, lean: (rng() - .5) * .07,
      variant: young ? 2 : birch ? 5 + Math.floor(rng() * 2) : rng() < .25 ? 3 + Math.floor(rng() * 2) : Math.floor(rng() * 2),
    };
  });
}

/** `tone` is the light the hills send (already lit). Close to the square the grass moves in the wind as it does inside. */
export function hillsMaterial(tone: V3, detail: THREE.DataTexture): THREE.Material {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }), pt = positionWorld.xz;
  const plains = float(1).sub(smoothstep(920, 2100, length(pt)));
  const terrace = texture(detail, pt.div(548));
  const streaks = texture(detail, vec2(pt.x.mul(.003).add(pt.y.mul(.002)), pt.y.mul(.012).sub(pt.x.mul(.007))));
  const gusts = breeze(pt, terrace.g);
  const light = terrace.r.sub(.5).mul(.52).add(streaks.r.sub(.5).mul(.32)).add(streaks.g.sub(.5).mul(.28)).add(gusts.mul(.044));
  const grass = tone.mul(light.add(1)).add(vec3(.022, .017, .008).mul(smoothstep(-.8, .97, gusts)));
  // the final colour of the hills
  const clear = inWeather(mix(tone, grass, plains) as unknown as V3);
  // The haze would leave nothing of the hills beyond the lake but a pale sheet in front of darker mountains: they keep part of their
  // own light, as the mountains do. Where the post chain lays the haze on (low quality), what it will take away is added beforehand:
  // that can come to less than nothing, which three allows only in an output node.
  const eye = cameraPosition as unknown as V3, here = positionWorld as unknown as V3, haze = fogTermsAt(here, eye).toVarying('v_hillHaze');
  const own = smoothstep(1700, 4300, length(here.sub(eye))).mul(.62).mul(float(1).sub(airU.veil)).mul(smoothstep(.03, .14, haze.x)) // in rain and fog they are gone as everything is
    .mul(step(0, eye.y)); // the lake's mirror looks from below the water and lays on its own haze
  const hazed = clear.mul(haze.x).add(haze.yzw), kept = clear.sub(hazed).mul(own);
  mat.fog = false;
  mat.outputNode = vec4(select(fogU.inScene.greaterThan(.5), hazed.add(kept), clear.add(kept.div(haze.x.max(.03)))), 1);
  return mat;
}

/** In sectors, so that what lies behind the camera costs nothing. */
export function hillsMeshes(hills: Hills, half: number, edge: (x: number, z: number) => number, detail: THREE.DataTexture): THREE.Mesh[] {
  const SECTORS = 8, { position, uvs, index } = hillsGeometry(hills, half, edge), { columns: n, rows } = hills.meta, p = new THREE.Vector3();
  const at = new THREE.BufferAttribute(position, 3), st = new THREE.BufferAttribute(uvs, 2);
  const mat = hillsMaterial(texture(hills.map, uv()).rgb as unknown as V3, detail);
  return Array.from({ length: SECTORS }, (_, s) => {
    const from = n * s / SECTORS, to = n * (s + 1) / SECTORS, tiles = index.length / SECTORS, g = new THREE.BufferGeometry(), box = new THREE.Box3();
    g.setAttribute('position', at);
    g.setAttribute('uv', st);
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(index.slice(s * tiles, (s + 1) * tiles).flat()), 1));
    for (let i = from; i <= to; i++) for (let j = 0; j < rows; j++) box.expandByPoint(p.fromArray(position, 3 * (i + j * (n + 1))));
    g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = 'altai-hills';
    return mesh;
  });
}

let loaded: Hills | null = null;
const waiting: ((h: Hills) => void)[] = [];
/** What to do when they are there. */
export function whenHills(f: (h: Hills) => void): void {
  if (loaded) f(loaded); else waiting.push(f);
}

export async function loadHills(): Promise<void> {
  const get = async (name: string) => { const r = await fetch(publicUrl(name)); if (!r.ok) throw new Error(`${name}: ${r.status}`); return r; };
  const [meta, file, map] = await Promise.all([
    get('assets/hills.json').then((r) => r.json() as Promise<HillsMeta>),
    get('assets/hills.bin').then((r) => r.arrayBuffer()),
    new THREE.TextureLoader().loadAsync(publicUrl('assets/hills.webp')),
  ]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  map.wrapS = THREE.RepeatWrapping;
  map.anisotropy = 4;
  loaded = readHills(meta, file, map);
  for (const f of waiting.splice(0)) f(loaded);
}
