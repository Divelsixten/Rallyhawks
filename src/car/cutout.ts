// Leaves triangles of a geometry out: broken windows, doors that hang open, the seat in front of the driver's eyes.
// Several reasons may hide the same triangle, so each has a name of its own. The index buffer keeps its size and only its
// contents and draw range change, which costs nothing while nothing changes.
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

  private constructor(private readonly g: THREE.BufferGeometry) {
    const from = g.index ? Uint32Array.from(g.index.array) : Uint32Array.from({ length: g.attributes.position.count }, (_, i) => i);
    this.whole = from;
    this.marks = new Uint32Array(from.length / 3);
    g.setIndex(new THREE.BufferAttribute(from.slice(), 1));
    g.setDrawRange(0, from.length);
  }

  get triangles(): number { return this.marks.length; }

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
    const index = this.g.index!, to = index.array as Uint32Array, { whole, marks, hidden } = this;
    let n = 0;
    for (let t = 0; t < marks.length; t++) if (!(marks[t] & hidden)) {
      to[n++] = whole[3 * t];
      to[n++] = whole[3 * t + 1];
      to[n++] = whole[3 * t + 2];
    }
    this.g.setDrawRange(0, n);
    index.needsUpdate = true;
  }
}
