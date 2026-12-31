// Fences in 2 m panels. A panel stands in the way like a wall until the car comes fast enough; then it goes to pieces,
// takes a little speed, and stands again once the car is far away.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { events } from '../game/events';
import type { Vehicle } from '../sim/vehicle';
import { Mesher, PAINT, TIN, WOOD, type Rgb } from './mesher';
import { mulberry32, noise } from './relief';
import { villageMaterial } from './villageLook';

export type FenceKind = 'picket' | 'tall' | 'rail' | 'iron' | 'logs' | 'snow';
const HEIGHT: Record<FenceKind, number> = { picket: 1.1, tall: 1.75, rail: 1.15, iron: .75, logs: 1.2, snow: 1.7 };
const PITCH: Record<FenceKind, number> = { picket: 1.1, tall: .85, rail: 1.1, iron: 1.9, logs: .7, snow: .95 };
/** m/s towards the panel that breaks it; share of the speed that is left. */
const BREAK = 5, KEPT = .955;
const AGAIN = 160; // m
const BITS = 72;

interface Panel { kind: FenceKind; matrix: THREE.Matrix4; paint: Rgb; x: number; y: number; z: number; ux: number; uz: number; solid: RAPIER.Collider; index: number; down: boolean; /** Drawn together, hidden together. */ part: string }
interface Bit { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; spin: THREE.Vector3; floor: number; life: number; size: THREE.Vector3 }

function panel(kind: FenceKind, r: () => number): THREE.BufferGeometry {
  const m = new Mesher(r), raw = (): Rgb => { const k = .38 + r() * .2; return [k, k, k]; };
  const post = (h: number) => m.box(-1, h / 2 - .2, -.05, .12, h + .5, .12, WOOD, raw(), 'y', 'b');
  if (kind === 'picket') {
    post(1.05);
    for (const y of [.3, .78]) m.box(0, y, -.02, 2, .07, .045, WOOD, raw());
    for (let i = 0; i < 15; i++) {
      if (r() < .025) continue;
      const h = 1 + r() * .05, a = .043, k = .9 + r() * .2;
      m.at(-.93 + i * .133, .06, .03, 0, () => m.plate([[-a, 0], [a, 0], [a, h - .06], [0, h + .03], [-a, h - .06]], 0, .022, PAINT, [k, k, k]), 0, (r() - .5) * .05);
    }
  } else if (kind === 'tall') {
    post(1.6);
    for (const y of [.35, 1.3]) m.box(0, y, -.03, 2, .1, .05, WOOD, raw());
    for (let i = 0; i < 12; i++) {
      const h = 1.6 + r() * .16;
      m.at(-.92 + i * .167, 0, .02, 0, () => m.box(0, h / 2, 0, .15, h, .025, WOOD, raw(), 'y', 'b'), 0, (r() - .5) * .035);
    }
  } else if (kind === 'iron') {
    const dark = (): Rgb => { const k = .3 + r() * .1; return [k, k, k * .95]; };
    m.box(-1, .4, 0, .09, .95, .09, PAINT, [.6, .6, .58], 'y');
    for (const y of [.18, .6]) m.box(0, y, 0, 2, .035, .035, TIN, dark());
    for (let i = 0; i < 9; i++) m.at(-.8 + i * .2, .4, 0, 0, () => m.box(0, 0, 0, .025, .66 + (i % 2) * .08, .025, TIN, dark(), 'y'), 0, (r() - .5) * .06);
  } else if (kind === 'logs') {
    // firewood under a sheet of tin, sawn ends to both sides
    for (let j = 0; j < 7; j++) for (let i = 0; i < 11; i++) {
      const q = .075 + r() * .02;
      m.at((i - 5 + (j % 2) * .5) * .175, .09 + j * .155, (r() - .5) * .06, Math.PI / 2, () => m.log(-.24, .24, 0, 0, q, WOOD, r() < .5 ? [.62, .5, .36] : [.5, .44, .38], 5));
    }
    m.at(0, 1.22, 0, 0, () => m.box(0, 0, 0, 2.2, .025, .85, TIN, [.5, .5, .5]), .1);
  } else {
    // long out in the weather: silver-grey and dark, crooked posts, and nobody has mended what broke
    const old = (): Rgb => { const k = .2 + r() * .2; return [k, k * (.97 + r() * .05), k * (.94 + r() * .1)]; };
    const stake = (x: number, h: number, thick: number) => m.at(x, -.3, 0, r() * .5, () => m.box(0, h / 2 + .15, 0, thick, h + .3, thick * .85, WOOD, old(), 'y', 'b'), (r() - .5) * .1, (r() - .5) * .16);
    /** A bar from -long to long: whole, gone, hanging from one nail, or snapped and sagging. */
    const bar = (y: number, z: number, long: number, wear: number, draw: (a: number, b: number) => void) => {
      const fate = r(), tilt = (r() - .5) * .07;
      if (fate < wear * .3) return;
      if (fate < wear * .65) { const end = r() < .5 ? -1 : 1, drop = Math.asin(Math.min(.9, (y - .04) / (2 * long))); m.at(end * long, y, z, 0, () => draw(end < 0 ? 0 : -2 * long, end < 0 ? 2 * long : 0), 0, end * drop); return; }
      if (fate < wear) {
        const at = (r() - .5) * long, sag = .1 + r() * .22;
        m.at(-long, y, z, 0, () => draw(0, at + long - .03), 0, -sag);
        if (r() < .7) m.at(long, y, z, 0, () => draw(at - long + .05, 0), 0, sag * .8);
        return;
      }
      m.at(0, y, z, 0, () => draw(-long, long), 0, tilt);
    };
    if (kind === 'snow') {
      // a screen of slats against the snow drifts, propped up from behind
      for (const x of [-.8, .8]) {
        stake(x, 1.6 + r() * .3, .085);
        if (r() < .8) m.at(x, .62, .42, 0, () => m.box(0, 0, 0, .06, 1.55, .05, WOOD, old(), 'y'), -.58);
      }
      for (let i = 0; i < 7; i++) bar(.28 + i * .235, -.06, .99, .3, (a, b) => m.box((a + b) / 2, 0, 0, b - a, .1 + r() * .04, .022, WOOD, old()));
    } else {
      stake(-1, 1 + r() * .32, .11 + r() * .03);
      for (const y of [.35, .68, 1.02]) bar(y + (r() - .5) * .1, .06, 1.08, .34, (a, b) => m.log(a, b, 0, 0, .036 + r() * .02, WOOD, old(), 6));
    }
  }
  return m.build()[0];
}

export class Fences {
  private readonly panels: Panel[] = [];
  private readonly drawn = new Map<string, THREE.InstancedMesh[]>();
  private readonly material: THREE.Material;
  private readonly bits: Bit[] = [];
  private readonly flying: THREE.InstancedMesh;
  private readonly o = new THREE.Object3D();
  private readonly near = new THREE.Vector3();

  constructor(detail: THREE.DataTexture, private readonly rapier: typeof RAPIER, private readonly world: RAPIER.World) {
    this.material = villageMaterial(detail, true);
    const m = new Mesher(mulberry32(5));
    m.box(0, 0, 0, 1, 1, 1, WOOD, [.55, .5, .44]);
    const [g] = m.build();
    g.setAttribute('aPaint', new THREE.InstancedBufferAttribute(new Float32Array(BITS * 3).fill(1), 3));
    this.flying = new THREE.InstancedMesh(g, this.material, BITS);
    this.flying.count = 0;
    this.flying.castShadow = true;
    this.flying.frustumCulled = false;
  }

  add(kind: FenceKind, a: [number, number], b: [number, number], height: (x: number, z: number) => number, paint: Rgb, r: () => number, part = ''): void {
    const ya = height(...a), yb = height(...b), dx = b[0] - a[0], dz = b[1] - a[1], long = Math.hypot(dx, dz), x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, y = (ya + yb) / 2, ux = dx / long, uz = dz / long;
    // the panel follows the slope by shearing, so that its pales stay upright; old ones lean
    const sway = kind === 'rail' || kind === 'snow', lean = kind === 'logs' ? 0 : (r() - .5) * .14 + (sway ? (noise(x / 6, z / 6) - .5) * .75 : 0), k = long / 2;
    const matrix = new THREE.Matrix4().set(ux * k, uz * lean, -uz, x, (yb - ya) / 2, 1, 0, y, uz * k, -ux * lean, ux, z, 0, 0, 0, 1);
    const h = HEIGHT[kind], q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-uz, ux));
    const solid = this.world.createCollider(this.rapier.ColliderDesc.cuboid(long / 2, h / 2 + .15, kind === 'logs' ? .25 : .06).setTranslation(x, y + h / 2, z).setRotation(q));
    this.panels.push({ kind, matrix, paint, x, y, z, ux, uz, solid, index: -1, down: false, part });
  }

  /** One draw per kind of fence and part. */
  meshes(): THREE.Object3D[] {
    const r = mulberry32(77), out: THREE.Object3D[] = [this.flying];
    for (const kind of ['picket', 'tall', 'rail', 'iron', 'logs', 'snow'] as const) {
      const shapes = kind === 'rail' || kind === 'snow' ? 6 : 3, shape = Array.from({ length: shapes }, () => panel(kind, r)), all = this.panels.filter((p) => p.kind === kind);
      for (const part of new Set(all.map((p) => p.part))) this.drawn.set(kind + part, shape.map((whole, k) => {
        const own = all.filter((p) => p.part === part).filter((_, i) => i % shapes === k), g = new THREE.BufferGeometry().setIndex(whole.index), mesh = new THREE.InstancedMesh(g, this.material, Math.max(1, own.length));
        for (const name in whole.attributes) g.setAttribute(name, whole.attributes[name]);
        g.setAttribute('aPaint', new THREE.InstancedBufferAttribute(new Float32Array(own.flatMap((p) => [...p.paint])), 3));
        own.forEach((p, i) => { p.index = i * shapes + k; mesh.setMatrixAt(i, p.matrix); });
        mesh.name = `fence-${kind}`;
        mesh.count = own.length;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.computeBoundingSphere();
        out.push(mesh);
        return mesh;
      }));
    }
    return out;
  }

  private show(p: Panel, up: boolean): void {
    p.down = !up;
    p.solid.setEnabled(up);
    const list = this.drawn.get(p.kind + p.part);
    if (!list) return;
    const mesh = list[p.index % list.length], i = Math.floor(p.index / list.length);
    mesh.setMatrixAt(i, up ? p.matrix : new THREE.Matrix4().makeScale(0, 0, 0).setPosition(p.x, p.y, p.z));
    mesh.instanceMatrix.needsUpdate = true;
  }

  /** Draw only the parts near the camera. */
  hide(camera: THREE.Vector3, reach: number): void {
    for (const meshes of this.drawn.values()) for (const m of meshes) m.visible = m.boundingSphere!.distanceToPoint(camera) < reach;
  }

  get broken(): number { return this.panels.filter((p) => p.down).length; }

  update(car: Vehicle, dt: number): void {
    const { position: c, velocity: v, forward: f, right: s } = car, ahead = Math.min(v.length() * dt * 1.6, 1.4) + .25;
    for (const p of this.panels) {
      const dx = p.x - c.x, dz = p.z - c.z, far = dx * dx + dz * dz;
      if (p.down) { if (far > AGAIN * AGAIN) this.show(p, true); continue; }
      if (far > 25 || Math.abs(c.y - p.y) > 2.5) continue;
      // speed across the panel; along it the car only scrapes
      const speed = Math.abs(v.x * -p.uz + v.z * p.ux);
      if (speed < BREAK) continue;
      let hit = false;
      for (let k = -1; k <= 1 && !hit; k += .25) {
        const x = dx + p.ux * k, z = dz + p.uz * k;
        hit = Math.abs(x * f.x + z * f.z) < 2.05 + ahead && Math.abs(x * s.x + z * s.z) < .92 + ahead * .3;
      }
      if (!hit) continue;
      this.show(p, false);
      const slow = car.body.linvel();
      car.body.setLinvel({ x: slow.x * KEPT, y: slow.y, z: slow.z * KEPT }, true);
      this.burst(p, v);
      events.emit('breakable', { pos: this.near.set(p.x, p.y + .5, p.z).clone(), mesh: p.kind, category: 'fence', reaction: 'fly', speed: car.speedKmh, sound: 'wood', volume: Math.min(1, .45 + speed / 25), pitch: PITCH[p.kind] });
    }
    this.fly(dt);
  }

  private burst(p: Panel, v: THREE.Vector3): void {
    const paint = this.flying.geometry.getAttribute('aPaint') as THREE.InstancedBufferAttribute, h = HEIGHT[p.kind], rnd = () => Math.random() - .5;
    for (let i = 0; i < 9; i++) {
      if (this.bits.length >= BITS) this.bits.shift();
      const k = rnd() * 1.8, up = Math.random();
      this.bits.push({
        p: new THREE.Vector3(p.x + p.ux * k, p.y + .2 + up * h * .8, p.z + p.uz * k), v: new THREE.Vector3(v.x * (.45 + Math.random() * .5) + rnd() * 4, 2 + Math.random() * 4.5, v.z * (.45 + Math.random() * .5) + rnd() * 4),
        q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(), Math.atan2(-p.uz, p.ux), rnd())), spin: new THREE.Vector3(rnd(), rnd(), rnd()).multiplyScalar(22), floor: p.y + .03, life: 6 + Math.random() * 3,
        size: new THREE.Vector3(.09 + Math.random() * .06, h * (.3 + Math.random() * .6), .025),
      });
    }
    paint.needsUpdate = true;
  }

  private fly(dt: number): void {
    const { bits, flying, o } = this;
    if (!bits.length && !flying.count) return;
    const turn = new THREE.Quaternion();
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i];
      if ((b.life -= dt) <= 0) { bits.splice(i, 1); continue; }
      b.v.y -= 9.8 * dt;
      b.p.addScaledVector(b.v, dt);
      if (b.p.y < b.floor && b.v.y < 0) {
        b.p.y = b.floor;
        b.v.set(b.v.x * .55, Math.abs(b.v.y) > 1.5 ? -b.v.y * .3 : 0, b.v.z * .55);
        b.spin.multiplyScalar(.5);
        // comes to rest flat
        const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, i, 'YXZ'));
        b.q.slerp(flat, Math.abs(b.v.y) > .1 ? .3 : .25);
      }
      const w = b.spin.length();
      if (w > .01) b.q.premultiply(turn.setFromAxisAngle(this.near.copy(b.spin).divideScalar(w), w * dt)).normalize();
    }
    bits.forEach((b, i) => {
      o.position.copy(b.p);
      o.quaternion.copy(b.q);
      o.scale.copy(b.size).multiplyScalar(Math.min(1, b.life));
      o.updateMatrix();
      flying.setMatrixAt(i, o.matrix);
    });
    flying.count = bits.length;
    flying.instanceMatrix.needsUpdate = true;
  }
}
