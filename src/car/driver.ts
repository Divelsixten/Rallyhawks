// The driver: in the left-hand seat, each hand where it is needed (grips.ts), his feet on the pedals, his back, neck and
// head giving way one after the other (posture.ts). Nothing of it is a recorded movement: where hands and feet have to be
// is known at every moment, and arms and legs follow. From inside his helmet is left out: that is where the eyes are.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { loadGlb } from '../data';
import { Cutout } from './cutout';
import { Hands, type Grip } from './grips';
import { atRest, type Throws } from './levers';
import { Posture } from './posture';
import { tailor, woven } from './sleeves';
import { inShapeOf, onShape, SHAPE, type Controls, type Handle, type Lever, type Pedal } from './shape';

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** His size, how far he leans back (rad), and where his hips are in the car (m): shape.ts. */
let SIZE = 1, RECLINE = 0, FORWARD = 0, ROOM = 1, LEGS = 1;
const HIPS = v(0, 0, 0);
/** The steering wheel: its middle, its tilt, the core of its rim and the rim's thickness. */
const WHEEL = { at: v(0, 0, 0), tilt: 0, rim: 0, thick: 0 };
onShape(({ hips, wheel, build }) => { HIPS.set(...hips); SIZE = build.size; RECLINE = build.lean; FORWARD = build.forward; ROOM = build.room; LEGS = build.legs; WHEEL.at.set(...wheel.at); WHEEL.tilt = wheel.tilt; WHEEL.rim = wheel.rim; WHEEL.thick = wheel.thick; });
/** They hold it just above the spokes (rad from the horizontal), the thumbs resting on those. */
const ABOVE = .36;
/** From here up (his own coordinates, 0 = the eyes) his trunk is not drawn in his own view. */
const BREAST = -.52;
/**
 * How the fist is rolled round the rim (rad): at 0 the palm lies on the outside of the ring, + brings the wrist to its back, - to
 * the driver's side. It follows the forearm between these, so that the wrist stays straight when a hand comes up over the wheel.
 */
const ROLL = .25, ROLLS = [-1.15, .4] as const;
/** The rim runs a little aslant through the fist, as the forearm comes from below (rad), and the fist reaches this far over it (model units). */
const ASLANT = .15, OVER = .005;
/** Around the rim the fist is shaped to it: nothing of the glove within the rim, unchanged from here on (m). */
const FIST = .036;
/** In the model at rest: which way the fingers point and which way the thumb side is, left hand. */
const FINGERS = v(0, -.98, .2).normalize(), THUMB = v(-.23, .198, .97).normalize();

/** Around the ring from its outside (rad) the palm ends and the fingers begin; open, they curl round a ring this much wider (m). */
const KNUCKLES = .9, WIDER = .03;

/** Where the right elbow goes at a lever: behind him, a little out. */
const LEVER_ELBOW = v(-.45, -.45, -1);

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Where an elbow hangs: out to the side, and below a hand that is up on the wheel. `up`: how far that has gone up with it (rad). */
const elbowOf = (side: 1 | -1, up: number) => v(side * (1 - .45 * clamp(up / .6, 0, 1)), -.3 - .7 * clamp(up / .6, 0, 1), -.25);
/** `p`, a place on a lever, once that is moved by `by` (rad). */
const moved = (l: Lever, p: readonly [number, number, number], by: number) => v(p[0] - l.pivot[0], p[1] - l.pivot[1], 0).applyAxisAngle(v(0, 0, 1), by).add(v(l.pivot[0], l.pivot[1], p[2]));
const smooth = (x: number) => x * x * (3 - 2 * x);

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

/** Where a wrist has to be and how the hand is turned, in his own frame. */
interface Hold { to: THREE.Vector3; as: THREE.Quaternion }
interface Arm { limb: Limb; side: 1 | -1; grip: THREE.Vector3; hand: Grip; /** Where it is now, and where it was when it let go. */ now: Hold; start: Hold; way: number; shoulder: THREE.Vector3; open: number }
interface Leg { limb: Limb; side: 1 | -1; /** From the ankle to the ball of the foot, at rest. */ ball: THREE.Vector3; /** From the heel to there. */ sole: number; rest: THREE.Quaternion }

/** What he feels and does, once a frame. Accelerations in m/s², ahead and to the right; the wheel in rad, + = right. */
export interface Driving {
  wheel: number; ahead: number; right: number; throttle: number; brake: number; gear: number; handbrake: boolean; inside: boolean;
  /** Where he wants to look (rad, + = right / up). */
  look: { yaw: number; pitch: number };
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
  private readonly size = SIZE;
  private readonly lean = RECLINE;
  /** For his left elbow, in his own frame. */
  private readonly room = ROOM / SIZE;
  private readonly wheel = { ...WHEEL, at: WHEEL.at.clone() };
  private readonly controls: Controls = SHAPE.controls;
  readonly root = new THREE.Group();
  readonly hands: Hands;
  private readonly posture: Posture;
  private readonly helmet: THREE.Object3D;
  private readonly back: THREE.Object3D;
  private readonly chest: THREE.Object3D;
  private readonly head: THREE.Object3D;
  /** At rest: how a bone is turned, and how the one is that it hangs on, in his own frame (the model's bones do not face the way he does). */
  private readonly rest = new Map<THREE.Object3D, { own: THREE.Quaternion; on: THREE.Quaternion }>();
  private readonly arms: Arm[] = [];
  private readonly legs: Leg[] = [];
  private readonly toHim = new THREE.Quaternion().setFromAxisAngle(v(0, 1, 0), -Math.PI / 2);
  /** Where he sits in the car, whatever the body does with him. */
  private readonly seat = new THREE.Vector3();
  private readonly collar: Cutout;
  private readonly suit: THREE.SkinnedMesh;
  /** How far he has moved the levers and pedals (rad). */
  readonly moves: Throws = atRest();
  /** The right foot: 0 = on the throttle, 1 = on the brake; the left one: 1 = on the clutch. */
  private readonly feet = { brake: 0, clutch: 0, pressed: 0, handbrake: 0, throttle: 0, stop: 0 };
  /** How far his eyes are from where they are at rest: in the car's coordinates (m), and how his head is turned (rad; yaw + = right, pitch + = up, roll + = to the right shoulder). */
  readonly eyes = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };
  private readonly eyesAt = new THREE.Vector3();

  /** `car`: he sits in another player's car. */
  static async load(car?: string): Promise<Driver> {
    const gltf = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/driver.glb');
    return car ? inShapeOf(car, () => new Driver(gltf.scene, Math.random, false)) : new Driver(gltf.scene);
  }

  /** `fine`: with the sleeves that are looked at from half a metre. */
  constructor(figure: THREE.Object3D, random: () => number = Math.random, fine = true) {
    const { root } = this, find = (name: string) => {
      const o = figure.getObjectByName(name);
      if (!o) throw new Error(`driver.glb: no ${name}`);
      return o;
    };
    this.hands = new Hands(random);
    this.posture = new Posture(random);
    root.name = 'driver';
    root.add(figure);
    figure.traverse((o) => {
      o.frustumCulled = false;
      o.receiveShadow = true;
      ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.color.setScalar(.62); // the roof's shade
    });
    this.helmet = find('helmet');
    // collar and chest stand right under the eyes: when he leans into a bend they would cut into the view. Only his arms stay
    const body = this.suit = find('driver') as THREE.SkinnedMesh, arm = body.skeleton.bones.map((b) => /Arm|Hand/.test(b.name)), hand = body.skeleton.bones.map((b) => /Hand/.test(b.name));
    const share = (joints: number[], weights: number[]) => joints.reduce((s, j, k) => s + (arm[j] ? weights[k] : 0), 0), gone = (y: number, arms: number) => y >= BREAST && arms < .9;
    // the folds of the overall are in its picture, which was made for these tangents
    body.geometry.computeTangents();
    const lid = fine ? tailor(body, share, (j) => hand[j], gone) : Infinity;
    if (fine && (body.material as THREE.MeshStandardMaterial).map) body.material = woven(body.material as THREE.MeshStandardMaterial);
    const suit = body.geometry, { position: at, skinIndex: bone, skinWeight: weight } = suit.attributes, corner = [0, 1, 2, 3];
    const near = (i: number) => gone(at.getY(i), share(corner.map((k) => bone.getComponent(i, k)), corner.map((k) => weight.getComponent(i, k))));
    this.collar = Cutout.of(suit).mark('collar', (a, b, c, t) => t < lid && near(a) && near(b) && near(c)).mark('lid', (_a, _b, _c, t) => t >= lid);
    if (LEGS !== 1) this.lengthen(LEGS);
    this.back = find('Spine');
    this.chest = find('Chest');
    this.head = find('Head');
    const limb = (names: [string, string, string]): Limb => {
      const [upper, lower, end] = names.map(find), [m0, m1, m2] = [upper, lower, end].map((o) => this.inHim(o));
      const p = [m0, m1, m2].map((m) => new THREE.Vector3().setFromMatrixPosition(m)), q = [m0, m1, m2].map((m) => new THREE.Quaternion().setFromRotationMatrix(m));
      const up = p[1].clone().sub(p[0]), low = p[2].clone().sub(p[1]);
      return { upper, lower, end, a: up.length(), b: low.length(), normal: up.clone().cross(low).normalize(), up: up.normalize(), low: low.normalize(), rest: [q[0], q[1], q[2]], lowerAt: lower.position.clone(), endAt: end.position.clone() };
    };
    for (const side of [1, -1] as const) {
      const s = side > 0 ? 'L' : 'R', l = limb([`Thigh${s}`, `Shin${s}`, `Foot${s}`]);
      l.normal.set(1, 0, 0); // a knee bends the shin backwards
      this.legs.push({ limb: l, side, ...this.sole(l.end), rest: l.rest[2] });
    }
    const still = (): Hold => ({ to: v(0, 0, 0), as: new THREE.Quaternion() });
    for (const side of [1, -1] as const) {
      const s = side > 0 ? 'L' : 'R', l = limb([`UpperArm${s}`, `ForeArm${s}`, `Hand${s}`]);
      const grip = new THREE.Vector3().setFromMatrixPosition(this.inHim(find(`Grip${s}`))).sub(new THREE.Vector3().setFromMatrixPosition(this.inHim(l.end)));
      l.normal.set(-1, 0, 0); // an elbow bends the forearm forwards
      this.arms.push({ limb: l, side, grip, hand: side > 0 ? this.hands.left : this.hands.right, now: still(), start: still(), way: 1, shoulder: v(0, 0, 0), open: 0 });
    }
    const hips = find('Hips'), middle = new THREE.Vector3().setFromMatrixPosition(this.inHim(this.legs[0].limb.upper)).setX(0);
    hips.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), this.lean));
    for (const a of this.arms) a.shoulder.copy(a.limb.upper.position.add(v(0, 0, FORWARD).applyQuaternion(this.fromHim(this.chest))));
    for (const o of [this.back, this.chest, this.head]) this.rest.set(o, { own: o.quaternion.clone(), on: this.fromHim(o.parent!).invert() });
    root.scale.setScalar(this.size);
    root.rotation.y = Math.PI / 2; // he faces +z, the car +x
    root.position.copy(HIPS).sub(middle.clone().multiplyScalar(this.size).applyQuaternion(root.quaternion));
    this.seat.copy(root.position);
    // the gloves are laid round the rim with both hands at their usual height
    const { left, right } = this.hands, at0 = [left.angle, right.angle];
    left.angle = right.angle = 0;
    this.still();
    this.close(this.suit);
    [left.angle, right.angle] = at0;
    this.still();
    this.eyesAt.copy(this.eye());
    Object.assign(this.eyes, { x: 0, y: 0, z: 0 });
  }

  /** As he sits while nothing happens. */
  private still(): void { this.update(0, { wheel: 0, ahead: 0, right: 0, throttle: 0, brake: 0, gear: 1, handbrake: false, inside: false, look: { yaw: 0, pitch: 0 } }); }

  /** Longer legs: thighs and shins are stretched along their bones, the feet keep their size. */
  private lengthen(by: number): void {
    const { suit } = this, { bones, boneInverses: inverse } = suit.skeleton, g = suit.geometry, { position: old, skinIndex: joint, skinWeight: weight } = g.attributes, more = by - 1;
    const at = new Float32Array(3 * old.count), p = new THREE.Vector3(), q = new THREE.Vector3(), into = suit.bindMatrix.clone(), out = suit.bindMatrixInverse.clone();
    for (let i = 0; i < old.count; i++) p.fromBufferAttribute(old, i).toArray(at, 3 * i);
    for (const s of ['L', 'R']) {
      const k = ['Thigh', 'Shin', 'Foot'].map((n) => bones.findIndex((b) => b.name === n + s)), own = k.map((i) => inverse[i].clone()), back = own.map((m) => m.clone().invert());
      const along = [0, 1].map((n) => bones[k[n + 1]].position.clone().multiplyScalar(more)), long = along.map((a) => a.length() / more);
      const shift = [v(0, 0, 0), along[0].clone().transformDirection(back[0]).multiplyScalar(along[0].length() * back[0].getMaxScaleOnAxis())];
      shift.push(shift[1].clone().add(along[1].clone().transformDirection(back[1]).multiplyScalar(along[1].length() * back[1].getMaxScaleOnAxis())));
      for (let i = 0; i < old.count; i++) {
        q.set(0, 0, 0);
        let any = 0;
        for (let c = 0; c < 4; c++) {
          const n = k.indexOf(joint.getComponent(i, c)), w = weight.getComponent(i, c);
          if (n < 0 || !w) continue;
          any += w;
          q.addScaledVector(shift[n], w);
          if (n > 1) continue;
          const share = clamp(p.fromBufferAttribute(old, i).applyMatrix4(into).applyMatrix4(own[n]).dot(along[n]) / (long[n] * long[n] * more), -.2, 1.2);
          q.addScaledVector(shift[n + 1].clone().sub(shift[n]), share * w);
        }
        if (any) p.fromBufferAttribute(old, i).applyMatrix4(into).add(q).applyMatrix4(out).toArray(at, 3 * i);
      }
      k.forEach((i, n) => inverse[i].multiply(new THREE.Matrix4().makeTranslation(-shift[n].x, -shift[n].y, -shift[n].z)));
      for (let n = 1; n < 3; n++) bones[k[n]].position.multiplyScalar(by);
    }
    g.setAttribute('position', new THREE.BufferAttribute(at, 3));
  }

  /** The sole of the foot as the model stands: from the ankle to its ball, and how long it is from there to the heel. */
  private sole(foot: THREE.Object3D): { ball: THREE.Vector3; sole: number } {
    const { suit } = this, { skinIndex: joint, skinWeight: weight } = suit.geometry.attributes, k = suit.skeleton.bones.indexOf(foot as THREE.Bone), box = new THREE.Box3(), p = new THREE.Vector3();
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < joint.count; i++) if (joint.getX(i) === k && weight.getX(i) > .9) box.expandByPoint(suit.getVertexPosition(i, p).applyMatrix4(suit.matrixWorld));
    const ankle = new THREE.Vector3().setFromMatrixPosition(foot.matrixWorld), long = box.max.z - box.min.z;
    return { ball: v((box.min.x + box.max.x) / 2, box.min.y, box.min.z + .7 * long).sub(ankle), sole: .62 * long };
  }

  /** Lays the gloves round the rim: what of them would be inside it is pushed out, and the rest of the fist makes room. Then how they open. */
  private close(suit: THREE.SkinnedMesh): void {
    const g = suit.geometry, old = g.attributes.position, joint = g.attributes.skinIndex, weight = g.attributes.skinWeight, at = new Float32Array(3 * old.count), p = new THREE.Vector3(), { wheel } = this;
    for (let i = 0; i < old.count; i++) p.fromBufferAttribute(old, i).toArray(at, 3 * i);
    this.root.updateMatrixWorld(true);
    suit.updateMatrixWorld(true);
    // from the model at rest to the wheel lying flat: x along its axis
    const flat = new THREE.Matrix4().compose(wheel.at, new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), wheel.tilt), v(1, 1, 1)).invert();
    const open = this.arms.map(({ limb, side }) => {
      const wide = new Float32Array(3 * old.count), bone = suit.skeleton.bones.indexOf(limb.end as THREE.Bone), go = flat.clone().multiply(limb.end.matrixWorld).multiply(suit.skeleton.boneInverses[bone]).multiply(suit.bindMatrix), back = go.clone().invert();
      for (let i = 0; i < old.count; i++) {
        if (joint.getX(i) !== bone || weight.getX(i) < .99) continue;
        p.fromArray(at, 3 * i).applyMatrix4(go);
        let out = Math.hypot(p.y, p.z), a = out - wheel.rim;
        const d = Math.hypot(a, p.x);
        if (d < FIST) {
          const k = (wheel.thick + .0008 + d * (FIST - wheel.thick - .0008) / FIST) / Math.max(d, 1e-5), far = (wheel.rim + a * k) / out;
          p.set(p.x * k, p.y * far, p.z * far).applyMatrix4(back).toArray(at, 3 * i);
          p.fromArray(at, 3 * i).applyMatrix4(go);
          out = Math.hypot(p.y, p.z); a = out - wheel.rim;
        }
        // the fingers run from the palm, outside the ring, over its far side and back to him. Open, they lie on a wider ring
        const thumb = smooth(clamp((Math.atan2(p.y, -side * p.z) - ABOVE - .2) / .16, 0, 1)), r = Math.hypot(a, p.x);
        let round = Math.atan2(p.x, a);
        if (round < -1.9) round += 2 * Math.PI;
        const bent = round - KNUCKLES;
        if (bent <= 0 || thumb >= 1) continue;
        const wider = r + WIDER, to = KNUCKLES + bent * (.028 / (.028 + WIDER)), a2 = wider * Math.cos(to) - WIDER * Math.cos(KNUCKLES), x2 = wider * Math.sin(to) - WIDER * Math.sin(KNUCKLES);
        const na = a + (a2 - a) * (1 - thumb), nx = p.x + (x2 - p.x) * (1 - thumb), far = (wheel.rim + na) / out;
        p.set(nx, p.y * far, p.z * far).applyMatrix4(back);
        for (let c = 0; c < 3; c++) wide[3 * i + c] = p.getComponent(c) - at[3 * i + c];
      }
      return new THREE.BufferAttribute(wide, 3);
    });
    g.setAttribute('position', new THREE.BufferAttribute(at, 3));
    g.morphAttributes.position = open;
    g.morphTargetsRelative = true;
    suit.updateMorphTargets();
  }

  /** The bone in his own frame (model units). */
  private inHim(o: THREE.Object3D): THREE.Matrix4 {
    o.updateMatrix();
    const m = o.matrix.clone();
    for (let p = o.parent; p && p !== this.root; p = p.parent) { p.updateMatrix(); m.premultiply(p.matrix); }
    return m;
  }

  /** From his own frame into that of a bone. */
  private fromHim(o: THREE.Object3D): THREE.Quaternion { return new THREE.Quaternion().setFromRotationMatrix(this.inHim(o)).invert(); }

  /** From the car into his own frame. */
  private his(p: THREE.Vector3): THREE.Vector3 { return p.sub(this.seat).applyQuaternion(this.toHim).divideScalar(this.size); }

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

  jolt(strength: number): void { this.posture.jolt(strength); }

  /** Between his eyes, in the car's coordinates. */
  private eye(): THREE.Vector3 {
    const head = this.inHim(this.head), { own, on } = this.rest.get(this.head)!, q = new THREE.Quaternion().setFromRotationMatrix(head).multiply(on.clone().multiply(own).invert());
    return v(0, .12, .1).applyQuaternion(q).add(new THREE.Vector3().setFromMatrixPosition(head)).multiplyScalar(this.size).applyQuaternion(this.root.quaternion).add(this.seat);
  }

  update(dt: number, d: Driving): void {
    const { posture, hands, feet, moves, controls } = this, { right } = hands;
    this.helmet.visible = !d.inside;
    this.collar.hide('collar', d.inside);
    this.collar.hide('lid', !d.inside);
    hands.step(dt, d.wheel, d.gear, d.handbrake);
    if (dt > 0) {
      posture.step(dt, {
        ahead: d.ahead, right: d.right, wheel: d.wheel, look: d.look, gear: right.place === 'gear' ? 1 : 0, handbrake: right.place === 'handbrake' ? 1 : 0,
        watched: d.inside, effort: clamp((Math.abs(d.right) + Math.abs(d.ahead)) / 12, 0, 1),
      });
      const go = (x: number, to: number, pace: number) => x + clamp(to - x, -dt * pace, dt * pace);
      feet.brake = go(feet.brake, d.brake > .04 ? 1 : d.throttle > .04 ? 0 : feet.brake, 7);
      feet.throttle = go(feet.throttle, feet.brake < .2 ? d.throttle : 0, 7);
      feet.stop = go(feet.stop, feet.brake > .8 ? d.brake : 0, 7);
      feet.clutch = go(feet.clutch, right.place === 'gear' ? 1 : 0, 7);
      feet.pressed = go(feet.pressed, feet.clutch > .7 && right.place === 'gear' ? 1 : 0, 9);
      feet.handbrake = go(feet.handbrake, right.place === 'handbrake' && right.way >= 1 ? 1 : 0, 9);
    }
    moves.gas = controls.gas.throw * feet.throttle;
    moves.brake = controls.brake.throw * feet.stop;
    moves.clutch = controls.clutch.throw * feet.pressed;
    moves.handbrake = controls.handbrake.throw * smooth(feet.handbrake);
    const push = hands.shifted < .26 ? Math.sin(Math.PI * hands.shifted / .26) : 0;
    moves.gear = controls.gear.throw * push * hands.shiftWay;

    const e = new THREE.Euler(), q = new THREE.Quaternion();
    for (const [o, t] of [[this.back, posture.back], [this.chest, posture.chest], [this.head, posture.head]] as const) {
      const { own, on } = this.rest.get(o)!;
      o.quaternion.copy(on).invert().multiply(q.setFromEuler(e.set(t.pitch - (o === this.head ? this.lean : 0), t.yaw, t.roll))).multiply(on).multiply(own);
    }
    const chest = this.fromHim(this.chest);
    this.arms.forEach((a, i) => {
      const s = posture.shoulders[i], { hand } = a;
      a.limb.upper.position.copy(a.shoulder).add(v(0, s.up, s.ahead).applyQuaternion(chest));
      const shoulder = new THREE.Vector3().setFromMatrixPosition(this.inHim(a.limb.upper)), hold = hand.place === 'rim' ? this.onRim(a, hand.angle, shoulder) : this.onLever(a, controls[hand.place], moves[hand.place], shoulder);
      if (hand.way < a.way) { a.start.to.copy(a.now.to); a.start.as.copy(a.now.as); }
      a.way = hand.way;
      let open = hand.place === 'gear' ? .55 : hand.slip * .3;
      if (hand.way < 1) {
        // off quickly, and slower towards where it takes hold, in a bow that keeps clear of rim and levers
        const k = smooth(1 - (1 - hand.way) ** 1.5), bow = Math.sin(Math.PI * k), far = a.start.to.distanceTo(hold.to);
        hold.to.lerpVectors(a.start.to, hold.to, k).add(v(0, .02 + .05 * far, -.05 - .08 * far).multiplyScalar(bow));
        hold.as.slerpQuaternions(a.start.as, hold.as, k);
        open = Math.max(open * k, Math.min(1, bow * 1.5));
      }
      a.now.to.copy(hold.to);
      a.now.as.copy(hold.as);
      a.open += (open - a.open) * (dt > 0 ? 1 - Math.exp(-dt * 30) : 1);
      if (this.suit.morphTargetInfluences) this.suit.morphTargetInfluences[i] = a.open;
      this.reach(a.limb, hold.to, hand.place === 'rim' ? this.elbow(a.limb, a.side, hand.up, shoulder, hold.to) : LEVER_ELBOW, hold.as);
    });
    for (const leg of this.legs) this.step(leg);

    const eye = this.eye().sub(this.eyesAt), t = posture, { eyes } = this;
    eyes.x = eye.x; eyes.y = eye.y; eyes.z = eye.z;
    eyes.yaw = -(t.back.yaw + t.chest.yaw + t.head.yaw);
    eyes.pitch = -(t.back.pitch + t.chest.pitch + t.head.pitch);
    eyes.roll = t.back.roll + t.chest.roll + t.head.roll;
  }

  /** The heel stands on the floor, the ball of the foot on its pedal; on the way from one to the other it is lifted a little. */
  private step({ limb: l, side, ball, sole, rest }: Leg): void {
    const { controls: c, moves, feet } = this, pad = (p: Pedal, by: number) => moved(p, p.pad, by), k = smooth(side > 0 ? feet.clutch : feet.brake);
    const from = side > 0 ? v(...c.rest) : pad(c.gas, moves.gas), at = from.lerp(side > 0 ? pad(c.clutch, moves.clutch) : pad(c.brake, moves.brake), k);
    at.x -= .035 * Math.sin(Math.PI * k);
    const to = this.his(at), up = Math.asin(clamp((to.y - (c.floor - this.seat.y) / this.size) / sole, .1, .85));
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-up, side * .08, 0, 'YXZ'));
    to.sub(ball.clone().applyQuaternion(q));
    this.reach(l, to, v(side * .2, 1, .25), q.multiply(rest));
  }

  /** Which way an elbow hangs: as it likes, but the left one not through the door. */
  private elbow(l: Limb, side: 1 | -1, up: number, shoulder: THREE.Vector3, wrist: THREE.Vector3): THREE.Vector3 {
    const free = elbowOf(side, up), at = v(0, 0, 0);
    bend(shoulder, wrist, l.a, l.b, free, at);
    if (side < 0 || at.x <= this.room) return free;
    const tucked = v(-.6, -1, -.25), hint = v(0, 0, 0);
    let lo = 0, hi = 1;
    for (let k = 0; k < 6; k++) {
      const t = (lo + hi) / 2;
      bend(shoulder, wrist, l.a, l.b, hint.lerpVectors(free, tucked, t), at);
      if (at.x > this.room) lo = t; else hi = t;
    }
    return hint.lerpVectors(free, tucked, hi);
  }

  /** The hand on the rim, `angle` from its usual height (rad, + = the way the wheel turns to the right). */
  private onRim({ side, grip, limb: l }: Arm, angle: number, shoulder: THREE.Vector3): Hold {
    const { wheel } = this, car = new THREE.Quaternion().setFromAxisAngle(v(0, 0, 1), wheel.tilt).multiply(new THREE.Quaternion().setFromAxisAngle(v(1, 0, 0), angle + side * ABOVE));
    const rim = v(0, 0, -side * wheel.rim).applyQuaternion(car).add(wheel.at);
    const his = (d: THREE.Vector3) => d.applyQuaternion(car).applyQuaternion(this.toHim);
    const thumb = THUMB.clone().multiply(v(side, 1, 1)), fingers = FINGERS.clone().multiply(v(side, 1, 1)), along = his(v(0, 1, 0)), ahead = his(v(1, 0, 0)), inwards = his(v(0, 0, side));
    const hold = this.his(rim), elbow = v(0, 0, 0), to = v(0, 0, 0), t = new THREE.Quaternion();
    const roll = (r: number) => {
      const over = ahead.clone().multiplyScalar(Math.cos(r)).addScaledVector(inwards, Math.sin(r)), c = Math.cos(ASLANT), s = Math.sin(ASLANT);
      turn(thumb, fingers, along.clone().multiplyScalar(c).addScaledVector(over, -s), over.clone().multiplyScalar(c).addScaledVector(along, s), t);
      to.copy(hold).addScaledVector(over, OVER).sub(grip.clone().applyQuaternion(t));
    };
    let r = ROLL;
    roll(r);
    for (let k = 0; k < 4; k++) {
      bend(shoulder, to, l.a, l.b, this.elbow(l, side, side * angle, shoulder, to), elbow);
      const arm = to.clone().sub(elbow);
      r += (clamp(Math.atan2(arm.dot(inwards), arm.dot(ahead)), ...ROLLS) - r) * .7;
      roll(r);
    }
    return { to, as: t.multiply(l.rest[2]) };
  }

  /** The hand on a lever that is moved by `by` (rad): the thumb along it, the wrist as straight as that allows. */
  private onLever({ side, grip, limb: l }: Arm, lever: Handle, by: number, shoulder: THREE.Vector3): Hold {
    const hold = this.his(moved(lever, lever.grip, by)), along = v(...lever.along).applyAxisAngle(v(0, 0, 1), by).applyQuaternion(this.toHim), thumb = THUMB.clone().multiply(v(side, 1, 1)), fingers = FINGERS.clone().multiply(v(side, 1, 1));
    const to = hold.clone(), elbow = v(0, 0, 0), t = new THREE.Quaternion();
    for (let k = 0; k < 4; k++) {
      bend(shoulder, to, l.a, l.b, LEVER_ELBOW, elbow);
      const arm = to.clone().sub(elbow);
      turn(thumb, fingers, along, arm.addScaledVector(along, -arm.dot(along)).normalize(), t);
      to.copy(hold).sub(grip.clone().applyQuaternion(t));
    }
    return { to, as: t.multiply(l.rest[2]) };
  }

  /** How far each hand that holds the rim is from where it should be (m), for the tests. */
  get slip(): number[] {
    return this.arms.filter((a) => a.hand.holds).map((a) => a.now.to.distanceTo(new THREE.Vector3().setFromMatrixPosition(this.inHim(a.limb.end))) * this.size);
  }
}
