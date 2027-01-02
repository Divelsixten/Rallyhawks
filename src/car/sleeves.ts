// The driver's overall for the eyes that look down on it from inside his helmet: rounder sleeves than the model has,
// closed at the shoulder where his trunk is left out, and cloth that is woven.
import * as THREE from 'three/webgpu';
import { float, fwidth, materialReference, max, normalMap, normalize, sin, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;

/** Every edge of a sleeve is drawn in so many pieces. */
const PIECES = 3;
const NAMES = ['position', 'normal', 'uv', 'tangent'] as const;

/** Where corners lie in the same place they count as one: the picture's seams would tear open otherwise. */
function places(at: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Int32Array {
  const seen = new Map<string, number>();
  return Int32Array.from({ length: at.count }, (_, i) => {
    const key = `${Math.round(at.getX(i) * 2e5)},${Math.round(at.getY(i) * 2e5)},${Math.round(at.getZ(i) * 2e5)}`;
    return seen.get(key) ?? (seen.set(key, i), i);
  });
}
const edge = (a: number, b: number) => a < b ? a * 1e7 + b : b * 1e7 + a;

/** The mesh as lists that can grow. */
class Cloth {
  readonly values: Record<typeof NAMES[number], number[]>;
  readonly joints: number[] = [];
  readonly weights: number[] = [];
  index: number[];

  constructor(readonly g: THREE.BufferGeometry) {
    const read = (name: string) => { const a = g.attributes[name]; return Array.from({ length: a.count * a.itemSize }, (_, i) => a.getComponent(Math.floor(i / a.itemSize), i % a.itemSize)); };
    this.values = { position: read('position'), normal: read('normal'), uv: read('uv'), tangent: read('tangent') };
    this.joints = read('skinIndex');
    this.weights = read('skinWeight');
    this.index = Array.from(g.index!.array);
  }

  get count(): number { return this.values.position.length / 3; }
  get(name: typeof NAMES[number], i: number): number[] { const n = name === 'uv' ? 2 : name === 'tangent' ? 4 : 3; return this.values[name].slice(n * i, n * (i + 1)); }

  /** A corner between others, in these shares. Where it lies is given, or lies between them as well. */
  between(of: number[], share: number[], at?: THREE.Vector3): number {
    for (const name of NAMES) {
      const sum = of.map((i) => this.get(name, i)).reduce((to, v, k) => to.map((x, c) => x + v[c] * share[k]), name === 'uv' ? [0, 0] : name === 'tangent' ? [0, 0, 0, 0] : [0, 0, 0]);
      if (name === 'position' && at) at.toArray(sum);
      if (name === 'normal' || name === 'tangent') { const l = Math.hypot(sum[0], sum[1], sum[2]) || 1; for (let c = 0; c < 3; c++) sum[c] /= l; }
      if (name === 'tangent') sum[3] = this.get(name, of[0])[3];
      this.values[name].push(...sum);
    }
    const bones = new Map<number, number>();
    of.forEach((i, k) => { for (let c = 0; c < 4; c++) { const w = this.weights[4 * i + c] * share[k]; if (w > 0) bones.set(this.joints[4 * i + c], (bones.get(this.joints[4 * i + c]) ?? 0) + w); } });
    const most = [...bones].sort((a, b) => b[1] - a[1]).slice(0, 4), all = most.reduce((s, [, w]) => s + w, 0) || 1;
    for (let c = 0; c < 4; c++) { this.joints.push(most[c]?.[0] ?? 0); this.weights.push((most[c]?.[1] ?? 0) / all); }
    return this.count - 1;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const name of NAMES) g.setAttribute(name, new THREE.Float32BufferAttribute(this.values[name], name === 'uv' ? 2 : name === 'tangent' ? 4 : 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.joints, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.weights, 4));
    return g.setIndex(this.index);
  }
}

/** Draws the triangles `mine` in smaller ones that follow the curve their normals ask for (PN triangles, Vlachos et al. 2001). */
function round(c: Cloth, mine: (a: number, b: number, c: number) => boolean): void {
  const same = places(c.g.attributes.position), old = c.index, out: number[] = [], stays = new Set<number>(), chosen: number[][] = [];
  for (let t = 0; t < old.length; t += 3) {
    const f = [old[t], old[t + 1], old[t + 2]];
    if (mine(f[0], f[1], f[2])) { chosen.push(f); continue; }
    out.push(...f);
    f.forEach((a, k) => stays.add(edge(same[a], same[f[(k + 1) % 3]])));
  }
  const P = (i: number) => new THREE.Vector3().fromArray(c.values.position, 3 * i), M = (i: number) => new THREE.Vector3().fromArray(c.values.normal, 3 * i).normalize();
  // both sides of a seam in the picture get the very same points, or hairline cracks would show
  const made = new Map<string, number>(), points = new Map<string, THREE.Vector3>();
  for (const f of chosen) {
    const p = f.map((i) => P(same[i])), n = f.map((i) => M(same[i]));
    /** The third of the edge a-b that is nearer to a, drawn onto the plane at a. Beside triangles that stay as they are the edge stays straight. */
    const third = (a: number, b: number) => {
      const q = p[a].clone().multiplyScalar(2).add(p[b]).divideScalar(3);
      return stays.has(edge(same[f[a]], same[f[b]])) ? q : q.addScaledVector(n[a], -p[b].clone().sub(p[a]).dot(n[a]) / 3);
    };
    const b = [[0, 1], [1, 0], [1, 2], [2, 1], [2, 0], [0, 2]].map(([a, d]) => third(a, d)), E = b.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(6), V = p.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(3);
    const middle = E.clone().addScaledVector(E.clone().sub(V), .5);
    const at = (u: number, v: number, w: number) => new THREE.Vector3()
      .addScaledVector(p[0], u ** 3).addScaledVector(p[1], v ** 3).addScaledVector(p[2], w ** 3)
      .addScaledVector(b[0], 3 * u * u * v).addScaledVector(b[1], 3 * u * v * v).addScaledVector(b[2], 3 * v * v * w).addScaledVector(b[3], 3 * v * w * w)
      .addScaledVector(b[4], 3 * w * w * u).addScaledVector(b[5], 3 * w * u * u).addScaledVector(middle, 6 * u * v * w);
    const corner = (i: number, j: number): number => {
      const k = [PIECES - i - j, i, j], on = k.map((x, e) => [f[e], x]).filter(([, x]) => x > 0);
      if (on.length === 1) return on[0][0];
      const name = (of: (a: number) => number) => on.map(([a, x]) => `${of(a)}.${x}`).sort().join(), key = name((a) => a), place = name((a) => same[a]);
      if (!points.has(place)) points.set(place, at(k[0] / PIECES, k[1] / PIECES, k[2] / PIECES));
      return made.get(key) ?? (made.set(key, c.between(f, k.map((x) => x / PIECES), points.get(place))), c.count - 1);
    };
    for (let j = 0; j < PIECES; j++) for (let i = 0; i < PIECES - j; i++) {
      out.push(corner(i, j), corner(i + 1, j), corner(i, j + 1));
      if (i + j < PIECES - 1) out.push(corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1));
    }
  }
  c.index = out;
}

/** Closes the holes that are left where the triangles `gone` are not drawn. Returns the first triangle of the lids. */
function close(c: Cloth, gone: (a: number, b: number, c: number) => boolean, dark: number, arm: (i: number) => boolean): number {
  const first = c.index.length / 3, same = places(new THREE.Float32BufferAttribute(c.values.position, 3)), cut = new Set<number>(), rim: [number, number][] = [];
  const each = (want: boolean, go: (a: number, b: number) => void) => { for (let t = 0; t < 3 * first; t += 3) { const f = c.index.slice(t, t + 3); if (gone(f[0], f[1], f[2]) === want) f.forEach((a, k) => go(a, f[(k + 1) % 3])); } };
  each(true, (a, b) => cut.add(edge(same[a], same[b])));
  each(false, (a, b) => { if (cut.has(edge(same[a], same[b])) && arm(a) && arm(b)) rim.push([a, b]); });
  // one lid for each arm
  for (const side of [1, -1]) {
    const mine = rim.filter(([a]) => c.values.position[3 * a] * side > 0);
    if (mine.length < 3) continue;
    const ends = mine.map(([a]) => a), middle = c.between(ends, ends.map(() => 1 / ends.length)), twin = new Map<number, number>();
    const plain = (i: number) => twin.get(i) ?? (twin.set(i, c.between([i], [1])), c.count - 1), all = [middle];
    for (const [a, b] of mine) { c.index.push(plain(b), plain(a), middle); all.push(plain(a), plain(b)); }
    for (const i of all) for (let k = 0; k < 2; k++) c.values.uv[2 * i + k] = c.values.uv[2 * dark + k]; // one dark spot of the picture
  }
  return first;
}

/**
 * Finer sleeves. `arm`: how much of a corner belongs to an arm, 0..1; `glove`: it belongs to a hand; `gone`: a corner that his own view leaves out.
 * Returns the first triangle of the lids that close the shoulders in that view.
 */
export function tailor(suit: THREE.SkinnedMesh, arm: (joints: number[], weights: number[]) => number, glove: (joint: number) => boolean, gone: (y: number, arm: number) => boolean): number {
  const c = new Cloth(suit.geometry), share = (i: number) => arm(c.joints.slice(4 * i, 4 * i + 4), c.weights.slice(4 * i, 4 * i + 4));
  const hand = (i: number) => glove(c.joints[4 * i]), sleeve = (i: number) => !hand(i) && share(i) > .3;
  round(c, (a, b, d) => sleeve(a) || sleeve(b) || sleeve(d));
  const shares = Float32Array.from({ length: c.count }, (_, i) => share(i)), out = (i: number) => gone(c.values.position[3 * i + 1], shares[i]);
  const first = close(c, (a, b, d) => out(a) && out(b) && out(d), Array.from({ length: c.count }, (_, i) => i).find(hand) ?? 0, (i) => shares[i] > .5);
  suit.geometry = c.geometry();
  return first;
}

/** The picture is in many small pieces, whose neighbours show at their edges once it is made smaller: it is kept sharper by so many steps. */
const SHARP = -1.5;
/** Threads to a width of the picture (about 0.8 mm each). */
const THREADS = 1500;

/** The overall's own look with the weave in it, which a picture of the whole man is too coarse for. */
export function woven(from: THREE.MeshStandardMaterial): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.name = from.name;
  for (const k of ['roughnessMap', 'metalnessMap', 'roughness', 'metalness', 'side'] as const) (mat as unknown as Record<string, unknown>)[k] = from[k];
  mat.color.copy(from.color);
  for (const map of [from.map, from.normalMap]) map!.anisotropy = 8; // he looks along his arms
  const at = uv().mul(THREADS) as unknown as V2, turned = vec2(at.x.add(at.y), at.x.sub(at.y)).mul(Math.PI) as unknown as V2;
  // gone before it is finer than the pixels
  const pace = max(fwidth(at.x), fwidth(at.y)) as unknown as N, fine = float(1).sub(smoothstep(.28, .55, pace)) as unknown as N;
  const wave = (v: N) => sin(v) as unknown as N;
  const bump = vec2(wave(turned.x as unknown as N).add(wave(turned.y as unknown as N)), wave(turned.x as unknown as N).sub(wave(turned.y as unknown as N))).mul(fine).mul(.11);
  const plane = texture(from.normalMap!, uv()).bias(float(SHARP)).xyz.mul(2).sub(1) as unknown as V3;
  mat.normalNode = normalMap(normalize(vec3(plane.xy.add(bump), plane.z)).mul(.5).add(.5) as never, vec2(from.normalScale.x, from.normalScale.y) as never);
  const groove = wave(turned.x as unknown as N).mul(wave(turned.y as unknown as N)).mul(fine).mul(.06);
  // white cloth in the sun would lose its folds to the brightness: it is a grey that looks white
  const cloth = texture(from.map!, uv()).bias(float(SHARP)).rgb.mul(materialReference('color', 'color') as never) as unknown as V3, white = smoothstep(.15, .5, cloth.y as unknown as N);
  mat.colorNode = cloth.mul(float(1).sub(white.mul(.45))).mul(float(1).add(groove));
  return mat;
}
