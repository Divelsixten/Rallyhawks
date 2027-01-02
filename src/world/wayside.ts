// The lines that lead through the open steppe: old fences, snow screens and a wooden power line that follow the road.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { cameraPosition, float, length, positionWorld, saturate } from 'three/tsl';
import type { Vehicle } from '../sim/vehicle';
import { PathIndex, type Course, type CourseData } from './course';
import { Fences } from './fences';
import { Mesher, PLASTER, TIN, WOOD, type Rgb } from './mesher';
import { mulberry32 } from './relief';
import { villageMaterial } from './villageLook';

const GAP = 9; // stations between two poles: 36 m
const TOP = 7.3, ARM = 1.05; // m: height of the crossbar, reach to the outer wire
const WIRES = [-ARM, -.42, .42, ARM];
const X = new THREE.Vector3(1, 0, 0);

/** How far the crossbar of each kind of pole has turned (rad), and which insulators are gone. */
const WORN: { roll: number; gone: number[]; brace?: boolean }[] = [{ roll: .015, gone: [] }, { roll: -.11, gone: [2] }, { roll: .06, gone: [0], brace: true }];

/**
 * The strut that props some of them: a point on it, how far it goes up and down from there, and how it leans towards the
 * pole. On level ground it enters the earth 2.9 m down; the rest is for slopes that fall away under it.
 */
export const BRACE = { at: [0, 2.6, 1.35] as [number, number, number], up: 2.9, down: 5.6, tilt: -.46 };

/** A larch pole, grey and crooked after fifty years, bound to a concrete stub with rusty wire. Crossbar along z. */
function pole(kind: number): THREE.BufferGeometry {
  const r = mulberry32(911 + kind * 7), m = new Mesher(r), { roll, gone, brace } = WORN[kind], old = (): Rgb => { const k = .27 + r() * .14; return [k, k * .99, k * .97]; };
  const timber = (from: number, to: number, r0: number, r1: number, crook: number) => {
    const sides = 9, rings = 6, seed = r() * 40, tint = old(), a = r() * 6.28;
    const at = (j: number, k: number): [[number, number, number], [number, number, number], [number, number]] => {
      const t = j / rings, y = from + (to - from) * t, w = k / sides * Math.PI * 2, q = (r0 + (r1 - r0) * t) * (1 + .07 * Math.sin(k * 2.4 + a)), bow = crook * Math.sin(t * 3.1 + .2) ;
      return [[bow * Math.cos(a) + Math.cos(w) * q, y, bow * Math.sin(a) + Math.sin(w) * q], [Math.cos(w), 0, Math.sin(w)], [y, w * q]];
    };
    for (let j = 0; j < rings; j++) for (let k = 0; k < sides; k++) {
      const c = [at(j, k), at(j + 1, k), at(j + 1, k + 1), at(j, k + 1)];
      m.quad(c[0][0], c[1][0], c[2][0], c[3][0], [c[0][2], c[1][2], c[2][2], c[3][2]], WOOD, tint, seed, [c[0][1], c[1][1], c[2][1], c[3][1]]);
    }
    // rotten away at the top, higher on one side
    for (let k = 0; k < sides; k++) { const [p] = at(rings, k), [q] = at(rings, k + 1), o: [number, number, number] = [0, to + .09, 0]; m.quad(o, q, p, o, [[0, 0], [.1, 0], [.1, .1], [0, 0]], WOOD, [.2, .19, .18]); }
  };
  timber(-.4, 8.1, .14, .085, .07);
  m.at(.21, 0, 0, 0, () => m.box(0, .5, 0, .17, 2.7, .19, PLASTER, [.36, .35, .32], 'y', 'b'), 0, .02);
  const rust: Rgb = [.3, .22, .17];
  for (const y of [1, 1.07, 1.52, 1.6]) m.at(.06, y, 0, 0, () => m.box(0, 0, 0, .36, .022, .33, TIN, rust), (r() - .5) * .07, (r() - .5) * .07);
  if (brace) m.at(...BRACE.at, 0, () => timber(-BRACE.down, BRACE.up, .11, .075, .03), BRACE.tilt);
  m.at(.11, TOP - .12, 0, 0, () => {
    m.box(0, 0, 0, .1, .12, 2 * ARM + .24, WOOD, old(), 'z');
    m.at(-.01, -.35, .36, 0, () => m.box(0, 0, 0, .035, .95, .035, TIN, rust, 'y'), .85);
    if (kind !== 1) m.at(-.01, -.35, -.36, 0, () => m.box(0, 0, 0, .035, .95, .035, TIN, rust, 'y'), -.85); // on one kind the strut has fallen off, and the bar hangs
    WIRES.forEach((z, i) => {
      m.box(0, .1, z, .018, .12, .018, TIN, rust, 'y');
      if (!gone.includes(i)) m.at(0, .16, z, 0, () => m.log(-.05, .06, 0, 0, .042, PLASTER, [.5, .56, .5], 7), 0, Math.PI / 2);
    });
  }, roll);
  return m.build()[0];
}

/** Fence panels are drawn in parts of this many metres of road, up to FAR from the camera. */
const PART = 340, FAR = 330;

export class Wayside {
  readonly group: THREE.Group;
  readonly fences: Fences;

  constructor(course: Course, lines: Pick<CourseData, 'wires' | 'fences'>, height: Height, roads: PathIndex[], detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World, railed: (s: number, side: number) => boolean = () => false) {
    this.group = powerLine(course, lines.wires, height, roads, detail, rapier, world);
    this.fences = new Fences(detail);
    const r = mulberry32(8123), grey: Rgb = [1, 1, 1], main = new PathIndex([course.loop], true);
    for (const [from, to, side, kind] of lines.fences) {
      let last: [number, number] | null = null, gap = 0;
      for (let s = from; s < to; s += .25) {
        const at = s / course.length * course.loop.length, k = Math.floor(at), a = course.loop[k % course.loop.length], b = course.loop[(k + 1) % course.loop.length], t = at - k;
        // on the crown of the earth bank, a little uneven
        const out = side * (a.half + (b.half - a.half) * t + 4.5 + Math.sin(s * .11) * .25), tx = a.tx + (b.tx - a.tx) * t, tz = a.tz + (b.tz - a.tz) * t;
        const p: [number, number] = [a.x + (b.x - a.x) * t - tz * out, a.z + (b.z - a.z) * t + tx * out];
        if (last && Math.hypot(p[0] - last[0], p[1] - last[1]) < (kind === 'snow' ? 2.15 : 2)) continue;
        const own = main.nearest(...p), clear = own.dist - own.half > 3.6 && roads.every((road) => { const n = road.nearest(...p); return n.dist - n.half > 2.6; }) && height(...p) > 1
          // a guard rail needs no fence behind it
          && !railed(s - 5, side) && !railed(s + 5, side);
        // here and there a stretch has fallen down
        if (gap > 0) gap--;
        else if (r() < .012) gap = 1 + Math.floor(r() * 4);
        else if (last && clear) this.fences.add(kind, last, p, height, grey, r, ` ${Math.floor(s / PART)}`);
        last = clear ? p : null;
      }
    }
    this.group.add(...this.fences.meshes());
  }

  update(camera: THREE.Vector3): void { this.fences.hide(camera, FAR); }
  /** Before the physics step: fences in the car's way give in. */
  collide(car: Vehicle, dt: number): void { this.fences.update(car, dt); }
}

type Height = (x: number, z: number) => number;
function powerLine(course: Course, wires: CourseData['wires'], height: Height, roads: PathIndex[], detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World): THREE.Group {
  const group = new THREE.Group(), r = mulberry32(5519), o = new THREE.Object3D(), poles: [number, THREE.Matrix4][] = [], line: number[] = [];
  group.name = 'wayside';
  const a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3(), turn = new THREE.Quaternion();
  /** Where wire `i` hangs on a pole of some kind: its bar may have turned. */
  const hold = (v: THREE.Vector3, i: number, [kind, m]: [number, THREE.Matrix4]) => v.set(0, .2, WIRES[i]).applyAxisAngle(X, WORN[kind].roll).add(p.set(.11, TOP - .12, 0)).applyMatrix4(m);
  const strand = (at: (t: number, v: THREE.Vector3) => THREE.Vector3) => { for (let k = 0; k < 10; k++) line.push(...at(k / 10, p).toArray(), ...at((k + 1) / 10, q).toArray()); };
  for (const [from, to, side] of wires) {
    let last: [number, THREE.Matrix4] | null = null;
    for (let i = 0; i < course.loop.length; i += GAP) {
      const s = course.loop[i];
      if (s.s < from || s.s > to) continue;
      const out = side * (s.half + (s.s > course.village[0] && s.s < course.village[1] ? 1.5 : 6.5)), x = s.x - s.tz * out, z = s.z + s.tx * out;
      if (roads.some((road) => { const n = road.nearest(x, z); return n.dist - n.half < 1.2; })) continue;
      const far = r() < .22 ? .3 : .13, kind = r() < .5 ? 0 : r() < .5 ? 1 : 2; // most lean a little, some a lot
      o.position.set(x, height(x, z), z);
      o.rotation.set((r() - .5) * far, Math.atan2(-s.tz, s.tx), (r() - .5) * far, 'YXZ');
      o.updateMatrix();
      const here: [number, THREE.Matrix4] = [kind, o.matrix.clone()];
      poles.push(here);
      // they lean, and so does what one runs into
      const mid = a.set(0, 4, 0).applyMatrix4(o.matrix);
      world.createCollider(rapier.ColliderDesc.cylinder(4, .16).setTranslation(mid.x, mid.y, mid.z).setRotation(o.quaternion));
      if (WORN[kind].brace) {
        const at = a.set(0, (BRACE.up - BRACE.down) / 2, 0).applyAxisAngle(X, BRACE.tilt).add(p.set(...BRACE.at)).applyMatrix4(o.matrix);
        world.createCollider(rapier.ColliderDesc.cylinder((BRACE.up + BRACE.down) / 2, .11).setTranslation(at.x, at.y, at.z).setRotation(turn.setFromAxisAngle(X, BRACE.tilt).premultiply(o.quaternion)));
      }
      if (last) for (let w = 0; w < WIRES.length; w++) {
        hold(a, w, last);
        hold(b, w, here);
        const sag = 1 + r() * 1.3, torn = r();
        if (torn < .07) {
          // torn: its end hangs down to the ground
          const fall = a.y - height(a.x, a.z);
          strand((t, v) => { v.lerpVectors(a, b, .16 * Math.sqrt(t) + .03 * t); v.y = a.y - fall * t * t * .35 - fall * t * .64; return v; });
        } else strand((t, v) => { v.lerpVectors(a, b, t); v.y -= sag * 4 * t * (1 - t); return v; });
      }
      last = here;
    }
  }
  const wood = villageMaterial(detail, false, true);
  WORN.forEach((_, kind) => {
    const own = poles.filter((q) => q[0] === kind), mesh = new THREE.InstancedMesh(pole(kind), wood, Math.max(1, own.length));
    mesh.name = 'poles';
    mesh.count = own.length;
    own.forEach(([, m], i) => mesh.setMatrixAt(i, m));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  });
  // a line is never thinner than a pixel, so it fades instead
  const thread = new THREE.LineBasicNodeMaterial({ color: '#2a2622', transparent: true, depthWrite: false });
  thread.opacityNode = saturate(float(16).div(length(positionWorld.sub(cameraPosition)))).mul(.85);
  const wire = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(line, 3)), thread);
  wire.name = 'wires';
  group.add(wire);
  return group;
}
