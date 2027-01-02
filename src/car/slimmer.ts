// Fewer triangles over the same corners: a list of triangles that leaves most of them out and stays within a given
// distance of the surface. Whatever moves the corners (dents, bones, the squash of a tyre) moves these triangles too.
// @ts-expect-error three's types leave this file out
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

type Flag = 'ErrorAbsolute' | 'Prune' | 'Permissive';
const M = MeshoptSimplifier as {
  ready: Promise<void>;
  simplifyWithAttributes(index: Uint32Array, at: Float32Array, atStride: number, more: Float32Array, moreStride: number, weights: number[], lock: Uint8Array | null, target: number, error: number, flags: Flag[]): [Uint32Array, number];
};

export interface Level {
  /** How far (m) the surface may be off. */
  error: number;
  /** Only the shape counts, as in a shadow: corners that share a place become one. */
  bare: boolean;
  /** One byte per triangle: 0 = leave it out altogether. */
  only: Uint8Array | null;
}

type Numbers = Float32Array | Int8Array | Uint8Array | Int16Array | Uint16Array | Int32Array | Uint32Array;
/** Numbers of one kind for all corners as the mesh has them: `size` each, every `stride`, times `unit`. */
export interface Packed { array: Numbers; size: number; stride: number; offset: number; unit: number }

/** An order as it leaves the game: what takes time is left to the worker. */
export interface Packing extends Omit<Order, 'at' | 'more'> { place: Packed; kinds: Packed[] }

/** Side by side: the numbers of all kinds of corner after corner. */
function unpack(kinds: readonly Packed[]): Float32Array {
  const count = Math.ceil((kinds[0].array.length - kinds[0].offset) / kinds[0].stride), wide = kinds.reduce((n, k) => n + k.size, 0), out = new Float32Array(count * wide);
  let at = 0;
  for (const { array, size, stride, offset, unit } of kinds) {
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) out[i * wide + at + k] = Math.max(array[offset + i * stride + k] * unit, unit < 1 ? -1 : -Infinity);
    at += size;
  }
  return out;
}
export const slimPacked = ({ place, kinds, ...o }: Packing): Promise<Slimmed[]> => slim({ ...o, at: unpack([place]), more: unpack(kinds) });

export interface Order {
  /** Corners in the mesh's own units, and how many metres one of those is. */
  at: Float32Array; scale: number;
  index: Uint32Array;
  /** Why each triangle may be hidden (cutout.ts). Triangles with unlike reasons are never melted together. */
  marks: Uint32Array;
  /** What else the corners carry, `weights.length` numbers each: a step of 1/weight counts like the distance it happens over. */
  more: Float32Array; weights: number[];
  /** 1 = this corner stays. */
  lock: Uint8Array | null;
  /** Corners of the triangles of other meshes that lie right on this one: stickers. */
  below: Float32Array | null;
  levels: Level[];
}

export interface Slimmed { index: Uint32Array; marks: Uint32Array }

/** Gives corners with the same numbers one number: `ids` per corner of `index`, `first` = a corner of the mesh for each. `rows`: `size` numbers per corner. */
export function weld(index: Uint32Array, rows: Float32Array, size: number): { ids: Uint32Array; first: number[] } {
  const bits = new Uint32Array(rows.buffer, rows.byteOffset, rows.length), ids = new Uint32Array(index.length), first: number[] = [];
  let slots = 16;
  while (slots < index.length * 1.5) slots *= 2;
  const table = new Int32Array(slots).fill(-1);
  for (let i = 0; i < index.length; i++) {
    const row = index[i] * size;
    let h = 2166136261;
    for (let k = 0; k < size; k++) { h = Math.imul(h ^ bits[row + k], 16777619); h ^= h >>> 15; }
    for (h = h & (slots - 1); ; h = (h + 1) & (slots - 1)) {
      const id = table[h];
      if (id < 0) { table[h] = ids[i] = first.length; first.push(index[i]); break; }
      const other = first[id] * size;
      let same = true;
      for (let k = 0; k < size && same; k++) same = bits[other + k] === bits[row + k];
      if (same) { ids[i] = id; break; }
    }
  }
  return { ids, first };
}

/** Sheets as near to each other as this (m) count as lying on each other, and the cells in which they are looked for. */
const LAID = .0025, CELL = .008;
/** Calls `put` with the cells within `wide` (m) of a triangle, once for each way it faces. */
function cells(at: Float32Array, a: number, b: number, c: number, scale: number, wide: number, put: (key: number) => void): void {
  const k = scale / CELL, w = wide / CELL, [ux, uy, uz, vx, vy, vz] = [at[b] - at[a], at[b + 1] - at[a + 1], at[b + 2] - at[a + 2], at[c] - at[a], at[c + 1] - at[a + 1], at[c + 2] - at[a + 2]];
  const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], long = Math.hypot(...normal), n = Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz)) * k * 1.3) || 1;
  if (!long) return;
  const ways = [0, 1, 2].filter((d) => Math.abs(normal[d]) > .45 * long).map((d) => 2 * d + +(normal[d] > 0));
  for (let i = 0; i <= n; i++) for (let j = 0; i + j <= n; j++) {
    const u = i / n, v = j / n, x = (at[a] + ux * u + vx * v) * k + 1024, y = (at[a + 1] + uy * u + vy * v) * k + 1024, z = (at[a + 2] + uz * u + vz * v) * k + 1024;
    for (let p = Math.floor(x - w); p <= x + w; p++) for (let q = Math.floor(y - w); q <= y + w; q++) for (let r = Math.floor(z - w); r <= z + w; r++) for (const d of ways) put(((p * 2048 + q) * 2048 + r) * 6 + d);
  }
}

/**
 * One byte per corner: 1 = its triangle lies right over or under another sheet that faces the same way: a stripe on the
 * paint, a label on the dashboard. Were one of the two a little off, the other would come through.
 */
export function layered({ at, scale, index, below }: Pick<Order, 'at' | 'scale' | 'index' | 'below'>, to = new Uint8Array(at.length / 3)): Uint8Array {
  const { ids, first } = weld(index, at, 3), up = Int32Array.from(first, (_, i) => i), top = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let t = 0; t < ids.length; t += 3) { up[top(ids[t + 1])] = top(ids[t]); up[top(ids[t + 2])] = top(ids[t]); }
  // the sheet in each cell; -1 = several
  const held = new Map<number, number>(), lay = (sheet: number) => (key: number) => { const h = held.get(key); if (h === undefined) held.set(key, sheet); else if (h !== sheet) held.set(key, -1); };
  for (let t = 0; t < ids.length; t += 3) cells(at, 3 * index[t], 3 * index[t + 1], 3 * index[t + 2], scale, LAID, lay(top(ids[t])));
  if (below) for (let i = 0; i < below.length; i += 9) cells(below, i, i + 3, i + 6, scale, LAID, lay(-2));
  for (let t = 0; t < index.length; t += 3) {
    let on = false;
    cells(at, 3 * index[t], 3 * index[t + 1], 3 * index[t + 2], scale, 0, (key) => { on ||= held.get(key) === -1; });
    if (on) to[index[t]] = to[index[t + 1]] = to[index[t + 2]] = 1;
  }
  return to;
}

export async function slim(o: Order): Promise<Slimmed[]> {
  await M.ready;
  const n = o.weights.length, count = o.at.length / 3, full = new Float32Array(count * (3 + n)), bare = new Float32Array(o.at.length);
  // a zero may have a sign, which would keep two corners apart
  for (let i = 0; i < bare.length; i++) bare[i] = o.at[i] * o.scale + 0;
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) full[i * (3 + n) + k] = bare[3 * i + k];
    for (let k = 0; k < n; k++) full[i * (3 + n) + 3 + k] = o.more[i * n + k] + 0;
  }
  const fixed = o.levels.every((l) => l.bare) ? null : layered(o, o.lock?.slice());
  return o.levels.map((level) => {
    const groups = new Map<number, number[]>(), out: number[] = [], marks: number[] = [];
    for (let t = 0; t < o.marks.length; t++) if (!level.only || level.only[t]) {
      let g = groups.get(o.marks[t]);
      if (!g) groups.set(o.marks[t], (g = []));
      g.push(o.index[3 * t], o.index[3 * t + 1], o.index[3 * t + 2]);
    }
    const rows = level.bare ? bare : full, size = level.bare ? 3 : 3 + n, weights = level.bare ? [] : o.weights;
    for (const [mark, list] of groups) {
      const { ids, first } = weld(Uint32Array.from(list), rows, size), at = new Float32Array(first.length * 3), more = new Float32Array(first.length * Math.max(1, weights.length)), lock = fixed && !level.bare ? new Uint8Array(first.length) : null;
      first.forEach((v, i) => {
        for (let k = 0; k < 3; k++) at[3 * i + k] = bare[3 * v + k];
        for (let k = 0; k < weights.length; k++) more[i * weights.length + k] = rows[v * size + 3 + k];
        if (lock) lock[i] = fixed![v];
      });
      const [less] = M.simplifyWithAttributes(ids, at, 3, more, Math.max(1, weights.length), weights, lock, 0, level.error, ['ErrorAbsolute', 'Prune', 'Permissive']);
      for (let i = 0; i < less.length; i++) out.push(first[less[i]]);
      for (let i = 0; i < less.length; i += 3) marks.push(mark);
    }
    return { index: Uint32Array.from(out), marks: Uint32Array.from(marks) };
  });
}
