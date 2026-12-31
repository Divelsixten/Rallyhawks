// The co-driver as downloaded from Sketchfab (see CREDITS.md), made small: the skeleton stays, so that the game can seat him;
// the walk, the stick and all textures but the colour go.
// npm i --no-save sharp && node tools/convert/passenger.mjs <figure.glb> public/assets/passenger.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt, prune, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , from, to] = process.argv;
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot();
root.listAnimations().forEach((a) => a.dispose());
for (const m of root.listMaterials()) m.setNormalTexture(null).setMetallicRoughnessTexture(null).setOcclusionTexture(null).setMetallicFactor(0).setRoughnessFactor(1);
// what he carries hangs on a bone of its own: he needs his hands for the map
const skin = root.listSkins()[0], stick = skin.listJoints().findIndex((j) => /^BIT_/.test(j.getName()));
for (const p of root.listMeshes().flatMap((m) => m.listPrimitives())) {
  const joints = p.getAttribute('JOINTS_0'), weights = p.getAttribute('WEIGHTS_0'), index = p.getIndices(), keep = [];
  const held = (i) => { const j = joints.getElement(i, []), w = weights.getElement(i, []); return j.reduce((sum, k, n) => sum + (k === stick ? w[n] : 0), 0) > .5; };
  for (let t = 0; t < index.getCount(); t += 3) {
    const tri = [0, 1, 2].map((k) => index.getScalar(t + k));
    if (!tri.some(held)) keep.push(...tri);
  }
  console.log('triangles', index.getCount() / 3, '->', keep.length / 3);
  index.setArray(new Uint32Array(keep));
}
await doc.transform(
  prune({ keepLeaves: true }),
  textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 86, effort: 6 }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
);
await io.write(to, doc);
