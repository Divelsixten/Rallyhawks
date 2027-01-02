// Water thrown up by the wheels (fx_c colours it: white out of the lake, brown out of a puddle): a dense body that falls apart into strings and drops as it flies. One painted
// field holds all of the drops: the higher it is cut, the fewer are left.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraFar, cameraNear, cameraPosition, cameraViewMatrix, cameraWorldMatrix, cross, dot, float, length, max, mix, normalize, perspectiveDepthToViewZ,
  positionGeometry, positionView, positionWorld, pow, saturate, smoothstep, texture, vec2, vec3, vec4, viewportDepthTexture,
} from 'three/tsl';
import { fogU } from '../look/fog';
import { fxU } from './materials';
import { Rng } from './config';
import { fadeOutside } from '../look/carSpace';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

const SIDE = 256, TILES = 4;

/** Four fields side by side: hundreds of fine drops and threads of them along the flight. */
export function sprayField(): Uint8Array {
  const out = new Float32Array(SIDE * TILES * SIDE), rng = new Rng(4711);
  for (let tile = 0; tile < TILES; tile++) {
    const dab = (u: number, v: number, r: number, m: number) => {
      const x = (u * .5 + .5) * SIDE, y = (v * .5 + .5) * SIDE, w = r * SIDE / 2;
      for (let j = Math.max(1, Math.floor(y - w)); j <= Math.min(SIDE - 2, y + w); j++) for (let i = Math.max(1, Math.floor(x - w)); i <= Math.min(SIDE - 2, x + w); i++) {
        const k = i + tile * SIDE + j * SIDE * TILES, d = Math.hypot(i + .5 - x, j + .5 - y) / w;
        if (d < 1) out[k] = Math.max(out[k], m * Math.min(1, 1.7 * (1 - d * d)));
      }
    };
    // threads of drops along the flight, fanning out a little towards their front (row 0 is the tail)
    for (let n = 0; n < 60; n++) {
      const u = (rng.next() + rng.next() - 1) * .55, fan = u * rng.range(.1, .7) + rng.range(-.08, .08), from = rng.range(-.8, .35), long = rng.range(.25, .7), thick = rng.range(.009, .024);
      for (let t = 0; t < 1; t += .035) { const v = from + long * t; if (Math.hypot(u, v) < .93) dab(u + fan * t + rng.range(-.008, .008), v, thick * rng.range(.5, 1.25), rng.range(.4, 1) * (1 - .3 * t)); }
    }
    for (let n = 0; n < 900; n++) { const a = rng.next() * 6.283, d = rng.next() ** .75 * .95; dab(Math.cos(a) * d, Math.sin(a) * d, rng.range(.008, .02), rng.range(.3, 1) * (1.1 - d * .4)); }
  }
  return Uint8Array.from(out, (v) => Math.round(255 * Math.min(1, v)));
}

export function sprayMaterial(): THREE.MeshBasicNodeMaterial {
  const map = new THREE.DataTexture(sprayField(), SIDE * TILES, SIDE, THREE.RedFormat, THREE.UnsignedByteType);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  m.name = 'FxSpray';
  const a = attribute('fx_a', 'vec4') as unknown as V4, q = attribute('fx_q', 'vec4') as unknown as V4, c = attribute('fx_c', 'vec4') as unknown as V4, e = attribute('fx_e', 'vec4') as unknown as V4;
  const local = positionGeometry as unknown as V3, x = vec3(1, 0, 0), turned = x.add(cross(q.xyz, cross(q.xyz, x).add(x.mul(q.w))).mul(2));
  // drawn out along its flight, as far as the eye sees that from the side
  const axis = (cameraViewMatrix.mul(vec4(turned, 0)) as unknown as V4).xy, flat = length(axis), d = axis.div(max(flat, 1e-3)), long = a.w.mul(mix(float(1), e.y, flat));
  const at = d.mul(local.x.mul(long)).add(vec2(d.y.negate(), d.x).mul(local.y.mul(a.w)));
  m.positionNode = a.xyz.add((cameraWorldMatrix.mul(vec4(at, 0, 0)) as unknown as V4).xyz);

  const state = vec4(e.z, e.w, c.w, e.x).toVarying('v_spray') as unknown as V4, p = local.xy.add(.5).toVarying('v_sprayAt') as unknown as V2;
  const flip = state.y.mul(29).fract().step(.5), u = mix(p.y, p.y.oneMinus(), flip), tile = state.y.mul(61).fract().mul(TILES).floor();
  const field = texture(map, vec2(tile.add(u.clamp(.01, .99)).div(TILES), p.x)).r as unknown as N;
  // the body thins out first, then the small drops, the big ones last; `mist` (fx_e.x) is all body and hardly any drops
  const age = state.x as unknown as N, mist = state.w as unknown as N, off = length(p.sub(.5)).mul(2);
  const film = pow(saturate(float(1).sub(off)), 1.5).mul(mix(pow(saturate(float(1).sub(age)), 1.4).mul(.55), float(.34), mist)).mul(field.mul(.7).add(.55));
  const cut = mix(float(.14), float(.66), age), drops = smoothstep(cut, cut.add(.35), field).mul(saturate(float(1.15).sub(off))), body = max(drops.mul(mix(float(.8), float(.16), mist)), film);
  // thin water lets the light through: against the sun it blazes, thick knots are whiter than the film between them
  const into = pow(saturate(dot(normalize(positionWorld.sub(cameraPosition)), fogU.toSun)), 5);
  // and no two bursts lie in the same light, or the wall would be one flat white
  const lit = state.y.mul(17).fract().mul(.5).add(.62), top = p.x.mul(.25).add(.85);
  m.colorNode = (fxU.sun as unknown as V3).mul(drops.mul(.3).add(.2).mul(lit).mul(top).add(into.mul(.5))).add((fxU.sky as unknown as V3).mul(drops.mul(.3).add(.5)).mul(lit.mul(.5).add(.55))).mul(vec3(.92, .97, 1)).mul(c.rgb.toVarying('v_sprayTone'));
  const behind = perspectiveDepthToViewZ(viewportDepthTexture(), cameraNear, cameraFar);
  m.opacityNode = fadeOutside(body.mul(state.z).mul(saturate(positionView.z.sub(behind).div(.12))).mul(smoothstep(1.2, 4.5, positionView.z.negate())) as unknown as N);
  return m;
}
