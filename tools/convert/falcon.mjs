// Pack the Blender-built 1975 Ford Falcon XB GT Safari Rally Restomod (/tmp/interceptor/out/falcon_raw.glb)
// into Rallyhawks' WebP + Meshopt GLB format with cabin lighting, clean node hierarchy (body, hub_*, wheel_*, steering_wheel),
// and polygon reduction so it stays fast and small (~3-5 MB).
// Usage: node tools/convert/falcon.mjs /tmp/interceptor/out/falcon_raw.glb public/assets/cars/falcon.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { lightCabin } from './cabinLight.mjs';

const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');
const [, , from, to] = process.argv;

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
MeshoptSimplifier.useExperimentalFeatures = true;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

const doc = await io.read(from);
const root = doc.getRoot();
const scene = root.listScenes()[0];
const buffer = root.listBuffers()[0];

const looks = new Map();
const look = (name) => {
  if (looks.has(name)) return looks.get(name);
  const existing = root.listMaterials().find((m) => m.getName() === name);
  const m = existing ?? doc.createMaterial(name);
  looks.set(name, m);
  return m;
};

const empty = () => ({ position: [], normal: [], uv: [[]], index: [] });
const groups = new Map();
const into = (group, mat) => {
  let map = groups.get(group);
  if (!map) groups.set(group, map = new Map());
  let g = map.get(mat);
  if (!g) map.set(mat, g = empty());
  return g;
};
const append = (dst, src) => {
  const off = dst.position.length;
  for (let i = 0; i < src.position.length; i++) {
    dst.position.push(src.position[i]);
    dst.normal.push(src.normal[i]);
    dst.uv[0].push(src.uv[0][i]);
  }
  for (const idx of src.index) dst.index.push(idx + off);
};

// Mesh simplification helper (matches fulvia.mjs)
const thin = (g, share) => {
  if (share >= 0.99 || g.index.length < 600) return g;
  const pos = new Float32Array(g.position.flat());
  const idx = new Uint32Array(g.index);
  const target = Math.max(60, Math.floor((idx.length / 3) * share) * 3);
  const [simp] = MeshoptSimplifier.simplify(idx, pos, 3, target, 0.015);
  const keep = new Map();
  const out = empty();
  for (let i = 0; i < simp.length; i++) {
    const old = simp[i];
    let n = keep.get(old);
    if (n === undefined) {
      n = out.position.length;
      keep.set(old, n);
      out.position.push(g.position[old]);
      out.normal.push(g.normal[old]);
      out.uv[0].push(g.uv[0][old]);
    }
    out.index.push(n);
  }
  return out;
};

// Triangle budget shares per slot (keeps crisp silhouettes while cutting high-poly Blender meshes)
const SHARE = {
  carcass_2108R: 0.6,
  outer: 0.5,
  chrome: 0.55,
  wheels: 0.25,
  suspention: 0.35,
  tubes: 0.45,
  salon_1: 0.4,
  salon_2: 0.35,
  salon_3: 0.35,
  glass: 1,
  outer_glass_FRONT: 1,
  outer_glass_REAR: 1,
};

const tag = {};
// Extract world-space geometry from every Blender node
const matMul = (m, p, isDir = false) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + (isDir ? 0 : m[12]),
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + (isDir ? 0 : m[13]),
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + (isDir ? 0 : m[14]),
];

for (const node of root.listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const nname = node.getName();
  const m = node.getWorldMatrix();
  const isWheel = /^wheel_(fl|fr|rl|rr)$/.test(nname);
  const isSteering = nname === 'steering_wheel';
  const group = isWheel || isSteering ? nname : 'body';
  if (isWheel || isSteering) {
    tag[nname] = [m[12], m[13], m[14]];
  }
  for (const prim of mesh.listPrimitives()) {
    const slot = prim.getMaterial()?.getName() ?? 'outer';
    const pos = prim.getAttribute('POSITION');
    const nrm = prim.getAttribute('NORMAL');
    const uv = prim.getAttribute('TEXCOORD_0');
    const ix = prim.getIndices();
    if (!pos || !ix) continue;
    const g = empty();
    const p = [0, 0, 0], n = [0, 1, 0], t = [0, 0];
    for (let i = 0; i < pos.getCount(); i++) {
      pos.getElement(i, p);
      g.position.push(matMul(m, p, false));
      if (nrm) {
        nrm.getElement(i, n);
        const rn = matMul(m, n, true);
        const len = Math.hypot(...rn) || 1;
        g.normal.push([rn[0] / len, rn[1] / len, rn[2] / len]);
      } else {
        g.normal.push([0, 1, 0]);
      }
      if (uv) { uv.getElement(i, t); g.uv[0].push([t[0], t[1]]); }
      else g.uv[0].push([0, 0]);
    }
    for (let k = 0; k < ix.getCount(); k += 3) {
      const a = ix.getScalar(k), b = ix.getScalar(k + 1), c = ix.getScalar(k + 2);
      if (a !== b && b !== c && a !== c) g.index.push(a, b, c);
    }
    const targetMat = look(isWheel ? 'wheels' : isSteering ? 'salon_3' : slot);
    const share = SHARE[targetMat.getName()] ?? 0.6;
    append(into(group, targetMat), thin(g, share));
  }
}

// Compute cabin window light occlusion (_LIGHT attribute for cabin.ts)
await lightCabin(groups);

// Rebuild clean Rallyhawks scene hierarchy: falcon -> body, hub_* -> wheel_*, steering_wheel
for (const n of root.listNodes()) n.dispose();
for (const m of root.listMeshes()) m.dispose();

const car = doc.createNode('falcon');
scene.addChild(car);
const nodes = {};
const SW_LEAN = 0.28; // steering column tilt (rad)

const nodeFor = (group) => {
  if (nodes[group]) return nodes[group];
  const n = nodes[group] = doc.createNode(group);
  const key = group.replace('hub_', 'wheel_');
  if (group.startsWith('wheel_')) nodeFor(group.replace('wheel_', 'hub_')).addChild(n);
  else car.addChild(n);
  if (!group.startsWith('wheel_') && tag[key]) n.setTranslation(tag[key]);
  if (group === 'steering_wheel') n.setRotation([0, 0, -Math.sin(SW_LEAN / 2), Math.cos(SW_LEAN / 2)]);
  return n;
};

// Ensure all 4 hub nodes exist even if hubs carry no separate caliper mesh
for (const k of ['fl', 'fr', 'rl', 'rr']) nodeFor(`hub_${k}`);

const table = [];
for (const [group, mats] of groups) {
  for (const [mat, g] of mats) {
    if (!g.index.length) continue;
    const o = tag[group.replace('hub_', 'wheel_')] ?? [0, 0, 0];
    const c = Math.cos(SW_LEAN), s = Math.sin(SW_LEAN);
    const local = ([x, y, z]) => group === 'steering_wheel' ? [x * c - y * s, x * s + y * c, z] : [x, y, z];
    const attribute = (type, list) => doc.createAccessor().setType(type).setArray(new Float32Array(list.flat())).setBuffer(buffer);
    const prim = doc.createPrimitive()
      .setMaterial(mat)
      .setAttribute('POSITION', attribute('VEC3', g.position.map((p) => local(p.map((v, a) => v - o[a])))))
      .setAttribute('NORMAL', attribute('VEC3', g.normal.map(local)))
      .setAttribute('TEXCOORD_0', attribute('VEC2', g.uv[0]))
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(g.index)).setBuffer(buffer));
    if (g.light) {
      prim.setAttribute('_LIGHT', doc.createAccessor().setType('VEC4').setNormalized(true).setArray(Uint8Array.from(g.light.flat(), (v) => Math.round(v * 255))).setBuffer(buffer));
    }
    const name = `${group}.${mat.getName()}`;
    nodeFor(group).addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
    table.push([name, g.index.length / 3]);
  }
}

// Encode all textures cleanly to WebP (matching fulvia.mjs / carModel.ts)
doc.createExtension(EXTTextureWebP).setRequired(true);
const SIDES = {
  carcass_2108R: 2048,
  chrome: 256,
  outer: 256,
  wheels: 256,
  suspention: 128,
  tubes: 128,
  salon_1: 128,
  salon_2: 128,
  salon_3: 128,
  glass: 64,
  outer_glass_FRONT: 64,
  outer_glass_REAR: 64,
};

for (const mat of looks.values()) {
  const name = mat.getName();
  const side = SIDES[name] ?? 128;
  for (const e of mat.listExtensions()) mat.setExtension(e.extensionName, null);
  mat.setDoubleSided(true);
  const t = mat.getBaseColorTexture();
  if (t?.getImage()) {
    const img = await sharp(Buffer.from(t.getImage()))
      .resize(side, side, { fit: 'fill' })
      .webp({ quality: name === 'carcass_2108R' ? 92 : 85, alphaQuality: 95, effort: 5 })
      .toBuffer();
    mat.setBaseColorTexture(doc.createTexture(name).setImage(img).setMimeType('image/webp'));
  }
  mat.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null);
}

look('carcass_2108R').setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0.26).setRoughnessFactor(0.24);
look('chrome').setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0.92).setRoughnessFactor(0.18);
look('outer').setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0.2).setRoughnessFactor(0.48);
look('wheels').setBaseColorFactor([1, 1, 1, 1]).setMetallicFactor(0.15).setRoughnessFactor(0.72);
look('glass').setBaseColorFactor([0.78, 0.85, 0.86, 0.28]).setMetallicFactor(0.2).setRoughnessFactor(0.06).setAlphaMode('BLEND');
look('outer_glass_FRONT').setBaseColorFactor([1, 1, 1, 0.92]).setMetallicFactor(0).setRoughnessFactor(0.08).setAlphaMode('BLEND');
look('outer_glass_REAR').setBaseColorFactor([1, 1, 1, 0.9]).setMetallicFactor(0).setRoughnessFactor(0.14).setAlphaMode('BLEND');

await doc.transform(
  prune(),
  weld(),
  meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 16 }),
);
await io.write(to, doc);

table.sort((a, b) => b[1] - a[1]);
console.log(table.map(([n, t]) => `${String(t).padStart(7)} ${n}`).join('\n'));
console.log({
  triangles: table.reduce((s, [, t]) => s + t, 0),
  meshes: table.length,
  textures: root.listTextures().length,
  KB: +(root.listTextures().reduce((s, t) => s + t.getImage().length, 0) / 1e3).toFixed(1),
});
