import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { bend, Driver } from '../src/car/driver';

it('bends a limb in the middle, and lengthens one that is too short', () => {
  const from = new Vector3(0, 0, 0), to = new Vector3(0, 0, .5), joint = new Vector3();
  expect(bend(from, to, .3, .3, new Vector3(0, -1, 0), joint)).toBe(1);
  expect(joint.distanceTo(from)).toBeCloseTo(.3, 5);
  expect(joint.distanceTo(to)).toBeCloseTo(.3, 5);
  expect(joint.y).toBeLessThan(-.1);
  expect(bend(from, to.set(0, 0, .66), .3, .3, new Vector3(0, -1, 0), joint)).toBeCloseTo(1.1, 2);
});

it('keeps both hands on the wheel wherever it is turned, and without the helmet before the eyes', async () => {
  const file = readFileSync('public/assets/driver.glb');
  vi.stubGlobal('self', globalThis);
  vi.spyOn(console, 'error').mockImplementation(() => {}); // no pictures without a browser
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '');
  const d = new Driver(gltf.scene);
  for (const wheel of [-4.5, -1.4, -.5, 0, .7, 1.4, 4.5]) {
    d.update(.016, wheel, -8, 6, 1, 0, true);
    for (const far of d.slip) expect(far).toBeLessThan(.002);
  }
  expect(d.root.getObjectByName('helmet')!.visible).toBe(false);
  d.update(.016, 0, 0, 0, 0, 0, false);
  expect(d.root.getObjectByName('helmet')!.visible).toBe(true);
});
