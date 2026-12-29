// Siberian spruce: a tapering trunk, whorls of sagging boughs and hanging twigs, all modelled.
import * as THREE from 'three/webgpu';
import { attribute, cameraViewMatrix, dot, float, instanceIndex, fract, mix, normalWorldGeometry, positionLocal, positionWorld, saturate, sin, smoothstep, time, vec3, vec4 } from 'three/tsl';
import { fogU } from '../look/fog';
import { mulberry32, noise } from './relief';

type N = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

/** `coarse`: the same tree with a fraction of the triangles, to cast the shadow. About 9 m tall, foot at y = 0. aLeaf: 0 bark, else 0..1 from the shaded inside to the young tips. */
export function spruce(seed: number, coarse = false): THREE.BufferGeometry {
  const r = mulberry32(seed), p: number[] = [], n: number[] = [], leaf: number[] = [];
  const tall = 8.6 + r() * 1.6, lean = (r() - .5) * .25, axis = (y: number) => lean * (y / tall) ** 2;
  const tri = (pts: number[][], tips: number[], normal: (q: number[]) => number[]) => pts.forEach((q, i) => {
    p.push(...q);
    n.push(...normal(q));
    leaf.push(tips[i]);
  });
  const unit = (v: number[]) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };

  // trunk, flaring into the roots
  const sides = coarse ? 4 : 8, radius = (y: number) => .2 * (1 - y / tall) ** .85 + .012 + .13 * Math.exp(-y * 3.2), levels = [-.35, 0, .12, .35, .8, 1.6, 3, 5, 7, tall];
  const ring = (y: number) => Array.from({ length: sides + 1 }, (_, i) => {
    const a = i / sides * Math.PI * 2, flare = 1 + Math.exp(-Math.max(y, 0) * 4) * .4 * Math.sin(a * 4 + seed) + (noise(i % sides + seed, y * 2) - .5) * .16;
    return [axis(y) + Math.cos(a) * radius(y) * flare, y, Math.sin(a) * radius(y) * flare];
  });
  const round = (q: number[]) => unit([q[0] - axis(q[1]), 0, q[2]]);
  for (let j = 0; j < levels.length - 1; j++) {
    const a = ring(levels[j]), b = ring(levels[j + 1]);
    for (let i = 0; i < sides; i++) {
      tri([a[i], b[i], a[i + 1]], [0, 0, 0], round);
      tri([a[i + 1], b[i], b[i + 1]], [0, 0, 0], round);
    }
  }

  const bough = (y: number, yaw: number, length: number, dead: boolean) => {
    const c = Math.cos(yaw), s = Math.sin(yaw), start = .32 - (1 - y / tall) * .75, steps = dead ? 2 : coarse ? 2 : 4;
    const soft = (q: number[]) => unit([q[0] - axis(q[1]), .75 + (q[1] - y) * .5, q[2]]);
    const spine: number[][] = [];
    let x = 0, h = y;
    for (let k = 0; k <= steps; k++) {
      spine.push([axis(y) + c * x, h, s * x]);
      const pitch = start + .75 * (k / steps) ** 2; // sags, then lifts its tip
      x += Math.cos(pitch) * length / steps;
      h += Math.sin(pitch) * length / steps;
    }
    const mark = (k: number) => dead ? 0 : .12 + .75 * k / steps;
    for (let k = 0; k < steps; k++) {
      const a = spine[k], b = spine[k + 1], w = (dead ? .012 : .035) * (1 - k / steps) + .006;
      tri([[a[0] - s * w, a[1], a[2] + c * w], [b[0], b[1], b[2]], [a[0] + s * w, a[1], a[2] - c * w]], [mark(k), mark(k + 1), mark(k)], soft);
      if (dead) continue;
      // flat fans of twigs to both sides, each with a lighter tip, and short ones hanging down
      for (const q of [-1, 1]) for (const f of coarse ? [.4] : k < 2 ? [.5] : [.1, .6]) {
        const t = (k + f) / steps, reach = length * (.17 + .24 * Math.sin(Math.PI * Math.min(1, t * .85 + .15))) * (.75 + r() * .5), turn = yaw + q * (.95 - .35 * t + (r() - .5) * .3);
        const o = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f], u = Math.cos(turn), v = Math.sin(turn), sag = reach * (.16 + r() * .3), wide = (reach * .34 + .03) * (coarse ? 1.5 : 1);
        const mid = [o[0] + u * reach * .45, o[1] - sag * .25, o[2] + v * reach * .45], tip = [o[0] + u * reach, o[1] - sag, o[2] + v * reach];
        const l = [mid[0] - v * wide, mid[1] - .03, mid[2] + u * wide], m = [mid[0] + v * wide, mid[1] - .03, mid[2] - u * wide], i = mark(k + f);
        tri([o, l, tip], [i * .5, i * .8, Math.min(1, i + .35)], soft);
        tri([o, tip, m], [i * .5, Math.min(1, i + .35), i * .8], soft);
      }
      if (coarse || k === 0) continue;
      const hang = length * (.1 + r() * .1), o = b, w2 = .05 + length * .03;
      tri([[o[0] - c * w2, o[1], o[2] - s * w2], [o[0] + c * w2, o[1], o[2] + s * w2], [o[0], o[1] - hang, o[2]]], [mark(k), mark(k), mark(k) * .6], soft);
    }
  };
  if (!coarse) for (let y = .7; y < 1.9; y += .35) bough(y, r() * 6.283, .3 + r() * .6, true);
  let turn = r() * 6;
  for (let y = 1.35 + r() * .4; y < tall - .25; y += .33 + (1 - y / tall) * .15) {
    const n = y > tall - 1.4 ? 4 : 5;
    turn += .5;
    for (let i = 0; i < n; i++) bough(y + (r() - .5) * .16, turn + i / n * 6.283 + (r() - .5) * .35, (.16 + 1.95 * (1 - y / tall) ** .82) * (.78 + r() * .4) * Math.min(1, .62 + y * .16), false);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3));
  geo.setAttribute('aLeaf', new THREE.Float32BufferAttribute(leaf, 1));
  return geo;
}

export function spruceMaterial(): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }); // no sheen: needles stay matte against the sun
  const leaf = attribute('aLeaf', 'float') as unknown as N, own = fract(sin(float(instanceIndex).mul(12.989)).mul(4375.5)) as unknown as N;
  const local = positionLocal as unknown as V3;
  const sway = sin(time.mul(1.1).add(own.mul(6)).add(local.y.mul(.5)).add(local.x.mul(1.3))).mul(leaf).mul(.035);
  mat.positionNode = local.add(vec3(sway, sway.mul(-.3), sway.mul(.6)));
  // both sides of a twig take the light of the crown's outside
  const normal = normalWorldGeometry as unknown as V3;
  mat.normalNode = cameraViewMatrix.mul(vec4(normal, 0)).xyz;
  const green = mix(vec3(.013, .024, .013), mix(vec3(.095, .125, .045), vec3(.072, .112, .062), own), smoothstep(.1, 1, leaf));
  const p = positionWorld as unknown as V3;
  const scales = sin(p.y.mul(31).add(sin(p.x.mul(19).add(p.z.mul(23))).mul(2))).mul(.5).add(.5);
  const bark = mix(vec3(.07, .046, .034), vec3(.2, .142, .105), scales.mul(.6).add(saturate(dot(normal, fogU.toSun)).mul(.25)));
  mat.colorNode = mix(bark, green.mul(own.mul(.35).add(.85)), smoothstep(0, .04, leaf));
  return mat;
}
