// Effect materials, ported from the original's FX materials (make_fx_materials.py):
//
//   dust   torn clouds facing the camera, lit by sun and sky (also exhaust smoke and spray)
//   flame  tongues of fire and their glow at the exhaust
//   solid  chips and flecks: lit, flat-shaded, two-sided, faded by a dither (alpha test, never blended).
//   glow   sparks: emissive, dithered fade.
//   skid   skid-mark quads: lit, blended, aged in the shader (hold, then fade).
//   crowd  spectators: the stage's flat material with the per-instance tint on white vertices.
import * as THREE from 'three/webgpu';
import {
  attribute, bool, cameraFar, cameraNear, cameraPosition, cameraViewMatrix, cameraWorldMatrix, cos, cross, dot, exp, float, frameId,
  interleavedGradientNoise, length, max, min, mix, normalize, perspectiveDepthToViewZ, positionGeometry, positionLocal, positionView,
  positionWorld, pow, saturate, screenCoordinate, sin, smoothstep, step, texture, uniform, vec2, vec3, vec4, viewportDepthTexture,
} from 'three/tsl';
import { fogU } from '../look/fog';
import { U } from '../look/uniforms';
import { grade, srgbToLinear } from '../look/materials';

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

/**
 * Dust, smoke and spray (pool "dust"). The puffs only say how much dust there is; its billows are one field of noise
 * in the world that they all share, so they grow together into one cloud. Its sunny side is cream, its shade deep
 * ochre, and a thin haze is left when it ages.
 */
export function dustMaterial(noise: THREE.Texture, softDepth: boolean): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.name = `FxDust${softDepth ? '' : 'Hard'}`;
  const local = positionGeometry as unknown as V3, a = fxA(), state = fxE();
  m.positionNode = a.xyz.add(toWorld(vec4(local.x.mul(a.w).mul(1.25), 0, 0, 0) as unknown as V4)).add(vec3(0, local.y.add(.32).mul(a.w), 0));
  const c = fxC().toVarying('v_dustColour') as unknown as V4, e = state.toVarying('v_dustState') as unknown as V4, p = square();
  const age = e.z as unknown as N, w = positionWorld as unknown as V3;
  // the screen's own right axis, so that billows keep their shape from every side; puffs apart in depth differ a little
  const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)) as unknown as V4;
  const spot = vec2(dot(w, right.xyz), w.y).add(vec2(e.w.sub(.5).mul(.9), e.w.mul(7).fract().sub(.5).mul(.9)));
  const boil = vec2(fxU.now.mul(.05), fxU.now.mul(-.16));
  const billow = (q: V2): N => {
    const at = q.add(boil), bend = texture(noise, at.div(13)).rg.sub(.5);
    const big = texture(noise, at.div(15).add(bend.mul(.1))).r, small = texture(noise, at.div(21).add(bend.mul(.14))).g;
    return big.sub(.5).mul(1.9).add(small.sub(.5).mul(.95)).add(.5) as unknown as N;
  };
  const sun = (cameraViewMatrix.mul(vec4(fogU.toSun, 0)) as unknown as V4).xyz as unknown as V3;
  const towards = normalize(sun.xy.add(vec2(0, .45))) as unknown as V2;
  const n = billow(spot as unknown as V2), beside = billow(spot.add(towards.mul(.42)) as unknown as V2);
  const r2 = dot(p, p), mist = exp(r2.mul(-2.6)).mul(smoothstep(1, .45, r2));
  // young dust has the hard rim of a billow, old dust is haze
  const dense = smoothstep(0, mix(float(.34), float(1), age), mist.mul(1.35).sub(float(1).sub(n).mul(mix(float(.72), float(.8), age))));
  const body = mix(dense, mist.mul(n), age.mul(.55)) as unknown as N;

  // each billow shades the one below it; the top of the cloud and its foot are pale
  const lit = saturate(n.sub(beside).mul(3.2).add(.4).add(dot(p, towards).mul(.3)));
  const through = pow(saturate(dot(normalize(w.sub(cameraPosition)), fogU.toSun)), 5);
  const sky = fxU.sky as unknown as V3, beam = fxU.sun as unknown as V3;
  const pale = mix(beam, vec3(dot(beam, vec3(.3, .5, .2))), .35), shade = c.rgb.mul(vec3(.82, .5, .27));
  const bright = c.rgb.mul(sky.add(pale.mul(.52))), dark = shade.mul(sky.mul(1.1).add(beam.mul(.15)));
  m.colorNode = mix(dark, bright, lit).add(c.rgb.mul(beam).mul(through.mul(float(1.1).sub(body.mul(.7)))).mul(.6)).add(c.rgb.mul(e.x));

  // dust right before the lens is thin: it never hides the car or the road
  let out = body.mul(c.w).mul(smoothstep(1.2, 9, positionView.z.negate())) as unknown as N;
  if (softDepth) {
    const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(), cameraNear, cameraFar);
    out = out.mul(saturate(positionView.z.sub(sceneZ).div(fxU.depthFade))) as unknown as N;
  }
  m.opacityNode = saturate(out);
  return m;
}

/**
 * Flames from the exhaust: a tongue along local x, blue at the pipe, yellow in the core, orange to red where it tears
 * off. A particle without stretch is the soft glow around it. Added to the picture, never brighter than its colour can stay.
 */
export function flameMaterial(noise: THREE.Texture): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  m.name = 'FxFlame';
  const local = positionGeometry as unknown as V3, a = fxA(), state = fxE();
  const axis = (cameraViewMatrix.mul(vec4(qrot(vec3(1, 0, 0) as unknown as V3, fxQ()), 0)) as unknown as V4).xyz as unknown as V3;
  const flat = length(axis.xy), d = axis.xy.div(max(flat, 1e-3)), long = a.w.mul(state.y), tongue = step(1.5, state.y);
  const x = local.x.add(tongue.mul(.5)), run = d.mul(x).mul(long.mul(mix(float(1), max(flat, .5), tongue)));
  m.positionNode = a.xyz.add(toWorld(vec4(run.add(vec2(d.y.negate(), d.x).mul(local.y.mul(a.w))), axis.z.mul(x).mul(long).mul(tongue), 0) as unknown as V4));
  const c = fxC().toVarying('v_flameColour') as unknown as V4, e = state.toVarying('v_flameState') as unknown as V4, p = square();
  const u = p.x.mul(.5).add(.5), age = e.z as unknown as N;
  const lick = texture(noise, vec2(u.mul(.22).sub(age.mul(.25)).add(e.w.mul(9.1)), p.y.mul(.11).add(e.w.mul(5.7)))).r.sub(.5);
  const wide = u.mul(5).min(1).sqrt().mul(float(1).sub(u)).mul(1.05).add(lick.mul(u).mul(1.5));
  const heat = saturate(float(1).sub(p.y.add(lick.mul(u).mul(1.6)).abs().div(max(wide, .02)))).mul(smoothstep(0, .06, u)).mul(float(1.25).sub(u)).mul(c.w);
  const fire = mix(vec3(1.5, .13, .008), vec3(2.6, .6, .035), smoothstep(.1, .5, heat)), core = mix(fire, vec3(3.6, 1.5, .2), smoothstep(.62, 1.05, heat));
  const blue = vec3(.12, .3, 1.5).mul(smoothstep(.26, .02, u));
  const jet = core.mul(smoothstep(0, .28, heat)).add(blue.mul(heat));
  const halo = pow(saturate(float(1).sub(length(p))), 2.2).mul(c.w);
  m.colorNode = mix(vec3(.8, .2, .02).mul(halo), jet.mul(.62), step(1.5, e.y)).mul(e.x);
  return m;
}

/** Chips and flecks: lit, flat, two-sided; `cheap` = diffuse-only (low quality). */
export function solidMaterial(cheap: boolean): THREE.NodeMaterial {
  const props = { side: THREE.DoubleSide, flatShading: true };
  const m = cheap ? new THREE.MeshLambertNodeMaterial(props) : new THREE.MeshStandardNodeMaterial({ ...props, roughness: 0.95, metalness: 0 });
  m.name = cheap ? 'FxSolidLambert' : 'FxSolid';
  // no two stones alike: flat, long or round, with a dent
  const s = fxE().w, l = positionLocal as unknown as V3, dent = sin(l.x.mul(7).add(l.z.mul(5)).add(s.mul(40))).mul(.12).add(1);
  m.positionNode = placed(l.mul(vec3(1, s.mul(.4).add(.5), s.mul(7.3).fract().mul(.4).add(.62))).mul(dent) as unknown as V3);
  const c = fxC();
  m.colorNode = c.rgb;
  (m as THREE.MeshStandardNodeMaterial).emissiveNode = c.rgb.mul(emissiveTerm(0.12)); // NodeMaterial reads it for Lambert too
  m.maskNode = dither(c.w as unknown as N);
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

