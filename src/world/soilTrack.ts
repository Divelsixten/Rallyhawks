// Road coordinates: s along a road (m), l across it (m, + = right). Shared by the soil's maker and its users.
import { PathIndex, squareEdge, type Square, type Station } from './path';
import { blend, ease, sat } from './numbers';
import { Slabs } from './slabs';

/** Cell size across the road (along it, `Track.step` is within 3 % of it), and half the width the soil covers (m). */
export const CELL = .04;
export const HALF = 8;
/** Cells across, and rows in one tile (about 5 m). */
export const NL = Math.round(2 * HALF / CELL);
export const ROWS = 125;
/** Tiles of one road in memory: 320 m. */
export const RING = 64;
const FRAMES = 10; // per tile

/** Tiles of a closed lap: whole rings, so that the ring closes with it. */
const lapTiles = (lap: number) => Math.max(1, Math.round(lap / ROWS / CELL / RING)) * RING;
/** The nearest run of whole tiles to a stretch of the lap. */
export function snapToTiles([from, to]: [number, number], lap: number): [number, number] {
  const long = lap / lapTiles(lap);
  return [Math.round(from / long) * long, Math.round(to / long) * long];
}

/** Everything that describes a road's soil; plain data, so a worker can have it too. */
export interface TrackData {
  stations: Station[];
  /** Length of a closed lap; an open road (a fork) has none. */
  lap?: number;
  /** Forest floor between these distances, gravel elsewhere. */
  forest: [number, number];
  /** Whole tiles without any soil: the bridge. */
  bridge?: [number, number];
  /** Under water between these distances: a bed of river stones instead of a road. */
  ford?: [number, number];
  /** Under the slabs of the airstrip between these distances. */
  airstrip?: [number, number];
  /** Roads that join this one. */
  forks: Station[][];
  /** Open ground beside the road, driven all over. */
  square?: Square;
  /** The lap an open road branches off from. Its soil lies wherever the lap's does not. */
  road?: Station[];
}

export interface Frame { x: number; z: number; tx: number; tz: number; half: number; bend: number; /** Rise per metre. */ slope: number; /** A fork that runs into the road: its centre and half width. */ fork?: { l: number; half: number } }
export interface Spot { s: number; l: number }

export class Track {
  readonly closed: boolean;
  readonly length: number;
  readonly tiles: number;
  /** Tiles in memory; a lap is a whole number of rings, so the ring closes with it. */
  readonly ring: number;
  /** Rows in all, and the length of one (m). */
  readonly ns: number;
  readonly step: number;
  readonly frames: Frame[] = [];
  readonly slabs: Slabs | null;
  private readonly road: PathIndex | null;
  /** A lane across the square has no edge where it leaves the road: its tracks run out this many times more slowly. */
  readonly fade: number;
  private readonly every: number;
  private readonly box = [Infinity, Infinity, -Infinity, -Infinity];

  constructor(readonly data: TrackData) {
    const { stations: q, lap } = data, n = q.length;
    this.closed = lap !== undefined;
    this.slabs = data.airstrip ? new Slabs(data.airstrip) : null;
    this.length = lap ?? q[n - 1].s;
    this.tiles = this.closed ? lapTiles(this.length) : Math.min(RING, Math.round(this.length / ROWS / CELL));
    this.ring = Math.min(RING, this.tiles);
    const mid = q[n >> 1];
    this.fade = !this.closed && data.square && squareEdge(data.square, mid.x, mid.z) < 0 ? 5 : 1;
    this.ns = this.tiles * ROWS;
    this.step = this.length / this.ns;
    this.road = data.road ? new PathIndex([data.road], true) : null;
    const count = this.tiles * FRAMES, spacing = this.closed ? this.length / n : this.length / (n - 1);
    this.every = this.length / count;
    const at = (i: number) => q[this.closed ? (i % n + n) % n : Math.min(n - 1, Math.max(0, i))];
    const bends = (i: number) => (at(i - 1).curvature + 2 * at(i).curvature + at(i + 1).curvature) / 4;
    for (let k = 0; k < count + (this.closed ? 0 : 1); k++) {
      const u = k * this.every / spacing, i = Math.floor(u), t = u - i, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
      const p = (o: 'x' | 'z') => .5 * (2 * b[o] + (c[o] - a[o]) * t + (2 * a[o] - 5 * b[o] + 4 * c[o] - d[o]) * t * t + (3 * b[o] - a[o] - 3 * c[o] + d[o]) * t ** 3);
      const v = (o: 'x' | 'z') => .5 * (c[o] - a[o] + 2 * (2 * a[o] - 5 * b[o] + 4 * c[o] - d[o]) * t + 3 * (3 * b[o] - a[o] - 3 * c[o] + d[o]) * t * t);
      const l = Math.hypot(v('x'), v('z')) || 1, f = { x: p('x'), z: p('z'), tx: v('x') / l, tz: v('z') / l, half: blend(b.half, c.half, t), bend: blend(bends(i), bends(i + 1), t), slope: (c.y - b.y) / spacing };
      this.frames.push(f);
      this.box = [Math.min(this.box[0], f.x), Math.min(this.box[1], f.z), Math.max(this.box[2], f.x), Math.max(this.box[3], f.z)];
    }
    for (const path of data.forks) for (let i = 0; i + 1 < path.length; i++) for (let t = 0; t < 1; t += .07) {
      const a = path[i], b = path[i + 1], spot = this.locate(blend(a.x, b.x, t), blend(a.z, b.z, t), 5);
      if (spot) this.at(Math.round(spot.s / this.every)).fork = { l: spot.l, half: a.half };
    }
  }

  private at(i: number): Frame {
    const n = this.frames.length;
    return this.frames[this.closed ? (i % n + n) % n : Math.min(n - 1, Math.max(0, i))];
  }

  /** A row, a tile or a distance beyond the finish goes on after the start. */
  row(j: number): number { return this.closed ? (j % this.ns + this.ns) % this.ns : Math.min(this.ns - 1, Math.max(0, j)); }
  tile(t: number): number { return this.closed ? (t % this.tiles + this.tiles) % this.tiles : t; }
  /** No soil here: planks. */
  bare(t: number): boolean {
    const b = this.data.bridge, s = (t + .5) * ROWS * this.step;
    return !!b && s > b[0] && s < b[1];
  }
  /** The shorter way from a to b along the road. */
  way(a: number, b: number): number {
    const d = b - a;
    return this.closed ? d - this.length * Math.round(d / this.length) : d;
  }

  frame(s: number, out: Frame = {} as Frame): Frame {
    const u = this.closed ? s / this.every : Math.min(Math.max(s / this.every, 0), this.frames.length - 1.001), i = Math.floor(u), t = u - i;
    const a = this.at(i), b = this.at(i + 1);
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.tx = a.tx + (b.tx - a.tx) * t;
    out.tz = a.tz + (b.tz - a.tz) * t;
    out.half = a.half + (b.half - a.half) * t;
    out.bend = a.bend + (b.bend - a.bend) * t;
    out.slope = a.slope;
    return out;
  }

  /** 1 = forest floor, 0 = steppe gravel. */
  earth(s: number): number {
    const [from, to] = this.data.forest;
    return ease(sat((s - from + 12) / 26)) * ease(sat((to + 12 - s) / 26));
  }

  /** 1 = river bed, 0 = road. */
  wet(s: number): number {
    const f = this.data.ford;
    return f ? ease(sat((s - f[0] + 14) / 10)) * ease(sat((f[1] + 14 - s) / 10)) : 0;
  }

  /** Metres outside the driven width (negative inside), forks included. */
  edge(s: number, l: number): number {
    const u = this.closed ? s / this.every : Math.min(Math.max(s / this.every, 0), this.frames.length - 1.001), i = Math.floor(u), t = u - i, a = this.at(i), b = this.at(i + 1);
    const out = Math.abs(l) - blend(a.half, b.half, t), f = a.fork ?? b.fork, g = b.fork ?? f;
    return f && g ? Math.min(out, Math.abs(l - blend(f.l, g.l, t)) - f.half) : out;
  }

  /** Metres outside this road alone: on the square its soil fades into the common ground, a fork elsewhere takes over at the rim. */
  rim(s: number, l: number): number {
    const own = this.edge(s, l), q = this.data.square;
    if (!q) return own;
    const f = this.frame(s, this.f);
    return Math.hypot(f.x - q.x, f.z - q.z) < 95 ? Math.abs(l) - f.half : own;
  }

  /** The same, but the village square belongs to the driven ground. */
  verge(s: number, l: number): number {
    const own = this.edge(s, l), q = this.data.square;
    if (!q) return own;
    const [x, z] = this.world(s, l);
    return Math.abs(x - q.x) > 80 || Math.abs(z - q.z) > 60 ? own : Math.min(own, squareEdge(q, x, z));
  }

  /** Metres from the soil of the road a fork joins; negative inside it. */
  margin(s: number, l: number): number {
    if (!this.road) return 20;
    const d = this.road.nearest(...this.world(s, l)).dist - HALF;
    return Math.min(20, d > 0 ? d / this.fade : d);
  }

  /** 1 inside the map, easing to 0 towards its rim, where it must meet the plain ground. */
  weight(s: number, l: number): number { return Track.across(l) * Track.along(this.margin(s, l)); }
  static across(l: number): number { return ease(sat((HALF - .6 - Math.abs(l)) / 1.5)); }
  static along(margin: number): number { return ease(sat((margin - .6) / 1.5)); }

  private readonly f = {} as Frame;
  world(s: number, l: number): [number, number] {
    const f = this.frame(s, this.f);
    return [f.x - f.tz * l, f.z + f.tx * l];
  }

  /** World to road coordinates, or null when the point is off the map. */
  locate(x: number, z: number, margin = 0): Spot | null {
    const reach = HALF + margin + 2, b = this.box;
    if (x < b[0] - reach || z < b[1] - reach || x > b[2] + reach || z > b[3] + reach) return null;
    const n = this.frames.length;
    let best = Infinity, k = 0;
    for (let i = 0; i < n; i += 12) {
      const f = this.frames[i], d = (x - f.x) ** 2 + (z - f.z) ** 2;
      if (d < best) { best = d; k = i; }
    }
    if (best > (reach + 7) ** 2) return null;
    for (let i = k - 11, end = k + 11; i <= end; i++) if (this.closed || (i >= 0 && i < n)) {
      const f = this.at(i), d = (x - f.x) ** 2 + (z - f.z) ** 2;
      if (d < best) { best = d; k = i; }
    }
    return this.refine(x, z, k * this.every, margin);
  }

  /** The same, from a distance along the road that is right within a few metres. */
  refine(x: number, z: number, s: number, margin = 0): Spot | null {
    let l = 0;
    for (let turn = 0; turn < 2; turn++) {
      const f = this.frame(s, this.f), dx = x - f.x, dz = z - f.z;
      l = dz * f.tx - dx * f.tz;
      s += (dx * f.tx + dz * f.tz) / Math.max(1 - l * f.bend, .3);
    }
    if (this.closed) s = (s % this.length + this.length) % this.length;
    else if (s < -margin || s > this.length + margin) return null;
    return Math.abs(l) > HALF + margin ? null : { s, l };
  }

  /** The tile whose middle is closest to a point, and how far that is (m). */
  closest(x: number, z: number): { tile: number; dist: number } {
    let best = Infinity, tile = 0;
    for (let t = 0; t < this.tiles; t++) {
      const f = this.at(t * FRAMES + FRAMES / 2), d = (x - f.x) ** 2 + (z - f.z) ** 2;
      if (d < best) { best = d; tile = t; }
    }
    return { tile, dist: Math.sqrt(best) };
  }
}

/** The terrain mesh below is lowered by SINK, the body's ground by BODY_SINK, within COVER of the centreline. */
const SINK = .45, COVER = 5.1;
export const BODY_SINK = .2;
/** How far the terrain mesh makes room for the soil, `dist` metres from the centreline. */
export const sinkAt = (dist: number) => dist < COVER ? SINK : 0;
/** How deep a point lies inside the map (m), for cutting the terrain away beneath it. */
export const insideAt = (dist: number) => sat((HALF - dist) / HALF) * HALF;
