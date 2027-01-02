// The garage of the main menu, made from two downloaded models (see CREDITS.md): the hall is one, the trolleys, tyres and
// cases in it come from the other. The round stage of the hall is moved from its alcove to the middle and raised, so that the
// camera gets all the way round the car, and stage and floor get finer wood and concrete (Poly Haven). Then it is made small:
// one mesh per material, webp textures, and the soft shade in corners and under things is worked out here, once, and kept at
// the vertices. The top of the stage is at y = 0, its middle at 0, 0, and behind the car (-x) is the wall with the letters.
// node tools/convert/garage.mjs <hall.glb> <workshop.glb> <folder with Poly Haven jpgs> public/assets/garage.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, flatten, join as joinMeshes, mergeDocuments, meshopt, prune, simplify, textureCompress, unpartition, weld } from '@gltf-transform/functions';
import RAPIER from '@dimforge/rapier3d-compat';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as THREE from 'three';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , hallFile, workshopFile, stuff, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready, RAPIER.init()]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const plain = (root) => { for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) for (const s of p.listSemantics()) if (!/^(POSITION|NORMAL|TEXCOORD_0)$/.test(s) || (s === 'TEXCOORD_0' && !p.getMaterial()?.getBaseColorTexture())) p.setAttribute(s, null); };

// ---------------------------------------------------------------- things to stand about

const box = (node) => {
  const m = new THREE.Matrix4().fromArray(node.getWorldMatrix()), b = new THREE.Box3();
  for (const p of node.getMesh().listPrimitives()) { const a = p.getAttribute('POSITION'); b.union(new THREE.Box3(new THREE.Vector3(...a.getMin([])), new THREE.Vector3(...a.getMax([]))).applyMatrix4(m)); }
  return b;
};
/** Where a thing stands in the workshop (x, z from and to), and where it goes in the hall: x, z, quarter turns. */
const THINGS = [
  [[-4.4, -5.75, -3.45, -4.9], /^(?!Quick|Peg|Coiled|Fluid|Closure)/, [-6.9, 2.85, 2]], // trolleys
  [[-3.35, -4.15, -2.1, -3.35], /./, [-5.3, 2.85, 2]],
  [[3.1, -3.35, 4.6, -2.45], /./, [2.6, -3.3, 3]],
  [[-5.4, -1.9, -4.5, -1], /^(Tyre|Stacked)/, [-8.3, 2.6, 0]], // tyres
  [[3.3, .7, 4.2, 2], /^(Tyre|Stacked)/, [.5, 2.2, 1]],
  [[-5.4, -1.9, -4.5, -1], /^(Tyre|Stacked)/, [-8.3, -12.9, 1]],
  [[-5.4, 3, -4.5, 3.85], /./, [-3.9, 2.85, 1]], // cases
  [[-6.05, 3.55, -4.8, 4.7], /^(?!Post|Anchor)/, [-1.3, -12.9, 0]],
  [[-3.1, 6.4, -1.25, 7.2], /./, [-9.2, -7.9, 1]], // the jack
];
const shop = await io.read(workshopFile);
{
  const root = shop.getRoot(), scene = root.listScenes()[0], parts = root.listNodes().filter((n) => n.getMesh()).map((n) => [n, box(n)]), kept = new Set();
  root.listCameras().forEach((c) => c.dispose());
  for (const [[x0, z0, x1, z1], which, [x, z, turns]] of THINGS) {
    const own = parts.filter(([n, b]) => which.test(n.getName()) && b.min.x > x0 && b.max.x < x1 && b.min.z > z0 && b.max.z < z1 && b.max.y < 2.4), all = new THREE.Box3();
    own.forEach(([, b]) => all.union(b));
    const c = all.getCenter(new THREE.Vector3()), move = new THREE.Matrix4().makeTranslation(x, .012, z).multiply(new THREE.Matrix4().makeRotationY(turns * Math.PI / 2)).multiply(new THREE.Matrix4().makeTranslation(-c.x, 0, -c.z));
    for (const [n] of own) { const copy = shop.createNode(n.getName()).setMesh(n.getMesh()).setMatrix(new THREE.Matrix4().fromArray(n.getWorldMatrix()).premultiply(move).toArray()); scene.addChild(copy); kept.add(copy); }
    console.log('thing', own.length, 'parts to', x, z);
  }
  for (const [n] of parts) n.dispose();
  for (const m of root.listMaterials()) {
    for (const e of m.listExtensions()) m.setExtension(e.extensionName, null);
    m.setMetallicRoughnessTexture(null).setName(m.getName().replace(/^SB |\.\d+$|Set\d+ /g, '').replace(/\s+/g, ' '));
  }
  plain(root);
  await shop.transform(dequantize(), prune(), flatten(), joinMeshes({ keepNamed: false }), prune(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: .1, error: .0008 }));
  root.listMeshes().forEach((m) => m.setName('thing'));
}

// ---------------------------------------------------------------- the hall

const doc = await io.read(hallFile), root = doc.getRoot(), scene = root.listScenes()[0], buffer = root.listBuffers()[0];
plain(root);
/** The stage in the model, and where it goes. */
const FROM = [-4.9, -10.5], MIDDLE = [-4.7, -5.2], R = 2.78, UP = .12;
await doc.transform(dequantize(), flatten());
for (const node of root.listNodes()) {
  if (!node.getMesh()) continue;
  const m = new THREE.Matrix4().makeScale(.01, .01, .01).multiply(new THREE.Matrix4().fromArray(node.getWorldMatrix())), turn = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3();
  for (const p of node.getMesh().listPrimitives()) {
    const pos = p.getAttribute('POSITION'), nor = p.getAttribute('NORMAL'), e = [];
    let moved = 0;
    for (let i = 0; i < pos.getCount(); i++) {
      v.fromArray(pos.getElement(i, e)).applyMatrix4(m);
      // the low rail round the stage goes with it
      if (!/Zemin/.test(p.getMaterial().getName()) && v.y < .5 && Math.abs(Math.hypot(v.x - FROM[0], v.z - FROM[1]) - 2.95) < .2) { v.x += MIDDLE[0] - FROM[0]; v.y += UP; v.z += MIDDLE[1] - FROM[1]; moved++; }
      pos.setElement(i, v.toArray());
      nor.setElement(i, v.fromArray(nor.getElement(i, e)).applyMatrix3(turn).normalize().toArray());
    }
    if (moved) console.log('rail', p.getMaterial().getName(), moved, 'vertices');
  }
  node.setMatrix(new THREE.Matrix4().toArray());
}
mergeDocuments(doc, shop);
for (const s of root.listScenes().slice(1)) { for (const n of s.listChildren()) scene.addChild(n); s.dispose(); }

/** A flat thing of our own. */
function add(name, geometry, material) {
  const acc = (type, a) => doc.createAccessor().setType(type).setArray(a).setBuffer(buffer), g = geometry;
  const p = doc.createPrimitive().setMaterial(material).setIndices(acc('SCALAR', Uint32Array.from(g.index ? g.index.array : g.attributes.position.array.keys().filter((i) => i < g.attributes.position.count))));
  p.setAttribute('POSITION', acc('VEC3', Float32Array.from(g.attributes.position.array))).setAttribute('NORMAL', acc('VEC3', Float32Array.from(g.attributes.normal.array)));
  if (material.getBaseColorTexture()) p.setAttribute('TEXCOORD_0', acc('VEC2', Float32Array.from(g.attributes.uv.array)));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
}
/** Laid flat, with the texture once every `size` m. */
const lay = (g, size, x, y, z) => {
  g.rotateX(-Math.PI / 2).translate(x, y, z);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / size, p.getZ(i) / size);
  return g;
};
const surface = async (name, file, tint, rough) => {
  const map = async (k) => doc.createTexture(`${name} ${k}`).setImage(await readFile(join(stuff, `${file}_${k}.jpg`))).setMimeType('image/jpeg'), arm = await map('arm');
  return doc.createMaterial(name).setBaseColorTexture(await map('diff')).setBaseColorFactor([...tint, 1]).setNormalTexture(await map('nor_gl')).setMetallicRoughnessTexture(arm).setMetallicFactor(0).setRoughnessFactor(rough);
};
const concrete = await surface('Floor', 'concrete_floor_02', [.62, .64, .68], .8), wood = await surface('Stage', 'wood_planks', [1, .96, .84], .8);
add('floor', lay(new THREE.PlaneGeometry(11.5, 17.3), 3.1, -4.65, .012, -5.25), concrete);
add('floor', lay(new THREE.PlaneGeometry(2.3, 5.4), 3.1, 2.25, .012, -4.72), concrete);
add('stage', lay(new THREE.CircleGeometry(R, 72), 2, MIDDLE[0], UP, MIDDLE[1]), wood);
const steel = doc.createMaterial('Stage edge').setBaseColorFactor([.03, .032, .035, 1]).setMetallicFactor(.6).setRoughnessFactor(.45);
add('edge', new THREE.LatheGeometry([[R - .005, UP - .01], [R - .005, UP + .012], [R + .05, UP + .012], [R + .05, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 72).toNonIndexed().translate(MIDDLE[0], 0, MIDDLE[1]), steel);
{
  const e = root.listMeshes().at(-1).listPrimitives()[0], g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(e.getAttribute('POSITION').getArray(), 3));
  g.computeVertexNormals();
  e.getAttribute('NORMAL').setArray(g.attributes.normal.array);
}
// x forward, towards the alcove
const turn = doc.createNode('garage').setMatrix(new THREE.Matrix4().makeRotationY(-Math.PI / 2).multiply(new THREE.Matrix4().makeTranslation(-MIDDLE[0], -UP, -MIDDLE[1])).toArray());
for (const n of scene.listChildren()) if (n !== turn) turn.addChild(n);
scene.addChild(turn);
await doc.transform(flatten(), joinMeshes({ keepNamed: false }), prune(), weld());
console.log(root.listMeshes().flatMap((m) => m.listPrimitives()).map((p) => `${p.getMaterial().getName().slice(0, 18)} ${p.getIndices().getCount() / 3}/${p.getAttribute('POSITION').getCount()}`).join(', '));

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
  if (p.getMaterial().getName() !== 'Zemin') world.createCollider(RAPIER.ColliderDesc.trimesh(Float32Array.from(position), Uint32Array.from(p.getIndices().getArray())));
  cutUp.push({ p, position, normal, uv, index: cut(position, normal, uv, Array.from(p.getIndices().getArray()), .32) });
}
world.step();
const RAYS = 36, FAR = 2.6, dirs = Array.from({ length: RAYS }, (_, i) => { const u = (i + .5) / RAYS, a = i * 2.39996, r = Math.sqrt(u); return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - u)]; });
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
