// The drivable world: a stretch of the Bukhtarma reservoir in the Kazakh Altai (real elevation data)
// with the rally road carved into it. Everything here is deterministic, so every client agrees.
import * as THREE from 'three/webgpu';
import type { PlantQuality } from '../look/quality';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Road } from '../sim/road';
import type { Surface } from '../sim/tuning';
import type { SurfaceQuery, Vehicle } from '../sim/vehicle';
import { EDGE, sampleDem, type BakedField, type SteppeDem } from './bake';
import { layNow } from './baking';
import { PathIndex, type Course } from './course';
import { Airfield } from './airfield';
import { Boulders } from './boulders';
import { railed, Rails, type RailRun } from './rails';
import { courseMarks } from './courseMarks';
import { Deadwood } from './deadwood';
import { plantForest, type Tree } from './forest';
import type { Breakable, Breaks } from './broken';
import { Felling } from './felling';
import { still } from '../look/still';
import { Bridge } from './bridge';
import { buildLake } from './lake';
import { Ripples } from './ripples';
import { buildShore } from './shore';
import { Nearby, rock } from './nearby';
import { Stones, bedded, type Sort, type Stone } from './stones';
import type { Reeds } from './reeds';
import { terrainMaterial, terrainTone } from './meadow';
import { hillTrees, whenHills } from './hills';
import { buildPanorama } from './panorama';
import type { Fences } from './fences';
import { Village } from './village';
import { blend, buildDetailMap, ease, mulberry32, noise, sat } from './relief';
import { Soil, Soils } from './soil';
import { SoilGround } from './soilGround';
import { Wayside } from './wayside';
import { setPuddles } from './puddles';
import { weather } from './weather';
import { Trodden } from './trodden';
import { groveOf, groveRoads } from './grove';
import { Understorey, strew } from './understorey';
import { soak } from '../look/wetLook';
import { DEM_RES, HALF_WORLD, HEIGHT_RES, TerrainMesh, WATER_Y, WORLD_SIZE, gridToWorld, heightOn, heightfieldCollider } from './terrain';

export { meadowDryness, poppyPatchAt, type DemMeta, type SteppeDem } from './bake';
export { DEM_RES, HALF_WORLD, HEIGHT_RES, WATER_Y, WORLD_SIZE } from './terrain';

const PANORAMA_STEP = 5; // terrain vertices per panorama vertex along the border

function dataTexture(data: Uint8Array, filter: THREE.MagnificationTextureFilter): THREE.DataTexture {
  const map = new THREE.DataTexture(data, HEIGHT_RES, HEIGHT_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.magFilter = map.minFilter = filter;
  map.colorSpace = THREE.NoColorSpace;
  map.needsUpdate = true;
  return map;
}

/** Bare earth and short grass where people walk: drawn into the mask before the plants read it. */
function tread(maskTex: THREE.DataTexture, worn: Village['worn']): void {
  const mask = maskTex.image.data as Uint8Array, n = HEIGHT_RES, cell = WORLD_SIZE / DEM_RES;
  for (const w of worn) {
    const i0 = Math.round((w.x + HALF_WORLD) / cell), j0 = Math.round((w.z + HALF_WORLD) / cell), reach = Math.ceil(w.r / cell);
    for (let j = Math.max(0, j0 - reach); j <= Math.min(n - 1, j0 + reach); j++) for (let i = Math.max(0, i0 - reach); i <= Math.min(n - 1, i0 + reach); i++) {
      const x = gridToWorld(i), z = gridToWorld(j), k = 4 * (i + j * n), q = w.k * ease(sat((w.r - Math.hypot(x - w.x, z - w.z)) / (w.r * .45))) * (.75 + .5 * noise(x / 4, z / 4));
      const lateral = Math.abs(mask[k + 1] / 255 - .5) * 32, sign = mask[k + 1] < 128 ? -1 : 1;
      if (lateral < EDGE && mask[k] > 200) continue; // the road itself
      mask[k] = Math.max(mask[k], Math.round(255 * sat(q)));
      mask[k + 1] = Math.round(sat(.5 + sign * Math.min(lateral, blend(12, 4, sat(q * 1.15))) / 32) * 255);
      mask[k + 3] = Math.round(mask[k + 3] * (1 - sat(q * 1.6)));
    }
  }
}

/** Stones smaller than this pass below the car or are pressed into the ground (radius, m). */
const WHEEL_HIGH = .35;

/** Finish gate, corner chevrons, weathered outcrops and loose gravel on the verges. */
function buildSteppeScenery(course: Course, soil: [number, number], runs: RailRun[], baked: BakedField, stones: Stones, rapier: typeof RAPIER, world: RAPIER.World, detail: THREE.DataTexture): { group: THREE.Group; marks: Fences } {
  const group = new THREE.Group();
  group.name = 'steppe-scenery';
  const rng = mulberry32(7875), ROCKS = 90;

  const { loop } = course;
  const height = (x: number, z: number) => heightOn(baked.grid, x, z);
  /** Metres from the nearest road edge; the village keeps its distance too. */
  const clear = (x: number, z: number) => heightOn(baked.edge, x, z) - EDGE;
  const inVillage = (x: number, z: number) => loop.some((s) =>
    s.s > course.village[0] - 20 && s.s < course.village[1] + 20 && Math.hypot(s.x - x, s.z - z) < 60);
  const barren = (x: number, z: number, gap: number) => clear(x, z) < gap || height(x, z) < WATER_Y + 1.2 || inVillage(x, z);
  const { group: wayfinding, marks } = courseMarks(course, height, soil, railed(runs, course.length), detail), gate = loop[0];
  group.add(wayfinding);
  for (const side of [-1, 1]) { const out = side * (gate.half + 1.3), x = gate.x - gate.tz * out, z = gate.z + gate.tx * out; world.createCollider(rapier.ColliderDesc.cylinder(4, .2).setTranslation(x, height(x, z) + 3.4, z)); }

  // The rocks have colliders, so they keep their own PRNG stream. Small scree
  // and leaf variations use an independent stream and never add colliders.
  const variation = mulberry32(28561);
  const transform = new THREE.Object3D();
  const place = (x: number, y: number, z: number, size: [number, number, number], sort: Sort, solid = false): Stone => {
    const s: Stone = { x, y, z, size, turn: bedded(transform.quaternion, Math.max(size[0], size[2]) * .8, x, z, height), sort, warm: .25 + .75 * variation(), moss: 0, solid };
    stones.add(s);
    return s;
  };
  let count = 0;
  for (let attempt = 0; attempt < 900 && count < ROCKS; attempt++) {
    const rx = (rng() - 0.5) * (WORLD_SIZE - 90);
    const rz = (rng() - 0.5) * (WORLD_SIZE - 90);
    if (barren(rx, rz, 10)) continue;
    const ry = height(rx, rz);
    const sx = 1.8 + rng() * 3.8;
    const sy = 0.65 + rng() * 1.4;
    const sz = 1.5 + rng() * 3.4;
    transform.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    world.createCollider(rock(rapier, place(rx, ry + sy * .18, rz, [sx, sy, sz], 'outcrop', true)));
    count++;
    // Exposed edges split along a common bedding plane.
    const yaw = transform.rotation.y;
    for (let i=0;i<4;i++) {
      const along = sx * (i%2===0 ? -1 : 1) * (.7+variation()*.65);
      const x = rx + Math.cos(yaw)*along + variation()-.5;
      const z = rz - Math.sin(yaw)*along + variation()-.5;
      const scale = .16 + variation()*.27;
      transform.rotation.set(variation()*.3,yaw+variation()*.5,variation()*.25);
      place(x, height(x, z) + sy * scale * .1, z, [sx * scale, sy * scale, sz * scale], 'broken');
    }
  }

  return { group, marks };
}

export interface Playground {
  group: THREE.Group;
  heightTex: THREE.DataTexture;
  maskTex: THREE.DataTexture;
  /** Tileable noise shared by the terrain and the plants. */
  detail: THREE.DataTexture;
  /** Terrain normal, soil and woods for the plants (see Ground in vegetation.ts). */
  slopeTex: THREE.DataTexture;
  minY: number;
  maxY: number;
  road: Road;
  course: Course;
  /** The living soil of the road, and all living soil together, forks included. */
  soil: Soil;
  soils: Soils;
  trees: Tree[];
  /** What is solid only while the car is near. */
  nearby: Nearby;
  stones: Stones;
  felling: Felling;
  /** All that a car can knock over. */
  things: Record<Breakable, readonly Breaks[]>;
  reeds: Reeds;
  /** The waves the wheels make in the lake. */
  ripples: Ripples;
  /** What the lake does not mirror: itself, and the ground that lies too low to see. */
  dry: THREE.Object3D[];
  deadwood: Deadwood;
  village: Village;
  /** Signs and posts by the road that the car knocks over. */
  marks: Fences;
  /** Where guard rails stand. */
  runs: RailRun[];
  airfield: Airfield;
  /** Where fences stand: they have no colliders. */
  fenced: { x: number; z: number }[];
  lapLengthM: number;
  surfaceAt: SurfaceQuery;
  /** 0..1: under trees. */
  woodsAt(x: number, z: number): number;
  /** Height of the lake's surface where a car at `p` wades in it, else null. */
  waterAt(p: THREE.Vector3): number | null;
  heightAt(x: number, z: number): number;
  spawn(): { position: THREE.Vector3; yawDeg: number };
  /** After the camera moved: choose the terrain's levels of detail. */
  boulders: Boulders;
  /** The grass that was run over. */
  trodden: Trodden;
  understorey: Understorey;
  /** 0..1: in the deep piece of the forest. */
  groveAt(x: number, z: number): number;
  update(camera: THREE.Camera): void;
  /** The car will start at `at`: the road there is made while the rest is loading. */
  expect(at: THREE.Vector3): void;
  setQuality(q: PlantQuality): void;
  /** Before each physics step: fences and loose stones in the car's way. */
  collide(car: Vehicle, dt: number): void;
  /** Send this frame's changes of the soil to the GPU. */
  upload(renderer: THREE.Renderer): void;
}

/** Centreline for lap tracking and recovery. Repeats the start at the full distance. */
function buildRoad(course: Course, height: (x: number, z: number) => number): Road {
  const all = [...course.loop, { ...course.loop[0], s: course.length }];
  return new Road({
    p: all.flatMap((s) => [s.x, s.s > course.bridge[0] && s.s < course.bridge[1] ? s.y : height(s.x, s.z), s.z]),
    half_width: all.map((s) => s.half),
    s: all.map((s) => s.s),
    surface: all.map(() => 0),
    surfaces: ['gravel'],
    closed: true,
  });
}

export function buildPlayground(dem: SteppeDem, rapier: typeof RAPIER, world: RAPIER.World, { course, baked } = layNow(dem)): Playground {
  const group = new THREE.Group();
  group.name = 'kazakh-altai';

  const main = new PathIndex([course.loop], true), forks = new PathIndex(course.forks, false);
  const heightTex = dataTexture(baked.heights, THREE.NearestFilter), maskTex = dataTexture(baked.mask, THREE.LinearFilter), slopeTex = dataTexture(baked.slope, THREE.LinearFilter);
  const heightAt = (x: number, z: number) => heightOn(baked.grid, x, z);
  world.createCollider(heightfieldCollider(rapier, baked.body));
  const wild: [number, number] = [-Infinity, Infinity], { forest } = dem.course;
  const { x, z, r, island, lens } = course.square, square = { x, z, r, island, lens };
  const soil = new Soil({ square, stations: course.loop, lap: course.length, forest, forks: course.forks, bridge: course.bridge, airstrip: course.airstrip, ford: [dem.course.level[1][0], dem.course.level[1][1]] }, heightAt);
  const soils = new Soils([soil, ...course.forks.map((stations, i) => new Soil({
    square, stations, forest: dem.course.forks[i].from > forest[0] && dem.course.forks[i].to < forest[1] ? wild : [0, -99], forks: [], road: course.loop,
  }, heightAt))]);

  // where plants grow: `growth` in vegetation.ts
  const trodden = soils.grass = new Trodden((px, pz) => {
    const at = (v: number) => Math.min(DEM_RES, Math.max(0, Math.round((v / WORLD_SIZE + .5) * DEM_RES))), m = maskTex.image.data as Uint8Array, k = 4 * (at(px) + at(pz) * HEIGHT_RES);
    return m[k] < 16 || Math.abs(m[k + 1] / 255 - .5) * 32 > 4;
  });

  const detail = buildDetailMap();
  const terrain = new TerrainMesh(baked.bed, baked.normals, baked.wood, (less) => terrainMaterial(maskTex, slopeTex, detail, WORLD_SIZE, less));
  const reach = dem.meta.horizon.sizeM / 2;
  const horizon = (x: number, z: number) => sampleDem(dem.horizon, dem.meta.horizon, x, z);
  const woods = (x: number, z: number) => {
    const y = horizon(x, z);
    return sat((y - 48) / 25) * sat(noise(x / 420, z / 420) * 2.2 - .35 + sat((x - z) / 2500) * .5);
  };
  const ground = { heightTex, maskTex, detail, slopeTex, minY: baked.minY, maxY: baked.maxY };
  const plain = (earth: THREE.Node<'float'>) => terrainTone(maskTex, slopeTex, detail, WORLD_SIZE, earth) as THREE.Node<'vec3'>;
  const boulders = new Boulders(heightAt);
  const soilGrounds = soils.maps.map((map) => new SoilGround(map, heightAt, plain, detail, boulders));
  const stones = new Stones(heightAt), grove = groveOf(main, forks), deep = groveRoads(course, grove);
  const nearby = new Nearby(rapier, world), deadwood = new Deadwood(heightAt, [main, forks], grove, detail, stones, rapier, world, boulders, nearby);
  const village = new Village(course, heightAt, [main, forks], detail, rapier, world);
  const airfield = new Airfield(soil.track, heightAt, detail, rapier, world);
  tread(maskTex, [...village.worn, ...airfield.worn]);
  const wayside = new Wayside(course, dem.course, heightAt, [main, forks], detail, rapier, world, railed(baked.runs, course.length));
  const { runs } = baked, rails = new Rails(course, runs, heightAt, [forks], detail, rapier, world);
  const trees = [...plantForest(heightAt, [main, forks], mulberry32(4127), rapier, world, { loop: course.loop, grove, deep, rows: dem.course.birches }), ...village.trees];
  for (const t of trees) if (!t.solid) nearby.tree(t);
  whenHills((h) => { trees.push(...hillTrees(h, HALF_WORLD, heightAt)); });
  const felling = new Felling(trees, heightAt), understorey = new Understorey(strew(heightAt, grove, [main, forks], deep, trees), rapier, world);
  const ripples = new Ripples(), lake = buildLake(ground, reach * .75, ripples);
  const bridge = new Bridge(course, heightAt, detail, rapier, world);
  const shore = buildShore(heightAt, [main, forks], course.bridge, stones, rapier, world);
  const scenery = buildSteppeScenery(course, forest, runs, baked, stones, rapier, world, detail);
  group.add(
    still(terrain.group),
    ...soilGrounds.map((g) => still(g.group)),
    still(wayside.group),
    rails.group,
    buildPanorama(HALF_WORLD, DEM_RES / PANORAMA_STEP, heightAt, horizon, woods, reach, detail),
    bridge.group,
    shore.group,
    stones.group,
    lake,
    scenery.group,
  );

  for (const s of stones.all) if (!s.solid && Math.max(...s.size) > WHEEL_HIGH) nearby.stone(s);

  const surfaceAt: SurfaceQuery = (_c, _f, point): Surface => {
    const ground = heightAt(point.x, point.z), shore = ground < WATER_Y + .6;
    // over the water only the bridge can carry a wheel
    if (shore && point.y > ground + .45 && point.y > WATER_Y + .5) return 'rock';
    if (shore && ground < WATER_Y - .1) return 'water';
    return heightOn(baked.edge, point.x, point.z) < EDGE + .6 ? 'gravel' : 'grass';
  };

  const start = course.loop[0];
  const spawnPos = new THREE.Vector3(start.x, heightAt(start.x, start.z) + .35, start.z);
  const spawnYawDeg = Math.atan2(start.tz, start.tx) * 180 / Math.PI;
  setPuddles((x, z) => soils.water(x, z, weather.puddles));
  soak(group);
  return {
    group, trodden, understorey, groveAt: grove, boulders, things: { tree: [felling], fence: [village.fences, wayside.fences, scenery.marks], stone: [boulders] }, ...ground, woodsAt: (x, z) => heightOn(baked.wood, x, z), course, soil, soils, trees, nearby, stones, felling, reeds: shore.reeds, ripples, dry: [lake, ...soilGrounds.map((g) => g.group)], deadwood, village, airfield, marks: scenery.marks, runs, fenced: [...village.fences.line, ...wayside.fences.line, ...scenery.marks.line], surfaceAt, heightAt,
    waterAt: (p) => p.y < WATER_Y + .7 && heightAt(p.x, p.z) < WATER_Y - .1 ? WATER_Y : null,
    road: buildRoad(course, heightAt),
    lapLengthM: course.length,
    spawn: () => ({ position: spawnPos.clone(), yawDeg: spawnYawDeg }),
    setQuality: (q) => { for (const g of soilGrounds) g.setPlain(!!q.plain); },
    expect: (at) => { for (const g of soilGrounds) g.expect(at); },
    update: (camera) => {
      terrain.update(camera.position);
      for (const g of soilGrounds) g.update(camera.position);
      bridge.update(camera.position);
      wayside.update(camera.position);
      scenery.marks.hide(camera.position, 380);
      rails.update(camera.position);
    },
    collide: (car, dt) => {
      village.collide(car, dt);
      wayside.collide(car, dt);
      scenery.marks.update(car, dt);
      rails.collide(car, dt);
      boulders.update(car, dt);
      nearby.update(car);
      felling.step(car, dt);
      const v = car.body.linvel(), up = soil.hop(car.wheels, v, dt);
      if (up) car.body.setLinvel({ x: v.x, y: Math.max(v.y, 0) + up, z: v.z }, true);
      soil.track.slabs?.step(dt);
    },
    upload: (renderer) => { soils.upload(renderer); trodden.upload(renderer); },
  };
}
