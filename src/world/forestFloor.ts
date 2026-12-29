// What lies and grows on the soil: stones in three sizes, low plants, cones, twigs and roots.
// Everything stands on the living height map in the vertex shader, so it sinks and lifts with the ground.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, cos, dot, float, fract, mix, normalize, positionGeometry, saturate, sin, smoothstep, step, varying, vec3, vec4,
} from 'three/tsl';
import type RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { fogU } from '../look/fog';
import { breeze } from './meadow';
import { mulberry32, noise, sat } from './relief';
import { HALF, type Soil } from './soil';
import { soilAt } from './soilLook';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;
type Rng = () => number;

// ---------------------------------------------------------------- shapes

/** A stone: a lump cut by random planes, so it has worn faces and broken edges. */
function stone(r: Rng, detail: number, cuts: number, flat: number): THREE.BufferGeometry {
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

/** Low plants of a Siberian forest edge. Each returns one plant or a hand-sized clump. */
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
  moss(r) {
    const g = new Shape();
    for (let i = 0; i < 4; i++) g.dome(at(r, .075, -.006), .04 + r() * .05, .018 + r() * .025, rgb(.028, .04, .011), rgb(.145, .17, .042), r);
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

function stoneMaterial(soil: Soil): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: .95, metalness: 0 });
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
  tint = mix(tint, mix(vec3(.03, .043, .012), vec3(.12, .145, .036), speck.mul(2).add(.5)), saturate(shady.add(wave(3.1, 4).mul(1.5)).sub(.28).mul(1.6)).mul(grown).mul(.85)) as unknown as V3;
  const high = above.div(size) as unknown as N;
  const earth = float(1).sub(smoothstep(-.05, .3, high.add(speck.mul(.3))));
  mat.colorNode = mix(tint, vec3(.105, .062, .036), earth.mul(.6)).mul(smoothstep(-.25, .4, high).mul(.4).add(.6));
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
  return mat;
}

// ---------------------------------------------------------------- placing

interface Lot { s: number; l: number; scale: number; lift: number; yaw: number; tilt: number; tone: number; need: number }

class Batch {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry>;
  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, readonly lots: Lot[], private readonly soil: Soil, private readonly base: (x: number, z: number) => number, r: Rng) {
    const geo = new THREE.InstancedBufferGeometry();
    if (geometry.index) geo.setIndex(geometry.index);
    for (const [k, a] of Object.entries(geometry.attributes)) geo.setAttribute(k, a);
    for (const name of ['aRoot', 'aLie', 'aTone']) geo.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(4 * lots.length), 4));
    geo.instanceCount = lots.length;
    const box = new THREE.Box3(), p = new THREE.Vector3();
    lots.forEach((q, i) => {
      geo.getAttribute('aTone').setXYZW(i, q.tone, q.tilt, q.need, r());
      const [x, y, z] = this.write(geo, i);
      box.expandByPoint(p.set(x, y, z));
    });
    geo.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    geo.boundingSphere.radius += 2.5;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.receiveShadow = true;
  }

  private write(geo: THREE.BufferGeometry, i: number): [number, number, number] {
    const q = this.lots[i], [x, z] = this.soil.world(q.s, q.l), y = this.base(x, z);
    geo.getAttribute('aRoot').setXYZW(i, x, y, z, q.scale);
    geo.getAttribute('aLie').setXYZW(i, ...this.soil.texel(q.s, q.l), q.lift, q.yaw);
    return [x, y, z];
  }

  /** After changing a lot. */
  move(i: number): void {
    this.write(this.mesh.geometry, i);
    for (const name of ['aRoot', 'aLie']) this.mesh.geometry.getAttribute(name).needsUpdate = true;
  }
}

const SECTION = 110 / 14; // m of road per batch
/** Distance (m) up to which each kind of thing is drawn. */
const SEEN = { grit: 15, cobble: 45, rock: 400, plant: 17, litter: 14 };

/** Stones and litter lie on all of the soil; `roadside` is the part whose verge is planted and lined with rocks. */
export class ForestFloor {
  readonly group = new THREE.Group();
  private readonly shown: { mesh: THREE.Mesh; until: number }[] = [];
  /** Loose stones by half metre of road, for the wheels to kick. */
  private readonly loose = new Map<number, { batch: Batch; i: number }[]>();
  private kicks = 1;

  constructor(private readonly soil: Soil, base: (x: number, z: number) => number, rapier: typeof RAPIER, world: RAPIER.World, roadside: [number, number]) {
    this.group.name = 'forest-floor';
    const r = mulberry32(90210), rocky = stoneMaterial(soil), green = plantMaterial(soil);
    const chips = [0, 1, 2].map(() => stone(r, 0, 4, .66)), grit = [0, 1, 2].map(() => stone(r, 1, 7, .62)), cobble = [0, 1, 2, 3].map(() => stone(r, 2, 9, .66)), rock = [0, 1, 2, 3].map(() => stone(r, 4, 13, .74));
    const plants = Object.entries(PLANTS).map(([name, make]) => ({ name, shapes: [make(r), make(r)] }));
    const litter = [mergeGeometries([stick(r, .34, .0055, .06, 5, 4), stick(r, .16, .0035, .04, 4, 3).translate(.07, 0, .05)]), stick(r, .22, .004, .05, 4, 4), cone(r)];
    const long = stick(r, 2.5, .034, .22, 26, 7);
    const lot = (s: number, l: number, scale: number, lift: number, need = 0): Lot => ({ s, l, scale, lift, yaw: r() * 6.283, tilt: (r() - .5) * .5, tone: r(), need });
    const fits = (s: number, l: number) => soil.weight(s, l) > .5;
    const add = (shapes: THREE.BufferGeometry[], material: THREE.Material, lots: Lot[], until: number, shadow: boolean) => shapes.map((shape, k) => {
      const mine = lots.filter((_, i) => i % shapes.length === k);
      if (!mine.length) return null;
      const batch = new Batch(shape, material, mine, soil, base, r);
      batch.mesh.castShadow = shadow;
      this.group.add(batch.mesh);
      this.shown.push({ mesh: batch.mesh, until });
      return batch;
    });

    for (let section = 0; section < Math.ceil(soil.length / SECTION); section++) {
      const from = section * SECTION, dressed = from > roadside[0] - SECTION / 2 && from < roadside[1] - SECTION / 2, pick = <T>(list: T[], n: number) => Array.from({ length: n }, (_, i) => list[(section + i) % list.length]);
      const spot = (): [number, number] => [from + r() * SECTION, (r() * 2 - 1) * (HALF - .7)];
      const sown = (tries: number, chance: (s: number, l: number, k: number) => number, make: (s: number, l: number) => Lot) => {
        const list: Lot[] = [];
        for (let i = 0; i < tries; i++) {
          const [s, l] = spot(), keep = r();
          if (fits(s, l) && keep < chance(s, l, soil.index(s, l))) list.push(make(s, l));
        }
        return list;
      };
      const drift = (s: number, l: number, size: number, seed: number) => sat(noise(s / size + seed, l / size + seed * 1.7) * 2.6 - .85);

      // big ones beside the road, with a body to hit; some of them shoulder the edge
      const rocks = sown(dressed ? 19 : 0, (s, l) => soil.edge(s, l) > .75 ? .1 + drift(s, l, 4, 3) * .6 : 0, (s, l) => lot(s, l, .14 + r() ** 2 * .4, 0));
      for (const q of rocks) {
        q.lift = q.scale * .12;
        soil.harden(q.s, q.l, q.scale * .95, q.scale * .1);
        const [x, z] = soil.world(q.s, q.l);
        if (q.scale > .2) world.createCollider(rapier.ColliderDesc.ball(q.scale * .72).setTranslation(x, base(x, z) + q.scale * .05, z));
      }
      add(pick(rock, 2), rocky, rocks, SEEN.rock, true);

      // half-buried cobbles: the soil lies against them and the wheels climb them
      const cobbles = sown(107, (s, l, k) => (.12 + drift(s, l, 1.6, 9) * .7) * (soil.edge(s, l) < 0 ? .55 : 1) * (1 - soil.pack[k] * .5), (s, l) => lot(s, l, .036 + r() ** 2 * .075, 0));
      for (const q of cobbles) {
        q.lift = Math.max(soil.h[soil.index(q.s, q.l)], -.06) + q.scale * .1;
        soil.harden(q.s, q.l, q.scale * .9, q.lift);
        q.lift = q.scale * .02;
      }
      add(pick(cobble, 2), rocky, cobbles, SEEN.cobble, false);

      // loose stones, swept out of the tracks and gathered along their ridges
      const small = sown(3714, (s, l, k) => (.14 + .86 * drift(s, l, .9, 21)) * sat(1.35 - soil.pack[k] * 1.1) * (.35 + sat(soil.h[k] * 12 + .5)) * (1 - soil.cover[k] * .7), (s, l) => lot(s, l, .011 + r() ** 2.6 * .032, .001 + r() * .004));
      const fine = small.filter((q) => q.scale < .02), coarse = small.filter((q) => q.scale >= .02);
      for (const batch of [...add(pick(chips, 1), rocky, fine, SEEN.grit * .7, false), ...add(pick(grit, 2), rocky, coarse, SEEN.grit, false)]) batch?.lots.forEach((q, i) => {
        const key = Math.floor(q.s * 2), list = this.loose.get(key);
        if (list) list.push({ batch, i });
        else this.loose.set(key, [{ batch, i }]);
      });

      const edge = (s: number, l: number) => soil.edge(s, l);
      const grows: Record<string, [tries: number, size: number, chance: (s: number, l: number) => number]> = {
        grass: [1643, 1.25, (s, l) => .25 + drift(s, l, 1.3, 31) * .75],
        clover: [643, 1.35, (s, l) => drift(s, l, 1.5, 41) * (edge(s, l) < 1.8 ? 1 : .4)],
        plantain: [236, 1.3, (s, l) => edge(s, l) < 1.3 ? .15 + drift(s, l, 1.8, 51) : .05],
        fern: [164, 1.25, (s, l) => edge(s, l) > 1 ? drift(s, l, 3.4, 61) : 0],
        strawberry: [343, 1.35, (s, l) => edge(s, l) > .2 ? drift(s, l, 1.7, 71) * .9 : 0],
        moss: [500, 1.25, (s, l) => drift(s, l, 1.2, 81)],
      };
      if (dressed) for (const { name, shapes } of plants) {
        const [tries, size, chance] = grows[name];
        const lots = sown(tries, (s, l, k) => soil.cover[k] > .5 && soil.fresh[k] < .3 ? chance(s, l) * soil.cover[k] : 0, (s, l) => ({ ...lot(s, l, size * (.7 + r() * .65), -.006, 1), tilt: (r() - .5) * .25, tone: .78 + r() * .45 }));
        add([shapes[section % 2]], green, lots, SEEN.plant, false);
      }
      const bits = sown(186, (_s, _l, k) => .75 - soil.pack[k] * .8, (s, l) => ({ ...lot(s, l, .9 + r() * .8, 0), tilt: 0, tone: .75 + r() * .6 }));
      add(litter, green, bits, SEEN.litter, false);

      // here and there a root creeps across the road; the wheels feel it
      if (r() < .3 && from > 8 && from < soil.length - 16) {
        const s0 = from + r() * SECTION, l0 = (r() < .5 ? -1 : 1) * (soil.frame(s0).half - 1.1 + r() * .5), yaw = 1.2 + r() * .55;
        const f = soil.frame(s0), ds = Math.cos(yaw), dl = Math.sin(yaw);
        for (let t = -1.15; t <= 1.15; t += .05) soil.harden(s0 + ds * t, l0 + dl * t, .085, .008 * (1.4 - Math.abs(t)));
        add([long], green, [{ s: s0, l: l0, scale: 1, lift: .012, yaw: -Math.atan2(f.tz * ds + f.tx * dl, f.tx * ds - f.tz * dl), tilt: 0, tone: 1.15, need: 0 }], SEEN.cobble, true);
      }
    }

    soil.onWork = (s, l, ds, dl, slip) => this.kick(s, l, ds, dl, slip);
  }

  /** A wheel passes: loose stones hop aside, further when it slides. */
  private kick(s: number, l: number, ds: number, dl: number, slip: number): void {
    const run = Math.hypot(ds, dl) || 1;
    for (let key = Math.floor((s - .15) * 2); key <= Math.floor((s + .15) * 2); key++) {
      const list = this.loose.get(key);
      if (!list) continue;
      for (let n = list.length - 1; n >= 0; n--) {
        const { batch, i } = list[n], q = batch.lots[i], a = q.s - s, b = q.l - l;
        if (a * a + b * b > .018) continue;
        const h = Math.imul(this.kicks++, 0x9e3779b1) >>> 0, u = (h & 1023) / 1023, v = (h >>> 10 & 1023) / 1023;
        const side = b * ds - a * dl >= 0 ? 1 : -1, far = .1 + u * .12 + Math.min(slip, 9) * .11 * v, back = Math.min(slip, 9) * .13 * u;
        q.s = Math.min(this.soil.length - .6, Math.max(.6, q.s - side * dl / run * far - ds / run * back));
        q.l = Math.min(HALF - .8, Math.max(.8 - HALF, q.l + side * ds / run * far - dl / run * back));
        q.yaw += u * 5;
        batch.move(i);
        list.splice(n, 1);
        const to = Math.floor(q.s * 2), next = this.loose.get(to);
        if (next) next.push({ batch, i });
        else this.loose.set(to, [{ batch, i }]);
      }
    }
  }

  update(eye: THREE.Vector3, reach: number): void {
    for (const { mesh, until } of this.shown) {
      const b = mesh.geometry.boundingSphere!;
      mesh.visible = b.center.distanceTo(eye) - b.radius < until * reach;
    }
  }
}
