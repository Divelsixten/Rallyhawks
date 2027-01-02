import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import type { Station } from '../src/world/path';
import { puddleAt, setPuddles } from '../src/world/puddles';
import { lowered, NONE, PuddleField } from '../src/world/puddleField';
import { Soil, Soils } from '../src/world/soil';
import { ribbon } from '../src/world/soilGround';
import { Track } from '../src/world/soilTrack';
import { mirroring, soak } from '../src/look/wetLook';
import { float } from 'three/tsl';

// a straight road that falls 7 % for 150 m, runs level and rises again
const height = (x: number) => .07 * Math.max(0, 150 - x) + .07 * Math.max(0, x - 250);
const road: Station[] = Array.from({ length: 101 }, (_, i) => ({ x: i * 4, y: height(i * 4), z: 0, tx: 1, tz: 0, s: i * 4, half: 5, curvature: 0 }));
const soil = new Soil({ stations: road, forest: [-99, 999], forks: [] }, height), { track, puddles } = soil;

/** Depths on a stretch of the road, every 10 cm. */
const depths = (from: number, to: number, full: number) => {
  const out: { x: number; z: number; deep: number }[] = [];
  for (let x = from; x < to; x += .1) {
    soil.need(Math.floor(x / track.step / 125));
    for (let z = -7; z < 7; z += .1) out.push({ x, z, deep: soil.water(x, z, full) ?? 0 });
  }
  return out;
};
const wet = (all: { deep: number }[]) => all.filter((d) => d.deep > .002).length / all.length;

describe('puddles', () => {
  it('stand on the flat, not on the slopes', () => {
    expect(puddles.sheets.filter((p) => p.s > 155 && p.s < 245).length).toBeGreaterThan(10);
    expect(puddles.sheets.filter((p) => p.s < 140 || p.s > 262).length).toBeLessThan(3);
  });

  it('are level, and mostly a few centimetres deep', () => {
    const all = depths(160, 240, 1), some = all.filter((d) => d.deep > .002).map((d) => d.deep).sort((a, b) => a - b);
    expect(wet(all)).toBeGreaterThan(.02);
    expect(wet(all)).toBeLessThan(.3);
    expect(some[some.length >> 1]).toBeGreaterThan(.008);
    expect(some[some.length >> 1]).toBeLessThan(.06);
    expect(some[some.length - 1]).toBeLessThan(.25);
    // inside one sheet the water is as high everywhere, whatever the road does
    const slope = (x: number) => .01 * x, tilted = new PuddleField(new Track({ stations: road.map((r) => ({ ...r, y: slope(r.x) })), forest: [-99, 999], forks: [] }), slope);
    const big = tilted.sheets.find((a) => a.r > 1 && tilted.sheets.every((b) => b === a || Math.abs(a.s - b.s) > 3 || b.y < a.y - .08))!;
    for (const d of [-.4, 0, .4]) expect(slope(big.s + d) + tilted.at(big.s + d, big.l)).toBeCloseTo(big.y, 2);
  });

  it('start small in the deepest ruts, grow with the rain and are gone when it has dried', () => {
    const share = [.3, .6, .85, 1].map((full) => wet(depths(180, 200, full)));
    expect(share[0]).toBeLessThan(share[3] * .2);
    for (let i = 1; i < share.length; i++) expect(share[i]).toBeGreaterThan(share[i - 1]);
    expect(wet(depths(180, 200, 0))).toBe(0);
  });

  it('are as deep for the wheels as in the picture', () => {
    const big = puddles.sheets.filter((p) => p.s > 160 && p.s < 240).sort((a, b) => b.r - a.r)[0], tile = Math.floor(big.s / track.step / 125), geo = ribbon(soil, height, tile, 5, 5), at = geo.getAttribute('position'), along = geo.getAttribute('aAlong');
    soil.need(tile);
    let seen = 0;
    for (let i = 0; i < at.count; i++) {
      const x = at.getX(i), z = at.getZ(i), level = along.getY(i) - lowered(.9), deep = soil.water(x, z, .9)!;
      if (Math.abs(z) > 7.9) continue;
      // the shader takes the same height of the same map
      const k = soil.index(x, z), ground = Math.min(soil.h[k], soil.h[k - 1]), most = Math.max(soil.h[k], soil.h[k - 1]);
      expect(level).toBeCloseTo(puddles.at(x, z) - lowered(.9), 5);
      if (deep > 0) { seen++; expect(deep).toBeLessThan(level - ground + .03); expect(deep).toBeGreaterThan(level - most - .03); }
    }
    expect(seen).toBeGreaterThan(20);
  });

  it('get deeper where a wheel has dug, and answer quickly', () => {
    const spot = depths(160, 240, 1).filter((d) => Math.abs(d.z) < 3).sort((a, b) => b.deep - a.deep)[40], k = soil.index(spot.x, spot.z);
    for (const q of [k - 1, k, k + 1, k - 400, k + 400, k - 401, k + 401, k - 399, k + 399]) soil.h[q] -= .03;
    expect(soil.water(spot.x, spot.z, 1)!).toBeCloseTo(spot.deep + .03, 2);
    const soils = new Soils([soil]);
    setPuddles((x, z) => soils.water(x, z, 1));
    expect(puddleAt(spot.x, spot.z)).toBe(soil.water(spot.x, spot.z, 1));
    expect(puddleAt(5000, 5000)).toBe(0);
    const start = performance.now();
    for (let i = 0; i < 20000; i++) puddleAt(spot.x + i % 7 * .1, spot.z);
    expect(performance.now() - start).toBeLessThan(400);
    setPuddles(() => 0);
  });

  it('leave a road without water alone', () => {
    expect(lowered(0)).toBeGreaterThan(5);
    expect(puddles.at(20, 0)).toBeCloseTo(NONE, 5);
  });
});

describe('wet things', () => {
  it('soaks every lit material once', () => {
    const lit = new THREE.MeshLambertNodeMaterial(), plain = new THREE.MeshBasicNodeMaterial(), g = new THREE.Group();
    g.add(new THREE.Mesh(new THREE.BufferGeometry(), lit), new THREE.Mesh(new THREE.BufferGeometry(), lit), new THREE.Mesh(new THREE.BufferGeometry(), plain));
    soak(g);
    const first = lit.colorNode;
    expect(first).not.toBeNull();
    soak(g);
    expect(lit.colorNode).toBe(first);
    expect(plain.colorNode).toBeNull();
    expect(mirroring(float(.5))).toBeDefined();
  });
});
