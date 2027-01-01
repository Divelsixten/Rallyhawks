// What the road leaves on the car. Every ground fills its own part, a little with each metre: dust from dry gravel, mud
// from damp earth, torn grass, water. Driving dries it, the ford washes it off. The numbers are here; how they look on
// paint and tyres is further down, on the windows in windscreen.ts.
import * as THREE from 'three/webgpu';
import { attribute, cross, dFdx, dFdy, float, materialColor, materialMetalness, materialRoughness, max, mix, normalize, saturate, select, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { uniform } from '../look/shared';
import { mulberry32, noise } from '../world/relief';
import type { N, V2, V3, V4 } from '../world/vegetation';

/** How much of each, 0..1. */
export interface Coat { dust: number; mud: number; wet: number; grass: number }
interface Wheel { inContact: boolean; surface: string; soilEarth: number; latSlipCms: number; longSlipCms: number; contactPoint: { x: number; z: number } }
export interface Driven { wheels: Wheel[]; speedKmh: number }

const coat = (): Coat => ({ dust: 0, mud: 0, wet: 0, grass: 0 });
const sat = (v: number) => Math.min(Math.max(v, 0), 1);
/** Towards 1 or 0, the slower the nearer; `s` seconds for two thirds of the way. */
const fill = (v: number, rate: number, dt: number) => v + (1 - v) * (1 - Math.exp(-rate * dt));
const fade = (v: number, rate: number, dt: number) => v * Math.exp(-rate * dt);

/** Seconds of fast driving until two thirds of the body are covered. */
const DUST_S = 100, MUD_S = 45, GRASS_S = 30;
const DRY = new THREE.Color('#bfa988'), STONE = new THREE.Color('#aba598');

export class Dirt {
  readonly body = coat();
  readonly glass = coat();
  /** Front left, front right, rear left, rear right: they pick up and lose it far quicker than the body. */
  readonly tyres = [coat(), coat(), coat(), coat()];
  /** The colour of the last dust. */
  readonly tone = DRY.clone();
  /**
   * What water does to dirty windows. big: drops heavy enough for the wind to move; lanes: how far they have cleaned
   * their way through the dust; stain: rims and runs left by drops that dried; silt: washed down to the lower edges;
   * smear: what the wipers spread for want of water.
   */
  readonly film = { big: 0, lanes: 0, stain: 0, silt: 0, smear: 0 };
  /** How far the wind has blown the drops along the windows. */
  run = 0;

  step(car: Driven, dt: number, dampAt: (x: number, z: number) => number): void {
    const { body, glass } = this, fast = sat(car.speedKmh / 90), roll = sat(car.speedKmh / 25);
    let dust = 0, mud = 0, grass = 0, wash = 0;
    car.wheels.forEach((w, i) => {
      const t = this.tyres[i];
      if (!t) return;
      t.wet = fade(t.wet, .12 + .3 * roll, dt);
      if (!w.inContact) return;
      const slip = sat(Math.hypot(w.latSlipCms, w.longSlipCms) / 600), work = roll * (.5 + .5 * fast + slip), share = i < 2 ? .2 : .3;
      if (w.surface === 'water') {
        t.wet = fill(t.wet, 12, dt);
        for (const k of ['dust', 'mud', 'grass'] as const) t[k] = fade(t[k], .4 + 2.6 * roll, dt);
        wash += .25 * (.15 + fast + .4 * slip);
        return;
      }
      const meadow = w.surface === 'grass' && w.soilEarth < 0, damp = Math.max(sat(Math.max(w.soilEarth, dampAt(w.contactPoint.x, w.contactPoint.z)) * 1.6), meadow ? .25 + .5 * slip : 0), loose = w.surface === 'rock' || w.surface === 'tarmac' ? .25 : meadow ? .15 : 1;
      // wet rubber turns the finest dust into mud
      const sticky = Math.max(damp, t.wet * loose);
      t.mud = fill(fade(t.mud, .28 * roll * (1 - sticky), dt), .9 * work * sticky, dt);
      t.dust = fill(fade(t.dust, .9 * work * sticky, dt), .8 * work * loose * (1 - sticky), dt);
      t.grass = meadow ? fill(t.grass, work * .8, dt) : fade(t.grass, .35 * roll, dt);
      dust += share * work * loose * (1 - sticky);
      mud += share * work * sticky;
      if (meadow) grass += share * work;
      if (loose) this.tone.lerp(w.surface === 'rock' || w.surface === 'tarmac' ? STONE : DRY, 1 - Math.exp(-.02 * work * dt));
    });
    const before = { ...glass };
    for (const [c, k] of [[body, 1], [glass, .8]] as const) {
      // dust that settles on wet paint stays there as mud
      c.mud = fill(c.mud, k * (mud + .5 * dust * c.wet) / MUD_S, dt);
      c.dust = fill(c.dust, k * dust / DUST_S, dt);
      c.grass = fill(c.grass, k * grass / GRASS_S, dt);
      c.wet = fade(c.wet, .05 + .07 * fast, dt);
      c.grass = fade(c.grass, .012 * fast, dt);
      if (wash) {
        c.wet = fill(c.wet, 3.5 * wash, dt);
        for (const q of ['dust', 'mud', 'grass'] as const) c[q] = fade(c[q], .75 * wash, dt);
      }
    }
    this.residue(before, wash, fast, dust, dt);
    this.run = (this.run + Math.max(0, car.speedKmh - 15) / 3.6 * dt * .03) % 4; // the shader repeats at whole numbers and quarters
    show(this);
  }

  /** `was`: the windows before this step; wash and dust: what this step brought. */
  private residue(was: Coat, wash: number, fast: number, dust: number, dt: number): void {
    const { film: f, glass } = this, dirt = Math.max(glass.dust, glass.mud), gone = Math.max(0, was.dust + was.mud - glass.dust - glass.mud), dried = Math.max(0, was.wet - glass.wet);
    // the faster the car, the sooner the wind has driven the big drops off; standing still they stay
    f.big = wash ? fill(f.big, 4 * wash, dt) : fade(f.big, .02 + .28 * fast, dt);
    f.lanes = fade(fill(f.lanes, .9 * f.big * fast, dt), .06 * dust, dt);
    f.silt = sat(fade(f.silt, .12 * wash + .002 * fast, dt) + .7 * gone);
    // clean water leaves next to nothing when it dries
    f.stain = sat(fade(f.stain, 1.3 * wash, dt) + dried * (.08 + 1.1 * Math.max(dirt, .6 * f.silt)));
    // a damp screen smears, a wet one is wiped clean
    const damp = sat((glass.wet - .04) / .1) * sat((.75 - glass.wet) / .3);
    f.smear = damp ? fill(f.smear, .5 * damp * dirt, dt) : fade(f.smear, glass.wet > .5 ? 1.2 : .03, dt);
  }
}

// ------------------------------------------------------------------ what the shaders read
const four = () => uniform(new THREE.Vector4());
/** dust, mud, wet, grass of body, windows and tyres. */
export const dirtU = { body: four(), glass: four(), tyres: [four(), four(), four(), four()], tone: uniform(DRY.clone()), run: uniform(0), /** big, lanes, stain, silt */ film: four(), smear: uniform(0) };

function show(d: Dirt): void {
  const put = (u: { value: THREE.Vector4 }, c: Coat) => u.value.set(c.dust, c.mud, c.wet, c.grass);
  put(dirtU.body, d.body);
  put(dirtU.glass, d.glass);
  d.tyres.forEach((t, i) => put(dirtU.tyres[i], t));
  dirtU.tone.value.copy(d.tone);
  dirtU.run.value = d.run;
  dirtU.film.value.set(d.film.big, d.film.lanes, d.film.stain, d.film.silt);
  dirtU.smear.value = d.film.smear;
}

const SIZE = 512;
let picture: THREE.DataTexture | null = null;
/**
 * Splashes, repeating. red: mud, green: a cloudy film, blue: round drops. Each splash has its own height in red and blue:
 * what lies above 1 - amount is there, so with more dirt come more splashes, and the old ones grow.
 */
export function splashes(): THREE.DataTexture {
  if (picture) return picture;
  const r = mulberry32(911), px = new Uint8Array(SIZE * SIZE * 4), at = (x: number, y: number) => 4 * ((x & (SIZE - 1)) + (y & (SIZE - 1)) * SIZE);
  const blob = (channel: number, x: number, y: number, size: number, rank: number, long: number, turn: number, rough: number) => {
    const reach = Math.ceil(size * long * 1.9), c = Math.cos(turn), s = Math.sin(turn), p1 = r() * 7, p2 = r() * 7, p3 = r() * 7;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const u = (i * c + j * s) / long, v = -i * s + j * c, a = Math.atan2(v, u), edge = 1 + rough * (Math.sin(a * 3 + p1) * .5 + Math.sin(a * 5 + p2) * .35 + Math.sin(a * 9 + p3) * .2), d = Math.hypot(u, v) / (size * edge);
      if (d > 1.5) continue;
      const k = at(Math.round(x) + i, Math.round(y) + j) + channel, h = rank * (1 - .55 * d * d * .6);
      px[k] = Math.max(px[k], Math.round(255 * sat(h)));
    }
  };
  for (let i = 0; i < 3600; i++) {
    const big = r() ** 6, x = r() * SIZE, y = r() * SIZE, size = .8 + big * 8, rank = .25 + .75 * r();
    blob(0, x, y, size, rank, 1 + r() * .5, r() * Math.PI, .35);
    // a big one has thrown small ones about
    if (big > .25) for (let k = 0; k < 7; k++) { const a = r() * 6.3, far = size * (1.3 + r() * 1.6); blob(0, x + Math.cos(a) * far, y + Math.sin(a) * far, .8 + r() * 1.6, rank * (.8 + r() * .2), 1 + r(), a, .1); }
  }
  for (let i = 0; i < 1500; i++) blob(2, r() * SIZE, r() * SIZE, 1 + r() ** 4 * 5.5, .2 + .8 * r(), 1 + r() * .25, Math.PI / 2, .08);
  // clouds that meet at the border: four copies blended
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = x / SIZE, v = y / SIZE, cloud = (a: number, b: number) => noise(a / 70, b / 70) * .5 + noise(a / 22, b / 22) * .3 + noise(a / 7, b / 7) * .2;
    const n = (cloud(x, y) * (1 - u) + cloud(x - SIZE, y) * u) * (1 - v) + (cloud(x, y - SIZE) * (1 - u) + cloud(x - SIZE, y - SIZE) * u) * v;
    px[at(x, y) + 1] = Math.round(255 * sat((n - .5) * 1.7 + .5 + (r() - .5) * .16));
    px[at(x, y) + 3] = 255;
  }
  picture = new THREE.DataTexture(px, SIZE, SIZE);
  picture.wrapS = picture.wrapT = THREE.RepeatWrapping;
  picture.magFilter = THREE.LinearFilter;
  picture.minFilter = THREE.LinearMipmapLinearFilter;
  picture.generateMipmaps = true;
  picture.anisotropy = 4;
  picture.needsUpdate = true;
  return picture;
}

export const DAMP_MUD = vec3(.052, .034, .02), DRY_MUD = vec3(.2, .145, .09);
/** Where more than 1 - `amount` lies in the picture. */
export const covers = (height: N, amount: N, soft = .05): N => smoothstep(float(1 - soft).sub(amount), float(1 + soft).sub(amount), height).mul(step(.004, amount)) as unknown as N;

/** Every vertex learns where it is on the car at rest, or on its wheel, in metres. */
export function place(mesh: THREE.Mesh, frame: THREE.Object3D): void {
  const g = mesh.geometry, from = g.getAttribute('position'), to = new Float32Array(from.count * 3), v = new THREE.Vector3();
  const m = new THREE.Matrix4().copy(frame.matrixWorld).invert().multiply(mesh.matrixWorld);
  for (let i = 0; i < from.count; i++) v.fromBufferAttribute(from, i).applyMatrix4(m).toArray(to, 3 * i);
  g.setAttribute('aAt', new THREE.BufferAttribute(to, 3));
}

/** A car's own material with dirt on it; for a tyre, `wheel` holds its amounts and `radius` its size. */
export function dirty(old: THREE.MeshStandardMaterial, axles: readonly [number, number], radius: number, wheel?: ReturnType<typeof four>): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  Object.assign(mat, { name: old.name, map: old.map, normalMap: old.normalMap, roughnessMap: old.roughnessMap, metalnessMap: old.metalnessMap, aoMap: old.aoMap, emissiveMap: old.emissiveMap, emissiveIntensity: old.emissiveIntensity, roughness: old.roughness, metalness: old.metalness, side: old.side });
  mat.normalScale.copy(old.normalScale);
  mat.color.copy(old.color);
  mat.emissive.copy(old.emissive);

  const at = varying(attribute('aAt', 'vec3')) as unknown as V3, map = splashes(), base = (materialColor as unknown as V4).rgb as unknown as V3;
  const own = dirtU.body as unknown as V4;
  let dust: N, mud: N, wet: N, grass: N, picture: V4, blades: N;
  if (wheel) {
    // round the tyre and across it; the tread takes what the ground gives at once, the rim what flies about
    const w = wheel as unknown as V4, far = at.xy.length(), turn = at.y.atan(at.x).div(2 * Math.PI), tyre = smoothstep(.69, .74, far.div(radius)), tread = smoothstep(.9, .95, far.div(radius)), uv = vec2(turn.mul(4), at.z.div(.45).add(far.div(.45))) as unknown as V2;
    picture = texture(map, uv) as unknown as V4;
    const fine = (texture(map, uv.mul(3).add(.37)) as unknown as V4).x, film = picture.y.mul(.7).add(.55);
    dust = saturate(mix(own.x.mul(.75), w.x.mul(mix(float(.6), float(.95), tread)), tyre).mul(film)) as unknown as N;
    mud = max(covers(max(picture.x, fine.mul(.85)) as unknown as N, mix(own.y.mul(.6), w.y.mul(.72), tyre) as unknown as N), w.y.mul(1.3).mul(tread).mul(film).min(1)) as unknown as N;
    wet = mix(own.z, w.z, tyre) as unknown as N;
    grass = w.w.mul(tyre) as unknown as N;
    blades = (texture(map, uv.mul(vec2(.9, 3.4)).add(.21)) as unknown as V4).x as unknown as N;
  } else {
    const n = normalize(cross(dFdx(at), dFdy(at))).abs(), top = step(max(n.x, n.z), n.y), side = step(n.x, n.z);
    const uv = select(top.greaterThan(.5), at.xz, select(side.greaterThan(.5), at.xy, at.zy)) as unknown as V2;
    picture = texture(map, uv.div(.9)) as unknown as V4;
    const small = texture(map, uv.div(.37).add(.43)) as unknown as V4;
    // thickest low down, behind each wheel, and on the tail, where the air whirls it back; little of it on the roof
    const low = smoothstep(.25, .95, at.y).oneMinus(), behind = (x: number) => smoothstep(x - 1.05, x - .15, at.x).mul(smoothstep(x - .02, x + .22, at.x).oneMinus());
    const fan = max(behind(axles[0]), behind(axles[1])).mul(smoothstep(.3, 1, at.y).oneMinus()), tail = smoothstep(-1.55, -1.85, at.x).mul(float(1).sub(top));
    const nose = smoothstep(1.5, 1.8, at.x).mul(.3), reach = low.mul(.5).add(fan.mul(.55)).add(tail.mul(.6)).add(nose).add(.16).toVar() as unknown as N;
    // not in the cabin
    const out = max(max(smoothstep(.6, .66, at.z.abs()), smoothstep(.36, .4, at.y).oneMinus()), max(max(smoothstep(.72, .8, at.x), smoothstep(-1.62, -1.7, at.x)), smoothstep(1.24, 1.28, at.y)));
    const settled = top.mul(.3), streaks = (texture(map, vec2(uv.x.div(1.9), uv.y.div(.6))) as unknown as V4).y;
    dust = saturate(own.x.mul(reach.mul(1.15).add(settled).add(.12)).mul(picture.y.mul(.8).add(streaks.mul(.5)).add(.3))).mul(out) as unknown as N;
    const flung = own.y.mul(reach).toVar() as unknown as N;
    mud = max(covers(max(picture.x, small.x.mul(.94)).add(small.y.sub(.5).mul(.22)) as unknown as N, flung.mul(.85).min(.92) as unknown as N, .09), smoothstep(.45, 1.15, flung.add(picture.y.sub(.5).mul(.6)).add(small.y.sub(.5).mul(.3))).mul(.9)).mul(out) as unknown as N;
    wet = own.z.mul(out) as unknown as N;
    grass = own.w.mul(reach).mul(out) as unknown as N;
    blades = (texture(map, uv.div(vec2(1.3, .3)).add(.21)) as unknown as V4).x as unknown as N;
  }
  const soil = mix(DRY_MUD, DAMP_MUD, saturate(wet.mul(1.5))).mul(picture.x.mul(.5).add(picture.y.mul(.5)).add(.5));
  const film = dust.mul(float(1).sub(wet.mul(.75))), stuck = covers(blades, grass.mul(.5) as unknown as N, .02);
  let tone = mix(base, (dirtU.tone as unknown as V3).mul(picture.y.mul(.25).add(.72)), film.mul(.88)) as unknown as V3;
  tone = mix(tone, soil, mud) as unknown as V3;
  tone = mix(tone, mix(vec3(.14, .19, .05), vec3(.5, .42, .2), picture.y), stuck.mul(.9)) as unknown as V3;
  // drops stand on the paint for a while
  const drop = covers(picture.z as unknown as N, wet.mul(.8) as unknown as N).mul(float(1).sub(mud));
  const dull = saturate(film.add(mud).add(stuck));
  mat.colorNode = tone.mul(float(1).sub(wet.mul(.28))).mul(drop.mul(.25).add(1));
  mat.metalnessNode = (materialMetalness as unknown as N).mul(float(1).sub(dull));
  mat.roughnessNode = mix(mix(materialRoughness as unknown as N, float(.97), dull), float(.22), wet.mul(.55).add(drop.mul(.4)).min(.85));
  return mat;
}
