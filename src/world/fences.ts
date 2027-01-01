// Fences in 2 m panels, and the gates between them. One rule for all: what the car touches goes to pieces, however fast it
// is, takes a little speed, and stands again once the car is far away. So no panel needs a collider.
import * as THREE from 'three/webgpu';
import { events } from '../game/events';
import { CABIN, HULL, keepOutside } from '../look/carSpace';
import type { Vehicle } from '../sim/vehicle';
import { Mesher, PAINT, TIN, WOOD, type Rgb } from './mesher';
import { mulberry32, noise } from './relief';
import { Copies, forCopies } from '../look/instances';
import { villageMaterial } from './villageLook';

export type FenceKind = 'picket' | 'tall' | 'rail' | 'iron' | 'logs' | 'snow' | 'gate';
const HEIGHT: Record<FenceKind, number> = { picket: 1.1, tall: 1.75, rail: 1.15, iron: .75, logs: 1.2, snow: 1.7, gate: 2.3 };
const PITCH: Record<FenceKind, number> = { picket: 1.1, tall: .85, rail: 1.1, iron: 1.9, logs: .7, snow: .95, gate: .75 };
/** Share of the speed a panel costs, driven through head on; scraped along it is a third of that. */
const COST = .045;
const KINDS: FenceKind[] = ['picket', 'tall', 'rail', 'iron', 'logs', 'snow', 'gate'];
const AGAIN = 160; // m
const OLD: Rgb = [.5, .5, .5];
const BITS = 96;

interface Panel { kind: FenceKind; matrix: THREE.Matrix4; paint: Rgb; x: number; y: number; z: number; ux: number; uz: number; half: number; index: number; down: boolean; /** Drawn together, hidden together. */ part: string }
interface Bit { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; spin: THREE.Vector3; floor: number; life: number; size: THREE.Vector3; in: 'wood' | 'paint' | 'tin'; paint: Rgb }

function panel(kind: FenceKind, r: () => number, nth: number): THREE.BufferGeometry {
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
  } else if (kind === 'gate') {
    gate(m, 3.4, [1, 1, 1], nth % 2 > 0);
    return m.build()[0].scale(2 / 3.4, 1, 1);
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

/** A gate of two wings, `w` metres wide; some carry a little tin roof. */
export function gate(m: Mesher, w: number, paint: Rgb, roofed: boolean): void {
  const h = 2.05, r = m.r, dim = (k: number): Rgb => [paint[0] * k, paint[1] * k, paint[2] * k];
  for (const side of [-1, 1]) {
    m.box(side * (w / 2 - .1), h / 2 - .1, 0, .2, h + .5, .2, WOOD, OLD, 'y');
    m.at(side * (w / 4 - .05), .08, .03, 0, () => {
      const a = w / 2 - .14, n = 8;
      for (let i = 0; i < n; i++) m.box((i + .5) / n * a - a / 2, h / 2 - .06, 0, a / n - .008, h - .14 + r() * .02, .03, PAINT, dim(.85 + r() * .25), 'y');
      for (const y of [.3, h - .45]) m.box(0, y, -.03, a, .11, .04, WOOD, OLD);
      // the sun of thin slats many gates carry
      for (let i = -2; i <= 2; i++) m.at(0, h * .62, .02, 0, () => m.box(0, .24, .01, .035, .42, .015, PAINT, [.74, .72, .66], 'y'), 0, -i * .42);
      m.box(0, h * .6, .03, a * .8, .05, .02, PAINT, [.74, .72, .66]);
    });
  }
  m.box(0, h + .22, 0, w + .2, .16, .16, WOOD, OLD);
  if (roofed) for (const side of [0, Math.PI]) m.at(0, h + .52, 0, side, () => { m.box(0, 0, .22, w + .5, .025, .46, TIN, OLD, 'z'); }, .5);
}

/** Kilograms of a piece: a slat weighs half a kilo, a thick board three. */
const weight = ({ x, y, z }: THREE.Vector3) => x * y * z * 650;
const axis = new THREE.Vector3(), away = new THREE.Vector3(), rel = new THREE.Vector3(), side = new THREE.Vector3();
/** A piece in the air glances off the car: light ones are flung off, heavy ones thud and slide over it. Returns how hard (kg m/s). */
export function bounce(b: Pick<Bit, 'p' | 'v' | 'q' | 'spin' | 'size'>, car: Pick<Vehicle, 'position' | 'velocity' | 'forward' | 'right'>, dt: number): number {
  const up = side.crossVectors(car.right, car.forward), axes = [car.forward, up, car.right], light = 1 / (1 + weight(b.size) * 1.5);
  let blow = 0;
  for (const [mid, half] of [HULL, CABIN]) {
    rel.subVectors(b.v, car.velocity);
    away.subVectors(b.p, car.position);
    let face = -1, out = 1, deep = 0, since = Infinity;
    for (let k = 0; k < 3; k++) {
      const a = axes[k], reach = half[k] + ([[1, 0, 0, b.size.x], [0, 1, 0, b.size.y], [0, 0, 1, b.size.z]] as const).reduce((sum, [x, y, z, s]) => sum + Math.abs(axis.set(x, y, z).applyQuaternion(b.q).dot(a)) * s / 2, 0), at = away.dot(a) - mid[k], depth = reach - Math.abs(at);
      if (depth <= 0) { face = -1; break; }
      // it came in through the face it crossed last; nothing comes up through the floor
      const sign = k === 1 ? 1 : Math.sign(at) || 1, real = k === 1 ? reach - at : depth, time = real / Math.max(-rel.dot(a) * sign, .6);
      if (time < since) { since = time; face = k; out = sign; deep = real; }
    }
    if (face < 0) continue;
    b.p.addScaledVector(axes[face], out * Math.min(deep, Math.max(.05, rel.length() * dt * 1.5)));
    // bonnet and windscreen slope, so what meets them goes up and over
    axis.copy(axes[face]).multiplyScalar(out);
    if (!face && out > 0) axis.addScaledVector(up, mid === CABIN[0] ? 1.5 : .9).normalize();
    const into = rel.dot(axis);
    if (into >= 0) continue;
    blow = Math.max(blow, -into * weight(b.size));
    b.v.addScaledVector(axis, -into * (1 + .15 + .5 * light));
    b.v.addScaledVector(rel.addScaledVector(axis, -into), -.06);
    b.spin.addScaledVector(axis.cross(rel), .25 * light).clampLength(0, 8 + 22 * light);
  }
  return blow;
}

export class Fences {
  private readonly panels: Panel[] = [];
  private readonly drawn = new Map<string, Copies[]>();
  private readonly material: THREE.Material;
  private readonly bits: Bit[] = [];
  /** Pieces in the air and on the ground, by what they are made of. */
  private readonly flying: Record<'wood' | 'paint' | 'tin', Copies>;
  /** Seconds since a piece last knocked on the car. */
  private quiet = 1;
  private readonly o = new THREE.Object3D();
  private readonly near = new THREE.Vector3();
  /** The panels worth a look while the car is within 15 m of `round`, and all that are down. */
  private close: Panel[] = [];
  private readonly round = new THREE.Vector3(Infinity, 0, 0);

  constructor(detail: THREE.DataTexture) {
    this.material = forCopies(villageMaterial(detail, true));
    const loose = forCopies(villageMaterial(detail, true));
    keepOutside(loose);
    const pieces = (surface: number, tint: Rgb) => {
      const m = new Mesher(mulberry32(5));
      m.box(0, 0, 0, 1, 1, 1, surface, tint);
      const [g] = m.build();
      const mesh = new Copies(g, loose, BITS, { aPaint: new THREE.InstancedBufferAttribute(new Float32Array(BITS * 3).fill(1), 3) });
      mesh.visible = false;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      return mesh;
    };
    this.flying = { wood: pieces(WOOD, [.55, .5, .44]), paint: pieces(PAINT, [1, 1, 1]), tin: pieces(TIN, [.35, .35, .33]) };
  }

  add(kind: FenceKind, a: [number, number], b: [number, number], height: (x: number, z: number) => number, paint: Rgb, r: () => number, part = ''): void {
    const ya = height(...a), yb = height(...b), dx = b[0] - a[0], dz = b[1] - a[1], long = Math.hypot(dx, dz), x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, y = (ya + yb) / 2, ux = dx / long, uz = dz / long;
    // the panel follows the slope by shearing, so that its pales stay upright; old ones lean
    const sway = kind === 'rail' || kind === 'snow', lean = kind === 'logs' || kind === 'gate' ? 0 : (r() - .5) * .14 + (sway ? (noise(x / 6, z / 6) - .5) * .75 : 0), k = long / 2;
    const matrix = new THREE.Matrix4().set(ux * k, uz * lean, -uz, x, (yb - ya) / 2, 1, 0, y, uz * k, -ux * lean, ux, z, 0, 0, 0, 1);
    this.panels.push({ kind, matrix, paint, x, y, z, ux, uz, half: k, index: -1, down: false, part });
  }

  /** One draw per kind of fence and part. */
  meshes(): THREE.Object3D[] {
    const r = mulberry32(77), out: THREE.Object3D[] = Object.values(this.flying);
    for (const kind of KINDS) {
      const shapes = kind === 'rail' || kind === 'snow' ? 6 : 3, shape = Array.from({ length: shapes }, (_, i) => panel(kind, r, i)), all = this.panels.filter((p) => p.kind === kind);
      for (const part of new Set(all.map((p) => p.part))) this.drawn.set(kind + part, shape.map((whole, k) => {
        const own = all.filter((p) => p.part === part).filter((_, i) => i % shapes === k), mesh = new Copies(whole, this.material, Math.max(1, own.length), { aPaint: new THREE.InstancedBufferAttribute(new Float32Array(own.length ? own.flatMap((p) => [...p.paint]) : [1, 1, 1]), 3) });
        own.forEach((p, i) => { p.index = i * shapes + k; mesh.place(i, p.matrix); });
        mesh.name = `fence-${kind}`;
        mesh.shown = own.length;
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
    const list = this.drawn.get(p.kind + p.part);
    if (!list) return;
    const mesh = list[p.index % list.length], i = Math.floor(p.index / list.length);
    mesh.place(i, up ? p.matrix : new THREE.Matrix4().makeScale(0, 0, 0).setPosition(p.x, p.y, p.z));
  }

  /** Draw only the parts near the camera. */
  hide(camera: THREE.Vector3, reach: number): void {
    for (const meshes of this.drawn.values()) for (const m of meshes) m.visible = m.boundingSphere!.distanceToPoint(camera) < reach;
  }

  get broken(): number { return this.panels.filter((p) => p.down).length; }

  update(car: Vehicle, dt: number): void {
    const { position: c, velocity: v, forward: f, right: s } = car;
    if (this.round.distanceToSquared(c) > 15 * 15) {
      this.round.copy(c);
      this.close = this.panels.filter((p) => p.down || (p.x - c.x) ** 2 + (p.z - c.z) ** 2 < 21 * 21);
    }
    const speed = v.length(), ahead = Math.min(speed * dt * 1.6, 1.2) + .06;
    for (const p of this.close) {
      const dx = p.x - c.x, dz = p.z - c.z, far = dx * dx + dz * dz;
      if (p.down) { if (far > AGAIN * AGAIN) this.show(p, true); continue; }
      if (far > 25 || c.y - p.y > HEIGHT[p.kind] || p.y - c.y > 1.8) continue;
      let hit = false;
      for (let k = -p.half; k <= p.half && !hit; k += p.half / 6) {
        const x = dx + p.ux * k, z = dz + p.uz * k;
        hit = Math.abs(x * f.x + z * f.z) < 2.05 + ahead && Math.abs(x * s.x + z * s.z) < .9 + ahead * .3;
      }
      if (!hit) continue;
      this.show(p, false);
      const across = Math.abs(v.x * -p.uz + v.z * p.ux) / Math.max(speed, .1), kept = 1 - COST * (.33 + .67 * across), slow = car.body.linvel();
      car.body.setLinvel({ x: slow.x * kept, y: slow.y, z: slow.z * kept }, true);
      this.burst(p, v);
      events.emit('breakable', { pos: this.near.set(p.x, p.y + .5, p.z).clone(), mesh: p.kind, category: 'fence', reaction: 'fly', speed: car.speedKmh, sound: p.kind === 'iron' ? 'iron' : 'wood', volume: Math.min(1, .3 + speed / 18), pitch: PITCH[p.kind] });
    }
    this.fly(car, dt);
  }

  private burst(p: Panel, v: THREE.Vector3): void {
    // a nudge tips the boards over, speed sends them flying
    const h = HEIGHT[p.kind], rnd = () => Math.random() - .5, wild = Math.min(1, .15 + v.length() / 14);
    for (let i = 0; i < 9 * p.half; i++) {
      if (this.bits.length >= BITS) this.bits.shift();
      const k = rnd() * 1.8 * p.half, up = Math.random();
      this.bits.push({
        p: new THREE.Vector3(p.x + p.ux * k, p.y + .2 + up * h * .8, p.z + p.uz * k), v: new THREE.Vector3(v.x * (.45 + Math.random() * .5) + rnd() * 4 * wild, (2 + Math.random() * 4.5) * wild, v.z * (.45 + Math.random() * .5) + rnd() * 4 * wild),
        q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(), Math.atan2(-p.uz, p.ux), rnd())), spin: new THREE.Vector3(rnd(), rnd(), rnd()).multiplyScalar(22 * wild), floor: p.y + .03, life: 6 + Math.random() * 3,
        size: p.kind === 'iron' ? new THREE.Vector3(.03, h * (.5 + Math.random() * .5), .03) : p.kind === 'logs' ? new THREE.Vector3(.13, .45, .13) : new THREE.Vector3(.09 + Math.random() * .06, h * (.3 + Math.random() * .6), .025),
        in: p.kind === 'iron' ? 'tin' : p.kind === 'picket' || (p.kind === 'gate' && Math.random() < .7) ? 'paint' : 'wood', paint: p.paint,
      });
    }
  }

  private fly(car: Vehicle, dt: number): void {
    const { bits, flying, o } = this;
    this.quiet += dt;
    const meshes = Object.values(flying);
    if (!bits.length && meshes.every((m) => !m.shown)) return;
    const turn = new THREE.Quaternion();
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i];
      if ((b.life -= dt) <= 0) { bits.splice(i, 1); continue; }
      b.v.y -= 9.8 * dt;
      b.p.addScaledVector(b.v, dt);
      const blow = b.p.distanceToSquared(car.position) < 16 ? bounce(b, car, dt) : 0;
      if (blow > 5 && this.quiet > .1) { this.quiet = 0; events.emit('thump', { strength: Math.min(.5, blow / 60) }); }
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
    for (const m of meshes) m.shown = 0;
    for (const b of bits) {
      const mesh = flying[b.in], i = mesh.shown++;
      o.position.copy(b.p);
      o.quaternion.copy(b.q);
      o.scale.copy(b.size).multiplyScalar(Math.min(1, b.life));
      o.updateMatrix();
      mesh.place(i, o.matrix);
      (mesh.geometry.getAttribute('aPaint') as THREE.InstancedBufferAttribute).setXYZ(i, ...b.paint);
    }
    for (const m of meshes) { m.visible = m.shown > 0; m.geometry.getAttribute('aPaint').needsUpdate = true; }
  }
}
