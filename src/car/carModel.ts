// A car GLB from tools/blender/export_car_glb.py: one body mesh with the material slots
// as glTF materials, and four wheel nodes (wheel_fl/fr/rl/rr) with their origin at the
// wheel centre. Paint1/2/3 and Rim vertices are white; the livery colours them.
// Cars from tools/convert/car.mjs keep their own textures and have more that moves: each wheel hangs in a
// hub (hub_fl/...) that steers and rises with it, and there is a steering_wheel.
import { SteeringWheel } from './steeringWheel';
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CAR_LAYER } from '../look/shadows';
import type { CarData, Livery } from '../data';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { loadGlb } from '../data';
import { cm } from '../ue';
import { carMaterial } from '../look/materials';
import { mulberry32 } from '../world/relief';
import { dressCabin, loadCabinDetail } from './cabin';
import { dirtU, dirty, place } from './dirt';
import { EngineBay } from './engineBay';
import { Glazing } from './glazing';
import { Panels } from './panels';
import { RainDrops } from './rainDrops';
import { DropCards, glassOf } from './rainGlass';
import { dirtyGlass, scratchedGlass } from './windscreen';
import { rubber, stand, type Tyres } from './tyres';
import type { Bent } from '../game/wheelDamage';
import { Cutout } from './cutout';
import { Levers } from './levers';
import { setShape, SHAPE } from './shape';
import { Dents, refine } from './dents';
import { Cables } from './cables';
import { Switches } from './switches';
import { Jets, WiperArms } from './wipers';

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
  pose(dt: number, steer: number, wheels: { angle: number; compression: number }[], tug?: number, tyres?: Tyres, bent?: Bent[]): void;
  /** Lean the body on its wheels (rad): roll + = to the right, pitch + = nose up. */
  lean(roll: number, pitch: number): void;
  /** Writes the way from the world into the body as it is seen, lifted and leaning, in the car's metres. */
  toBody(to: THREE.Matrix4): THREE.Matrix4;
  /** The driver's eyes, if the car has a cabin (`eye_cm`: ahead, right, up). */
  seat: THREE.Object3D | null;
  wipers: WiperArms | null;
  jets: Jets | null;
  switches: Switches | null;
  cables: Cables | null;
  levers: Levers | null;
  /** Rain on its windows. */
  rain: { drops: RainDrops; cards: DropCards } | null;
  /** Put something into the cabin, placed in the car's own coordinates. */
  board(o: THREE.Object3D): void;
  /** The body's metal, if this car can be dented. */
  dents: Dents | null;
  /** Its windows and lamp glasses, if they can break. */
  glazing: Glazing | null;
  /** Doors, hatch and bonnet, if they can open, and what runs under the bonnet. */
  panels: Panels | null;
  engine: EngineBay | null;
  /** Seen from inside, the cabin is shaded by its roof. */
  setInside(on: boolean): void;
  /** How far the steering wheel is turned (rad, + = right). */
  wheelTurn: number;
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** What the driver has around him (cabin.ts), and what else is shaded by the roof. */
const SHADED = /^stickers$/, SHADE = .85, SEATS = /^(salon_\d|things)$/, CABIN = /^(salon_\d|things|tubes|carcass_inner)$/;
/** Parts the road throws its dirt on. */
const OUTSIDE = /^(carcass_2108R|carcass_2|outer|chrome|badges|stickers|lights|frontlights|rearlights|wheels)$/;
/** Parts with large flat triangles, which are split so that they can bend. */
const PANELS = /^(carcass_2108R|outer|glass)$/, TRIM = /^(stickers|chrome|badges)$/;
/** What may be stuck to a window and goes with it. */
const DECALS = /^(stickers|outer|salon_2)$/;
/** What lies inside the bent metal and gives way with it. */
const BEHIND = /^(glass|(inn|out)er_glass_\w+|lamp_bulbs|carcass_inner|salon_1|things|engine|suspention|tubes)$/;
/** Parts of a textured car that close its outline in the shadow maps; the rest would only cost triangles. */
const CASTS = /^(chrome|carcass_2108R|carcass_2|outer|wheels|salon_[23]|tubes)$/;

function lower(scene: THREE.Object3D, { part, from, to, by }: NonNullable<typeof SHAPE.lower>): void {
  const box = new THREE.Box3(new THREE.Vector3(...from), new THREE.Vector3(...to)), v = new THREE.Vector3();
  const mesh = scene.getObjectByName(`body${part}`) as THREE.Mesh | undefined;
  if (!mesh) return;
  mesh.updateWorldMatrix(true, false);
  const back = mesh.matrixWorld.clone().invert(), at = mesh.geometry.attributes.position;
  for (let i = 0; i < at.count; i++) {
    if (!box.containsPoint(v.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld))) continue;
    v.y -= by;
    v.applyMatrix4(back);
    at.setXYZ(i, v.x, v.y, v.z);
  }
}

export async function loadCarModel(car: CarData): Promise<CarModel> {
  const [gltf, detail] = await Promise.all([loadGlb(loader, `assets/cars/${car.id}.glb`), loadCabinDetail().catch((e) => (console.warn('cabin detail', e), null))]);
  setShape(car.id); // nothing may be waited for from here on: another car could come in between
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
      if (mesh.castShadow) mesh.layers.set(CAR_LAYER);
      mesh.receiveShadow = !old.transparent;
      return;
    }
    if (!mats.has(slot)) mats.set(slot, carMaterial(slot));
    mesh.material = mats.get(slot)!;
    old.dispose();
    mesh.castShadow = true;
    mesh.layers.set(CAR_LAYER);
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
  root.updateMatrixWorld(true);
  if (SHAPE.lower) lower(gltf.scene, SHAPE.lower);
  const shelled = !!gltf.scene.getObjectByName('hub_fl'), dents = shelled ? new Dents() : null;
  if (shelled) gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh, slot = m.isMesh && /^body/.test(m.name) ? (m.material as THREE.Material).name : '';
    // a sheet that stays stiff behind a bent grille would come out through it
    if (PANELS.test(slot) || TRIM.test(slot)) refine(m.geometry, m.matrixWorld.getMaxScaleOnAxis(), slot === 'carcass_2108R' ? SHAPE.sheet.edge : .085);
  });
  const radius = cm(car.wheel_radius_cm), axles = [hubs.fl, hubs.rl].map((h) => root.worldToLocal(h.getWorldPosition(new THREE.Vector3())).x) as [number, number], coats = new Map<string, THREE.Material>();
  gltf.scene.traverse((o) => {
    const mesh = o as THREE.Mesh, old = mesh.material as THREE.MeshStandardMaterial | undefined;
    if (!mesh.isMesh || !old?.map || old.transparent || !OUTSIDE.test(old.name)) return;
    const i = WHEELS.findIndex((k) => { for (let p: THREE.Object3D | null = mesh; p; p = p.parent) if (p === wheels[k]) return true; return false; });
    place(mesh, i < 0 ? root : wheels[WHEELS[i]]);
    if (i < 0) dents?.add(mesh, root, true, 0);
    const key = `${old.name}${i}`;
    if (!coats.has(key)) {
      const coat = dirty(old, axles, radius, dirtU.tyres[i]);
      if (i >= 0) rubber(coat, i, radius, mesh.scale.x);
      coats.set(key, coat);
    }
    mesh.material = coats.get(key)!;
  });
  const steeringWheel = gltf.scene.getObjectByName('steering_wheel'), lean = steeringWheel?.quaternion.clone(), roll = new THREE.Quaternion(), AXIS = new THREE.Vector3(1, 0, 0), arms = new SteeringWheel();

  // everything but the wheels leans, about a point low in the middle of the car
  let sag = 0;
  const squeezed = [0, 0, 0, 0], shell = new THREE.Group(), frame = hubs.fl.parent!, LOW = .3, SINK = new THREE.Matrix4().makeTranslation(0, -LOW, 0);
  shell.position.y = LOW;
  for (const o of [...frame.children]) if (!Object.values(hubs).includes(o)) {
    shell.add(o);
    o.position.y -= LOW;
  }
  frame.add(shell);
  const { eye_cm: eye } = car as unknown as { eye_cm?: number[] }, seat = eye ? new THREE.Object3D() : null;
  const cabin: THREE.MeshStandardMaterial[] = [];
  let wipers: WiperArms | null = null;
  let jets: Jets | null = null;
  let switches: Switches | null = null;
  let cables: Cables | null = null;
  let levers: Levers | null = null;
  let rain: CarModel['rain'] = null;
  let scratched: THREE.Mesh | null = null, glazing: Glazing | null = null, panes: THREE.Mesh[] = [];
  /** The driver's own seat would stand in front of the eyes: seen from inside its upper half is left out. */
  const seats: Cutout[] = [];
  if (seat) {
    root.updateMatrixWorld(true);
    // the car's own coordinates hold only until the shell is moved, so everything measured in them comes first
    const inside: THREE.Mesh[] = [];
    let glass: THREE.Mesh | null = null;
    gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && CABIN.test(((o as THREE.Mesh).material as THREE.Material).name)) inside.push(o as THREE.Mesh);
      if ((o as THREE.Mesh).isMesh && ((o as THREE.Mesh).material as THREE.Material).name === 'glass') glass = o as THREE.Mesh;
    });
    if (detail) dressCabin(inside, (m) => { let f: THREE.Object3D = m; while (f.parent && f !== steeringWheel && f !== root) f = f.parent; return f; }, detail, shell);
    levers = new Levers(inside);
    levers.root.position.y -= LOW;
    shell.add(levers.root);
    const p = new THREE.Vector3(), hides = (g: THREE.BufferGeometry, i: number, m: THREE.Matrix4) => {
      p.fromBufferAttribute(g.attributes.position, i).applyMatrix4(m);
      return Math.abs(p.z - eye![1] / 100) < .3 && p.x > -.6 && p.x < -.05 && p.y > .5 && p.y < 1.21;
    };
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.geometry?.index || !SEATS.test((mesh.material as THREE.Material).name)) return;
      seats.push(Cutout.of(mesh.geometry).mark('seat', (a, b, c) => [a, b, c].every((i) => hides(mesh.geometry, i, mesh.matrixWorld))));
    });
    const outer = gltf.scene.getObjectByName('bodyouter') as THREE.Mesh | undefined;
    if (glass && outer) {
      wipers = new WiperArms(outer, glass);
      wipers.root.position.y -= LOW;
      jets = new Jets();
      jets.mesh.position.y -= LOW;
      shell.add(wipers.root, jets.mesh);
    }
    const panel = gltf.scene.getObjectByName('bodysalon_3') as THREE.Mesh | undefined, lenses: THREE.Mesh[] = [];
    gltf.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && /(outer_glass_(FRONT|REAR)|inner_glass_REAR)/.test((m.material as THREE.Material).name)) lenses.push(m); });
    if (panel) {
      switches = new Switches(panel, lenses);
      for (const m of [switches.cabin, switches.outside]) { m.position.y -= LOW; shell.add(m); }
    }
    const salon2 = car.id === 'vaz2108' ? gltf.scene.getObjectByName('bodysalon_2') as THREE.Mesh | undefined : undefined;
    if (salon2) cables = new Cables(salon2);
    if (glass) {
      scratched = scratchedGlass(glass, mulberry32(31));
      const dirt = dirtyGlass(glass);
      const named = (what: RegExp) => { const all: THREE.Mesh[] = []; gltf.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && what.test((m.material as THREE.Material).name)) all.push(m); }); return all; };
      glazing = new Glazing(glass, [scratched, dirt], named(/_glass_|^lights$/), named(DECALS));
      // not before: the glazing tells by its place which window a triangle belongs to
      for (const m of [scratched, dirt, glazing.cracks]) m.position.y -= LOW;
      shell.add(scratched, dirt, glazing.cracks);
      panes = [glass, scratched, dirt];
      rain = { drops: new RainDrops(glassOf(dirt.geometry)), cards: new DropCards() };
      rain.cards.mesh.position.y -= LOW;
      shell.add(rain.cards.mesh);
    }
    // sharper ones take their place (instruments.ts)
    const needles = gltf.scene.getObjectByName('needles');
    if (needles) needles.visible = false;
    seat.position.set(eye![0] / 100, eye![2] / 100 - LOW, eye![1] / 100);
    shell.add(seat);
    gltf.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m && SHADED.test(m.name) && !cabin.includes(m)) cabin.push(m); });
  }

  // the shell has been moved by now, but nothing has turned: the parts are where the straight car has them
  if (dents) {
    root.updateMatrixWorld(true);
    shell.traverse((o) => {
      const mesh = o as THREE.Mesh, name = ((mesh.material as THREE.Material | undefined)?.name ?? '') || mesh.name;
      if (mesh.isMesh && (BEHIND.test(name) || mesh.name === 'scratches' || mesh.name === 'window-dirt' || mesh.name === 'cracks' || mesh.name === 'lamp-glow')) dents.add(mesh, root, false, 1, /glass|scratches|dirt|cracks/.test(name));
    });
  }

  // they take their triangles out of meshes that are refined, marked and ready to be dented
  let panels: Panels | null = null, engine: EngineBay | null = null;
  const body = root.getObjectByName('body');
  if (dents && glazing && body) {
    root.updateMatrixWorld(true);
    const all = panels = new Panels(root, body, panes, glazing.cracks);
    engine = new EngineBay(root, body, () => all.panels.bonnet.open);
  }

  // cut from glass that is bent already, so the dents leave it alone; only the mirrors go with the metal
  if (glazing) {
    glazing.shards.position.y -= LOW;
    shell.add(glazing.shards);
    const mirrors = glazing.shards.getObjectByName('lamp-bowls') as THREE.Mesh | undefined;
    root.updateMatrixWorld(true);
    if (mirrors) dents?.add(mirrors, root, false, 1, true);
  }

  const { ride, room } = SHAPE;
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
    dents,
    glazing,
    panels,
    engine,
    wipers,
    jets,
    switches,
    cables,
    levers,
    wheelTurn: 0,
    rain,
    setInside(on) {
      for (const m of cabin) m.color.setScalar(on ? SHADE : 1);
      if (scratched) scratched.visible = on;
      for (const s of seats) s.hide('seat', on);
    },
    toBody(to) {
      shell.updateWorldMatrix(true, false);
      return to.copy(shell.matrixWorld).multiply(SINK).invert();
    },
    lean(roll, pitch) {
      shell.rotation.set(roll, 0, pitch);
      // the arches ride on the tyres: where a wheel would come through the metal, the body is lifted instead
      let lift = ride - sag;
      WHEELS.forEach((k, i) => { const { x, z } = hubs[k].position; lift = Math.max(lift, squeezed[i] - room[k[0] as 'f' | 'r'] + z * Math.sin(roll) - x * Math.sin(pitch)); });
      shell.position.y = LOW + lift;
    },
    pose(dt, steer, state, tug = 0, tyres, bent) {
      sag = tyres?.sag ?? 0;
      WHEELS.forEach((k, i) => {
        const w = wheels[k], hub = hubs[k];
        if (tyres && bent && hub !== w) {
          squeezed[i] = stand(i, hub, w, radius, steer, state[i], tyres, bent[i]);
          return;
        }
        w.rotation.z = -state[i].angle; // rolling forward (+X) turns the wheel about -Z
        hub.rotation.y = k[0] === 'f' ? -steer : 0;
        hub.position.y = hub.userData.restY + state[i].compression;
        squeezed[i] = state[i].compression;
      });
      model.wheelTurn = arms.step(dt, steer) + tug * .12;
      if (steeringWheel) steeringWheel.quaternion.copy(lean!).multiply(roll.setFromAxisAngle(AXIS, model.wheelTurn));
    },
  };
  if (livery) model.setLivery(livery);
  return model;
}
