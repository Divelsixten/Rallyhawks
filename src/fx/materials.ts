// Effect materials, ported from the original's FX materials (make_fx_materials.py):
//
//   dust   soft clouds facing the camera, lit by sun and sky (also exhaust smoke and spray)
//   flame  tongues of fire and their glow at the exhaust
//   solid  chips and flecks: lit, flat-shaded, two-sided, faded by a dither (alpha test, never blended).
//   glow   sparks: emissive, dithered fade.
//   skid   skid-mark quads: lit, blended, aged in the shader (hold, then fade).
//   crowd  spectators: the stage's flat material with the per-instance tint on white vertices.
import * as THREE from 'three/webgpu';
import {
  attribute, bool, cameraFar, cameraNear, cameraPosition, cameraViewMatrix, cameraWorldMatrix, cos, cross, dot, float, frameId,
  interleavedGradientNoise, length, max, min, mix, normalize, perspectiveDepthToViewZ, positionGeometry, positionLocal, positionView,
  positionWorld, pow, saturate, screenCoordinate, sin, smoothstep, step, texture, vec2, vec3, vec4, viewportDepthTexture,} from 'three/tsl';
import { uniform } from '../look/shared';
import { imagePixels } from '../data';
import { carAxis } from '../world/meadow';
import { fogU } from '../look/fog';
import { U } from '../look/uniforms';
import { grade, srgbToLinear } from '../look/materials';
import { outsideCar } from '../look/carSpace';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

/** Shared effect uniforms (set every frame by Fx). */
export const fxU = {
  /** Sun and sky light on the dust (linear rgb / π). */
  sun: uniform(new THREE.Color(1, 1, 1)),
  sky: uniform(new THREE.Color(1, 1, 1)),
  /** Game time (s) for the skid-mark age. */
  now: uniform(0),
  holdS: uniform(25),
  fadeS: uniform(12),
  /** Soft depth fade distance (m). */
  depthFade: uniform(0.6),
};

const fxA = () => attribute('fx_a', 'vec4') as unknown as V4;
const fxQ = () => attribute('fx_q', 'vec4') as unknown as V4;
const fxC = () => attribute('fx_c', 'vec4') as unknown as V4;
const fxE = () => attribute('fx_e', 'vec4') as unknown as V4;

/** Rotate v by the unit quaternion q. */
const qrot = (v: V3, q: V4): V3 => v.add(cross(q.xyz, cross(q.xyz, v).add(v.mul(q.w))).mul(2)) as V3;

/** Particle placement: local (radius 0.5) × size (× stretch along x), rotated, moved. */
const placed = (shape: V3 = positionLocal as unknown as V3): V3 => {
  const a = fxA(), e = fxE();
  return qrot(shape.mul(vec3(a.w.mul(e.y), a.w, a.w)), fxQ()).add(a.xyz) as V3;
};

/** The original's emissive term: E + Fill·(1 − 0.7·NightGlow) + NightEmissive·NightGlow. */
const emissiveTerm = (fill: number, nightE = 0.08): N =>
  fxE().x.add(float(fill).mul(float(1).sub(U.nightGlow.mul(0.7)))).add(U.nightGlow.mul(nightE)) as N;

/** Keep the pixel where the interleaved gradient noise is below a (animated like the stage's dithers). */
const dither = (a: N) => {
  const offset = float(frameId).mod(8).mul(5.588238).mul(U.ditherAnimate);
  return interleavedGradientNoise(screenCoordinate.xy.add(offset)).lessThan(a.mul(0.999));
};

/** The square of a particle in the camera's plane: x, y from -1 to 1. */
const square = () => (positionGeometry as unknown as V3).xy.mul(2).toVarying('v_fxSquare') as unknown as V2;
const toWorld = (view: V4) => (cameraWorldMatrix.mul(view) as unknown as V4).xyz as unknown as V3;

const ACROSS = 4, DOWN = 2;
const empty = (): THREE.DataTexture => new THREE.DataTexture(new Uint8Array(4), 1, 1);
/** Eight clouds (tools/convert/puffs.py). sides: how bright with light from the right, left, top, bottom; rest: from the front, the back, -, coverage. */
let puffs = { sides: empty(), rest: empty() };

/** Fetch the clouds. Call it before the effects are built; without them there is no dust. */
export async function loadPuffs(): Promise<void> {
  const { data, width, height } = await imagePixels('assets/dust.webp'), side = height / 7;
  const pack = (rows: number[]) => {
    const to = new Uint8Array(4 * width * side);
    for (let k = 0; k < width * side; k++) rows.forEach((row, c) => { to[4 * k + c] = data[4 * (k + row * side * width)]; });
    const map = new THREE.DataTexture(to, width, side, THREE.RGBAFormat, THREE.UnsignedByteType);
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    return map;
  };
  puffs = { sides: pack([1, 2, 3, 4]), rest: pack([5, 6, 0, 0]) };
}

/** Half the car's length and width, and the height of its floor and roof (m): no dust shows in there. */
export const BODY = { long: 2, wide: 0.9, low: 0.24, high: 1.4 };

/**
 * Dust, smoke and spray (pool "dust"): clouds that were modelled as volumes and lit from six sides, turned and lit here
 * from where the sun stands. Fresh dust is dense, old dust thins from its rim inwards.
 */
export function dustMaterial(noise: THREE.Texture): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.name = 'FxDust';
  const local = positionGeometry as unknown as V3, a = fxA(), state = fxE(), seed = state.w as unknown as N;
  // every cloud lies on its own side and rolls a little as it goes; it rests on the ground, not in it
  const turn = seed.mul(37.7).add(state.z.mul(seed.mul(9.7).fract().sub(.5)).mul(1.1)), c0 = cos(turn), s0 = sin(turn);
  const x = local.x.mul(c0).sub(local.y.mul(s0)), y = local.x.mul(s0).add(local.y.mul(c0)), size = a.w.mul(1.35);
  m.positionNode = a.xyz.add(vec3(0, a.w.mul(.36), 0)).add(toWorld(vec4(x.mul(size), y.mul(size), 0, 0) as unknown as V4));
  const c = fxC().toVarying('v_dustColour') as unknown as V4, e = state.toVarying('v_dustState') as unknown as V4, age = e.z as unknown as N, w = positionWorld as unknown as V3;

  const p = square(), tile = seed.mul(61).fract().mul(ACROSS * DOWN).floor(), corner = vec2(tile.mod(ACROSS), tile.div(ACROSS).floor()).toVarying('v_dustTile');
  const wisp = texture(noise, p.mul(.035).add(vec2(e.w.mul(7), e.w.mul(3).add(age.mul(.06))))).rg.sub(.5); // the cloud changes its shape as it drifts
  const at = corner.add(p.mul(vec2(.5, -.5)).add(.5).add(wisp.mul(age.mul(.2).add(.05))).clamp(.01, .99)).div(vec2(ACROSS, DOWN));
  const sides = texture(puffs.sides, at) as unknown as V4, rest = texture(puffs.rest, at) as unknown as V4;

  const sun = (cameraViewMatrix.mul(vec4(fogU.toSun, 0)) as unknown as V4).xyz as unknown as V3;
  const l = vec3(sun.x.mul(c0).add(sun.y.mul(s0)), sun.y.mul(c0).sub(sun.x.mul(s0)), sun.z).toVarying('v_dustSun') as unknown as V3;
  const from = l.mul(l), lit = mix(sides.y, sides.x, step(0, l.x)).mul(from.x).add(mix(sides.w, sides.z, step(0, l.y)).mul(from.y)).add(mix(rest.y, rest.x, step(0, l.z)).mul(from.z));
  const up = mix(sides.w, sides.z, c0.toVarying('v_dustUp').mul(.5).add(.5));
  // light wanders through dust: its shaded side is never black, and against the sun its rim glows
  const through = pow(saturate(dot(normalize(w.sub(cameraPosition)), fogU.toSun)), 6).mul(rest.y);
  const beam = (fxU.sun as unknown as V3).mul(lit.mul(.86).add(.1).add(through.mul(.8))), sky = (fxU.sky as unknown as V3).mul(up.mul(.6).add(.5));
  m.colorNode = c.rgb.mul(beam.add(sky)).add(c.rgb.mul(e.x));

  const thin = age.mul(.42), body = saturate(rest.w.sub(thin).div(float(1).sub(thin)));
  // never inside the car, soft where it touches the ground, and thin right before the lens
  const off = w.sub(U.carPos), h = off.y.add(.4), along = off.x.mul(carAxis.x).add(off.z.mul(carAxis.y)).abs(), across = off.z.mul(carAxis.x).sub(off.x.mul(carAxis.y)).abs();
  const outside = max(max(along.sub(BODY.long), across.sub(BODY.wide)), max(float(BODY.low).sub(h), h.sub(BODY.high)));
  const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(), cameraNear, cameraFar);
  m.opacityNode = saturate(body.mul(c.w).mul(smoothstep(0, .22, outside)).mul(smoothstep(1.2, 8, positionView.z.negate())).mul(saturate(positionView.z.sub(sceneZ).div(fxU.depthFade))));
  return m;
}

/**
 * Backfires. By its stretch a particle is one of three things: above 1.5 a tongue of fire along local x, torn to rags that
 * leave the pipe as it burns out; at 1 the flash at the mouth of the pipe; at 0 the light that both throw on ground and car,
 * drawn on whatever the depth buffer holds there and hardly seen by day. Added to the picture, never brighter than its colour can stay.
 */
export function flameMaterial(noise: THREE.Texture): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  m.name = 'FxFlame';
  const local = positionGeometry as unknown as V3, a = fxA(), state = fxE();
  const axis = (cameraViewMatrix.mul(vec4(qrot(vec3(1, 0, 0) as unknown as V3, fxQ()), 0)) as unknown as V4).xyz as unknown as V3;
  const flat = length(axis.xy), d = axis.xy.div(max(flat, 1e-3)), tongue = step(1.5, state.y), light = step(state.y, .5), long = a.w.mul(max(state.y, 1));
  const x = local.x.add(tongue.mul(.5)), run = d.mul(x).mul(long.mul(mix(float(1), max(flat, .5), tongue)));
  // the light stands in front of all it falls on
  const ahead = axis.z.mul(x).mul(long).mul(tongue).add(light.mul(a.w).mul(.5));
  m.positionNode = a.xyz.add(toWorld(vec4(run.add(vec2(d.y.negate(), d.x).mul(local.y.mul(a.w))), ahead, 0) as unknown as V4));
  const c = fxC().toVarying('v_flameColour') as unknown as V4, e = state.toVarying('v_flameState') as unknown as V4, p = square();
  const u = p.x.mul(.5).add(.5), age = e.z as unknown as N, seed = e.w as unknown as N;
  const big = texture(noise, vec2(u.mul(.2).sub(age.mul(.22)).add(seed.mul(9.1)), p.y.mul(.07).add(seed.mul(5.7)))).r.sub(.5);
  const fine = texture(noise, vec2(u.mul(.62).sub(age.mul(.7)).add(seed.mul(3.3)), p.y.mul(.3).add(seed.mul(7.9)))).g.sub(.5);
  // a narrow jet that swells, sways and ends in rags
  const wide = mix(float(.2), float(.72), smoothstep(0, .5, u)).mul(float(1).sub(u).sqrt()), sway = p.y.add(big.mul(u).mul(1.5));
  const ragged = big.mul(1.1).add(fine.mul(1.3)).mul(u.mul(1.5).add(.25));
  const burnt = smoothstep(0, .3, u.sub(age.sub(.4).mul(1.3))), rim = smoothstep(1, .8, p.y.abs()).mul(smoothstep(1, .85, u));
  const heat = saturate(float(1).sub(sway.abs().div(max(wide, .02))).add(ragged).sub(age.mul(u.mul(.5).add(.15))).mul(1.5)).mul(burnt).mul(rim).mul(c.w);
  const fire = mix(vec3(1.3, .16, .012), vec3(2.5, .72, .06), smoothstep(.15, .6, heat)), core = mix(fire, vec3(3.3, 1.9, .55), smoothstep(.65, 1, heat));
  // unburnt gas at the mouth: blue-white
  const jet = mix(core, vec3(1.5, 2, 3.4), smoothstep(.3, .03, u)).mul(smoothstep(.02, .3, heat));
  const r = length(p), flash = mix(vec3(1.6, .6, .12), vec3(2, 2.5, 3.6), smoothstep(.75, .2, r.add(fine.mul(.5)))).mul(pow(saturate(float(1).sub(r.add(fine.mul(r).mul(.9)))), 1.6)).mul(c.w);
  const view = positionView as unknown as V3, sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(), cameraNear, cameraFar);
  const centre = (cameraViewMatrix.mul(vec4(a.xyz, 1)) as unknown as V4).xyz.toVarying('v_flameCentre') as unknown as V3, reach = a.w.mul(.5).toVarying('v_flameReach');
  const near = saturate(float(1).sub(length(view.mul(sceneZ.div(view.z)).sub(centre)).div(reach))), thrown = vec3(.6, .24, .06).mul(near.mul(near)).mul(U.nightGlow.mul(.8).add(.2)).mul(c.w);
  const soft = saturate(view.z.sub(sceneZ).div(.05));
  m.colorNode = mix(mix(thrown, flash.mul(soft), step(.5, e.y)), jet.mul(.7).mul(soft), step(1.5, e.y)).mul(e.x);
  return m;
}

/** Chips and flecks: lit, flat, two-sided, or `round` gravel with the normals of its shape; `cheap` = diffuse-only (low quality). */
export function solidMaterial(cheap: boolean, round = false): THREE.NodeMaterial {
  const props = round ? {} : { side: THREE.DoubleSide, flatShading: true };
  const m = cheap ? new THREE.MeshLambertNodeMaterial(props) : new THREE.MeshStandardNodeMaterial({ ...props, roughness: 0.95, metalness: 0 });
  m.name = `Fx${round ? 'Gravel' : 'Solid'}${cheap ? 'Lambert' : ''}`;
  // no two stones alike: flat, long or round, with a dent
  const s = fxE().w, l = positionLocal as unknown as V3, dent = sin(l.x.mul(7).add(l.z.mul(5)).add(s.mul(40))).mul(.12).add(1);
  const flat = vec3(1, s.mul(.4).add(.5), s.mul(7.3).fract().mul(.4).add(.62));
  m.positionNode = placed(l.mul(flat).mul(dent) as unknown as V3);
  if (round) m.normalNode = normalize(cameraViewMatrix.mul(vec4(qrot((attribute('normal', 'vec3') as unknown as V3).div(flat) as unknown as V3, fxQ()).toVarying('v_gravelNormal'), 0)).xyz);
  const c = fxC();
  m.colorNode = c.rgb;
  (m as THREE.MeshStandardNodeMaterial).emissiveNode = c.rgb.mul(emissiveTerm(0.12)); // NodeMaterial reads it for Lambert too
  m.maskNode = (dither(c.w as unknown as N) as unknown as THREE.Node<'bool'>).and(outsideCar());
  m.maskShadowNode = bool(true);
  return m;
}

/** Sparks: the colour × the emissive, faded by a dither. */
export function glowMaterial(): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial();
  m.name = 'FxGlow';
  m.positionNode = placed();
  const c = fxC();
  m.colorNode = c.rgb.mul(emissiveTerm(0.12));
  m.maskNode = dither(c.w as unknown as N);
  return m;
}

/**
 * Skid marks: a unit quad (x along the segment, z across) placed per instance:
 *   sk_a = (mid x, y, z, length), sk_b = (along x, y, z, width), sk_c = (normal x, y, z, spawn time),
 *   sk_d = (r, g, b, opacity). Opacity holds for holdS, then fades over fadeS.
 * Blended, and drawn with a strict depth test: where two segments overlap (they overlap a little on
 * purpose, so curves leave no gaps) the second one fails the test instead of darkening the joint.
 */
export function skidMaterial(cheap: boolean): THREE.NodeMaterial {
  const props = { transparent: true, depthWrite: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 };
  const m = cheap ? new THREE.MeshLambertNodeMaterial(props) : new THREE.MeshStandardNodeMaterial({ ...props, roughness: 0.85, metalness: 0 });
  m.name = cheap ? 'FxSkidLambert' : 'FxSkid';
  m.depthFunc = THREE.LessDepth;
  m.flatShading = true;
  const a = attribute('sk_a', 'vec4') as unknown as V4;
  const b = attribute('sk_b', 'vec4') as unknown as V4;
  const n = attribute('sk_c', 'vec4') as unknown as V4;
  const d = attribute('sk_d', 'vec4') as unknown as V4;
  const p = positionLocal as unknown as V3;
  const across = normalize(cross(b.xyz, n.xyz));
  m.positionNode = a.xyz.add(b.xyz.mul(p.x.mul(a.w))).add(across.mul(p.z.mul(b.w)));
  m.colorNode = d.rgb;
  const age = fxU.now.sub(n.w);
  const op = d.w.mul(float(1).sub(saturate(age.sub(fxU.holdS).div(max(fxU.fadeS, 0.01))))).toVarying('v_skidOp') as unknown as N;
  m.opacityNode = op;
  m.alphaTest = 0.004; // aged-out quads leave no depth behind
  return m;
}

/**
 * Spectators: cr_a = (x, y, z, scale), cr_b = (rotY, fade, height scale, 0), cr_c = (tint r, g, b, 0).
 * White vertices (the body) take the tint, the rest keep their colour (decoded like the stage's).
 */
export function crowdMaterial(): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, flatShading: true });
  m.name = 'Crowd';
  const a = attribute('cr_a', 'vec4') as unknown as V4;
  const b = attribute('cr_b', 'vec4') as unknown as V4;
  const t = attribute('cr_c', 'vec4') as unknown as V4;
  const l = (positionLocal as unknown as V3).mul(vec3(a.w, a.w.mul(b.z), a.w));
  const c = cos(b.x), s = sin(b.x);
  m.positionNode = vec3(l.x.mul(c).add(l.z.mul(s)), l.y, l.z.mul(c).sub(l.x.mul(s))).add(a.xyz);
  const raw = attribute('color', 'vec3') as unknown as V3;
  const isWhite = step(0.98, min(raw.x, min(raw.y, raw.z)));
  const lin = srgbToLinear(saturate(raw));
  m.colorNode = grade(mix(lin, t.rgb, isWhite).toVarying('v_crowdColour') as unknown as V3, U.tint.Flat);
  m.maskNode = dither(b.y.toVarying('v_crowdFade') as unknown as N);
  m.maskShadowNode = bool(true);
  return m;
}

/** The same without the fade test (spectators fully in view: early depth test). */
export function crowdSolid(m: THREE.MeshStandardNodeMaterial): THREE.MeshStandardNodeMaterial {
  const s = m.clone() as THREE.MeshStandardNodeMaterial;
  s.maskNode = null;
  s.name = 'CrowdSolid';
  return s;
}

