// The models of the village as downloaded from Sketchfab (see CREDITS.md) in one small file: one node per model, metres,
// +x forward, the ground at y = 0; far fewer triangles; only the colour textures stay, as every surface here is matte.
// Models whose file is missing are left out; the aeroplane goes into a file of its own, public/assets/an2.glb.
// npm i --no-save sharp && node tools/convert/props.mjs <folder with the GLBs> public/assets/village.glb
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { flatten, join as joinMeshes, meshopt, prune, simplify, textureCompress, unpartition, mergeDocuments, weld, dequantize } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

/** file, node, real length of its longest horizontal side (m; the bust: its height), quarter turns to face +x (the scanned bust stands askew), triangles kept, texture size. */
const MODELS = [
  ['kamaz_5330', 'kamaz', 7.1, 1, 1, 1024],
  ['uaz_452', 'uaz', 4.36, 3, .8, 512],
  ['good_old_niva', 'niva', 3.72, 1, .6, 512],
  ['moskvich_407', 'moskvich', 4.06, 3, .6, 512],
  ['mtz_80', 'mtz', 3.82, 3, .8, 256],
  ['old_soviet_bus_stop', 'busstop', 4.4, 1, 1, 512],
  ['an2', 'an2', 18.2, 0, .6, 1024],
  ['bust_of_vladimir_lenin', 'lenin', 2.1, 1 - 38 / 90, .018, 512],
];
const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const all = new Document();
const scene = all.createScene('village');
for (const [file, name, size, turns, ratio, pixels] of MODELS.filter(([file]) => existsSync(join(from, `${file}.glb`)))) {
  const doc = await io.read(join(from, `${file}.glb`)), root = doc.getRoot();
  root.listAnimations().forEach((a) => a.dispose());
  for (const m of root.listMaterials()) {
    m.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setEmissiveTexture(null);
    if (name === 'uaz' && m.getAlphaMode() === 'BLEND') m.setAlphaMode('MASK').setAlphaCutoff(.35); // straw
    for (const e of m.listExtensions()) m.setExtension(e.extensionName, null);
  }
  // the aeroplane: tiny textures are plain colours, so all its small parts can share one material
  if (name === 'an2') for (const m of root.listMaterials()) {
    const map = m.getBaseColorTexture();
    if (!map) continue;
    if (m.getName().startsWith('FUZEL')) { // a mascot that no crop duster ever wore
      const { width: w, height: h } = await sharp(map.getImage()).metadata(), box = (y0, y1) => ({ input: { create: { width: Math.round(w * .11), height: Math.round(h * (y1 - y0)), channels: 3, background: '#ff9900' } }, left: Math.round(w * .107), top: Math.round(h * y0) });
      map.setImage(await sharp(map.getImage()).composite([box(.068, .14), box(.413, .487)]).png().toBuffer()).setMimeType('image/png');
    }
    if (map.getImage().byteLength > 7000) continue;
    const { channels } = await sharp(map.getImage()).stats();
    m.setBaseColorTexture(null).setBaseColorFactor([...channels.slice(0, 3).map((c) => (c.mean / 255) ** 2.2), 1]);
  }
  for (const p of root.listMeshes().flatMap((m) => m.listPrimitives())) for (const s of p.listSemantics()) if (!/^(POSITION|NORMAL|TEXCOORD_0|COLOR_0)$/.test(s)) p.setAttribute(s, null);
  await doc.transform(dequantize(), prune(), flatten(), joinMeshes(), weld());
  if (ratio < 1) await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio, error: .004 }));
  // bake every node into place
  const parts = [];
  root.listNodes().forEach((n) => { if (n.getMesh()) parts.push([n.getWorldMatrix(), n.getMesh()]); });
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  const C = Math.cos(turns * Math.PI / 2), S = Math.sin(turns * Math.PI / 2), turn = ([x, y, z]) => [x * C + z * S, y, z * C - x * S];
  for (const [m, mesh] of parts) for (const p of mesh.listPrimitives()) {
    const at = p.getAttribute('POSITION'), no = p.getAttribute('NORMAL'), v = [];
    for (let i = 0; i < at.getCount(); i++) {
      const [x, y, z] = at.getElement(i, v), q = turn([0, 1, 2].map((k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]));
      at.setElement(i, q);
      q.forEach((c, k) => { low[k] = Math.min(low[k], c); high[k] = Math.max(high[k], c); });
      if (!no) continue;
      const [a, b, c] = no.getElement(i, v), n = turn([0, 1, 2].map((k) => m[k] * a + m[4 + k] * b + m[8 + k] * c)), l = Math.hypot(...n) || 1;
      no.setElement(i, n.map((w) => w / l));
    }
  }
  const scale = size / (name === 'lenin' ? high[1] - low[1] : Math.max(high[0] - low[0], high[2] - low[2]));
  for (const a of new Set(parts.flatMap(([, mesh]) => mesh.listPrimitives().map((p) => p.getAttribute('POSITION'))))) for (let i = 0, v = []; i < a.getCount(); i++) {
    const p = a.getElement(i, v);
    a.setElement(i, [(p[0] - (low[0] + high[0]) / 2) * scale, (p[1] - low[1]) * scale, (p[2] - (low[2] + high[2]) / 2) * scale]);
  }
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 84, resize: [pixels, pixels] }));
  const map = mergeDocuments(all, doc), node = all.createNode(name);
  for (const [, mesh] of parts) node.addChild(all.createNode().setMesh(map.get(mesh)));
  root.listScenes().forEach((s) => map.get(s).dispose());
  scene.addChild(node);
  const tris = parts.reduce((n, [, mesh]) => n + mesh.listPrimitives().reduce((k, p) => k + p.getIndices().getCount() / 3, 0), 0);
  console.log(name, high.map((h, k) => +((h - low[k]) * scale).toFixed(2)).join(' x '), 'm', Math.round(tris), 'triangles', parts.length, 'parts', root.listMaterials().map((m) => `${m.getName()}:${m.getAlphaMode()}${m.getBaseColorTexture() ? '' : ' ' + m.getBaseColorFactor().map((c) => c.toFixed(2))}`).join(' | '));
}
all.getRoot().setDefaultScene(scene);
await all.transform(prune(), unpartition(), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(to, all);
