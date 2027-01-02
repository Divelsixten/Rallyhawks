// What lies between the trees: fallen trunks, stumps and mossy boulders. Only those around the camera are drawn.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { rock, type Nearby } from './nearby';
import { attribute, float, fract, mix, normalWorld, positionLocal, positionWorld, sin, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import type { PlantQuality } from '../look/quality';
import type { PathIndex } from './course';
import { LOOSE, type Boulder, type Boulders } from './boulders';
import { bedded, type Stone, type Stones } from './stones';
import { forestAt } from './forest';
import { groveAt } from './grove';
import { mulberry32, noise } from './relief';
import { HALF_WORLD } from './terrain';

type N = THREE.Node<'float'>;
type Rng = () => number;
interface Item { matrix: THREE.Matrix4; x: number; z: number }

/** A tapering limb through `points`; `cut` closes its ends with pale wood. aWood: 0 bark, 1 cut face. */
function limb(points: THREE.Vector3[], radii: number[], sides: number, cut: boolean, seed: number): { p: number[]; wood: number[] } {
  const p: number[] = [], wood: number[] = [], up = new THREE.Vector3(.13, 1, .21).normalize();
  const rings = points.map((q, i) => {
    const dir = points[Math.min(i + 1, points.length - 1)].clone().sub(points[Math.max(i - 1, 0)]).normalize(), a = new THREE.Vector3().crossVectors(dir, Math.abs(dir.y) > .9 ? new THREE.Vector3(1, 0, 0) : up).normalize(), b = new THREE.Vector3().crossVectors(dir, a);
    return Array.from({ length: sides }, (_, k) => {
      const t = k / sides * 6.2832, r = radii[i] * (.86 + .28 * noise(k * 1.7 + seed, i * .9));
      return q.clone().addScaledVector(a, Math.cos(t) * r).addScaledVector(b, Math.sin(t) * r);
    });
  });
  const tri = (w: number, ...v: THREE.Vector3[]) => v.forEach((q) => { p.push(q.x, q.y, q.z); wood.push(w); });
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < sides; k++) {
    const l = (k + 1) % sides;
    tri(0, rings[i][k], rings[i][l], rings[i + 1][k]);
    tri(0, rings[i][l], rings[i + 1][l], rings[i + 1][k]);
  }
  if (cut) for (const [ring, q, flip] of [[rings[0], points[0], true], [rings[rings.length - 1], points[points.length - 1], false]] as const) for (let k = 0; k < sides; k++) {
    const a = ring[k], b = ring[(k + 1) % sides];
    tri(1, q, flip ? b : a, flip ? a : b);
  }
  return { p, wood };
}

function shape(parts: { p: number[]; wood: number[] }[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(parts.flatMap((q) => q.p), 3));
  geo.setAttribute('aWood', new THREE.Float32BufferAttribute(parts.flatMap((q) => q.wood), 1));
  geo.computeVertexNormals();
  return geo;
}

/** A trunk of 1 m thickness-to-length proportion 1:26, lying along x, with the stubs of its boughs. */
function log(r: Rng): THREE.BufferGeometry {
  const at = (t: number) => new THREE.Vector3((t - .5) * 6, Math.sin(t * 3) * .07, Math.sin(t * 4.2 + 1) * .1), size = (t: number) => .23 - .11 * t;
  const parts = [limb([0, .15, .35, .55, .75, 1].map(at), [0, .15, .35, .55, .75, 1].map(size), 9, true, r() * 50)];
  for (let i = 0; i < 9; i++) {
    const t = .12 + r() * .85, a = r() * 4.2 - .5, l = .25 + r() ** 2 * .9, root = at(t);
    parts.push(limb([root, root.clone().add(new THREE.Vector3(l * .45, Math.sin(a) * l, Math.cos(a) * l))], [.045, .012], 4, false, i));
  }
  return shape(parts);
}

/** 1 m wide at the foot; sawn flat or snapped off in splinters. */
function stump(r: Rng, snapped: boolean): THREE.BufferGeometry {
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z), tall = snapped ? 1.5 : .85;
  const parts = [limb([v(0, -.4, 0), v(0, .08, 0), v(.02, .3, 0), v(.03, tall, .02)], [.72, .52, .4, .37], 10, true, r() * 50)];
  for (let i = 0; i < 5; i++) { const a = i * 1.26 + r(); parts.push(limb([v(Math.cos(a) * .3, .2, Math.sin(a) * .3), v(Math.cos(a) * .95, -.12, Math.sin(a) * .95)], [.17, .05], 5, false, i)); }
  if (snapped) for (let i = 0; i < 9; i++) { const a = i * .7, q = .3; const s = limb([v(Math.cos(a) * q, tall - .15, Math.sin(a) * q), v(Math.cos(a) * q * .9, tall + .2 + r() * .7, Math.sin(a) * q * .9)], [.1, .012], 4, false, i); parts.push({ p: s.p, wood: s.wood.map(() => .8) }); }
  return shape(parts);
}

function material(detail: THREE.DataTexture): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial(), p = positionWorld, l = positionLocal;
  const grain = texture(detail, vec2(p.x.add(p.y.mul(.7)), p.z.sub(p.y.mul(.6))).div(3.1)), fine = texture(detail, vec2(p.x.sub(p.y), p.z.add(p.y)).div(.9));
  const wood = attribute('aWood', 'float') as unknown as N;
  const ribs = sin(l.y.mul(47).add(l.z.mul(39)).add(grain.r.mul(9))).mul(.5).add(.5);
  const bark = mix(vec3(.05, .037, .028), vec3(.17, .125, .092), ribs.mul(.55).add(fine.g.mul(.5)).sub(.05));
  const face = mix(vec3(.2, .13, .07), vec3(.4, .285, .165), fract(l.y.mul(l.y).add(l.z.mul(l.z)).sqrt().mul(24)).mul(.6).add(fine.g.mul(.4)));
  const base = mix(bark, face, wood);
  // moss sits on everything that looks up, thickest where the ground is damp
  const moss = smoothstep(.62, .95, normalWorld.y.mul(.62).add(grain.r.mul(.55)).add(fine.g.mul(.16))).mul(float(1).sub(wood.mul(.7)));
  mat.colorNode = mix(base, mix(vec3(.052, .072, .018), vec3(.15, .17, .042), fine.g.mul(1.3).sub(.15)), moss.mul(.92));
  return mat;
}

/** A cylinder stands; a trunk lies along x. */
const ALONG = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI / 2);

export class Deadwood {
  readonly group = new THREE.Group();
  private readonly kinds: { items: Item[]; mesh: THREE.InstancedMesh }[] = [];
  private readonly settled = new THREE.Vector3(Infinity, 0, 0);
  private reach = 120;

  constructor(height: (x: number, z: number) => number, roads: PathIndex[], detail: THREE.DataTexture, private readonly stones: Stones, rapier: typeof RAPIER, world: RAPIER.World, boulders: Boulders, nearby: Nearby) {
    this.group.name = 'deadwood';
    const r = mulberry32(3391), o = new THREE.Object3D(), logs: Item[][] = [[], []], stumps: Item[][] = [[], []];
    const gap = (x: number, z: number) => Math.min(...roads.map((q) => { const n = q.nearest(x, z); return n.dist - n.half; }));
    const put = (list: Item[]) => { o.updateMatrix(); list.push({ matrix: o.matrix.clone(), x: o.position.x, z: o.position.z }); };
    for (let i = 0; i < 9000; i++) {
      const x = 180 + r() * (HALF_WORLD - 195), z = -HALF_WORLD + 15 + r() * (HALF_WORLD + 310), pick = r(), a = r(), b = r(), c = r(), yaw = r() * 6.283;
      const h = height(x, z), free = gap(x, z);
      if (forestAt(x, z, h) < .25 + c * .4 || free < 2.6) continue;
      o.scale.setScalar(1);
      if (pick < .6 && groveAt(roads[0].nearest(x, z)) > .3) continue; // understorey.ts
      if (pick < .3) {
        const s = .7 + a * .75, dx = Math.cos(yaw) * 3 * s, dz = -Math.sin(yaw) * 3 * s;
        if (Math.min(gap(x + dx, z + dz), gap(x - dx, z - dz)) < 2.2) continue;
        const h1 = height(x + dx, z + dz), h0 = height(x - dx, z - dz);
        o.position.set(x, Math.max(h, (h0 + h1) / 2) + .1 * s, z);
        o.rotation.set(0, yaw, Math.atan2(h1 - h0, 6 * s), 'YZX');
        o.scale.setScalar(s);
        put(logs[i % 2]);
        const lies = o.quaternion.clone().multiply(ALONG), up = o.position.y, trunk = () => rapier.ColliderDesc.cylinder(2.9 * s, .17 * s).setTranslation(x, up, z).setRotation(lies);
        if (free < 40) world.createCollider(trunk()); else nearby.add(x, z, trunk);
      } else if (pick < .6) {
        const s = .45 + a * .4;
        o.position.set(x, h - .03, z);
        o.rotation.set((b - .5) * .15, yaw, (c - .5) * .15, 'XYZ');
        o.scale.set(s, s * (.6 + b * .7), s);
        put(stumps[i % 2]);
        const stump = () => rapier.ColliderDesc.cylinder(.45 * s, .4 * s).setTranslation(x, h + .3 * s, z);
        if (free < 40) world.createCollider(stump()); else nearby.add(x, z, stump);
      } else {
        const s = .22 + a ** 3 * 1.5;
        o.rotation.set((b - .5) * .36, yaw, (c - .5) * .36, 'XYZ');
        const turn = bedded(o.quaternion, s * .8, x, z, height), lie: Stone = { x, y: h + s * .12, z, size: [s, s, s], turn, sort: i % 3 ? 'broken' : 'worn', warm: a * .3, moss: 1, solid: true }, moved = stones.add(lie);
        if (s < LOOSE.to) {
          const it: Boulder = { x, y: h + s * .12, z, size: s, yaw, tilt: (c - .5) * .36 }, tip = (b - .5) * .36;
          it.draw = () => {
            [lie.x, lie.y, lie.z] = [it.x, it.y, it.z];
            o.rotation.set(tip, it.yaw, it.tilt, 'XYZ');
            turn.copy(bedded(o.quaternion, s * .8, it.x, it.z, height));
            moved();
          };
          boulders.add(it);
        } else if (free < 40) world.createCollider(rock(rapier, lie)); else nearby.stone(lie);
      }
    }
    const woody = material(detail);
    const add = (items: Item[], geometry: THREE.BufferGeometry, mat: THREE.Material) => {
      const mesh = new THREE.InstancedMesh(geometry, mat, Math.max(1, items.length));
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.kinds.push({ items, mesh });
    };
    logs.forEach((q) => add(q, log(r), woody));
    stumps.forEach((q, i) => add(q, stump(r, i === 1), woody));
  }

  setQuality(q: PlantQuality): void {
    this.stones.setQuality(q);
    this.reach = 120 * q.reach;
    this.settled.x = Infinity;
  }

  /** After the camera moved. */
  update(camera: THREE.Camera): void {
    const { position: eye } = camera;
    this.stones.update(camera);
    if (Math.hypot(this.settled.x - eye.x, this.settled.z - eye.z) < 6) return;
    this.settled.copy(eye);
    for (const { items, mesh } of this.kinds) {
      mesh.count = 0;
      for (const q of items) if (Math.hypot(q.x - eye.x, q.z - eye.z) < this.reach) mesh.setMatrixAt(mesh.count++, q.matrix);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = mesh.count > 0;
    }
  }
}
