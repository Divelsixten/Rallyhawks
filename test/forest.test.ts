import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { QUALITY } from '../src/look/quality';
import { fogU } from '../src/look/fog';
import type { Felling } from '../src/world/felling';
import { Forest, settled, type Tree } from '../src/world/forest';
import { foliageAtlas } from '../src/world/foliage';
import { SHOT, TREES, VIEWS, frame, portraits, treeGeometry } from '../src/world/trees';

const covered = (data: Uint8Array) => { let n = 0; for (let k = 3; k < data.length; k += 4) if (data[k] > 127) n++; return n / (data.length / 4); };

describe('Trees', () => {
  it('get cheaper with distance and stay inside the frame of their picture', () => {
    for (const o of TREES) {
      const [near, mid, shade] = ([0, 1, 2] as const).map((d) => treeGeometry(o, d)), f = frame(o);
      const count = (g: typeof near) => g.index!.count / 3;
      expect(count(near)).toBeLessThan(3600);
      expect(count(mid)).toBeLessThan(count(near) / 2);
      expect(count(shade)).toBeLessThan(count(mid) * .7);
      const p = near.attributes.position;
      for (let i = 0; i < p.count; i++) {
        expect(p.getY(i)).toBeLessThan(f.tall);
        expect(Math.hypot(p.getX(i), p.getZ(i))).toBeLessThan(f.half * 1.15);
      }
    }
  });

  it('keep their needles in every mip level', () => {
    const levels = foliageAtlas(), full = covered(levels[0].data);
    for (const l of levels.slice(1, 7)) expect(Math.abs(covered(l.data) - full)).toBeLessThan(.06);
  });

  it('each have a picture for the distance, from every side', () => {
    const strip = portraits();
    for (let view = 0; view < VIEWS; view++) TREES.forEach((_, t) => {
      let n = 0;
      for (let y = view * SHOT.height; y < (view + 1) * SHOT.height; y++) for (let x = 0; x < SHOT.width; x++) if (strip.data[4 * (x + t * SHOT.width + y * strip.width) + 3] > 127) n++;
      expect(n / (SHOT.width * SHOT.height)).toBeGreaterThan(.02);
    });
  });
});

describe('the forest around the camera', () => {
  it('moves as few trees to another place as possible', () => {
    expect(settled([1, 2, 3, 4], [4, 3, 2, 1])).toEqual([1, 2, 3, 4]);
    expect(settled([1, 2, 3, 4], [1, 3, 4, 9])).toEqual([1, 9, 3, 4]);
    expect(settled([1, 2, 3, 4, 5], [5, 1, 3])).toEqual([1, 5, 3]);
    expect(settled([1, 2], [7, 8, 2]).sort()).toEqual([2, 7, 8]);
    expect(settled([1, 2], [])).toEqual([]);
  });

  it('is whole on the GPU though only changes are sent', () => {
    let seed = 5;
    const r = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const trees: Tree[] = Array.from({ length: 4000 }, (_, i) => ({ x: r() * 700, y: 0, z: r() * 400 - 200, yaw: r(), scale: 1, stretch: 1, tone: 1, lean: 0, variant: i % TREES.length }));
    fogU.toSun.value.set(.8, .22, .5);
    const felling = { stamp: 0 }, forest = new Forest(trees, QUALITY.medium.plants, felling as Felling), camera = new THREE.PerspectiveCamera(60, 1.8, .1, 1000);
    const meshes: THREE.Mesh[] = [], sent = new Map<THREE.BufferAttribute, { seen: number; gpu: Float32Array }>();
    forest.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh); });
    let bytes = 0;
    /** What three does when it draws the mesh. */
    const draw = (m: THREE.Mesh) => ['aAt', 'aHow', 'aKind'].map((name) => {
      const a = m.geometry.attributes[name] as THREE.BufferAttribute, old = sent.get(a), now = a.array as Float32Array;
      if (!old) sent.set(a, { seen: a.version, gpu: now.slice() });
      else if (old.seen < a.version) {
        for (const { start, count } of a.updateRanges) { old.gpu.set(now.subarray(start, start + count), start); bytes += 4 * count; }
        a.clearUpdateRanges();
        old.seen = a.version;
      }
      return sent.get(a)!.gpu;
    });
    const shown = (name: string) => meshes.filter((m) => m.name === name && m.visible).flatMap((m) => { const [at, how] = draw(m); return Array.from({ length: (m.geometry as THREE.InstancedBufferGeometry).instanceCount }, (_, i) => `${at[4 * i]},${at[4 * i + 2]},${how[4 * i + 3]}`); });
    const key = (t: Tree) => `${Math.fround(t.x)},${Math.fround(t.z)},${Math.fround(t.fall ?? t.lean)}`;
    for (let k = 0; k < 160; k++) {
      const x = 100 + k * 1.7;
      camera.position.set(x, 2, Math.sin(k / 20) * 20);
      camera.rotation.y = -Math.PI / 2 + Math.sin(k / 9);
      if (k > 60 && k < 80) { trees[40].fall = trees[900].fall = 1 + k / 300; felling.stamp++; }
      if (k === 110) { trees[40].fall = undefined; felling.stamp++; }
      forest.update(camera);
      if (k % 4 === 1) continue; // the mirrors draw less often
      const far = shown('trees-far'), back = shown('trees-back'), dark = shown('trees-shade');
      expect(new Set(far)).toEqual(new Set(trees.map(key)));
      for (const list of [back, dark, shown('trees-near'), shown('trees-mid')]) expect(new Set(list).size).toBe(list.length);
      const reach = 136 * QUALITY.medium.plants.reach, near = trees.filter((t) => Math.hypot(t.x - camera.position.x, t.z - camera.position.z) < reach);
      const has = new Set(back);
      expect(near.every((t) => has.has(key(t)))).toBe(true);
      expect(dark.length).toBeGreaterThan(300);
      const ahead = new Set([...shown('trees-near'), ...shown('trees-mid')]), to = camera.getWorldDirection(new THREE.Vector3());
      for (const t of near) { const d = Math.hypot(t.x - camera.position.x, t.z - camera.position.z); if (((t.x - camera.position.x) * to.x + (t.z - camera.position.z) * to.z) / d > .95) expect(ahead.has(key(t))).toBe(true); }
    }
    expect(bytes / 160).toBeLessThan(25_000); // all of them together are 190 kB
  }, 30_000);
});
