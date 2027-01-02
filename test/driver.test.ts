import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { Matrix4, Quaternion, Vector3, type Mesh, type Object3D, type SkinnedMesh } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { bend, Driver } from '../src/car/driver';
import { setShape, SHAPE } from '../src/car/shape';

const load = async (path: string): Promise<Object3D> => {
  const file = readFileSync(path);
  vi.stubGlobal('self', globalThis);
  vi.spyOn(console, 'error').mockImplementation(() => {}); // no pictures without a browser
  return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '')).scene;
};

it('bends a limb in the middle, and lengthens one that is too short', () => {
  const from = new Vector3(0, 0, 0), to = new Vector3(0, 0, .5), joint = new Vector3();
  expect(bend(from, to, .3, .3, new Vector3(0, -1, 0), joint)).toBe(1);
  expect(joint.distanceTo(from)).toBeCloseTo(.3, 5);
  expect(joint.distanceTo(to)).toBeCloseTo(.3, 5);
  expect(joint.y).toBeLessThan(-.1);
  expect(bend(from, to.set(0, 0, .66), .3, .3, new Vector3(0, -1, 0), joint)).toBeCloseTo(1.1, 2);
});

it('keeps both hands on the wheel wherever it is turned, and without the helmet before the eyes', async () => {
  const d = new Driver(await load('public/assets/driver.glb'));
  for (const wheel of [-4.5, -1.4, -.5, 0, .7, 1.4, 4.5]) {
    d.update(.016, wheel, -8, 6, 1, 0, true);
    for (const far of d.slip) expect(far).toBeLessThan(.002);
  }
  expect(d.root.getObjectByName('helmet')!.visible).toBe(false);
  d.update(.016, 0, 0, 0, 0, 0, false);
  expect(d.root.getObjectByName('helmet')!.visible).toBe(true);
});

it('closes his hands round the rim of either car, the thumbs lying on it', async () => {
  const p = new Vector3(), flat = new Matrix4();
  try {
    for (const id of ['vaz2108', 'fulvia'] as const) {
      setShape(id);
      const d = new Driver(await load('public/assets/driver.glb')), { at, tilt, rim, thick } = SHAPE.wheel, suit = d.root.children[0].getObjectByName('driver') as SkinnedMesh;
      d.update(.016, 0, 0, 0, 0, 0, true);
      d.root.updateMatrixWorld(true);
      flat.makeRotationZ(tilt).setPosition(...at).invert().multiply(suit.matrixWorld);
      const { position, skinIndex, skinWeight } = suit.geometry.attributes;
      for (const side of [1, -1]) {
        const hand = suit.skeleton.bones.findIndex((b) => b.name === `Hand${side > 0 ? 'L' : 'R'}`);
        let top = -9, far = 9, inner = 0, outer = 0;
        for (let i = 0; i < position.count; i++) {
          if (skinIndex.getX(i) !== hand || skinWeight.getX(i) < .99) continue;
          suit.getVertexPosition(i, p).applyMatrix4(flat);
          const out = Math.hypot(p.y, p.z), up = Math.atan2(p.y, -side * p.z), d2 = Math.hypot(out - rim, p.x);
          expect(d2, id).toBeGreaterThan(thick - .001);
          if (out < rim - thick) inner++; else if (out > rim + thick) outer++;
          if (up > top) { top = up; far = d2; }
        }
        expect(inner, 'fingers inside the ring').toBeGreaterThan(100);
        expect(outer, 'the palm outside').toBeGreaterThan(100);
        // the highest point is the thumb's tip, well above the fist and on the rim
        expect(top).toBeGreaterThan(.72);
        expect(far).toBeLessThan(thick + .02);
      }
    }
  } finally { setShape('vaz2108'); }
});

it('keeps his wrists nearly straight, also with a hand up on the wheel', async () => {
  const at = (o: Object3D) => new Vector3().setFromMatrixPosition(o.matrixWorld);
  const found: Record<string, number> = {};
  try {
    for (const id of ['vaz2108', 'fulvia'] as const) {
      setShape(id);
      const figure = await load('public/assets/driver.glb'), q = new Quaternion(), last = [0, 0];
      let most = 0;
      figure.updateMatrixWorld(true);
      // which way the back of each hand runs, as its bone sees it
      const hands = ['L', 'R'].map((s) => new Vector3(0, -.98, .2).normalize().applyQuaternion(figure.getObjectByName('Hand' + s)!.getWorldQuaternion(q).invert())), d = new Driver(figure);
      for (let wheel = -4.5; wheel <= 4.5; wheel += .05) {
        d.update(.016, wheel, 0, 0, 0, 0, true);
        d.root.updateMatrixWorld(true);
        ['L', 'R'].forEach((s, i) => {
          const [elbow, wrist] = ['ForeArm', 'Hand'].map((n) => d.root.getObjectByName(n + s)!), bent = at(wrist).sub(at(elbow)).angleTo(hands[i].clone().applyQuaternion(wrist.getWorldQuaternion(q)));
          most = Math.max(most, bent);
          // the left elbow does not go through the door
          if (s === 'L') expect(at(elbow).z, id).toBeGreaterThan(SHAPE.hips[2] - SHAPE.build.room - .005);
          // and no hand jumps
          if (wheel > -4.5) expect(Math.abs(bent - last[i])).toBeLessThan(.12);
          last[i] = bent;
        });
      }
      found[id] = +most.toFixed(3);
    }
    expect(found.vaz2108).toBeLessThan(.45);
    expect(found.fulvia).toBeLessThan(.8);
  } finally { setShape('vaz2108'); }
});

it('sits with his helmet below the roof of either car, however he is thrown about', async () => {
  const BIN = .01, at = (x: number, z: number) => `${Math.round(x / BIN)},${Math.round(z / BIN)}`, v = new Vector3(), corner = [new Vector3(), new Vector3(), new Vector3()], m = new Matrix4();
  try {
    for (const id of ['vaz2108', 'fulvia']) {
      setShape(id);
      const car = await load(`public/assets/cars/${id}.glb`), roof = new Map<string, number>(), d = new Driver(await load('public/assets/driver.glb'));
      car.updateMatrixWorld(true);
      // the lowest metal or cloth above each square centimetre round his head
      car.traverse((o) => {
        const { geometry: g, material } = o as Mesh;
        if (!g || !/^(carcass_2108R|salon_1)$/.test((material as { name: string }).name)) return;
        const p = g.attributes.position, index = g.index!;
        for (let t = 0; t < index.count; t += 3) {
          corner.forEach((c, k) => c.fromBufferAttribute(p, index.getX(t + k)).applyMatrix4(o.matrixWorld));
          const [a, b, c] = corner;
          if ((a.y + b.y + c.y) / 3 < 1.12 || Math.abs((a.z + b.z + c.z) / 3 + .34) > .35 || Math.abs((a.x + b.x + c.x) / 3) > .5) continue;
          const n = Math.ceil(a.distanceTo(b) / .007) + 1, q = Math.ceil(a.distanceTo(c) / .007) + 1;
          for (let i = 0; i <= n; i++) for (let j = 0; i / n + j / q <= 1; j++) {
            v.copy(a).multiplyScalar(1 - i / n - j / q).addScaledVector(b, i / n).addScaledVector(c, j / q);
            roof.set(at(v.x, v.z), Math.min(roof.get(at(v.x, v.z)) ?? 9, v.y));
          }
        }
      });
      for (const [ahead, right] of [[0, 0], [-9, 0], [5, 0], [0, 8], [0, -8]]) {
        for (let i = 0; i < 60; i++) d.update(.016, 0, ahead, right, 0, 0, false);
        for (const far of d.slip) expect(far, id).toBeLessThan(.002);
        d.root.updateMatrixWorld(true);
        let room = 9, over = 0;
        d.root.getObjectByName('helmet')!.traverse((o) => {
          const p = (o as Mesh).geometry?.attributes.position;
          if (p) for (let i = 0; i < p.count; i++) {
            (o as Mesh).getVertexPosition(i, v).applyMatrix4(m.copy(o.matrixWorld));
            const y = v.y > 1.08 ? roof.get(at(v.x, v.z)) : undefined;
            if (y !== undefined) { over++; room = Math.min(room, y - v.y); }
          }
        });
        expect(over, id).toBeGreaterThan(200);
        expect(room, `${id} ${ahead} ${right}`).toBeGreaterThan(.015);
      }
    }
  } finally { setShape('vaz2108'); }
});
