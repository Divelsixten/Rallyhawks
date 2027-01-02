// What lies on the forest floor, from Poly Haven's collection "Pine Forest" (CC0, see CREDITS.md), small enough for the game:
//   woods.glb         one node per thing and level of detail, <name>_0 and <name>_1; metres, the ground at y = 0
//   woods.webp        their colours, one square below the other in the order of LAYERS
//   woodsRelief.webp  their normal maps, the same way
//   frond.webp        two fronds of a fern, one below the other, the stalk on the left
//   needles.webp      the floor itself, tileable, 1.5 m to a side
// npm i --no-save sharp && node tools/convert/woods.mjs <folder with the glTF downloads, one folder each> public/assets
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');
const [, , from, to] = process.argv, SIDE = 768, FLAT = 512;

/** Textures, one layer each: folder and name of its colour picture. */
const LAYERS = [['dead_tree_trunk'], ['tree_stump_01'], ['tree_stump_02'], ['pine_roots', 'pine_roots_a'], ['pine_roots', 'pine_roots_b'], ['rock_moss_set_01'], ['rock_moss_set_02'], ['dry_branches_medium_01']];
/** name in the game, folder, nodes, layer, triangles of the two levels. */
const THINGS = [
  ['trunk', 'dead_tree_trunk', ['dead_tree_trunk'], 0, 3600, 700],
  ['stumpA', 'tree_stump_01', ['tree_stump_01'], 1, 4200, 800],
  ['stumpB', 'tree_stump_02', ['tree_stump_02'], 2, 4200, 800],
  ['rootsA', 'pine_roots', ['pine_roots_a'], 3, 4000, 900],
  ['rootsB', 'pine_roots', ['pine_roots_b'], 4, 4000, 900],
  ['rockA', 'rock_moss_set_01', ['rock_moss_set_01_rock03'], 5, 1100, 240],
  ['rockB', 'rock_moss_set_01', ['rock_moss_set_01_rock05'], 5, 1300, 260],
  ['rockC', 'rock_moss_set_02', ['rock_moss_set_02_rock12'], 6, 1100, 240],
  ['rockD', 'rock_moss_set_02', ['rock_moss_set_02_rock09'], 6, 1100, 240],
  ['branches', 'dry_branches_medium_01', ['dry_branches_medium_01_a', 'dry_branches_medium_01_b', 'dry_branches_medium_01_c'], 7, 1100, 300],
];

await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const all = new Document(), scene = all.createScene('woods'), buffer = all.createBuffer();
const file = (folder, end) => join(from, folder, readdirSync(join(from, folder)).find((f) => f.endsWith(end)));

for (const [name, folder, nodes, layer, ...targets] of THINGS) {
  const root = (await io.read(file(folder, '.gltf'))).getRoot(), P = [], N = [], T = [], I = [];
  nodes.forEach((n, i) => {
    const node = root.listNodes().find((q) => q.getName() === n), at = nodes.length > 1 ? [(i - 1) * .22, 0, (i - 1) * .1] : [0, 0, 0];
    for (const p of node.getMesh().listPrimitives()) {
      const base = P.length / 3, [a, b, c] = ['POSITION', 'NORMAL', 'TEXCOORD_0'].map((k) => p.getAttribute(k)), turn = i * 1.1, C = Math.cos(turn), S = Math.sin(turn);
      const put = (to, [x, y, z], [dx, dy, dz]) => to.push(x * C + z * S + dx, y + dy, z * C - x * S + dz);
      for (let k = 0; k < a.getCount(); k++) { put(P, a.getElement(k, []), at); put(N, b.getElement(k, []), [0, 0, 0]); T.push(...c.getElement(k, [])); }
      for (const v of p.getIndices().getArray()) I.push(base + v);
    }
  });
  const pos = new Float32Array(P), attrs = new Float32Array(P.length / 3 * 5);
  for (let k = 0; k < P.length / 3; k++) attrs.set([N[3 * k], N[3 * k + 1], N[3 * k + 2], T[2 * k], T[2 * k + 1]], 5 * k);
  targets.forEach((target, level) => {
    const [index, error] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(I), pos, 3, attrs, 5, [.3, .3, .3, .6, .6], null, target * 3, 1, name === 'branches' ? [] : ['Prune']);
    const map = new Map(), out = Uint32Array.from(index, (v) => map.get(v) ?? (map.set(v, map.size), map.size - 1)), of = [...map.keys()];
    const make = (type, data) => all.createAccessor().setType(type).setArray(data).setBuffer(buffer);
    const prim = all.createPrimitive().setIndices(make('SCALAR', out.length && map.size < 65536 ? new Uint16Array(out) : out))
      .setAttribute('POSITION', make('VEC3', new Float32Array(of.flatMap((v) => P.slice(3 * v, 3 * v + 3)))))
      .setAttribute('NORMAL', make('VEC3', new Float32Array(of.flatMap((v) => N.slice(3 * v, 3 * v + 3)))))
      .setAttribute('TEXCOORD_0', make('VEC2', new Float32Array(of.flatMap((v) => T.slice(2 * v, 2 * v + 2)))));
    scene.addChild(all.createNode(`${name}_${level}`).setMesh(all.createMesh(name).addPrimitive(prim)).setExtras({ layer }));
    console.log(name, level, index.length / 3, 'triangles', map.size, 'points, error', error.toFixed(3));
  });
}
await all.transform(meshopt({ encoder: MeshoptEncoder, level: 'high' }));
await io.write(join(to, 'woods.glb'), all);

const picture = (folder, part) => join(from, folder, 'textures', readdirSync(join(from, folder, 'textures')).find((f) => f.includes(part)));
const stack = async (side, part, quality, name) => {
  const tiles = await Promise.all(LAYERS.map(async ([folder, own = ''], i) => ({ input: await sharp(picture(folder, own + (own ? `_${part}` : part))).resize(side, side).png().toBuffer(), left: 0, top: i * side })));
  await sharp({ create: { width: side, height: side * LAYERS.length, channels: 3, background: '#000' } }).composite(tiles).webp({ quality }).toFile(join(to, name));
};
await stack(SIDE, 'diff', 74, 'woods.webp');
await stack(FLAT, 'nor_gl', 74, 'woodsRelief.webp');
const fronds = await Promise.all([[318, 22, 151, 760], [728, 109, 132, 810]].map(async ([left, top, width, height], i) => {
  const cut = (part) => sharp(picture('fern_02', part)).extract({ left, top, width, height });
  const [alpha, colour] = await Promise.all(['alpha', 'diff'].map((part) => cut(part).toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  const rgba = Buffer.alloc(width * height * 4);
  for (let k = 0; k < width * height; k++) {
    for (let c = 0; c < 3; c++) rgba[4 * k + c] = colour.data[colour.info.channels * k + c];
    rgba[4 * k + 3] = alpha.data[alpha.info.channels * k];
  }
  const joined = await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
  return { input: await sharp(joined).rotate(90).flop().resize(504, 122, { fit: 'fill' }).png().toBuffer(), left: 4, top: 128 * i + 3 };
}));
await sharp({ create: { width: 512, height: 256, channels: 4, background: { r: 50, g: 80, b: 20, alpha: 0 } } }).composite(fronds).webp({ quality: 82, exact: true }).toFile(join(to, 'frond.webp'));
await sharp(picture('forest_leaves_04', 'diff')).resize(1024, 1024).webp({ quality: 72 }).toFile(join(to, 'needles.webp'));
