// Post-processing (handoff §8) with three's TSL render pipeline, so it runs on WebGPU and WebGL2:
//
//   scene (HDR, MSAA) -> tilt-shift DOF (depth CoC, half-res gather; no tier has it, `?dof=`) -> AO (GTAO, half res)
//   -> exposure + bloom -> grade (white balance, tint, saturation, contrast, shadow gain/offset)
//   -> ACES (blended by the tone-curve amount) -> vignette + grain -> FXAA (without MSAA)
//   -> FSR 1 upscale (render scale below 1) -> sRGB
//
// The original ran DOF and bloom ahead of its tonemapper and graded inside it; this keeps that
// order. Every stage has a quality knob; `enabled = false` renders the scene straight to the
// canvas with ACES at the same exposure, for comparison (?post=0, key P).
import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, clamp, dot, exp, float, frameId, length, log2, max, min, mix, pass, perspectiveDepthToViewZ, pow, rand, rtt, step,
  saturate, select, smoothstep, texture, uv, vec2, vec3, vec4,} from 'three/tsl';
import { uniform } from './shared';
import { ao } from 'three/examples/jsm/tsl/display/GTAONode.js';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { fxaa } from 'three/examples/jsm/tsl/display/FXAANode.js';
import { fsr1 } from 'three/examples/jsm/tsl/display/FSR1Node.js';
import { passOver } from './upscale';
import { getViewPosition } from 'three/tsl';
import { fogPixel } from './fog';
import { createLensDirtTexture } from './lensDirt';
import { wetLight } from './wetLight';
import { toCar } from './carSpace';
import { shadeUnderCar } from './airLight';
import { lampLight } from './lamps';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

export interface PostQuality {
  /** GTAO: 0 = off, else the resolution scale (0.5 = half). */
  ao: number;
  aoSamples: number;
  /** DOF gather taps (0 = off). */
  dofTaps: number;
  bloom: boolean;
  /** MSAA samples of the scene pass. */
  msaa: number;
  /** Sun shadow cascades (1-2), besides the car's own. */
  cascades: number;
  /** Sun (moon) cascades when the look is built for a night condition: its shadows are faint. */
  nightCascades: number;
  /** Night: let a headlight cast shadows (the condition says how many). */
  headlightShadows: boolean;
  /** Build the FSR 1 upscaler, so that `setScale` can change the render scale without building anything anew. */
  upscale?: boolean;
  /** Render scale: below 1 the scene and the post chain run on fewer pixels and FSR 1 upscales. */
  scale: number;
  /** Steps of the light shafts towards the sun, 0 = none. */
  shaftTaps: number;
  /** Steps of the search for what wet ground and puddles mirror; 0 = only the sky and the car. */
  mirrorSteps?: number;
  /** Height fog once per pixel in this chain instead of per vertex in every material (fog.ts). */
  postFog: boolean;
}

export const postU = {
  exposure: uniform(1),
  toneCurve: uniform(0.75),
  aoIntensity: uniform(0.45),
  whiteBalance: uniform(new THREE.Color(1, 1, 1)),
  tint: uniform(new THREE.Color(1, 1, 1)),
  saturation: uniform(new THREE.Vector3(1, 1, 1)),
  contrast: uniform(1),
  gainShadows: uniform(new THREE.Vector3(1, 1, 1)),
  offsetShadows: uniform(new THREE.Vector3(0, 0, 0)),
  vignette: uniform(0.3),
  grain: uniform(0.08),
  aspect: uniform(16 / 9),
  // tilt-shift: CoC radius (px) = k·|d − focus|/d, at most maxCoc; set every frame from the camera
  focus: uniform(40),
  cocK: uniform(0),
  maxCoc: uniform(16),
  invSize: uniform(new THREE.Vector2(1 / 1920, 1 / 1080)),
  near: uniform(0.5),
  far: uniform(4000),
  /** Depth from which a pixel is sky. */
  skyDepth: uniform(.999992),
  /** World to car, for the box round the car that the motion blur leaves alone. */
  toCar,
  // the scene camera, for world positions from depth (post fog)
  projInverse: uniform(new THREE.Matrix4()),
  camWorld: uniform(new THREE.Matrix4()),
  camPos: uniform(new THREE.Vector3()),
  /** World to clip space. */
  toScreen: uniform(new THREE.Matrix4()),
  // light shafts: where the sun stands on the screen, and how strongly it shines into the lens
  sunAt: uniform(new THREE.Vector2(.5, .8)),
  shafts: uniform(0),
  shaftColor: uniform(new THREE.Color(1, .6, .22)),
  // dynamic lens effects driven by ChaseCamera telemetry
  motionBlur: uniform(0),
  carScreenPos: uniform(new THREE.Vector2(0.5, 0.35)),
  chroma: uniform(0),
  lensDirt: uniform(0),
  lensDirtTint: uniform(new THREE.Color(0.64, 0.56, 0.43)),
};

const BLOOM_SCALE = 0.27;

/**
 * Dev (tools/check/seam.mjs): ?seamtest paints the background magenta, and every pixel at the far plane pure magenta
 * at the end of the chain (no fog, blur or tone curve on it), so a gap in the ground where the background shows
 * through is one exact colour that a script can count.
 */
export const SEAM_TEST = typeof location !== 'undefined' && new URLSearchParams(location.search).has('seamtest');

// ---- the original engine's filmic tonemapper (defaults: slope 0.88, toe 0.55, shoulder 0.26,
// black clip 0, white clip 0.04), applied per channel in ACES AP1 after the grade, blended with the
// untouched colour by the tone-curve amount. Linear sRGB (D65) <-> AP1 (D60, Bradford).
const SRGB_TO_AP1 = [[0.6131324224, 0.3395380158, 0.0474166960], [0.0701243808, 0.9163940113, 0.0134515240], [0.0205876575, 0.1095745716, 0.8697854040]];
const AP1_TO_SRGB = [[1.7048586763, -0.6217160219, -0.0832993717], [-0.1300768242, 1.1407357748, -0.0105598017], [-0.0239640729, -0.1289755083, 1.1530140189]];
const AP1_Y = vec3(0.2722287168, 0.6740817658, 0.0536895174);
const mul3 = (m: number[][], c: V3): V3 => vec3(dot(vec3(...m[0]), c), dot(vec3(...m[1]), c), dot(vec3(...m[2]), c)) as V3;
const FILM = (() => {
  const slope = 0.88, toe = 0.55, shoulder = 0.26, black = 0, white = 0.04;
  const toeScale = 1 + black - toe, shoulderScale = 1 + white - shoulder;
  const bt = (0.18 + black) / toeScale - 1;
  const toeMatch = Math.log10(0.18) - 0.5 * Math.log((1 + bt) / (1 - bt)) * (toeScale / slope);
  const straightMatch = (1 - toe) / slope - toeMatch;
  const shoulderMatch = shoulder / slope - straightMatch;
  return { slope, black, white, toeScale, shoulderScale, toeMatch, straightMatch, shoulderMatch };
})();

function filmic(linear: V3): V3 {
  const F = FILM;
  let w = max(mul3(SRGB_TO_AP1, linear), 0) as V3;
  // grade: saturation, contrast (around 0.18), shadow gain and offset
  w = max(mix(vec3(dot(w, AP1_Y)), w, postU.saturation), 0) as V3;
  w = pow(w.div(0.18).add(1e-6), vec3(postU.contrast)).mul(0.18) as V3;
  const shadows = float(1).sub(smoothstep(0, 0.09, dot(w, AP1_Y)));
  w = mix(w, w.mul(postU.gainShadows).add(postU.offsetShadows), shadows) as V3;
  const graded = w;
  // film curve
  w = mix(vec3(dot(w, AP1_Y)), w, 0.96) as V3;
  const lc = log2(max(w, 1e-10)).mul(Math.LOG10E / Math.LOG2E) as V3; // log10
  const straight = lc.add(F.straightMatch).mul(F.slope);
  const toeC = vec3(-F.black).add(float(2 * F.toeScale).div(exp(lc.sub(F.toeMatch).mul((-2 * F.slope) / F.toeScale)).add(1)));
  const shoulderC = vec3(1 + F.white).sub(float(2 * F.shoulderScale).div(exp(lc.sub(F.shoulderMatch).mul((2 * F.slope) / F.shoulderScale)).add(1)));
  const toeSel = mix(straight, toeC, step(lc, vec3(F.toeMatch))); // toe below its match point
  const shSel = mix(straight, shoulderC, step(vec3(F.shoulderMatch), lc)); // shoulder above its match point
  let t = saturate(lc.sub(F.toeMatch).div(F.shoulderMatch - F.toeMatch)) as V3;
  if (F.shoulderMatch < F.toeMatch) t = vec3(1).sub(t) as V3;
  t = vec3(3).sub(t.mul(2)).mul(t).mul(t) as V3;
  let tone = mix(toeSel, shSel, t) as V3;
  tone = max(mix(vec3(dot(tone, AP1_Y)), tone, 0.93), 0) as V3;
  const out = mix(graded, tone, postU.toneCurve) as V3;
  return saturate(mul3(AP1_TO_SRGB, out)) as V3;
}

/** Golden-angle spiral in the unit disc. */
function spiral(n: number): [number, number][] {
  return Array.from({ length: n }, (_, i) => {
    const r = Math.sqrt((i + 0.5) / n), a = i * 2.39996323;
    return [r * Math.cos(a), r * Math.sin(a)];
  });
}

export class Post {
  readonly pipeline: THREE.RenderPipeline;
  /** The scene before all that happens to it here. */
  readonly scenePicture: THREE.RenderTarget;
  enabled = true;
  private aoNode: ReturnType<typeof ao> | null = null;
  private bloomNode: ReturnType<typeof bloom> | null = null;
  /** Nodes that own render targets, for dispose(). */
  private owned: { dispose(): void }[] = [];
  /** The light shafts' picture: not drawn while they have no strength. */
  private beams: { autoUpdate: boolean } | null = null;
  /** 1 while the picture has all its pixels and there is nothing to enlarge. */
  private readonly whole = uniform(0);
  /** What is drawn at the render scale, if the picture is scaled up by FSR. */
  private readonly scaled: { setResolutionScale(k: number): unknown }[] = [];

  constructor(private renderer: THREE.WebGPURenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera,
    readonly quality: PostQuality) {
    // WebGPU keeps a multisampled depth texture unresolved, and GTAO and the DOF can't sample one
    // (WGSL has no textureGather on texture_depth_multisampled_2d): there the scene pass runs
    // without MSAA and FXAA smooths the edges at the end instead
    const webgpu = !!(renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend;
    const needsDepth = quality.ao > 0 || quality.dofTaps > 0;
    const msaa = webgpu && needsDepth ? 0 : quality.msaa;
    const scale = Math.min(Math.max(quality.scale || 1, 0.25), 1);
    const scenePass = pass(scene, camera, { samples: msaa });
    scenePass.setResolutionScale(scale);
    this.owned.push(scenePass);
    this.scenePicture = scenePass.renderTarget;
    const colour = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const viewDepth = (d: N): N => perspectiveDepthToViewZ(d, postU.near, postU.far).negate() as N;
    const coc = (d: N): N => min(postU.cocK.mul(abs(d.sub(postU.focus))).div(max(d, 0.1)), postU.maxCoc) as N;

    // ---- car-protected radial motion blur & top-speed chromatic aberration (HDR linear, zero extra RT)
    const dirtTex = createLensDirtTexture(256);
    this.owned.push(dirtTex);
    const worldAt = (at: V2) => postU.camWorld.mul(vec4(getViewPosition(at, depth.sample(at).r, postU.projInverse) as unknown as V3, 1));
    /** 1 where the pixel shows the car (its box, from just above the ground), else 0. */
    const isCar = (at: V2): N => {
      const out = abs((postU.toCar.mul(worldAt(at)) as unknown as V4).xyz.sub(vec3(0, .86, 0))).sub(vec3(2.2, .8, 1.02));
      return step(max(out.x, max(out.y, out.z)), 0) as unknown as N;
    };
    const lensSample = Fn(() => {
      const cUv = uv() as unknown as V2;
      const toEdge = cUv.sub(postU.carScreenPos);
      // streaks run outwards from the car; the car itself stays sharp and never smears into them
      const distAspect = length(vec2(toEdge.x.mul(postU.aspect), toEdge.y));
      const seen = colour.sample(cUv).rgb.toVar();
      // slowly, and always in the cabin, there is neither: one look at the picture is enough
      If(postU.motionBlur.add(postU.chroma).greaterThan(.002), () => {
        const free = float(1).sub(isCar(cUv)).toVar();
        const blurDir = toEdge.mul(postU.motionBlur.mul(smoothstep(0.16, 0.46, distAspect)).mul(0.022).mul(free)).toVar();
        const sum = seen.mul(0.28).toVar(), weight = float(0.28).toVar();
        for (const [along, share] of [[.18, .18], [.42, .16], [.68, .12], [-.22, .14], [-.48, .12]]) {
          const at = clamp(cUv.add(blurDir.mul(along)), 0, 1) as unknown as V2, w = float(share).mul(float(1).sub(isCar(at).mul(free)));
          sum.addAssign(colour.sample(at).rgb.mul(w));
          weight.addAssign(w);
        }
        let col = sum.div(weight) as unknown as V3;

        // Subtle optical chromatic aberration radiating from frame center at top speed
        const centerVec = cUv.sub(0.5);
        const caDist = length(centerVec);
        const caShift = centerVec.mul(postU.chroma.mul(caDist).mul(0.0085));
        const rCh = colour.sample(clamp(cUv.add(caShift), 0, 1)).r;
        const bCh = colour.sample(clamp(cUv.sub(caShift), 0, 1)).b;
        const caMix = saturate(postU.chroma.mul(1.2)).mul(free);
        col = vec3(mix(col.r, rCh, caMix.mul(0.65)), col.g, mix(col.b, bCh, caMix.mul(0.65))) as V3;
        seen.assign(col);
      });
      return seen;
    });

    // ---- tilt-shift / replay DOF: gather at half resolution; a tap counts if its own CoC reaches the centre
    // (so the sharp car doesn't smear into the blurred ground around it)
    let hdr: V3 = lensSample() as unknown as V3;
    if (quality.dofTaps > 0) {
      const taps = spiral(quality.dofTaps);
      const gather = Fn(() => {
        const c = uv() as unknown as V2;
        const r = coc(viewDepth(depth.sample(c).r as unknown as N));
        const acc = colour.sample(c).rgb.toVar();
        const wsum = float(1).toVar();
        for (const [x, y] of taps) {
          const dist = Math.hypot(x, y);
          const t = c.add(vec2(x, y).mul(r).mul(postU.invSize));
          const rt = coc(viewDepth(depth.sample(t).r as unknown as N));
          const w = saturate(rt.sub(r.mul(dist)).add(1));
          acc.addAssign(colour.sample(t).rgb.mul(w));
          wsum.addAssign(w);
        }
        return vec4(acc.div(wsum), r);
      });
      const blurred = rtt(gather(), null, null, { resolutionScale: 0.5 * scale, type: THREE.HalfFloatType });
      this.owned.push(blurred);
      const r = coc(viewDepth(depth.r as unknown as N));
      hdr = mix(hdr, blurred.rgb, smoothstep(0.6, 2.0, r)) as V3;
    }

    // ---- what puddles and wet ground mirror
    hdr = wetLight(hdr, colour, depth, worldAt(uv() as unknown as V2).xyz as unknown as V3, quality.mirrorSteps ?? 0, !quality.postFog);

    // ---- height fog per pixel (low quality; otherwise the materials fog per vertex). After the DOF
    // gather, with the centre pixel's depth: the blurred far ground has nearly one fog value anyway.
    if (quality.postFog) {
      const view = getViewPosition(uv(), depth.r, postU.projInverse) as unknown as V3;
      const world = (postU.camWorld.mul(vec4(view, 1)).xyz as unknown as V3).toVar() as unknown as V3;
      // the headlights light the ground, the fog lies over it
      hdr = lampLight(shadeUnderCar(hdr, world), world);
      // The sky dome leaves depth at the clear value and already includes atmospheric scattering.
      hdr = mix(fogPixel(hdr, world, postU.camPos as unknown as V3),hdr,step(postU.skyDepth, depth.r)) as V3;
    } else {
      const world = (postU.camWorld.mul(vec4(getViewPosition(uv(), depth.r, postU.projInverse) as unknown as V3, 1)).xyz as unknown as V3).toVar() as unknown as V3;
      hdr = lampLight(shadeUnderCar(hdr, world), world);
    }

    // ---- ambient occlusion (strong, 2.5 m)
    if (quality.ao > 0) {
      const a = ao(depth, null as unknown as THREE.Node, camera); // normals from depth (flat-shaded scene)
      a.resolutionScale = quality.ao * scale;
      this.owned.push(a);
      a.samples.value = quality.aoSamples;
      a.radius.value = 2.5;
      a.thickness.value = 1;
      this.aoNode = a;
      hdr = hdr.mul(mix(float(1), a.getTextureNode().r, postU.aoIntensity)) as V3;
    }

    // ---- light shafts: march from each pixel towards the sun and count how much open sky lies on the way. Trunks and
    // crowns in front of the sun cut the glowing haze into beams.
    const shaftTaps = quality.shaftTaps;
    if (shaftTaps > 0) {
      const march = Fn(() => {
        const at = uv() as unknown as V2, step1 = postU.sunAt.sub(at).mul(.85 / shaftTaps), start = rand(at.mul(7.13));
        const sum = float(0).toVar();
        for (let i = 0; i < shaftTaps; i++) {
          const q = at.add(step1.mul(start.add(i))), inside = step(0, q.x).mul(step(q.x, 1)).mul(step(0, q.y)).mul(step(q.y, 1));
          const near1 = exp(length(q.sub(postU.sunAt).mul(vec2(postU.aspect, 1))).mul(-3.2));
          sum.addAssign(step(postU.skyDepth, depth.sample(clamp(q, 0, 1)).r).mul(near1).mul(inside).mul(1 - .5 * i / shaftTaps));
        }
        return vec4(sum.div(shaftTaps), 0, 0, 1);
      });
      const beams = rtt(march(), null, null, { resolutionScale: .25 * scale, type: THREE.HalfFloatType });
      this.owned.push(beams);
      this.beams = beams;
      const px = postU.invSize.mul(3), c0 = uv() as unknown as V2; // the coarse picture is smoothed once more
      const soft = [[-1, -1], [1, -1], [-1, 1], [1, 1]].reduce((s, [x, y]) => s.add(beams.sample(c0.add(px.mul(vec2(x, y)))).r), float(0) as unknown as N).mul(.25);
      // the glow hangs in the air between here and there: what stands close keeps its own colours
      const air = float(1).sub(exp(viewDepth(depth.r as unknown as N).div(-70)));
      hdr = hdr.add(postU.shaftColor.mul(soft).mul(air).mul(postU.shafts)) as V3;
    }

    // ---- exposure and bloom (threshold in exposed units, like the original)
    let c: V3 = hdr.mul(postU.exposure) as V3;
    if (quality.bloom) {
      const b = bloom(vec4(colour.rgb.mul(postU.exposure), 1), 0.55, 0.4, 1);
      this.bloomNode = b;
      this.owned.push(b);
      c = c.add(b.rgb) as V3;
    }

    // ---- grade and tone curve in ACES AP1, like the original's tonemapper
    c = filmic(c.mul(postU.whiteBalance).mul(postU.tint) as V3);

    // ---- lens dirt / mud & water droplet splatters (triggered on splashes and loose gravel slides)
    const dirtMask = texture(dirtTex, uv() as unknown as V2);
    const dirtAlpha = saturate(dirtMask.g.mul(postU.lensDirt).mul(0.72));
    const dirtSheen = dirtMask.r.mul(postU.lensDirt).mul(0.28);
    c = mix(c, c.mul(0.45).add(0.85).mul(postU.lensDirtTint), dirtAlpha) as V3;
    c = c.add(vec3(dirtSheen)) as V3;

    // ---- vignette, grain
    const p = (uv() as unknown as V2).sub(0.5).mul(2).mul(vec2(postU.aspect, 1)).div(postU.aspect).mul(postU.vignette.mul(2));
    const v = float(1).div(dot(p, p).add(1));
    c = c.mul(v.mul(v)) as V3;
    const n = rand((uv() as unknown as V2).add(vec2(float(frameId).mod(64).mul(0.137), 0))).sub(0.5);
    c = c.mul(float(1).add(n.mul(postU.grain))) as V3;

    let out: THREE.Node = vec4(saturate(c), 1);
    if (quality.upscale) {
      // composite at the render scale, anti-alias there, then FSR 1 (edge-adaptive upscale + sharpen)
      const low = rtt(out as THREE.Node<'vec4'>, null, null, { resolutionScale: scale, type: THREE.HalfFloatType });
      const aa = fxaa(low);
      const aaLow = rtt(aa as unknown as THREE.Node<'vec4'>, null, null, { resolutionScale: scale, type: THREE.HalfFloatType });
      const up = passOver(fsr1(aaLow, 0.25), this.whole);
      this.whole.value = scale < 1 ? 0 : 1;
      this.owned.push(low, aa, aaLow, up);
      this.scaled.push(scenePass, low, aaLow);
      out = up as unknown as THREE.Node;
    } else if (msaa === 0) {
      const aa = fxaa(out as THREE.Node<'vec4'>); // FXAA wherever the scene pass has no MSAA
      this.owned.push(aa);
      out = aa;
    }
    // dev: every pixel the scene left empty (depth at the far plane) is pure magenta, after all the filters
    if (SEAM_TEST && !(webgpu && msaa > 0)) out = select((depth.r as unknown as N).greaterThanEqual(1), vec4(1, 0, 1, 1), out as THREE.Node<'vec4'>);
    this.pipeline = new THREE.RenderPipeline(renderer, out as THREE.Node<'vec4'>);
    // the pipeline's own output transform encodes sRGB; the tone mapping is done above
    this.pipeline.outputColorTransform = true;
  }

  /** Whether `setScale` works here. */
  get upscales(): boolean { return this.scaled.length > 0; }

  setScale(scale: number): void { this.whole.value = scale < 1 ? 0 : 1; for (const n of this.scaled) n.setResolutionScale(scale); }

  /** Strength and threshold for the condition (the original: 0.55 / 1, sunset 0.8). */
  setBloom(strength: number, threshold: number): void {
    if (!this.bloomNode) return;
    // three's bloom adds five mips weighted 1 .. 0.2 (about 3× the strength); the original's
    // bloom weights sum to about 0.8 of its intensity
    this.bloomNode.strength.value = strength * BLOOM_SCALE;
    this.bloomNode.threshold.value = Math.max(threshold, 0);
    this.bloomNode.smoothWidth.value = 0.1;
  }

  get bloom() {
    return this.bloomNode;
  }

  /** Per frame: camera depth range, the screen size and the tilt-shift focus from the car's view depth. */
  update(width: number, height: number, carViewDepth: number, dof: DofConfig): void {
    const cam = this.camera;
    postU.projInverse.value.copy(cam.projectionMatrixInverse);
    postU.camWorld.value.copy(cam.matrixWorld);
    postU.toScreen.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    postU.camPos.value.setFromMatrixPosition(cam.matrixWorld);
    postU.near.value = cam.near;
    postU.far.value = cam.far;
    postU.skyDepth.value = 1 - 1.6e-5 * cam.near;
    postU.aspect.value = width / height;
    postU.invSize.value.set(1 / width, 1 / height);
    // focus at the car's view depth (+0.6 m up) plus 2 m, 12 m in clear weather; f-stop
    // 0.4·(40 m / distance), ×3 in clear; a 400 mm sensor across the horizontal field of view.
    const clear = dof.clear;
    const S = carViewDepth + (clear ? dof.clearFocusOffset : dof.focusOffset);
    const fstop = dof.fstop * (dof.refDistance / Math.max(carViewDepth, 1)) * (clear ? dof.clearFstopScale : 1);
    const hfov = 2 * Math.atan(Math.tan((cam.fov * Math.PI) / 360) * cam.aspect);
    const f = dof.sensorWidth / 2 / Math.tan(hfov / 2); // focal length, m
    const aperture = f / fstop;
    // thin lens: CoC diameter on the sensor = A·f·|d − S| / (d·(S − f)); as a radius in pixels, scaled by
    // `dof.scale` (calibrated by eye against the original's screenshots)
    postU.focus.value = S;
    postU.cocK.value = ((aperture * f) / Math.max(S - f, 0.1)) / dof.sensorWidth * width * 0.5 * dof.scale;
    postU.maxCoc.value = 0.025 * width;
  }

  render(): void {
    if (this.enabled) {
      if (this.beams) this.beams.autoUpdate = postU.shafts.value > 0;
      this.pipeline.render();
    } else {
      this.renderer.toneMappingExposure = postU.exposure.value;
      this.renderer.render(this.scene, this.camera);
    }
  }

  /** Free the render targets (a quality change builds a new Post). */
  dispose(): void {
    this.pipeline.dispose();
    for (const n of this.owned) n.dispose();
    this.owned.length = 0;
  }

  /** On a resize or condition change the pipeline is fine; AO and bloom read the drawing buffer size. */
  get aoEnabled(): boolean {
    return !!this.aoNode;
  }
}

export interface DofConfig {
  clear: boolean;
  fstop: number;
  refDistance: number; // m
  focusOffset: number; // m
  clearFocusOffset: number;
  clearFstopScale: number;
  sensorWidth: number; // m
  scale: number;
}
