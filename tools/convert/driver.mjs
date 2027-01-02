// The driver as tools/convert/driver.py leaves him, packed for the web.
// npm i --no-save sharp && node tools/convert/driver.mjs driver-raw.glb public/assets/driver.glb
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
const doc = await io.read(from);
for (const m of doc.getRoot().listMaterials()) m.setOcclusionTexture(null);
const webp = (slots, size, quality) => textureCompress({ encoder: sharp, targetFormat: 'webp', slots, resize: [size, size], quality, effort: 6 });
await doc.transform(prune({ keepLeaves: true }), webp(/baseColor/, 2048, 84), webp(/normal/, 1024, 84), webp(/metallicRoughness/, 1024, 80), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(to, doc);
