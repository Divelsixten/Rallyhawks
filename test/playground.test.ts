import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createWorld, initPhysics } from '../src/sim/physics';
import { buildPlayground, DEM_RES, HALF_WORLD, HEIGHT_RES, WATER_Y, WORLD_SIZE, meadowDryness, poppyPatchAt, type DemMeta, type Playground, type SteppeDem } from '../src/world/playground';
import type { WheelState } from '../src/sim/vehicle';
import { HALF, Soil } from '../src/world/soil';
import { gridToWorld } from '../src/world/terrain';

function loadDem(): SteppeDem {
  const meta = JSON.parse(readFileSync('public/data/altai-dem.json', 'utf8')) as DemMeta;
  const toU16 = (p: string) => {
    const b = readFileSync(p);
    return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  return { meta, valley: toU16('public/data/altai-dem.bin'), horizon: toU16('public/data/altai-horizon.bin'), course: JSON.parse(readFileSync('public/data/altai-course.json', 'utf8')) };
}

let world: ReturnType<typeof createWorld>;
let pg: Playground;
let rapier: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => {
  rapier = await initPhysics();
  world = createWorld(rapier);
  pg = buildPlayground(loadDem(), rapier, world);
  world.step();
}, 40_000); // builds the whole world
afterAll(() => world.free());

describe('Altai circuit', () => {
  it('keeps dryness and poppy masks within [0, 1]', () => {
    for (const [x, z] of [[0, 0], [220, -140], [-310, 260], [400, 120]]) {
      for (const v of [meadowDryness(x, z, 12), poppyPatchAt(x, z)]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('is a dry 5.6 km lap that breathes between 6 and 14 m', () => {
    expect(pg.lapLengthM).toBeGreaterThan(5400);
    expect(pg.lapLengthM).toBeLessThan(5700);
    const { loop, forks } = pg.course;
    const width = loop.map((s) => 2 * s.half);
    expect(Math.min(...width)).toBeCloseTo(6, 1);
    expect(Math.max(...width)).toBeCloseTo(14, 1);
    for (const s of [...loop, ...forks.flat()]) {
      expect(pg.heightAt(s.x, s.z)).toBeGreaterThan(WATER_Y + .8);
      expect(pg.surfaceAt(null as never, undefined, new THREE.Vector3(s.x, 0, s.z))).toBe('gravel');
    }
    // a fork is shorter than the road it bypasses
    for (const [i, f] of loadDem().course.forks.entries()) expect(forks[i].at(-1)!.s - 48).toBeLessThan(f.to - f.from);
  });

  it('keeps the ribbon level across and free of steps along the road', () => {
    const { loop } = pg.course;
    loop.forEach((s, i) => {
      const at = (l: number) => pg.heightAt(s.x - s.tz * l, s.z + s.tx * l);
      expect(Math.abs(at(-s.half * .9) - at(s.half * .9))).toBeLessThan(.6);
      const next = loop[(i + 1) % loop.length];
      expect(Math.abs(pg.heightAt(next.x, next.z) - at(0)) / 4).toBeLessThan(.3);
    });
  });
});

describe('Altai ground', () => {
  it('gives the wheels, the plants and the mesh the same surface', () => {
    const { data } = pg.heightTex.image;
    let state = 7;
    const r = () => (state = (state * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 400; i++) {
      const x = (r() - .5) * (WORLD_SIZE - 4), z = (r() - .5) * (WORLD_SIZE - 4), y = pg.heightAt(x, z);
      if (pg.soil.locate(x, z, 3)) continue; // lowered under the living soil
      const ray = new rapier.Ray({ x, y: y + .4, z }, { x: 0, y: -1, z: 0 });
      const hit = world.castRay(ray, 2, true, undefined, undefined, undefined, undefined, (c) => c.shapeType() === rapier.ShapeType.HeightField);
      expect(hit!.timeOfImpact).toBeCloseTo(.4, 2);
      const u = Math.round((x / WORLD_SIZE + .5) * DEM_RES), v = Math.round((z / WORLD_SIZE + .5) * DEM_RES), k = 4 * (u + v * HEIGHT_RES);
      const decoded = pg.minY + (pg.maxY - pg.minY) * (256 * data![k] + data![k + 1]) / 65535;
      expect(decoded).toBeCloseTo(pg.heightAt(gridToWorld(u), gridToWorld(v)), 1);
    }
    expect(pg.heightTex.magFilter).toBe(THREE.NearestFilter);
  });

  it('meets the plain ground all around the living soil', () => {
    const { soil } = pg;
    for (let s = 0; s <= soil.length; s += .5) for (const l of [-HALF + .03, HALF - .03]) expect(Math.abs(soil.h[soil.index(s, l)])).toBeLessThan(.012);
    for (let l = -HALF; l < HALF; l += .1) for (const s of [.02, soil.length - .02]) expect(Math.abs(soil.h[soil.index(s, l)])).toBeLessThan(.012);
    for (const h of soil.h) if (!(h > -.27 && h < .3)) throw new Error(`soil at ${h} m`);
    for (const [s, l] of [[12.3, 2.2], [219.9, -5], [471.7, 6.4], [803, 0]]) {
      const back = soil.locate(...soil.world(s, l))!;
      expect(back.s).toBeCloseTo(s, 1);
      expect(back.l).toBeCloseTo(l, 2);
    }
  });

  it('covers the whole forest, stays open where the fork joins and shows each cell in one place', () => {
    const { soil } = pg, { width, height } = soil.texture.image, seen = new Set<string>();
    expect(soil.length).toBe(880);
    expect(height).toBeLessThanOrEqual(8192); // the smallest limit of any WebGPU device
    for (let s = .02; s < soil.length; s += 1) for (const l of [-7.98, 0, 7.98]) {
      const [u, v] = soil.texel(s, l);
      expect(u > 0 && u < 1 && v > 0 && v < 1).toBe(true);
      seen.add(`${Math.floor(u * width)},${Math.floor(v * height)}`);
    }
    expect(seen.size).toBe(3 * soil.length);
    let checked = 0;
    for (const p of pg.course.forks[0]) {
      const at = soil.locate(p.x, p.z);
      if (!at || Math.abs(at.l) > 7) continue;
      expect(soil.edge(at.s, at.l)).toBeLessThan(-1);
      checked++;
    }
    expect(checked).toBeGreaterThan(8);
  });

  it('carries on into the fork through the forest, level with the road\'s own map', () => {
    const [main, fork] = pg.soils.maps;
    expect(pg.soils.maps.length).toBe(2);
    let inFork = 0;
    for (const p of pg.course.forks[0]) {
      const at = fork.locate(p.x, p.z);
      if (!at) continue; // its very ends, on the road
      const margin = fork.margin(at.s, at.l), h = fork.h[fork.index(at.s, at.l)];
      if (margin > 3) { expect(fork.weight(at.s, at.l)).toBeCloseTo(1); inFork++; }
      if (margin < .3) { expect(Math.abs(h)).toBeLessThan(.012); expect(main.locate(p.x, p.z, .5)).not.toBeNull(); }
    }
    expect(inFork).toBeGreaterThan(35);
  });

  it('gives way under a sliding wheel, piles the earth up beside it, and does so the same way every time', () => {
    const run = () => {
      const soil = new Soil(pg.course, [2010, 2030], pg.heightAt), before = soil.h.slice();
      const [x0, z0] = soil.world(9, 4), [x1, z1] = soil.world(12, 4);
      const wheel = { inContact: true, contactPoint: new THREE.Vector3(), latSlipCms: 500, longSlipCms: 0 } as WheelState;
      const forward = new THREE.Vector3(x1 - x0, 0, z1 - z0).normalize();
      for (let i = 0; i <= 40; i++) {
        wheel.contactPoint.set(x0 + (x1 - x0) * i / 40, 0, z0 + (z1 - z0) * i / 40);
        soil.work(0, wheel, forward, 1, 1 / 120);
      }
      const change = (l: number) => { let d = 0; for (let s = 9.5; s < 11.5; s += .04) d += soil.h[soil.index(s, l)] - before[soil.index(s, l)]; return d / 50; };
      return { rut: change(4), side: change(4.16), soil };
    };
    const a = run(), b = run();
    expect(a.rut).toBeLessThan(-.015);
    expect(a.side).toBeGreaterThan(.004);
    expect(a.soil.h.every((h, k) => h === b.soil.h[k])).toBe(true);
  });

  it('shows exactly one level of detail per chunk, fine ones near the camera', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-628, 20, -526);
    pg.update(camera);
    const chunks = (pg.group.getObjectByName('steppe-terrain') as THREE.Group).children as THREE.Mesh[];
    const shown = chunks.filter((m) => m.visible);
    expect(shown.length).toBe(chunks.length / 3);
    const triangles = shown.reduce((n, m) => n + m.geometry.index!.count / 3, 0);
    expect(triangles).toBeLessThan(420_000);
  });

  it('joins the distant hills to all four sides of the driveable mesh', () => {
    const edge = (pg.group.getObjectByName('altai-ridges') as THREE.Mesh).geometry.getAttribute('position');
    const n = 4 * DEM_RES / 5;
    for (let i = 0; i < n; i++) {
      const x = edge.getX(i), z = edge.getZ(i);
      expect(Math.max(Math.abs(x), Math.abs(z))).toBeCloseTo(HALF_WORLD, 3);
      expect(edge.getY(i)).toBeCloseTo(pg.heightAt(x, z), 2);
    }
  });

  it('keeps the road clear and the tyre offsets on opposite sides of the centreline', () => {
    const { width, data } = pg.maskTex.image;
    const pixel = (x:number,z:number) => {
      const cell = (n:number) => Math.round((n/WORLD_SIZE+.5)*(width-1));
      return 4*(cell(x) + cell(z)*width);
    };
    for (let s=0;s<pg.lapLengthM;s+=13) {
      const {p,dx,dz} = pg.road.sampleAt(s);
      const centre = pixel(p.x,p.z);
      expect(data![centre]).toBeGreaterThan(250);
      expect(data![centre+3]).toBeLessThan(6);
      const right = pixel(p.x-2.5*dz,p.z+2.5*dx);
      const left = pixel(p.x+2.5*dz,p.z-2.5*dx);
      expect(data![right+1]).toBeGreaterThan(128);
      expect(data![left+1]).toBeLessThan(128);
    }
  });
});
