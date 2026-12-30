// The Altai circuit: a hand-placed line (public/data/altai-course.json) laid over the real terrain.
// Width breathes along the lap, crests are sculpted into the road, and two rough forks cut corners.
import * as THREE from 'three/webgpu';
import { ease, sat } from './relief';

export interface CourseData {
  /** Centreline control points, x and z in world metres, in driving order. */
  points: [number, number][];
  /** [distance along the lap, full width] in metres, linear in between. */
  width: [number, number][];
  /** Jumps: [distance, height, lead-in, drop-off] in metres. */
  crests: [number, number, number, number][];
  /** The stretch of living soil (soil.ts), between two lap distances. */
  soil: [number, number];
  /** The part of it with planted verges and finished trees. */
  roadside: [number, number];
  /** The village street between two lap distances. */
  village: [number, number];
  /** Power lines and rows of birches along the road: [from, to, side], side 1 = right. */
  wires: [number, number, number][];
  birches: [number, number, number][];
  /** Rough alternatives that leave the road at `from` and rejoin it at `to`. */
  forks: { name: string; from: number; to: number; via: [number, number][]; width: number }[];
}

export interface Station {
  x: number;
  y: number;
  z: number;
  /** Unit direction of travel. */
  tx: number;
  tz: number;
  /** Distance along the path (m). */
  s: number;
  /** Half the road width (m). */
  half: number;
  /** Signed, 1/m; positive turns right. */
  curvature: number;
}

export interface Course {
  loop: Station[];
  forks: Station[][];
  length: number;
  crests: number[];
  village: [number, number];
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
    const a = p.clone().sub(at(i - 4)), b = at(i + 4).clone().sub(p);
    const turn = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z);
    return { x: p.x, y: y[i], z: p.z, tx: t.x, tz: t.z, s: i * spacing, half: half(i), curvature: turn / (4 * spacing) };
  });
}

export function buildCourse(data: CourseData, ground: Height): Course {
  const { xz, length } = polyline(data.points, true);
  const n = xz.length, spacing = length / n;
  const y = smoothed(xz.map((p) => ground(p.x, p.z)), 28 / spacing, true).map((h, i) => {
    for (const [at, height, lead, drop] of data.crests) {
      let d = i * spacing - at;
      d -= length * Math.round(d / length);
      h += height * Math.exp(-1.45 * (d / (d < 0 ? lead : drop)) ** 2);
    }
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
      const road = s < rest ? ends[1].y : ends[2].y;
      const bumps = Math.sin(s * .42) * .13 + Math.sin(s * .23 + 1) * .16;
      return road + (h + bumps - road) * free;
    });
    return stations(path.xz, heights, () => f.width / 2, path.length / (m - 1), false);
  });
  return { loop, forks, length, crests: data.crests.map(([s]) => s), village: data.village };
}

export interface Nearest {
  /** Distance to the centreline (m), Infinity when nothing is near. */
  dist: number;
  y: number;
  half: number;
  /** +1 right of the direction of travel, -1 left. */
  side: number;
  /** Distance along the path (m). */
  s: number;
}

/** Finds the nearest piece of a path, up to CELL metres away. */
export class PathIndex {
  private static readonly CELL = 40;
  private readonly cells = new Map<number, [Station, Station][]>();

  constructor(paths: Station[][], closed: boolean) {
    const cell = (v: number) => Math.floor(v / PathIndex.CELL);
    for (const p of paths) for (let i = 0; i < p.length - (closed ? 0 : 1); i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      for (let cx = cell(Math.min(a.x, b.x)) - 1; cx <= cell(Math.max(a.x, b.x)) + 1; cx++) {
        for (let cz = cell(Math.min(a.z, b.z)) - 1; cz <= cell(Math.max(a.z, b.z)) + 1; cz++) {
          const k = cx * 4096 + cz;
          const list = this.cells.get(k);
          if (list) list.push([a, b]);
          else this.cells.set(k, [[a, b]]);
        }
      }
    }
  }

  nearest(x: number, z: number): Nearest {
    const best: Nearest = { dist: Infinity, y: 0, half: 0, side: 1, s: 0 };
    let d2 = Infinity;
    for (const [a, b] of this.cells.get(Math.floor(x / PathIndex.CELL) * 4096 + Math.floor(z / PathIndex.CELL)) ?? []) {
      const ux = b.x - a.x, uz = b.z - a.z;
      const t = sat(((x - a.x) * ux + (z - a.z) * uz) / (ux * ux + uz * uz || 1));
      const dx = x - a.x - ux * t, dz = z - a.z - uz * t, d = dx * dx + dz * dz;
      if (d >= d2) continue;
      d2 = d;
      best.y = a.y + (b.y - a.y) * t;
      best.s = a.s + Math.hypot(ux, uz) * t;
      best.half = a.half + (b.half - a.half) * t;
      best.side = ux * dz - uz * dx >= 0 ? 1 : -1;
    }
    best.dist = Math.sqrt(d2);
    return best;
  }
}
