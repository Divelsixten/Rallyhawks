// Another player's car takes its dents in the buffers it was first drawn with: WebGPU would read new ones in the old format.
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { BufferAttribute, Mesh, Object3D } from 'three';
import { afterAll, expect, it, vi } from 'vitest';
import { OtherCar } from '../src/net/otherCar';

afterAll(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it.each(['vaz2108', 'fulvia'])('bends the %s in place and makes it whole again', async (id) => {
  vi.stubGlobal('self', globalThis);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) }) });
  vi.spyOn(console, 'error').mockImplementation(() => {}); // no pictures without a browser
  const file = readFileSync(`public/assets/cars/${id}.glb`);
  const { scene } = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
  const car = new (OtherCar as unknown as new (data: unknown, body: Object3D, driver: null) => OtherCar)(JSON.parse(readFileSync(`public/data/cars/${id}.json`, 'utf8')), scene, null);
  const all: { mesh: Mesh; position: BufferAttribute; normal: BufferAttribute; before: Float32Array }[] = [];
  scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const { position, normal } = mesh.geometry.attributes as Record<string, BufferAttribute>;
    all.push({ mesh, position, normal, before: Float32Array.from(position.array) });
  });
  car.knock({ at: [-1.85, .6, .3], dir: [.95, 0, -.3], depth: .16, wide: .5, scrape: 0 });
  const changed = () => all.filter(({ position, before }) => position.array.some((v, i) => Math.abs(v - before[i]) > 1e-6));
  for (const { mesh, position, normal } of all) {
    expect(mesh.geometry.attributes.position).toBe(position);
    expect(mesh.geometry.attributes.normal).toBe(normal);
  }
  expect(changed().length).toBeGreaterThan(0);
  for (const { position } of changed()) expect(position.array).toBeInstanceOf(Float32Array);
  car.repair();
  expect(changed()).toHaveLength(0);
});
