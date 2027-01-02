// What is seen of another player's car: its model with plain materials, wheels that roll and steer, a driver, lamps and
// dents. Nothing of it can be opened or broken off, and further away what is inside is not drawn.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { bend, refine, type Dent } from '../car/dents';
import { Driver } from '../car/driver';
import { SteeringWheel } from '../car/steeringWheel';
import { SHAPES } from '../car/shape';
import { Slim } from '../car/slim';
import { loadGlb, type CarData } from '../data';
import { cm } from '../ue';
import type { CarState, Knock } from './wire';

const KEYS = ['fl', 'fr', 'rl', 'rr'] as const;
/** What can only be seen from close by, and how close (m). */
const SMALL = /salon|things|tubes|carcass_inner|engine|suspention|steering|needles|bulbs|driver/, NEAR = 35, FAR = 1400;
/** What the roof shades. */
const INSIDE = /^(salon_\d|things|tubes|carcass_inner)$/;
const BENDS = /^(carcass|outer|chrome|badges|stickers|glass|(inn|out)er_glass|lamp|lights|frontlights|rearlights)/;
/** Paint and what sticks on it, a millimetre above. Its triangles are no longer than this (m), or in a dent the large ones of the paint come through the sheets. */
const PAINT = /^(carcass_2108R|outer|stickers|badges)$/, EDGE = .07;
/** Most a wheel can go up and down in its arch (m). */
const UP = .12, DOWN = .14;

/** A soft round spot of light. */
let spot: THREE.Texture | null = null;
function glow(): THREE.Texture {
  if (spot) return spot;
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  c.width = c.height = 64;
  const fade = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, a] of [[0, 1], [.16, .85], [.34, .28], [.65, .06], [1, 0]]) fade.addColorStop(at, `rgba(255,255,255,${a})`);
  g.fillStyle = fade;
  g.fillRect(0, 0, 64, 64);
  return (spot = new THREE.CanvasTexture(c));
}

export class OtherCar {
  readonly root = new THREE.Group();
  private readonly hubs: THREE.Object3D[];
  private readonly wheels: THREE.Object3D[];
  private readonly rest: number[];
  private readonly small: THREE.Object3D[] = [];
  private readonly head: THREE.Mesh;
  private readonly tail: THREE.Mesh;
  private readonly skins: { mesh: THREE.Mesh; whole: Float32Array; facing: Float32Array; to: THREE.Matrix4; back: THREE.Matrix4; turn: THREE.Matrix3; home: THREE.Matrix3 }[] = [];
  private readonly radius: number;
  private seed = 0;
  /** Fewer triangles the further away it is, and always in its shadow: that lies in the world's maps, whose texels are four times this error. */
  private readonly slim: Slim;
  private readonly driver: Driver | null;
  private readonly steering: { wheel: THREE.Object3D; rest: THREE.Quaternion } | null;
  /** What he feels, worked out from the news about his car. */
  private readonly arms = new SteeringWheel();
  private readonly felt = { wheel: 0, ahead: 0, right: 0, speed: 0, look: { yaw: 0, pitch: 0 } };

  static async load(car: CarData): Promise<OtherCar> {
    const gltf = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), `assets/cars/${car.id}.glb`);
    const driver = await Driver.load(car.id).catch((e) => (console.warn('driver', e), null));
    return new OtherCar(car, gltf.scene, driver);
  }

  private constructor(car: CarData, body: THREE.Object3D, driver: Driver | null) {
    const { root } = this, shape = SHAPES[car.id];
    root.name = `other-${car.id}`;
    root.add(body);
    this.radius = cm(car.wheel_radius_cm);
    body.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const m = mesh.material as THREE.MeshStandardMaterial;
      // without a picture of the sky to mirror, bare metal would be black
      m.metalness = Math.min(m.metalness, .3);
      if (INSIDE.test(m.name)) m.color.multiplyScalar(.45);
      mesh.castShadow = /^(carcass_2108R|outer|wheels)$/.test(m.name);
      mesh.receiveShadow = !m.transparent;
      if (SMALL.test(m.name)) this.small.push(mesh);
    });
    this.driver = driver;
    const wheel = body.getObjectByName('steering_wheel');
    this.steering = wheel ? { wheel, rest: wheel.quaternion.clone() } : null;
    if (driver) { root.add(driver.root); this.small.push(driver.root); }
    const named = (n: string) => body.getObjectByName(n);
    this.wheels = KEYS.map((k) => named(`wheel_${k}`)!);
    this.hubs = KEYS.map((k, i) => named(`hub_${k}`) ?? this.wheels[i]);
    this.rest = this.hubs.map((h) => h.position.y);
    for (const w of this.wheels) w.rotation.order = 'YZX';
    const lamps = (names: readonly (keyof typeof shape.lamps)[], size: number, way: 1 | -1, colour: number) => {
      const at: number[] = [], uv: number[] = [], index: number[] = [];
      for (const n of names) {
        const p = shape.lamps[n], k = at.length / 3;
        if (!p) continue;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { at.push(p[0] + way * .06, p[1] + b * size, p[2] - way * a * size); uv.push((a + 1) / 2, (b + 1) / 2); }
        index.push(k, k + 1, k + 2, k, k + 2, k + 3);
      }
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)).setIndex(index);
      const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: colour, map: glow(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
      mesh.renderOrder = 6;
      root.add(mesh);
      return mesh;
    };
    this.head = lamps(['frontLeft', 'frontRight', 'extraLeftTop', 'extraRightTop'], .3, 1, 0xfff0d6);
    this.tail = lamps(['rearLeft', 'rearRight'], .24, -1, 0xff2210);
    root.updateMatrixWorld(true);
    const bent: THREE.Mesh[] = [];
    body.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh && BENDS.test((mesh.material as THREE.Material).name) && !this.wheels.some((w) => { let p: THREE.Object3D | null = mesh; while (p && p !== w) p = p.parent; return p === w; })) bent.push(mesh);
    });
    for (const mesh of bent) {
      if (PAINT.test((mesh.material as THREE.Material).name)) refine(mesh.geometry, mesh.matrixWorld.getMaxScaleOnAxis(), EDGE);
      loosen(mesh.geometry);
      this.skins.push({ mesh, whole: new Float32Array(0), facing: new Float32Array(0), to: mesh.matrixWorld.clone(), back: mesh.matrixWorld.clone().invert(), turn: new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld), home: new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld.clone().invert()) });
    }
    this.slim = new Slim(root, { errors: [.003, .012], shadow: .006 });
  }

  /** `ground`: height of the ground, which the wheels stand on. `dark`: 0 by day .. 1 at night. */
  update(state: CarState, at: THREE.Vector3, turned: THREE.Quaternion, rolled: readonly number[], eye: THREE.Vector3, ground: (x: number, z: number) => number, dark: number, dt = 0): void {
    const { root } = this, far = at.distanceTo(eye);
    root.visible = far < FAR;
    if (!root.visible) return;
    root.position.copy(at);
    root.quaternion.copy(turned);
    for (const o of this.small) o.visible = far < NEAR;
    this.hubs.forEach((h, i) => {
      if (i < 2) h.rotation.y = -state.steer;
      this.wheels[i].rotation.z = -rolled[i];
      P.set(h.position.x, this.rest[i], h.position.z).applyQuaternion(turned).add(at);
      h.position.y = this.rest[i] + Math.min(UP, Math.max(-DOWN, ground(P.x, P.z) + this.radius - P.y));
    });
    if (far < NEAR && dt > 0) this.drive(state, turned, dt);
    const shines = state.lights ? .5 + 2.5 * dark : 0, red = state.brake ? 2.4 : state.lights ? .5 : 0;
    this.head.visible = shines > 0;
    this.tail.visible = red > 0;
    (this.head.material as THREE.MeshBasicMaterial).color.set(0xfff0d6).multiplyScalar(shines);
    (this.tail.material as THREE.MeshBasicMaterial).color.set(0xff2210).multiplyScalar(red);
  }

  /** He steers, shifts and looks into the bends as the one in the player's own car does. */
  private drive(state: CarState, turned: THREE.Quaternion, dt: number): void {
    const { felt, driver, steering } = this, ease = 1 - Math.exp(-dt * 12), f = P.set(1, 0, 0).applyQuaternion(turned), speed = state.vx * f.x + state.vz * f.z;
    felt.wheel = this.arms.step(dt, state.steer);
    felt.ahead += (Math.min(12, Math.max(-12, (speed - felt.speed) / dt)) - felt.ahead) * ease * .4;
    felt.speed = speed;
    felt.right += (-speed * state.wy - felt.right) * ease;
    felt.look.yaw = Math.abs(speed) > 3 ? Math.min(.7, Math.max(-.7, felt.wheel * .18 - state.wy * .3)) : 0;
    if (steering) steering.wheel.quaternion.copy(steering.rest).multiply(ROLL.setFromAxisAngle(AXLE, felt.wheel));
    driver?.update(dt, { wheel: felt.wheel, ahead: felt.ahead, right: felt.right, throttle: state.throttle, brake: state.brake ? .7 : 0, gear: state.gear, handbrake: state.handbrake, inside: false, look: felt.look });
  }

  /** It was hit there: its metal goes where that of its own driver went. */
  knock(k: Knock): void {
    if (k.depth <= 0) return;
    const d: Dent = { at: new THREE.Vector3(...k.at), dir: new THREE.Vector3(...k.dir), depth: k.depth, wide: k.wide, seed: this.seed += 7.3 }, reach = (k.wide + .06) * 1.35 + .45, E = .01;
    for (const s of this.skins) {
      const g = s.mesh.geometry;
      if (!s.whole.length) this.keep(s);
      const pos = g.attributes.position as THREE.BufferAttribute, nor = g.attributes.normal as THREE.BufferAttribute;
      let moved = false;
      for (let i = 0; i < pos.count; i++) {
        P.fromBufferAttribute(pos, i).applyMatrix4(s.to);
        if (Math.abs(P.x - d.at.x) > reach || Math.abs(P.y - d.at.y) > reach || Math.abs(P.z - d.at.z) > reach) continue;
        const o = bend([d], P.x, P.y, P.z), x = o.x, y = o.y, z = o.z;
        if (Math.hypot(x, y, z) < 1e-4) continue;
        moved = true;
        // the surface turns with the metal: two short steps along it are bent as well
        N.fromBufferAttribute(nor, i).applyMatrix3(s.turn).normalize();
        A.set(Math.abs(N.y) < .9 ? 0 : 1, Math.abs(N.y) < .9 ? 1 : 0, 0).cross(N).normalize();
        B.crossVectors(N, A);
        for (const t of [A, B]) { const q = bend([d], P.x + t.x * E, P.y + t.y * E, P.z + t.z * E); t.multiplyScalar(E).add(V.set(q.x - x, q.y - y, q.z - z)); }
        N.crossVectors(A, B).applyMatrix3(s.home).normalize();
        nor.setXYZ(i, N.x, N.y, N.z);
        P.x += x; P.y += y; P.z += z;
        P.applyMatrix4(s.back);
        pos.setXYZ(i, P.x, P.y, P.z);
      }
      if (!moved) continue;
      pos.needsUpdate = nor.needsUpdate = true;
      this.slim.changed(pos);
    }
  }

  /** As it is before the first hit. */
  private keep(s: (typeof this.skins)[number]): void {
    s.whole = (s.mesh.geometry.attributes.position.array as Float32Array).slice();
    s.facing = (s.mesh.geometry.attributes.normal.array as Float32Array).slice();
  }

  repair(): void {
    for (const s of this.skins) if (s.whole.length) for (const [name, from] of [['position', s.whole], ['normal', s.facing]] as const) {
      const a = s.mesh.geometry.attributes[name] as THREE.BufferAttribute;
      (a.array as Float32Array).set(from);
      a.needsUpdate = true;
      this.slim.changed(a);
    }
  }

  dispose(): void {
    this.slim.dispose();
    this.root.removeFromParent();
    this.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      const m = mesh.material as THREE.MeshStandardMaterial;
      for (const map of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap]) if (map && map !== spot) map.dispose();
      m.dispose();
    });
  }
}

const ROLL = new THREE.Quaternion(), AXLE = new THREE.Vector3(1, 0, 0);
const P = new THREE.Vector3(), N = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3(), V = new THREE.Vector3();

/**
 * The file packs corners into whole numbers, which cannot hold what is bent outwards. This has to happen before the car is
 * drawn for the first time: WebGPU goes on reading a mesh in the format it had then, and would make a heap of splinters of it.
 */
export function loosen(g: THREE.BufferGeometry): void {
  for (const name of ['position', 'normal']) {
    const from = g.attributes[name], to = new Float32Array(3 * from.count);
    for (let i = 0; i < from.count; i++) V.fromBufferAttribute(from, i).toArray(to, 3 * i);
    g.setAttribute(name, new THREE.BufferAttribute(to, 3));
  }
}
