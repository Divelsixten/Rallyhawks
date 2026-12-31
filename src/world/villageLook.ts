// One material for everything in the village: grey wood, flaking paint, lime plaster, slate, rusty tin, window panes and
// brick, told apart per face (see mesher.ts); and the smoke over the chimneys.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraWorldMatrix, dot, exp, float, floor, fract, max, mix, normalWorld, normalize, positionGeometry, positionWorld, pow, saturate, sin, smoothstep, step, texture, time, varying, vec2, vec3, vec4 } from 'three/tsl';
import { U } from '../look/uniforms';
import type { N, V2, V3, V4 } from './vegetation';

/** `painted`: instances bring their own paint (aPaint) for the faces of kind PAINT. `old`: lichen grows on the wood. */
export function villageMaterial(detail: THREE.DataTexture, painted = false, old = painted): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial(), w = positionWorld;
  const s = varying(attribute('aSurf', 'vec4')) as unknown as V4, c = varying(attribute('aTint', 'vec4')) as unknown as V4;
  const along = s.x as unknown as N, across = s.y as unknown as N, seed = s.z as unknown as N, up = c.w.mul(8) as unknown as N;
  const tint = (painted ? c.rgb.mul(varying(attribute('aPaint', 'vec3')) as unknown as V3) : c.rgb) as unknown as V3;
  const is = (k: number) => step(k - .5, s.w);
  const wall = vec2(w.x.add(w.z), w.y.add(w.x.sub(w.z).mul(.3)));
  const fibre = texture(detail, vec2(across.div(.62).add(seed.mul(3.1)), along.div(9).add(seed.mul(1.7)))) as unknown as V4;
  const coarse = texture(detail, vec2(across.div(2.4).add(seed.mul(1.3)), along.div(21).add(seed.mul(2.3)))) as unknown as V4;
  const patch = texture(detail, wall.div(7.3)) as unknown as V4, fine = texture(detail, wall.div(1.7)) as unknown as V4;
  // splash and rising damp darken every foot
  const damp = smoothstep(1.1, .1, up.add(patch.g.sub(.5).mul(1.6)));

  const crack = smoothstep(.335, .27, coarse.g).add(smoothstep(.33, .25, fibre.r).mul(.6)).min(1);
  const silver = mix(vec3(.2, .185, .165), vec3(.5, .475, .43), fibre.g.mul(1.5).sub(.25)), brown = mix(vec3(.11, .072, .045), vec3(.33, .225, .14), fibre.g.mul(1.4).sub(.2));
  const wood = mix(brown, silver, saturate(patch.r.mul(1.5).sub(.2).add(normalWorld.y.mul(.35)))).mul(float(1).sub(crack.mul(.7)));
  // fences and poles are the oldest wood of all: yellow and grey lichen sits on them, green on what faces the sky
  const lichen = old ? smoothstep(.56, .66, fine.g.mul(.62).add(patch.g.mul(.45))).mul(normalWorld.y.mul(.35).add(.6)) : float(0);
  const raw = mix(wood.mul(c.rgb).mul(2), mix(vec3(.17, .175, .1), vec3(.36, .35, .26), fine.r), lichen.mul(.75)) as unknown as V3;

  // one house was painted this spring, its neighbour ten years ago
  const years = smoothstep(.35, .65, texture(detail, w.xz.div(170)).r).mul(.09);
  const gone = smoothstep(.655, .69, coarse.g.mul(.5).add(patch.g.mul(.35)).add(fine.g.mul(.22)).add(damp.mul(.06)).add(years));
  const chalk = tint.mul(fibre.g.mul(.35).add(.83)).mul(patch.r.mul(.4).add(.8));
  const paint = mix(chalk, wood.mul(.9), gone.mul(.88)) as unknown as V3;

  // lime wash over clay: water streaks, hair cracks, and bare clay where it has come off near the ground
  const bare = smoothstep(.67, .7, patch.g.mul(.62).add(fine.g.mul(.3)).add(damp.mul(.14)));
  const vein = smoothstep(.018, .004, patch.b.sub(.5).abs().add(fine.r.sub(.5).abs().mul(.4))).mul(.35);
  const streak = texture(detail, vec2(along.div(3).add(seed), up.div(26))).g;
  const clay = mix(vec3(.23, .155, .095), vec3(.42, .3, .195), fine.g);
  const plaster = mix(tint.mul(streak.mul(.4).add(.78)).mul(fine.g.mul(.16).add(.92)).mul(float(1).sub(vein)).mul(mix(float(1), float(.68), damp)), clay, bare) as unknown as V3;

  // waves are shaded into the colour too, so that they show where the mesh is flat
  const spot = smoothstep(.55, .66, fine.g.mul(.55).add(patch.g.mul(.5))), moss = smoothstep(.56, .82, patch.r.mul(.7).add(coarse.g.mul(.35)));
  const slate = mix(mix(tint.mul(fibre.r.mul(.4).add(.78)).mul(vec3(1, 1, .98)), vec3(.5, .47, .3), spot.mul(.3)), vec3(.15, .15, .085), moss.mul(.42)).mul(sin(across.mul(41.9)).mul(.1).add(.95));
  const rust = smoothstep(.45, .62, coarse.g.mul(.55).add(patch.g.mul(.5)));
  const tin = mix(tint.mul(vec3(.92, .97, 1)).mul(coarse.r.mul(.5).add(.72)), mix(vec3(.16, .066, .03), vec3(.36, .165, .075), fibre.g), rust.mul(.9));

  // panes: lace curtains at the sides, a dark room between them, and the sky at a flat angle
  const drape = smoothstep(0, .06, along.abs().sub(float(1).sub(c.x.mul(1.3))).add(sin(across.mul(2.2).add(seed)).mul(.05)));
  const folds = sin(along.mul(38).add(seed)).mul(.13).add(.8), pot = smoothstep(.05, 0, vec2(along.sub(c.y.sub(.5)), across.add(.74)).length().sub(c.z.mul(.12).add(.08)));
  const eye = normalize(cameraPosition.sub(w)), flat = pow(float(1).sub(saturate(dot(eye, normalWorld))), 2.5);
  const room = mix(mix(vec3(.022, .02, .018), vec3(.5, .47, .41).mul(folds), drape.mul(.8)), vec3(.1, .16, .05), pot.mul(.8));
  const glass = mix(room, (U.skyColor as unknown as V3).mul(1.5).add(vec3(.1, .08, .05)), flat.mul(.75).add(.12));

  const row = up.div(.085), bond = along.div(.27).add(floor(row).mod(2).mul(.5));
  const joint = max(smoothstep(.4, .47, fract(row).sub(.5).abs()), smoothstep(.45, .48, fract(bond).sub(.5).abs()));
  const brick = mix(tint.mul(sin(floor(bond).mul(12.9).add(floor(row).mul(78.2))).mul(.2).add(1)).mul(fine.g.mul(.5).add(.75)), vec3(.4, .37, .33), joint.mul(.7));
  const cloth = tint.mul(fibre.g.mul(.35).add(.82));

  let tone = mix(raw, paint, is(1)) as unknown as V3;
  for (const [k, q] of [[2, plaster], [3, slate], [4, tin], [5, glass], [6, brick], [7, cloth]] as const) tone = mix(tone, q as unknown as V3, is(k)) as unknown as V3;
  mat.colorNode = tone.mul(mix(float(1), float(.72), damp.mul(float(1).sub(is(2))))) as unknown as V3;
  return mat;
}

const PUFFS = 14;
/** Thin smoke drifting off the chimneys at `tops`. */
export function chimneySmoke(tops: THREE.Vector3[], detail: THREE.DataTexture): THREE.Mesh {
  const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1);
  g.index = quad.index;
  g.setAttribute('position', quad.getAttribute('position'));
  g.setAttribute('aTop', new THREE.InstancedBufferAttribute(new Float32Array(tops.flatMap((t, k) => Array.from({ length: PUFFS }, (_, i) => [t.x, t.y, t.z, i / PUFFS + k * .137]).flat())), 4));
  g.instanceCount = tops.length * PUFFS;
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const top = attribute('aTop', 'vec4') as unknown as V4, q = (positionGeometry as unknown as V3).xy;
  const age = fract(top.w.add(time.div(9))), t = age.toVarying('v_smokeAge') as unknown as N, size = age.pow(.7).mul(3.4).add(.35);
  const drift = age.mul(9), wave = sin(top.w.mul(31).add(time.mul(.5))).mul(age);
  mat.positionNode = top.xyz.add(vec3(drift.mul(.84).add(wave.mul(.5)), age.pow(.6).mul(5), drift.mul(.54).add(wave.mul(.4)))).add((cameraWorldMatrix.mul(vec4(q.mul(size), 0, 0)) as unknown as V4).xyz as unknown as V3);
  const p = q.mul(2).toVarying('v_smokeQuad') as unknown as V2, w = positionWorld;
  const swirl = texture(detail, vec2(w.x.sub(w.z), w.y.sub(time.mul(.5))).div(17)).r;
  mat.colorNode = mix(vec3(.42, .44, .48), vec3(.72, .69, .64), swirl.mul(1.6).sub(.3));
  mat.opacityNode = exp(dot(p, p).mul(-3)).mul(smoothstep(1, .5, dot(p, p))).mul(saturate(swirl.sub(.3).mul(2.6))).mul(smoothstep(0, .06, t)).mul(pow(float(1).sub(t), 1.6)).mul(.42);
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'chimney-smoke';
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}
