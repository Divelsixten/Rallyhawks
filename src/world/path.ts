// A road as a row of stations, and a quick way to find the nearest piece of it.
import { sat } from './numbers';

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
