// What the road leaves on the car. Every ground fills its own part, a little with each metre: dust from dry gravel, mud
// from damp earth, torn grass, water. Driving dries it, the ford washes it off. The numbers are here; how they look on
// paint and tyres is further down, on the windows in windscreen.ts.
import * as THREE from 'three/webgpu';
import { attribute, cameraWorldMatrix, cross, dFdx, dFdy, float, Fn, fwidth, If, materialColor, materialMetalness, materialNormal, materialRoughness, max, mix, normalize, positionView, pow, reflect, saturate, select, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3, vec4 } from 'three/tsl';
import { uniform } from '../look/shared';
import { U } from '../look/uniforms';
import { puddleAt } from '../world/puddles';
import { mulberry32, noise } from '../world/relief';
import type { N, V2, V3, V4 } from '../world/vegetation';
import { skyAt } from '../world/sky';
import { weather } from '../world/weather';
import { SHAPE } from './shape';
import { beadMap } from './beads';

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
  /** What sits in dents and folds: the water of the ford hardly reaches it. */
  readonly kept = { dust: 0, mud: 0 };
  /** Rust on bare metal, 0..1: it takes some minutes of wet and mud. */
  rust = 0;
  /** How far the wind has blown the drops along the windows. */
  run = 0;
  /** The rain on the body: how wet it is, how far it has washed the dirt down from the roof, how far its rivulets have run, and how the wind slants them. */
  readonly shower = { soak: 0, rinse: 0, run: 0, slant: 0 };
  /** What comes onto the windows now (1/s), and how fast they dry: the wipers' maps follow it (wipers.ts). */
  arrival = { dust: 0, mud: 0, wet: 0, wash: 0 };
  dry = .05;

  step(car: Driven, dt: number, dampAt: (x: number, z: number) => number): void {
    const { body, glass } = this, fast = sat(car.speedKmh / 90), roll = sat(car.speedKmh / 25);
    const { wet: soaked, air: { rain } } = weather;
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
      const pool = sat((puddleAt(w.contactPoint.x, w.contactPoint.z) - .004) / .05);
      if (pool) {
        // brown water: it rinses the tyre, and flies up the sides with the mud it holds
        t.wet = fill(t.wet, 12 * pool, dt);
        for (const k of ['dust', 'mud'] as const) t[k] = fade(t[k], 1.5 * roll * pool, dt);
        wash += .07 * pool * (fast + .4 * slip);
        if (w.surface !== 'tarmac' && w.surface !== 'rock') mud += share * work * .7 * pool;
      }
      t.wet = Math.max(t.wet, .7 * soaked);
      const meadow = w.surface === 'grass' && w.soilEarth < 0, damp = Math.max(sat(Math.max(w.soilEarth, dampAt(w.contactPoint.x, w.contactPoint.z)) * 1.6), meadow ? .25 + .5 * slip : 0, .8 * soaked), loose = w.surface === 'rock' || w.surface === 'tarmac' ? .25 : meadow ? .15 : 1;
      // wet rubber turns the finest dust into mud
      const sticky = Math.max(damp, t.wet * loose);
      t.mud = fill(fade(t.mud, .28 * roll * (1 - sticky), dt), .9 * work * sticky, dt);
      t.dust = fill(fade(t.dust, .9 * work * sticky, dt), .8 * work * loose * (1 - sticky), dt);
      t.grass = meadow ? fill(t.grass, work * .8, dt) : fade(t.grass, .35 * roll, dt);
      dust += share * work * loose * (1 - sticky);
      mud += share * work * sticky * (1 + .6 * soaked) * (soaked ? Math.max(loose, .15) : 1);
      if (meadow) grass += share * work;
      if (loose) this.tone.lerp(w.surface === 'rock' || w.surface === 'tarmac' ? STONE : DRY, 1 - Math.exp(-.02 * work * dt));
    });
    const before = { ...glass }, pours = rain * (.1 + .22 * fast);
    for (const [c, k] of [[body, 1], [glass, .8]] as const) {
      // dust that settles on wet paint stays there as mud
      c.mud = fill(c.mud, k * (mud + .5 * dust * c.wet) / MUD_S, dt);
      c.dust = fill(c.dust, k * dust / DUST_S, dt);
      c.grass = fill(c.grass, k * grass / GRASS_S, dt);
      c.wet = fade(c.wet, .05 + .07 * fast, dt);
      c.grass = fade(c.grass, .012 * fast, dt);
      // on the body the rain has to soak the mud first, smooth windows it clears soon
      const off = .75 * wash + pours * (c === glass ? .75 : .2);
      if (off) {
        c.wet = fill(c.wet, 3.5 * (wash + pours), dt);
        for (const [q, k] of [['dust', 1], ['mud', c === glass ? 1 : .6], ['grass', 1]] as const) c[q] = fade(c[q], off * k, dt);
      }
    }
    for (const q of ['dust', 'mud'] as const) this.kept[q] = Math.max(body[q], fade(this.kept[q], .1 * wash, dt));
    this.rust = fill(this.rust, (.15 + body.wet + .6 * body.mud) / 420, dt);
    this.arrival = { dust: .8 * dust / DUST_S, mud: .8 * (mud + .5 * dust * glass.wet) / MUD_S, wet: 3.5 * (wash + pours), wash: wash + pours };
    this.pour(rain, car.speedKmh, dust + mud, dt);
    this.dry = .05 + .07 * fast;
    this.residue(before, wash + pours, fast, dust, dt);
    this.run = (this.run + Math.max(0, car.speedKmh - 15) / 3.6 * dt * .03) % 4; // the shader repeats at whole numbers and quarters
    show(this);
  }

  private pour(rain: number, kmh: number, fresh: number, dt: number): void {
    const s = this.shower, fast = sat(kmh / 90);
    s.soak = rain ? fill(s.soak, .5 * rain, dt) : Math.max(0, fade(s.soak, .025 + .05 * fast, dt) - .002 * dt);
    // half a minute of a cloudburst at speed, over a minute standing; new dirt hides it again once it is dry
    s.rinse = rain ? fill(s.rinse, .022 * rain * (1 + 1.3 * fast), dt) : Math.max(0, fade(s.rinse, .05 * fresh, dt) - .0005 * dt);
    s.slant += (sat(kmh / 110) - s.slant) * (1 - Math.exp(-1.5 * dt));
    if (s.soak) s.run = (s.run + dt * (.035 + .12 * fast) * Math.min(1, s.soak + rain)) % 1;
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
const four = () => uniform(new THREE.Vector4(0, 0, 0, 0));
/** dust, mud, wet, grass of body, windows and tyres. */
export const dirtU = { /** 1 under the open sky, which smooth metal and lacquer mirror; 0 in the garage, which brings its own picture for that */ open: uniform(0), body: four(), glass: four(), tyres: [four(), four(), four(), four()], tone: uniform(DRY.clone()), run: uniform(0), /** big, lanes, stain, silt */ film: four(), smear: uniform(0), /** dust and mud in the dents, rust */ kept: uniform(new THREE.Vector3()), /** soak, rinse, run, slant */ shower: four() };

function show(d: Dirt): void {
  const put = (u: { value: THREE.Vector4 }, c: Coat) => u.value.set(c.dust, c.mud, c.wet, c.grass);
  put(dirtU.body, d.body);
  put(dirtU.glass, d.glass);
  d.tyres.forEach((t, i) => put(dirtU.tyres[i], t));
  dirtU.tone.value.copy(d.tone);
  dirtU.run.value = d.run;
  dirtU.film.value.set(d.film.big, d.film.lanes, d.film.stain, d.film.silt);
  dirtU.smear.value = d.film.smear;
  dirtU.shower.value.set(d.shower.soak, d.shower.rinse, d.shower.run, d.shower.slant);
  dirtU.kept.value.set(d.kept.dust, d.kept.mud, d.rust);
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

let strokes: THREE.DataTexture | null = null;
/** Steepest slope the crumpled sheet below can have. */
const STEEP = .8;
/**
 * The slope of a crumpled sheet of `w` x `h` points that repeats: flat triangles between shifted corners, large ones with
 * small ones in them, their edges a few points wide. Across and up, each -1..1 times STEEP.
 */
export function crumpled(w: number, h: number, r: () => number): Float32Array {
  const high = new Float32Array(w * h), out = new Float32Array(2 * w * h);
  // cells across, and how high the corners stand (in points)
  for (const [n, tall] of [[7, 60], [15, 9]] as const) {
    const m = Math.round(n * h / w), dx = w / n, dy = h / m, c = Array.from({ length: n * m }, () => [(r() - .5) * .75, (r() - .5) * .75, r() * tall]);
    const at = (i: number, j: number) => { const q = c[((i % n) + n) % n + n * (((j % m) + m) % m)]; return [(i + q[0]) * dx, (j + q[1]) * dy, q[2]]; };
    for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) {
      const a = at(i, j), b = at(i + 1, j), d = at(i, j + 1), e = at(i + 1, j + 1);
      for (const [p, q, s] of (i + j) % 2 ? [[a, b, e], [a, e, d]] : [[a, b, d], [b, e, d]]) {
        const area = (q[0] - p[0]) * (s[1] - p[1]) - (s[0] - p[0]) * (q[1] - p[1]);
        if (Math.abs(area) < 1e-6) continue;
        for (let y = Math.ceil(Math.min(p[1], q[1], s[1])); y <= Math.max(p[1], q[1], s[1]); y++) for (let x = Math.ceil(Math.min(p[0], q[0], s[0])); x <= Math.max(p[0], q[0], s[0]); x++) {
          const u = ((x - p[0]) * (s[1] - p[1]) - (s[0] - p[0]) * (y - p[1])) / area, v = ((q[0] - p[0]) * (y - p[1]) - (x - p[0]) * (q[1] - p[1])) / area;
          if (u < 0 || v < 0 || u + v >= 1) continue;
          high[((x % w) + w) % w + w * (((y % h) + h) % h)] += p[2] + (q[2] - p[2]) * u + (s[2] - p[2]) * v;
        }
      }
    }
  }
  const wide = 4, get = (x: number, y: number) => high[((x % w) + w) % w + w * (((y % h) + h) % h)], lim = (v: number) => Math.max(-1, Math.min(1, v / STEEP));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const k = 2 * (x + w * y);
    out[k] = lim((get(x + wide, y) - get(x - wide, y)) / (2 * wide));
    out[k + 1] = lim((get(x, y + wide) - get(x, y - wide)) / (2 * wide));
  }
  return out;
}

/**
 * Scratches along the car, repeating, 1.1 x .55 m. red: fine lines, each as bright as it is deep, so that a light touch shows
 * only the deepest; green: patches where the paint is rubbed dull; blue and alpha: the slope of crumpled metal.
 */
function scratchMap(): THREE.Texture {
  if (strokes) return strokes;
  const W = 1024, H = 512, c = document.createElement('canvas'), r = mulberry32(77);
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  const wrap = (x: number, y: number, reach: number, draw: (x: number, y: number) => void) => { for (const a of [-W, 0, W]) for (const b of [-H, 0, H]) if (x + a > -reach && x + a < W + reach && y + b > -reach && y + b < H + reach) draw(x + a, y + b); };
  for (let i = 0; i < 90; i++) {
    const far = 40 + r() * 150, flat = .1 + .25 * r(), v = Math.round(40 + 70 * r());
    wrap(r() * W, r() * H, far, (x, y) => {
      const s = g.createRadialGradient(0, 0, 0, 0, 0, far);
      s.addColorStop(0, `rgb(0,${v},0)`);
      s.addColorStop(1, 'rgb(0,0,0)');
      g.save();
      g.translate(x, y);
      g.scale(1, flat);
      g.fillStyle = s;
      g.fillRect(-far, -far, 2 * far, 2 * far);
      g.restore();
    });
  }
  g.globalCompositeOperation = 'lighten';
  g.lineCap = 'round';
  for (let i = 0; i < 620; i++) {
    const long = 40 + r() ** 2 * 520, tilt = (r() - .5) * .16, bow = (r() - .5) * 14, deep = Math.round(50 + 205 * r() ** 1.6), fat = .8 + r() ** 4 * 3.6;
    wrap(r() * W, r() * H, long, (x, y) => {
      // it sets in and lifts off gently
      const s = g.createLinearGradient(x, 0, x + long, 0);
      for (const [t, k] of [[0, 0], [.15 + .2 * r(), 1], [.7, .8], [1, 0]]) s.addColorStop(t, `rgb(${Math.round(deep * k)},0,0)`);
      g.strokeStyle = s;
      g.lineWidth = fat;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + long / 2, y + long * tilt / 2 + bow, x + long, y + long * tilt);
      g.stroke();
    });
  }
  const px = new Uint8Array(W * H * 4), from = g.getImageData(0, 0, W, H).data, folds = crumpled(W, H, r);
  for (let i = 0; i < W * H; i++) {
    px[4 * i] = from[4 * i];
    px[4 * i + 1] = from[4 * i + 1];
    px[4 * i + 2] = 127.5 + 127.5 * folds[2 * i];
    px[4 * i + 3] = 127.5 + 127.5 * folds[2 * i + 1];
  }
  strokes = new THREE.DataTexture(px, W, H);
  strokes.magFilter = THREE.LinearFilter;
  strokes.minFilter = THREE.LinearMipmapLinearFilter;
  strokes.generateMipmaps = true;
  strokes.needsUpdate = true;
  strokes.wrapS = strokes.wrapT = THREE.RepeatWrapping;
  strokes.anisotropy = 8;
  return strokes;
}

interface Hurt { dent: N; /** Bare metal without rust. */ shiny: N; over(paint: V3): V3; rough(r: N): N; normal: V3 }
/**
 * Beaten paint: `aHarm` says how far each corner was pushed in (x), how scraped it is (y), how sharply it is folded (z) and how
 * much bark a tree left there (w), see dents.ts. A light touch takes the gloss, a hard one cuts to the primer and then to the
 * steel, which rusts. The black parts are plastic: they go pale where they are scraped and have no metal beneath.
 */
function beaten(uv: V2, picture: V4, base: V3, name: string, top: N, side: N): Hurt {
  const harm = varying(attribute('aHarm', 'vec4')) as unknown as V4, dent = harm.x as unknown as N, scrape = harm.y as unknown as N;
  const map = texture(scratchMap(), uv.div(vec2(1.1, .55))) as unknown as V4, left = float(1).sub(scrape);
  const line = smoothstep(left.mul(.75).add(.02), left.mul(.75).add(.3), map.x).mul(step(.01, scrape)) as unknown as N, rub = scrape.mul(smoothstep(.05, .5, map.y.add(scrape.mul(.25)))).mul(.8) as unknown as N;
  // crumpled metal: the picture's two directions are axes of the car, and the parts of the body are not turned against it
  const slope = map.zw.sub(.5).mul(2 * STEEP), crushed = smoothstep(.06, .55, dent).toVar() as unknown as N, lean = slope.mul(crushed).toVar() as unknown as V2, across = max(top, side);
  const tilt = vec3(lean.x.mul(across), lean.y.mul(top.oneMinus()), lean.y.mul(top).add(lean.x.mul(across.oneMinus()))) as unknown as V3;
  const normal = normalize((materialNormal as unknown as V3).sub((transformNormalToView(tilt.add(vec3(1e-5, 0, 0)) as unknown as V3) as unknown as V3).mul(tilt.length()))) as unknown as V3;
  // paint cracks and flakes off along the folds
  const fold = smoothstep(.15, .7, fwidth(lean.x).add(fwidth(lean.y))).mul(smoothstep(.45, .95, dent)).mul(smoothstep(.45, .8, picture.y)), flake = smoothstep(.3, .8, harm.z.mul(.8).mul(picture.y.add(.3))) as unknown as N, deep = smoothstep(.45, .9, line.mul(scrape.mul(.6).add(.5))) as unknown as N;
  const light = max(max(base.r, base.g), base.b), plastic = (/light/.test(name) ? float(1) : smoothstep(.09, .03, light)).toVar() as unknown as N, steel = plastic.oneMinus() as unknown as N;
  const bare = max(deep, flake.mul(.8)).mul(steel).toVar() as unknown as N, rust = (dirtU.kept as unknown as V3).z.mul(bare).mul(smoothstep(.25, .7, picture.y)).toVar() as unknown as N;
  const pale = mix(vec3(.34, .33, .32), vec3(.16, .16, .16), plastic);
  return {
    dent, shiny: bare.mul(rust.oneMinus()) as unknown as N,
    over: (paint) => mix(mix(mix(mix(paint, pale, max(max(rub.mul(.6), line.mul(.8)), fold.mul(.4))), vec3(.16, .1, .055), harm.w.mul(map.y.mul(1.6).add(map.x).min(1)).mul(.75)), vec3(.56, .56, .57), bare), vec3(.23, .09, .035).mul(picture.y.add(.5)), rust) as unknown as V3,
    rough: (r) => mix(mix(r, float(.75), max(rub, line)), mix(float(.42), float(.9), rust), bare) as unknown as N,
    normal,
  };
}

/**
 * Rain on the paint: the slope of the beads that stand on it (across and up), how wet it is at this spot, and the tongues
 * in which the water takes the dirt along. All 0 before the first rain.
 */
function showered(uv: V2, top: N, out: N, picture: V4): V4 {
  const s = dirtU.shower as unknown as V4;
  return Fn(() => {
    const is = vec4(0).toVar();
    If(max(s.x, s.y).greaterThan(0), () => {
      // rivulets: down the sides, the faster the car the more aslant, and back over bonnet and roof. Their way winds a little.
      const wind = picture.y.sub(.5).mul(.05), flow = mix(vec2(uv.x.sub(uv.y.mul(s.w).mul(1.3)).add(wind), uv.y), vec2(uv.y.add(wind), uv.x), top) as unknown as V2;
      const run = texture(splashes(), vec2(flow.x.div(.62), flow.y.div(7).add(s.z))) as unknown as V4, tongue = texture(splashes(), vec2(flow.x.div(.9).add(.4), flow.y.div(9))) as unknown as V4;
      const stream = smoothstep(.5, .72, run.z).mul(mix(float(1), s.w, top)).mul(s.x) as unknown as N;
      const b = texture(beadMap(), uv.div(.34)) as unknown as V4, bead = smoothstep(.02, .1, b.z.sub(float(1).sub(s.x.mul(.85)))).mul(stream.oneMinus()) as unknown as N;
      const slope = b.xy.mul(2).sub(1).mul(bead).mul(1.3).mul(out);
      is.assign(vec4(slope, max(s.x.mul(.45), max(bead, stream)).mul(out), tongue.z.mul(.6).add(run.y.mul(.4))));
    });
    return is;
  })() as unknown as V4;
}

/** A car's own material with dirt on it; for a tyre, `wheel` holds its amounts and `radius` its size. */
export function dirty(old: THREE.MeshStandardMaterial, axles: readonly [number, number], radius: number, wheel?: ReturnType<typeof four>): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  Object.assign(mat, { name: old.name, map: old.map, normalMap: old.normalMap, roughnessMap: old.roughnessMap, metalnessMap: old.metalnessMap, aoMap: old.aoMap, emissiveMap: old.emissiveMap, emissiveIntensity: old.emissiveIntensity, roughness: old.roughness, metalness: old.metalness, side: old.side });
  if (old.alphaTest) { // stickers are cut out of their sheet
    mat.alphaTest = old.alphaTest;
    mat.opacityNode = (materialColor as unknown as V4).a;
  }
  mat.normalScale.copy(old.normalScale);
  mat.color.copy(old.color);
  mat.emissive.copy(old.emissive);

  const at = varying(attribute('aAt', 'vec3')) as unknown as V3, map = splashes(), base = (materialColor as unknown as V4).rgb as unknown as V3;
  const own = dirtU.body as unknown as V4;
  let dust: N, mud: N, wet: N, grass: N, picture: V4, blades: N, hurt: Hurt | null = null, rain: V4 | null = null, face: V2 | null = null;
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
    hurt = beaten(uv, picture, base, old.name, top as unknown as N, side as unknown as N);
    const small = texture(map, uv.div(.37).add(.43)) as unknown as V4;
    // thickest low down, behind each wheel, and on the tail, where the air whirls it back; little of it on the roof
    const low = smoothstep(.25, .95, at.y).oneMinus(), behind = (x: number) => smoothstep(x - 1.05, x - .15, at.x).mul(smoothstep(x - .02, x + .22, at.x).oneMinus());
    const fan = max(behind(axles[0]), behind(axles[1])).mul(smoothstep(.3, 1, at.y).oneMinus()), tail = smoothstep(-1.55, -1.85, at.x).mul(float(1).sub(top));
    const nose = smoothstep(1.5, 1.8, at.x).mul(.3), reach = low.mul(.5).add(fan.mul(.55)).add(tail.mul(.6)).add(nose).add(.16).toVar() as unknown as N;
    // not in the cabin
    const zone = SHAPE.outside, past = ([a, b]: readonly [number, number], v: N) => smoothstep(a, b, v), out = max(max(past(zone.side, at.z.abs() as unknown as N), smoothstep(.36, .4, at.y).oneMinus()), max(max(past(zone.nose, at.x as unknown as N), past(zone.tail, at.x as unknown as N)), past(zone.top, at.y as unknown as N)));
    const settled = top.mul(.3), streaks = (texture(map, vec2(uv.x.div(1.9), uv.y.div(.6))) as unknown as V4).y;
    face = vec2(top, side) as unknown as V2;
    rain = showered(uv, top as unknown as N, out as unknown as N, picture).toVar() as unknown as V4;
    // washed clean from the roof down, in tongues
    const shower = dirtU.shower as unknown as V4, left = smoothstep(-.13, .13, float(1.62).sub(shower.y.mul(1.3)).add(rain.w.sub(.35).mul(shower.y).mul(.8)).sub(at.y)) as unknown as N;
    const { dent } = hurt, kept = dirtU.kept as unknown as V3;
    dust = saturate(max(own.x, kept.x.mul(dent)).mul(reach.mul(1.15).add(dent.mul(.55)).add(settled).add(.12)).mul(picture.y.mul(.8).add(streaks.mul(.5)).add(.3))).mul(out).mul(left) as unknown as N;
    const flung = own.y.mul(reach).add(kept.y.mul(dent).mul(.6)).toVar() as unknown as N;
    mud = max(covers(max(picture.x, small.x.mul(.94)).add(small.y.sub(.5).mul(.22)) as unknown as N, flung.mul(.85).min(.92) as unknown as N, .09), smoothstep(.45, 1.15, flung.add(picture.y.sub(.5).mul(.6)).add(small.y.sub(.5).mul(.3))).mul(.9)).mul(out).mul(left) as unknown as N;
    wet = own.z.mul(out) as unknown as N;
    grass = own.w.mul(reach).mul(out) as unknown as N;
    blades = (texture(map, uv.div(vec2(1.3, .3)).add(.21)) as unknown as V4).x as unknown as N;
  }
  const soil = mix(DRY_MUD, DAMP_MUD, saturate(wet.mul(1.5))).mul(picture.x.mul(.5).add(picture.y.mul(.5)).add(.5));
  const film = dust.mul(float(1).sub(wet.mul(.75))), stuck = covers(blades, grass.mul(.5) as unknown as N, .02);
  const paint = hurt ? hurt.over(base) : base;
  let tone = mix(paint, (dirtU.tone as unknown as V3).mul(picture.y.mul(.25).add(.72)), film.mul(.88)) as unknown as V3;
  tone = mix(tone, soil, mud) as unknown as V3;
  tone = mix(tone, mix(vec3(.14, .19, .05), vec3(.5, .42, .2), picture.y), stuck.mul(.9)) as unknown as V3;
  // drops stand on the paint for a while
  const drop = covers(picture.z as unknown as N, wet.mul(.8).mul(rain ? step(.001, (dirtU.shower as unknown as V4).x).oneMinus() : float(1)) as unknown as N).mul(float(1).sub(mud));
  const dull = saturate(film.add(mud).add(stuck));
  mat.colorNode = tone.mul(float(1).sub(wet.mul(.28))).mul(drop.mul(.25).add(1));
  const metal = materialMetalness as unknown as N, rough = materialRoughness as unknown as N;
  mat.metalnessNode = (hurt ? mix(metal, float(.45), hurt.shiny) : metal).mul(float(1).sub(dull));
  const gloss = mix(mix(hurt ? hurt.rough(rough) : rough, float(.97), dull), float(.22), wet.mul(.55).add(drop.mul(.4)).min(.85)) as unknown as N;
  if (hurt && rain && face) {
    const across = max(face.x, face.y), tilt = vec3(rain.x.mul(across), rain.y.mul(face.x.oneMinus()), rain.y.mul(face.x).add(rain.x.mul(across.oneMinus()))) as unknown as V3;
    mat.normalNode = normalize(hurt.normal.add((transformNormalToView(tilt.add(vec3(1e-5, 0, 0)) as unknown as V3) as unknown as V3).mul(tilt.length())));
    // a bead is dark on the side the light comes from and gathers it on the other, with a bright point of sky on top
    const point = smoothstep(.5, .1, rain.xy.sub(vec2(-.42, .5)).length()).mul(rain.z);
    mat.colorNode = (mat.colorNode as unknown as V3).mul(rain.z.mul(.2).add(rain.y.mul(.42)).oneMinus()).add((U.skyColor as unknown as V3).mul(point).mul(.9));
  }
  mat.roughnessNode = rain ? mix(gloss, float(.07), rain.z.mul(.85)) : gloss;
  // chrome and lacquer live from what they mirror: the sky, and below it the ground
  if (SHAPE.gleam) {
    const eye = normalize(positionView as unknown as V3).negate() as unknown as V3, n = (mat.normalNode ?? materialNormal) as unknown as V3, rim = pow(float(1).sub(saturate(n.dot(eye))), 4);
    const ray = (cameraWorldMatrix.mul(vec4(reflect(eye.negate(), n), 0)) as unknown as V4).xyz.toVar() as unknown as V3, shiny = saturate(float(1).sub(gloss.mul(1.15))).mul(dirtU.open);
    const share = mix(vec3(rim.mul(.45).add(.035)), tone.mul(.9), mat.metalnessNode as unknown as N);
    mat.emissiveNode = mix(vec3(.11, .095, .06), skyAt(ray), smoothstep(-.12, .1, ray.y)).mul(share).mul(shiny);
  }
  return mat;
}
