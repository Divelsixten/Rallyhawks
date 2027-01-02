import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createWorld, initPhysics } from '../src/sim/physics';
import { buildPlayground, DEM_RES, HALF_WORLD, HEIGHT_RES, WATER_Y, WORLD_SIZE, meadowDryness, poppyPatchAt, type DemMeta, type Playground, type SteppeDem } from '../src/world/playground';
import type { WheelState } from '../src/sim/vehicle';
import { Soil } from '../src/world/soil';
import { NL, RING, ROWS } from '../src/world/soilTrack';
import { AFAR } from '../src/world/meadow';
import { buildDetailMap } from '../src/world/relief';
import { gridToWorld, RANGES, TerrainMesh } from '../src/world/terrain';
import { sorted } from '../src/world/soilGround';
import { INNER } from '../src/world/soilLook';
import { BRACE } from '../src/world/wayside';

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

describe('ground that is coloured with fewer steps', () => {
  it('is far enough away, or has no tree on it', () => {
    expect(RANGES[0]).toBeGreaterThan(AFAR);
    // where no wood is the noise alone must not bring needles: smoothstep(.25, ...) of (g - .5) * .6
    const noise = buildDetailMap().image.data as Uint8Array;
    let most = 0;
    for (let k = 1; k < noise.length; k += 4) most = Math.max(most, noise[k]);
    expect((most / 255 - .5) * .6).toBeLessThan(.25);
    // a wood of a single tree, on the seam of two chunks
    const wood = new Float32Array(HEIGHT_RES ** 2), flat = new Float32Array(HEIGHT_RES ** 2), up = Float32Array.from({ length: 3 * flat.length }, (_, i) => +(i % 3 === 1)), [x, z] = [gridToWorld(300), gridToWorld(330)];
    wood[300 + 330 * HEIGHT_RES] = .1;
    const terrain = new TerrainMesh(flat, up, wood, ({ far, open }) => { const m = new THREE.Material(); m.userData = { far, open }; return m; });
    terrain.update(new THREE.Vector3(x, 2, z));
    const box = new THREE.Box3(), here = new THREE.Vector3(x, 0, z);
    let near = 0;
    for (const m of terrain.group.children as THREE.Mesh[]) {
      box.setFromBufferAttribute(m.geometry.attributes.position as THREE.BufferAttribute);
      const { far, open } = (m.material as THREE.Material).userData, gap = box.distanceToPoint(here);
      expect(open).toBe(gap > 1.7);
      if (m.visible && gap < AFAR) { near++; expect(far).toBe(false); }
      if (m.visible && gap > 700) expect(far).toBe(true);
    }
    expect(near).toBeGreaterThan(2);
  });

  it('is the middle of the road on dry land', () => {
    let lean = 0, all = 0;
    for (const group of pg.group.children.filter((c) => c.name === 'living-soil')) for (const m of group.children as THREE.Mesh[]) {
      if (!Array.isArray(m.material)) continue;
      const { index, attributes: { aWay: way, aSpot: spot }, groups } = m.geometry;
      expect(groups[0]).toMatchObject({ start: 0, materialIndex: 0 });
      expect(groups.reduce((n, g) => n + g.count, 0)).toBe(index!.count);
      for (let i = 0; i < groups[0].count; i++) { const v = index!.getX(i); if (Math.abs(way.getY(v)) > INNER || spot.getW(v) < 0) throw new Error('the plain ground or the river could show here'); }
      lean += groups[0].count; all += index!.count;
    }
    expect(lean / all).toBeGreaterThan(.45);
  });

  it('keeps every triangle', () => {
    const geo = new THREE.PlaneGeometry(16, 4, 16, 4), p = geo.attributes.position, way = new Float32Array(3 * p.count), spot = new Float32Array(4 * p.count);
    for (let i = 0; i < p.count; i++) { way[3 * i + 1] = p.getX(i); spot[4 * i + 3] = p.getY(i) > 1 ? -1 : 0; }
    geo.setAttribute('aWay', new THREE.BufferAttribute(way, 3)).setAttribute('aSpot', new THREE.BufferAttribute(spot, 4));
    const corners = (list: ArrayLike<number>) => { const t: string[] = []; for (let i = 0; i < list.length; i += 3) t.push([list[i], list[i + 1], list[i + 2]].join()); return t.sort(); };
    const a = sorted(geo), b = sorted(geo, true);
    for (const s of [a, b]) expect(corners(s.list.array)).toEqual(corners(geo.index!.array));
    expect([a.inner, b.inner]).toEqual([10 * 3 * 6, 10 * 4 * 6]);
  });
});

describe('what can be seen can be hit', () => {
  const at = (x: number, y: number, z: number) => {
    let hit = false;
    world.intersectionsWithShape({ x, y, z }, { x: 0, y: 0, z: 0, w: 1 }, new rapier.Ball(.05), () => { hit = true; return false; }, undefined, undefined, undefined, undefined, (c) => c.shapeType() !== rapier.ShapeType.HeightField);
    return hit;
  };
  /** Where the car would be, and nothing else of it. */
  const visit = (x: number, z: number) => { pg.nearby.update({ position: new THREE.Vector3(x, 0, z) }); world.step(); };

  it('trees far from every road are solid as soon as the car is near, and cost nothing when it is gone', () => {
    const before = world.colliders.len(), far = pg.trees.filter((t) => !t.solid), some = far.filter((_, i) => i % Math.ceil(far.length / 25) === 0);
    expect(far.length).toBeGreaterThan(500);
    let most = 0;
    for (const t of some) {
      visit(t.x + 5, t.z);
      expect(at(t.x, t.y + 1, t.z)).toBe(true);
      expect(t.solid).toBeDefined();
      most = Math.max(most, pg.nearby.count);
    }
    expect(most).toBeLessThan(320); // the densest wood, out of some thousands
    visit(5000, 5000);
    expect(pg.nearby.count).toBe(0);
    expect(world.colliders.len()).toBe(before);
    expect(some.every((t) => !t.solid)).toBe(true);
  });

  it('large rocks are as long and as flat as they look', () => {
    const big = pg.stones.all.filter((s) => s.sort === 'outcrop' && Math.max(...s.size) > 3).slice(0, 20), v = new THREE.Vector3();
    expect(big).toHaveLength(20);
    for (const s of big) {
      visit(s.x, s.z + 8);
      const on = (x: number, y: number, z: number) => at(...v.set(x * s.size[0], y * s.size[1], z * s.size[2]).applyQuaternion(s.turn).add(s as unknown as THREE.Vector3).toArray());
      // well inside both ends and the flanks, and free above it
      expect([on(.6, 0, 0), on(-.6, 0, 0), on(0, 0, .6), on(0, 0, -.6), on(0, .6, 0)]).toEqual([true, true, true, true, true]);
      expect(on(0, 1.25, 0) && !pg.stones.all.some((o) => o !== s && Math.hypot(o.x - s.x, o.z - s.z) < 4)).toBe(false);
    }
    visit(5000, 5000);
  });
});

describe('Altai circuit', () => {
  it('keeps dryness and poppy masks within [0, 1]', () => {
    for (const [x, z] of [[0, 0], [220, -140], [-310, 260], [400, 120]]) {
      for (const v of [meadowDryness(x, z, 12), poppyPatchAt(x, z)]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('is a 6.8 km lap that breathes between 6 and 12 m, dry but for the ford', () => {
    expect(pg.lapLengthM).toBeGreaterThan(6650);
    expect(pg.lapLengthM).toBeLessThan(6850);
    const { loop, forks } = pg.course;
    const width = loop.map((s) => 2 * s.half);
    expect(Math.min(...width)).toBeCloseTo(6, 1);
    expect(Math.max(...width)).toBeCloseTo(12, 1);
    const { level: [, [wetFrom, wetTo]] } = loadDem().course, { bridge } = pg.course, main = new Set(loop);
    for (const s of [...loop, ...forks.flat()]) {
      const y = pg.heightAt(s.x, s.z), on = (from: number, to: number) => main.has(s) && s.s > from && s.s < to;
      if (on(bridge[0] - 4, bridge[1] + 4)) continue;
      if (on(wetFrom - 24, wetTo + 24)) {
        expect(y).toBeGreaterThan(WATER_Y - .3); // shallow enough to drive through
        if (on(wetFrom, wetTo)) expect(pg.surfaceAt(null as never, undefined, new THREE.Vector3(s.x, y, s.z))).toBe('water');
        continue;
      }
      expect(y).toBeGreaterThan(WATER_Y + .5);
      expect(pg.surfaceAt(null as never, undefined, new THREE.Vector3(s.x, y, s.z))).toBe('gravel');
    }
    // a fork is shorter than the road it bypasses
    for (const [i, f] of loadDem().course.forks.entries()) expect(forks[i].at(-1)!.s - 48).toBeLessThan(f.to - f.from);
  });

  it('crosses the lake on planks, with water under them and no soil on them', () => {
    const { loop, bridge } = pg.course, over = loop.filter((s) => s.s > bridge[0] + 4 && s.s < bridge[1] - 4);
    expect(over.length).toBeGreaterThan(8);
    for (const s of over) {
      expect(pg.heightAt(s.x, s.z)).toBeLessThan(WATER_Y - .4);
      const hit = world.castRay(new rapier.Ray({ x: s.x, y: s.y + 2, z: s.z }, { x: 0, y: -1, z: 0 }), 5, true);
      expect(s.y + 2 - hit!.timeOfImpact).toBeCloseTo(s.y, 1);
      const p = new THREE.Vector3(s.x, s.y, s.z);
      expect(pg.surfaceAt(null as never, undefined, p)).toBe('rock');
      expect(pg.soils.contact(p.clone().setY(s.y + .5), new THREE.Vector3(0, -1, 0), 1)).toBeUndefined();
      expect(pg.road.sampleAt(s.s).p.y).toBeCloseTo(s.y, 1);
    }
  });

  it('keeps the ribbon level across and free of steps along the road', () => {
    const { loop } = pg.course;
    loop.forEach((s, i) => {
      if (s.s > pg.course.bridge[0] - 5 && s.s < pg.course.bridge[1] + 5) return;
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
      if (pg.soils.maps.some((m) => m.track.locate(x, z, 3))) continue; // lowered under the living soil
      const ray = new rapier.Ray({ x, y: y + .4, z }, { x: 0, y: -1, z: 0 });
      const hit = world.castRay(ray, 2, true, undefined, undefined, undefined, undefined, (c) => c.shapeType() === rapier.ShapeType.HeightField);
      expect(hit!.timeOfImpact).toBeCloseTo(.4, 2);
      const u = Math.round((x / WORLD_SIZE + .5) * DEM_RES), v = Math.round((z / WORLD_SIZE + .5) * DEM_RES), k = 4 * (u + v * HEIGHT_RES);
      const decoded = pg.minY + (pg.maxY - pg.minY) * (256 * data![k] + data![k + 1]) / 65535;
      expect(decoded).toBeCloseTo(pg.heightAt(gridToWorld(u), gridToWorld(v)), 1);
    }
    expect(pg.heightTex.magFilter).toBe(THREE.NearestFilter);
  });

  it('makes each tile of soil the same way, without steps between neighbours, across the finish line too', () => {
    const { soil } = pg, { track } = soil, at = (t: number) => { soil.need(t); return (t % track.ring) * ROWS * NL; };
    expect(track.tiles % RING).toBe(0);
    expect(track.step).toBeCloseTo(.04, 2);
    for (const t of [100, 380, track.tiles - 1]) {
      const a = at(t) + (ROWS - 1) * NL, b = at(t + 1 === track.tiles ? 0 : t + 1);
      let across = 0, inside = 0;
      for (let i = 0; i < NL; i++) {
        across += Math.abs(soil.h[a + i] - soil.h[b + i]);
        inside += Math.abs(soil.h[a + i] - soil.h[a - NL + i]);
      }
      expect(across).toBeLessThan(inside * 1.6);
      for (let j = 0; j < ROWS; j++) for (const i of [0, NL - 1]) expect(Math.abs(soil.h[at(t) + j * NL + i])).toBeLessThan(.012);
      for (let k = at(t); k < at(t) + ROWS * NL; k++) if (!(soil.h[k] > -.27 && soil.h[k] < .3)) throw new Error(`soil at ${soil.h[k]} m`);
    }
    for (const [s, l] of [[12.3, 2.2], [1739.9, -5], [1402, 6.4], [track.length - .4, 0]]) {
      const back = track.locate(...track.world(s, l))!;
      expect(back.s).toBeCloseTo(s, 1);
      expect(back.l).toBeCloseTo(l, 2);
    }
  });

  it('has one open square around the monument, without a verge between its two lanes', () => {
    const { square, loop } = pg.course, at = new THREE.Vector3(), v = {} as never;
    expect(pg.surfaceAt(v, v, at.set(square.x, pg.heightAt(square.x, square.z), square.z))).toBe('grass');
    const lap = loop.filter((s) => s.s > square.from + 5 && s.s < square.to - 5);
    for (const a of lap) {
      const b = square.path.reduce((p, q) => Math.hypot(q.x - a.x, q.z - a.z) < Math.hypot(p.x - a.x, p.z - a.z) ? q : p);
      let last = NaN;
      for (let t = 0; t <= 1; t += .05) {
        const x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t, y = pg.heightAt(x, z);
        if (Math.hypot(x - square.x, z - square.z) > square.island + 2.5) expect(pg.surfaceAt(v, v, at.set(x, y, z))).toBe('gravel');
        if (!Number.isNaN(last)) expect(Math.abs(y - last)).toBeLessThan(.35); // nothing to jump over
        last = y;
      }
    }
  });

  it('carries on into each fork, level with the lap\'s own map', () => {
    const [main, ...forks] = pg.soils.maps;
    expect(forks.length).toBe(3);
    forks.forEach((fork, n) => {
      let inFork = 0, joined = 0;
      for (const p of pg.course.forks[n]) {
        const own = main.track.locate(p.x, p.z);
        if (own && Math.abs(own.l) < 7) { expect(main.track.edge(own.s, own.l)).toBeLessThan(-1); joined++; }
        const at = fork.track.locate(p.x, p.z);
        if (!at) continue; // its very ends, on the road
        const margin = fork.track.margin(at.s, at.l);
        fork.need(Math.floor(at.s / fork.track.step / ROWS));
        if (margin > 2.1) { expect(fork.track.weight(at.s, at.l)).toBeCloseTo(1); inFork++; }
        if (margin < .3) expect(Math.abs(fork.h[fork.index(at.s, at.l)])).toBeLessThan(.012);
      }
      expect(joined).toBeGreaterThan(8);
      expect(inFork).toBeGreaterThan(pg.course.forks[n].length > 60 ? 35 : 5); // the lane round the monument is short, its tracks fade in slowly
    });
  }, 30_000); // makes every tile of both

  it('gives way under a sliding wheel, piles the earth up beside it, and does so the same way every time', () => {
    const run = () => {
      const { loop, length } = pg.course, soil = new Soil({ stations: loop, lap: length, forest: loadDem().course.forest, forks: [] }, pg.heightAt), S = 1356;
      const [x0, z0] = soil.track.world(S, 4), [x1, z1] = soil.track.world(S + 3, 4), tile = Math.floor(S / soil.track.step / ROWS);
      for (const t of [tile - 1, tile, tile + 1]) soil.need(t);
      const before = soil.h.slice();
      const wheel = { inContact: true, contactPoint: new THREE.Vector3(), latSlipCms: 500, longSlipCms: 0 } as WheelState;
      const forward = new THREE.Vector3(x1 - x0, 0, z1 - z0).normalize();
      for (let i = 0; i <= 40; i++) {
        wheel.contactPoint.set(x0 + (x1 - x0) * i / 40, 0, z0 + (z1 - z0) * i / 40);
        soil.work(0, wheel, forward, 1, 1 / 120);
      }
      const change = (l: number) => { let d = 0; for (let s = S + .5; s < S + 2.5; s += .04) d += soil.h[soil.index(s, l)] - before[soil.index(s, l)]; return d / 50; };
      const rut = change(4), side = change(4.16), worn = soil.h[soil.index(S + 1.5, 4)];
      // drive on until the tile has left memory, and come back
      soil.need(tile + RING);
      expect(soil.has(tile)).toBe(false);
      soil.need(tile);
      expect(soil.h[soil.index(S + 1.5, 4)]).toBeCloseTo(worn, 3);
      return { rut, side, soil };
    };
    const a = run(), b = run();
    expect(a.rut).toBeLessThan(-.015);
    expect(a.side).toBeGreaterThan(.004);
    expect(a.soil.h.every((h, k) => h === b.soil.h[k])).toBe(true);
  });

  it('covers each terrain chunk exactly once, far ones in blocks', () => {
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(-205, 60, -291);
    pg.update(camera);
    const chunks = (pg.group.getObjectByName('steppe-terrain') as THREE.Group).children as THREE.Mesh[];
    const shown = chunks.filter((m) => m.visible);
    const boxes = shown.map((m) => new THREE.Box3().setFromBufferAttribute(m.geometry.getAttribute('position') as THREE.BufferAttribute));
    for (let j = 0; j < 15; j++) for (let i = 0; i < 15; i++) {
      const x = (i + .5) * 120 - HALF_WORLD, z = (j + .5) * 120 - HALF_WORLD;
      expect(boxes.filter((b) => x > b.min.x && x < b.max.x && z > b.min.z && z < b.max.z).length).toBe(1);
    }
    expect(shown.length).toBeLessThan(150); // of 225 chunks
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
      if (pg.heightAt(p.x,p.z) < WATER_Y + 1.6) continue; // the beach has no ruts
      const right = pixel(p.x-2.5*dz,p.z+2.5*dx);
      const left = pixel(p.x+2.5*dz,p.z-2.5*dx);
      expect(data![right+1]).toBeGreaterThan(128);
      expect(data![left+1]).toBeLessThan(128);
    }
  });
});

it('stands every power pole and its strut in the earth', () => {
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), X = new THREE.Vector3(1, 0, 0);
  const over = () => p.y - pg.heightAt(p.x, p.z);
  let poles = 0, struts = 0, kind = 0;
  pg.group.traverse((o) => {
    if (o.name !== 'poles') return;
    const mesh = o as THREE.InstancedMesh, braced = kind++ === 2;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, m);
      p.set(0, -.4, 0).applyMatrix4(m);
      expect(over(), `pole ${i}`).toBeLessThan(-.15);
      poles++;
      if (!braced) continue;
      p.set(0, -BRACE.down, 0).applyAxisAngle(X, BRACE.tilt).add(new THREE.Vector3(...BRACE.at)).applyMatrix4(m);
      expect(over(), `strut ${i}`).toBeLessThan(-.2);
      struts++;
    }
  });
  expect(poles).toBeGreaterThan(40);
  expect(struts).toBeGreaterThan(5);
});
