// The driver: in the left-hand seat with both hands on the wheel. His arms follow it at every moment, his feet are at the
// pedals, and he is thrown about like the co-driver. From inside his helmet is left out: that is where the eyes are.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { loadGlb } from '../data';
import { Cutout } from './cutout';
import { Wobble } from './passenger';
import { inShapeOf, onShape } from './shape';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** His size against the model's 1.85 m, and where his hips are in the car (m). */
const SIZE = .84, HIPS = v(0, 0, 0);
/** The steering wheel: its middle, its tilt, and the middle of its rim. */
const WHEEL = { at: v(0, 0, 0), tilt: 0, rim: 0 };
onShape(({ hips, wheel }) => { HIPS.set(...hips); WHEEL.at.set(...wheel.at); WHEEL.tilt = wheel.tilt; WHEEL.rim = wheel.rim; });
/** So far the hands go with the wheel (rad); beyond, the rim slides through them. */
const HOLD = 1.45;
/** Back against the seat (rad), and how far the shoulders come forward to the wheel (model units). */
const RECLINE = -.05, FORWARD = .05;
/** The ankles in his own frame: +x to his left, y up, +z ahead. From the hips, model units. */
const ANKLE = v(.13, -.24, .76), TOES_UP = .55;
/** In the model at rest: which way the fingers point and which way the thumb side is, left hand. */
const FINGERS = v(0, -.98, .2).normalize(), THUMB = v(-.23, .198, .97).normalize();

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Where the elbow (or knee) is between `from` and `to`, bent towards `hint`. Limbs too short for the way are lengthened: returns by how much. */
export function bend(from: THREE.Vector3, to: THREE.Vector3, a: number, b: number, hint: THREE.Vector3, out: THREE.Vector3): number {
  const way = out.copy(to).sub(from), d = Math.max(way.length(), Math.abs(a - b) + 1e-4), longer = Math.max(1, d / ((a + b) * .999));
  const A = a * longer, B = b * longer, along = (A * A - B * B + d * d) / (2 * d), side = Math.sqrt(Math.max(0, A * A - along * along));
  way.normalize();
  const h = hint.clone().addScaledVector(way, -hint.dot(way)).normalize();
  way.multiplyScalar(along).addScaledVector(h, side).add(from);
  return longer;
}

/** The turn that takes one pair of directions into another. */
function turn(a: THREE.Vector3, b: THREE.Vector3, a2: THREE.Vector3, b2: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  const basis = (y: THREE.Vector3, z: THREE.Vector3) => {
    const x = y.clone().cross(z).normalize();
    return new THREE.Matrix4().makeBasis(x, y.clone().normalize(), x.clone().cross(y).normalize());
  };
  return out.setFromRotationMatrix(basis(a2, b2).multiply(basis(a, b).transpose()));
}

interface Limb {
  upper: THREE.Object3D; lower: THREE.Object3D; end: THREE.Object3D;
  a: number; b: number;
  /** At rest in his own frame: directions of both bones, the normal of the bend, and how the three bones are turned. */
  up: THREE.Vector3; low: THREE.Vector3; normal: THREE.Vector3;
  rest: [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion];
  lowerAt: THREE.Vector3; endAt: THREE.Vector3;
}

export class Driver {
  readonly root = new THREE.Group();
  private readonly nod = new Wobble();
  private readonly sway = new Wobble();
  private readonly helmet: THREE.Object3D;
  private readonly chest: THREE.Object3D;
  private readonly head: THREE.Object3D;
  private readonly rest = new Map<THREE.Object3D, THREE.Quaternion>();
  private readonly arms: { limb: Limb; side: 1 | -1; grip: THREE.Vector3 }[] = [];
  private readonly feet: { foot: THREE.Object3D; rest: THREE.Quaternion }[] = [];
  private readonly toHim = new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), -Math.PI / 2);
  private held = 0;
  /** Where he sits in the car, whatever the body does with him. */
  private readonly seat = new THREE.Vector3();
  private readonly collar: Cutout;

  /** `car`: he sits in another player's car and never moves. */
  static async load(car?: string): Promise<Driver> {
    const gltf = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/driver.glb');
    return car ? inShapeOf(car, () => new Driver(gltf.scene)) : new Driver(gltf.scene);
  }

  constructor(figure: THREE.Object3D) {
    const { root } = this, find = (name: string) => {
      const o = figure.getObjectByName(name);
      if (!o) throw new Error(`driver.glb: no ${name}`);
      return o;
    };
    root.name = 'driver';
    root.add(figure);
    figure.traverse((o) => {
      o.frustumCulled = false;
      o.receiveShadow = true;
      ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.color.setScalar(.62); // the roof's shade
    });
    this.helmet = find('helmet');
    // the collar would stand right under the eyes
    const suit = (find('driver') as THREE.Mesh).geometry, at = suit.attributes.position, neck = (i: number) => at.getY(i) > -.25 && Math.hypot(at.getX(i), at.getZ(i) + .03) < .15;
    this.collar = Cutout.of(suit).mark('collar', (a, b, c) => neck(a) && neck(b) && neck(c));
    this.chest = find('Chest');
    this.head = find('Head');
    const limb = (names: [string, string, string]): Limb => {
      const [upper, lower, end] = names.map(find), [m0, m1, m2] = [upper, lower, end].map((o) => this.inHim(o));
      const p = [m0, m1, m2].map((m) => new THREE.Vector3().setFromMatrixPosition(m)), q = [m0, m1, m2].map((m) => new THREE.Quaternion().setFromRotationMatrix(m));
      const up = p[1].clone().sub(p[0]), low = p[2].clone().sub(p[1]);
      return { upper, lower, end, a: up.length(), b: low.length(), normal: up.clone().cross(low).normalize(), up: up.normalize(), low: low.normalize(), rest: [q[0], q[1], q[2]], lowerAt: lower.position.clone(), endAt: end.position.clone() };
    };
    const legs = ([1, -1] as const).map((side) => ({ side, limb: limb([`Thigh${side > 0 ? 'L' : 'R'}`, `Shin${side > 0 ? 'L' : 'R'}`, `Foot${side > 0 ? 'L' : 'R'}`]) }));
    for (const side of [1, -1] as const) {
      const s = side > 0 ? 'L' : 'R', l = limb([`UpperArm${s}`, `ForeArm${s}`, `Hand${s}`]);
      const grip = new THREE.Vector3().setFromMatrixPosition(this.inHim(find(`Grip${s}`))).sub(new THREE.Vector3().setFromMatrixPosition(this.inHim(l.end)));
      this.arms.push({ limb: l, side, grip });
      l.normal.set(-1, 0, 0); // an elbow bends the forearm forwards
    }
    const hips = find('Hips'), middle = new THREE.Vector3().setFromMatrixPosition(this.inHim(legs[0].limb.upper)).setX(0);
    hips.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), RECLINE));
    for (const { limb: l } of this.arms) l.upper.position.add(v(0, 0, FORWARD).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(this.inHim(this.chest)).invert()));
    for (const o of [this.chest, this.head]) this.rest.set(o, o.quaternion.clone());
    for (const { side, limb: l } of legs) {
      l.normal.set(1, 0, 0); // and a knee the shin backwards
      const foot = new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), -TOES_UP).multiply(l.rest[2]);
      this.reach(l, ANKLE.clone().multiply(v(side, 1, 1)).add(middle), v(side * .12, 1, .25), foot);
      this.feet.push({ foot: l.end, rest: l.end.quaternion.clone() });
    }
    root.scale.setScalar(SIZE);
    root.rotation.y = Math.PI / 2; // he faces +z, the car +x
    root.position.copy(HIPS).sub(middle.clone().multiplyScalar(SIZE).applyQuaternion(root.quaternion));
    this.seat.copy(root.position);
    this.update(0, 0, 0, 0, 0, 0, false);
  }

  /** The bone in his own frame (model units). */
  private inHim(o: THREE.Object3D): THREE.Matrix4 {
    o.updateMatrix();
    const m = o.matrix.clone();
    for (let p = o.parent; p && p !== this.root; p = p.parent) { p.updateMatrix(); m.premultiply(p.matrix); }
    return m;
  }

  /** Put the end of a limb at `to`, turned as `as` (both in his own frame). */
  private reach(l: Limb, to: THREE.Vector3, hint: THREE.Vector3, as: THREE.Quaternion): void {
    const at = this.inHim(l.upper), from = new THREE.Vector3().setFromMatrixPosition(at), joint = new THREE.Vector3();
    const longer = bend(from, to, l.a, l.b, hint, joint);
    const up = joint.clone().sub(from).normalize(), low = to.clone().sub(joint).normalize(), normal = up.clone().cross(low);
    if (normal.lengthSq() < 1e-8) normal.copy(l.normal); else normal.normalize();
    const parent = new THREE.Quaternion().setFromRotationMatrix(this.inHim(l.upper.parent!));
    const q0 = turn(l.up, l.normal, up, normal, new THREE.Quaternion()).multiply(l.rest[0]), q1 = turn(l.low, l.normal, low, normal, new THREE.Quaternion()).multiply(l.rest[1]);
    l.upper.quaternion.copy(parent.invert()).multiply(q0);
    l.lower.quaternion.copy(q0).invert().multiply(q1);
    l.end.quaternion.copy(q1).invert().multiply(as);
    l.lower.position.copy(l.lowerAt).multiplyScalar(longer);
    l.end.position.copy(l.endAt).multiplyScalar(longer);
  }

  jolt(strength: number): void {
    this.nod.kick(2 * strength);
    this.sway.kick((Math.random() - .5) * 1.6 * strength);
  }

  /** `wheel`: how far the steering wheel is turned (rad, + = right). Acceleration of the car in m/s²: ahead and to the right. */
  update(dt: number, wheel: number, ahead: number, right: number, throttle: number, brake: number, inside: boolean): void {
    this.helmet.visible = !inside;
    this.collar.hide('collar', inside);
    const nod = this.nod.step(dt, -ahead * 2, .2), sway = this.sway.step(dt, -right * 1.8, .2), e = new THREE.Euler(), q = new THREE.Quaternion();
    this.chest.quaternion.copy(this.rest.get(this.chest)!).multiply(q.setFromEuler(e.set(nod * .3, 0, sway * .35)));
    this.head.quaternion.copy(this.rest.get(this.head)!).multiply(q.setFromEuler(e.set(nod * .8 - RECLINE, clamp(-wheel * .1, -.35, .35), sway * .8)));
    this.held = clamp(wheel, -HOLD, HOLD);
    for (const { limb, side, grip } of this.arms) {
      const { to, as } = this.hand(side, grip, limb);
      this.reach(limb, to, v(side * .55, -1, -.25), as);
    }
    this.feet.forEach(({ foot, rest }, i) => foot.quaternion.copy(rest).multiply(q.setFromAxisAngle(v(1, 0, 0), (i ? throttle : brake) * .22)));
  }

  /** Where the wrist has to be for the hand to hold the rim, and how the hand is turned. */
  private hand(side: 1 | -1, grip: THREE.Vector3, l: Limb): { to: THREE.Vector3; as: THREE.Quaternion } {
    const car = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), WHEEL.tilt).multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), this.held));
    const rim = v(0, .012, -side * WHEEL.rim).applyQuaternion(car).add(WHEEL.at);
    const his = (d: THREE.Vector3) => d.applyQuaternion(car).applyQuaternion(this.toHim);
    const t = turn(THUMB.clone().multiply(v(side, 1, 1)), FINGERS.clone().multiply(v(side, 1, 1)), his(v(0, 1, 0)), his(v(1, 0, 0)), new THREE.Quaternion());
    const to = rim.sub(this.seat).applyQuaternion(this.toHim).divideScalar(SIZE).sub(grip.clone().applyQuaternion(t));
    return { to, as: t.multiply(l.rest[2]) };
  }

  /** How far each hand is from the rim it should hold (m), for the tests. */
  get slip(): number[] {
    return this.arms.map(({ limb, side, grip }) => this.hand(side, grip, limb).to.distanceTo(new THREE.Vector3().setFromMatrixPosition(this.inHim(limb.end))) * SIZE);
  }
}
