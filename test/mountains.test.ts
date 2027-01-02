import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { lightDir } from '../src/look/conditions';
import { hillsGeometry, hillTrees, readHills, type HillsMeta } from '../src/world/hills';
import { ringGeometry, RINGS, skylineOf, type RangesMeta } from '../src/world/mountains';
import { buildPanorama } from '../src/world/panorama';

const meta = JSON.parse(readFileSync('public/assets/mountains.json', 'utf8')) as RangesMeta, lines = meta.parts.map((p) => skylineOf(p, meta));

describe('the ranges on the skyline', () => {
  it('are painted for the sun of the game', () => {
    const { sun } = JSON.parse(readFileSync('public/data/conditions.json', 'utf8')).defaults as { sun: { pitch: number; yaw: number } };
    expect(lightDir(sun.pitch, sun.yaw).negate().distanceTo(new THREE.Vector3().fromArray(meta.sun))).toBeLessThan(.001);
  });

  it('close all around, at sensible heights, and stay small', () => {
    expect(meta.parts).toHaveLength(6);
    const g = meta.gutter, wide = meta.sheet[0];
    meta.parts.forEach((p, i) => {
      expect(lines[i]).toHaveLength(wide);
      expect(p.row + p.rows).toBeLessThanOrEqual(meta.sheet[1]);
      expect(Math.max(...lines[i])).toBeLessThan(12);
      // a half ends where the other one of its range begins
      const other = lines[meta.parts.findIndex((q) => q.range === p.range && q.half !== p.half)];
      expect(Math.abs(lines[i][wide - g] - other[g])).toBeLessThan(.01);
    });
    expect(statSync('public/assets/mountains.webp').size + statSync('public/assets/mountains.json').size).toBeLessThan(600_000);
  });

  it('become rings that reach over their skyline, the farthest drawn first', () => {
    const g = ringGeometry(meta, lines), at = g.getAttribute('position'), sky = g.getAttribute('aSkyline'), index = g.index!, far: number[] = [];
    expect(index.count / 3).toBeLessThan(5000);
    for (let k = 0; k < index.count; k += 300) far.push(Math.hypot(at.getX(index.getX(k)), at.getZ(index.getX(k))));
    expect(far).toEqual([...far].sort((a, b) => Math.round(b - a)));
    expect(far[0]).toBeCloseTo(RINGS[2], 0);
    const highest = meta.parts.map(() => -9);
    for (let k = 0; k < sky.count; k++) { const i = Math.floor(sky.getX(k) * meta.parts.length); highest[i] = Math.max(highest[i], sky.getY(k)); }
    highest.forEach((h, i) => expect(h, `part ${i}`).toBeGreaterThanOrEqual(Math.max(...lines[i])));
  });

  it('have plain ones in their place until the picture is there', () => {
    const detail = new THREE.DataTexture(new Uint8Array(4), 1, 1), group = buildPanorama(900, 72, () => 5, () => 5, () => 0, 9000, detail);
    expect(group.getObjectByName('altai-mountains')!.visible).toBe(false);
    const parts = group.children.filter((o) => o.name === 'altai-ridges') as THREE.Mesh[];
    expect(parts.reduce((n, m) => n + m.geometry.index!.count / 3, 0)).toBe(83 * 288 * 2);
    expect(parts.every((m) => m.geometry.drawRange.count === Infinity)).toBe(true);
  });
});

describe('the hills in front of them', () => {
  const meta = JSON.parse(readFileSync('public/assets/hills.json', 'utf8')) as HillsMeta, raw = readFileSync('public/assets/hills.bin');
  const { columns: n, rows } = meta;
  const edge = (x: number, z: number) => 20 + x / 90 + z / 150, hills = readHills(meta, new Uint8Array(raw).buffer, new THREE.Texture());

  it('are painted for the sun of the game, and stay small', () => {
    const { sun } = JSON.parse(readFileSync('public/data/conditions.json', 'utf8')).defaults as { sun: { pitch: number; yaw: number } };
    expect(lightDir(sun.pitch, sun.yaw).negate().distanceTo(new THREE.Vector3().fromArray(meta.sun))).toBeLessThan(.001);
    expect(statSync('public/assets/hills.webp').size + raw.byteLength).toBeLessThan(900_000);
  });

  it('begin on the border of the square and close all around', () => {
    const { position, uvs } = hillsGeometry(hills, 900, edge), last = n * 3;
    for (let i = 0; i < n; i += 7) {
      const [x, y, z] = position.subarray(3 * i);
      expect(Math.max(Math.abs(x), Math.abs(z))).toBeCloseTo(900, 3);
      expect(y).toBeCloseTo(edge(x, z), 3);
    }
    for (let j = 0; j < rows; j++) for (let c = 0; c < 3; c++) expect(position[j * (n + 1) * 3 + c]).toBe(position[j * (n + 1) * 3 + last + c]);
    expect([uvs[0], uvs[2 * n]]).toEqual([0, 1]);
  });

  it('are as fine as they need to be, without holes', () => {
    const { position, index } = hillsGeometry(hills, 900, edge), kept = index.flat(), mesh = new THREE.BufferGeometry();
    expect(kept.length / 3).toBeLessThan(86_400); // what the plain hills before them took
    mesh.setAttribute('position', new THREE.BufferAttribute(position, 3));
    const all: number[] = [];
    for (let j = 1; j < rows; j++) for (let i = 0; i < n; i++) { const k = i + j * (n + 1), l = k - n - 1; all.push(l, l + 1, k, k, l + 1, k + 1); }
    // every edge has a triangle on both sides, but for the two ends and what lies under the lake
    const edges = new Map<string, number>(), at = (k: number) => [0, 1, 2].map((c) => position[3 * k + c].toFixed(2)).join();
    for (let t = 0; t < kept.length; t++) { const key = [at(kept[t]), at(kept[t % 3 === 2 ? t - 2 : t + 1])].sort().join('|'); edges.set(key, (edges.get(key) ?? 0) + 1); }
    for (const [key, count] of edges) {
      const ends = key.split('|').map((p) => p.split(',').map(Number)), r = ends.map(([x, , z]) => Math.hypot(x, z));
      if (count !== 2 && ends.every(([, y]) => y > 0)) expect(ends.every(([x, , z]) => Math.max(Math.abs(x), Math.abs(z)) < 900.1) || r.every((d) => d > 6479), key).toBe(true);
    }
    const first = (list: number[], ray: THREE.Ray) => {
      let best = Infinity;
      const [a, b, c, p] = [0, 1, 2, 3].map(() => new THREE.Vector3());
      for (let t = 0; t < list.length; t += 3) {
        [a, b, c].forEach((q, i) => q.fromArray(position, 3 * list[t + i]));
        if (ray.intersectTriangle(a, b, c, false, p)) best = Math.min(best, p.distanceTo(ray.origin));
      }
      return best;
    };
    for (const [x, y, z, a, e] of [[0, 45, 0, 4.2, .02], [-850, 12, 850, 5.5, .03], [850, 95, -850, 5, .01], [200, 75, -700, 4.5, .05], [-384, 20, 382, 2.8, .01], [850, 60, 0, .1, 0]]) {
      const ray = new THREE.Ray(new THREE.Vector3(x, y, z), new THREE.Vector3(Math.cos(a), e, Math.sin(a)).normalize()), full = first(all, ray);
      if (full < 6000) expect(Math.abs(first(kept, ray) / full - 1)).toBeLessThan(.06);
    }
  });

  it('carry the woods on beyond the border, on the ground and out of the lake', () => {
    const trees = hillTrees(hills, 900, edge), { position } = hillsGeometry(hills, 900, edge), far = trees.map((t) => Math.hypot(t.x, t.z));
    expect(trees.length).toBe(meta.trees);
    expect(trees.length).toBeGreaterThan(1000);
    expect(trees.length).toBeLessThan(5000);
    trees.forEach((t, k) => {
      expect(Math.max(Math.abs(t.x), Math.abs(t.z))).toBeGreaterThan(900);
      expect(t.y).toBeGreaterThan(0);
      if (k % 60) return;
      let near = 0, best = Infinity;
      for (let i = 0; i < position.length; i += 3) { const d = (position[i] - t.x) ** 2 + (position[i + 2] - t.z) ** 2; if (d < best) { best = d; near = position[i + 1]; } }
      expect(Math.abs(t.y - near), `${t.x} ${t.z}`).toBeLessThan(25);
    });
    // thinning out
    expect(far.filter((r) => r < 1400).length).toBeGreaterThan(2 * far.filter((r) => r > 1500).length);
  });
});
