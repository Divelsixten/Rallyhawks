// The ground of the world as grids: the roads carved into the survey, banks, soil, woods and what the plants need to know.
// No three here: a worker does this while the page loads the cars (see bakeWorker.ts). Everything is deterministic.
import { PathIndex, squareEdge, type Nearest } from './path';
import type { Course, CourseData } from './course';
import { blend, ease, noise, sat } from './numbers';
import { BODY_SINK, HALF as SOIL_HALF, insideAt, sinkAt } from './soilTrack';
import { HALF_WORLD, HEIGHT_RES, WATER_Y, gridNormals, gridToWorld } from './grid';

type Height = (x: number, z: number) => number;

/**
 * Hills, hollows and gullies that the survey is too coarse to show, added to its height `h` (m). They keep away from the
 * places that need level ground (`calm`: x, z, radius), run out towards the lake and end before the edge of the world.
 */
export function hills(x: number, z: number, h: number, calm: [number, number, number][], half: number): number {
  let free = sat((h - 1.3) / 3) * sat((half - 15 - Math.max(Math.abs(x), Math.abs(z))) / 90);
  for (const [cx, cz, r] of calm) free = Math.min(free, sat((Math.hypot(x - cx, z - cz) - r) / 45));
  if (!free) return 0;
  const lump = (size: number, from: number) => noise(x / size + from, z / size + from * .7) - .5;
  const rise = lump(88, 5.2) * 18.3 + lump(41, 11.4) * 8 + lump(19, 3.1) * 1.8;
  return Math.max(rise * free, -.4 * Math.max(0, h - 2));
}

/** 0..1: trees on the mountain foot and around the forest descent. */
export function forestAt(x: number, z: number, h: number): number {
  const foot = sat((h - 58) / 10) * sat((x - 230) / 60) * sat((330 - z) / 60);
  const descent = sat((x - 520) / 50) * sat((z + 250) / 40) * sat((330 - z) / 50) * sat((h - 27) / 8);
  return sat(Math.max(foot, descent) * 1.5 + noise(x / 47, z / 47) * .9 - .75);
}

export interface RailRun { side: -1 | 1; /** Metres along the lap; `to` may lie past its end. */ from: number; to: number }

/** Where the lap needs rails, on ground without its earth banks: where leaving the road ends far below or in the lake. */
export function railRuns({ loop, length, village, bridge }: Course, forest: [number, number], ground: Height): RailRun[] {
  const n = loop.length, step = length / n, out: RailRun[] = [];
  const near = (s: number, [a, b]: readonly [number, number], by: number) => s > a - by && s < b + by;
  for (const side of [-1, 1] as const) {
    const need = loop.map((p) => {
      if (near(p.s, bridge, 6) || near(p.s, village, 15) || near(p.s, forest, 0) || ground(p.x, p.z) < WATER_Y + .35) return 0;
      const low = (l: number) => p.y - ground(p.x - p.tz * side * (p.half + l), p.z + p.tx * side * (p.half + l));
      // a positive bend turns right, so the car leaves it to the left
      const bend = -side * p.curvature, drop = Math.max(low(7), low(12), low(18)), wet = [9, 14, 20].some((l) => p.y - low(l) < WATER_Y - .2);
      return (bend > .011 && drop > 2.2) || (bend > .006 && wet) || (bend > -.006 && Math.max(low(10), low(16)) > 4.2) ? 2 : drop > -1 ? 1 : 0;
    });
    // ahead of a bend and behind it they reach on, and short gaps are closed
    const on = need.map((v) => v === 2), reach = Math.round(12 / step), close = Math.round(26 / step), want = [...on];
    for (let i = 0; i < n; i++) if (on[i]) for (let k = -reach; k <= reach; k++) { const j = (i + k + n) % n; if (need[j]) want[j] = true; }
    for (let i = 0; i < n; i++) if (want[i] && !want[(i + 1) % n]) for (let k = 2; k <= close; k++) if (want[(i + k) % n]) { for (let q = 1; q < k; q++) if (!need[(i + q) % n]) { k = 0; break; } if (k) for (let q = 1; q < k; q++) want[(i + q) % n] = true; break; }
    const start = want.findIndex((v) => !v);
    for (let k = 1, from = -1; k <= n; k++) {
      const i = start + k, v = want[i % n];
      if (v && from < 0) from = i;
      if (!v && from >= 0) { if ((i - from) * step > 24) out.push({ side, from: from * step, to: (i - 1) * step }); from = -1; }
    }
  }
  return out;
}

/**
 * The shaders know one road profile, 10.8 m wide. Narrow and wide stretches are squeezed onto it:
 * inside the road the distance is relative to the width, outside it counts metres from the edge.
 */
export const EDGE = 5.4;
const SHOULDER_WIDTH = 2.8;
/** The square is as worn as the road between its ruts and its edge. */
const OPEN = 3.1;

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
export function sampleDem(data: Uint16Array, g: DemGrid, x: number, z: number): number {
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

/** The survey with its hills: the ground before there were roads. */
export const valleyOf = ({ meta, valley, course }: Pick<SteppeDem, 'meta' | 'valley' | 'course'>): Height =>
  (x, z) => { const h = sampleDem(valley, meta.valley, x, z); return h + hills(x, z, h, course.calm, HALF_WORLD); };

export interface BakedField {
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
  /** The textures' texels: height, roads and plants, slope. */
  heights: Uint8Array;
  mask: Uint8Array;
  slope: Uint8Array;
  minY: number;
  maxY: number;
}

const profile = (q: Nearest) => q.dist < q.half ? q.dist * EDGE / q.half : EDGE + q.dist - q.half;

/** Pull the ground to the road, easing out over `bank` metres beside it. */
function carve(h: number, q: Nearest, bank: number): number {
  return q.dist === Infinity ? h : blend(h, q.y, ease(1 - sat((q.dist - q.half - .8) / bank)));
}

/** Carve the roads into the survey and bake the masks: r road, g signed road distance, b dryness, a poppies. */
function bakeField(raw: Height, main: PathIndex, forks: PathIndex, course: Course, { cutting, forest, village, forks: ways }: CourseData): BakedField {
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
  const normals = gridNormals(grid);
  return { runs, grid, bed, body, inside, edge, wood: shaded, normals, minY, maxY, heights, mask, slope: slopeOf(normals, inside, shaded) };
}

/** The terrain's vertex normals as a texture (r = x, g = z), filtered between the vertices; b = metres inside the living soil / 8, a = under trees. */
function slopeOf(normals: Float32Array, inside: Float32Array, wood: Float32Array): Uint8Array {
  const data = new Uint8Array(HEIGHT_RES ** 2 * 4);
  for (let k = 0; k < HEIGHT_RES ** 2; k++) {
    data[4 * k] = Math.round((normals[3 * k] * .5 + .5) * 255);
    data[4 * k + 1] = Math.round((normals[3 * k + 2] * .5 + .5) * 255);
    data[4 * k + 2] = Math.round(inside[k] / SOIL_HALF * 255);
    data[4 * k + 3] = Math.round(wood[k] * 255);
  }
  return data;
}

/** All of it for a survey and the course laid over it. */
export const bake = (dem: Pick<SteppeDem, 'meta' | 'valley' | 'course'>, course: Course): BakedField =>
  bakeField(valleyOf(dem), new PathIndex([course.loop], true), new PathIndex(course.forks, false), course, dem.course);
