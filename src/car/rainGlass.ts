// How the rain on the windows looks (rainDrops.ts works out where it is). Every drop is a little lens: it shows what lies
// behind it upside down and far too small, with a dark edge, darkest at the top, where it looks at the ground. What lies
// behind comes from a tiny copy of the last picture (glance.ts); where that shows the cabin, sky and ground stand in.
// The fine drops are a picture that is cut at a height, like the splashes of dirt.ts, and belong to the material of
// the dirty windows; the large ones are small cards on the glass, one draw call for all.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cameraViewMatrix, dot, float, Fn, fwidth, If, length, max, mix, modelWorldMatrix, normalize, positionGeometry, positionWorld, pow, saturate, screenUV, smoothstep, step, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import { ON_CHANGE } from '../look/buffers';
import { fogU } from '../look/fog';
import { glance } from '../look/glance';
import { uniform } from '../look/shared';
import { U } from '../look/uniforms';
import { weatherU } from '../world/weather';
import type { N, V2, V3, V4 } from '../world/vegetation';
import { beadMap, BEADS } from './beads';
import { SHAPE } from './shape';
import { STRIP } from './windscreen';
import { COLS, FIRST, FRAMES, Glass, HEIGHT, LEFT, MOST, REAR, RIGHT, ROWS, SCREEN, type RainDrops } from './rainDrops';

const sheetMap = new THREE.DataTexture(new Uint8Array(COLS * HEIGHT * 2), COLS, HEIGHT, THREE.RGFormat);
sheetMap.magFilter = sheetMap.minFilter = THREE.LinearFilter;
sheetMap.needsUpdate = true;
/** `on`: whether there is any rain on the windows; if not, nothing of this is worked out. */
export const rainU = { on: uniform(0) };

/** The colour of a drop at `lens` (from its middle, 1 = its edge, as the eye sees it: right and up). `view`: from the eye to it. */
function throughDrop(lens: V2, far: N, view: V3): V3 {
  const sky = U.skyColor as unknown as V3, haze = fogU.color as unknown as V3, sun = fogU.toSun as unknown as V3;
  const up = view.y.sub(lens.y.mul(.8)).toVar() as unknown as N;
  const above = mix(haze, sky.mul(1.5), saturate(up.mul(1.6))).mul(1.12), below = haze.mul(vec3(.17, .16, .13)).add(sky.mul(.03));
  const plain = mix(below, above, smoothstep(-.16, .14, up)), seen = glance((screenUV as unknown as V2).add(lens.mul(vec2(-.18, .26))) as unknown as V2).toVar() as unknown as V4;
  const scene = mix(plain, seen.rgb.div(max(seen.a, .05)), saturate(seen.a.mul(1.3)).mul(.6)).toVar() as unknown as V3;
  // towards its edge the glass of a drop turns the light away; the lower edge gathers what comes from the sky
  const edge = smoothstep(.5, 1, far), foot = smoothstep(-.25, -.85, lens.y);
  const shaded = scene.mul(edge.mul(mix(float(.9), float(.25), foot)).oneMinus()).add(above.mul(smoothstep(.55, .8, far).mul(smoothstep(1, .84, far)).mul(foot).mul(.55)));
  // through gaps in the clouds the sun sparks in every drop near it
  const spark = pow(saturate(dot(view, sun)), 7).mul(smoothstep(.34, .05, length(lens.add(vec2(0, .42))))).mul((weatherU.cover as unknown as N).oneMinus()).mul(5);
  return shaded.add(vec3(1, .84, .6).mul(spark)).add(vec3(.75, .85, 1).mul((weatherU.flash as unknown as N).mul(foot.mul(.9).add(.15)))) as unknown as V3;
}

/**
 * For the material of the dirty windows: rgb and how much it hides, all 0 when there is no rain.
 * `covered`: behind the sun strip.
 */
export function fineRain(covered: N): V4 {
  const n = attribute('normal', 'vec3') as unknown as V3, front = attribute('aWiped', 'float') as unknown as N;
  const rear = step(.6, n.x.negate()).mul(front.oneMinus()) as unknown as N, side = front.add(rear).oneMinus().clamp(0, 1) as unknown as N, left = side.mul(step(0, n.z).oneMinus()) as unknown as N;
  // the place on the map: u0, v0 and size of the sheet, and its rows
  const pick = (of: (s: number) => number): N => front.mul(of(SCREEN)).add(rear.mul(of(REAR))).add(left.mul(of(LEFT))).add(side.sub(left).mul(of(RIGHT))) as unknown as N;
  const steep = FRAMES[REAR].up[1], own = attribute('uv', 'vec2') as unknown as V2, along = mix(own.y, own.y.sub(FRAMES[REAR].low[1]).div(steep), rear);
  const at = varying(vec2(own.x.sub(pick((s) => FRAMES[s].u0)).div(pick((s) => FRAMES[s].wide)), along.sub(pick((s) => FRAMES[s].v0)).div(pick((s) => FRAMES[s].high)).mul(pick((s) => ROWS[s])).add(pick((s) => FIRST[s])).div(HEIGHT))) as unknown as V2;
  const flat = varying(vec2(own.x, along)) as unknown as V2;
  const eyeRight = varying((cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(attribute('aRight', 'vec3') as unknown as V3, 0))) as unknown as V4).xy) as unknown as V2, eyeUp = varying((cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(attribute('aUp', 'vec3') as unknown as V3, 0))) as unknown as V4).xy) as unknown as V2;
  const view = normalize((positionWorld as unknown as V3).sub(cameraPosition)) as unknown as V3;
  return Fn(() => {
    const out = vec4(0).toVar();
    If((rainU.on as unknown as N).greaterThan(0), () => {
      const here = texture(sheetMap, at) as unknown as V4, amount = here.x as unknown as N, film = here.y as unknown as N;
      const b = texture(beadMap(), flat.div(BEADS)) as unknown as V4, cut = amount.mul(.9).oneMinus().toVar() as unknown as N;
      const soft = fwidth(b.z).mul(.6).clamp(.015, .2), there = smoothstep(cut.sub(soft), cut.add(soft), b.z).mul(smoothstep(.0, .06, amount)) as unknown as N;
      // where in the visible part of the drop: its edge lies where the cut is
      const d = b.xy.mul(2).sub(1).mul(1.15) as unknown as V2, far = saturate(length(d)) as unknown as N, lens = eyeRight.mul(d.x).add(eyeUp.mul(d.y)) as unknown as V2;
      const drop = throughDrop(lens, far, view);
      // a film of water is clear; it only takes a little of the contrast, in streaks
      const run = texture(beadMap(), flat.mul(vec2(3.1, 1.3)).add(film.mul(.06))) as unknown as V4, veil = film.mul(run.z.mul(.5).add(.35)).mul(.13) as unknown as N;
      const a = max(there.mul(.86), veil).mul(covered.mul(.7).oneMinus()) as unknown as N;
      out.assign(vec4(mix((fogU.color as unknown as V3).mul(.8), drop, there.div(max(there.add(veil), .001))), a));
    });
    return out;
  })() as unknown as V4;
}

/** The large drops: cards on the glass. */
export class DropCards {
  readonly mesh: THREE.Mesh;
  private readonly where: THREE.InstancedBufferAttribute;
  private readonly shape: THREE.InstancedBufferAttribute;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private at = [0, 0, 0];

  constructor() {
    const g = this.geometry, mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aDrop', this.where = new THREE.InstancedBufferAttribute(new Float32Array(4 * MOST), 4).setUsage(ON_CHANGE) as THREE.InstancedBufferAttribute);
    g.setAttribute('aShape', this.shape = new THREE.InstancedBufferAttribute(new Float32Array(4 * MOST), 4).setUsage(ON_CHANGE) as THREE.InstancedBufferAttribute);
    g.instanceCount = 0;

    const drop = attribute('aDrop', 'vec4') as unknown as V4, shape = attribute('aShape', 'vec4') as unknown as V4, sheet = shape.w.floor() as unknown as N;
    const is = (s: number): N => step(Math.abs(s) - .5, sheet).mul(step(sheet, s + .5)) as unknown as N, pick = (of: (s: number) => readonly number[]): V3 => [0, 1, 2, 3].reduce((sum, s) => sum.add(vec3(...(of(s) as [number, number, number])).mul(is(s))), vec3(0) as unknown as V3) as unknown as V3;
    const [high, lean] = SHAPE.lean, right = pick((s) => FRAMES[s].right), up = pick((s) => s === LEFT ? [0, high, lean] : s === RIGHT ? [0, high, -lean] : FRAMES[s].up), out = pick((s) => s === SCREEN ? [FRAMES[s].up[1], -FRAMES[s].up[0], 0] : s === LEFT ? [0, lean, -high] : s === RIGHT ? [0, lean, high] : [-FRAMES[s].up[1], FRAMES[s].up[0], 0]);
    const long = length(shape.xy).toVar() as unknown as N, c = mix(vec2(1, 0), shape.xy.div(max(long, 1e-4)), step(.001, long)) as unknown as V2, r = drop.w as unknown as N;
    const ahead = right.mul(c.x).add(up.mul(c.y)) as unknown as V3, aside = up.mul(c.x).sub(right.mul(c.y)) as unknown as V3;
    // along its way x runs from the tail to just before the head, in radii
    const corner = positionGeometry as unknown as V3, tail = long.mul(3.2).add(1), x = mix(tail.negate().sub(.2), float(1.25), corner.x.mul(.5).add(.5)), y = corner.y.mul(1.25);
    mat.positionNode = drop.xyz.add(ahead.mul(x.mul(r))).add(aside.mul(y.mul(r))).add(out.mul(r.mul(.2).add(.0008)));
    const p = varying(vec2(x, y)) as unknown as V2, t = varying(tail) as unknown as N, seed = varying(shape.z) as unknown as N, ofEye = (v: V3): V2 => (cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(v, 0))) as unknown as V4).xy as unknown as V2;
    const eyeAhead = varying(ofEye(ahead)) as unknown as V2, eyeAside = varying(ofEye(aside)) as unknown as V2, strip = varying(shape.w.fract().mul(2)) as unknown as N;
    const view = normalize((positionWorld as unknown as V3).sub(cameraPosition)) as unknown as V3;
    const both = Fn(() => {
      // round at the head, drawn out to a narrow tail; no drop on glass is a perfect circle
      const back = step(p.x, 0), s = p.x.div(mix(float(1), t, back)) as unknown as N, slim = mix(float(1), float(.5), smoothstep(0, .8, s.negate()).mul(saturate(t.sub(1).mul(.7)))).mul(saturate(t.sub(1.4).mul(.5)).mul(.28).oneMinus()), a = p.y.atan(p.x), rough = a.mul(2).add(seed.mul(40)).sin().mul(.1).add(a.mul(3).add(seed.mul(77)).sin().mul(.07)).mul(saturate(float(1.7).sub(t))).add(1);
      // the tail is drawn out evenly and ends round, not in a point
      const even = s.mul(mix(float(1), s.abs(), back.mul(saturate(t.sub(1).mul(.6))))), at = vec2(even, p.y.div(slim)).div(rough).toVar() as unknown as V2, far = length(at).toVar() as unknown as N, w = fwidth(far).clamp(.02, .6);
      const lens = eyeAhead.mul(at.x).add(eyeAside.mul(at.y)) as unknown as V2;
      return vec4(throughDrop(lens, saturate(far) as unknown as N, view), smoothstep(float(1).add(w.mul(.4)), float(1).sub(w), far).mul(.93).mul(strip.mul(.85).oneMinus()));
    })().toVar() as unknown as V4;
    mat.colorNode = both.rgb;
    mat.opacityNode = both.a;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'rain-drops';
    this.mesh.renderOrder = 4.2;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** `inside`: seen from there, the sun strip covers what lies on it. */
  show(d: RainDrops, inside: boolean): void {
    const some = d.any;
    rainU.on.value = some ? 1 : 0;
    this.mesh.visible = some && d.count > 0;
    if (!some) return;
    if (d.changed) {
      d.changed = false;
      (sheetMap.image.data as Uint8Array).set(d.px);
      sheetMap.needsUpdate = true;
    }
    const a = this.where.array as Float32Array, b = this.shape.array as Float32Array, { at } = this;
    for (let i = 0; i < d.count; i++) {
      const k = 4 * i, s = d.sheet[i], long = d.long[i];
      d.glass.place(s, d.u[i], d.v[i], at, 0);
      a[k] = at[0]; a[k + 1] = at[1]; a[k + 2] = at[2];
      a[k + 3] = d.r[i] * .00115;
      b[k] = Math.cos(d.way[i]) * long;
      b[k + 1] = Math.sin(d.way[i]) * long;
      b[k + 2] = d.seed[i];
      b[k + 3] = s + (inside && s === SCREEN && d.v[i] > STRIP ? .5 : 0);
    }
    this.geometry.instanceCount = d.count;
    for (const q of [this.where, this.shape]) { q.clearUpdateRanges(); q.addUpdateRange(0, 4 * d.count); q.needsUpdate = true; }
  }
}

/** The windows as `RainDrops` wants them, from the geometry `panes` makes. */
export function glassOf(g: THREE.BufferGeometry): Glass {
  const at = g.getAttribute('position'), n = g.getAttribute('normal'), front = g.getAttribute('aWiped'), sheet: number[] = [];
  for (let t = 0; t < at.count; t += 3) sheet.push(front.getX(t) > .5 ? SCREEN : n.getX(t) < -.6 ? REAR : n.getZ(t) < 0 ? LEFT : RIGHT);
  return new Glass(at.array as Float32Array, sheet);
}
