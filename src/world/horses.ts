// The herd as you see it (herd.ts decides what it does). One shape for all horses in three levels of detail, drawn in one
// go each. The processor mixes the pose of every horse from a table of the skeleton's matrices and hands them over in one
// small texture; the vertex shader bends the shape with it. No two coats are the same: the shape only says how bright the
// coat is there, and where dark points, white socks and hair are. The colours belong to the horse.
import * as THREE from 'three/webgpu';
import { Fn, attribute, cameraPosition, dot, float, int, ivec2, mix, normalLocal, normalWorld, normalize, positionWorld, saturate, smoothstep, texture, textureLoad, varying, vec3, vec4 } from 'three/tsl';
import type RAPIER from '@dimforge/rapier3d-compat';
import { publicUrl } from '../data';
import { events } from '../game/events';
import { WORLD_ONLY } from '../look/shadows';
import { ON_CHANGE } from '../look/buffers';
import { findPastures, GALLOP, Herd, STAND, TROT, type Horse } from './herd';
import { mulberry32 } from './numbers';
import type { Playground } from './playground';
import { inSight } from './sight';
import { HALF_WORLD, WATER_Y } from './terrain';
import type { PlantQuality } from '../look/quality';

type N = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;
interface Clip { first: number; frames: number; time: number; speed: number }
interface Level { count: number; indices: number; index: number; position: number; normal: number; coat: number; joints: number; weights: number }
interface Head { bones: number; clips: Record<'graze' | 'stand' | 'trot' | 'gallop', Clip>; rows: number; poses: number; unit: number; levels: Level[] }
export interface HorseModel { bones: number; clips: Clip[]; poses: Float32Array; levels: THREE.BufferGeometry[] }

/** The file of tools/convert/horse.ts. */
export function readModel(file: ArrayBuffer): HorseModel {
  const long = new DataView(file).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, long))) as Head, at = 4 + long;
  return {
    bones: head.bones, clips: [head.clips.graze, head.clips.stand, head.clips.trot, head.clips.gallop],
    poses: Float32Array.from(new Uint16Array(file, at + head.poses, head.rows * head.bones * 12), THREE.DataUtils.fromHalfFloat),
    levels: head.levels.map((l) => {
      const g = new THREE.BufferGeometry(), three = (a: Int8Array | Int16Array, by: number) => new THREE.BufferAttribute(Float32Array.from({ length: l.count * 3 }, (_, i) => a[Math.floor(i / 3) * 4 + i % 3] * by), 3);
      g.setIndex(new THREE.BufferAttribute(new Uint16Array(file, at + l.index, l.indices), 1));
      g.setAttribute('position', three(new Int16Array(file, at + l.position, l.count * 4), head.unit / 32767));
      g.setAttribute('normal', three(new Int8Array(file, at + l.normal, l.count * 4), 1 / 127));
      for (const [name, from] of [['aCoat', l.coat], ['aJoints', l.joints], ['aWeights', l.weights]] as const) g.setAttribute(name, new THREE.BufferAttribute(new Uint8Array(file, at + from, l.count * 4), 4, true));
      return g;
    }),
  };
}

/** Mixes the pose of a horse into `out`, 12 numbers per bone. */
export function mixPose(m: HorseModel, h: Pick<Horse, 'gait' | 'idle' | 'stride'>, out: Float32Array): void {
  const low = Math.min(GALLOP - 1, Math.floor(h.gait)), t = h.gait - low, n = m.bones * 12, { poses } = m;
  out.fill(0, 0, n);
  for (const [clip, share] of [[low, 1 - t], [low + 1, t]]) {
    if (share < .001) continue;
    const c = m.clips[clip], f = ((clip < TROT ? h.idle : h.stride) % 1) * c.frames, a = Math.floor(f) % c.frames, b = (a + 1) % c.frames, u = f - Math.floor(f);
    const from = (c.first + a) * n, to = (c.first + b) * n, x = share * (1 - u), y = share * u;
    for (let i = 0; i < n; i++) out[i] += poses[from + i] * x + poses[to + i] * y;
  }
}

/** Steps per second for a speed (m/s): a trot gets quicker, a gallop rather longer. */
export function steps(h: Pick<Horse, 'gait' | 'speed' | 'size'>): number {
  const trot = Math.min(1.75, Math.max(.95, h.speed / 2.6)), gallop = 1.75 + .05 * h.speed, k = Math.max(0, Math.min(1, h.gait - TROT));
  return (trot + (gallop - trot) * k) / Math.sqrt(h.size);
}

/** Coat, dark points, mane and tail (linear), then white socks and dapples 0..1, and how common. */
interface Coat { coat: number[]; points: number[]; hair: number[]; socks: number; dapple: number }
const COATS: Record<string, Coat> = {
  bay: { coat: [.095, .043, .021], points: [.014, .011, .01], hair: [.016, .012, .01], socks: .5, dapple: 0 },
  golden: { coat: [.255, .16, .078], points: [.045, .026, .015], hair: [.03, .02, .014], socks: .6, dapple: .15 },
  chestnut: { coat: [.135, .056, .026], points: [.085, .035, .017], hair: [.15, .07, .034], socks: 1, dapple: 0 },
  grey: { coat: [.2, .195, .184], points: [.085, .085, .088], hair: [.3, .27, .225], socks: .3, dapple: 1 },
  dark: { coat: [.05, .024, .014], points: [.01, .009, .009], hair: [.011, .01, .01], socks: .2, dapple: .1 },
  dun: { coat: [.27, .185, .105], points: [.03, .022, .017], hair: [.05, .036, .025], socks: 0, dapple: 0 },
  palomino: { coat: [.3, .2, .1], points: [.18, .115, .06], hair: [.6, .52, .38], socks: 1, dapple: .2 },
  black: { coat: [.02, .018, .018], points: [.009, .009, .01], hair: [.012, .011, .011], socks: 0, dapple: 0 },
  cream: { coat: [.56, .455, .325], points: [.44, .34, .24], hair: [.62, .55, .43], socks: .6, dapple: 0 },
};
const ORDER = ['bay', 'golden', 'grey', 'chestnut', 'dark', 'palomino', 'dun', 'black', 'cream', 'bay', 'chestnut'];

const COUNT = 9, MORE = 3; // texels of a horse besides its bones
const LEVELS = [26, 85, 720]; // m from the camera up to which each level is drawn
const SHADOWS = 110;

export class Horses {
  readonly group = new THREE.Group();
  /** A hoof strikes the ground. */
  onHoof: ((x: number, y: number, z: number, vx: number, vz: number, size: number) => void) | null = null;
  private herd: Herd | null = null;
  private model: HorseModel | null = null;
  private data!: Float32Array;
  private table!: THREE.DataTexture;
  private readonly meshes: { mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; who: THREE.InstancedBufferAttribute }[] = [];
  private readonly pose = new Float32Array(256 * 12);
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();
  private readonly ball = new THREE.Sphere();
  private readonly cells = new Map<number, boolean>();
  private near = 1;
  private wait = 10;
  private room: RAPIER.Cuboid | null = null;

  constructor(private readonly ground: Playground, private readonly rapier: typeof RAPIER, private readonly world: RAPIER.World, private readonly often?: number) {
    this.group.name = 'horses';
  }

  async load(): Promise<void> {
    const r = await fetch(publicUrl('data/horses.bin'));
    if (!r.ok) throw new Error(`horses.bin: HTTP ${r.status}`);
    const model = this.model = readModel(await r.arrayBuffer()), wide = model.bones * 3 + MORE;
    this.data = new Float32Array(wide * COUNT * 4);
    this.table = new THREE.DataTexture(this.data, wide, COUNT, THREE.RGBAFormat, THREE.FloatType);
    this.table.needsUpdate = true;
    const random = mulberry32(77);
    for (let i = 0; i < COUNT; i++) {
      const c = COATS[ORDER[i % ORDER.length]], at = (i * wide + model.bones * 3) * 4, tone = .85 + .3 * random();
      this.data.set([...c.coat.map((v) => v * tone), random() < c.socks ? .6 + .4 * random() : 0, ...c.points, c.dapple, ...c.hair, random()], at);
    }
    const material = this.look(model.bones);
    for (let i = 0; i < 4; i++) {
      // the last one only throws shadows
      const shape = model.levels[i === 3 ? 1 : i], g = new THREE.InstancedBufferGeometry(), who = new THREE.InstancedBufferAttribute(new Float32Array(COUNT), 1).setUsage(ON_CHANGE) as THREE.InstancedBufferAttribute;
      g.setIndex(shape.index);
      for (const [k, a] of Object.entries(shape.attributes)) g.setAttribute(k, a);
      g.setAttribute('aWho', who);
      g.instanceCount = 0;
      const mesh = new THREE.Mesh(g, material);
      mesh.name = `horses-${i}`;
      mesh.frustumCulled = mesh.visible = false;
      mesh.receiveShadow = i < 3;
      mesh.castShadow = i === 3;
      if (i === 3) mesh.layers.set(WORLD_ONLY);
      this.meshes.push({ mesh, who });
      this.group.add(mesh);
    }
  }

  setQuality(q: PlantQuality): void { this.near = Math.max(.7, q.reach); }

  private look(bones: number): THREE.Material {
    const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, side: THREE.DoubleSide }), row = int(attribute('aWho', 'float') as unknown as N);
    const texel = (col: unknown) => textureLoad(this.table, ivec2(col as never, row)) as unknown as V4;
    const own = (k: number) => varying(texel(int(bones * 3 + k))) as unknown as V4;
    const body = own(0), points = own(1), hair = own(2), coat = attribute('aCoat', 'vec4') as unknown as V4, local = attribute('position', 'vec3') as unknown as V3;
    mat.positionNode = Fn(() => {
      const joints = (attribute('aJoints', 'vec4') as unknown as V4).mul(255).add(.5).toVar(), weights = attribute('aWeights', 'vec4') as unknown as V4;
      const a = vec4(0).toVar(), b = vec4(0).toVar(), c = vec4(0).toVar();
      for (const k of ['x', 'y', 'z', 'w'] as const) {
        const col = int(joints[k] as unknown as N).mul(3).toVar(), w = weights[k];
        a.addAssign(texel(col).mul(w));
        b.addAssign(texel(col.add(1)).mul(w));
        c.addAssign(texel(col.add(2)).mul(w));
      }
      const p = vec4(local, 1), n = normalLocal;
      const turned = normalize(vec3(dot(a.xyz, n), dot(b.xyz, n), dot(c.xyz, n))) as unknown as V3;
      normalLocal.assign(turned as never);
      return vec3(dot(a, p), dot(b, p), dot(c, p));
    })() as never;
    const mask = varying(coat) as unknown as V4, at = varying(local) as unknown as V3, shade = mask.x.mul(1.45), isHair = smoothstep(.25, .45, mask.w), isEye = smoothstep(.75, .9, mask.w);
    // dapples: pale rounds over the barrel and the quarters, none on legs and head
    const spots = texture(this.ground.detail, at.zy.div(.55).add(hair.w)).g;
    const barrel = smoothstep(1, 1.25, at.y).mul(smoothstep(.95, .55, at.z)), dapples = smoothstep(.34, .72, spots).mul(barrel).mul(points.w);
    const tone = body.xyz.mul(shade).mul(float(1).add(dapples.mul(.38)).sub(barrel.mul(points.w).mul(.22)));
    const marked = mix(mix(tone, points.xyz.mul(shade.mul(.6).add(.5)), mask.y), vec3(.58, .54, .47).mul(shade.mul(.6).add(.4)), mask.z.mul(body.w)) as unknown as V3;
    const socksOff = mix(marked, points.xyz.mul(1.3), mask.z.mul(float(1).sub(body.w)).mul(.8)) as unknown as V3;
    const strands = hair.xyz.mul(mask.x.mul(1.5)) as unknown as V3;
    // low sun from behind shines through the edge of the coat
    const rim = float(1).sub(saturate(dot(normalWorld, normalize(cameraPosition.sub(positionWorld))))).pow(3).mul(.35).add(1);
    mat.colorNode = mix(mix(socksOff, strands, isHair), vec3(.008, .006, .005), isEye).mul(rim) as never;
    mat.roughnessNode = mix(mix(float(.66), float(.78), isHair), float(.12), isEye) as never;
    return mat;
  }

  /** Could a horse stand here? Looked up once per four metres. */
  private readonly open = (x: number, z: number): boolean => {
    const i = Math.round(x / 4), j = Math.round(z / 4), key = i * 4096 + j, known = this.cells.get(key);
    if (known !== undefined) return known;
    const { ground } = this, px = i * 4, pz = j * 4, y = ground.heightAt(px, pz), edge = HALF_WORLD - 30;
    let ok = Math.abs(px) < edge && Math.abs(pz) < edge && y > WATER_Y + .9 && ground.woodsAt(px, pz) < .12 && Math.abs(ground.heightAt(px + 3, pz) - ground.heightAt(px - 3, pz)) < 2.6 && Math.abs(ground.heightAt(px, pz + 3) - ground.heightAt(px, pz - 3)) < 2.6;
    if (ok) for (const list of [ground.course.loop, ...ground.course.forks]) for (const s of list) if ((s.x - px) ** 2 + (s.z - pz) ** 2 < 110) { ok = false; break; }
    // poles, houses, trunks, rocks: whatever a car would hit, and half a horse's width around it
    if (ok) this.world.intersectionsWithShape({ x: px, y: y + 1.2, z: pz }, { x: 0, y: 0, z: 0, w: 1 }, this.room ??= new this.rapier.Cuboid(2.8, 1.6, 2.8), () => ok = false, this.rapier.QueryFilterFlags.EXCLUDE_DYNAMIC, undefined, undefined, undefined, (c) => c.shape.type !== this.rapier.ShapeType.HeightField);
    this.cells.set(key, ok);
    return ok;
  };

  private begin(): Herd {
    const { road, course, trees, fenced } = this.ground;
    // far trees and all fences have no colliders
    for (const t of [...trees, ...fenced]) for (const dx of [-.8, .8]) for (const dz of [-.8, .8]) this.cells.set(Math.round((t.x + dx) / 4) * 4096 + Math.round((t.z + dz) / 4), false);
    const way = { length: course.length, at: (s: number) => { const q = road.sampleAt((s % course.length + course.length) % course.length); return { x: q.p.x, z: q.p.z, tx: q.dx, tz: q.dz }; } };
    return new Herd(way, this.open, findPastures(way, this.open), COUNT, Math.floor(Math.random() * 1e6), this.often);
  }
  /** For tests: where the herd can be. */
  get state(): Herd | null { return this.herd; }

  update(dt: number, camera: THREE.PerspectiveCamera, car: { x: number; z: number; s: number; speed: number }): void {
    const { model } = this;
    // what stands in the way can be asked for only once the physics has run
    if (!model || this.wait-- > 0) return;
    const herd = this.herd ??= this.begin(), eye = camera.position, { heightAt } = this.ground;
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    const ball = (x: number, z: number, r: number) => { this.ball.center.set(x, heightAt(x, z) + 1, z); this.ball.radius = r; return this.frustum.intersectsSphere(this.ball); };
    herd.update(dt, car, (x, z) => ball(x, z, 24) && inSight(heightAt, eye, x, z, 18, heightAt(x, z) + 2.4));
    const counts = [0, 0, 0, 0], wide = model.bones * 3 + MORE;
    herd.horses.forEach((h, i) => {
      const before = h.stride;
      h.idle = (h.idle + dt / model.clips[0].time * (.8 + .4 * h.nerve)) % 1;
      if (h.gait > STAND) h.stride += dt * steps(h);
      const d = Math.hypot(h.x - eye.x, h.z - eye.z), y = heightAt(h.x, h.z);
      if (h.gait > TROT + .4 && h.speed > 6) {
        if (d < 90 && h.stride >= 1) events.emit('stride', { pos: { x: h.x, y, z: h.z }, size: h.size });
        // four hooves per stride
        if (d < 160 && Math.floor(h.stride * 4) !== Math.floor(before * 4)) this.onHoof?.(h.x - Math.cos(h.yaw) * .6, y, h.z - Math.sin(h.yaw) * .6, Math.cos(h.yaw) * h.speed, Math.sin(h.yaw) * h.speed, h.size);
      }
      h.stride %= 1;
      const seen = d < LEVELS[2] && ball(h.x, h.z, 2.6), casts = d < SHADOWS;
      if (!seen && !casts) return;
      this.place(h, i, y, wide);
      const put = (k: number) => { const { who } = this.meshes[k]; who.setX(counts[k]++, i); };
      if (seen) put(d < LEVELS[0] * this.near ? 0 : d < LEVELS[1] * this.near ? 1 : 2);
      if (casts) put(3);
    });
    this.meshes.forEach(({ mesh, who }, k) => {
      mesh.visible = counts[k] > 0;
      mesh.geometry.instanceCount = counts[k];
      if (counts[k]) who.needsUpdate = true;
    });
    if (counts.some((n) => n)) this.table.needsUpdate = true;
  }

  /** Writes one horse's bones, already where they are in the world. */
  private place(h: Horse, i: number, y: number, wide: number): void {
    const { pose, data } = this, model = this.model!, { heightAt } = this.ground, fx = Math.cos(h.yaw), fz = Math.sin(h.yaw);
    mixPose(model, h, pose);
    // the slope under fore and hind legs, and the lean into the bend
    const rise = Math.max(-.5, Math.min(.5, (heightAt(h.x + fx * .8, h.z + fz * .8) - heightAt(h.x - fx * .8, h.z - fz * .8)) / 1.6)), k = h.size / Math.hypot(1, rise), lean = Math.tan(h.lean);
    // columns of the matrix: left, up, ahead
    const ax = [fx * k, rise * k, fz * k], ux = [-fx * rise * k - fz * lean * h.size, k, -fz * rise * k + fx * lean * h.size], lx = [fz * h.size, 0, -fx * h.size], at = [h.x, y - .02, h.z];
    for (let b = 0, o = i * wide * 4; b < model.bones; b++) for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) {
      const q = b * 12 + c;
      data[o++] = lx[r] * pose[q] + ux[r] * pose[q + 4] + ax[r] * pose[q + 8] + (c === 3 ? at[r] : 0);
    }
  }
}
