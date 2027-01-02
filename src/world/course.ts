// The Altai circuit: a hand-placed line (public/data/altai-course.json) laid over the real terrain.
// Width breathes along the lap, crests are sculpted into the road, and two rough forks cut corners.
import * as THREE from 'three/webgpu';
import { ease, sat } from './numbers';
import type { Square, Station } from './path';
import { snapToTiles } from './soilTrack';

export { PathIndex, squareEdge, type Nearest, type Station } from './path';

export interface CourseData {
  /** Centreline control points, x and z in world metres, in driving order. */
  points: [number, number][];
  /** [distance along the lap, full width] in metres, linear in between. */
  width: [number, number][];
  /** Jumps: [distance, height, lead-in, drop-off] in metres. */
  crests: [number, number, number, number][];
  /** Fixed road heights over water: [from, to, height above the lake, metres to ease in and out]. */
  level: [number, number, number, number][];
  /** The wooden bridge, between two lap distances: no ground is raised there. */
  bridge: [number, number];
  /** Where the road runs deep between earth banks. */
  cutting: [number, number];
  /** Where the ground stays level, without the hills of `relief.ts`: [x, z, radius]. */
  calm: [number, number, number][];
  /** Forest floor instead of gravel, between two lap distances. */
  forest: [number, number];
  /** The village street between two lap distances. */
  village: [number, number];
  /** Power lines and rows of birches along the road: [from, to, side], side 1 = right. */
  wires: [number, number, number][];
  birches: [number, number, number][];
  /** Old fences along the open road: [from, to, side, kind]; `snow` are the slatted screens against drifts. */
  fences: [number, number, number, 'rail' | 'snow'][];
  /** Rough alternatives that leave the road at `from` and rejoin it at `to`. */
  forks: { name: string; from: number; to: number; via: [number, number][]; width: number; /** Level with the road instead of over its own bumps. */ flat?: boolean }[];
  /** A strip of old concrete slabs instead of gravel, between two lap distances; the road is straight and 12 m wide there. */
  airstrip: [number, number];
  /** The village square with the monument: x, z, radius, radius of the grass around it. */
  square: [number, number, number, number];
}

export interface Course {
  /** The control points of the file, for the map of the lap (routeMap.ts). */
  points: [number, number][];
  loop: Station[];
  forks: Station[][];
  length: number;
  crests: number[];
  village: [number, number];
  /** The fork that passes the monument on its other side, and where it leaves and rejoins the lap. */
  square: Square & { path: Station[]; from: number; to: number };
  bridge: [number, number];
  airstrip: [number, number];
}

type Height = (x: number, z: number) => number;
const SPACING = 4;

function polyline(points: [number, number][], closed: boolean): { xz: THREE.Vector3[]; length: number } {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, 0, z)), closed, 'centripetal');
  curve.arcLengthDivisions = points.length * 24;
  const length = curve.getLength(), n = Math.round(length / SPACING);
  const xz = curve.getSpacedPoints(n);
  if (closed) xz.pop(); // repeats the first point
  return { xz, length };
}

function widthAt(width: [number, number][], s: number, length: number): number {
  let i = width.length - 1;
  while (i > 0 && width[i][0] > s) i--;
  const [s0, w0] = width[i], [s1, w1] = width[i + 1] ?? [length, width[0][1]];
  return w0 + (w1 - w0) * ease(sat((s - s0) / Math.max(s1 - s0, 1)));
}

/** Gaussian average along the path; `sigma` in samples. */
function smoothed(v: number[], sigma: number, closed: boolean): number[] {
  const n = v.length, reach = Math.ceil(sigma * 3);
  return v.map((_, i) => {
    let sum = 0, weight = 0;
    for (let k = -reach; k <= reach; k++) {
      const w = Math.exp(-.5 * (k / sigma) ** 2);
      sum += w * v[closed ? (i + k + n) % n : Math.min(n - 1, Math.max(0, i + k))];
      weight += w;
    }
    return sum / weight;
  });
}

function stations(xz: THREE.Vector3[], y: number[], half: (i: number) => number, spacing: number, closed: boolean): Station[] {
  const n = xz.length;
  const at = (i: number) => xz[closed ? (i + n) % n : Math.min(n - 1, Math.max(0, i))];
  return xz.map((p, i) => {
    const t = at(i + 1).clone().sub(at(i - 1)).normalize();
    const a = p.clone().sub(at(i - 2)), b = at(i + 2).clone().sub(p);
    const turn = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
    return { x: p.x, y: y[i], z: p.z, tx: t.x, tz: t.z, s: i * spacing, half: half(i), curvature: turn / (2 * spacing) };
  });
}

export function buildCourse(data: CourseData, ground: Height): Course {
  const { xz, length } = polyline(data.points, true);
  const n = xz.length, spacing = length / n;
  const y = smoothed(xz.map((p) => ground(p.x, p.z)), 11 / spacing, true).map((h, i) => {
    for (const [at, height, lead, drop] of data.crests) {
      let d = i * spacing - at;
      d -= length * Math.round(d / length);
      h += height * Math.exp(-1.45 * (d / (d < 0 ? lead : drop)) ** 2);
    }
    for (const [from, to, height, ease_] of data.level) h += (height - h) * ease(1 - sat(Math.max(from - i * spacing, i * spacing - to) / ease_));
    return h;
  });
  const loop = stations(xz, y, (i) => widthAt(data.width, i * spacing, length) / 2, spacing, true);

  const station = (s: number) => loop[Math.round(s / spacing) % n];
  const forks = data.forks.map((f) => {
    // Overlap the road at both ends, so the fork peels off and merges tangentially.
    const ends = [f.from - 24, f.from, f.to, f.to + 24].map(station);
    const at = (s: Station): [number, number] => [s.x, s.z];
    const path = polyline([at(ends[0]), at(ends[1]), ...f.via, at(ends[2]), at(ends[3])], false);
    const m = path.xz.length;
    const own = smoothed(path.xz.map((p) => ground(p.x, p.z)), 3, false);
    const heights = own.map((h, i) => {
      const s = i * SPACING, rest = (m - 1 - i) * SPACING;
      const free = ease(sat((Math.min(s, rest) - 24) / 36));
      if (f.flat) return ends[1].y + (ends[2].y - ends[1].y) * sat((s - 24) / ((m - 1) * SPACING - 48));
      const road = s < rest ? ends[1].y : ends[2].y;
      const bumps = Math.sin(s * .42) * .13 + Math.sin(s * .23 + 1) * .16;
      return road + (h + bumps - road) * free;
    });
    return stations(path.xz, heights, () => f.width / 2, path.length / (m - 1), false);
  });
  const [x, z, r, island] = data.square, round = data.forks.findIndex((f) => f.name === 'square'), { from, to } = data.forks[round];
  const lens = [...loop.filter((q) => q.s >= from && q.s <= to), ...forks[round].slice(6, -6).reverse()].map((q): [number, number] => [q.x, q.z]);
  return { square: { x, z, r, island, lens, path: forks[round], from, to }, points: data.points, loop, forks, length, airstrip: data.airstrip, crests: data.crests.map(([s]) => s), village: data.village, bridge: snapToTiles(data.bridge, length) };
}
