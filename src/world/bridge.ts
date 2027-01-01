// The old wooden bridge to the island: crooked piles, sagging beams, grey planks of every width, patched where they
// broke, and boards laid lengthwise where the wheels run. Only the look is crooked: wheels roll on smooth colliders.
import { inSight } from './sight';
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { attribute, float, fract, length as size, max, mix, normalWorld, positionGeometry, positionWorld, saturate, sin, smoothstep, texture, varying, vec2, vec3 } from 'three/tsl';
import type { Course } from './course';
import { mulberry32, noise } from './relief';
import type { N, V2, V3, V4 } from './vegetation';

const BAY = 4.4; // m between two pairs of piles
const KERB = .3;
const LANE = .74; // m from the middle to the boards under the wheels
const KINDS = 5; // different shapes of each part

type Rng = () => number;
type Kind = 'plank' | 'log';
/** aOld: seed, brightness, metres to the nearer shore, 1 = a plank across the bridge. */
interface Piece { matrix: THREE.Matrix4; old: [number, number, number, number]; scale: THREE.Vector3 }

/** A board 1 × 1 × 1 with its grain along z: wavy edges, a little cupped and twisted, splintered at the ends. */
function board(r: Rng): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(1, 1, 1, 4, 1, 22).toNonIndexed(), p = g.getAttribute('position'), seed = r() * 90, twist = (r() - .5) * .5, cup = (r() - .5) * .5, bow = (r() - .5) * .16;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const end = Math.abs(z) > .499, edge = Math.abs(x) > .49;
    if (edge) x -= Math.sign(x) * (noise(z * 7 + seed, x * 9) * .07 + Math.max(0, noise(z * 19 + seed, x * 5 + 7) - .74) * .6);
    if (end) z -= Math.sign(z) * noise(x * 6 + seed, Math.sign(z) * 3) ** 2 * .035;
    y += x * z * twist + (x * x - .1) * cup + (noise(z * 5 + seed, x * 2) - .5) * .35;
    // the upper edges are rounded by a hundred winters
    if (edge && y > 0) y -= .16;
    x += Math.sin(z * 3 + seed) * bow;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  return g;
}

/** A trunk along y, thickness and height 1: knotty, tapered, not quite round, its head split by frost. */
function trunk(r: Rng): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(.92, 1.06, 1, 13, 9), p = g.getAttribute('position'), seed = r() * 90;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), k = .84 + .3 * noise(Math.cos(a) * 1.6 + seed, y * 5 + Math.sin(a) * 1.6);
    p.setXYZ(i, x * k + Math.sin(y * 4 + seed) * .22, y > .499 ? y - noise(x * 2 + seed, z * 2) * .05 : y, z * k + Math.cos(y * 3 + seed) * .22);
  }
  g.computeVertexNormals();
  return g;
}

function weathered(detail: THREE.DataTexture, kind: Kind): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial(), w = positionWorld;
  const old = varying(attribute('aOld', 'vec4')) as unknown as V4, local = varying((positionGeometry as unknown as V3).mul(attribute('aSize', 'vec3') as unknown as V3)) as unknown as V3;
  const across = (kind === 'log' ? local.x.add(local.z) : local.x.add(local.y)) as unknown as N, along = (kind === 'log' ? local.y : local.z) as unknown as N, seed = old.x as unknown as N;
  // the same noise, drawn out along the grain and bent around knots
  const sway = texture(detail, vec2(along.div(5).add(seed), across.div(3).add(seed))).r.sub(.5);
  const fibre = texture(detail, vec2(across.add(sway.mul(.09)).div(.62).add(seed.mul(3.1)), along.div(9).add(seed.mul(1.7)))) as unknown as V4;
  const coarse = texture(detail, vec2(across.add(sway.mul(.05)).div(2.4).add(seed.mul(1.3)), along.div(21).add(seed.mul(2.3)))) as unknown as V4;
  const patch = texture(detail, vec2(w.x, w.z.add(w.y)).div(6.3)) as unknown as V4;

  const silver = mix(vec3(.15, .142, .128), vec3(.36, .345, .31), fibre.g.mul(1.5).sub(.25)), brown = mix(vec3(.075, .053, .036), vec3(.21, .152, .1), fibre.g.mul(1.4).sub(.2));
  // sun and rain bleach what faces the sky; below and in patches it stays brown
  let tone = mix(brown, silver, saturate(normalWorld.y.mul(.6).add(patch.r.mul(1.1)).sub(.2))).mul(old.y) as unknown as V3;
  const crack = smoothstep(.335, .27, coarse.g).add(smoothstep(.33, .25, fibre.r).mul(.6)).min(1);
  tone = tone.mul(float(1).sub(crack.mul(.82))) as unknown as V3;
  const knot = size(vec2(across.sub(fract(seed.mul(7.3)).sub(.5).mul(.12)), fract(along.div(1.35).add(seed.mul(5.7))).sub(.5).mul(.62)) as unknown as V2);
  tone = tone.mul(mix(float(1), sin(knot.mul(420)).mul(.16).add(.5), smoothstep(.05, .022, knot))) as unknown as V3;

  if (kind === 'plank') {
    const deck = old.w as unknown as N, l = along.abs();
    // nails into the three beams, and the rust that has run from them
    const beam = max(smoothstep(.06, .05, l.sub(2.62).abs()), smoothstep(.06, .05, l)), row = size(vec2(across.abs().sub(.055), max(l.sub(2.62).abs().min(l), 0)) as unknown as V2);
    const nail = smoothstep(.013, .009, row), rust = smoothstep(.09, .01, row.add(fibre.g.sub(.5).mul(.05)));
    tone = mix(tone, vec3(.17, .07, .028), rust.mul(.6).mul(max(beam, .55)).mul(deck)) as unknown as V3;
    tone = mix(tone, vec3(.05, .026, .016), nail.mul(deck)) as unknown as V3;
    // earth the wheels carry onto it, thickest near the shores, and trodden into every joint
    const track = smoothstep(.62, .1, l.sub(.74).abs()), near = smoothstep(13, 0, old.z);
    const dirt = saturate(track.mul(.62).add(near.mul(.6)).add(patch.g.sub(.5).mul(2.1)).add(crack.mul(.3)).sub(.12)).mul(deck).mul(smoothstep(.2, .7, normalWorld.y));
    tone = mix(tone, mix(vec3(.15, .108, .068), vec3(.27, .2, .13), fibre.b.mul(.5).add(patch.b.mul(.5))), dirt.mul(.8)) as unknown as V3;
    // moss under the kerbs, where nobody drives
    const moss = smoothstep(2.5, 3.2, l.add(patch.r.sub(.5).mul(1.6))).mul(smoothstep(.42, .62, patch.g.add(fibre.g.sub(.5).mul(.4)))).mul(deck);
    tone = mix(tone, mix(vec3(.045, .06, .018), vec3(.13, .145, .045), fibre.b), moss.mul(.8)) as unknown as V3;
  }
  // a dark wet foot, a collar of algae at the waterline, grey lichen above
  const tide = w.y.add(patch.g.sub(.5).mul(.3)) as unknown as N;
  tone = mix(tone, vec3(.03, .042, .016), smoothstep(.42, .12, tide).mul(.88)) as unknown as V3;
  tone = mix(tone, vec3(.33, .34, .27), smoothstep(.62, .72, fibre.r.mul(.5).add(patch.r.mul(.6))).mul(smoothstep(.4, .8, tide)).mul(.45)) as unknown as V3;
  mat.colorNode = tone;
  return mat;
}

export class Bridge {
  readonly group = new THREE.Group();
  private readonly middle: { x: number; y: number; z: number };
  private readonly half: number;

  constructor({ loop, length, bridge: [from, to] }: Course, private readonly bed: (x: number, z: number) => number, detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World) {
    this.group.name = 'bridge';
    const r = mulberry32(2203), o = new THREE.Object3D(), parts: Record<Kind, Piece[][]> = { plank: Array.from({ length: KINDS }, () => []), log: Array.from({ length: KINDS }, () => []) };
    const at = (s: number) => {
      const u = s / length * loop.length, i = Math.floor(u), t = u - i, a = loop[i], b = loop[(i + 1) % loop.length], mix1 = (k: 'x' | 'y' | 'z' | 'tx' | 'tz' | 'half') => a[k] + (b[k] - a[k]) * t;
      return { x: mix1('x'), y: mix1('y'), z: mix1('z'), tx: mix1('tx'), tz: mix1('tz'), wide: mix1('half') + .35 };
    };
    this.middle = at((from + to) / 2);
    this.half = (to - from) / 2 + 6;
    /** A piece `l` metres right of the centre with its middle `up` over the deck; turned about its own axes in degrees. */
    const put = (kind: Kind, s: number, l: number, up: number, scale: [number, number, number], shade: number, turn: [x: number, y: number, z: number] = [0, 0, 0], deck = 0) => {
      const f = at(s), d = Math.PI / 180;
      o.position.set(f.x - f.tz * l, f.y + up, f.z + f.tx * l);
      o.rotation.set(turn[0] * d, Math.atan2(-f.tz, f.tx) + turn[1] * d, turn[2] * d, 'YXZ');
      o.scale.set(...scale);
      o.updateMatrix();
      parts[kind][Math.floor(r() * KINDS)].push({ matrix: o.matrix.clone(), scale: o.scale.clone(), old: [r() * 40, shade * (.78 + r() * .44), Math.min(s - from, to - s), deck] });
    };
    const solid = (s: number, l: number, up: number, [a, b, c]: [number, number, number]) => {
      const f = at(s);
      o.rotation.set(0, Math.atan2(-f.tz, f.tx), 0);
      world.createCollider(rapier.ColliderDesc.cuboid(a / 2, b / 2, c / 2).setTranslation(f.x - f.tz * l, f.y + up, f.z + f.tx * l).setRotation(o.quaternion));
    };
    const some = (amount: number) => (r() - .5) * 2 * amount;

    // the deck: planks as they came from the saw, gaps you can see the water through, now and then one is gone
    let gone = true;
    for (let s = from; s < to; ) {
      const wide = .15 + r() ** 1.4 * .17, w = 2 * at(s).wide, middle = s + wide / 2;
      if (!gone && r() < .055) gone = true;
      else {
        gone = false;
        if (r() < .07) { // broken: two halves that sag into the gap
          const cut = some(.3) * w, a = w / 2 + cut, b = w / 2 - cut;
          put('plank', middle, -w / 2 + a / 2, -.075, [wide, .055, a - .06], .85, [1.6, some(1.5), some(3)], 1);
          put('plank', middle, w / 2 - b / 2, -.065, [wide, .055, b - .05], .85, [-1.2, some(1.5), some(3)], 1);
        } else put('plank', middle, some(.13), -.045 + some(.009), [wide, .055 + r() * .02, w + some(.24)], r() < .1 ? 1.35 : 1, [some(.25), some(.9), some(2.6)], 1);
      }
      s += wide + .008 + r() ** 3 * .045;
    }
    // boards under the wheels, butted end to end, worn, some lost
    for (const side of [-1, 1]) for (const lane of [-.2, .02, .23]) for (let s = from + .1 + r() * .8; s < to - .8; ) {
      const long = Math.min(1.7 + r() * 2.6, to - s);
      if (r() > .16) put('plank', s + long / 2, side * LANE + lane + some(.02), .006 + some(.005), [.17 + r() * .05, .035, long], 1.12, [some(.25), 90 + some(.7), some(2)], 0);
      s += long + .02 + r() * .06;
    }
    // patches nailed across the worst places
    for (let i = 0; i < 9; i++) put('plank', from + 2 + r() * (to - from - 4), some(2.3), .022, [.16 + r() * .1, .03, .7 + r() * .9], r() < .4 ? 1.5 : 1.1, [0, (r() < .5 ? 0 : 90) + some(9), some(2)]);

    const bays = Math.round((to - from) / BAY), bay = (to - from) / bays;
    for (let i = 0; i <= bays; i++) {
      const s = from + i * bay, f = at(s);
      if (i < bays) {
        const m = s + bay / 2, w = at(m).wide;
        for (const l of [-w + .5, 0, w - .5]) put('log', m, l, -.22 + some(.02), [.13 + r() * .025, bay + .7, .13 + r() * .025], .75, [0, some(1), 90 + some(.5)]);
        for (const side of [-1, 1]) {
          // kerb logs of any length and thickness, lying as they settled
          const cut = .42 + r() * .16, q = .1 + r() * .035;
          for (const [a, b] of [[0, cut], [cut, 1]]) put('log', s + (a + b) / 2 * bay, side * (w - .15 + some(.035)), .1 + some(.018), [q + some(.015), (b - a) * bay * (.97 + r() * .07), q + some(.015)], .95, [0, some(1.4), 90 + some(1.1)]);
          solid(m, side * (w - .16), .13, [bay, KERB, KERB]);
        }
        // half a metre thick, so that nothing falls through it at speed; it reaches onto both shores
        const ends = (i ? 0 : .5) + (i < bays - 1 ? 0 : .5), shift = (i ? 0 : -.25) + (i < bays - 1 ? 0 : .25);
        solid(m + shift, 0, -.25, [bay + ends + .04, .5, 2 * w]);
      }
      put('log', s, some(.1), -.47, [.14 + r() * .03, 2 * f.wide + .7 + some(.25), .14 + r() * .03], .7, [90 + some(.7), some(2), 0]);
      for (const side of [-1, 1]) {
        const l = side * (f.wide + .04), low = bed(f.x - f.tz * l, f.z + f.tx * l) - f.y - .8, top = .22 + r() ** 1.5 * .85, q = .115 + r() * .05;
        put('log', s + some(.12), l, (top + low) / 2, [q, top - low, q], .85, [side * -(1 + r() * 4), some(20), some(4)]);
        if (r() < .3) put('log', s + .3, l + side * .06, (top + low) / 2 - .35, [q * .8, top - low, q * .8], .7, [side * -(3 + r() * 5), 0, some(6)]); // a newer prop beside a tired one
        solid(s, l, .2, [.28, .7, .28]);
      }
      // a brace from pile to pile
      if (i % 2) put('plank', s + .16, 0, -.85, [.16, .04, 2 * f.wide], .8, [some(1) > 0 ? 9 : -9, 0, 90]);
    }
    // sleepers on edge hold the earth back at both ends
    for (const s of [from - .06, to + .06]) for (const up of [-.2, -.47, -.74]) put('log', s, some(.15), up, [.14, 2 * at(s).wide + .9, .14], .75, [90 + some(.8), some(1), 0]);

    for (const kind of ['plank', 'log'] as const) {
      const wood = weathered(detail, kind);
      parts[kind].forEach((list, k) => {
        const g = (kind === 'plank' ? board : trunk)(r);
        g.setAttribute('aOld', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((q) => q.old)), 4));
        g.setAttribute('aSize', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap((q) => q.scale.toArray())), 3));
        const mesh = new THREE.InstancedMesh(g, wood, list.length);
        mesh.name = kind + k;
        list.forEach((q, i) => mesh.setMatrixAt(i, q.matrix));
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        this.group.add(mesh);
      });
    }
  }

  /** After the camera moved: nothing is drawn behind a hill. */
  update(eye: THREE.Vector3): void { this.group.visible = inSight(this.bed, eye, this.middle.x, this.middle.z, this.half, this.middle.y + 3); }
}
