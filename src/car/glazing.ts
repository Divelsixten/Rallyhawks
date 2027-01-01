// Broken glass. The windscreen is laminated: it cracks in rays and arcs round a crushed white spot and stays in its frame, until it has had
// enough and drops out (game/damage.ts). Then only splinters are left along its edge. The other windows are
// safety glass: they hold, or they are gone at once but for a few crumbs along the seal. Everything is worked out at the
// moment of the hit, a whole car pays nothing for it.
//
// For whoever lets the lamps shine (look/lamps.ts): `glazing.lamp(name)` returns { stage, glow, scatter, seed } of each of
// the ten lamps, and `lampGlassU` (lampGlass.ts) has the same for shaders, as (glow, scatter, seed, 0) for the left and the
// right headlight and the four driving lamps together. Multiply a lamp's brightness by glow; with scatter widen its beam
// and break it up into patches and streaks laid out by seed. A dead lamp has glow 0.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dot, float, max, mix, modelWorldMatrix, normalize, positionLocal, positionWorld, pow, saturate, sign, smoothstep, step, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import type { Lamp, Pane } from '../game/events';
import { fogU } from '../look/fog';
import { U } from '../look/uniforms';
import { mulberry32 } from '../world/relief';
import type { N, V2, V3, V4 } from '../world/vegetation';
import { Cutout } from './cutout';
import { LampGlass, type LampStage, type LampState } from './lampGlass';
import { DRY_MUD, dirtU } from './dirt';
import { panes, STRIP } from './windscreen';

export const PANES: readonly Pane[] = ['windscreen', 'rear', 'doorLeft', 'doorRight', 'quarterLeft', 'quarterRight'];

/** Which window a point of the glass belongs to, in the car's own coordinates at rest (left: z < 0). */
export function paneAt(x: number, y: number, z: number): Pane {
  // windscreen and rear window are two sloping planes, the sides end a hand's breadth before them
  if (x > .822 - 1.42 * (y - .941) - .1) return 'windscreen';
  if (x < -1.3 - 1.56 * (1.21 - y) + .1 && Math.abs(z) < .6) return 'rear';
  return x > -.5 ? (z < 0 ? 'doorLeft' : 'doorRight') : z < 0 ? 'quarterLeft' : 'quarterRight';
}

// ------------------------------------------------------------------ cracks in laminated glass
/** What the picture covers of the windscreen (m): `u` to the right from the middle, `v` up along the glass. */
const WIDE = 1.44, HIGH = .72, SIZE = [1536, 768] as const, PX = SIZE[0] / WIDE;
/** White glass fills the alpha channel up to this; above it the bare film shows. */
const MILK = .74;
/** Where the driver looks through to see the road: cracks stay few and fine there, however hard the hit. */
const SIGHT = { u: -.35, v: .25, wide: .29, high: .14 };
/** 1 in the middle of the driver's view, 0 outside. */
export const inSight = (u: number, v: number): number => Math.max(0, 1 - ((u - SIGHT.u) / SIGHT.wide) ** 2 - ((v - SIGHT.v) / SIGHT.high) ** 2);

export interface Web { u: number; v: number; /** 0..1.5, grows with every hit. */ force: number; seed: number }
type Point = readonly [u: number, v: number];

/** red, green: which way a crack runs, as cos and sin of twice its angle; blue: how deep; alpha: crushed, white glass. */
export class CrackPicture {
  readonly px = new Uint8Array(SIZE[0] * SIZE[1] * 4);

  constructor() { this.clear(); }

  clear(): void {
    for (let i = 0; i < this.px.length; i += 4) { this.px[i] = this.px[i + 1] = 128; this.px[i + 2] = this.px[i + 3] = 0; }
  }

  at(u: number, v: number): { line: number; milk: number } {
    const k = 4 * (Math.round((u / WIDE + .5) * SIZE[0]) + Math.round(v / HIGH * SIZE[1]) * SIZE[0]);
    return { line: this.px[k + 2] / 255, milk: this.px[k + 3] / 255 };
  }

  /** A straight piece of crack; `thick` in millimetres. */
  private line(u0: number, v0: number, u1: number, v1: number, deep: number, thick: number): void {
    const x0 = (u0 / WIDE + .5) * SIZE[0], y0 = v0 / HIGH * SIZE[1], x1 = (u1 / WIDE + .5) * SIZE[0], y1 = v1 / HIGH * SIZE[1];
    const { px } = this, dx = x1 - x0, dy = y1 - y0, long = dx * dx + dy * dy || 1e-6, half = Math.max(.5, thick * .001 * PX / 2), rim = half + .5, a = 2 * Math.atan2(dy, dx), c = 128 + 127 * Math.cos(a), s = 128 + 127 * Math.sin(a);
    const top = Math.min(SIZE[1] - 1, Math.max(y0, y1) + rim), right = Math.min(SIZE[0] - 1, Math.max(x0, x1) + rim), left = Math.max(0, Math.ceil(Math.min(x0, x1) - rim));
    for (let j = Math.max(0, Math.ceil(Math.min(y0, y1) - rim)); j <= top; j++) for (let i = left; i <= right; i++) {
      const t = Math.min(1, Math.max(0, ((i - x0) * dx + (j - y0) * dy) / long)), ex = i - x0 - t * dx, ey = j - y0 - t * dy, far = ex * ex + ey * ey;
      if (far >= rim * rim) continue;
      const d = 255 * deep * Math.min(1, rim - Math.sqrt(far)), k = 4 * (i + j * SIZE[0]);
      if (d <= px[k + 2]) continue;
      px[k] = c; px[k + 1] = s; px[k + 2] = d;
    }
  }

  /** A splinter between cracks that has gone dull: a polygon filled with `milk`. */
  private splinter(p: readonly Point[], milk: number): void {
    const q = p.map(([u, v]) => [(u / WIDE + .5) * SIZE[0], v / HIGH * SIZE[1]]), ys = q.map((e) => e[1]);
    for (let j = Math.max(0, Math.ceil(Math.min(...ys))); j <= Math.min(SIZE[1] - 1, Math.max(...ys)); j++) {
      const xs: number[] = [];
      q.forEach((a, n) => { const b = q[(n + 1) % q.length]; if ((a[1] <= j) !== (b[1] <= j)) xs.push(a[0] + (b[0] - a[0]) * (j - a[1]) / (b[1] - a[1])); });
      xs.sort((a, b) => a - b);
      for (let n = 0; n + 1 < xs.length; n += 2) for (let i = Math.max(0, Math.ceil(xs[n])); i <= Math.min(SIZE[0] - 1, xs[n + 1]); i++) { const k = 4 * (i + j * SIZE[0]) + 3; this.px[k] = Math.max(this.px[k], 255 * milk); }
    }
  }

  /** Laid over what is there already: a harder hit in the same place only adds to it. */
  draw({ u, v, force, seed }: Web): void {
    const r = mulberry32(seed), turn = r() * TAU;
    if (force < .35) {
      // a stone: a small white crater with a few cracks out of it, one of them sometimes long
      this.crush(u, v, .0035 + .016 * force, 40 + 200 * force, r);
      const n = 4 + Math.round(12 * force), long = .012 + .2 * force;
      for (let i = 0; i < n; i++) this.ray(u, v, curve(turn + (i + .6 * r()) / n * TAU, r), .002, i ? long * (.3 + .7 * r()) : long * (1 + 5 * force), .9, r);
      return;
    }
    const hard = Math.min(1, force), count = Math.round(26 + 84 * hard), reach = .14 + .68 * force, white = .014 + .046 * force;
    const rays = Array.from({ length: count }, (_, i) => curve(turn + (i + (r() - .5) * .8) / count * TAU, r));
    for (const ray of rays) this.ray(u, v, ray, white * .3 * r(), reach * (.16 + .84 * r() ** .9), .5 + .5 * r() ** 2, r);
    // further out new ones start in the gaps
    for (let i = 0; i < count * .7; i++) { const from = white + .2 * force * r(); this.ray(u, v, curve(r() * TAU, r), from, from + reach * .5 * r(), .35 + .4 * r(), r); }
    // arcs round the middle, a little oval, bulging outwards between two cracks like the glass did when it gave way
    const tilt = r() * TAU, oval = .1 + .1 * r(), p1 = r() * TAU, p2 = r() * TAU;
    for (let far = white * .7, k = 0; far < reach * .8 && k < 22; far *= 1.11 + .12 * r() + .005 * k++) {
      const out = far / (reach * .8), q1 = r() * TAU, q2 = r() * TAU;
      let offset = 0;
      for (let i = 0; i < count; i++) {
        const mid = (i + .5) / count * TAU, here = .5 + .32 * Math.sin(mid * 2 + q1) + .22 * Math.sin(mid * 5 + q2) + .25 * (r() - .5);
        if (r() < .3) offset = (r() - .5) * .09;
        if (here < .08 + .3 * out) continue;
        const a = rays[i](far), b = i + 1 < count ? rays[i + 1](far) : rays[0](far) + TAU, parts = Math.max(1, Math.ceil((b - a) * far / .009)), deep = (1 - .6 * out) * (.38 + .62 * r() ** 1.3);
        if (b <= a) continue;
        let x = 0, y = 0;
        for (let m = 0; m <= parts; m++) {
          const t = a + (b - a) * m / parts, l = far * (1 + offset + oval * Math.cos(2 * (t - tilt)) + .03 * Math.sin(3 * t + p1) + .018 * Math.sin(7 * t + p2)), nx = u + Math.cos(t) * l, ny = v + Math.sin(t) * l, sight = inSight(nx, ny);
          if (m && r() > sight * 3) this.line(x, y, nx, ny, deep * (1 - .5 * Math.min(1, sight * 3)), .8 + .5 * (1 - out));
          x = nx;
          y = ny;
        }
      }
    }
    this.crush(u, v, white, 700 + 3600 * hard, r);
    if (force < .6) return;
    this.hole(u, v, .006 + .008 * hard, r);
    // the head of the blow often drags on and crushes a second spot
    const aside = (u < SIGHT.u ? Math.PI : 0) + (r() - .5) * .9, gap = .1 + .12 * r(), x = u + Math.cos(aside) * gap, y = v + Math.sin(aside) * gap;
    for (let t = .15; t < 1; t += .17) this.crush(u + (x - u) * t, v + (y - v) * t, white * .55, 200, r);
    this.crush(x, y, white * .62, 1100 * hard, r);
    this.hole(x, y, .004 + .004 * hard, r);
  }

  /** One crack outwards between two distances, bright here and faint there. */
  private ray(u: number, v: number, turn: (far: number) => number, from: number, to: number, deep: number, r: () => number): void {
    const p = r() * TAU, wave = 40 + 90 * r();
    let x = u + Math.cos(turn(from)) * from, y = v + Math.sin(turn(from)) * from;
    for (let far = from; far < to;) {
      far = Math.min(to, far + .007 + .05 * far);
      const nx = u + Math.cos(turn(far)) * far, ny = v + Math.sin(turn(far)) * far, left = 1 - far / (to * 1.08), sight = inSight(nx, ny);
      // most cracks that reach the driver's view end there
      if (sight > .03 && r() < .2) return;
      this.line(x, y, nx, ny, deep * (.42 + .58 * left ** .8) * (.72 + .28 * Math.sin(far * wave + p)) * (1 - .5 * Math.min(1, sight * 3)), .7 + .9 * left ** 3);
      x = nx;
      y = ny;
    }
  }

  /** Glass crumbled to white grains round a spot, thinning out with ragged edges. */
  private crush(u: number, v: number, size: number, grains: number, r: () => number): void {
    const p = r() * TAU, q = r() * TAU;
    for (let i = 0; i < grains; i++) {
      const a = r() * TAU, far = size * (1 + .3 * Math.sin(2 * a + p) + .25 * Math.sin(5 * a + q)) * 2.1 * r() ** 1.1, x = u + Math.cos(a) * far, y = v + Math.sin(a) * far;
      if (inSight(x, y)) continue;
      const b = r() * TAU, l = .0009 + .0026 * r() ** 2, near = Math.max(0, 1 - far / (size * 2.9));
      this.splinter([0, 1.7 + r(), 3.9 + r()].map((t) => [x + Math.cos(b + t) * l, y + Math.sin(b + t) * l] as const), MILK * near * (.45 + .55 * r()));
      if (r() < .15) this.line(x, y, x + Math.cos(b) * l * 2, y + Math.sin(b) * l * 2, .5 + .5 * r(), .7);
    }
  }

  /** Where the crumbs have fallen out the film between the two panes lies bare. */
  private hole(u: number, v: number, size: number, r: () => number): void {
    const p = r() * TAU, q = r() * TAU, lean = r() * Math.PI, c = Math.cos(lean), s = Math.sin(lean), edge: Point[] = [];
    for (let i = 0; i < 26; i++) {
      const a = i / 26 * TAU, l = size * (1 + .35 * Math.sin(2 * a + p) + .3 * Math.sin(5 * a + q) + .5 * (r() - .5)), x = Math.cos(a) * l * 1.7, y = Math.sin(a) * l * .75;
      edge.push([u + x * c - y * s, v + x * s + y * c]);
    }
    this.splinter(edge, 1);
  }
}
const TAU = 2 * Math.PI;
/** A crack's angle by its distance from the middle: nearly straight, never quite. */
const curve = (angle: number, r: () => number): ((far: number) => number) => {
  const a = (r() - .5) * .4, b = (r() - .5) * .006, k = 14 + 22 * r(), p = r() * TAU;
  return (far) => angle + a * far + b * (Math.sin(far * k + p) - Math.sin(p)) / (far + .03);
};

// ------------------------------------------------------------------ what is drawn of it
/** How far the rubber seal reaches over the edge of a pane (m). */
const SEAL = .021;
/** The windscreen once more for the webs, and the crumbs that stay in the seal round every window. `of`: whose each triangle is, 'rim' for the crumbs of the windscreen. */
function brokenGeometry(glass: THREE.Mesh): { geometry: THREE.BufferGeometry; of: (Pane | 'rim')[] } {
  const g = panes(glass, -9, .002), at = g.getAttribute('position'), uv = g.getAttribute('uv'), T = g.getAttribute('aRight'), B = g.getAttribute('aUp'), out = g.getAttribute('normal');
  const pos: number[] = [], normal: number[] = [], place: number[] = [], right: number[] = [], up: number[] = [], crumbs: number[] = [], of: (Pane | 'rim')[] = [], r = mulberry32(77);
  const name = (v: THREE.Vector3) => v.toArray().map((e) => Math.round(e * 200)).join();
  const edges = new Map<string, { a: THREE.Vector3; b: THREE.Vector3; n: THREE.Vector3; mid: THREE.Vector3; pane: Pane; times: number }>();
  /** `i`: a vertex of the pane it is taken from; `crumb` 0 = part of the windscreen. */
  const push = (v: THREE.Vector3, i: number, crumb: number) => {
    pos.push(...v.toArray());
    crumbs.push(crumb);
    place.push(crumb ? 9 : uv.getX(i), crumb ? 9 : uv.getY(i));
    for (const [list, a] of [[normal, out], [right, T], [up, B]] as const) list.push(a.getX(i), a.getY(i), a.getZ(i));
  };
  for (let i = 0; i < at.count; i += 3) {
    const p = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(at, i + k)), mid = p[0].clone().add(p[1]).add(p[2]).divideScalar(3), pane = paneAt(mid.x, mid.y, mid.z);
    if (pane === 'windscreen') {
      p.forEach((v, k) => push(v, i + k, 0));
      of.push(pane);
    }
    p.forEach((a, k) => {
      const b = p[(k + 1) % 3], key = [name(a), name(b)].sort().join('|'), e = edges.get(key);
      if (e) e.times++;
      else edges.set(key, { a, b, n: new THREE.Vector3().fromBufferAttribute(out, i), mid, pane, times: 1 });
    });
  }
  const along = new THREE.Vector3(), inward = new THREE.Vector3(), probe = new THREE.Vector3(), on = onPane(glass);
  for (const { a, b, n, mid, pane, times } of edges.values()) {
    const long = along.subVectors(b, a).length();
    if (times > 1 || long < .002) continue;
    along.divideScalar(long);
    inward.subVectors(mid, a);
    inward.addScaledVector(along, -inward.dot(along)).addScaledVector(n, -inward.dot(n)).normalize();
    // laminated glass breaks off in larger splinters
    const screen = pane === 'windscreen', big = screen ? 1.7 : 1, high = screen ? .06 : .034;
    let heap = r();
    for (let s = 0, wide = 0; s < long; s += wide * .8) {
      wide = (.005 + .005 * r()) * big;
      // they hang in heaps, with bare stretches between them
      heap = THREE.MathUtils.clamp(heap + (r() - .5) * .45, 0, 1);
      // some edges inside a pane have no partner either, there is no frame to hold anything
      if (on(probe.copy(a).addScaledVector(along, s).addScaledVector(inward, -.006)) === pane) continue;
      for (let h = SEAL; h < SEAL + high * heap ** 2.5 - .002; h += wide * .85) {
        const x = s + (r() - .5) * .003, turn = r() * 1.6, tone = .3 + .7 * r(), i = crumbs.length, q = [0, 1, 2, 3].map((k) => {
          const t = turn + k * 1.571 + (r() - .5) * (screen ? 1.3 : .5), far = wide * (screen ? .25 + .7 * r() : .5 + .2 * r());
          return a.clone().addScaledVector(along, x + Math.cos(t) * far).addScaledVector(inward, h + Math.sin(t) * far).addScaledVector(n, (r() - .5) * .004);
        });
        for (const k of [0, 1, 2, 0, 2, 3]) push(q[k], 0, tone);
        for (let k = 0; k < 6; k++) normal.splice(3 * (i + k), 3, n.x, n.y, n.z);
        of.push(screen ? 'rim' : pane, screen ? 'rim' : pane);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  for (const [key, list, size] of [['position', pos, 3], ['normal', normal, 3], ['uv', place, 2], ['aRight', right, 3], ['aUp', up, 3], ['aCrumb', crumbs, 1]] as const) geometry.setAttribute(key, new THREE.Float32BufferAttribute(list, size));
  return { geometry, of };
}

function brokenMaterial(map: THREE.Texture): THREE.MeshBasicNodeMaterial {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const world = (name: string) => varying(modelWorldMatrix.mul(vec4(attribute(name, 'vec3') as unknown as V3, 0)).xyz) as unknown as V3;
  const q = varying(attribute('uv', 'vec2')) as unknown as V2, crumb = varying(attribute('aCrumb', 'float')) as unknown as N, on = q.div(vec2(WIDE, HIGH)).add(vec2(.5, 0)) as unknown as V2;
  const here = texture(map, on) as unknown as V4, beside = texture(map, on.add(vec2(1.1 / SIZE[0], -1.1 / SIZE[1]))) as unknown as V4, deep = here.z, milk = smoothstep(0, MILK, here.w), film = smoothstep(.86, .97, here.w);
  const view = normalize((positionWorld as unknown as V3).sub(cameraPosition)) as unknown as V3, sun = fogU.toSun as unknown as V3, n = normalize(world('normal')) as unknown as V3;
  // the face of a crack throws the sun on if it lies across the light, like the scratches
  const away = view.sub(sun), w = normalize(vec2(dot(away, world('aRight')), dot(away, world('aUp'))).add(1e-5)) as unknown as V2, ray = vec2(w.x.mul(w.x).sub(w.y.mul(w.y)), w.x.mul(w.y).mul(2));
  const flash = pow(saturate(dot(here.xy.mul(2).sub(1), ray).negate()), 4) as unknown as N, toward = saturate(dot(view, sun)) as unknown as N;
  const day = U.skyColor as unknown as V3, lit = saturate(dot(n, sun)).mul(.8).add(.25) as unknown as N, warm = vec3(1, .9, .74);
  // one edge bright, the other dark: a crack bends what is behind it
  const edge = saturate(deep.sub(beside.z).mul(1.1).add(.5)) as unknown as N;
  const crack = day.mul(mix(float(.35), float(2.3), edge)).add(warm.mul(lit.mul(edge).mul(.45).add(flash.mul(pow(toward, 3).mul(5).add(.35))))) as unknown as V3;
  const white = vec3(.93, 1, .98).mul(day.mul(1.35)).add(warm.mul(lit.mul(.5).add(pow(toward, 4).mul(.9)))) as unknown as V3;
  // dust and mud stay in the cracks
  const own = dirtU.glass as unknown as V4, dirt = saturate(own.x.mul(.75).add(own.y)) as unknown as N, soil = mix((dirtU.tone as unknown as V3).mul(.5), DRY_MUD.mul(.6), own.y.div(own.x.add(own.y).add(.01))).mul(day.mul(1.6).add(.25)) as unknown as V3;
  const line = smoothstep(.02, .5, deep).mul(mix(float(.86), float(.95), dirt)) as unknown as N, a = max(line, milk.mul(.85)).toVar() as unknown as N;
  // where the crumbs are gone: the film in the glass, brownish
  const broken = mix(mix(white, crack, line.div(max(a, .001)).mul(.6)), vec3(.3, .22, .15).mul(day.mul(.8).add(warm.mul(lit.mul(.3)))), film);
  const web = mix(broken, soil, dirt.mul(.75)) as unknown as V3;
  // broken safety glass is green along the break
  const green = vec3(.52, .64, .6).mul(crumb.mul(.9).add(.35)).mul(day.mul(1.3).add(warm.mul(lit.mul(.55)))) as unknown as V3, isCrumb = step(.01, crumb) as unknown as N;
  // cracks run on through the sun strip, which is printed on the glass: they are drawn just before it on either side
  const from = (cameraPosition as unknown as V3).sub(modelWorldMatrix.mul(vec4(attribute('position', 'vec3') as unknown as V3, 1)).xyz), out = attribute('normal', 'vec3') as unknown as V3;
  mat.positionNode = (positionLocal as unknown as V3).add(out.mul(sign(dot(from, modelWorldMatrix.mul(vec4(out, 0)).xyz))).mul(step(attribute('aCrumb', 'float') as unknown as N, 0)).mul(.014));
  const covered = mix(float(.72), float(.45), step(0, dot(view, n))).mul(step(STRIP, q.y)).mul(isCrumb.oneMinus()) as unknown as N; // dark on the white print
  mat.colorNode = mix(web, mix(green, soil, dirt.mul(.6)), isCrumb).mul(covered.oneMinus()) as unknown as V3;
  mat.opacityNode = mix(a, crumb.mul(.35).add(.45), isCrumb) as unknown as N;
  return mat;
}

/** Up along the windscreen from its lower edge, as in windscreen.ts. */
const LOW = new THREE.Vector3(.822, .941, 0), UP = new THREE.Vector3(-.559, .394, 0).normalize();

export class Glazing {
  /** Cracks and crumbs; hidden while all glass is whole. */
  readonly cracks: THREE.Mesh;
  /** The pieces of broken lamps, for the same place as `cracks`. They follow dents by themselves (`settle`), so they must not be dented. */
  readonly shards: THREE.Group;
  readonly webs: Web[] = [];
  /** Blows that are not drawn yet. */
  private readonly due = new Set<Web>();
  readonly picture = new CrackPicture();
  private readonly map: THREE.DataTexture;
  private readonly broken: Cutout;
  private readonly glass: Cutout[];
  private readonly gone = new Set<Pane>();
  private readonly lamps: LampGlass;

  /** All meshes still stand in the car's own coordinates, and their triangles stay as they are. `lamps`: those with lamp glass, among them the one of the extra lamps in front. `decals`: meshes with stickers or little frames, some of which sit on a window and go with it. */
  constructor(glass: THREE.Mesh, overlays: THREE.Mesh[], lamps: THREE.Mesh[], decals: THREE.Mesh[] = []) {
    const { geometry, of } = brokenGeometry(glass);
    // the first hit in the race should not have to wait for the compiler
    this.picture.draw({ u: 0, v: .3, force: 1, seed: 1 });
    this.picture.clear();
    this.map = new THREE.DataTexture(this.picture.px, ...SIZE);
    this.map.magFilter = THREE.LinearFilter;
    this.map.minFilter = THREE.LinearMipmapLinearFilter;
    this.map.generateMipmaps = true;
    this.map.anisotropy = 4;
    this.map.needsUpdate = true;
    this.cracks = new THREE.Mesh(geometry, brokenMaterial(this.map));
    this.cracks.name = 'cracks';
    this.cracks.renderOrder = 4.5;
    this.broken = Cutout.of(geometry);
    for (const p of [...PANES, 'rim'] as const) this.broken.mark(`pane:${p}`, (_a, _b, _c, t) => of[t] === p);
    this.glass = [glass, ...overlays].map((m) => {
      const mid = middles(m), c = Cutout.of(m.geometry);
      for (const p of PANES) c.mark(`pane:${p}`, (a, b, d) => { const v = mid(a, b, d); return paneAt(v.x, v.y, v.z) === p; });
      return c;
    });
    for (const m of decals) {
      const c = Cutout.of(m.geometry), where = stuckTo(m, c.whole, onPane(glass));
      for (const p of PANES) if (where.includes(p)) c.mark(`pane:${p}`, (_a, _b, _c, t) => where[t] === p);
      this.glass.push(c);
    }
    this.lamps = new LampGlass(lamps, this.cracks.material as THREE.Material);
    this.shards = this.lamps.group;
    this.show();
  }

  /** `at`: in the car's coordinates at rest. Only the windscreen shows a hit it has survived. */
  hit(pane: Pane, at: THREE.Vector3, force: number): void {
    if (pane !== 'windscreen' || this.gone.has(pane)) return;
    const clip = THREE.MathUtils.clamp;
    let u = clip(at.z, -.62, .62), v = clip(at.clone().sub(LOW).dot(UP), .04, .6);
    // never in the middle of the driver's view but beside it, from where the cracks run off to the other side
    const du = (u - SIGHT.u) / SIGHT.wide, dv = (v - SIGHT.v) / SIGHT.high, off = Math.hypot(du, dv);
    if (off < 1.3) {
      // sideways: below it the bonnet and the wipers would hide them
      u = clip(SIGHT.u + (du < -.3 ? -1 : 1) * SIGHT.wide * 1.3, -.67, .62);
      v = clip(v, .1, .5);
    }
    const near = [...this.webs].sort((a, b) => Math.hypot(a.u - u, a.v - v) - Math.hypot(b.u - u, b.v - v))[0];
    const fresh = !near || (this.webs.length < 5 && Math.hypot(near.u - u, near.v - v) > .13);
    if (!fresh) near.force = Math.min(1.5, near.force + .6 * force);
    else this.webs.push({ u, v, force, seed: 1 + Math.floor((u + 2) * 7919 + v * 104729) });
    this.due.add(near && !fresh ? near : this.webs[this.webs.length - 1]);
  }

  /** The pane bursts. */
  lose(pane: Pane): void {
    if (pane === 'windscreen') this.due.clear();
    this.gone.add(pane);
    for (const c of this.glass) c.hide(`pane:${pane}`, true);
    this.show();
  }

  /** `at`: where the blow came from (car coordinates at rest); `force` 0..1, hits add up: below .4 the glass cracks, below .8 pieces are missing, then the lamp is dead. */
  breakLamp(lamp: Lamp, at: THREE.Vector3, force = 1): LampStage { return this.lamps.hit(lamp, at, force); }

  lamp(lamp: Lamp): LampState { return this.lamps.state(lamp); }

  /** Call when dents have moved the metal round a broken lamp. */
  settle(): void { this.lamps.settle(true, 1); }

  /** Once a frame: draws one blow on the windscreen or cuts one lamp, for a crash has enough to do in its first frame. */
  step(): void {
    const [web] = this.due;
    if (!web) return this.lamps.step();
    this.due.delete(web);
    this.picture.draw(web);
    this.map.needsUpdate = true;
    this.show();
  }

  /** Break and mend some glass behind the boot screen: code that has never run is slow, and the first crash would stutter. */
  rehearse(): void {
    for (let i = 0; i < 2; i++) {
      this.hit('windscreen', LOW.clone().addScaledVector(UP, .3), .6);
      for (const l of ['frontLeft', 'extraRightTop'] as const) this.breakLamp(l, new THREE.Vector3(1.9, .6, 0), .5);
      this.step();
      this.lamps.settle();
      this.reset();
    }
  }

  reset(): void {
    this.due.clear();
    if (this.webs.length) {
      this.webs.length = 0;
      this.picture.clear();
      this.map.needsUpdate = true;
    }
    this.gone.clear();
    for (const c of this.glass) for (const p of PANES) c.hide(`pane:${p}`, false);
    this.lamps.reset();
    this.show();
  }

  private show(): void {
    for (const p of PANES) if (p !== 'windscreen') this.broken.hide(`pane:${p}`, !this.gone.has(p));
    const out = this.gone.has('windscreen');
    this.broken.hide('pane:windscreen', out || !this.webs.length);
    this.broken.hide('pane:rim', !out);
    this.cracks.visible = this.webs.length + this.gone.size > 0;
  }
}

/** The middle of a triangle of this mesh, in the car's coordinates. */
function middles(mesh: THREE.Mesh): (a: number, b: number, c: number) => THREE.Vector3 {
  mesh.updateWorldMatrix(true, false);
  const at = mesh.geometry.getAttribute('position'), m = mesh.matrixWorld.clone(), sum = new THREE.Vector3(), v = new THREE.Vector3();
  return (a, b, c) => {
    sum.set(0, 0, 0);
    for (const i of [a, b, c]) sum.add(v.fromBufferAttribute(at, i));
    return sum.divideScalar(3).applyMatrix4(m);
  };
}

/** Tells whose glass a point lies on or just beside (within 3 cm), if any. */
function onPane(glass: THREE.Mesh): (p: THREE.Vector3) => Pane | null {
  const mid = middles(glass), at = glass.geometry.getAttribute('position'), index = glass.geometry.index, n = index?.count ?? at.count, all: { t: THREE.Triangle; plane: THREE.Plane; pane: Pane }[] = [], q = new THREE.Vector3();
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => index ? index.getX(i + k) : i + k), v = mid(a, b, c), t = new THREE.Triangle(...[a, b, c].map((k) => new THREE.Vector3().fromBufferAttribute(at, k).applyMatrix4(glass.matrixWorld)) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]);
    if (t.getArea() > 1e-7) all.push({ t, plane: t.getPlane(new THREE.Plane()), pane: paneAt(v.x, v.y, v.z) });
  }
  return (p) => all.find(({ t, plane }) => Math.abs(plane.distanceToPoint(p)) < .03 && t.containsPoint(plane.projectPoint(p, q)))?.pane ?? null;
}

/** For every triangle of `mesh` the window it goes with: those of small pieces that lie on one for the most part. A seal runs all round it and stays; a sticker may be as wide as the glass, like the sun strip. */
function stuckTo(mesh: THREE.Mesh, corners: Uint32Array, on: (p: THREE.Vector3) => Pane | null): (Pane | null)[] {
  const at = mesh.geometry.getAttribute('position'), ids = new Map<string, number>(), of: number[] = [], root: number[] = [], pane: (Pane | null)[] = [], v = new THREE.Vector3(), held: number[] = [], size: number[] = [], box: THREE.Box3[] = [];
  const find = (i: number): number => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; };
  for (let i = 0; i < at.count; i++) {
    v.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld);
    const key = v.toArray().map((e) => Math.round(e * 2000)).join();
    let id = ids.get(key);
    if (id === undefined) {
      ids.set(key, (id = root.length));
      root.push(id);
      const p = on(v);
      pane.push(p);
      held.push(p ? 1 : 0);
      size.push(1);
      box.push(new THREE.Box3(v.clone(), v.clone()));
    }
    of.push(id);
  }
  const most = (mesh.material as THREE.Material).name === 'stickers' ? 2 : .8;
  for (let t = 0; t < corners.length; t += 3) for (const k of [1, 2]) {
    const a = find(of[corners[t]]), b = find(of[corners[t + k]]);
    if (a === b) continue;
    root[b] = a;
    pane[a] ??= pane[b];
    held[a] += held[b];
    size[a] += size[b];
    box[a].union(box[b]);
  }
  return Array.from({ length: corners.length / 3 }, (_, t) => { const k = find(of[corners[3 * t]]); return held[k] > .6 * size[k] && box[k].min.distanceTo(box[k].max) < most ? pane[k] : null; });
}
