import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { airU } from '../src/look/airLight';
import { resolveCondition } from '../src/look/conditions';
import { fogU } from '../src/look/fog';
import { postU } from '../src/look/post';
import { U } from '../src/look/uniforms';
import { AirLight, gloom, lightOf, sunshine } from '../src/look/weatherLight';
import { cloudNoise } from '../src/world/clouds';
import { boltPath } from '../src/world/lightning';
import { mulberry32 } from '../src/world/numbers';
import { AIRS, WEATHERS } from '../src/world/weather';

const evening = resolveCondition(JSON.parse(readFileSync('public/data/conditions.json', 'utf8')), 'afternoon');
/** Share of a thing `far` metres away on level ground that still shows through the fog. */
const shows = (kind: keyof typeof AIRS, far: number): number => { const l = lightOf(evening, AIRS[kind]); return Math.max(l.clear, 2 ** (-l.density * Math.LN2 * Math.max(0, far - l.start))); };

describe('light of the weather', () => {
  it('is the evening itself under a clear sky', () => {
    const l = lightOf(evening, AIRS.clear);
    expect([l.sun, l.grey, l.veil, l.cap, l.shut, l.rise]).toEqual([1, 0, 0, 0, 0, 15]);
    expect([l.density, l.falloff, l.start, l.hemi, l.bias, l.contrast, l.white]).toEqual([evening.fog.density, evening.fog.falloff, evening.fog.start, evening.sky.intensity, evening.post.exposureBias, evening.post.contrast, evening.post.whiteTemp]);
    expect(l.fog).toEqual(evening.fog.inscatter);
    expect(l.sunColor).toEqual(evening.sun.color);
    expect(gloom(AIRS.clear)).toBe(0);
  });

  it('loses the sun under closed clouds, and only gaps in lighter ones let it through', () => {
    for (const kind of ['rain', 'storm', 'fog'] as const) expect(sunshine(AIRS[kind], 1)).toBeLessThan(.01);
    expect(sunshine(AIRS.cloudy, 0)).toBeLessThan(.1);
    expect(sunshine(AIRS.cloudy, 1)).toBeGreaterThan(.2);
    let last = 1;
    for (let cover = .05; cover <= 1; cover += .05) { const s = sunshine({ ...AIRS.clear, cover }, 0); expect(s).toBeLessThanOrEqual(last); last = s; }
  });

  it('shuts the view in fog at 120 to 200 m and leaves the road ahead to be seen in every weather', () => {
    expect(shows('fog', 120)).toBeGreaterThan(.05);
    expect(shows('fog', 200)).toBeLessThan(.05);
    for (const kind of WEATHERS) expect(shows(kind, 40)).toBeGreaterThan(.4);
    expect(shows('storm', 1500)).toBeLessThan(.1);
    expect(shows('rain', 500)).toBeLessThan(shows('cloudy', 500));
  });

  it('touches nothing in clear weather, and gives the evening back when the clouds are gone', () => {
    const sun = new THREE.DirectionalLight(), sky = new THREE.HemisphereLight(), air = new AirLight(), scale = { exposure: .94, sky: 1.35 };
    let back = 0;
    const step = (kind: keyof typeof AIRS, flash = 0) => air.update(.05, evening, AIRS[kind], flash, sun, sky, scale, () => back++);
    const now = () => JSON.stringify([fogU.density, fogU.color, postU.exposure, postU.whiteBalance, U.skyColor].map((u) => u.value)), before = now(), lit = sun.intensity;
    step('clear');
    expect(now()).toBe(before);
    expect([sun.intensity, back]).toEqual([lit, 0]);
    step('storm');
    expect(airU.sun.value).toBeLessThan(.01);
    const dark = sky.intensity;
    step('storm', 1);
    expect(sky.intensity).toBeGreaterThan(dark + 3);
    step('clear');
    step('clear');
    expect([back, airU.sun.value, airU.grey.value, airU.veil.value, airU.flash.value]).toEqual([1, 1, 0, 0, 0]);
  });
});

describe('clouds', () => {
  it('are made of noise that repeats without a seam', () => {
    const size = 48, n = cloudNoise(size), at = (x: number, y: number, z: number, c: number) => n[2 * ((z * size + y) * size + x) + c];
    for (const c of [0, 1]) {
      const jump = [0, 1, 2].map((axis) => (i: number) => {
        let most = 0;
        for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) { const p = [a, b], q = [...p]; p.splice(axis, 0, i); q.splice(axis, 0, (i + 1) % size); most = Math.max(most, Math.abs(at(p[0], p[1], p[2], c) - at(q[0], q[1], q[2], c))); }
        return most;
      });
      for (const j of jump) expect(j(size - 1)).toBeLessThanOrEqual(Math.max(...Array.from({ length: size - 1 }, (_, i) => j(i))) * 1.1);
      const all = n.filter((_, i) => i % 2 === c);
      expect([Math.min(...all), Math.max(...all)]).toEqual([0, 255]);
    }
  });
});

describe('lightning', () => {
  it('runs from the clouds to the ground without a break, and has branches', () => {
    for (let seed = 1; seed < 9; seed++) {
      const bands = boltPath(mulberry32(seed)), ends = new Set(bands.map((b) => `${b[2]},${b[3]}`));
      expect(Math.min(...bands.map((b) => b[3]))).toBeLessThanOrEqual(0);
      expect(bands.filter((b) => !(b[0] === 0 && b[1] === 1) && !ends.has(`${b[0]},${b[1]}`))).toEqual([]);
      expect(bands.some((b) => b[5] < .5)).toBe(true);
      expect(bands.length).toBeLessThan(900);
      expect(Math.max(...bands.map((b) => Math.abs(b[2])))).toBeLessThan(.8);
    }
  });
});
