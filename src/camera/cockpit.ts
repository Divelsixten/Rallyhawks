// The driver's eyes. The head hangs on springs in the car: it dives under braking, is pressed outwards in bends and
// sinks into landings, keeps the horizon calmer than the car does, and looks where the car is going.
import * as THREE from 'three/webgpu';
import { smoothDamp, type RigOutput, type SpringState1D } from './cameraRig';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const RAD = Math.PI / 180, spring = (): SpringState1D => ({ value: 0, vel: 0 });

/** How far the driver's own eyes have moved in the car (m, its coordinates) and how his head is turned (rad; + = right, up, to the right shoulder). */
export interface Neck { x: number; y: number; z: number; yaw: number; pitch: number; roll: number }
/** How much of his movement the picture takes part in: most of the way, so that his shoulders stay where they belong, but only some of the turning. */
const SHARE = { way: .8, yaw: .4, pitch: .55, roll: .5 };

export interface HeadInput {
  /** Acceleration of the car (m/s²): ahead and to the right. */
  ahead: number;
  right: number;
  speedKmh: number;
  /** From the nose to the way the car really goes (deg, + = right). */
  drift: number;
  yawRateDeg: number;
  /** Where the driver turns his head himself (rad, + = right / up). */
  free?: { yaw: number; pitch: number };
  /** He sits there and moves his head himself: then the eyes go with it. */
  neck?: Neck;
  rig: Pick<RigOutput, 'rigOffsetY' | 'pitchRad' | 'yawRad' | 'rollRad'>;
}

/** Where the head is in the car (m) and how it is turned (rad; yaw + = right, pitch + = up). */
export class Head {
  x = 0; y = 0; z = 0;
  yaw = 0; pitch = 0; roll = 0;
  private readonly s = { x: spring(), z: spring(), nod: spring(), look: spring() };

  reset(): void {
    for (const s of Object.values(this.s)) s.value = s.vel = 0;
  }

  step(dt: number, i: HeadInput): void {
    const { s } = this, { neck } = i, ahead = clamp(i.ahead, -14, 14), right = clamp(i.right, -14, 14);
    this.x = smoothDamp(s.x.value, -ahead * .0052, s.x, .13, dt);
    this.z = smoothDamp(s.z.value, -right * .0048, s.z, .15, dt);
    this.y = clamp(i.rig.rigOffsetY * .32, -.09, .05);
    const nod = smoothDamp(s.nod.value, ahead * .0034, s.nod, .14, dt);
    const awake = clamp((i.speedKmh - 12) / 28, 0, 1);
    const look = smoothDamp(s.look.value, clamp(i.drift * .55 + i.yawRateDeg * .15, -26, 26) * RAD * awake, s.look, .2, dt);
    if (neck) {
      this.x = neck.x * SHARE.way;
      this.z = neck.z * SHARE.way;
      this.y = neck.y * SHARE.way + this.y * .5;
      this.yaw = look * (1 - SHARE.yaw) + neck.yaw * SHARE.yaw + (i.free?.yaw ?? 0) + i.rig.yawRad * .6;
      this.pitch = neck.pitch * SHARE.pitch + (i.free?.pitch ?? 0) + i.rig.pitchRad * .5;
      this.roll = -neck.roll * SHARE.roll + i.rig.rollRad * .5;
      return;
    }
    this.yaw = look + (i.free?.yaw ?? 0) + i.rig.yawRad * .6;
    this.pitch = nod + (i.free?.pitch ?? 0) + i.rig.pitchRad * .5;
    this.roll = -right * .0016 + i.rig.rollRad * .5;
  }
}

/** The eyes look slightly down over the bonnet. */
const DOWN = -.045;
/** Seconds the head's tilt trails the car's. */
const CALM = .09;

export class Cockpit {
  readonly head = new Head();
  private readonly calm = new THREE.Quaternion();
  private readonly car = new THREE.Quaternion();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private settled = false;

  reset(): void {
    this.settled = false;
    this.head.reset();
  }

  /** `seat`: a node in the cabin at the driver's eyes, +x ahead and +z right. */
  place(dt: number, camera: THREE.PerspectiveCamera, seat: THREE.Object3D, input: HeadInput): void {
    const { head } = this;
    head.step(dt, input);
    seat.updateWorldMatrix(true, false);
    camera.position.set(head.x, head.y, head.z).applyMatrix4(seat.matrixWorld);
    seat.getWorldQuaternion(this.car).multiply(this.turn.setFromAxisAngle(camera.up.set(0, 1, 0), -Math.PI / 2)); // cameras look along -z
    if (this.settled) this.calm.slerp(this.car, 1 - Math.exp(-dt / CALM));
    else this.calm.copy(this.car);
    this.settled = true;
    // of the lag only pitch and roll are wanted: turning late would look the wrong way
    this.euler.setFromQuaternion(this.turn.copy(this.car).invert().multiply(this.calm));
    this.euler.set(this.euler.x + head.pitch + DOWN, -head.yaw, this.euler.z + head.roll);
    camera.quaternion.copy(this.car).multiply(this.turn.setFromEuler(this.euler));
  }
}
