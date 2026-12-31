// A car GLB from tools/blender/export_car_glb.py: one body mesh with the material slots
// as glTF materials, and four wheel nodes (wheel_fl/fr/rl/rr) with their origin at the
// wheel centre. Paint1/2/3 and Rim vertices are white; the livery colours them.
// Cars from tools/convert/car.mjs keep their own textures and have more that moves: each wheel hangs in a
// hub (hub_fl/...) that steers and rises with it, and there is a steering_wheel.
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CarData, Livery } from '../data';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { loadGlb } from '../data';
import { cm } from '../ue';
import { carMaterial } from '../look/materials';

export type WheelKey = 'fl' | 'fr' | 'rl' | 'rr';
export const WHEELS: WheelKey[] = ['fl', 'fr', 'rl', 'rr'];

export interface CarModel {
  root: THREE.Group;
  wheels: Record<WheelKey, THREE.Object3D>;
  wheelRadius: number;
  setLivery(l: Livery): void;
  /** Paint lerped toward `dirt` by `amount` 0..1 (the original's SetPaintGrime: damage and dust; rims stay clean). */
  setGrime(amount: number, dirt: string): void;
  /** `tug`: how the engine pulls at the steering wheel, -1..1. Front-wheel angle (rad, + = right) and each wheel's spin angle (rad) and suspension compression (m). */
  pose(steer: number, wheels: { angle: number; compression: number }[], tug?: number): void;
  /** Lean the body on its wheels (rad): roll + = to the right, pitch + = nose up. */
  lean(roll: number, pitch: number): void;
  /** The driver's eyes, if the car has a cabin (`eye_cm`: ahead, right, up). */
  seat: THREE.Object3D | null;
  /** Put something into the cabin, placed in the car's own coordinates. */
  board(o: THREE.Object3D): void;
  /** Seen from inside, the cabin is shaded by its roof. */
  setInside(on: boolean): void;
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
/** Turns of the steering wheel per turn of the front wheels. */
const STEERING_RATIO = 9;
/** What the driver has around him, and how much light the roof lets through to it. */
const CABIN = /^(salon_\d|carcass_inner|tubes|stickers)$/, SHADE = .62, SEATS = /^(salon_\d|things)$/;
/** Parts of a textured car that close its outline in the shadow maps; the rest would only cost triangles. */
const CASTS = /^(carcass_2108R|carcass_2|outer|wheels)$/;

export async function loadCarModel(car: CarData): Promise<CarModel> {
  const gltf = await loadGlb(loader, `assets/cars/${car.id}.glb`);
  const root = new THREE.Group();
  root.name = car.id;
  root.add(gltf.scene);

  const mats = new Map<string, THREE.MeshStandardNodeMaterial>();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const old = mesh.material as THREE.Material;
    const slot = old.name;
    if ((old as THREE.MeshStandardMaterial).map) {
      mesh.castShadow = CASTS.test(slot);
      mesh.receiveShadow = !old.transparent;
      return;
    }
    if (!mats.has(slot)) mats.set(slot, carMaterial(slot));
    mesh.material = mats.get(slot)!;
    old.dispose();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  });

  const wheels = {} as Record<WheelKey, THREE.Object3D>, hubs = {} as Record<WheelKey, THREE.Object3D>;
  for (const k of WHEELS) {
    const w = gltf.scene.getObjectByName(`wheel_${k}`);
    if (!w) throw new Error(`${car.id}.glb: no wheel_${k}`);
    w.rotation.order = 'YZX'; // steer about Y after spinning about the axle (Z)
    const hub = hubs[k] = gltf.scene.getObjectByName(`hub_${k}`) ?? w;
    hub.userData.restY = hub.position.y;
    wheels[k] = w;
  }
  const steeringWheel = gltf.scene.getObjectByName('steering_wheel'), lean = steeringWheel?.quaternion.clone(), roll = new THREE.Quaternion(), AXIS = new THREE.Vector3(1, 0, 0);

  // everything but the wheels leans, about a point low in the middle of the car
  const shell = new THREE.Group(), frame = hubs.fl.parent!, LOW = .3;
  shell.position.y = LOW;
  for (const o of [...frame.children]) if (!Object.values(hubs).includes(o)) {
    shell.add(o);
    o.position.y -= LOW;
  }
  frame.add(shell);
  const { eye_cm: eye } = car as unknown as { eye_cm?: number[] }, seat = eye ? new THREE.Object3D() : null;
  const cabin: THREE.MeshStandardMaterial[] = [];
  /** The driver's own seat would stand in front of the eyes: seen from inside its upper half is left out. */
  const seats: { geometry: THREE.BufferGeometry; whole: THREE.BufferAttribute; cut: THREE.BufferAttribute }[] = [];
  if (seat) {
    root.updateMatrixWorld(true);
    const p = new THREE.Vector3(), hides = (g: THREE.BufferGeometry, i: number, m: THREE.Matrix4) => {
      p.fromBufferAttribute(g.attributes.position, i).applyMatrix4(m);
      return Math.abs(p.z - eye![1] / 100) < .3 && p.x > -.6 && p.x < -.05 && p.y > .5 && p.y < 1.21;
    };
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh, whole = mesh.geometry?.index;
      if (!whole || !SEATS.test((mesh.material as THREE.Material).name)) return;
      const keep: number[] = [];
      for (let t = 0; t < whole.count; t += 3) {
        const tri = [whole.getX(t), whole.getX(t + 1), whole.getX(t + 2)];
        if (!tri.every((i) => hides(mesh.geometry, i, mesh.matrixWorld))) keep.push(...tri);
      }
      seats.push({ geometry: mesh.geometry, whole, cut: new THREE.Uint32BufferAttribute(keep, 1) });
    });
    seat.position.set(eye![0] / 100, eye![2] / 100 - LOW, eye![1] / 100);
    shell.add(seat);
    gltf.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m && CABIN.test(m.name) && !cabin.includes(m)) cabin.push(m); });
  }

  let livery = car.liveries[0];
  let grime = 0;
  let dirtHex = '';
  const dirtColor = new THREE.Color();
  // paint lerps toward the dirt in linear colour, as UE's FMath::Lerp on FLinearColor did
  const paint = (slot: string, hex: string) => mats.get(slot)?.color.set(hex).lerp(dirtColor, grime);
  const model: CarModel = {
    root,
    wheels,
    wheelRadius: cm(car.wheel_radius_cm),
    setLivery(l) {
      livery = l;
      paint('Paint1', l.paint1);
      paint('Paint2', l.paint2);
      paint('Paint3', l.paint3);
      mats.get('Rim')?.color.set(l.rim);
    },
    setGrime(amount, dirt) {
      amount = Math.min(Math.max(amount, 0), 1);
      if (Math.abs(amount - grime) < 0.002 && dirt === dirtHex) return;
      grime = amount;
      dirtHex = dirt;
      dirtColor.set(dirt);
      model.setLivery(livery);
    },
    seat,
    board(o) {
      o.position.y -= LOW;
      shell.add(o);
    },
    setInside(on) {
      for (const m of cabin) m.color.setScalar(on ? SHADE : 1);
      for (const s of seats) s.geometry.setIndex(on ? s.cut : s.whole);
    },
    lean(roll, pitch) { shell.rotation.set(roll, 0, pitch); },
    pose(steer, state, tug = 0) {
      WHEELS.forEach((k, i) => {
        const w = wheels[k], hub = hubs[k];
        w.rotation.z = -state[i].angle; // rolling forward (+X) turns the wheel about -Z
        hub.rotation.y = k[0] === 'f' ? -steer : 0;
        hub.position.y = hub.userData.restY + state[i].compression;
      });
      if (steeringWheel) steeringWheel.quaternion.copy(lean!).multiply(roll.setFromAxisAngle(AXIS, steer * STEERING_RATIO + tug * .12));
    },
  };
  if (livery) model.setLivery(livery);
  return model;
}
