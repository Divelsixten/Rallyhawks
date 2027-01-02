// The Lancia Fulvia as downloaded from Sketchfab (GLB, a million triangles, 4k textures, a black and empty cabin) made
// ready for the game: about a fifth of the triangles, one mesh for each material and moving part, a cabin of our own
// (fulviaCabin.mjs) and the engine of the other car under the bonnet, for the model has none.
// The nodes and the names of the materials are those car.mjs makes, because the game goes by them (src/car/carModel.ts).
// npm i --no-save sharp && node tools/convert/fulvia.mjs <lancia_fulvia_rallye.glb> public/assets/cars/vaz2108.glb public/assets/cars/fulvia.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP, KHRMaterialsClearcoat } from '@gltf-transform/extensions';
import { meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { lightCabin } from './cabinLight.mjs';
import { furnish } from './fulviaCabin.mjs';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , from, other, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
MeshoptSimplifier.useExperimentalFeatures = true;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot(), scene = root.listScenes()[0], buffer = root.listBuffers()[0];

// the model faces -x; the game wants +x forward, +z right, the ground at y = 0 and the origin midway between the axles
const GROUND = -.0195, MIDDLE = -.0052;
const place = ([x, y, z]) => [-x - MIDDLE, y - GROUND, -z], turn = ([x, y, z]) => [-x, y, -z];

/** Node, what it becomes (group and material), and what share of its triangles it keeps. The first that fits counts. */
const PARTS = [
  [/^(ground|Plane)/, null],
  [/^wheels\.00[1-5]$|^wheels$/, 'wheel', 'wheels', .08],
  [/^technic\.(025|027|028)$/, 'hub', 'suspention', 1],
  [/^EXTER/, 'body', 'carcass_2108R', .25],
  [/^glass/, 'body', 'glass', 1],
  [/^lights_EXT\.001$/, 'body', 'outer_glass_FRONT', .3], [/^lights_EXT\.002$/, 'body', 'outer_glass_FRONT', .2],
  [/^lights_EXT\.003$/, 'body', 'outer_glass_FRONT', .4], [/^lights_EXT\.004$/, null],
  [/^lights_INT\.00[123]$/, 'body', 'lamp_bulbs', .1],
  [/^lights_EXT$/, 'body', 'outer_glass_REAR', .25], [/^lights_INT(\.004)?$/, 'body', 'inner_glass_REAR', .25],
  [/^chrome\.(001|024)$/, 'body', 'chrome', .08], [/^chrome/, 'body', 'chrome', .11],
  [/^technic\.02[36]$/, 'body', 'outer', .22], [/^technic\.020$/, 'body', 'outer', .04], [/^technic\.(00[789]|01\d|02[124])$/, 'body', 'outer', .3],
  [/^technic/, 'body', 'suspention', .5],
  [/^other/, 'body', 'badges', .25], [/^decals/, 'body', 'stickers', 1],
  [/^INTER/, 'body', 'INTER', 1],
];
const materials = new Map(root.listMaterials().map((m) => [m.getName(), m]));
/** What each new material is made from. */
const LOOKS = { carcass_2108R: '00_exter', glass: '00_vitres', outer_glass_FRONT: '00_feux_ext', outer_glass_REAR: '00_feux_ext', lamp_bulbs: '00_feux_int', inner_glass_REAR: '00_feux_int', chrome: '00_chrome', outer: '00_tech', suspention: '00_tech', wheels: '00_roues', badges: '00_autres', stickers: '00_decals' };
const looks = new Map();
const look = (name) => {
  if (!looks.has(name)) looks.set(name, (materials.get(LOOKS[name])?.clone() ?? doc.createMaterial()).setName(name));
  return looks.get(name);
};

const empty = () => ({ position: [], normal: [], uv: [[]], index: [] });
const groups = new Map(), cabin = new Map(); // group > material > mesh; cabin: node > mesh
const into = (group, mat) => {
  if (!groups.has(group)) groups.set(group, new Map());
  const mats = groups.get(group);
  if (!mats.has(mat)) mats.set(mat, empty());
  return mats.get(mat);
};
const append = (to, g) => {
  const first = to.position.length;
  for (const k of ['position', 'normal']) for (const v of g[k]) to[k].push(v);
  for (const v of g.uv[0]) to.uv[0].push(v);
  for (const i of g.index) to.index.push(first + i);
  if (g.kind) (to.kind ??= []).push(...g.kind);
};

/** Fewer triangles, with an eye on normals and texture. */
function thin(g, share) {
  const n = g.position.length, size = g.index.length;
  if (share >= 1) return g;
  const at = new Float32Array(g.position.flat()), more = new Float32Array(n * 5);
  for (let i = 0; i < n; i++) more.set([...g.normal[i], ...g.uv[0][i]], i * 5);
  const [index] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(g.index), at, 3, more, 5, [.5, .5, .5, .3, .3], null, Math.round(size * share / 3) * 3, .02, []);
  const keep = new Map(), out = empty();
  for (const i of index) {
    if (!keep.has(i)) { keep.set(i, out.position.length); out.position.push(g.position[i]); out.normal.push(g.normal[i]); out.uv[0].push(g.uv[0][i]); }
    out.index.push(keep.get(i));
  }
  return out;
}

const whole = new Map(); // what a node's pieces were before a mesh could hold no more than 65,536 corners
scene.traverse((node) => {
  const mesh = node.getMesh();
  if (!mesh) return;
  const m = node.getWorldMatrix(), name = node.getName().replace(/_(00_\w+?|SOL|SOL\._shadow|glass_flou|logo_\w+)_\d+$/, '');
  const move = ([x, y, z], w) => [0, 1, 2].map((i) => m[i] * x + m[4 + i] * y + m[8 + i] * z + m[12 + i] * w);
  for (const prim of mesh.listPrimitives()) {
    const at = prim.getAttribute('POSITION'), no = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0'), ix = prim.getIndices(), key = `${name}|${prim.getMaterial()?.getName()}`;
    let g = whole.get(key);
    if (!g) whole.set(key, (g = { ...empty(), name, seen: new Map() }));
    const own = [];
    for (let i = 0; i < at.getCount(); i++) {
      const p = place(move(at.getElement(i, []), 1)), t = turn(move(no.getElement(i, []), 0)), l = Math.hypot(...t) || 1, q = t.map((v) => v / l), u = uv ? uv.getElement(i, []) : [0, 0];
      const id = [...p.map((v) => Math.round(v * 5e4)), ...q.map((v) => Math.round(v * 200)), ...u.map((v) => Math.round(v * 2e4))].join();
      let k = g.seen.get(id);
      if (k === undefined) { g.seen.set(id, (k = g.position.length)); g.position.push(p); g.normal.push(q); g.uv[0].push(u); }
      own.push(k);
    }
    for (let t = 0; t < ix.getCount(); t += 3) {
      const tri = [0, 1, 2].map((q) => own[ix.getScalar(t + q)]);
      if (new Set(tri).size === 3) g.index.push(...tri);
    }
  }
});

/** Only the triangles that `keep` likes. */
const filter = (g, keep) => {
  const out = { ...g, index: [] };
  for (let t = 0; t < g.index.length; t += 3) { const tri = g.index.slice(t, t + 3); if (keep(tri.map((i) => g.position[i]), tri.map((i) => g.normal[i]))) out.index.push(...tri); }
  return out;
};
const corner = ([x, , z]) => (x > 0 ? 'f' : 'r') + (z < 0 ? 'l' : 'r');
for (const g of whole.values()) {
  const part = PARTS.find(([re]) => re.test(g.name));
  if (!part) throw new Error(`what is ${g.name}?`);
  const [, group, slot, share] = part;
  if (!group) continue;
  if (slot === 'INTER') { cabin.set(g.name, g); continue; }
  let one = g;
  // a pane is a slab: its outer face is enough
  if (slot === 'glass') one = filter(g, (p, n) => { const c = [0, 1, 2].map((k) => (p[0][k] + p[1][k] + p[2][k]) / 3 - [-.15, .9, 0][k]), m = [0, 1, 2].map((k) => n[0][k] + n[1][k] + n[2][k]); return (c[0] * m[0] + c[1] * m[1] + c[2] * m[2]) / 3 / Math.hypot(...c) > .35; });
  if (group === 'wheel' || group === 'hub') {
    for (const c of ['fl', 'fr', 'rl', 'rr']) {
      const own = filter(one, (p) => corner(p[0]) === c);
      if (own.index.length) append(into(`${group}_${c}`, look(slot)), thin(own, share));
    }
    continue;
  }
  append(into(group, look(slot)), thin(one, share));
}

// the front wheels stand turned in the model: back to straight, about the middle of each
const middle = (list) => [0, 1, 2].map((a) => (Math.min(...list.map((p) => p[a])) + Math.max(...list.map((p) => p[a]))) / 2), tag = {};
for (const c of ['fl', 'fr', 'rl', 'rr']) {
  const g = groups.get(`wheel_${c}`).get(look('wheels'));
  let mid = middle(g.position);
  if (c[0] === 'f') {
    let best = 0, thinnest = Infinity;
    for (let a = -.6; a <= .6; a += .002) {
      const across = g.position.map(([x, , z]) => (x - mid[0]) * Math.sin(a) + (z - mid[2]) * Math.cos(a)), wide = Math.max(...across) - Math.min(...across);
      if (wide < thinnest) [thinnest, best] = [wide, a];
    }
    const C = Math.cos(best), S = Math.sin(best), round = ([x, y, z], o) => [(x - o[0]) * C - (z - o[2]) * S + o[0], y, (x - o[0]) * S + (z - o[2]) * C + o[2]];
    for (const k of ['wheel', 'hub']) for (const q of groups.get(`${k}_${c}`)?.values() ?? []) { q.position = q.position.map((p) => round(p, mid)); q.normal = q.normal.map((n) => round(n, [0, 0, 0])); }
    console.log(c, 'was turned by', (best * 180 / Math.PI).toFixed(1), 'deg');
    mid = middle(g.position);
  }
  tag[`wheel_${c}`] = mid;
  const r = (Math.max(...g.position.map((p) => p[1])) - Math.min(...g.position.map((p) => p[1]))) / 2, w = Math.max(...g.position.map((p) => p[2])) - Math.min(...g.position.map((p) => p[2]));
  console.log(c, mid.map((v) => v.toFixed(4)).join(' '), 'radius', r.toFixed(4), 'wide', w.toFixed(3));
}

// the cabin, and the engine
const extra = await furnish({ doc, cabin, into, append, empty, look, sharp, io, other });
const ring = extra.ring;
tag.steering_wheel = ring.middle;
const { lean } = ring;
console.log('steering wheel at', ring.middle.map((v) => v.toFixed(4)).join(' '), 'leans', (lean * 180 / Math.PI).toFixed(1), 'deg, rim', ring.radius.toFixed(4));
if (!process.env.DARK) await lightCabin(groups); // (it takes a minute)

for (const n of root.listNodes()) n.dispose();
for (const m of root.listMeshes()) m.dispose();
const car = doc.createNode('fulvia'), nodes = {};
scene.addChild(car);
const nodeFor = (group) => {
  if (nodes[group]) return nodes[group];
  const n = nodes[group] = doc.createNode(group), key = group.replace('hub_', 'wheel_');
  if (group.startsWith('wheel_')) nodeFor(group.replace('wheel_', 'hub_')).addChild(n); else car.addChild(n);
  if (!group.startsWith('wheel_') && tag[key]) n.setTranslation(tag[key]);
  if (group === 'steering_wheel') n.setRotation([0, 0, -Math.sin(lean / 2), Math.cos(lean / 2)]);
  return n;
};
const table = [];
for (const [group, mats] of groups) for (const [mat, g] of mats) {
  if (!g.index.length) continue;
  const o = tag[group.replace('hub_', 'wheel_')] ?? [0, 0, 0], c = Math.cos(lean), s = Math.sin(lean), local = ([x, y, z]) => group === 'steering_wheel' ? [x * c - y * s, x * s + y * c, z] : [x, y, z];
  const attribute = (type, list) => doc.createAccessor().setType(type).setArray(new Float32Array(list.flat())).setBuffer(buffer);
  const prim = doc.createPrimitive().setMaterial(mat)
    .setAttribute('POSITION', attribute('VEC3', g.position.map((p) => local(p.map((v, a) => v - o[a])))))
    .setAttribute('NORMAL', attribute('VEC3', g.normal.map(local)))
    .setAttribute('TEXCOORD_0', attribute('VEC2', g.uv[0]))
    .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(g.index)).setBuffer(buffer));
  if (g.light) prim.setAttribute('_LIGHT', doc.createAccessor().setType('VEC4').setNormalized(true).setArray(Uint8Array.from(g.light.flat(), (v) => Math.round(v * 255))).setBuffer(buffer));
  const name = `${group}.${mat.getName()}`;
  nodeFor(group).addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  table.push([name, g.index.length / 3]);
}

// ---------------------------------------------------------------- textures
doc.createExtension(EXTTextureWebP).setRequired(true);
const SIDES = { carcass_2108R: 2048, chrome: 1024, outer: 1024, suspention: 1024, wheels: 1024, badges: 512, stickers: 1024, outer_glass_FRONT: 512, outer_glass_REAR: 512, lamp_bulbs: 1024, inner_glass_REAR: 1024, glass: 64 };
const done = new Map();
const picture = async (t, side, quality) => {
  if (!t) return null;
  const key = `${t.getURI()}${t.getName()}${side}`, had = done.get(t) ?? new Map();
  done.set(t, had);
  if (had.has(key)) return had.get(key);
  const image = await sharp(Buffer.from(t.getImage())).resize(side, side, { fit: 'fill' }).webp({ quality, alphaQuality: 95, effort: 6, smartSubsample: true }).toBuffer();
  const made = doc.createTexture(t.getName()).setImage(image).setMimeType('image/webp');
  had.set(key, made);
  return made;
};
for (const mat of looks.values()) {
  const name = mat.getName(), side = SIDES[name];
  for (const e of mat.listExtensions()) mat.setExtension(e.extensionName, null);
  mat.setDoubleSided(true);
  if (!side) continue; // the cabin's come ready
  mat.setBaseColorTexture(await picture(mat.getBaseColorTexture(), side, 90)).setNormalTexture(await picture(mat.getNormalTexture(), Math.min(side, 1024), 90));
  mat.setMetallicRoughnessTexture(await picture(mat.getMetallicRoughnessTexture(), Math.min(side, 1024), 84)).setOcclusionTexture(null);
}
look('outer_glass_FRONT').setBaseColorFactor([1, 1, 1, .5]).setMetallicFactor(0).setRoughnessFactor(.06).setMetallicRoughnessTexture(null);
look('outer_glass_REAR').setBaseColorFactor([1, 1, 1, .8]).setMetallicFactor(0).setRoughnessFactor(.12).setMetallicRoughnessTexture(null);
look('lamp_bulbs').setBaseColorFactor([.55, .58, .6, .3]).setMetallicFactor(0).setRoughnessFactor(.2).setMetallicRoughnessTexture(null);
look('inner_glass_REAR').setBaseColorFactor([1, 1, 1, .9]).setMetallicFactor(0).setRoughnessFactor(.35).setMetallicRoughnessTexture(null);
// (as a metal it only dims what is behind it: lit like paint it would lie before the eyes as a grey veil)
look('glass').setBaseColorFactor([.8, .86, .84, .22]).setMetallicFactor(1).setRoughnessFactor(.08).setMetallicRoughnessTexture(null);
// lacquer over dark blue; the model has it as a metal under a clear coat, which would be black here
look('carcass_2108R').setMetallicFactor(.3).setRoughnessFactor(.36);
look('stickers').setAlphaMode('MASK').setAlphaCutoff(.5).setDoubleSided(false); // from inside an open door only the metal they are on is seen
extra.textures?.();

await doc.transform(prune(), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 16 }));
await io.write(to, doc);
table.sort((a, b) => b[1] - a[1]);
console.log(table.map(([n, t]) => `${String(t).padStart(7)} ${n}`).join('\n'));
console.log({ triangles: table.reduce((s, [, t]) => s + t, 0), meshes: table.length, textures: root.listTextures().length, MB: +(root.listTextures().reduce((s, t) => s + t.getImage().length, 0) / 1e6).toFixed(2) });
