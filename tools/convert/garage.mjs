// The garage of the main menu, made from a downloaded model (see CREDITS.md): the car in it is taken out, the fourth wall,
// which the model leaves open for its camera, is built from the parts of the other three, and everything is turned so that
// the big door is in front of our car's nose. Then it is made small: one mesh per material, fewer triangles, webp textures,
// and the soft shade in corners and under things is worked out here, once, and kept at the vertices.
// node tools/convert/garage.mjs <model.glb> public/assets/garage.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, flatten, join as joinMeshes, meshopt, prune, simplify, textureCompress, unpartition, weld } from '@gltf-transform/functions';
import RAPIER from '@dimforge/rapier3d-compat';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import * as THREE from 'three';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready, RAPIER.init()]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot(), scene = root.listScenes()[0], parts = [];
root.listCameras().forEach((c) => c.dispose());

// ---------------------------------------------------------------- the car goes, the wall comes

const box = (node) => {
  const m = new THREE.Matrix4().fromArray(node.getWorldMatrix()), b = new THREE.Box3();
  for (const p of node.getMesh().listPrimitives()) { const a = p.getAttribute('POSITION'); b.union(new THREE.Box3(new THREE.Vector3(...a.getMin([])), new THREE.Vector3(...a.getMax([]))).applyMatrix4(m)); }
  return b;
};
const CAR = new THREE.Box3(new THREE.Vector3(-2.75, -1, -1.25), new THREE.Vector3(2.75, 1.75, 1.25));
let gone = 0;
for (const n of root.listNodes().filter((n) => n.getMesh())) {
  const b = box(n), name = n.getName();
  // floor slabs outside the walls, too
  if (CAR.containsBox(b) || (/^Floor/.test(name) && (b.min.z > 7.7 || b.min.x > 6.2 || b.max.x < -6.2))) { n.dispose(); gone++; } else parts.push([name, n]);
}
/** What stands on the back wall, turned about to face it from the front; the panelling and the glazed door of the side walls, turned a quarter. */
const FRONT = 7.5;
const about = new THREE.Matrix4().makeTranslation(0, 0, FRONT - 5.9).multiply(new THREE.Matrix4().makeRotationY(Math.PI));
const quarter = (dx, dz, long = 1) => new THREE.Matrix4().makeTranslation(dx, 0, dz).multiply(new THREE.Matrix4().makeScale(long, 1, 1)).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2));
const side = (n) => box(n).max.x > 0;
const copies = [
  [/^(Rear concrete bay|Form tie|Rear upright|Back curb|Galvanised riser)/, about, () => true],
  [/^(Wainscot|Dado rail)/, quarter(.53, 1.5, .88), side],
  [/^(Glass insert|Reveal|Transom rail|Window return)/, quarter(-2.3, 1.5), side],
];
let made = 0;
for (const [name, n] of [...parts]) for (const [which, move, when] of copies) if (which.test(name) && when(n)) {
  const m = new THREE.Matrix4().fromArray(n.getWorldMatrix()).premultiply(move), copy = doc.createNode(name).setMesh(n.getMesh()).setMatrix(m.toArray());
  scene.addChild(copy);
  made++;
}
console.log('taken out', gone, 'parts, copied for the wall', made);

// the panes of the glazed doors have the concrete of the wall behind them in the model
const glass = root.listMaterials().find((m) => m.getName().includes('Solar glass'));
for (const [name, n] of parts) if (/^Glass insert/.test(name)) n.getMesh().listPrimitives().forEach((p) => p.setMaterial(glass));

// ---------------------------------------------------------------- one mesh per material

const turn = doc.createNode('garage').setRotation([0, 1, 0, 0]);
for (const n of scene.listChildren()) if (n !== turn) turn.addChild(n);
scene.addChild(turn);
for (const m of root.listMaterials()) {
  for (const e of m.listExtensions()) m.setExtension(e.extensionName, null);
  m.setMetallicRoughnessTexture(null).setName(m.getName().replace(/^SB |\.\d+$|Set\d+ /g, '').replace(/\s+/g, ' '));
  if (/^Concrete/.test(m.getName())) m.setRoughnessFactor(.5).setMetallicFactor(0);
}
for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) for (const s of p.listSemantics()) if (!/^(POSITION|NORMAL|TEXCOORD_0)$/.test(s) || (s === 'TEXCOORD_0' && !p.getMaterial()?.getBaseColorTexture())) p.setAttribute(s, null);
await doc.transform(dequantize(), flatten(), joinMeshes({ keepNamed: false }), prune(), weld());
const count = () => root.listMeshes().flatMap((m) => m.listPrimitives()).reduce((n, p) => n + p.getIndices().getCount() / 3, 0);
const before = count();
await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: .1, error: .0006 }));
console.log('triangles', before, '->', count(), root.listMeshes().flatMap((m) => m.listPrimitives()).map((p) => `${p.getMaterial().getName().slice(0, 18)} ${p.getIndices().getCount() / 3}/${p.getAttribute('POSITION').getCount()}`).join(', '));

// ---------------------------------------------------------------- soft shade

/** Halves the edges longer than `most` m of every triangle wider than a hand until none is left. */
function cut(position, normal, uv, index, most) {
  for (let pass = 0; pass < 9; pass++) {
    const mid = new Map(), out = [];
    const half = (a, b) => {
      const d = Math.hypot(...[0, 1, 2].map((k) => position[3 * a + k] - position[3 * b + k]));
      if (d <= most) return -1;
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let i = mid.get(key);
      if (i === undefined) {
        mid.set(key, i = position.length / 3);
        for (const [list, n] of [[position, 3], [normal, 3], [uv, 2]]) if (list.length) for (let k = 0; k < n; k++) list.push((list[n * a + k] + list[n * b + k]) / 2);
      }
      return i;
    };
    for (let t = 0; t < index.length; t += 3) {
      const v = [index[t], index[t + 1], index[t + 2]], at = v.map((i) => new THREE.Vector3(...position.slice(3 * i, 3 * i + 3))), longest = Math.max(at[0].distanceTo(at[1]), at[1].distanceTo(at[2]), at[2].distanceTo(at[0]));
      const wide = new THREE.Triangle(...at).getArea() * 2 / longest > .1, m = wide ? [half(v[0], v[1]), half(v[1], v[2]), half(v[2], v[0])] : [-1, -1, -1], n = m.filter((x) => x >= 0).length;
      if (!n) out.push(...v);
      else if (n === 3) out.push(v[0], m[0], m[2], m[0], v[1], m[1], m[2], m[1], v[2], m[0], m[1], m[2]);
      else {
        // turn it so that the first edge is cut, and with two cuts the last one is whole
        let s = m.findIndex((x, i) => x >= 0 && (n === 1 || m[(i + 1) % 3] >= 0));
        const [a, b, c] = [v[s], v[(s + 1) % 3], v[(s + 2) % 3]], p = m[s], q = m[(s + 1) % 3];
        if (n === 1) out.push(a, p, c, p, b, c); else out.push(p, b, q, a, p, q, a, q, c);
      }
    }
    index = out;
    if (!mid.size) break;
  }
  return index;
}
const world = new RAPIER.World({ x: 0, y: 0, z: 0 }), prims = root.listMeshes().flatMap((m) => m.listPrimitives()), cutUp = [];
for (const p of prims) {
  const list = (s) => Array.from(p.getAttribute(s)?.getArray() ?? []), position = list('POSITION'), normal = list('NORMAL'), uv = list('TEXCOORD_0');
  // lines painted on the floor throw no shade on it
  if (!/^(Worn paint|Shadow lines)/.test(p.getMaterial().getName())) world.createCollider(RAPIER.ColliderDesc.trimesh(Float32Array.from(position), Uint32Array.from(p.getIndices().getArray())));
  cutUp.push({ p, position, normal, uv, index: cut(position, normal, uv, Array.from(p.getIndices().getArray()), .32) });
}
world.step();
const RAYS = 36, FAR = 2.6, buffer = root.listBuffers()[0], dirs = Array.from({ length: RAYS }, (_, i) => { const u = (i + .5) / RAYS, a = i * 2.39996, r = Math.sqrt(u); return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]; });
let vertices = 0, triangles = 0;
for (const { p, position, normal, uv, index } of cutUp) {
  const n = position.length / 3, shade = new Uint8Array(n * 4), up = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), glow = p.getMaterial().getEmissiveFactor().some((x) => x);
  for (let i = 0; i < n; i++) {
    up.fromArray(normal, 3 * i).normalize();
    a.set(Math.abs(up.y) < .9 ? 0 : 1, Math.abs(up.y) < .9 ? 1 : 0, 0).cross(up).normalize();
    b.crossVectors(up, a);
    let light = 0;
    const o = { x: position[3 * i] + up.x * .03, y: position[3 * i + 1] + up.y * .03, z: position[3 * i + 2] + up.z * .03 };
    if (!glow) for (const [x, y, z] of dirs) {
      const hit = world.castRay(new RAPIER.Ray(o, { x: a.x * x + b.x * y + up.x * z, y: a.y * x + b.y * y + up.y * z, z: a.z * x + b.z * y + up.z * z }), FAR, false);
      light += hit ? Math.sqrt(hit.timeOfImpact / FAR) : 1;
    }
    const v = glow ? 1 : Math.min(1, .12 + .95 * light / RAYS);
    shade.set([v, v, v, 1].map((x) => Math.round(x * 255)), 4 * i);
    normal[3 * i] = up.x; normal[3 * i + 1] = up.y; normal[3 * i + 2] = up.z;
  }
  const set = (s, type, array) => p.setAttribute(s, doc.createAccessor().setType(type).setArray(array).setNormalized(array instanceof Uint8Array).setBuffer(buffer));
  set('POSITION', 'VEC3', Float32Array.from(position));
  set('NORMAL', 'VEC3', Float32Array.from(normal));
  if (uv.length) set('TEXCOORD_0', 'VEC2', Float32Array.from(uv));
  set('COLOR_0', 'VEC4', shade);
  p.setIndices(doc.createAccessor().setType('SCALAR').setArray(n > 65535 ? Uint32Array.from(index) : Uint16Array.from(index)).setBuffer(buffer));
  vertices += n;
  triangles += index.length / 3;
}
console.log('with shade', vertices, 'vertices', triangles, 'triangles', prims.length, 'meshes');
root.listMeshes().forEach((m) => m.setName(m.listPrimitives()[0].getMaterial().getName()));
await doc.transform(prune(), textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 82, resize: [1024, 1024] }), unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(to, doc);
console.log(root.listMaterials().map((m) => m.getName()).join(' | '));
process.exit(0);
