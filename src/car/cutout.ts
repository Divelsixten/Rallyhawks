// Leaves triangles of a geometry out: broken windows, doors that hang open, the seat in front of the driver's eyes.
// Several reasons may hide the same triangle, so each has a name of its own. The index buffer keeps its size and only its
// contents and draw range change, which costs nothing while nothing changes.
// Behind the whole list there may be shorter ones of the same mesh (slim.ts). The same triangles are left out of those.
import * as THREE from 'three/webgpu';

export class Cutout {
  private static readonly made = new WeakMap<THREE.BufferGeometry, Cutout>();
  /** The one cutout of this geometry. Its index must be final by then. */
  static of(g: THREE.BufferGeometry): Cutout {
    let c = Cutout.made.get(g);
    if (!c) Cutout.made.set(g, (c = new Cutout(g)));
    return c;
  }

  /** The corners of all triangles, hidden or not. */
  readonly whole: Uint32Array;
  /** One bit per reason, per triangle. */
  private readonly marks: Uint32Array;
  private readonly names: string[] = [];
  private hidden = 0;
  /** Triangles of the whole list that are not hidden, times 3. */
  private shown: number;
  private levels: { from: number; room: number; index: Uint32Array; marks: Uint32Array; count: number }[] = [];

  private constructor(private readonly g: THREE.BufferGeometry) {
    const from = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
    this.whole = from;
    this.shown = from.length;
    this.marks = new Uint32Array(from.length / 3);
    g.setIndex(new THREE.BufferAttribute(from.slice(), 1));
    g.setDrawRange(0, from.length);
  }

  get triangles(): number { return this.marks.length; }

  /** Why each triangle may be hidden, one bit per reason. */
  get reasons(): Uint32Array { return this.marks; }

  /** Make room for shorter lists, of so many corners each. The mesh must not have been drawn yet. */
  reserve(rooms: readonly number[]): void {
    let from = this.whole.length;
    this.levels = rooms.map((room) => { const l = { from, room, index: NONE, marks: NONE, count: -1 }; from += room; return l; });
    const index = new Uint32Array(from);
    index.set((this.g.index!.array as Uint32Array).subarray(0, this.whole.length));
    this.g.setIndex(new THREE.BufferAttribute(index, 1));
  }

  /** Put a shorter list in its place, or take it away. One that is too long stays out. */
  offer(level: number, index: Uint32Array | null, marks: Uint32Array = NONE): void {
    const l = this.levels[level];
    if (!l) return;
    l.count = -1;
    if (!index || index.length > l.room) return;
    Object.assign(l, { index, marks });
    l.count = this.fill(l.from, index, marks);
  }

  /** Draw this shorter list from now on; -1 = the whole one, which also stands in for one that is missing. */
  draw(level: number): void {
    const l = this.levels[level];
    if (l && l.count >= 0) this.g.setDrawRange(l.from, l.count); else this.g.setDrawRange(0, this.shown);
  }

  private bit(name: string): number {
    let i = this.names.indexOf(name);
    if (i < 0) i = this.names.push(name) - 1;
    if (i > 31) throw new Error('too many cutouts');
    return (1 << i) >>> 0;
  }

  /** Which triangles belong to `name`; `a`, `b`, `c` are their corners. Nothing is hidden yet. */
  mark(name: string, belongs: (a: number, b: number, c: number, triangle: number) => boolean): this {
    const bit = this.bit(name), { whole, marks } = this;
    for (let t = 0; t < marks.length; t++) if (belongs(whole[3 * t], whole[3 * t + 1], whole[3 * t + 2], t)) marks[t] |= bit;
    if (this.hidden & bit) this.write();
    return this;
  }

  /** The corners of the triangles of `name`, for an index of their own. */
  take(name: string): Uint32Array {
    const bit = this.bit(name), out: number[] = [];
    for (let t = 0; t < this.marks.length; t++) if (this.marks[t] & bit) out.push(this.whole[3 * t], this.whole[3 * t + 1], this.whole[3 * t + 2]);
    return Uint32Array.from(out);
  }

  hide(name: string, on: boolean): void {
    const bit = this.bit(name), next = (on ? this.hidden | bit : this.hidden & ~bit) >>> 0;
    if (next === this.hidden) return;
    this.hidden = next;
    this.write();
  }

  private write(): void {
    this.shown = this.fill(0, this.whole, this.marks);
    for (const l of this.levels) if (l.count >= 0) l.count = this.fill(l.from, l.index, l.marks);
    this.g.setDrawRange(0, this.shown);
  }

  /** Write what is not hidden to this place of the index, and return how much that was. */
  private fill(from: number, list: Uint32Array, marks: Uint32Array): number {
    const index = this.g.index!, to = index.array as Uint32Array, { hidden } = this;
    let n = from;
    for (let t = 0; t < marks.length; t++) if (!(marks[t] & hidden)) {
      to[n++] = list[3 * t];
      to[n++] = list[3 * t + 1];
      to[n++] = list[3 * t + 2];
    }
    if (n > from) index.addUpdateRange(from, n - from);
    index.needsUpdate = true;
    return n - from;
  }
}

const NONE = new Uint32Array(0);
