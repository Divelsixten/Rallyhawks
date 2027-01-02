// The rally car as downloaded from Sketchfab (GLB, 2k textures) made ready for the game. Every part, texture and
// sticker stays; parts that share a material and move together become one mesh, so the car takes about 40 draw calls
// instead of 270. The nodes the game moves get their origin at their pivot:
//   hub_fl/fr/rl/rr (steer, rise) > wheel_* (spin), steering_wheel (turns about its own x axis), needles.
// npm i --no-save sharp && node tools/convert/car.mjs <vaz-2108_rally.glb> public/assets/cars/vaz2108.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { meshopt, prune, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { lightCabin } from './cabinLight.mjs';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , from, to] = process.argv;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot(), scene = root.listScenes()[0], buffer = root.listBuffers()[0];

// The model faces +z in its own units; the game wants +x forward, +z right, metres, the ground at y = 0
// and the origin midway between the axles. The tyres (radius .5) set the scale.
const SCALE = .58, GROUND = .05, MIDDLE = .34;
const place = ([x, y, z]) => [(z - MIDDLE) * SCALE, (y - GROUND) * SCALE, -x * SCALE];
const turn = ([x, y, z]) => [z, y, -x];

const SPIN = /^(F[LR]|R[LR])_(tire|disk)|^[FR]_(bolts|stubs)|^(front|rear)_(brakedisks|drives)_/, STEER = /^(front|rear)_brakes_|^wheel_holders_/;
const groupOf = (name, p) => {
  const corner = (p[0] > 0 ? 'f' : 'r') + (p[2] < 0 ? 'l' : 'r');
  if (SPIN.test(name)) return `wheel_${corner}`;
  if (STEER.test(name)) return `hub_${corner}`;
  if (/^steeringwheel_/.test(name)) return 'steering_wheel';
  return /^arrows_/.test(name) ? 'needles' : 'body';
};

const groups = new Map(); // group > material > { position, normal, uv: three sets, index }
const bounds = {};
scene.traverse((node) => {
  const mesh = node.getMesh();
  if (!mesh) return;
  const m = node.getWorldMatrix(), name = node.getParentNode().getName();
  const move = ([x, y, z], w) => [0, 1, 2].map((i) => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i] * w);
  for (const prim of mesh.listPrimitives()) {
    const at = prim.getAttribute('POSITION'), no = prim.getAttribute('NORMAL'), uvs = [0, 1, 2].map((k) => prim.getAttribute(`TEXCOORD_${k}`)), ix = prim.getIndices();
    const P = [], N = [], U = [[], [], []];
    for (let i = 0; i < at.getCount(); i++) {
      P.push(place(move(at.getElement(i, []), 1)));
      const n = turn(move(no.getElement(i, []), 0)), l = Math.hypot(...n) || 1;
      N.push(n.map((v) => v / l));
      uvs.forEach((uv, k) => U[k].push(uv ? uv.getElement(i, []) : [0, 0]));
    }
    const seen = new Map();
    for (let t = 0; t < ix.getCount(); t += 3) {
      const tri = [0, 1, 2].map((q) => ix.getScalar(t + q));
      const group = groupOf(name, [0, 1, 2].map((a) => (P[tri[0]][a] + P[tri[1]][a] + P[tri[2]][a]) / 3));
      if (!groups.has(group)) groups.set(group, new Map());
      const mats = groups.get(group), mat = prim.getMaterial();
      if (!mats.has(mat)) mats.set(mat, { position: [], normal: [], uv: [[], [], []], index: [] });
      const out = mats.get(mat);
      for (const i of tri) {
        const key = `${group}:${i}`;
        if (!seen.has(key)) {
          seen.set(key, out.position.length);
          out.position.push(P[i]);
          out.normal.push(N[i]);
          U.forEach((uv, k) => out.uv[k].push(uv[i]));
          if (/^(F|R)[LR]_tire_|^steeringwheel_rubber/.test(name)) (bounds[group] ??= []).push(P[i]);
        }
        out.index.push(seen.get(key));
      }
    }
  }
});

await lightCabin(groups);

const middle = (list) => [0, 1, 2].map((a) => (Math.min(...list.map((p) => p[a])) + Math.max(...list.map((p) => p[a]))) / 2);
const tag = Object.fromEntries(Object.entries(bounds).map(([k, v]) => [k, middle(v)]));
// the steering wheel is a flat ring: the direction it extends least in is its axis (it lies in the x-y plane)
let lean = 0, thin = Infinity;
for (let a = 0; a < Math.PI / 2; a += .002) {
  const along = bounds.steering_wheel.map((p) => p[0] * Math.cos(a) - p[1] * Math.sin(a)), wide = Math.max(...along) - Math.min(...along);
  if (wide < thin) [thin, lean] = [wide, a];
}
console.log('pivots', tag, 'steering wheel leans', (lean * 180 / Math.PI).toFixed(1), 'deg');

for (const n of root.listNodes()) n.dispose();
for (const m of root.listMeshes()) m.dispose();
const car = doc.createNode('vaz2108');
scene.addChild(car);
const nodes = {};
const nodeFor = (group) => {
  if (nodes[group]) return nodes[group];
  const n = nodes[group] = doc.createNode(group), key = group.replace('hub_', 'wheel_');
  if (group.startsWith('wheel_')) nodeFor(group.replace('wheel_', 'hub_')).addChild(n);
  else car.addChild(n);
  if (!group.startsWith('wheel_') && tag[key]) n.setTranslation(tag[key]);
  if (group === 'steering_wheel') n.setRotation([0, 0, -Math.sin(lean / 2), Math.cos(lean / 2)]);
  return n;
};
let triangles = 0;
for (const [group, mats] of groups) for (const [mat, g] of mats) {
  const o = tag[group.replace('hub_', 'wheel_')] ?? [0, 0, 0], c = Math.cos(lean), s = Math.sin(lean);
  // into the pivot's own frame; only the steering wheel is also tilted
  const local = ([x, y, z]) => group === 'steering_wheel' ? [x * c - y * s, x * s + y * c, z] : [x, y, z];
  const attribute = (type, list) => doc.createAccessor().setType(type).setArray(new Float32Array(list.flat())).setBuffer(buffer);
  const prim = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', attribute('VEC3', g.position.map((p) => local(p.map((v, a) => v - o[a])))))
    .setAttribute('NORMAL', attribute('VEC3', g.normal.map(local)))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(g.index)).setBuffer(buffer));
  g.uv.forEach((uv, k) => prim.setAttribute(`TEXCOORD_${k}`, attribute('VEC2', uv))); // prune drops the sets no texture asks for
  if (g.light) prim.setAttribute('_LIGHT', doc.createAccessor().setType('VEC4').setNormalized(true).setArray(Uint8Array.from(g.light.flat(), (v) => Math.round(v * 255))).setBuffer(buffer));
  const name = `${group}.${mat.getName()}`;
  nodeFor(group).addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  triangles += g.index.length / 3;
}
// What the driver looks at from half a metre keeps every pixel; the instrument panel, drawn in only 1k, is enlarged with
// crisp edges. What hides under the car may be coarser.
doc.createExtension(EXTTextureWebP).setRequired(true);
for (const mat of root.listMaterials()) {
  const name = mat.getName(), near = /^salon_/.test(name);
  const shine = mat.getMetallicRoughnessTexture();
  if (shine && shine.getSize()[0] > 1024) shine.setImage(await sharp(Buffer.from(shine.getImage())).resize(1024).webp({ quality: 82, effort: 6 }).toBuffer()).setMimeType('image/webp');
  if (!near && !/^(engine|suspention)$/.test(name)) continue;
  for (const [map, colour] of [[mat.getBaseColorTexture(), true], [mat.getNormalTexture(), false]]) {
    if (!map) continue;
    let picture = sharp(Buffer.from(map.getImage()));
    if (!near) picture = picture.resize(1024);
    else if (colour && name === 'salon_3') picture = picture.resize(2048, 2048, { kernel: 'lanczos3' }).sharpen({ sigma: 1.6, m1: 0, m2: 2.5 });
    map.setImage(await picture.webp({ quality: near ? 94 : 88, effort: 6, smartSubsample: true }).toBuffer()).setMimeType('image/webp');
  }
}
await doc.transform(
  prune(), weld(),
  textureCompress({ encoder: sharp, formats: /png|jpeg/, targetFormat: 'webp', quality: 88, effort: 6 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 16 }),
);
await io.write(to, doc);
console.log({ triangles, meshes: root.listMeshes().length, materials: root.listMaterials().length, textures: root.listTextures().length });
