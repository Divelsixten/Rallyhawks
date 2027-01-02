// The co-driver: sits in the right-hand seat with the route on a tablet, and is thrown about by the bends, the brakes and the landings.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { loadGlb } from '../data';
import { Tablet } from './tablet';
import type { Point } from '../world/routeMap';
import { onShape, type CarShape } from './shape';

/** His size against the model's 1.8 m, and his seat in the car (m). */
const SIZE = .74;
let SEAT: CarShape['seat'];
onShape((s) => { SEAT = s.seat; });
/** Where each limb points in his seat: +z ahead of him, +x to his left, y up. */
const POSE: [string, string, [number, number, number]][] = [
  ['Hips', 'Spine', [0, 1, -.16]],
  ['LeftUpLeg', 'LeftLeg', [.16, .06, 1]], ['LeftLeg', 'LeftFoot', [0, -1, .42]],
  ['RightUpLeg', 'RightLeg', [-.16, .06, 1]], ['RightLeg', 'RightFoot', [0, -1, .42]],
  ['LeftArm', 'LeftForeArm', [.35, -1, .45]], ['LeftForeArm', 'LeftHand', [-.3, .12, 1]],
  ['RightArm', 'RightForeArm', [-.35, -1, .45]], ['RightForeArm', 'RightHand', [.3, .12, 1]],
];

/** A weight on a spring, for the parts of him that lag behind the car. */
export class Wobble {
  value = 0;
  private speed = 0;
  step(dt: number, push: number, limit: number): number {
    for (let left = Math.min(dt, .1); left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.speed += (push - 130 * this.value - 9 * this.speed) * h;
      this.value += this.speed * h;
    }
    if (Math.abs(this.value) > limit) { this.value = Math.sign(this.value) * limit; this.speed *= -.3; }
    return this.value;
  }
  kick(speed: number): void { this.speed += speed; }
}

/** Turn of his head towards the driver when he looks across (rad). */
const ACROSS = .85;

/** What he does of his own accord: a look at the driver now and then, and blinking. */
export class Habits {
  /** 0 = on the road, 1 = at the driver. */
  look = 0;
  /** 1 = eyes open, 0 = shut. */
  open = 1;
  private nextLook = 4;
  private nextBlink = 2;
  private stare = 0;
  private blink = 9;
  constructor(private readonly random: () => number = Math.random) {}

  /** `met`: the driver looks at him, so he looks back. */
  step(dt: number, met = false): void {
    if (met) this.stare = Math.max(this.stare, .5);
    if ((this.nextLook -= dt) <= 0) {
      this.stare = 1 + this.random() * 1.4;
      this.nextLook = this.stare + 5 + this.random() * 8;
    }
    this.stare -= dt;
    this.look += ((this.stare > 0 ? 1 : 0) - this.look) * (1 - Math.exp(-dt * 7));
    this.blink += dt;
    if ((this.nextBlink -= dt) <= 0) {
      this.blink = 0;
      this.nextBlink = this.random() < .2 ? .3 : 1.8 + this.random() * 3.5; // sometimes twice in a row
    }
    this.open = Math.min(1, Math.abs(this.blink - .08) / .08);
  }
}

export class Passenger {
  readonly habits = new Habits();
  private readonly eyes: { bone: THREE.Object3D; axis: 'x' | 'y' | 'z'; size: number }[] = [];
  readonly root = new THREE.Group();
  private readonly nod = new Wobble();
  private readonly sway = new Wobble();
  private readonly bones: { bone: THREE.Object3D; rest: THREE.Quaternion; toHim: THREE.Quaternion; share: number }[] = [];
  private readonly turn = new THREE.Quaternion();
  private readonly q = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();

  static async load(route: readonly Point[]): Promise<Passenger> {
    const gltf = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/passenger.glb');
    return new Passenger(gltf.scene, new Tablet(route));
  }

  constructor(figure: THREE.Object3D, readonly tablet: Tablet) {
    const { root } = this, find = (name: string) => {
      let hit: THREE.Object3D | undefined;
      figure.traverse((o) => { if (new RegExp(`^(mixamorig:?)?${name}_`).test(o.name)) hit ??= o; });
      if (!hit) throw new Error(`passenger.glb: no ${name}`);
      return hit;
    };
    root.name = 'passenger';
    root.add(figure);
    figure.traverse((o) => { o.frustumCulled = false; o.receiveShadow = true; ((o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined)?.color.setScalar(.62); }); // the roof's shade
    root.updateMatrixWorld(true);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), world = new THREE.Quaternion(), up = new THREE.Quaternion();
    for (const [name, next, dir] of POSE) {
      const bone = find(name), child = find(next);
      b.setFromMatrixPosition(child.matrixWorld).sub(a.setFromMatrixPosition(bone.matrixWorld)).normalize();
      world.setFromUnitVectors(b, a.set(...dir).normalize()).multiply(bone.getWorldQuaternion(new THREE.Quaternion()));
      bone.quaternion.copy(bone.parent!.getWorldQuaternion(up).invert().multiply(world));
      bone.updateMatrixWorld(true);
    }
    for (const [name, share] of [['Spine1', .35], ['Head', 1]] as const) {
      const bone = find(name);
      this.bones.push({ bone, rest: bone.quaternion.clone(), toHim: bone.getWorldQuaternion(new THREE.Quaternion()), share });
    }
    for (const name of ['EYE_L', 'EYE_R']) {
      // shutting an eye flattens it along whichever of its axes points up
      const bone = find(name), e = bone.matrixWorld.elements, up = [e[1], e[5], e[9]].map(Math.abs), axis = (['x', 'y', 'z'] as const)[up.indexOf(Math.max(...up))];
      this.eyes.push({ bone, axis, size: bone.scale[axis] });
    }
    // set him down by his real outline: back against the seat, bottom on the cushion
    const hips = new THREE.Vector3().setFromMatrixPosition(find('Hips').matrixWorld);
    let back = Infinity, under = Infinity;
    figure.traverse((o) => {
      const skin = o as THREE.SkinnedMesh;
      if (!skin.isSkinnedMesh) return;
      skin.skeleton.update();
      for (let i = 0; i < skin.geometry.attributes.position.count; i++) {
        skin.getVertexPosition(i, a).applyMatrix4(skin.matrixWorld);
        if (Math.abs(a.x - hips.x) > .3) continue;
        if (a.y > hips.y + .1) back = Math.min(back, a.z);
        if (Math.abs(a.z - hips.z) < .2) under = Math.min(under, a.y);
      }
    });
    // the tablet rests in both hands, tilted up to his face and a little towards the driver
    const hands = b.setFromMatrixPosition(find('LeftHand').matrixWorld).add(a.setFromMatrixPosition(find('RightHand').matrixWorld)).multiplyScalar(.5);
    tablet.root.position.copy(hands).add(a.set(0, .1, .1));
    tablet.root.rotation.set(-.5, Math.PI - .3, 0, 'YXZ');
    tablet.root.scale.setScalar(1 / SIZE);
    root.add(tablet.root);
    root.scale.setScalar(SIZE);
    root.rotation.y = Math.PI / 2; // he faces +z, the car +x
    root.position.set(SEAT.back - back * SIZE, SEAT.top - under * SIZE, SEAT.z + hips.x * SIZE);
  }

  jolt(strength: number): void {
    this.nod.kick(3.2 * strength);
    this.sway.kick((Math.random() - .5) * 2.4 * strength);
  }

  /** Acceleration of the car (m/s²): ahead and to the right. */
  update(dt: number, ahead: number, right: number, met = false): void {
    const nod = this.nod.step(dt, -ahead * 3.4, .42), sway = this.sway.step(dt, -right * 3, .36);
    this.habits.step(dt, met);
    for (const { bone, axis, size } of this.eyes) bone.scale[axis] = size * Math.max(.06, this.habits.open);
    for (const { bone, rest, toHim, share } of this.bones) {
      // the same turn seen from the bone
      this.turn.setFromEuler(this.euler.set(nod, share === 1 ? this.habits.look * ACROSS : 0, sway));
      const t = this.q.identity().slerp(this.turn, share);
      bone.quaternion.copy(rest).multiply(toHim.clone().invert().multiply(t).multiply(toHim));
    }
  }
}
