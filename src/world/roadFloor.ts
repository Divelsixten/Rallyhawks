// What lies and grows on the soil: stones in four sizes, low plants, cones, twigs and roots. soilMaker.ts strews them.
// Everything stands on the living height map in the vertex shader, so it sinks and lifts with the ground.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, cos, dot, float, fract, mix, normalize, positionGeometry, saturate, sin, smoothstep, step, varying, vec3, vec4,
} from 'three/tsl';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { fogU } from '../look/fog';
import { LOOSE, type Boulder, type Boulders } from './boulders';
import { breeze } from './meadow';
import { mulberry32, noise, sat } from './numbers';
import type { Soil } from './soil';
import { LOT, type Tile } from './soilMaker';
import { HALF, ROWS } from './soilTrack';
import { soilAt } from './soilLook';
import { keepOutside } from '../look/carSpace';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;
type Rng = () => number;

// ---------------------------------------------------------------- shapes

/** A stone: a lump cut by random planes, so it has worn faces and broken edges. */
export function stone(r: Rng, detail: number, cuts: number, flat: number): THREE.BufferGeometry {
  let geo: THREE.BufferGeometry = mergeVertices(new THREE.IcosahedronGeometry(1, detail).deleteAttribute('normal').deleteAttribute('uv'), 1e-3);
  const p = geo.getAttribute('position'), v = new THREE.Vector3();
  const planes = Array.from({ length: cuts }, () => ({ n: new THREE.Vector3(r() - .5, (r() - .5) * .8, r() - .5).normalize(), d: .5 + r() * .36 }));
  const long = new THREE.Vector3(.8 + r() * .5, flat * (.75 + r() * .4), .7 + r() * .35), seed = r() * 90;
  for (let k = 0; k < p.count; k++) {
    v.fromBufferAttribute(p, k);
    v.multiplyScalar(.9 + .2 * noise(v.x * 1.7 + seed, v.z * 1.7 + v.y * 1.3));
    for (const q of planes) {
      const over = v.dot(q.n) - q.d;
      if (over > 0) v.addScaledVector(q.n, -over * .93);
    }
    if (detail > 1) v.multiplyScalar(1 + (noise(v.x * 6 + seed, v.z * 6 + v.y * 5) - .5) * .06);
    p.setXYZ(k, v.x * long.x, v.y * long.y, v.z * long.z);
  }
  geo = toCreasedNormals(geo, .55);
  return geo;
}

/** Collects triangles with a colour, a height share (0 root .. 1 tip) and an upward-leaning normal. */
class Shape {
  private readonly p: number[] = [];
  private readonly n: number[] = [];
  private readonly c: number[] = [];
  private readonly b: number[] = [];

  tri(points: THREE.Vector3[], tone: THREE.Color[], bend: number[]): void {
    const n = points[1].clone().sub(points[0]).cross(points[2].clone().sub(points[0])).normalize();
    if (n.y < 0) n.negate();
    n.y += .9;
    n.normalize();
    points.forEach((q, i) => {
      this.p.push(q.x, q.y, q.z);
      this.n.push(n.x, n.y, n.z);
      this.c.push(tone[i].r, tone[i].g, tone[i].b);
      this.b.push(bend[i]);
    });
  }

  /**
   * A leaf along a curve from `root`: heading `yaw`, rising at `pitch` and sagging by `sag` (radians),
   * with a crease along its middle. `outline` gives the half-width (share of `wide`) from base to tip.
   */
  leaf(root: THREE.Vector3, yaw: number, pitch: number, sag: number, length: number, wide: number, outline: number[], dark: THREE.Color, light: THREE.Color, fold = .25): THREE.Vector3 {
    const n = outline.length - 1, dir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)), side = new THREE.Vector3(-dir.z, 0, dir.x);
    const mid: THREE.Vector3[] = [root.clone()];
    for (let i = 1; i <= n; i++) {
      const a = pitch - sag * (i / n);
      mid.push(mid[i - 1].clone().addScaledVector(dir, Math.cos(a) * length / n).add(new THREE.Vector3(0, Math.sin(a) * length / n, 0)));
    }
    const tone = (i: number, rim: number) => dark.clone().lerp(light, Math.min(1, i / n * .7 + rim * .35));
    const tip = (i: number) => sat(mid[i].y * 6 + i / n * .35);
    for (let i = 0; i < n; i++) for (const q of [-1, 1]) {
      const rim = (j: number) => mid[j].clone().addScaledVector(side, q * wide * outline[j]).add(new THREE.Vector3(0, wide * outline[j] * fold, 0));
      const a = mid[i], b = mid[i + 1], c = rim(i), d = rim(i + 1);
      if (outline[i] > 0) this.tri([a, b, c], [tone(i, 0), tone(i + 1, 0), tone(i, 1)], [tip(i), tip(i + 1), tip(i)]);
      if (outline[i + 1] > 0) this.tri([c, b, d], [tone(i, 1), tone(i + 1, 0), tone(i + 1, 1)], [tip(i), tip(i + 1), tip(i + 1)]);
    }
    return mid[n];
  }

  dome(at: THREE.Vector3, radius: number, height: number, dark: THREE.Color, light: THREE.Color, r: Rng): void {
    const rings = radius < .02 ? 2 : 3, n = radius < .02 ? 5 : 7, grid: THREE.Vector3[][] = [], seed = r() * 50;
    for (let j = 0; j <= rings; j++) grid.push(Array.from({ length: n }, (_, i) => {
      const a = i / n * Math.PI * 2 + j * .2, q = j / rings * Math.PI / 2, wob = .8 + .4 * noise(Math.cos(a) * 1.4 + seed, Math.sin(a) * 1.4 + j);
      return new THREE.Vector3(at.x + Math.cos(a) * Math.cos(q) * radius * wob, at.y + Math.sin(q) * height, at.z + Math.sin(a) * Math.cos(q) * radius * wob);
    }));
    for (let j = 0; j < rings; j++) for (let i = 0; i < n; i++) {
      const a = grid[j][i], b = grid[j][(i + 1) % n], c = grid[j + 1][i], d = grid[j + 1][(i + 1) % n];
      const lo = dark.clone().lerp(light, j / rings), hi = dark.clone().lerp(light, (j + 1) / rings), e = [j * .1, j * .1, j * .1 + .1];
      this.tri([a, b, c], [lo, lo, hi], e);
      if (j < rings - 1) this.tri([b, d, c], [lo, hi, hi], e);
    }
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    geo.setAttribute('aBend', new THREE.Float32BufferAttribute(this.b, 1));
    return geo;
  }
}

const rgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b);
const OVAL = [0, 1, .85, 0], BLADE = [1, .75, 0], ROUND = [.15, 1, .5];
const at = (r: Rng, spread: number, y = 0) => { const a = r() * 6.283, d = Math.sqrt(r()) * spread; return new THREE.Vector3(Math.cos(a) * d, y, Math.sin(a) * d); };

/** Low plants of a Siberian forest edge, then of the dry steppe. Each returns one plant or a hand-sized clump. */
const PLANTS: Record<string, (r: Rng) => THREE.BufferGeometry> = {
  grass(r) {
    const g = new Shape();
    for (let i = 0; i < 11; i++) g.leaf(at(r, .07), r() * 6.283, 1.35 - r() * .55, .5 + r() * .9, .09 + r() * .13, .0045 + r() * .003, BLADE, rgb(.05, .075, .02), i % 5 ? rgb(.17, .21, .06) : rgb(.36, .29, .12), 0);
    return g.build();
  },
  clover(r) {
    const g = new Shape(), dark = rgb(.035, .075, .022), light = rgb(.115, .2, .055);
    for (let i = 0; i < 6; i++) {
      const root = at(r, .055), yaw = r() * 6.283, top = g.leaf(root, yaw, 1.3, .5, .05 + r() * .05, .0025, [1, 1], dark, light, 0);
      for (let k = 0; k < 3; k++) g.leaf(top, yaw + k * 2.094, .25, .35, .024 + r() * .008, .012, ROUND, dark, light);
    }
    for (let i = 0; i < 1; i++) {
      const top = g.leaf(at(r, .05), r() * 6.283, 1.45, .3, .1 + r() * .04, .0025, [1, 1], dark, light, 0);
      g.dome(top, .011, .014, rgb(.42, .3, .26), rgb(.74, .69, .6), r);
    }
    return g.build();
  },
  plantain(r) {
    const g = new Shape(), n = 7, turn = r() * 6;
    for (let i = 0; i < n; i++) g.leaf(new THREE.Vector3(), turn + i / n * 6.283 + r() * .4, .55 + r() * .35, .6 + r() * .5, .1 + r() * .06, .03 + r() * .008, [.12, .3, .95, 1, .6, 0], rgb(.045, .07, .022), rgb(.15, .2, .062), .35);
    for (let i = 0; i < 3; i++) g.leaf(new THREE.Vector3(), r() * 6.283, 1.4, .25, .17 + r() * .07, .0045, [.35, .35, 1, .9, .3], rgb(.1, .11, .04), rgb(.2, .13, .06), .5);
    return g.build();
  },
  fern(r) {
    const g = new Shape(), n = 6, turn = r() * 6, dark = rgb(.032, .06, .018), light = rgb(.13, .2, .05);
    for (let i = 0; i < n; i++) {
      const yaw = turn + i / n * 6.283 + r() * .5, length = .3 + r() * .16, pitch = 1.05 + r() * .2, sag = 1.25 + r() * .3, steps = 9;
      const dir = new THREE.Vector3(Math.cos(yaw), 0, Math.sin(yaw)), p = new THREE.Vector3();
      for (let k = 1; k <= steps; k++) {
        const a = pitch - sag * k / steps;
        p.addScaledVector(dir, Math.cos(a) * length / steps).y += Math.sin(a) * length / steps;
        const wide = .115 * Math.sin(Math.PI * Math.min(1, .12 + k / steps * .88)) + .012;
        for (const q of [-1, 1]) g.leaf(p, yaw + q * (1.25 - .35 * k / steps), a * .3, .35, wide, .013, [.8, 1, 0], dark, light, .1);
      }
    }
    return g.build();
  },
  strawberry(r) {
    const g = new Shape(), dark = rgb(.045, .08, .022), light = rgb(.16, .23, .065);
    for (let i = 0; i < 5; i++) {
      const yaw = r() * 6.283, top = g.leaf(at(r, .03), yaw, 1.15, .5, .07 + r() * .05, .003, [1, 1], rgb(.12, .07, .035), light, 0);
      for (let k = -1; k <= 1; k++) g.leaf(top, yaw + k * 1.15, .3, .5, .042, .017, OVAL, dark, light, .4);
    }
    for (let i = 0; i < 2; i++) {
      const top = g.leaf(at(r, .03), r() * 6.283, 1.35, .3, .1 + r() * .03, .002, [1, 1], dark, light, 0);
      if (i) for (let k = 0; k < 5; k++) g.leaf(top, k * 1.2566, .3, .3, .013, .0065, ROUND, rgb(.62, .56, .4), rgb(.8, .77, .68));
      else g.dome(top.add(new THREE.Vector3(0, -.014, 0)), .008, .013, rgb(.3, .022, .02), rgb(.46, .05, .035), r);
    }
    return g.build();
  },
  straw(r) {
    const g = new Shape();
    for (let i = 0; i < 12; i++) g.leaf(at(r, .045), r() * 6.283, 1.4 - r() * .6, .35 + r() * .9, .06 + r() ** 2 * .17, .0035 + r() * .0025, BLADE, rgb(.075, .085, .032), i % 4 ? rgb(.2, .235, .085) : rgb(.4, .34, .17), 0);
    return g.build();
  },
  sage(r) {
    const g = new Shape(), dark = rgb(.085, .09, .06), light = rgb(.25, .265, .18);
    for (let i = 0; i < 9; i++) {
      const yaw = r() * 6.283, top = g.leaf(at(r, .04), yaw, 1.2 - r() * .4, .3, .07 + r() * .08, .0035, [1, 1], rgb(.12, .09, .055), dark, 0);
      for (let k = 0; k < 4; k++) g.leaf(top, yaw + k * 1.57 + r(), .5 + r() * .5, .3, .025 + r() * .02, .0055, OVAL, dark, light);
    }
    return g.build();
  },
};

/** A curved stick with a few bark-dark tones; also used for roots. */
function stick(r: Rng, length: number, thick: number, bow: number, rings: number, sides: number): THREE.BufferGeometry {
  const pts = Array.from({ length: 5 }, (_, i) => new THREE.Vector3((i / 4 - .5) * length, thick * .4 + (r() - .5) * bow * .25, (r() - .5) * bow));
  const geo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), rings, thick, sides);
  const p = geo.getAttribute('position'), c: number[] = [], bend: number[] = [];
  for (let k = 0; k < p.count; k++) {
    const t = Math.abs(p.getX(k) / length) * 2, f = .75 + .5 * noise(p.getX(k) * 40, p.getY(k) * 200);
    p.setY(k, p.getY(k) * (1 - .35 * t));
    c.push(.115 * f, .078 * f, .05 * f);
    bend.push(0);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  geo.setAttribute('aBend', new THREE.Float32BufferAttribute(bend, 1));
  geo.deleteAttribute('uv');
  return geo.toNonIndexed();
}

function cone(r: Rng): THREE.BufferGeometry {
  const g = new Shape(), rings = 6;
  for (let j = 0; j < rings; j++) for (let i = 0; i < 6; i++) {
    const t = j / rings, wide = .015 * Math.sin(Math.PI * (.2 + t * .75));
    const root = new THREE.Vector3((t - .5) * .075, .014, 0), a = (i + j * .5) / 6 * 6.283;
    const out = new THREE.Vector3(.008, Math.sin(a) * wide * 1.35, Math.cos(a) * wide * 1.35), side = new THREE.Vector3(0, Math.cos(a), -Math.sin(a)).multiplyScalar(.0085);
    const tip = root.clone().add(out), f = .7 + r() * .6;
    g.tri([root.clone().add(side), root.clone().sub(side), tip], [rgb(.05, .027, .015), rgb(.05, .027, .015), rgb(.24 * f, .13 * f, .065 * f)], [0, 0, 0]);
  }
  return g.build();
}

// ---------------------------------------------------------------- materials

/** aRoot: world x, plain height, z, scale. aLie: map u, v, lift (m), yaw. aTone: tone, tilt, crush, seed. */
const root = () => attribute('aRoot', 'vec4') as unknown as V4;
const lie = () => attribute('aLie', 'vec4') as unknown as V4;
const kind = () => attribute('aTone', 'vec4') as unknown as V4;

function turned(v: V3, yaw: N, tilt: N): V3 {
  const a = vec3(v.x.mul(cos(tilt)).sub(v.y.mul(sin(tilt))), v.x.mul(sin(tilt)).add(v.y.mul(cos(tilt))), v.z);
  return vec3(a.x.mul(cos(yaw)).add(a.z.mul(sin(yaw))), a.y, a.z.mul(cos(yaw)).sub(a.x.mul(sin(yaw)))) as V3;
}

function stoneMaterial(soil: Soil): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial();
  const local = positionGeometry as unknown as V3, place = root(), where = lie(), tone = kind();
  const lift = soilAt(soil, where.xy as unknown as V2).r as unknown as N;
  const shape = turned(local.mul(place.w) as unknown as V3, where.w as unknown as N, tone.y as unknown as N).toVar() as unknown as V3;
  mat.positionNode = vec3(place.x, place.y.add(lift).add(where.z), place.z).add(shape);
  const n = varying(turned(attribute('normal', 'vec3') as unknown as V3, where.w as unknown as N, tone.y as unknown as N)) as unknown as V3;
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(n, 0)).xyz);

  // granite, sandstone, rusty slate; a vein or two, lichen on old faces, earth at the foot
  const id = varying(tone.x) as unknown as N, seed = varying(tone.w) as unknown as N, above = varying(shape.y.add(where.z)) as unknown as N, size = varying(place.w) as unknown as N;
  const q = varying(local) as unknown as V3;
  const wave = (f: number, k: number) => sin(q.x.mul(f).add(seed.mul(k))).mul(sin(q.y.mul(f * 1.3).sub(seed.mul(k * .7)))).mul(sin(q.z.mul(f * .9).add(seed.mul(k * 1.9)))) as unknown as N;
  const grey = vec3(.27, .25, .222), sand = vec3(.42, .315, .2), rust = vec3(.30, .18, .115);
  const mixed = mix(mix(grey, sand, smoothstep(.3, .5, id)), rust, smoothstep(.72, .82, id));
  const speck = wave(23, 5).mul(.22).add(wave(9, 3).mul(.2));
  let tint = mixed.mul(fract(seed.mul(7.7)).mul(.55).add(.72)).mul(speck.add(1)) as unknown as V3;
  const up = n.y as unknown as N, grown = smoothstep(.09, .2, size) as unknown as N;
  const vein = smoothstep(.93, .985, sin(q.x.mul(2.1).add(q.y.mul(3.3)).add(q.z.mul(1.7)).add(seed.mul(9)).add(speck.mul(.8))));
  tint = mix(tint, vec3(.5, .44, .36), vein.mul(.55)) as unknown as V3;
  tint = mix(tint, vec3(.34, .335, .235), smoothstep(.2, .34, wave(4.3, 11)).mul(smoothstep(-.1, .5, up)).mul(grown).mul(.7)) as unknown as V3;
  const shady = smoothstep(.1, -.75, dot(n, fogU.toSun)).mul(.6).add(smoothstep(.35, .95, up).mul(.55));
  tint = mix(tint, mix(vec3(.03, .043, .012), vec3(.12, .145, .036), speck.mul(2).add(.5)), saturate(shady.add(wave(3.1, 4).mul(1.5)).sub(.28).mul(1.6)).mul(grown).mul(.85).mul(varying(tone.z))) as unknown as V3;
  const high = above.div(size) as unknown as N;
  const earth = float(1).sub(smoothstep(-.05, .3, high.add(speck.mul(.3))));
  const drowned = mix(vec3(.4, .43, .36), vec3(1), smoothstep(-.12, .04, varying(place.y))); // wet and slimy in the ford
  mat.colorNode = drowned.mul(mix(tint, mix(vec3(.29, .235, .165), vec3(.105, .062, .036), varying(tone.z)), earth.mul(.6)).mul(smoothstep(-.25, .4, high).mul(.4).add(.6)));
  keepOutside(mat);
  return mat;
}

function plantMaterial(soil: Soil): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide });
  const local = positionGeometry as unknown as V3, place = root(), where = lie(), tone = kind(), bend = attribute('aBend', 'float') as unknown as N;
  const ground = soilAt(soil, where.xy as unknown as V2).toVar() as unknown as V4;
  // aTone.z says how much growth the plant needs around it; run over, it lies flat, dug out, it is gone
  const flat = float(1).sub(smoothstep(.25, .7, ground.a)).mul(step(.001, tone.z)).toVar() as unknown as N;
  const gone = float(1).sub(smoothstep(.55, .8, ground.g).mul(step(.001, tone.z)));
  const shape = turned(local.mul(place.w).mul(gone) as unknown as V3, where.w as unknown as N, tone.y as unknown as N);
  const wind = breeze(place.xz as unknown as V2, tone.w as unknown as N).add(.6).mul(.02).mul(bend).mul(float(1).sub(flat));
  mat.positionNode = vec3(place.x, place.y.add(ground.r).add(where.z), place.z)
    .add(vec3(shape.x.mul(flat.mul(.35).add(1)).add(wind), shape.y.mul(float(1).sub(flat.mul(.82))), shape.z.mul(flat.mul(.35).add(1)).add(wind.mul(.6))));
  const n = turned(attribute('normal', 'vec3') as unknown as V3, where.w as unknown as N, tone.y as unknown as N);
  mat.normalNode = normalize(cameraViewMatrix.mul(vec4(varying(n), 0)).xyz);
  const deep = smoothstep(0, .35, bend.add(step(tone.z, .0005))).mul(.42).add(.58);
  const colour = (attribute('color', 'vec3') as unknown as V3).mul(tone.x).mul(deep);
  mat.colorNode = varying(mix(colour, colour.mul(vec3(.72, .55, .42)), flat.mul(.8)));
  keepOutside(mat);
  return mat;
}

// ---------------------------------------------------------------- placing

class Batch {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  /** `lots`: see LOT in soilMaker.ts. */
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly lots: Float32Array, private readonly soil: Soil, private readonly base: (x: number, z: number) => number) {
    const geo = new THREE.InstancedBufferGeometry(), n = lots.length / LOT;
    if (geometry.index) geo.setIndex(geometry.index);
    for (const [k, a] of Object.entries(geometry.attributes)) geo.setAttribute(k, a);
    for (const name of ['aRoot', 'aLie', 'aTone']) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(4 * n), 4));
    geo.instanceCount = n;
    const box = new THREE.Box3(), p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const o = i * LOT;
      geo.getAttribute('aTone').setXYZW(i, lots[o + 6], lots[o + 5], lots[o + 7], (lots[o + 4] * 997 + lots[o + 6] * 131) % 1);
      box.expandByPoint(p.set(...this.write(geo, i)));
    }
    geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    geo.boundingSphere.radius += 2.5;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.receiveShadow = true;
  }

  private write(geo: THREE.BufferGeometry, i: number): [number, number, number] {
    const { track } = this.soil, [s, l, scale, lift, yaw] = this.lots.subarray(i * LOT), [x, z] = track.world(s, l), y = this.base(x, z);
    geo.getAttribute('aRoot').setXYZW(i, x, y, z, scale);
    geo.getAttribute('aLie').setXYZW(i, (l + HALF) / (2 * HALF), s / track.step / (track.ring * ROWS), lift, yaw);
    return [x, y, z];
  }

  /** After changing a lot. */
  move(i: number): void {
    this.write(this.mesh.geometry, i);
    for (const name of ['aRoot', 'aLie']) this.mesh.geometry.getAttribute(name).needsUpdate = true;
  }

  /** Somewhere else in the world, off its lot. */
  put(i: number, b: Boulder): void {
    const geo = this.mesh.geometry, sphere = geo.boundingSphere!, far = Math.hypot(b.x - sphere.center.x, b.y - sphere.center.y, b.z - sphere.center.z);
    geo.getAttribute('aRoot').setXYZ(i, b.x, b.y, b.z);
    (geo.getAttribute('aLie') as THREE.InstancedBufferAttribute).setZ(i, 0).setW(i, b.yaw);
    geo.getAttribute('aTone').setY(i, b.tilt);
    for (const name of ['aRoot', 'aLie', 'aTone']) geo.getAttribute(name).needsUpdate = true;
    sphere.radius = Math.max(sphere.radius, far + 1);
  }

  dispose(): void {
    // the shape's own attributes are shared with other batches
    const geo = this.mesh.geometry;
    for (const name of Object.keys(geo.attributes)) if (!['aRoot', 'aLie', 'aTone'].includes(name)) geo.deleteAttribute(name);
    geo.setIndex(null);
    geo.dispose();
    this.mesh.removeFromParent();
  }
}

/** Distance (m) up to which each kind of thing is drawn. */
const SEEN = { chips: 10.5, grit: 15, cobble: 45, rock: 130, plant: 17, litter: 14 };
interface Shown { batch: Batch; until: number }

/** Dresses the tiles near the camera with what the soil's maker strewed over them. */
export class RoadFloor {
  readonly group = new THREE.Group();
  private readonly lots = new Map<number, Tile['lots']>();
  private readonly dressed = new Map<number, Shown[]>();
  /** By tile, in the order of its lots: the rocks big enough to hit. */
  private readonly rocks = new Map<number, (Boulder | null)[]>();
  /** Loose stones by half metre of road, for the wheels to kick. */
  private readonly loose = new Map<number, { batch: Batch; i: number }[]>();
  private readonly shapes: Record<string, THREE.BufferGeometry[]>;
  /** The same kinds of stone from fewer triangles. */
  private readonly plainShapes: Record<string, THREE.BufferGeometry[]>;
  private plain = false;
  private readonly rocky: THREE.Material;
  private readonly green: THREE.Material;
  private kicks = 1;

  constructor(private readonly soil: Soil, private readonly base: (x: number, z: number) => number, boulders: Boulders) {
    this.group.name = 'road-floor';
    const r = mulberry32(90210);
    this.rocky = stoneMaterial(soil);
    this.green = plantMaterial(soil);
    this.shapes = {
      chips: [0, 1, 2].map(() => stone(r, 0, 4, .66)), grit: [0, 1, 2].map(() => stone(r, 1, 7, .62)), cobble: [0, 1, 2, 3].map(() => stone(r, 2, 9, .66)), rock: [0, 1, 2, 3].map(() => stone(r, 4, 13, .74)),
      ...Object.fromEntries(Object.entries(PLANTS).map(([name, make]) => [name, [make(r), make(r)]])),
      litter: [mergeGeometries([stick(r, .34, .0055, .06, 5, 4), stick(r, .16, .0035, .04, 4, 3).translate(.07, 0, .05)]), stick(r, .22, .004, .05, 4, 4), cone(r)],
      root: [stick(r, 2.5, .034, .22, 26, 7)],
    };
    const q = mulberry32(90211);
    this.plainShapes = { ...this.shapes, grit: [0, 1, 2].map(() => stone(q, 0, 5, .62)), cobble: [0, 1, 2, 3].map(() => stone(q, 1, 9, .66)), rock: [0, 1, 2, 3].map(() => stone(q, 2, 13, .74)) };
    soil.onTile.push(({ tile, lots }, replaced) => {
      this.strip(replaced);
      this.lots.delete(replaced);
      this.lots.set(tile, lots);
      for (const old of [replaced, tile]) {
        for (const b of this.rocks.get(old) ?? []) if (b) boulders.remove(b);
        this.rocks.delete(old);
      }
      const rock = lots.rock ?? [], mine: (Boulder | null)[] = [];
      for (let o = 0; o < rock.length; o += LOT) {
        const [x, z] = soil.track.world(rock[o], rock[o + 1]), size = rock[o + 2];
        const b: Boulder | null = size > LOOSE.from ? { x, y: base(x, z) + rock[o + 3], z, size, yaw: rock[o + 4], tilt: rock[o + 5] } : null;
        if (b) boulders.add(b);
        mine.push(b);
      }
      this.rocks.set(tile, mine);
    });
    soil.onWork = (s, l, ds, dl, slip) => this.kick(s, l, ds, dl, slip);
  }

  setPlain(plain: boolean): void {
    if (plain === this.plain) return;
    this.plain = plain;
    for (const tile of [...this.dressed.keys()]) this.strip(tile); // `update` dresses them again
  }

  private dress(tile: number): void {
    const shown: Shown[] = [], lots = { ...this.lots.get(tile)! };
    // the finest stones are simpler and vanish earlier
    const small = lots.small ?? new Float32Array(), pick = (test: (size: number) => boolean) => {
      const out: number[] = [];
      for (let o = 0; o < small.length; o += LOT) if (test(small[o + 2])) out.push(...small.subarray(o, o + LOT));
      return Float32Array.from(out);
    };
    delete lots.small;
    lots.chips = pick((v) => v < .02);
    lots.grit = pick((v) => v >= .02);
    const several: Record<string, number> = { rock: 2, cobble: 2, grit: 2, litter: 3 };
    for (const [name, list] of Object.entries(lots)) {
      const shapes = (this.plain ? this.plainShapes : this.shapes)[name], kinds = this.plain ? 1 : several[name] ?? 1, stony = name in { rock: 1, cobble: 1, grit: 1, chips: 1 };
      for (let k = 0; k < kinds; k++) {
        const mine: number[] = [];
        for (let i = k; i * LOT < list.length; i += kinds) mine.push(...list.subarray(i * LOT, (i + 1) * LOT));
        if (!mine.length) continue;
        const batch = new Batch(shapes[(tile + k) % shapes.length], stony ? this.rocky : this.green, Float32Array.from(mine), this.soil, this.base);
        batch.mesh.castShadow = name === 'rock' || name === 'root';
        this.group.add(batch.mesh);
        shown.push({ batch, until: SEEN[name as keyof typeof SEEN] ?? (name === 'root' ? SEEN.cobble : SEEN.plant) });
        if (name === 'rock') for (let i = 0; i * LOT < mine.length; i++) {
          const b = this.rocks.get(tile)?.[k + i * kinds];
          if (b) b.draw = () => batch.put(i, b);
        }
        if (name === 'chips' || name === 'grit') for (let i = 0; i * LOT < mine.length; i++) this.lay(mine[i * LOT], { batch, i });
      }
    }
    this.dressed.set(tile, shown);
  }

  private strip(tile: number): void {
    const shown = this.dressed.get(tile);
    if (!shown) return;
    const gone = new Set(shown.map((q) => q.batch));
    for (const { batch } of shown) batch.dispose();
    const { step } = this.soil.track;
    for (let key = Math.floor(tile * ROWS * step * 2) - 4; key <= (tile + 1) * ROWS * step * 2 + 4; key++) {
      const left = this.loose.get(key)?.filter((q) => !gone.has(q.batch));
      if (left?.length) this.loose.set(key, left);
      else this.loose.delete(key);
    }
    this.dressed.delete(tile);
  }

  private lay(s: number, stone: { batch: Batch; i: number }): void {
    const key = Math.floor(s * 2), list = this.loose.get(key);
    if (list) list.push(stone);
    else this.loose.set(key, [stone]);
  }

  /** A wheel passes: loose stones hop aside, further when it slides. */
  private kick(s: number, l: number, ds: number, dl: number, slip: number): void {
    const run = Math.hypot(ds, dl) || 1;
    for (let key = Math.floor((s - .15) * 2); key <= Math.floor((s + .15) * 2); key++) {
      const list = this.loose.get(key);
      if (!list) continue;
      for (let n = list.length - 1; n >= 0; n--) {
        const { batch, i } = list[n], q = batch.lots.subarray(i * LOT, (i + 1) * LOT), a = q[0] - s, b = q[1] - l;
        if (a * a + b * b > .018) continue;
        const h = Math.imul(this.kicks++, 0x9e3779b1) >>> 0, u = (h & 1023) / 1023, v = (h >>> 10 & 1023) / 1023;
        const side = b * ds - a * dl >= 0 ? 1 : -1, far = .1 + u * .12 + Math.min(slip, 9) * .11 * v, back = Math.min(slip, 9) * .13 * u;
        q[0] = Math.min(this.soil.track.length - .6, Math.max(.6, q[0] - side * dl / run * far - ds / run * back));
        q[1] = Math.min(HALF - .8, Math.max(.8 - HALF, q[1] + side * ds / run * far - dl / run * back));
        q[4] += u * 5;
        batch.move(i);
        list.splice(n, 1);
        this.lay(q[0], { batch, i });
      }
    }
  }

  update(eye: THREE.Vector3, reach: number): void {
    const { track } = this.soil;
    let spare = 1;
    for (const tile of this.lots.keys()) {
      const [x, z] = track.world((tile + .5) * ROWS * track.step, 0), d = Math.hypot(x - eye.x, z - eye.z) - 9, shown = this.dressed.get(tile);
      if (!shown && (d < SEEN.plant || (spare && d < SEEN.rock * reach))) {
        this.dress(tile);
        spare--;
      }
      for (const { batch, until } of shown ?? []) {
        const b = batch.mesh.geometry.boundingSphere!;
        batch.mesh.visible = b.center.distanceTo(eye) - b.radius < until * reach;
      }
    }
  }
}
