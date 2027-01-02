import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Cables, CableSpring, cableWeight } from '../src/car/cables';

function tubeLoop(segments = 16): THREE.Mesh {
  // simple U-shaped cable mesh inside the VAZ-2108 dashboard cable box
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(.58, .79, .28),
    new THREE.Vector3(.53, .67, .32),
    new THREE.Vector3(.66, .76, .40),
  ]);
  const geo = new THREE.TubeGeometry(curve, segments, .006, 6, false);
  return new THREE.Mesh(geo);
}

describe('cockpit cables', () => {
  it('pins both sockets firmly and peaks smoothly at the hanging belly', () => {
    expect(cableWeight(0)).toBe(0);
    expect(cableWeight(.05)).toBe(0);
    expect(cableWeight(.95)).toBe(0);
    expect(cableWeight(1)).toBe(0);
    expect(cableWeight(.5)).toBeCloseTo(1, 5);
    // stiff clamped-beam exit: barely bends right next to the socket
    expect(cableWeight(.15)).toBeLessThan(.15);
  });

  it('deflects against G-forces within thick-cable travel and damps landing jolts', () => {
    const short = new CableSpring(.095, 1.1);
    const long = new CableSpring(.175, 3.0);
    expect(short.omega).toBeGreaterThan(long.omega);
    expect(short.limitH).toBeLessThan(long.limitH);

    // hard braking (-12 m/s² ahead) + right corner (+10 m/s² right)
    for (let i = 0; i < 120; i++) {
      short.step(1 / 60, -12, 10, 0);
      long.step(1 / 60, -12, 10, 0);
    }
    expect(short.x).toBeGreaterThan(.003);
    expect(short.z).toBeLessThan(-.003);
    expect(Math.abs(long.x)).toBeLessThanOrEqual(long.limitH + 1e-6);
    expect(Math.abs(long.z)).toBeLessThanOrEqual(long.limitH + 1e-6);

    // hard landing dips down then settles quickly (no floppy pendulum)
    const drop = new CableSpring(.12, 1.1);
    drop.jolt(1.2);
    let minY = 0;
    for (let i = 0; i < 60; i++) {
      drop.step(1 / 60, 0, 0, 0);
      if (drop.y < minY) minY = drop.y;
    }
    expect(minY).toBeLessThan(-.003);
    expect(Math.abs(drop.y)).toBeLessThan(.001);
  });

  it('finds cable loops, moves the belly only inside the cabin, and leaves sockets fixed', () => {
    const mesh = tubeLoop();
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const before = new Float32Array(pos.array as Float32Array);
    const cables = new Cables(mesh);
    expect(cables.count).toBe(1);

    cables.jolt(1.0);
    for (let i = 0; i < 12; i++) cables.update(1 / 60, -10, 8, .02, 70, 4500, 1, true);

    let maxMoved = 0, fixedEnds = 0;
    for (let i = 0; i < pos.count; i++) {
      const dx = pos.getX(i) - before[i * 3];
      const dy = pos.getY(i) - before[i * 3 + 1];
      const dz = pos.getZ(i) - before[i * 3 + 2];
      const d = Math.hypot(dx, dy, dz);
      if (d > maxMoved) maxMoved = d;
      if (d === 0) fixedEnds++;
    }
    expect(maxMoved).toBeGreaterThan(.002);
    expect(maxMoved).toBeLessThan(.02);
    expect(fixedEnds).toBeGreaterThanOrEqual(12);

    // switching back outside restores exact rest geometry
    cables.update(1 / 60, 0, 0, .02, 0, 900, 1, false);
    for (let i = 0; i < before.length; i++) expect((pos.array as Float32Array)[i]).toBeCloseTo(before[i], 6);
  });

  it('finds all 3 cables (red, blue, black) in vaz2108.glb after roundEdges()', async () => {
    const fs = await import('node:fs');
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const { MeshoptDecoder } = await import('three/examples/jsm/libs/meshopt_decoder.module.js');
    const { roundEdges } = await import('../src/car/cabin');

    const prevSelf = (globalThis as Record<string, unknown>).self;
    const prevDoc = (globalThis as Record<string, unknown>).document;
    const prevLoad = THREE.ImageLoader.prototype.load;
    (globalThis as Record<string, unknown>).self = globalThis;
    (globalThis as Record<string, unknown>).document = { createElementNS: () => ({}) };
    THREE.ImageLoader.prototype.load = function (_u, onLoad) { setTimeout(() => onLoad?.({ width: 1, height: 1 } as unknown as HTMLImageElement), 0); return {} as HTMLImageElement; };
    try {
      await MeshoptDecoder.ready;
      const raw = fs.readFileSync('public/assets/cars/vaz2108.glb');
      const gltf = await new Promise<{ scene: THREE.Group }>((res, rej) =>
        new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), '', res as never, rej),
      );
      gltf.scene.updateMatrixWorld(true);
      const salon2 = gltf.scene.getObjectByName('bodysalon_2') as THREE.Mesh;
      salon2.geometry = roundEdges(salon2.geometry, salon2.matrixWorld.clone());
      const pos = salon2.geometry.getAttribute('position') as THREE.BufferAttribute;
      const before = new Float32Array(pos.array as Float32Array);

      const cables = new Cables(salon2);
      expect(cables.count).toBe(3);

      cables.jolt(1.1);
      for (let i = 0; i < 15; i++) cables.update(1 / 60, -10, 9, .03, 85, 5200, 1, true);
      let maxMm = 0, moved = 0;
      for (let i = 0; i < pos.count; i++) {
        const d = Math.hypot(pos.getX(i) - before[i * 3], pos.getY(i) - before[i * 3 + 1], pos.getZ(i) - before[i * 3 + 2]) * salon2.scale.x * 1000;
        if (d > .01) moved++;
        if (d > maxMm) maxMm = d;
      }
      expect(moved).toBeGreaterThan(2000);
      expect(maxMm).toBeGreaterThan(3);
      expect(maxMm).toBeLessThan(20);
    } finally {
      (globalThis as Record<string, unknown>).self = prevSelf;
      (globalThis as Record<string, unknown>).document = prevDoc;
      THREE.ImageLoader.prototype.load = prevLoad;
    }
  });
});
