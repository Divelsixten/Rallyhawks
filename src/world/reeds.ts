// Reed in the shallows: round stalks with folded leaves that arch over and brown plumes on top. Close clumps are full
// models, further ones have the same stalks and leaves in fewer pieces; they take turns through a fine dither, like
// the trees. A stand is dark at its foot and bright at its tips, and every leaf takes the sun on the side that faces it.
import * as THREE from 'three/webgpu';
import { ON_CHANGE } from '../look/buffers';
import {
  attribute, cameraPosition, cameraViewMatrix, cos, dot, interleavedGradientNoise, length, mix, normalize, positionGeometry, normalGeometry, pow,
  saturate, screenCoordinate, sin, smoothstep, step, time, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { MIRROR_LAYER } from '../look/mirror';
import { airU } from '../look/airLight';
import { fogU } from '../look/fog';
import type { PlantQuality } from '../look/quality';
import { U } from '../look/uniforms';
import { mulberry32 } from './relief';
import { WIND, carContact, gustAt, type N, type V2, type V3, type V4 } from './vegetation';
import { keepOutside } from '../look/carSpace';
import { inSight } from './sight';

export interface Clump { x: number; y: number; z: number; yaw: number; wide: number; tall: number; tone: number; hue: number }
type P = [number, number, number];

const GREEN: P = [.1, .175, .04], TIP: P = [.19, .255, .065], STRAW: P = [.36, .27, .135], PLUME: P = [.27, .175, .1], STALK: P = [.17, .19, .065];
const mixed = (a: P, b: P, t: number): P => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as P;

/** One clump, the same plants at every detail: 0 the full model, 1 lighter, 2 for the distance. */
export function reedGeometry(detail: 0 | 1 | 2, seed: number): THREE.BufferGeometry {
  const p: number[] = [], n: number[] = [], c: number[] = [], sway: number[] = [], index: number[] = [], r = mulberry32(seed);
  /** `t`: how far up the plant (it bends from the root), `loose`: how freely the point flutters. */
  const vertex = (q: P, normal: P, colour: P, t: number, loose: number): number => {
    // the light only reaches down so far between the stalks
    const deep = Math.min(1, Math.max(0, (q[1] - .1) / 1.5)), dark = .1 + .9 * deep ** 1.15;
    p.push(...q); n.push(...normal); c.push(colour[0] * dark, colour[1] * dark, colour[2] * dark); sway.push(t, loose);
    return p.length / 3 - 1;
  };
  for (let i = 0; i < 15; i++) {
    const a = i * 2.39996 + r() * .8, out = Math.sqrt((i + .4) / 15) * .62, x0 = Math.cos(a) * out, z0 = Math.sin(a) * out;
    const old = r() < .2, plumed = old || r() < .28, h = (old ? 2.2 : 1.7) + r() * .75, lean = .06 + r() * .22 + out * .12, to = a + (r() - .5) * 1.5, lx = Math.cos(to) * lean, lz = Math.sin(to) * lean;
    const at = (t: number): P => [x0 + lx * t * t, h * t * (1 - lean * .09 * t), z0 + lz * t * t], turn = r() * 6.283, shade = .8 + r() * .4;
    const kept = detail < 2 || i % 2 === 0, broad = [1, 1.25, 2.9][detail], stem = mixed(old ? STRAW : STALK, STRAW, r() * .25).map((v) => v * shade) as P;
    if (kept) {
      const rows = detail ? [0, .55, 1] : [0, .3, .6, .85, 1];
      rows.forEach((t, k) => {
        const q = at(t), w = (.0075 - .004 * t) * broad, sides = detail ? 2 : 4;
        for (let s = 0; s < sides; s++) {
          const b = turn + s * (detail ? Math.PI : 2.0944), u = Math.cos(b), v = Math.sin(b);
          const j = vertex([q[0] + u * w, q[1], q[2] + v * w], detail ? [-Math.sin(turn), .3, Math.cos(turn)] : [u, .1, v], stem, t, 0);
          if (k && s) index.push(j - 1 - sides, j - sides, j - 1, j - sides, j, j - 1);
        }
      });
    }
    // leaves off both sides in turn, the lowest dry and hanging
    for (let k = 0; k < 8; k++) {
      const t = .1 + k / 8 * .8 + r() * .05, yaw = turn + (k % 2) * Math.PI + (r() - .5) * 1.1, long = (.55 + r() * .4) * (1.1 - Math.abs(t - .5) * .7), wide = (.0105 + r() * .006) * broad, twist = (r() - .5) * 1.1;
      const dry = old ? r() < .45 : k < 2 && r() < .6, tone = .72 + r() * .56, ripe = r();
      if (!kept || (old && r() < .55) || (detail === 1 && k % 3 === 1) || (detail === 2 && k % 3 !== 0)) continue;
      // steep off the stalk, tipping over towards its end
      const steep = dry ? .3 : 1.18 + r() * .27, tips = (dry ? 1.6 : .35 + r() ** 2 * 1.9), foot = at(t), dx = Math.cos(yaw), dz = Math.sin(yaw), body = dry ? STRAW : mixed(GREEN, STRAW, ripe * .16), tip = dry ? STRAW : mixed(TIP, STRAW, ripe * .3);
      const cuts = [[0, .35, .5, 1], [0, .5, 1], [0, 1]][detail], half = detail ? [0] : [-1, 1];
      let last: number[] = [];
      cuts.forEach((q, m) => {
        const now = steep - tips * q * q, run = Math.cos(now), climb = Math.sin(now);
        let f = 0, up = 0; // along the bow so far
        for (let e = .5; e < 8; e++) { const v = steep - tips * (q * e / 8) ** 2; f += Math.cos(v) * long * q / 8; up += Math.sin(v) * long * q / 8; }
        const mid: P = [foot[0] + dx * f, foot[1] + up, foot[2] + dz * f], w = wide * (detail === 2 ? 1 - q : Math.sin(Math.PI * Math.min(1, .22 + q * .78)) ** .8), roll = twist * q;
        // square to the leaf: across it, and out of its face
        const ax = -dz * Math.cos(roll), ay = Math.sin(roll), az = dx * Math.cos(roll), fx = -dx * climb - ax * Math.sin(roll), fy = run, fz = -dz * climb - az * Math.sin(roll);
        const colour = mixed(body, tip, q ** 1.4).map((v) => v * tone) as P, row: number[] = [], flutter = q * long * 1.6;
        const point = (side: number, face: number, lift: number) => row.push(vertex([mid[0] + ax * w * side, mid[1] + ay * w * side + lift, mid[2] + az * w * side], [fx - ax * face, fy - ay * face, fz - az * face], colour, t, flutter));
        // folded along the middle, so that its two halves catch the light differently
        if (detail) { point(-1, 0, 0); point(1, 0, 0); } else for (const s of half) { point(s < 0 ? -1 : 0, s * .75, s < 0 ? w * .55 : 0); point(s < 0 ? 0 : 1, s * .75, s < 0 ? 0 : w * .55); }
        if (m) for (let e = 0; e < row.length; e += 2) index.push(last[e], last[e + 1], row[e], last[e + 1], row[e + 1], row[e]);
        last = row;
      });
    }
    // a loose tassel that hangs over to one side
    if (plumed) {
      const count = [26, 11, 3][detail], over = r() * 6.283;
      for (let b = 0; b < 26; b++) {
        const f = r(), t = .84 + .16 * f, yaw = over + (r() - .5) * 2.8, long = (.27 - .15 * f) * (.7 + r() * .6), w = (.006 + r() * .006) * [1, 1.8, 5][detail], tone = .7 + r() * .7, pale = r();
        if (b >= count || !kept) continue;
        const q = at(t), dx = Math.cos(yaw), dz = Math.sin(yaw), colour = mixed(PLUME, STRAW, pale * .7).map((v) => v * tone) as P, j = p.length / 3;
        for (const [u, side, lift] of [[0, 0, 0], [.45, -1, .34], [.45, 1, .34], [1, 0, .05]]) vertex([q[0] + dx * long * u - dz * w * side, q[1] + long * lift, q[2] + dz * long * u + dx * w * side], [dx * .3 - dz * side * .5, .8, dz * .3 + dx * side * .5], colour, t, u * .35);
        index.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  g.setAttribute('aColour', new THREE.Float32BufferAttribute(c, 3));
  g.setAttribute('aSway', new THREE.Float32BufferAttribute(sway, 2));
  g.setIndex(index);
  return g;
}

function reedMaterial(from: [number, number] | null, to: [number, number] | null): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const at = attribute('aAt', 'vec4') as unknown as V4, how = attribute('aHow', 'vec4') as unknown as V4, sway = attribute('aSway', 'vec2') as unknown as V2;
  const c = cos(at.w), s = sin(at.w), about = (v: V3): V3 => vec3(v.x.mul(c).sub(v.z.mul(s)), v.y, v.x.mul(s).add(v.z.mul(c))) as V3;
  const local = about((positionGeometry as unknown as V3).mul(vec3(how.x, how.y, how.x)) as V3).toVar() as unknown as V3, own = at.x.mul(.731).add(at.z.mul(.417)).fract() as unknown as N;
  const gust = gustAt(at.xz as unknown as V2, own.mul(2) as unknown as N).toVar() as unknown as N, up2 = sway.x.mul(sway.x), t = time.mul(U.wind);
  const beat = own.mul(6.283).add(local.x.mul(5)).add(local.z.mul(4)), swing = sin(t.mul(1.9).add(beat)).mul(gust.mul(.09).add(.02));
  const contact = carContact(at.xz as unknown as V2, at.y as unknown as N).toVar() as unknown as V3;
  const push = WIND.mul(gust.mul(.4).add(.04).add(swing)).mul(contact.y.oneMinus()).add(contact.xz.mul(1.3)).mul(up2);
  const flutter = sin(t.mul(7.3).add(beat.mul(3))).mul(gust.mul(.07).add(.012)).mul(sway.y);
  mat.positionNode = at.xyz.add(local).add(vec3(push.x, dot(push, push).mul(-.28).add(flutter).sub(contact.y.mul(up2).mul(.5)), push.y)).add(vec3(WIND.x, 0, WIND.y).mul(gust.mul(sway.y).mul(.12)));

  const d = varying(length(at.xz.sub(vec2(cameraPosition.x, cameraPosition.z)))) as unknown as N, dither = interleavedGradientNoise(screenCoordinate.xy) as unknown as N;
  const comes = from ? dither.lessThan(smoothstep(from[0], from[1], d)) : null, goes = to ? dither.greaterThanEqual(smoothstep(to[0], to[1], d)) : null;
  const shown = comes && goes ? comes.and(goes) : comes ?? goes;
  if (shown) mat.maskNode = shown;
  mat.maskShadowNode = vec3(1).x.greaterThan(0);

  // a leaf is thin: with the sun behind it, it glows through in yellow green instead of turning black
  const n = varying(about(normalGeometry as unknown as V3)) as unknown as V3, face = normalize(n), sun = dot(face, fogU.toSun);
  const eye = normalize(cameraPosition.sub(varying(at.xyz.add(local)))), behind = step(dot(face, eye).mul(sun), 0);
  const lit = normalize(face.mul(sun.sign().add(.001)).add(vec3(0, .22, 0)));
  mat.normalNode = cameraViewMatrix.mul(vec4(lit, 0)).xyz;
  const into = pow(saturate(dot(eye.negate(), fogU.toSun)), 3).mul(airU.sun);
  const through = mix(vec3(1), vec3(.8, .92, .32).mul(into.mul(1.5).add(.7)), behind);
  const hue = mix(vec3(.82, .98, 1.02), vec3(1.2, 1.02, .86), how.w);
  mat.colorNode = varying(attribute('aColour', 'vec3').mul(hue).mul(how.z).mul(gust.mul(.16).add(.9))).mul(through);
  keepOutside(mat);
  return mat;
}

/** The clumps of one detail that are drawn now. */
class Stand {
  readonly mesh: THREE.Mesh;
  private readonly at: THREE.InstancedBufferAttribute;
  private readonly how: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private shown: readonly Clump[] = [];

  constructor(name: string, shape: THREE.BufferGeometry, material: THREE.Material, room: number) {
    this.geometry.setIndex(shape.index);
    for (const [k, a] of Object.entries(shape.attributes)) this.geometry.setAttribute(k, a);
    const four = (k: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(4 * room), 4).setUsage(ON_CHANGE); this.geometry.setAttribute(k, a); return a; };
    this.at = four('aAt');
    this.how = four('aHow');
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  fill(list: readonly Clump[]): void {
    const { shown } = this;
    if (list.length === shown.length && list.every((q, i) => q === shown[i])) return;
    this.shown = list.slice();
    list.forEach((q, i) => { this.at.setXYZW(i, q.x, q.y, q.z, q.yaw); this.how.setXYZW(i, q.wide, q.tall, q.tone, q.hue); });
    for (const a of [this.at, this.how]) { a.clearUpdateRanges(); a.addUpdateRange(0, 4 * list.length); a.needsUpdate = list.length > 0; }
    this.geometry.instanceCount = list.length;
    this.mesh.visible = list.length > 0;
  }

  dispose(): void { this.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

const CELL = 30; // m: reeds are culled in squares

export class Reeds {
  readonly group = new THREE.Group();
  /** What the eye sees. The mirror has a plain stand of its own: its picture is small and the waves break it up. */
  readonly models = new THREE.Group();
  private mirrored?: Stand;
  private readonly cells: { x: number; z: number; top: number; clumps: Clump[]; /** Every second and every fourth, but wider: for far away. */ thin: Clump[][]; seen: boolean; from: THREE.Vector3 }[] = [];
  private readonly shapes = ([0, 1, 2] as const).map((d) => reedGeometry(d, 7741));
  private stands: Stand[] = [];
  private reach = [0, 0];
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();
  private readonly ball = new THREE.Sphere();

  constructor(private readonly clumps: Clump[], private readonly height: (x: number, z: number) => number = () => -Infinity) {
    this.group.name = 'reeds';
    this.group.add(this.models);
    const cells = new Map<string, Clump[]>();
    for (const q of clumps) {
      const key = Math.floor(q.x / CELL) + ',' + Math.floor(q.z / CELL), list = cells.get(key);
      if (list) list.push(q); else cells.set(key, [q]);
    }
    for (const [key, list] of cells) { const [i, j] = key.split(',').map(Number); this.cells.push({ x: (i + .5) * CELL, z: (j + .5) * CELL, top: Math.max(...list.map((q) => q.y + 3.2 * q.tall)), clumps: list, thin: [list, ...[2, 4].map((n) => list.filter((_, k) => k % n === 0).map((q) => ({ ...q, wide: q.wide * n ** .6 })))], seen: true, from: new THREE.Vector3(Infinity, 0, 0) }); }
    this.setQuality({ spacing: 1, reach: 1 });
  }

  setQuality({ reach, plain }: PlantQuality): void {
    for (const s of this.stands) { this.models.remove(s.mesh); s.dispose(); }
    if (this.mirrored) { this.group.remove(this.mirrored.mesh); this.mirrored.dispose(); }
    const near: [number, number] = [11 * reach, 20 * reach], mid: [number, number] = [42 * reach, 66 * reach];
    this.reach = [near[1], mid[1]];
    this.stands = [[null, near], [near, mid], [mid, null]].map(([from, to], d) => new Stand('reeds-' + d, this.shapes[plain ? Math.min(d + 1, 2) : d], reedMaterial(from as [number, number] | null, to as [number, number] | null), this.clumps.length));
    this.stands[0].mesh.castShadow = this.stands[1].mesh.castShadow = true;
    this.models.add(...this.stands.map((s) => s.mesh));
    this.mirrored = new Stand('reeds-mirror', this.shapes[2], reedMaterial(null, null), this.clumps.length);
    this.mirrored.mesh.layers.set(MIRROR_LAYER);
    this.group.add(this.mirrored.mesh);
  }

  /** After the camera moved. */
  update(camera: THREE.PerspectiveCamera): void {
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    const lists: Clump[][] = [[], [], []], all: Clump[] = [], [near, mid] = this.reach, eye = camera.position;
    for (const cell of this.cells) {
      this.ball.center.set(cell.x, 1, cell.z);
      this.ball.radius = CELL * .71 + 1.5;
      if (!this.frustum.intersectsSphere(this.ball)) continue;
      if (cell.from.distanceTo(eye) > 3) {
        cell.from.copy(eye);
        cell.seen = inSight(this.height, eye, cell.x, cell.z, CELL * .71, cell.top);
      }
      if (!cell.seen) continue;
      const far = Math.hypot(cell.x - eye.x, cell.z - eye.z) - CELL * .71, some = cell.thin[far > 4 * mid ? 2 : far > 2 * mid ? 1 : 0];
      for (const q of some) all.push(q);
      if (far > mid) { for (const q of some) lists[2].push(q); continue; }
      for (const q of cell.clumps) {
        const d = Math.hypot(q.x - eye.x, q.z - eye.z);
        if (d < near) lists[0].push(q);
        if (d > near * .6 && d < mid) lists[1].push(q);
        if (d > mid * .65) lists[2].push(q);
      }
    }
    lists.forEach((l, d) => this.stands[d].fill(l));
    this.mirrored!.fill(all);
  }
}
