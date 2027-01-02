// The drivable world: a stretch of the Bukhtarma reservoir in the Kazakh Altai (real elevation data)
// with the rally road carved into it. Everything here is deterministic, so every client agrees.
import * as THREE from 'three/webgpu';
import type { PlantQuality } from '../look/quality';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Road } from '../sim/road';
import type { Surface } from '../sim/tuning';
import type { SurfaceQuery, Vehicle } from '../sim/vehicle';
import { PathIndex, squareEdge, buildCourse, type Course, type CourseData, type Nearest } from './course';
import { Airfield } from './airfield';
import { Boulders } from './boulders';
import { railed, railRuns, Rails, type RailRun } from './rails';
import { courseMarks } from './courseMarks';
import { Deadwood } from './deadwood';
import { forestAt, plantForest, type Tree } from './forest';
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
import { blend, buildDetailMap, hills, ease, mulberry32, noise, sat } from './relief';
import { BODY_SINK, Soil, Soils, insideAt, sinkAt } from './soil';
import { SoilGround } from './soilGround';
import { HALF as SOIL_HALF } from './soilTrack';
import { Wayside } from './wayside';
import { setPuddles } from './puddles';
import { weather } from './weather';
import { Trodden } from './trodden';
import { groveOf, groveRoads } from './grove';
import { Understorey, strew } from './understorey';
import { soak } from '../look/wetLook';
import { DEM_RES, HALF_WORLD, HEIGHT_RES, TerrainMesh, WATER_Y, WORLD_SIZE, gridNormals, gridToWorld, heightOn, heightfieldCollider } from './terrain';

export { DEM_RES, HALF_WORLD, HEIGHT_RES, WATER_Y, WORLD_SIZE } from './terrain';

/**
 * The shaders know one road profile, 10.8 m wide. Narrow and wide stretches are squeezed onto it:
 * inside the road the distance is relative to the width, outside it counts metres from the edge.
 */
const EDGE = 5.4;
const SHOULDER_WIDTH = 2.8;
/** The square is as worn as the road between its ruts and its edge. */
const OPEN = 3.1;
const PANORAMA_STEP = 5; // terrain vertices per panorama vertex along the border

interface DemGrid { res: number; sizeM: number; minM: number; scaleM: number }
export interface DemMeta {
  valley: DemGrid;
  horizon: DemGrid;
}

export interface SteppeDem {
  meta: DemMeta;
  valley: Uint16Array;
  horizon: Uint16Array;
  course: CourseData;
}

/** Bilinear height (m above the lake) in a square survey centred on the origin. */
function sampleDem(data: Uint16Array, g: DemGrid, x: number, z: number): number {
  const last = g.res - 1;
  const u = sat(x / g.sizeM + .5) * last, v = sat(z / g.sizeM + .5) * last;
  const i = Math.min(Math.floor(u), last - 1), j = Math.min(Math.floor(v), last - 1), k = i + j * g.res;
  const raw = blend(blend(data[k], data[k + 1], u - i), blend(data[k + g.res], data[k + g.res + 1], u - i), v - j);
  return g.minM + raw / 65535 * g.scaleM;
}

/** Smooth 0..1 steppe dryness variation (straw gold on crests, dusty sage in hollows). */
export function meadowDryness(x: number, z: number, h: number): number {
  const n1 = Math.sin(x * 0.015 + 0.7) * Math.cos(z * 0.014 - 0.4) * 0.5 + 0.5;
  const n2 = Math.sin((x * 0.75 - z * 0.65) * 0.036 + 1.8) * 0.5 + 0.5;
  const elev = sat(h / 170);
  const hummocks = noise(x / 81 + n1*.7,z / 64 + n2*.4);
  return sat(.5 + (n1-.5)*.85 + (n2-.5)*.5 + (elev-.35)*.51 +
    (hummocks-.5)*.49 + (noise(x/23,z/18)-.5)*.16);
}

/** Natural clustered 0..1 wild red poppy meadow mask (organic sweeping carpets, never uniform confetti). */
export function poppyPatchAt(x: number, z: number): number {
  // Domain-warped low-frequency blobs so poppies grow in authentic steppe drifts
  const wx = x + Math.sin(z * 0.018 + 0.9) * 28;
  const wz = z + Math.cos(x * 0.016 - 0.5) * 28;
  const p1 = Math.sin(wx * 0.024 + 0.3) * Math.cos(wz * 0.021 - 1.1);
  const p2 = Math.sin((wx * 0.6 + wz * 0.8) * 0.043 + 2.2) * 0.45;
  const p3 = Math.cos((wx * 0.8 - wz * 0.5) * 0.075) * 0.2;
  const raw = (p1 + p2 + p3) * 0.5 + 0.42;
  // Shorter ribbons break up the large low-frequency patches. One drift frames the start.
  const drift = (cx:number,cz:number,sx:number,sz:number) => {
    const dx=x-cx, dz=z-cz;
    return sat(1.05 - ((dx*.85-dz*.53)/sx)**2 - ((dz*.85+dx*.53)/sz)**2);
  };
  // only some stretches of the steppe have any
  const region = sat((noise(x/205+3.4,z/205+1.2)-.56)*7);
  const start = Math.max(drift(-184,-276,16,24),drift(-232,-312,13,20),drift(-140,-330,11,16));
  const flecks = noise(wx/17,wz/12)*.44 + noise(x/6,z/6)*.23 - .335;
  return sat(Math.max(raw*region,start)+flecks*Math.max(region,sat(start*3)));
}

interface BakedField {
  /** Where guard rails stand. */
  runs: RailRun[];
  /** Height per grid vertex (m). */
  grid: Float32Array;
  /** The same, lowered under the living soil: for the terrain mesh, and (less) for the car's body. */
  bed: Float32Array;
  body: Float32Array;
  /** Metres inside the living soil. */
  inside: Float32Array;
  /** Distance to the nearest road on the shaders' profile (EDGE = its edge). */
  edge: Float32Array;
  normals: Float32Array;
  /** 0..1: under trees. */
  wood: Float32Array;
  heightTex: THREE.DataTexture;
  maskTex: THREE.DataTexture;
  minY: number;
  maxY: number;
}

const profile = (q: Nearest) => q.dist < q.half ? q.dist * EDGE / q.half : EDGE + q.dist - q.half;

/** Pull the ground to the road, easing out over `bank` metres beside it. */
function carve(h: number, q: Nearest, bank: number): number {
  return q.dist === Infinity ? h : blend(h, q.y, ease(1 - sat((q.dist - q.half - .8) / bank)));
}

function dataTexture(data: Uint8Array, filter: THREE.MagnificationTextureFilter): THREE.DataTexture {
  const map = new THREE.DataTexture(data, HEIGHT_RES, HEIGHT_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.magFilter = map.minFilter = filter;
  map.colorSpace = THREE.NoColorSpace;
  map.needsUpdate = true;
  return map;
}

/** Carve the roads into the survey and bake the masks: r road, g signed road distance, b dryness, a poppies. */
function bakeField(raw: (x: number, z: number) => number, main: PathIndex, forks: PathIndex, course: Course, { cutting, forest, village, forks: ways }: CourseData): BakedField {
  const { forks: paths, bridge, square } = course;
  // Graders and wheels have worn the open road into the steppe: earth banks of changing height line it. A bend has pushed
  // its earth outwards: a high wall there shows it from afar and catches a car, and the inside stays low.
  // Where the ground falls away instead, there is no bank but a guard rail (rails.ts): never both.
  const bank = (x: number, z: number, h: number, road: Nearest, fork: Nearest) => {
    const d = road.dist - road.half, shut = (a: number, b: number) => 1 - sat((road.s - a) / 30) * sat((b - road.s) / 30);
    if (d < .9 || d > 13) return 0;
    const open = shut(forest[0] - 30, forest[1] + 30) * shut(village[0] - 30, village[1] + 30) * sat((fork.dist - fork.half - 1) / 5) * sat((h - WATER_Y - 1) / 1.5) * (1 + .8 * (1 - shut(cutting[0], cutting[1]))) * (1 - behindRail(road.s, road.side));
    const sharp = sat(Math.abs(road.bend) / .045), outer = road.side * road.bend < 0;
    const high = (.7 + 1.2 * sat(noise(x / 34 + road.side * 7, z / 34) * 2 - .55)) * (outer ? 1 : 1 - .65 * sharp) + (outer ? 1.15 * sharp : 0);
    return open * ease(sat((d - .9) / 3)) * ease(sat((13 - d) / 8)) * high;
  };
  // The survey is smooth below 20 m. Hummocks give the open steppe some life under the wheels.
  const bumpy = (x: number, z: number) => { const h = raw(x, z); return h + ((noise(x / 13, z / 13) - .5) * .45 + (noise(x / 37, z / 37) - .5) * 1.1) * sat(h / 3); };
  const cut = (x: number, z: number, road: Nearest, fork: Nearest) => carve(carve(bumpy(x, z), fork, 9), road, 16);
  const runs = railRuns(course, forest, (x, z) => cut(x, z, main.nearest(x, z), forks.nearest(x, z))), { length } = course;
  /** 0 .. 1 over the 14 m before a rail begins. */
  const behindRail = (s: number, side: number) => runs.reduce((k, r) => r.side === side ? Math.max(k, ...[s, s + length].map((q) => ease(sat(1 - Math.max(r.from - q, q - r.to) / 14)))) : k, 0);
  const n = HEIGHT_RES, woods = paths.map((p) => new PathIndex([p], false));
  const grid = new Float32Array(n * n), bed = new Float32Array(n * n), body = new Float32Array(n * n), edge = new Float32Array(n * n), inside = new Float32Array(n * n), shaded = new Float32Array(n * n);
  const mask = new Uint8Array(n * n * 4);
  let minY = Infinity, maxY = -Infinity;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = gridToWorld(i), z = gridToWorld(j), k = i + j * n;
    const road = main.nearest(x, z), fork = forks.nearest(x, z);
    // under the bridge the shore falls away to the lake bed
    const open = sat(Math.min(road.s - bridge[0], bridge[1] - road.s) / 2.5), wet = open > 0 && road.dist < 20;
    let h = wet ? blend(carve(bumpy(x, z), road, 16), Math.min(bumpy(x, z), WATER_Y - .5), open) : cut(x, z, road, fork);
    h += bank(x, z, h, road, fork);
    grid[k] = h;
    const under = wet ? 0 : sinkAt(Math.min(road.dist, fork.dist));
    bed[k] = h - under;
    inside[k] = wet ? 0 : insideAt(Math.min(road.dist, fork.dist));
    body[k] = under ? h - BODY_SINK : h;
    minY = Math.min(minY, h);
    maxY = Math.max(maxY, h);

    const away = squareEdge(square, x, z);
    let e = edge[k] = Math.min(profile(road), Math.hypot(x - square.x, z - square.z) < 95 ? Math.max(OPEN, Math.min(profile(fork), OPEN + 1.6 * Math.max(0, away))) : profile(fork), 99);
    // where small plants line the forest road the tall grass keeps its distance
    const lined = (from: number, to: number) => ease(sat((from - forest[0] - 15) / 8)) * ease(sat((forest[1] - 15 - to) / 8));
    let lining = 0;
    if (e > EDGE && road.dist < SOIL_HALF + 4 && e === profile(road)) lining = lined(road.s, road.s);
    else if (e > EDGE && fork.dist < SOIL_HALF + 4) lining = Math.max(...ways.map((w, i) => woods[i].nearest(x, z).dist === fork.dist ? lined(w.from, w.to) : 0));
    if (e > EDGE) e = EDGE + Math.max(0, e - EDGE - 1.7 * lining);
    // the road there is forest earth: just enough is left for the tall grass to see, and no gravel lies beside the living soil
    let r = ease(1 - sat((e - EDGE) / SHOULDER_WIDTH));
    r = blend(r, Math.min(r, .08), lining);
    let side = road.side;
    // The shore is bare gravel like the road, without its ruts.
    const beach = 1 - ease(sat((h - WATER_Y - .35 - noise(x / 9, z / 9) * .5) / .7));
    if (beach > 0 && e > EDGE) {
      e = Math.min(e, blend(16, 2.3, beach));
      r = Math.max(r, beach);
      side = 1;
    }
    const wood = x > 100 ? forestAt(x, z, h) : 0;
    shaded[k] = wood;
    mask[4 * k] = Math.round(r * 255);
    mask[4 * k + 1] = Math.round(sat(.5 + side * e / 32) * 255);
    mask[4 * k + 2] = Math.round(blend(meadowDryness(x, z, h), .18, wood * .8) * 255);
    mask[4 * k + 3] = Math.round(poppyPatchAt(x, z) * (1 - r) * (1 - wood) * 255);
  }

  // A 16-bit height per vertex and the same triangle split pin the plants to the physics.
  const heights = new Uint8Array(n * n * 4), span = Math.max(maxY - minY, .01);
  for (let k = 0; k < n * n; k++) {
    const q = Math.round(65535 * sat((grid[k] - minY) / span));
    heights[4 * k] = q >> 8;
    heights[4 * k + 1] = q & 255;
    heights[4 * k + 3] = 255;
  }
  return {
    runs, grid, bed, body, inside, edge, wood: shaded, normals: gridNormals(grid), minY, maxY,
    heightTex: dataTexture(heights, THREE.NearestFilter),
    maskTex: dataTexture(mask, THREE.LinearFilter),
  };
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
  setQuality(q: PlantQuality): void;
  /** Before each physics step: fences and loose stones in the car's way. */
  collide(car: Vehicle, dt: number): void;
  /** Send this frame's changes of the soil to the GPU. */
  upload(renderer: THREE.Renderer): void;
}

/** The terrain's vertex normals as a texture (r = x, g = z), filtered between the vertices; b = metres inside the living soil / 8, a = under trees. */
function bakeSlope({ normals, inside, wood }: BakedField): THREE.DataTexture {
  const data = new Uint8Array(HEIGHT_RES ** 2 * 4);
  for (let k = 0; k < HEIGHT_RES ** 2; k++) {
    data[4 * k] = Math.round((normals[3 * k] * .5 + .5) * 255);
    data[4 * k + 1] = Math.round((normals[3 * k + 2] * .5 + .5) * 255);
    data[4 * k + 2] = Math.round(inside[k] / SOIL_HALF * 255);
    data[4 * k + 3] = Math.round(wood[k] * 255);
  }
  return dataTexture(data, THREE.LinearFilter);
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

export function buildPlayground(dem: SteppeDem, rapier: typeof RAPIER, world: RAPIER.World): Playground {
  const group = new THREE.Group();
  group.name = 'kazakh-altai';

  const valley = (x: number, z: number) => { const h = sampleDem(dem.valley, dem.meta.valley, x, z); return h + hills(x, z, h, dem.course.calm, HALF_WORLD); };
  const course = buildCourse(dem.course, valley);
  const main = new PathIndex([course.loop], true), forks = new PathIndex(course.forks, false);
  const baked = bakeField(valley, main, forks, course, dem.course);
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
    const at = (v: number) => Math.min(DEM_RES, Math.max(0, Math.round((v / WORLD_SIZE + .5) * DEM_RES))), m = baked.maskTex.image.data as Uint8Array, k = 4 * (at(px) + at(pz) * HEIGHT_RES);
    return m[k] < 16 || Math.abs(m[k + 1] / 255 - .5) * 32 > 4;
  });

  const detail = buildDetailMap();
  const slopeTex = bakeSlope(baked);
  const terrain = new TerrainMesh(baked.bed, baked.normals, baked.wood, (less) => terrainMaterial(baked.maskTex, slopeTex, detail, WORLD_SIZE, less));
  const reach = dem.meta.horizon.sizeM / 2;
  const horizon = (x: number, z: number) => sampleDem(dem.horizon, dem.meta.horizon, x, z);
  const woods = (x: number, z: number) => {
    const y = horizon(x, z);
    return sat((y - 48) / 25) * sat(noise(x / 420, z / 420) * 2.2 - .35 + sat((x - z) / 2500) * .5);
  };
  const ground = { heightTex: baked.heightTex, maskTex: baked.maskTex, detail, slopeTex, minY: baked.minY, maxY: baked.maxY };
  const plain = (earth: THREE.Node<'float'>) => terrainTone(baked.maskTex, slopeTex, detail, WORLD_SIZE, earth) as THREE.Node<'vec3'>;
  const boulders = new Boulders(heightAt);
  const soilGrounds = soils.maps.map((map) => new SoilGround(map, heightAt, plain, detail, boulders));
  const stones = new Stones(heightAt), grove = groveOf(main, forks), deep = groveRoads(course, grove);
  const nearby = new Nearby(rapier, world), deadwood = new Deadwood(heightAt, [main, forks], grove, detail, stones, rapier, world, boulders, nearby);
  const village = new Village(course, heightAt, [main, forks], detail, rapier, world);
  const airfield = new Airfield(soil.track, heightAt, detail, rapier, world);
  tread(baked.maskTex, [...village.worn, ...airfield.worn]);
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
