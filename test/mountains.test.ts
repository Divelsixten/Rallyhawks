import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { lightDir } from '../src/look/conditions';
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
