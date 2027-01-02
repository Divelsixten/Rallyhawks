// Builds the village's houses from boards, logs, sheets and panes: everything goes into one mesh per group of houses,
// each face with what its material needs to know.
import * as THREE from 'three/webgpu';

/** What a face is made of (see villageMaterial). */
export const WOOD = 0, PAINT = 1, PLASTER = 2, SLATE = 3, TIN = 4, GLASS = 5, BRICK = 6, CLOTH = 7;
export type Rgb = readonly [number, number, number];
type P = readonly [number, number, number];
type Uv = readonly [number, number];

/** From hundreds of metres away a face narrower than this, or smaller than that both ways, covers no pixel (m). */
const NARROW = .1, SMALL = .35;
const speck = (a: number, b: number) => Math.min(a, b) < NARROW || Math.max(a, b) < SMALL;

export class Mesher {
  readonly pos: number[] = [];
  private readonly nor: number[] = [];
  /** Metres along the grain, metres across it, a random number, the kind. */
  private readonly surf: number[] = [];
  /** Colour, and metres above the ground / 8. */
  private readonly tint: number[] = [];
  /** Triangles always drawn, only up close, and only from afar in their place; `away`: those of all and far that still count from very far away. */
  private readonly idx: Record<'all' | 'near' | 'far' | 'away', number[]> = { all: [], near: [], far: [], away: [] };
  private into: 'all' | 'near' | 'far' = 'all';
  private m = new THREE.Matrix4();
  private readonly n = new THREE.Matrix3();
  private readonly v = new THREE.Vector3();
  private readonly w = new THREE.Vector3();
  /** World height of the ground at the house being built. */
  ground = 0;

  constructor(readonly r: () => number) { this.n.identity(); }

  /** Build in a frame moved by x, y, z and turned by yaw, pitch and roll (radians, in that order). */
  at(x: number, y: number, z: number, yaw: number, build: () => void, pitch = 0, roll = 0): void {
    const before = this.m;
    this.m = before.clone().multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ')).setPosition(x, y, z));
    this.n.setFromMatrix4(this.m);
    build();
    this.m = before;
    this.n.setFromMatrix4(before);
  }

  /** `close` is drawn near the camera, `far` instead of it from a distance. */
  either(close: () => void, far?: () => void): void {
    if (this.into !== 'all') { if (this.into === 'near' || !far) close(); else far(); return; }
    this.into = 'near';
    close();
    this.into = 'far';
    far?.();
    this.into = 'all';
  }

  private put(p: P, n: P, uv: Uv, seed: number, kind: number, c: Rgb): void {
    const v = this.v.set(...p).applyMatrix4(this.m), w = this.w.set(...n).applyMatrix3(this.n).normalize();
    this.pos.push(v.x, v.y, v.z);
    this.nor.push(w.x, w.y, w.z);
    this.surf.push(uv[0], uv[1], seed, kind);
    this.tint.push(c[0], c[1], c[2], Math.min(Math.max((v.y - this.ground) / 8, 0), 1));
  }

  private face(tiny: boolean, ...corners: number[]): void {
    this.idx[this.into].push(...corners);
    if (this.into !== 'near' && !tiny) this.idx.away.push(...corners);
  }

  /** Four corners counter-clockwise seen from outside; `ns` gives each corner its own normal. `tiny`: not seen from very far away. */
  quad(a: P, b: P, c: P, d: P, uv: [Uv, Uv, Uv, Uv], kind: number, tint: Rgb, seed = this.r() * 40, ns?: [P, P, P, P], tiny = false): void {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    const n: P = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], i = this.pos.length / 3;
    [a, b, c, d].forEach((p, k) => this.put(p, ns?.[k] ?? n, uv[k], seed, kind, tint));
    this.face(tiny, i, i + 1, i + 2, i, i + 2, i + 3);
  }

  /** A box around x, y, z with its grain along `grain`; `open` leaves out faces: any of the letters lrbtnf (n = back, f = front). */
  box(x: number, y: number, z: number, sx: number, sy: number, sz: number, kind: number, tint: Rgb, grain: 'x' | 'y' | 'z' = 'x', open = ''): void {
    const a = sx / 2, b = sy / 2, c = sz / 2, seed = this.r() * 40;
    const uv = (p: P): Uv => grain === 'x' ? [p[0], p[1] + p[2]] : grain === 'y' ? [p[1], p[0] + p[2]] : [p[2], p[0] + p[1]];
    const face = (id: string, ...q: [P, P, P, P]) => {
      if (open.includes(id)) return;
      const w = q.map(([i, j, k]) => [x + i * a, y + j * b, z + k * c] as const) as [P, P, P, P], l = q.map(([i, j, k]) => uv([i * a, j * b, k * c])) as [Uv, Uv, Uv, Uv];
      this.quad(...w, l, kind, tint, seed, undefined, 'fn'.includes(id) ? speck(sx, sy) : 'lr'.includes(id) ? speck(sz, sy) : speck(sx, sz));
    };
    face('f', [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]);
    face('n', [1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]);
    face('r', [1, -1, 1], [1, -1, -1], [1, 1, -1], [1, 1, 1]);
    face('l', [-1, -1, -1], [-1, -1, 1], [-1, 1, 1], [-1, 1, -1]);
    face('t', [-1, 1, 1], [1, 1, 1], [1, 1, -1], [-1, 1, -1]);
    face('b', [-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]);
  }

  /** A round timber along x from x0 to x1. */
  log(x0: number, x1: number, y: number, z: number, radius: number, kind: number, tint: Rgb, sides = 8): void {
    const seed = this.r() * 40, at = (k: number): P => { const t = k / sides * Math.PI * 2; return [0, Math.cos(t), Math.sin(t)]; };
    for (let k = 0; k < sides; k++) {
      const p = at(k), q = at(k + 1), u = k / sides * radius * 6.28, w = (k + 1) / sides * radius * 6.28;
      const c = (x: number, n: P): P => [x, y + n[1] * radius, z + n[2] * radius];
      this.quad(c(x0, p), c(x0, q), c(x1, q), c(x1, p), [[x0, u], [x0, w], [x1, w], [x1, u]], kind, tint, seed, [p, q, q, p], 2 * radius < NARROW);
      if (k % 2 === 0) for (const [x, s] of [[x0, -1], [x1, 1]] as const) {
        const e = at(k + 2), pale: Rgb = [tint[0] * 1.25, tint[1] * 1.2, tint[2] * 1.1], o: P = [x, y, z], n: P = [s, 0, 0], uv: [Uv, Uv, Uv, Uv] = [[0, 0], [.02, .05], [.04, .1], [.02, .05]];
        if (s < 0) this.quad(o, c(x, e), c(x, q), c(x, p), uv, kind, pale, seed, [n, n, n, n], 2 * radius < SMALL);
        else this.quad(o, c(x, p), c(x, q), c(x, e), uv, kind, pale, seed, [n, n, n, n], 2 * radius < SMALL);
      }
    }
  }

  /** A board cut to an outline (counter-clockwise in x, y) with its front at z and `thick` deep. */
  plate(outline: Uv[], z: number, thick: number, kind: number, tint: Rgb): void {
    const seed = this.r() * 40, i = this.pos.length / 3;
    for (const p of outline) this.put([p[0], p[1], z], [0, 0, 1], p, seed, kind, tint);
    for (const t of THREE.ShapeUtils.triangulateShape(outline.map((p) => new THREE.Vector2(...p)), [])) this.face(false, i + t[0], i + t[1], i + t[2]);
    outline.forEach((p, k) => {
      const q = outline[(k + 1) % outline.length];
      this.quad([p[0], p[1], z - thick], [q[0], q[1], z - thick], [q[0], q[1], z], [p[0], p[1], z], [[0, 0], [.1, 0], [.1, thick], [0, thick]], kind, tint, seed, undefined, speck(thick, Math.hypot(p[0] - q[0], p[1] - q[1])));
    });
  }

  /** A corrugated or seamed sheet on the x, z plane (normal up), waves running along z. */
  sheet(x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, wave: number, deep: number, steps: number, kind: number, tint: Rgb): void {
    const n = Math.max(1, Math.round((x1 - x0) / wave * steps)), seed = this.r() * 40;
    const h = (x: number) => Math.cos(x / wave * Math.PI * 2) * deep, nx = (x: number): P => [Math.sin(x / wave * Math.PI * 2) * deep * Math.PI * 2 / wave, 1, 0];
    for (let i = 0; i < n; i++) {
      const a = x0 + (x1 - x0) * i / n, b = x0 + (x1 - x0) * (i + 1) / n;
      this.quad([a, y1 + h(a), z1], [b, y1 + h(b), z1], [b, y0 + h(b), z0], [a, y0 + h(a), z0], [[z1, a], [z1, b], [z0, b], [z0, a]], kind, tint, seed, [nx(a), nx(b), nx(b), nx(a)]);
    }
  }

  /** The shape seen up close, the one from afar and the one from very far away; they share their corners. */
  build(): [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry] {
    const g = new THREE.BufferGeometry(), { all, near, far, away } = this.idx;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('aSurf', new THREE.BufferAttribute(new Float32Array(this.surf), 4));
    g.setAttribute('aTint', new THREE.BufferAttribute(new Uint8Array(this.tint.map((q) => Math.round(Math.min(Math.max(q, 0), 1) * 255))), 4, true));
    g.computeBoundingSphere();
    const other = (index: number[]) => {
      const h = new THREE.BufferGeometry();
      for (const [k, a] of Object.entries(g.attributes)) h.setAttribute(k, a);
      h.boundingSphere = g.boundingSphere;
      h.setIndex(index);
      return h;
    };
    g.setIndex(all.concat(near));
    return [g, other(all.concat(far)), other(away)];
  }
}
