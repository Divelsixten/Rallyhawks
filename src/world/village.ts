// The village: lots along both sides of the road, each with its house, gate, fence, sheds and garden. Fences break when
// the car drives into them; houses and sheds stand.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PlantQuality } from '../look/quality';
import type { Vehicle } from '../sim/vehicle';
import type { Course, PathIndex } from './course';
import type { Tree } from './forest';
import { Fences, gate, type FenceKind } from './fences';
import { house, porch, shed, type HouseSpec } from './houses';
import { CLOTH, Mesher, PAINT, TIN, WOOD, type Rgb } from './mesher';
import { loadProps, pedestal, PEDESTAL, PROPS, shop, type Prop, type Spot } from './square';
import { mulberry32 } from './relief';
import { WATER_Y } from './terrain';
import { inSight } from './sight';
import { chimneySmoke, villageMaterial } from './villageLook';

/** Metres from the road's edge to the fences. */
const VERGE = 2.8;
const RAW: Rgb = [.5, .5, .5];
const TRIMS: Rgb[] = [[.15, .27, .37], [.13, .35, .38], [.18, .34, .21], [.24, .41, .5], [.62, .6, .54], [.36, .17, .1]];
const LIME: Rgb[] = [[.76, .74, .68], [.72, .71, .67], [.5, .62, .68], [.72, .64, .46]];
const BOARDS: Rgb[] = [[.62, .47, .22], [.24, .4, .3], [.27, .42, .5], [.5, .3, .19], [.6, .57, .48]];
const LOGS: Rgb[] = [[.46, .4, .35], [.55, .5, .46], [.38, .32, .28]];

/** Parked vehicles and fences are drawn this far (m): beyond they are a few pixels in the haze. */
const SHOWN = 380;
/** And from here on the houses go without their window bars, the sides of their boards and the like (mesher.ts): at most a sixth of a pixel wide on a screen of 1080 lines. */
const AWAY = 600;

export class Village {
  readonly group = new THREE.Group();
  readonly built: { x: number; z: number; r: number }[] = [];
  /** Where feet and wheels keep the grass down: discs of radius r, strength k 0..1. */
  readonly worn: { x: number; z: number; r: number; k: number }[] = [];
  readonly trees: Tree[] = [];
  /** Where the downloaded models stand. */
  readonly spots: Spot[] = [];
  private readonly lots: { near: THREE.Mesh; far: THREE.Mesh; away: THREE.Mesh; x: number; z: number; wide: number; top: number }[] = [];
  private readonly settled = new THREE.Vector3(Infinity, 0, 0);
  private reach = 80;
  private readonly props: { mesh: THREE.Object3D; spots: Spot[] }[] = [];
  readonly fences: Fences;

  constructor(course: Course, private readonly height: (x: number, z: number) => number, roads: PathIndex[], private readonly detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World) {
    this.group.name = 'village';
    const r = mulberry32(911), { loop, length, village: [from, to], square } = course, wood = villageMaterial(detail), tops: THREE.Vector3[] = [];
    const fences = this.fences = new Fences(detail);
    const some = <T>(list: readonly T[]) => list[Math.floor(r() * list.length)], turn = new THREE.Quaternion(), yAxis = new THREE.Vector3(0, 1, 0);
    // along the square the left side of the street is the lane behind the monument
    const at = (s: number, side = 1) => {
      const round = side < 0 && s > square.from && s < square.to, path = round ? square.path : loop, last = path.length - 1;
      const u = round ? (24 + (s - square.from) / (square.to - square.from) * (path[last].s - 48)) / path[last].s * last : s / length * loop.length, i = Math.floor(u), t = u - i, a = path[i], b = path[(i + 1) % path.length], q = (k: 'x' | 'z' | 'tx' | 'tz' | 'half') => a[k] + (b[k] - a[k]) * t;
      return { x: q('x'), z: q('z'), tx: q('tx'), tz: q('tz'), half: q('half') };
    };
    const beside = (s: number, lateral: number): [number, number] => { const f = at(s, lateral); return [f.x - f.tz * lateral, f.z + f.tx * lateral]; };
    const free = (x: number, z: number, radius: number, gap = 1.5) => roads.every((q) => { const n = q.nearest(x, z); return n.dist - n.half > radius + gap; });
    const taken = this.built, clash = (x: number, z: number, radius: number) => taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + radius);
    const solid = (x: number, y: number, z: number, yaw: number, a: number, b: number, c: number) => world.createCollider(rapier.ColliderDesc.cuboid(a / 2, b / 2, c / 2).setTranslation(x, y + b / 2, z).setRotation(turn.setFromAxisAngle(yAxis, yaw)));
    /** Lowest and highest ground under a turned rectangle. */
    const ground = (x: number, z: number, yaw: number, a: number, c: number) => {
      const h = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => { const p = i * a / 2, q = j * c / 2; return height(x + p * Math.cos(yaw) + q * Math.sin(yaw), z - p * Math.sin(yaw) + q * Math.cos(yaw)); }));
      return [Math.min(...h), Math.max(...h)];
    };
    const tree = (x: number, z: number) => {
      if (clash(x, z, 1.6) || !free(x, z, 0, 4) || height(x, z) < WATER_Y + 1) return;
      const y = height(x, z), scale = .6 + r() * .5;
      taken.push({ x, z, r: .8 });
      const solid = world.createCollider(rapier.ColliderDesc.cylinder(2, .16 * scale).setTranslation(x, y + 1.8, z));
      this.trees.push({ solid, x, y: y - .12, z, yaw: r() * 6.283, scale, stretch: .9 + r() * .25, tone: .85 + r() * .3, lean: (r() - .5) * .1, variant: r() < .12 ? 3 : r() < .6 ? 5 : 6 });
    };
    let m = new Mesher(r);
    const flush = () => {
      if (!m.pos.length) return;
      const [near, far, away] = m.build().map((g, i) => {
        const mesh = new THREE.Mesh(g, wood);
        mesh.name = ['houses', 'houses-far', 'houses-away'][i];
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.visible = i === 1;
        this.group.add(mesh);
        return mesh;
      }), { center: { x, z }, radius: wide } = near.geometry.boundingSphere!;
      near.geometry.computeBoundingBox();
      this.lots.push({ near, far, away, x, z, wide, top: near.geometry.boundingBox!.max.y });
      m = new Mesher(r);
    };
    /** Something small at x, z on the ground, if there is room. */
    const place = (x: number, z: number, yaw: number, a: number, h: number, c: number, build: (deep: number) => void, wedge = false): boolean => {
      const radius = Math.hypot(a, c) / 2 * .85;
      if (!wedge && clash(x, z, radius) || !free(x, z, wedge ? .3 : radius)) return false;
      const [low, high] = ground(x, z, yaw, a, c);
      if (low < WATER_Y + .7) return false;
      taken.push({ x, z, r: radius });
      m.ground = high;
      m.at(x, high, z, yaw, () => build(high - low + .2));
      if (h > .7) solid(x, low, z, yaw, a, h + high - low, c);
      return true;
    };
    const dwelling = (x: number, z: number, dx: number, dz: number, spec: Omit<HouseSpec, 'deep'>): number | null => {
      const { w, d, h, front } = spec, yaw = front === 'long' ? Math.atan2(dx, dz) : Math.atan2(-dz, dx), radius = Math.hypot(w, d) / 2 * .86;
      const [low, high] = ground(x, z, yaw, w, d);
      if (high - low > 2.4 || low < WATER_Y + .8 || clash(x, z, radius) || !free(x, z, Math.min(w, d) / 2, 2)) return null;
      taken.push({ x, z, r: radius });
      const s = { ...spec, deep: high - low + .35 }, y = high - .12;
      m.ground = y;
      m.at(x, y, z, yaw, () => {
        const top = house(m, s);
        if (r() < .45) tops.push(new THREE.Vector3(...top).applyAxisAngle(yAxis, yaw).add(new THREE.Vector3(x, y, z)));
        if (!s.fine) return;
        if (s.porch === 'back') m.at(-w * .18, 0, -d / 2, Math.PI, () => porch(m, 2.7, 1.9, s));
        else m.at(-w / 2, 0, -d * .12, -Math.PI / 2, () => porch(m, 2.5, 1.9, s));
      });
      for (let i = -1; i <= 1; i++) this.worn.push({ x: x + i * w * .3 * Math.cos(yaw), z: z - i * w * .3 * Math.sin(yaw), r: d * .62, k: 1 });
      solid(x, low, z, yaw, w + .3, high - low + .5 + h + d * .16, d + .3);
      const [px, pz, pa, pc] = s.porch === 'back' ? [-w * .18, -d / 2 - .95, 2.7, 1.9] : [-w / 2 - .95, -d * .12, 1.9, 2.5];
      if (s.fine) solid(x + px * Math.cos(yaw) + pz * Math.sin(yaw), low, z - px * Math.sin(yaw) + pz * Math.cos(yaw), yaw, pa, high - low + 2.9, pc);
      return yaw;
    };
    const style = (): Omit<HouseSpec, 'deep' | 'front' | 'fine' | 'porch'> => {
      const q = r(), wall = q < .45 ? 'log' : q < .75 ? 'plaster' : 'board';
      return { w: 7.6 + r() * 2.8, d: 6 + r() * 1.3, h: 2.35 + r() * .35, wall, roof: r() < .66 ? 'slate' : 'tin', tint: some(wall === 'log' ? LOGS : wall === 'plaster' ? LIME : BOARDS), trim: some(TRIMS) };
    };

    /** One of the models, if there is room for it. */
    const stand = (prop: Prop, x: number, z: number, yaw: number): boolean => {
      const [a, h, c] = PROPS[prop], long = a / 2 * .72, dx = Math.cos(yaw), dz = -Math.sin(yaw);
      if (!place(x, z, yaw, a, h, c, () => {})) return false;
      const front = height(x + dx * long, z + dz * long), back = height(x - dx * long, z - dz * long), right = height(x - dz * c * .4, z + dx * c * .4), left = height(x + dz * c * .4, z - dx * c * .4);
      this.spots.push({ prop, x, y: (front + back) / 2, z, yaw, pitch: Math.atan2(front - back, 2 * long), roll: Math.atan2(left - right, c * .8) });
      return true;
    };

    // the monument looks at those who come from the forest
    {
      const { x, z } = square, enter = at(square.from + 10), yaw = Math.atan2(enter.x - x, enter.z - z), y = height(x, z), iron: Rgb = [1, 1, 1], ring = 15, wide = 5;
      taken.push({ x, z, r: 6 });
      m.ground = y;
      m.at(x, y, z, yaw, () => {
        pedestal(m, .5);
        for (const a of [.75, -.75]) m.at(Math.sin(a) * 3.8, 0, Math.cos(a) * 3.8, a + Math.PI, () => bench(m));
      });
      solid(x, y - .5, z, yaw, 3.2, 1, 3.2);
      solid(x, y, z, yaw, 1.9, 5.7, 1.9);
      this.spots.push({ prop: 'lenin', x, y: y + PEDESTAL - .05, z, yaw: yaw - Math.PI / 2, pitch: 0, roll: 0 });
      const post = (i: number): [number, number] => { const a = yaw + (i + .5) / ring * Math.PI * 2; return [x + Math.sin(a) * wide, z + Math.cos(a) * wide]; };
      for (let i = 0; i < ring - 1; i++) fences.add('iron', post(i), post(i + 1), height, iron, r); // the gap is the way in
      this.worn.push({ x: x + Math.sin(yaw) * 3, z: z + Math.cos(yaw) * 3, r: 3.4, k: .9 });
    }
    // on the outer side: the bus stop, the shop and whoever stops there
    const [sq0, sq1] = [square.from + 33, square.to - 3], middle = (sq0 + sq1) / 2 - 1;
    {
      const f = at(middle), ox = -f.tz, oz = f.tx, inward = Math.atan2(-ox, -oz), [x, z] = beside(middle, f.half + 13);
      place(x, z, inward, 10.5, 5, 6.4, (d) => { shop(m, 10.5, 6.4, d + .2); });
      for (let i = -2; i <= 2; i++) this.worn.push({ x: x - ox * 7 + f.tx * i * 6, z: z - oz * 7 + f.tz * i * 6, r: 6, k: .95 });
      const beyond = (s: number, out: number, turned: number, prop: Prop) => { const g = at(s); return stand(prop, ...beside(s, g.half + out), Math.atan2(-g.tz, g.tx) + turned); };
      beyond(sq0 + 6, 4.4, 0, 'busstop');
      for (const i of [-3, 0, 3]) { const [bx, bz] = beside(sq0 + 6 + i, at(sq0 + 6).half + 3); this.worn.push({ x: bx, z: bz, r: 3.6, k: .9 }); }
      beyond(sq1 - 4, 5.2, Math.PI + .06, 'kamaz');
    }
    /** Vehicles behind the gates, one in every few yards. */
    const parked: (Prop | null)[] = ['niva', null, 'uaz', null, null, 'moskvich', null, 'mtz', null, 'niva', null, null];

    let lot = 0;
    for (const side of [-1, 1]) for (let s0 = from + 5; s0 < to - 18;) {
      const room = side > 0 && s0 < sq1 ? sq0 - s0 : 99;
      if (room < 17) { s0 = sq1 + 2; continue; }
      const long = Math.min(20 + r() * 7, room), s1 = s0 + long, base = style(), front = r() < .58 ? 'gable' : 'long' as const, face = front === 'gable' ? base.d : base.w, deepness = front === 'gable' ? base.w : base.d;
      // the yard, its gate and the porch lie on the side the house turns its back to: behind +z for a gable house, -x otherwise
      const f = at(s0 + long / 2, side), ox = -f.tz * side, oz = f.tx * side; // away from the road
      const back = front === 'gable' ? [oz, -ox] : [oz, -ox], toward = back[0] * f.tx + back[1] * f.tz > 0 ? 1 : -1;
      const sh = toward > 0 ? s0 + face / 2 + .8 : s1 - face / 2 - .8, line = (s: number) => at(s, side).half + VERGE;
      const set = r() < .42 ? .35 : 1.6 + r() * 2.8, [hx, hz] = beside(sh, side * (line(sh) + set + deepness / 2)), g = at(sh, side), gx = -g.tz * side, gz = g.tx * side;
      const yaw = dwelling(hx, hz, -gx, -gz, { ...base, front, fine: true, porch: front === 'gable' ? 'back' : 'left' });
      const paint = r() < .5 ? base.trim : ([.62, .6, .55] as Rgb), kind: FenceKind = r() < .55 ? 'picket' : r() < .7 ? 'tall' : 'rail';
      const lane = sh + toward * (face / 2 + 2.6); // middle of the gate
      const facing = (s: number) => { const q = at(s, side); return Math.atan2(q.tz * side, -q.tx * side); }; // +z looks at the road

      // the gate
      const [ax, az] = beside(lane, side * line(lane));
      // drawn into nothing here, only to keep the seed's order of everything after it; the real one is a fence panel that breaks
      if (yaw !== null && place(ax, az, facing(lane), 3.4, 0, .3, () => gate(new Mesher(r), 3.4, paint, r() < .5), true)) {
        const a = beside(lane + side * 1.7, side * line(lane)), b = beside(lane - side * 1.7, side * line(lane));
        fences.add('gate', a, b, height, paint, () => .5);
      }
      for (let l = -2; l < 13; l += 1.5) this.worn.push({ x: ax + ox * l, z: az + oz * l, r: 2.6 + Math.max(0, l) * .1, k: .9 - Math.max(0, l) * .03 });
      this.worn.push({ x: ax + ox * 9, z: az + oz * 9, r: 9, k: .45 });
      // the fence in front, broken where gate and house stand
      const flush0 = set < 1 && yaw !== null, blocked = (s: number) => (yaw !== null && Math.abs(s - lane) < 2.6) || (flush0 && Math.abs(s - sh) < face / 2 + .6);
      for (let s = s0; s < s1 - 1.9; s += 2) if (!blocked(s + 1) && free(...beside(s + 1, side * line(s + 1)), 0, 1.6)) fences.add(kind, beside(s, side * line(s)), beside(s + 2, side * line(s + 2)), height, paint, r);
      // and between the neighbours
      const deep = 14 + r() * 8;
      for (let l = 0; l < deep; l += 2) {
        const p = beside(s1, side * (line(s1) + l)), q = beside(s1, side * (line(s1) + l + 2));
        if (free(...q, 0, 2) && !clash(...p, .4) && !clash(...q, .4) && height(...q) > WATER_Y + .6) fences.add(r() < .8 ? 'tall' : 'rail', p, q, height, RAW, r);
      }

      const yard = (s: number, l: number): [number, number, number] => [...beside(s, side * (line(s) + l)), facing(s)];
      const put = (s: number, l: number, turned: number, a: number, h: number, c: number, build: (deep: number) => void) => { const [x, z, y] = yard(s, l); return place(x, z, y + turned, a, h, c, build); };
      const prop = yaw !== null ? parked[lot++ % parked.length] : null;
      if (prop) for (const l of [5, 6.5, 8.5, 11]) { const [x, z, y] = yard(lane + toward * .4, l); if (stand(prop, x, z, y + (r() < .6 ? -Math.PI / 2 : Math.PI / 2) + (r() - .5) * .25)) break; }
      const open = lane, behind = set + deepness;
      put(open + toward * 1.5, 13 + r() * 6, r() < .4 ? Math.PI / 2 * -toward : 0, 5 + r() * 2.5, 2.7, 3.6 + r(), (d) => shed(m, 5.6, 3.8, 2.6 + r() * .4, some(['slate', 'tin']), d));
      put(sh, behind + 9 + r() * 3, r() * .3, 1.2, 2.1, 1.3, (d) => shed(m, 1.15, 1.25, 2.1, 'tin', d));
      const pile = 4 + r() * 3;
      if (r() < .75 && put(lane + toward * 3.4, pile, Math.PI / 2, 2.2, .5, .8, () => {})) fences.add('logs', beside(lane + toward * 3.4, side * (line(lane) + pile - 1)), beside(lane + toward * 3.4, side * (line(lane) + pile + 1)), height, [1, 1, 1], r);
      if (r() < .3) put(lane + toward * 4.6, 3.4, 0, 1.5, 1.1, 1.5, () => well(m, paint));
      if (r() < .55) put(sh - toward * face * .1, -.55 + (flush0 ? 0 : -.1), 0, 1.7, .5, .5, () => bench(m));
      if (r() < .5) put(lane + toward * 2.5, 9.5, .3, 5, .4, .4, () => m.either(() => laundry(m)));
      if (r() < .4) put(sh, behind + 4.5, r() * 6, 2.6, 1.9, 2.6, () => haystack(m));
      if (yaw !== null && r() < .7) put(lane + toward * 5.2, 6 + r() * 4, 0, 5.4, .5, 6, () => m.either(() => garden(m)));
      if (r() < .5) { const [x, z] = yard(lane - toward * .5, 3 + r() * 4); for (let i = 0; i < 3 + r() * 4; i++) { const a = x + (r() - .5) * 5, b = z + (r() - .5) * 5; if (free(a, b, 0, 3.2)) { m.ground = height(a, b); m.at(a, m.ground, b, r() * 6.28, () => m.either(() => hen(m))); } } }
      for (let i = 0; i < 4; i++) if (r() < .62) tree(...beside(s0 + 2 + r() * (long - 4), side * (line(s0) + (i ? 9 + r() * 24 : 3 + r() * 5))));
      s0 = s1;
      flush();
    }
    // a second row, only seen between the first
    for (const side of [-1, 1]) for (let s = from + 12; s < to - 10; s += 17 + r() * 14) {
      const f = at(s, side), out = f.half + 36 + r() * 26, [x, z] = beside(s, side * out), a = Math.atan2(f.tx, -f.tz) + (r() - .5) * .5;
      dwelling(x, z, -Math.sin(a) * side, Math.cos(a) * side, { ...style(), front: r() < .5 ? 'gable' : 'long', fine: false, porch: 'back' });
      if (m.pos.length > 60_000) flush();
      for (let i = 0; i < 2; i++) tree(x + (r() - .5) * 26, z + (r() - .5) * 26);
    }
    flush();
    this.group.add(...fences.meshes(), chimneySmoke(tops, detail));
  }

  /** Adds the downloaded models; the village drives the same without them. */
  async furnish(): Promise<void> {
    const props = await loadProps(this.spots, this.detail);
    this.props.push(...props.children.map((mesh) => ({ mesh, spots: this.spots.filter((s) => s.prop === mesh.name) })));
    this.group.add(props);
    this.settled.x = Infinity;
  }

  /** Fence panels that lie on the ground. */
  get broken(): number { return this.fences.broken; }

  /** Before the physics step: fences in the car's way give in. */
  collide(car: Vehicle, dt: number): void { this.fences.update(car, dt); }

  setQuality(q: PlantQuality): void {
    this.reach = 80 * q.reach;
    this.settled.x = Infinity;
  }

  /** After the camera moved: carvings, single boards and small things only close by. */
  update({ position: eye }: THREE.Camera): void {
    if (this.settled.distanceTo(eye) < 3) return;
    this.settled.copy(eye);
    for (const l of this.lots) {
      const d = Math.hypot(l.x - eye.x, l.z - eye.z), seen = d < this.reach || inSight(this.height, eye, l.x, l.z, l.wide, l.top);
      l.near.visible = d < this.reach;
      l.far.visible = seen && d >= this.reach && d < AWAY;
      l.away.visible = seen && d >= this.reach && d >= AWAY;
    }
    for (const { mesh, spots } of this.props) mesh.visible = spots.some((s) => Math.hypot(s.x - eye.x, s.z - eye.z) < SHOWN && inSight(this.height, eye, s.x, s.z, 3, s.y + 4));
    this.fences.hide(eye, SHOWN);
  }
}

/** Potatoes and cabbages on earthed-up rows. */
function garden(m: Mesher): void {
  const r = m.r, earth: Rgb = [.17, .11, .07];
  for (let i = 0; i < 6; i++) {
    const x = (i - 2.5) * .9, low = r() < .35;
    for (const side of [-1, 1]) m.at(x, .02, 0, side > 0 ? 0 : Math.PI, () => m.quad([0, .17, 2.9], [.36, -.12, 3], [.36, -.12, -3], [0, .17, -2.9], [[0, 0], [0, .4], [6, .4], [6, 0]], CLOTH, earth));
    for (let z = -2.6; z < 2.7; z += low ? .55 : .42) {
      const n = low ? 6 : 7, h = low ? .14 : .28 + r() * .16, k = .8 + r() * .4, leaf: Rgb = low ? [.3 * k, .4 * k, .24 * k] : [.13 * k, .24 * k, .07 * k], turn = r() * 6;
      for (let j = 0; j < n; j++) m.at(x, .15, z + (r() - .5) * .1, turn + j * 6.283 / n, () => {
        const a = low ? .13 : .1, l = low ? .2 : .24;
        m.quad([-.02, 0, 0], [a, h * .6, l * .55], [0, h, l], [-a, h * .6, l * .55], [[0, 0], [.1, .1], [.2, 0], [.1, -.1]], CLOTH, leaf, 1, [[0, 1, .2], [.3, 1, .2], [0, 1, .4], [-.3, 1, .2]]);
        m.quad([-.02, 0, 0], [-a, h * .6, l * .55], [0, h, l], [a, h * .6, l * .55], [[0, 0], [.1, .1], [.2, 0], [.1, -.1]], CLOTH, leaf, 1, [[0, 1, .2], [-.3, 1, .2], [0, 1, .4], [.3, 1, .2]]);
      });
    }
  }
}

function hen(m: Mesher): void {
  const r = m.r, c: Rgb = r() < .5 ? [.72, .69, .62] : r() < .6 ? [.42, .2, .09] : [.13, .11, .1], pecks = r() < .5, red: Rgb = [.55, .06, .04];
  // rings from tail to beak: x, y, radius
  const rings: [number, number, number][] = pecks ? [[-.2, .38, .02], [-.13, .32, .075], [-.02, .25, .11], [.09, .23, .085], [.17, .15, .045], [.21, .08, .035], [.24, .05, .004]] : [[-.21, .4, .02], [-.14, .33, .075], [-.02, .25, .11], [.09, .27, .085], [.14, .37, .045], [.17, .44, .04], [.24, .43, .004]];
  const n = 8, at = (j: number, i: number): [number, number, number] => { const a = i / n * 6.2832; return [rings[j][0], rings[j][1] + Math.cos(a) * rings[j][2], Math.sin(a) * rings[j][2] * .8]; };
  const out = (i: number): [number, number, number] => { const a = i / n * 6.2832; return [0, Math.cos(a), Math.sin(a)]; };
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) m.quad(at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i), [[0, 0], [0, .1], [.1, .1], [.1, 0]], CLOTH, j === rings.length - 2 ? [.5, .33, .1] : c, 2, [out(i), out(i + 1), out(i + 1), out(i)]);
  m.box(rings[5][0], rings[5][1] + .045, 0, .07, .04, .012, CLOTH, red);
  for (const z of [-.04, .04]) m.box(0, .08, z, .012, .16, .012, CLOTH, [.5, .33, .1], 'y');
}

function well(m: Mesher, paint: Rgb): void {
  for (let j = 0; j < 5; j++) for (const [yaw, k] of [[0, 1], [0, -1], [Math.PI / 2, 1], [Math.PI / 2, -1]]) m.at(0, 0, 0, yaw, () => m.log(-.66, .66, .08 + j * .17 + (yaw ? .08 : 0), k * .5, .09, WOOD, RAW, 6));
  for (const side of [-1, 1]) m.box(side * .55, 1.1, 0, .1, 2.2, .1, WOOD, RAW, 'y');
  m.log(-.6, .6, 1.35, 0, .09, WOOD, RAW);
  for (const side of [0, Math.PI]) m.at(0, 2.45, 0, side, () => { for (let i = 0; i < 7; i++) m.box((i - 3) * .23, 0, .42, .22, .025, .95, PAINT, paint, 'z'); }, .62);
}

function bench(m: Mesher): void {
  m.box(0, .45, 0, 1.7, .05, .34, WOOD, [.56, .52, .48]);
  for (const x of [-.65, .65]) m.box(x, .1, 0, .12, .7, .28, WOOD, RAW, 'y');
}

function laundry(m: Mesher): void {
  const r = m.r, colours: Rgb[] = [[.78, .76, .72], [.6, .2, .16], [.25, .36, .55], [.75, .62, .3], [.7, .72, .74]];
  for (const x of [-2.4, 2.4]) m.box(x, .9, 0, .08, 2.2, .08, WOOD, RAW, 'y');
  m.box(0, 1.9, 0, 4.8, .012, .012, TIN, [.3, .3, .3]);
  for (let x = -2.1; x < 1.9;) {
    const w = .4 + r() * .7, h = .5 + r() * .7, c = colours[Math.floor(r() * colours.length)], b = .06 + r() * .12;
    for (const back of [false, true]) {
      const p = [[x, 1.9 - h, b], [x + w, 1.9 - h, b * .6], [x + w, 1.9, 0], [x, 1.9, 0]] as [number, number, number][];
      m.quad(...((back ? [p[1], p[0], p[3], p[2]] : p) as [typeof p[0], typeof p[0], typeof p[0], typeof p[0]]), [[0, 0], [w, 0], [w, h], [0, h]], CLOTH, c);
    }
    x += w + .1 + r() * .3;
  }
}

function haystack(m: Mesher): void {
  const n = 14, rings = [[1.35, -.1], [1.42, .45], [1.2, 1.1], [.72, 1.7], [.12, 2.05]], bump = Array.from({ length: n * rings.length }, () => .9 + m.r() * .2);
  const at = (j: number, i: number): [number, number, number] => { const a = i / n * 6.2832, q = rings[j][0] * bump[j * n + i % n]; return [Math.cos(a) * q, rings[j][1], -Math.sin(a) * q]; };
  for (let j = 0; j < rings.length - 1; j++) for (let i = 0; i < n; i++) {
    const q = [at(j, i), at(j, i + 1), at(j + 1, i + 1), at(j + 1, i)] as [[number, number, number], [number, number, number], [number, number, number], [number, number, number]];
    m.quad(...q, [[0, i * .3], [0, i * .3 + .3], [.7, i * .3 + .3], [.7, i * .3]], CLOTH, [.56, .43, .2], 3, q.map(([x, y, z]) => [x, .5 + y * .3, z]) as unknown as typeof q);
  }
}
