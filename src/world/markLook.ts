// Arrow signs, marker posts and stakes: their shapes and their one material. They have stood there for years: paint has
// come off down to rust or concrete, mud has splashed up their feet. What is reflective throws the headlights back.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, mix, normalWorld, positionWorld, saturate, smoothstep, step, texture, varying, vec2, vec3 } from 'three/tsl';
import { thrownBack } from '../look/lamps';
import { TIN, WOOD, type Mesher, type Rgb } from './mesher';
import type { N, V2, V3, V4 } from './vegetation';
import { villageMaterial } from './villageLook';

/** Kinds of face beyond those of the village: an arrow sign, old paint over concrete or wood, a reflector. */
const SIGN = 8;
export const CHIPPED = 9, REFLECTOR = 10, /** A guard rail's beam: zinc or paint, and as much rust as it is worn. */ STEEL = 11;
export const WHITE: Rgb = [.74, .72, .66], BLACK: Rgb = [.035, .037, .04], AMBER: Rgb = [1, .62, .06], GREY: Rgb = [.42, .41, .38];
/** Half the width and height of the arrow's plate, and the height of its middle (m). */
export const PLATE = { x: .4, y: .375, up: 1.34 };

/** The plate alone, its middle at 0, facing z. */
export function arrowPlate(m: Mesher): void {
  const { x, y } = PLATE, r = .045, round: [number, number][] = [];
  for (const [cx, cy, from] of [[x - r, y - r, 0], [r - x, y - r, 1], [r - x, r - y, 2], [x - r, r - y, 3]]) for (let k = 0; k <= 3; k++) { const a = (from + k / 3) * Math.PI / 2; round.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  m.plate(round, .007, .014, SIGN, WHITE);
  m.at(0, 0, 0, Math.PI, () => m.plate(round, .007, .001, TIN, [.34, .35, .35]));
  for (const h of [-.2, .2]) {
    m.box(0, h, -.02, 2 * x - .1, .04, .026, TIN, [.36, .36, .35]);
    for (const at of [-.27, .27]) m.at(at, h, 0, Math.PI / 2, () => m.log(-.015, -.005, 0, 0, .013, TIN, [.3, .29, .27], 6));
  }
}
export function arrow(m: Mesher): void {
  const k = .3 + m.r() * .1;
  m.at(0, 0, -.075, (m.r() - .5) * .1, () => m.box(0, .66, 0, .085, 2, .085, WOOD, [k, k, k], 'y', 'b'));
  // the clamps have slipped a little
  m.at(0, PLATE.up, 0, 0, () => arrowPlate(m), -.02, (m.r() - .5) * .07);
}

/** A post in rings: height and colour of each, its outline (x, z) and how much the rings fall towards +x and +z. */
export function ringed(m: Mesher, outline: [number, number][], rings: [number, number, number, number][], tints: Rgb[]): void {
  const n = outline.length, seed = m.r() * 40, at = (k: number, j: number): [number, number, number] => {
    const [x, z] = outline[k % n], [y, thick, fallX, fallZ] = rings[j];
    return [x * thick, y - x * fallX - z * fallZ, z * thick];
  };
  let round = 0;
  for (let k = 0; k < n; k++) {
    const [a, b] = [outline[k], outline[(k + 1) % n]], wide = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let j = 0; j + 1 < rings.length; j++) { const p = at(k, j), q = at(k + 1, j), s = at(k + 1, j + 1), t = at(k, j + 1); m.quad(q, p, t, s, [[q[1], round + wide], [p[1], round], [t[1], round], [s[1], round + wide]], CHIPPED, tints[j], seed); }
    round += wide;
  }
  const top = rings.length - 1;
  for (let k = 1; k + 1 < n; k += 2) m.quad(at(0, top), at((k + 2) % n, top), at(k + 1, top), at(k, top), [[0, 0], [.03, 0], [.03, .03], [0, .03]], CHIPPED, tints[top - 1], seed);
}
/** A rectangle `2a` x `2b` with its corners cut by `c`. */
export const cornered = (a: number, b: number, c: number): [number, number][] => [[a, -b + c], [a, b - c], [a - c, b], [c - a, b], [-a, b - c], [-a, c - b], [c - a, -b], [a - c, -b]];
/** A marker post, .13 m wide, with its band cut on the slant and a reflector on both sides. */
export function marker(m: Mesher): void {
  const b = .05;
  ringed(m, cornered(.065, b, .018), [[-.28, 1.06, 0, 0], [.02, 1.05, 0, 0], [.6, 1, .9, 0], [.83, .985, .9, 0], [.97, .97, .9, -.45], [.985, .84, .9, -.45]], [WHITE, WHITE, BLACK, WHITE, WHITE]);
  for (const side of [1, -1]) m.at(0, .715, side * b * .99, side > 0 ? 0 : Math.PI, () => {
    m.box(0, 0, .002, .058, .116, .008, TIN, [.12, .12, .12], 'x', 'n');
    m.box(0, 0, .006, .046, .104, .008, REFLECTOR, [1, 1, 1], 'x', 'n');
  });
}
/** A tall stake beside crests and through the ford. */
export function stake(m: Mesher): void {
  const n = 8, outline = Array.from({ length: n }, (_, k): [number, number] => [Math.cos(k / n * 6.2832) * .05, -Math.sin(k / n * 6.2832) * .05]).reverse();
  ringed(m, outline, [[-.35, 1.1, 0, 0], [.55, 1.04, 0, 0], [.85, 1.02, 0, 0], [1.15, 1, 0, 0], [1.42, .98, 0, 0], [1.72, .95, 0, 0], [1.77, .6, 0, 0]], [WHITE, BLACK, WHITE, BLACK, WHITE, WHITE]);
  for (const side of [0, Math.PI]) m.at(0, 1.57, 0, side, () => m.box(0, 0, .046, .05, .2, .012, REFLECTOR, AMBER, 'x', 'n'));
}

/** Each copy brings in `aPaint`: whether it points or stands to the right (1) or left (0), a random number, and how worn it is. */
export function markMaterial(detail: THREE.DataTexture): THREE.MeshLambertNodeMaterial {
  const mat = villageMaterial(detail, false, true), base = mat.colorNode as unknown as V3;
  const s = varying(attribute('aSurf', 'vec4')) as unknown as V4, c = varying(attribute('aTint', 'vec4')) as unknown as V4, own = varying(attribute('aPaint', 'vec3')) as unknown as V3;
  const is = (k: number) => step(k - .5, s.w) as unknown as N, seed = own.y.mul(7.3).add(s.z.mul(.37)) as unknown as N, worn = own.z as unknown as N, up = c.w.mul(8) as unknown as N;
  const look = (size: number, k: number) => texture(detail, (s.xy as unknown as V2).div(size).add(vec2(seed.mul(k), seed.mul(k * .61)))) as unknown as V4;
  const big = look(1.9, 1), small = look(.55, 1.7), grit = look(.16, 2.9);
  const rust = mix(vec3(.07, .027, .013), vec3(.2, .085, .035), grit.g) as unknown as V3, mud = mix(vec3(.2, .155, .1), vec3(.31, .25, .165), small.r) as unknown as V3;
  // soft by a pixel from afar
  const soft = positionWorld.distance(cameraPosition).mul(.0008).max(.0025) as unknown as N;

  // ---- the arrow sign: x to the side it points to, y up, from its middle
  const x = s.x.mul(own.x.mul(2).sub(1)) as unknown as N, y = s.y as unknown as N, high = y.abs() as unknown as N;
  const band = x.add(high.mul(.92)).sub(.135).abs().sub(.145) as unknown as N, stripe = smoothstep(soft, soft.negate(), band.max(high.sub(.315))) as unknown as N;
  const rim = float(PLATE.x).sub(x.abs()).min(float(PLATE.y).sub(high)) as unknown as N;
  const flaked = smoothstep(.63, .665, small.g.mul(.5).add(grit.g.mul(.3)).add(big.g.mul(.25)).add(smoothstep(.07, 0, rim).mul(.1)).add(worn.mul(.06))) as unknown as N;
  // rust runs down from the four bolts
  const run = (at: number) => { const d = float(at).sub(y); return smoothstep(0, .02, d).mul(smoothstep(.19, .02, d)); };
  const streak = smoothstep(.02, .004, x.abs().sub(.27).abs().add(grit.r.sub(.5).mul(.012))).mul(run(.2).add(run(-.2))).mul(.65) as unknown as N;
  const dust = saturate(smoothstep(.1, -.42, y.add(small.r.sub(.5).mul(.35))).mul(.55).add(big.r.mul(.22)).add(worn.mul(.1))) as unknown as N;
  const scratch = smoothstep(.012, .004, texture(detail, vec2(s.x.add(s.y.mul(.35)).div(.4).add(seed), s.y.div(4)) as never).g.sub(.5).abs()).mul(.25) as unknown as N;
  const yellow = mix(vec3(.72, .43, .025), vec3(.7, .52, .17), big.g.mul(.5).add(worn.mul(.35))) as unknown as V3, black = mix(vec3(.02, .021, .023), vec3(.075, .075, .072), big.g.mul(.6).add(worn.mul(.3))) as unknown as V3;
  const halo = smoothstep(.56, .64, small.g.mul(.5).add(grit.g.mul(.3)).add(big.g.mul(.25)).add(smoothstep(.07, 0, rim).mul(.1)).add(worn.mul(.06))) as unknown as N;
  const clean = flaked.oneMinus().mul(dust.mul(.75).oneMinus()).mul(streak.oneMinus()) as unknown as N;
  const sign = mix(mix(mix(mix(black, yellow, stripe), vec3(.3, .29, .26), scratch).mul(halo.mul(.35).oneMinus()), mud, dust.mul(.6)), rust, flaked.mul(.92).max(streak)) as unknown as V3;

  // ---- old paint: what is under it shows through, most of all at the foot
  const splash = smoothstep(.42, .02, up.add(small.g.sub(.5).mul(.34))) as unknown as N;
  const off = smoothstep(.625, .65, small.g.mul(.5).add(grit.g.mul(.28)).add(big.g.mul(.3)).add(splash.mul(.05)).add(worn.mul(.07))) as unknown as N;
  const crack = smoothstep(.012, .003, big.b.sub(.5).abs().add(small.r.sub(.5).abs().mul(.25))).mul(.5) as unknown as N;
  const grime = texture(detail, vec2(s.y.div(.3).add(seed), s.x.div(5)) as never).g as unknown as N;
  const coat = c.rgb.mul(grime.mul(.45).add(.68)).add(smoothstep(.1, .02, c.r).mul(big.g.mul(.05))).mul(crack.oneMinus()) as unknown as V3;
  const bare = vec3(...GREY).mul(grit.g.mul(.5).add(.5)).mul(grime.mul(.3).add(.75)) as unknown as V3;
  const green = smoothstep(.5, .66, small.r).mul(smoothstep(.5, .15, up)).mul(.4) as unknown as N;
  const old = mix(mix(mix(coat, bare, off), vec3(.13, .15, .06), green), mud, splash.mul(.72)) as unknown as V3;

  // ---- reflectors: a honeycomb behind dusty plastic
  const glassy = c.rgb.mul(mix(vec3(1), vec3(.85, .035, .025), own.x)) as unknown as V3, veil = saturate(small.g.mul(.5).add(worn.mul(.2))) as unknown as N;
  const cell = s.x.mul(620).sin().mul(s.y.mul(620).sin()).mul(smoothstep(6, 2, positionWorld.distance(cameraPosition))).mul(.25).add(.8) as unknown as N;
  const plastic = mix(glassy.mul(.42).mul(cell), mud, veil.mul(.5)) as unknown as V3;

  // ---- a beam: x along it, y across. Rust starts at the edges and seams and eats its way along
  const pull = texture(detail, vec2(s.y.div(.7).add(seed), s.x.div(6).add(seed.mul(.3))) as never).g as unknown as N;
  const eaten = big.g.mul(.42).add(small.g.mul(.33)).add(pull.mul(.25)).add(smoothstep(.1, .16, s.y.abs()).mul(.05)).add(grit.g.sub(.5).mul(.12)).add(worn.mul(.27)) as unknown as N;
  const stain = smoothstep(.5, .7, eaten) as unknown as N, deep = smoothstep(.645, .745, eaten) as unknown as N;
  const skin = c.rgb.mul(pull.mul(.5).add(.72)).mul(grit.r.mul(.16).add(.92)) as unknown as V3;
  const beam = mix(mix(mix(skin, skin.mul(vec3(.8, .52, .34)), stain.mul(.8)), rust.mul(1.15), deep.mul(.93)), mud, splash.mul(.35).add(big.r.mul(.1))) as unknown as V3;

  mat.colorNode = mix(mix(mix(mix(base, sign, is(SIGN)), old, is(CHIPPED)), plastic, is(REFLECTOR)), beam, is(STEEL));
  const shine = mix(vec3(.95, .43, .008).mul(stripe).mul(clean).mul(is(SIGN)).mul(is(CHIPPED).oneMinus()), glassy.mul(veil.mul(.6).oneMinus()).mul(cell).mul(1.8), is(REFLECTOR)) as unknown as V3;
  (mat as unknown as { emissiveNode: THREE.Node }).emissiveNode = shine.mul(is(STEEL).oneMinus()).mul(thrownBack(positionWorld as unknown as V3, normalWorld as unknown as V3));
  return mat;
}
