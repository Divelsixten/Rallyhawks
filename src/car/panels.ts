// Doors, hatch and bonnet that open. As long as they are shut they are part of the body's own meshes and cost nothing.
// When a lock gives way, the panel's triangles are left out of the body (cutout.ts) and drawn by meshes of its own that
// hang on a hinge. Those use the very same corner data, so later dents, scratches and dirt reach them by themselves.
// How they swing is worked out in game/hinges.ts.
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three/webgpu';
import { events, type Pane } from '../game/events';
import { Hinges, PANEL_NAMES, Tumble, type Hinge, type Motion, type PanelDoes, type PanelName } from '../game/hinges';
import { Cutout } from './cutout';

/** What moves with each panel: whole pieces of these materials that lie within the box (min, max; the car's coordinates, m). */
const DOOR = [-.535, .27, .5, .765, 1.325, 1], DOOR_PARTS = /^(carcass_2108R|outer|salon_[12])$/;
const PIECES: Record<PanelName, { box: number[]; parts: RegExp; pane?: Pane }> = {
  doorRight: { box: DOOR, parts: DOOR_PARTS, pane: 'doorRight' },
  doorLeft: { box: [DOOR[0], DOOR[1], -DOOR[5], DOOR[3], DOOR[4], -DOOR[2]], parts: DOOR_PARTS, pane: 'doorLeft' },
  hatch: { box: [-1.9, .7, -.64, -1.14, 1.335, .64], parts: /^(carcass_2108R|outer|stickers|things)$/, pane: 'rear' },
  bonnet: { box: [.9, .77, -.69, 1.73, .945, .69], parts: /^(carcass_2108R|outer|stickers)$/ },
};
/** What is glued to a pane and goes with it: the frames of the sliding windows, the writing on the rear window. */
const GLUED: Partial<Record<PanelName, { parts: RegExp; box: number[] }>> = {
  doorRight: { parts: /^salon_2$/, box: [-.2, .9, .6, .28, 1.13, .74] },
  doorLeft: { parts: /^salon_2$/, box: [-.2, .9, -.74, .28, 1.13, -.6] },
  hatch: { parts: /^stickers$/, box: [-1.4, 1.15, -.5, -1.18, 1.31, .5] },
};
/** Of the trim these heights belong to the doors; above are the pads of the roll cage. */
const TRIM_TOP = .9;
/** Corners closer than this are the same one (m). */
const WELD = .0012;
/** A torn-off panel is not drawn beyond this (m). */
const FAR = 220;

/** The triangles of `whole` that form pieces lying entirely within `box`. `at`: three coordinates per corner. */
export function piecesWithin(whole: Uint32Array, at: Float32Array, box: readonly number[]): Uint8Array {
  const count = at.length / 3, inside = new Uint8Array(count), out = new Uint8Array(whole.length / 3);
  for (let i = 0; i < count; i++) {
    const x = at[3 * i], y = at[3 * i + 1], z = at[3 * i + 2];
    inside[i] = +(x >= box[0] && y >= box[1] && z >= box[2] && x <= box[3] && y <= box[4] && z <= box[5]);
  }
  // corners at the same spot are one; a piece that reaches outside is none of ours
  const same = new Map<number, number>(), cell = (v: number) => Math.round(v / WELD) + 4096, up: number[] = [], foreign: boolean[] = [], weld = new Int32Array(count).fill(-1);
  const top = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  const corner = (i: number) => {
    if (weld[i] >= 0) return weld[i];
    const key = (cell(at[3 * i]) * 8192 + cell(at[3 * i + 1])) * 8192 + cell(at[3 * i + 2]);
    let k = same.get(key);
    if (k === undefined) { k = up.length; up.push(k); foreign.push(false); same.set(key, k); }
    return (weld[i] = k);
  };
  const touched: number[] = [];
  for (let t = 0; t < out.length; t++) {
    const a = whole[3 * t], b = whole[3 * t + 1], c = whole[3 * t + 2], n = inside[a] + inside[b] + inside[c];
    if (!n) continue;
    const p = top(corner(a)), q = top(corner(b)), s = top(corner(c)), far = foreign[p] || foreign[q] || foreign[s] || n < 3;
    up[q] = up[s] = p;
    foreign[p] = far;
    if (n === 3) touched.push(t);
  }
  for (const t of touched) out[t] = +!foreign[top(weld[whole[3 * t]])];
  return out;
}

interface Copy { from: THREE.Mesh; mesh: THREE.Mesh; cutout: Cutout; /** Broken glass left in the frame: there only once the pane is gone. */ teeth: boolean; /** The pane itself and what is glued to it. */ pane: boolean; glued: boolean }
interface Panel { name: PanelName; hinge: Hinge; group: THREE.Group; copies: Copy[]; box: THREE.Box3; open: boolean; gone: boolean }

/** What this needs of the car on the road (sim/vehicle.ts). */
export interface Carrier { position: THREE.Vector3; quaternion: THREE.Quaternion; velocity: THREE.Vector3; body: RAPIER.RigidBody }

export class Panels {
  readonly hinges: Hinges;
  readonly panels: Record<PanelName, Panel>;
  /** Panels lying about. */
  readonly lost: { panel: Panel; body: Tumble }[] = [];
  ground: (x: number, z: number) => number = () => 0;
  /** Where the trees and houses stand, and the shape that looks for them. */
  private world: { rapier: typeof RAPIER; world: RAPIER.World; probe: RAPIER.Shape } | null = null;
  private car: Carrier | null = null;
  private readonly before = new THREE.Vector3(Infinity, 0, 0);
  private readonly pace = new THREE.Vector3();
  private readonly motion: Motion = { force: new THREE.Vector3(0, -9.81, 0), spin: new THREE.Vector3(), air: new THREE.Vector3() };
  private readonly touched = new Map<number, number>();
  private now = 0;
  private odd = false;
  private readonly offs: (() => void)[];

  /**
   * `body`: the group that holds the body's meshes, at rest and not yet dented; `root`: the car. `glass`: the panes and
   * what lies on them, and `teeth`: what is left in the frames, all four marked `pane:...` by car/glazing.ts.
   */
  constructor(private readonly root: THREE.Object3D, private readonly body: THREE.Object3D, glass: THREE.Mesh[], teeth: THREE.Mesh | null) {
    this.hinges = new Hinges((h, does, strength) => this.happened(h, does, strength));
    root.updateMatrixWorld(true);
    const toCar = root.matrixWorld.clone().invert(), m = new THREE.Matrix4(), v = new THREE.Vector3();
    this.panels = Object.fromEntries(PANEL_NAMES.map((name) => {
      const group = new THREE.Group(), hinge = this.hinges.all[name];
      group.name = `panel-${name}`;
      group.visible = false;
      group.position.copy(hinge.spec.pivot);
      body.add(group);
      return [name, { name, hinge, group, copies: [], box: new THREE.Box3(), open: false, gone: false }];
    })) as unknown as Record<PanelName, Panel>;
    for (const from of body.children as THREE.Mesh[]) {
      const slot = from.isMesh ? (from.material as THREE.Material).name : '', names = PANEL_NAMES.filter((n) => PIECES[n].parts.test(slot));
      if (!names.length || glass.includes(from)) continue;
      const p = from.geometry.attributes.position, at = new Float32Array(p.count * 3), cutout = Cutout.of(from.geometry);
      m.multiplyMatrices(toCar, from.matrixWorld);
      for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(at, 3 * i);
      for (const n of names) {
        const box = [...PIECES[n].box];
        if (slot === 'salon_1') box[4] = TRIM_TOP;
        const ours = piecesWithin(cutout.whole, at, box);
        cutout.mark(`panel:${n}`, (_a, _b, _c, t) => !!ours[t]);
        const glued = GLUED[n]?.parts.test(slot) ? GLUED[n]!.box : null;
        if (glued) {
          const on = (i: number) => [0, 1, 2].every((k) => at[3 * i + k] >= glued[k] && at[3 * i + k] <= glued[k + 3]);
          cutout.mark(`glued:${n}`, (a, b, c, t) => !!ours[t] && on(a) && on(b) && on(c)).mark(`rest:${n}`, (a, b, c, t) => !!ours[t] && !(on(a) && on(b) && on(c)));
          this.copy(this.panels[n], from, cutout, m, at, true, false, `glued:${n}`);
        }
        this.copy(this.panels[n], from, cutout, m, at, false, false, glued ? `rest:${n}` : undefined);
      }
    }
    for (const from of [...glass, ...(teeth ? [teeth] : [])]) {
      const p = from.geometry.attributes.position, at = new Float32Array(p.count * 3), cutout = Cutout.of(from.geometry);
      m.multiplyMatrices(toCar, from.matrixWorld);
      for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(at, 3 * i);
      for (const n of PANEL_NAMES) {
        const { pane } = PIECES[n];
        if (!pane) continue;
        const own = new Set<string>(), list = cutout.take(`pane:${pane}`);
        for (let i = 0; i < list.length; i += 3) own.add(`${list[i]},${list[i + 1]},${list[i + 2]}`);
        cutout.mark(`panel:${n}`, (a, b, c) => own.has(`${a},${b},${c}`));
        this.copy(this.panels[n], from, cutout, m, at, true, from === teeth);
      }
    }
    this.offs = [
      events.on('damage', (e) => this.hinges.hit(e)),
      events.on('glass', (e) => { if (e.gone) this.shatter(e.pane); }),
      // a fence is no body of the physics: it tells by itself that the car ran through it
      events.on('breakable', (e) => this.fence(e.pos)),
      events.on('repair', () => this.repair()),
    ];
  }

  dispose(): void { for (const off of this.offs) off(); }

  /** Let open doors catch on what stands there. */
  meet(rapier: typeof RAPIER, world: RAPIER.World): void { this.world = { rapier, world, probe: new rapier.Cuboid(.26, .3, .03) }; }

  private copy(panel: Panel, from: THREE.Mesh, cutout: Cutout, toCar: THREE.Matrix4, at: Float32Array, pane: boolean, teeth: boolean, mark = `panel:${panel.name}`): void {
    const list = cutout.take(mark), { pivot } = panel.hinge.spec;
    if (!list.length) return;
    const g = new THREE.BufferGeometry(), v = new THREE.Vector3();
    for (const [k, a] of Object.entries(from.geometry.attributes)) g.setAttribute(k, a);
    g.setIndex(new THREE.BufferAttribute(list, 1));
    const own = new THREE.Box3();
    for (const i of list) own.expandByPoint(v.fromArray(at, 3 * i));
    panel.box.union(own);
    const mesh = new THREE.Mesh(g, from.material);
    mesh.name = `${panel.name}-${from.name}`;
    mesh.castShadow = from.castShadow;
    mesh.receiveShadow = from.receiveShadow;
    mesh.renderOrder = from.renderOrder;
    mesh.layers.mask = from.layers.mask;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.makeTranslation(-pivot.x, -pivot.y, -pivot.z).multiply(toCar);
    // the bounds of its own part, and room for dents
    g.boundingSphere = own.getBoundingSphere(new THREE.Sphere()).applyMatrix4(toCar.clone().invert());
    g.boundingSphere.radius += .3 / toCar.getMaxScaleOnAxis();
    mesh.visible = !teeth;
    panel.group.add(mesh);
    panel.copies.push({ from, mesh, cutout, pane, teeth, glued: mark.startsWith('glued') });
  }

  /** Swap the piece of the body for the panel on its hinge, or back. */
  private swap(p: Panel, open: boolean): void {
    if (p.open === open) return;
    p.open = p.group.visible = open;
    for (const c of p.copies) {
      c.cutout.hide(`panel:${p.name}`, open);
      if (!open) continue;
      for (const [k, a] of Object.entries(c.from.geometry.attributes)) if (c.mesh.geometry.attributes[k] !== a) c.mesh.geometry.setAttribute(k, a);
      c.mesh.material = c.from.material;
    }
  }

  private shatter(pane: Pane): void {
    for (const n of PANEL_NAMES) if (PIECES[n].pane === pane) this.glaze(this.panels[n], true);
  }

  private glaze(p: Panel, gone: boolean): void {
    p.gone = gone;
    for (const c of p.copies) if (c.glued) c.cutout.hide(`glued:${p.name}`, gone);
    for (const c of p.copies) if (c.pane) c.mesh.visible = c.teeth === gone && (c.teeth || c.from.visible);
  }

  private happened(h: Hinge, does: PanelDoes, strength: number): void {
    const p = this.panels[h.name];
    if (does === 'open') this.swap(p, true);
    const pos = p.box.getCenter(new THREE.Vector3()).sub(h.spec.pivot);
    h.turned(pos, pos).add(h.spec.pivot);
    if (this.car) pos.applyQuaternion(this.car.quaternion).add(this.car.position);
    if (does === 'tear') this.tear(p, strength);
    // a door against its stop sounds like a lighter slam
    events.emit('panel', does === 'knock' ? { panel: h.name, what: 'slam', strength: strength * .45, pos } : { panel: h.name, what: does, strength, pos });
  }

  /** An open door has met something: bend the metal there. All in the car's coordinates, as if the door were shut. */
  dented: ((at: THREE.Vector3, dir: THREE.Vector3, depth: number, wide: number) => void) | null = null;

  /** A hit on a panel that stands open: move it to where that spot is when the panel is shut, which is where dents are made. */
  settle(at: THREE.Vector3, dir: THREE.Vector3): boolean {
    if (this.hinges.busy) for (const n of PANEL_NAMES) {
      const { open, hinge: h, box } = this.panels[n];
      if (!open || h.torn || h.angle < .06) continue;
      R.setFromAxisAngle(h.spec.axis, -h.angle);
      T.copy(at).sub(h.spec.pivot).applyQuaternion(R).add(h.spec.pivot);
      if (box.distanceToPoint(T) > .12) continue;
      at.copy(T);
      dir.applyQuaternion(R);
      return true;
    }
    return false;
  }

  /** Once per physics step. Nothing to do while everything is shut. */
  /** The car is put somewhere else: what it does then throws no door. */
  snap(): void { this.before.x = Infinity; }

  step(car: Carrier, dt: number): void {
    this.car = car;
    if (!this.hinges.busy) { this.before.x = Infinity; return; }
    this.now += dt;
    const { force, spin, air } = this.motion, back = Q.copy(car.quaternion).invert(), v = car.velocity, w = car.body.angvel();
    if (this.before.x === Infinity || this.before.distanceToSquared(v) > 900) { this.before.copy(v); this.pace.set(0, 0, 0); }
    // a little inertia of the body itself: single steps of the solver are not what a door feels
    this.pace.lerp(V.subVectors(v, this.before).divideScalar(dt).clampLength(0, 80), 1 - Math.exp(-dt / .025));
    this.before.copy(v);
    force.set(0, -9.81, 0).sub(this.pace).applyQuaternion(back);
    spin.set(w.x, w.y, w.z).applyQuaternion(back);
    air.copy(v).negate().applyQuaternion(back);
    this.hinges.step(dt, this.motion);
    if ((this.odd = !this.odd)) for (const n of ['doorLeft', 'doorRight'] as const) if (this.hinges.all[n].loose && !this.hinges.all[n].torn && this.hinges.all[n].angle > .22) this.feel(this.panels[n], car);
  }

  /** Does an open door stand in something? */
  private feel(p: Panel, car: Carrier): void {
    if (!this.world) return;
    const { rapier, world, probe } = this.world, h = p.hinge, at = this.tip(p, car, 1.3), turn = Q.copy(car.quaternion).multiply(R.setFromAxisAngle(h.spec.axis, h.angle));
    const hit = world.intersectionWithShape(at, turn, probe, undefined, undefined, undefined, car.body, (c) => c.shapeType() !== rapier.ShapeType.HeightField);
    if (!hit || (this.touched.get(hit.handle) ?? -1) > this.now) return;
    this.touched.set(hit.handle, this.now + .45);
    if (this.touched.size > 30) this.touched.clear();
    this.blow(p, car, 1);
  }

  /** A point on the door, `far` times as far out as its middle, in the world. */
  private tip(p: Panel, car: Carrier, far: number): THREE.Vector3 {
    const h = p.hinge;
    return h.turned(h.spec.arm, T).multiplyScalar(far).add(h.spec.pivot).applyQuaternion(car.quaternion).add(car.position);
  }

  private fence(at: THREE.Vector3): void {
    const { car } = this;
    if (car && this.hinges.busy) for (const n of ['doorLeft', 'doorRight'] as const) {
      const p = this.panels[n];
      if (p.open && !p.hinge.torn && p.hinge.angle > .22 && this.tip(p, car, 1.3).distanceToSquared(at) < 3) this.blow(p, car, .5);
    }
  }

  /** The door runs into something that stands still; `hard` 1 = a tree. */
  private blow(p: Panel, car: Carrier, hard: number): void {
    const h = p.hinge, tip = this.tip(p, car, 1.3).sub(car.position), w = car.body.angvel(), v = V.set(w.x, w.y, w.z).cross(tip).add(car.velocity), speed = Math.hypot(v.x, v.z) * hard;
    if (speed < 1) return;
    const open = h.turned(h.spec.arm, U).cross(h.spec.axis).negate().normalize().applyQuaternion(car.quaternion);
    const push = -open.dot(v) * hard, side = Math.sign(h.spec.pivot.z);
    // the corner that sticks out takes the blow, on the face it comes from
    if (speed > 3) this.dented?.(new THREE.Vector3(h.spec.pivot.x + h.spec.arm.x * 1.55, .7, side * .8), new THREE.Vector3(0, 0, push > 0 ? side : -side), Math.min(.15, speed * .009), .2);
    h.caught(speed, push);
    // the car feels a tug at that side, no more: far less than what counts as a crash
    const own = car.body.linvel(), slow = Math.min(.2, speed * .012) / Math.max(1, Math.hypot(own.x, own.z)), ahead = Math.sign(V.set(1, 0, 0).applyQuaternion(car.quaternion).dot(car.velocity)) || 1;
    car.body.setLinvel({ x: own.x * (1 - slow), y: own.y, z: own.z * (1 - slow) }, true);
    car.body.setAngvel({ x: w.x, y: w.y - side * ahead * Math.min(.14, speed * .009), z: w.z }, true);
  }

  private tear(p: Panel, strength: number): void {
    const { root, car } = this, scene = root.parent;
    if (!scene || !car) { p.group.visible = false; return; }
    p.group.updateWorldMatrix(true, false);
    const middle = p.box.getCenter(new THREE.Vector3()), half = p.box.getSize(new THREE.Vector3()).multiplyScalar(.5), bonnet = p.name === 'bonnet', side = Math.sign(p.hinge.spec.pivot.z);
    // mirror, window and curve make the box thicker than the sheet is
    if (bonnet) half.y = .03; else half.z = .07;
    const turn = new THREE.Quaternion(), at = new THREE.Vector3(), arm = middle.sub(p.hinge.spec.pivot), v = car.velocity.clone(), w = new THREE.Vector3();
    p.group.matrixWorld.decompose(at, turn, new THREE.Vector3());
    at.add(V.copy(arm).applyQuaternion(turn));
    if (bonnet) {
      // the wind gets under it: up, over the roof, turning over backwards
      v.addScaledVector(V.set(-1, 0, 0).applyQuaternion(car.quaternion), 2.6).addScaledVector(V.set(0, 1, 0).applyQuaternion(car.quaternion), 6 + strength);
      w.set(.8, .6, 6.5).applyQuaternion(car.quaternion);
    } else {
      // it stays behind, thrown up and outwards
      v.multiplyScalar(.45).addScaledVector(V.set(0, 0, side).applyQuaternion(car.quaternion), 1.5 + 2 * strength);
      v.y += 2 + 2.5 * strength;
      w.set(0, -side * 5, 0).applyQuaternion(car.quaternion).addScaledVector(car.velocity, .12);
    }
    scene.add(p.group);
    for (const c of p.copies) c.mesh.layers.set(0); // now it belongs to the world, and so does its shadow
    this.lost.push({ panel: p, body: new Tumble(half, at, turn, v, w, this.ground, bonnet ? .05 : .018) });
    p.group.userData.arm = arm;
  }

  /** Once per frame, after the body has been placed. */
  update(dt: number, eye: THREE.Vector3): void {
    for (const { panel: p, body } of this.lost) {
      body.step(dt);
      p.group.visible = body.p.distanceToSquared(eye) < FAR * FAR;
      if (body.asleep && p.group.userData.lies) continue;
      p.group.userData.lies = body.asleep;
      p.group.quaternion.copy(body.q);
      p.group.position.copy(p.group.userData.arm as THREE.Vector3).applyQuaternion(body.q).negate().add(body.p);
    }
    if (!this.hinges.busy) return;
    for (const n of PANEL_NAMES) {
      const p = this.panels[n], h = p.hinge;
      if (!p.open || h.torn) continue;
      p.group.quaternion.setFromAxisAngle(h.spec.axis, h.angle);
      // bent hinges let a door hang, and its frame is twisted
      if (h.bent && h.spec.tears) p.group.quaternion.multiply(R.setFromEuler(E.set(.05 * h.bent * Math.sign(h.spec.pivot.z), 0, .085 * h.bent)));
      for (const c of p.copies) if (c.pane && !c.teeth) c.mesh.visible = !p.gone && c.from.visible;
    }
  }

  repair(): void {
    for (const { panel: p } of this.lost) {
      this.body.add(p.group);
      for (const c of p.copies) c.mesh.layers.mask = c.from.layers.mask;
      p.group.userData.lies = false;
    }
    this.lost.length = 0;
    this.touched.clear();
    this.hinges.repair();
    for (const n of PANEL_NAMES) {
      const p = this.panels[n];
      p.group.position.copy(p.hinge.spec.pivot);
      p.group.quaternion.identity();
      this.swap(p, false);
      this.glaze(p, false);
    }
  }
}

const V = new THREE.Vector3(), T = new THREE.Vector3(), U = new THREE.Vector3(), Q = new THREE.Quaternion(), R = new THREE.Quaternion(), E = new THREE.Euler();
