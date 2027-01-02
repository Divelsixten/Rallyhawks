// Birches after "Birch trees" by Igor_K. (CC BY 4.0, see CREDITS.md): trunk, boughs and where the sprays of leaves hang, for src/world/trees.ts.
// One node birch<n>_<detail> each, y up, the foot at 0, one metre high in all. _PART = wood, light, flex / 2, phase.
// node tools/convert/birches.mjs birch_trees.glb public/assets/birches.glb
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const meshes = new Map((await io.read(from)).getRoot().listMeshes().map((m) => [m.getName(), m.listPrimitives()[0]]));
const all = new Document(), scene = all.createScene('birches'), buffer = all.createBuffer(), TILE = [.5, .5]; // the birch's quarter of the foliage atlas

/** Triangles of the wood, one spray in so many is kept, and its size then. */
const LEVELS = [[1500, 1, 1.06], [240, 3, 1.66], [60, 13, 3]];
for (let n = 1; n <= 4; n++) {
  const bark = meshes.get(`birch-${n}_bark_0`), leaves = meshes.get(`birch-${n}_leaves_0`);
  const read = (p, k) => Array.from({ length: p.getAttribute(k).getCount() }, (_, i) => p.getAttribute(k).getElement(i, []));
  const raw = read(bark, 'POSITION'), foot = raw.filter((q) => q[2] < .05), cx = foot.reduce((a, q) => a + q[0], 0) / foot.length, cy = foot.reduce((a, q) => a + q[1], 0) / foot.length;
  const sheets = read(leaves, 'POSITION'), high = Math.max(...sheets.map((q) => q[2])), up = ([x, y, z]) => [(x - cx) / high, z / high, -(y - cy) / high];
  const wood = raw.map(up), woodN = read(bark, 'NORMAL').map(([x, y, z]) => [x, z, -y]), woodUV = read(bark, 'TEXCOORD_0'), cards = [];
  const uvs = read(leaves, 'TEXCOORD_0'), at = sheets.map(up), wide = Math.max(...at.map(([x, , z]) => Math.hypot(x, z)));
  for (let k = 0; k < at.length; k += 4) {
    const c = []; // corners: top left, top right, bottom left, bottom right
    for (let j = k; j < k + 4; j++) c[Math.round(uvs[j][0]) + 2 * Math.round(uvs[j][1])] = at[j];
    cards.push(c);
  }
  console.log(`birch${n}`, 'widest', wide.toFixed(3), 'lowest leaf', Math.min(...at.map((q) => q[1])).toFixed(3), 'trunk', (Math.max(...foot.map((q) => Math.hypot(q[0] - cx, q[1] - cy))) / high).toFixed(4));
  LEVELS.forEach(([target, every, size], level) => {
    const P = [], N = [], T = [], A = [], I = [], flat = new Float32Array(wood.flat()), attrs = new Float32Array(wood.flatMap((_, i) => [...woodN[i], ...woodUV[i]]));
    const [index] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(bark.getIndices().getArray()), flat, 3, attrs, 5, [.2, .2, .2, .1, .1], null, Math.min(target * 3, bark.getIndices().getCount()), 1, level ? ['Prune'] : []);
    const map = new Map();
    for (const v of index) {
      if (!map.has(v)) {
        map.set(v, P.length / 3);
        const d = Math.hypot(wood[v][0], wood[v][2]) / wide;
        P.push(...wood[v]); N.push(...woodN[v]); T.push(...woodUV[v]); A.push(1, .5, .35 * d * d, 0);
      }
      I.push(map.get(v));
    }
    for (let k = 0; k < cards.length; k += every) {
      const c = cards[k], m = [0, 1, 2].map((e) => (c[0][e] + c[1][e]) / 2), base = P.length / 3, f = Math.min(1, Math.hypot(m[0], m[2]) / wide);
      c.forEach((q, j) => {
        P.push(...q.map((v, e) => m[e] + (v - m[e]) * size));
        const s = [q[0], (q[1] - .55) * .6 + .1, q[2]], l = Math.hypot(...s) || 1;
        N.push(...s.map((v) => v / l));
        T.push(TILE[0] + .5 * (.03 + .94 * (j & 1)), TILE[1] + .5 * (.01 + .96 * (j >> 1)));
        A.push(0, Math.min(1, .35 + .6 * f + .2 * Math.max(0, m[1] - .6)) * (j < 2 ? 1 : .8), j < 2 ? .25 : .65, (k * .618) % 1);
      });
      I.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    }
    const make = (type, data) => all.createAccessor().setType(type).setArray(data).setBuffer(buffer), prim = all.createPrimitive().setIndices(make('SCALAR', new Uint16Array(I)));
    for (const [k, type, data] of [['POSITION', 'VEC3', P], ['NORMAL', 'VEC3', N], ['TEXCOORD_0', 'VEC2', T], ['_PART', 'VEC4', A]]) prim.setAttribute(k, make(type, new Float32Array(data)));
    scene.addChild(all.createNode(`birch${n}_${level}`).setMesh(all.createMesh(`birch${n}_${level}`).addPrimitive(prim)));
    console.log('  ', level, I.length / 3, 'triangles');
  });
}
await all.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(to, all);
