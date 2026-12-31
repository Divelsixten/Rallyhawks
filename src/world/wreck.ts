// The An-2 that never left: sunk on a flat tyre, its rudder and flaps hanging, a propeller blade gone, the paint bleached
// and the cloth of its wings torn open down to the ribs. The model (public/assets/an2.glb, see CREDITS.md) is brand new;
// everything that has happened to it since happens here.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { attribute, float, fract, max, mix, normalGeometry, normalWorld, positionGeometry, saturate, sin, smoothstep, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import { loadGlb } from '../data';
import { mulberry32 } from './relief';
import type { N, V2, V3, V4 } from './vegetation';

/** Model metres: x forward, y up, z right, the ground at 0. */
const AXLE = 3.44, TAIL = { x: -4.64, y: 1.62 }, HUB = { y: 2.525, z: -.015 }, RIB = .42;
/** How it stands: nose up on its tail wheel, leaning to the right where the tyre is flat, sunk into the earth (m). */
const NOSE = Math.atan2(TAIL.y, AXLE - TAIL.x), LEAN = .1, SUNK = .1;
/** Solid boxes: middle and size. */
export const SOLID: [number, number, number, number, number, number][] = [
  [2.4, 2.7, 0, 7, 2.3, 1.7], [-3, 2.7, 0, 4, 1.7, .9], [2, 1.95, 0, 2.2, .5, 14], [3.44, .7, 1.76, .9, 1.5, .4], [3.44, .7, -1.76, .9, 1.5, .4], [-4.64, 2, 0, .5, 1, .3],
];

/** Where the model's origin stands for a spot on the ground and the way its nose points. */
export function stance(x: number, z: number, dx: number, dz: number, height: (x: number, z: number) => number): { position: THREE.Vector3; quaternion: THREE.Quaternion } {
  const long = AXLE - TAIL.x, front = height(x, z), slope = Math.atan2(front - height(x - dx * long, z - dz * long), long), side = Math.atan2(height(x + dz * 1.8, z - dx * 1.8) - height(x - dz * 1.8, z + dx * 1.8), 3.6);
  const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(LEAN + side, Math.atan2(-dz, dx), NOSE + slope, 'YZX'));
  return { quaternion, position: new THREE.Vector3(x, front - SUNK, z).sub(new THREE.Vector3(AXLE, 0, 0).applyQuaternion(quaternion)) };
}

export async function loadWreck(detail: THREE.DataTexture): Promise<THREE.Group> {
  const gltf = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/an2.glb'), group = new THREE.Group(), small: THREE.BufferGeometry[] = [], wings: THREE.BufferGeometry[] = [];
  group.name = 'an2';
  gltf.scene.updateMatrixWorld(true);
  const add = (g: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(g, material);
    mesh.name = 'an2';
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  };
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as THREE.MeshStandardMaterial, name = old.name.replace(/-FACES.*/, ''), g = plain(mesh);
    age(name, g);
    if (name === 'ILL_1') add(g, glass(detail));
    else if (old.map) {
      // the wings' front edges are sheet metal and hold what is left together
      g.computeBoundingBox();
      const cloth = /^(KRIL|Object|GOR|RUL|KIL_RUL)/.test(name) ? g.boundingBox!.max.x - (/^(KRIL_TOP|Object0[23])/.test(name) ? .42 : .14) : null;
      add(g, skin(detail, old.map, cloth));
      if (/^(KRIL_TOP|Object0[23]|GOR)/.test(name)) wings.push(g);
    } else {
      const { r, g: green, b } = old.color, n = g.getAttribute('position').count;
      g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [r, green, b]).flat(), 3));
      g.deleteAttribute('uv');
      small.push(g);
    }
  });
  add(merge(small), skin(detail, null, null));
  add(ribs(wings), new THREE.MeshLambertNodeMaterial({ color: new THREE.Color(.27, .265, .235), side: THREE.DoubleSide }));
  return group;
}

/** The mesh's triangles in model metres, as plain floats. */
function plain(mesh: THREE.Mesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), from = mesh.geometry;
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2]] as const) {
    const a = from.getAttribute(name);
    if (!a) continue;
    const out = new Float32Array(a.count * size);
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = a.getComponent(i, k);
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  g.setIndex(Array.from(from.index!.array));
  return g.applyMatrix4(mesh.matrixWorld);
}

/** Bends, turns and breaks one part. */
function age(name: string, g: THREE.BufferGeometry): void {
  const p = g.getAttribute('position'), v = new THREE.Vector3();
  const each = (change: () => void) => { for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); change(); p.setXYZ(i, v.x, v.y, v.z); } g.computeVertexNormals(); };
  /** Hangs down from a hinge across the wing. */
  const droop = (x: number, y: (z: number) => number, by: (z: number) => number) => each(() => {
    const a = by(v.z), dx = v.x - x, h = y(v.z), dy = v.y - h;
    v.set(x + dx * Math.cos(a) - dy * Math.sin(a), h + dx * Math.sin(a) + dy * Math.cos(a), v.z);
  });
  if (name === 'Object01') droop(1.28, (z) => 3.84 + Math.abs(z) * .03, (z) => z < 0 ? .42 : .16);
  if (name === 'KRIL_BOT_RUL') droop(1.34, (z) => 1.72 + Math.abs(z) * .035, (z) => z < 0 ? .1 : .34);
  if (name === 'RUL_VIS_LEV') droop(-5, () => 4.04, () => .36);
  if (name === 'KIL_RUL') each(() => { const x = v.x + 5.05, a = .33; v.set(-5.05 + x * Math.cos(a) + v.z * Math.sin(a), v.y, v.z * Math.cos(a) - x * Math.sin(a)); });
  if (name === 'Torus03') each(() => { if (v.z < 1) return; const low = Math.max(0, .24 - v.y) / .24; v.y = Math.max(v.y, .17 + .02 * v.y); v.z = 1.76 + (v.z - 1.76) * (1 + low * .45); });
  if (name === 'Capsule02') {
    // four blades: the one that points up to the left is gone but for a stump, the one below it bent back
    const turn = (y: number, z: number) => Math.atan2(y - HUB.y, z - HUB.z) * 180 / Math.PI, keep: number[] = [], idx = g.index!.array;
    for (let i = 0; i < idx.length; i += 3) {
      let y = 0, z = 0;
      for (let k = 0; k < 3; k++) { y += p.getY(idx[i + k]) / 3; z += p.getZ(idx[i + k]) / 3; }
      if (Math.abs(turn(y, z) - 121) > 40 || Math.hypot(y - HUB.y, z - HUB.z) < .5) keep.push(idx[i], idx[i + 1], idx[i + 2]);
    }
    g.setIndex(keep);
    each(() => {
      const r = Math.hypot(v.y - HUB.y, v.z - HUB.z), a = turn(v.y, v.z);
      if (a > -110 && a < -20 && r > .65) v.x -= (r - .65) ** 2 * .62;
      if (a > 80 && a < 160 && r > .5) { v.y = HUB.y + (v.y - HUB.y) * .55 / r; v.z = HUB.z + (v.z - HUB.z) * .55 / r; }
    });
  }
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), index: number[] = [];
  let first = 0;
  for (const q of parts) { for (const i of q.index!.array) index.push(first + i); first += q.getAttribute('position').count; }
  for (const name of ['position', 'normal', 'color']) {
    const all = new Float32Array(first * 3);
    let at = 0;
    for (const q of parts) { const a = q.getAttribute(name).array; all.set(a, at); at += a.length; }
    g.setAttribute(name, new THREE.BufferAttribute(all, 3));
  }
  return g.setIndex(index);
}

/** The frame inside the wings, measured from their skin: a truss at every rib and two spars. */
function ribs(wings: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], ray = new THREE.Raycaster(), r = mulberry32(2), side = new THREE.Vector3(), up = new THREE.Vector3(), dir = new THREE.Vector3();
  const bar = (a: THREE.Vector3, b: THREE.Vector3, w: number) => {
    dir.subVectors(b, a).normalize();
    side.crossVectors(dir, Math.abs(dir.y) > .8 ? up.set(1, 0, 0) : up.set(0, 1, 0)).normalize();
    up.crossVectors(side, dir);
    const corner = (q: THREE.Vector3, k: number) => { const t = k * 2.0944; return [0, 1, 2].map((c) => q.getComponent(c) + (side.getComponent(c) * Math.cos(t) + up.getComponent(c) * Math.sin(t)) * w); };
    for (let k = 0; k < 3; k++) { const [p, q, s, t] = [corner(a, k), corner(b, k), corner(b, k + 1), corner(a, k + 1)]; pos.push(...p, ...q, ...s, ...p, ...s, ...t); }
  };
  for (const g of wings) {
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), box = new THREE.Box3().setFromBufferAttribute(g.getAttribute('position') as THREE.BufferAttribute);
    let before: Map<number, THREE.Vector3[]> | null = null;
    for (let k = Math.ceil(box.min.z / RIB); k * RIB < box.max.z; k++) {
      const z = k * RIB, pairs: THREE.Vector3[][] = [];
      if (Math.abs(z) < .95) { before = null; continue; }
      for (let i = 0; i <= 6; i++) {
        const x = box.max.x - .12 - (box.max.x - box.min.x - .2) * i / 6;
        ray.set(new THREE.Vector3(x, box.max.y + 1, z), new THREE.Vector3(0, -1, 0));
        const hits = ray.intersectObject(mesh);
        if (hits.length < 2) continue;
        const top = hits[0].point.y - .018, low = hits[hits.length - 1].point.y + .018;
        if (top - low > .01) pairs.push([new THREE.Vector3(x, top, z), new THREE.Vector3(x, low, z)]);
      }
      for (let i = 0; i + 1 < pairs.length; i++) {
        bar(pairs[i][0], pairs[i + 1][0], .012);
        bar(pairs[i][1], pairs[i + 1][1], .012);
        if (r() < .9) bar(pairs[i][i % 2], pairs[i + 1][1 - i % 2], .008);
      }
      const spars = new Map<number, THREE.Vector3[]>([1, 4].filter((i) => pairs[i]).map((i) => [i, pairs[i]]));
      if (before) for (const [i, [top, low]] of spars) { const old = before.get(i); if (old) { bar(old[0], top, .03); bar(old[1], low, .03); bar(old[0], low, .009); } }
      before = spars;
    }
    mesh.material.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- materials

const local = () => varying(positionGeometry) as unknown as V3;

/** Bleached orange over primer and bare metal, with rust, algae and rain streaks. Behind `cloth` (metres forward) it is torn open between the ribs. */
function skin(detail: THREE.DataTexture, map: THREE.Texture | null, cloth: number | null): THREE.Material {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }), p = local(), up = normalWorld.y as unknown as N;
  const tex = (at: unknown, size: number) => texture(detail, (at as V2).div(size)) as unknown as V4;
  const flat = vec2(p.x, p.z.add(p.y.mul(.8))), wide = tex(flat, 5.3), mid = tex(flat.add(1.7), 1.9), fine = tex(flat, .55);
  const base = (map ? texture(map, uv()).rgb : varying(attribute('color', 'vec3'))) as unknown as V3;
  // the model's orange tells paint from rubber and steel; dark lines in it are joints and rivets
  const paint = saturate(base.r.sub(base.b).mul(2.6)) as unknown as N, line = smoothstep(.95, .25, base.r).mul(paint), star = paint.mul(smoothstep(.16, .05, base.g)).mul(smoothstep(.45, .7, base.r));
  let coat = mix(vec3(.36, .15, .04), vec3(.4, .27, .14), smoothstep(.36, .64, wide.r.mul(.6).add(mid.g.mul(.4)))) as unknown as V3;
  coat = mix(coat, vec3(.34, .085, .055), star.mul(.8)) as unknown as V3;
  coat = coat.mul(fine.g.mul(.35).add(.8)) as unknown as V3;
  // flaked: primer around the edge of a patch, metal inside it; seams go first
  const loss = mid.r.mul(.55).add(fine.r.mul(.27)).add(wide.b.mul(.25)).add(line.mul(.05)), primer = smoothstep(.622, .645, loss), bare = smoothstep(.65, .67, loss);
  const under = cloth !== null ? vec3(.44, .41, .33) : mix(vec3(.23, .225, .205), vec3(.35, .34, .31), fine.b);
  coat = mix(mix(coat, vec3(.2, .225, .15), primer), under, bare) as unknown as V3;
  coat = coat.mul(float(1).sub(line.mul(.6))) as unknown as V3;
  // what was never orange: dull rubber and steel, rusting
  const rust = mix(vec3(.1, .045, .022), vec3(.29, .13, .06), fine.g), steel = mix(mix(base.mul(.75).add(.02), rust, smoothstep(.52, .66, mid.g.mul(.6).add(fine.r.mul(.4)))), vec3(.2, .165, .115), .1);
  let tone = mix(steel, coat, paint).mul(smoothstep(.3, .62, wide.g.mul(.5).add(mid.r.mul(.5))).mul(.45).add(.62)) as unknown as V3;
  // rust runs down from the seams, rain leaves grey tracks on the sides
  const run = tex(vec2(p.x, p.y.mul(.07).add(p.z.sign().mul(.3))), .8).r, side = smoothstep(.75, .25, up.abs());
  tone = mix(tone, mix(vec3(.12, .1, .075), vec3(.24, .115, .055), mid.b), smoothstep(.44, .64, run).mul(side).mul(.8)) as unknown as V3;
  // algae and moss on top, mud and shade below
  const moss = smoothstep(.25, .8, up).mul(smoothstep(.42, .6, wide.g.mul(.55).add(fine.g.mul(.3)).add(mid.r.mul(.15))));
  tone = mix(tone, mix(vec3(.1, .105, .05), vec3(.19, .185, .085), fine.r), moss.mul(.72)) as unknown as V3;
  tone = mix(tone, vec3(.23, .175, .11), saturate(up.negate().mul(.45)).add(smoothstep(1.3, .2, p.y).mul(.3)).mul(mid.g.mul(.6).add(.5))) as unknown as V3;
  if (cloth !== null) {
    // whole fields between two ribs are gone, more behind the front spar and more on top; shreds still cling to the ribs
    const above = smoothstep(-.2, .2, normalGeometry.y), at = vec2(p.x.add(above.mul(9)), p.z.add(p.y.mul(.8))), field = p.z.div(RIB).floor(), rib = fract(p.z.div(RIB)).sub(.5).abs().mul(-1).add(.5).mul(RIB);
    const lost = fract(sin(field.mul(12.99).add(above.mul(4.1))).mul(4375.5)), tear = tex(at, 2.6).r.mul(.6).add(tex(at.add(3), .7).g.mul(.28)).add(tex(at, .16).r.mul(.12));
    const open = tear.add(lost.sub(.5).mul(.4)).add(above.mul(.025)).sub(smoothstep(.09, .0, rib).mul(.1)), whole = max(smoothstep(.575, .565, open), smoothstep(.12, .0, p.z.abs().sub(.95)), smoothstep(cloth - .02, cloth + .02, p.x));
    mat.opacityNode = whole as unknown as N;
    mat.alphaTest = .5;
    // frayed, dirty rims
    tone = mix(tone, vec3(.17, .145, .1), smoothstep(.53, .565, open).mul(.7)) as unknown as V3;
  }
  mat.colorNode = tone;
  return mat;
}

/** Panes gone blind with dust; some are smashed. */
function glass(detail: THREE.DataTexture): THREE.Material {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, alphaTest: .5 }), p = local(), at = vec2(p.x.add(p.z.mul(.7)), p.y), a = texture(detail, at.div(1.6)) as unknown as V4, b = texture(detail, at.div(.4)) as unknown as V4;
  mat.colorNode = mix(vec3(.045, .055, .05), vec3(.3, .275, .21), smoothstep(.3, .75, a.g.mul(.6).add(b.r.mul(.4)))) as unknown as V3;
  mat.opacityNode = smoothstep(.565, .555, texture(detail, at.div(2.1).add(.37)).r.mul(.8).add(b.g.mul(.2))) as unknown as N;
  return mat;
}
