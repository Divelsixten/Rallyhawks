// Stand-ins for the village and the forest: right in size, place and collision, not in detail.
// They are here to prove the course; proper models replace them later.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course, PathIndex, Station } from './course';
import { noise, sat } from './relief';
import { spruce, spruceMaterial } from './spruce';
import { HALF_WORLD, WATER_Y } from './terrain';

type Height = (x: number, z: number) => number;
type Rng = () => number;

/** 0..1: conifers on the mountain foot and around the forest descent. */
export function forestAt(x: number, z: number, h: number): number {
  const foot = sat((h - 58) / 10) * sat((x - 230) / 60) * sat((330 - z) / 60);
  const descent = sat((x - 520) / 50) * sat((z + 250) / 40) * sat((330 - z) / 50) * sat((h - 27) / 8);
  return sat(Math.max(foot, descent) * 1.5 + noise(x / 47, z / 47) * .9 - .75);
}

function instances(name: string, geometry: THREE.BufferGeometry, material: THREE.Material, list: THREE.Matrix4[], tints: THREE.Color[]): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, material, list.length);
  mesh.name = name;
  list.forEach((m, i) => {
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, tints[i]);
  });
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  return mesh;
}

function conifer(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const part = (geo: THREE.BufferGeometry, y: number, colour: string) => {
    geo.translate(0, y, 0);
    const c = new THREE.Color(colour), n = geo.getAttribute('position').count;
    geo.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => c.toArray()[i % 3]), 3));
    parts.push(geo);
  };
  part(new THREE.CylinderGeometry(.12, .2, 1.8, 5, 1, true), .7, '#5b4a3a');
  part(new THREE.ConeGeometry(1.75, 3.6, 7, 1, true), 3.1, '#3f4f38');
  part(new THREE.ConeGeometry(1.35, 3.2, 7, 1, true), 5.1, '#4a5a3e');
  part(new THREE.ConeGeometry(.85, 3, 7, 1, true), 7.2, '#566546');
  return mergeGeometries(parts);
}

/** Where `real` says so, the trees are the finished spruces. Trees in square groves, so whole groves drop out of the view and the shadow maps. */
export function buildForest(height: Height, roads: PathIndex[], rng: Rng, rapier: typeof RAPIER, world: RAPIER.World, real: (x: number, z: number) => boolean): THREE.Group {
  const group = new THREE.Group();
  group.name = 'forest-placeholder';
  const spruces = [0, 1, 2].map(() => ({ at: [] as THREE.Matrix4[], tint: [] as THREE.Color[] }));
  const groves = new Map<string, { at: THREE.Matrix4[]; tint: THREE.Color[] }>();
  const geometry = conifer();
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, vertexColors: true, flatShading: true });
  const o = new THREE.Object3D(), size = 100;
  for (let i = 0; i < 26000; i++) {
    const x = 180 + rng() * (HALF_WORLD - 190), z = -HALF_WORLD + 10 + rng() * (HALF_WORLD + 330);
    const keep = rng(), scale = .75 + rng() * .7, turn = rng() * Math.PI * 2, tone = .8 + rng() * .35;
    const h = height(x, z);
    if (keep > forestAt(x, z, h) * .75) continue;
    const gap = Math.min(...roads.map((r) => { const q = r.nearest(x, z); return q.dist - q.half; }));
    if (gap < 3.2) continue;
    o.position.set(x, h - .15, z);
    o.rotation.y = turn;
    o.scale.set(scale, scale * (.9 + keep * .4), scale);
    o.updateMatrix();
    const key = `${Math.floor(x / size)},${Math.floor(z / size)}`;
    const finished = real(x, z);
    let grove = finished ? spruces[i % 3] : groves.get(key);
    if (!grove) groves.set(key, (grove = { at: [], tint: [] }));
    grove.at.push(o.matrix.clone());
    grove.tint.push(new THREE.Color(tone, tone, tone * .95));
    if (gap < 40) world.createCollider(rapier.ColliderDesc.cylinder(2, .24 * scale).setTranslation(x, h + 1.8, z));
  }
  spruces.forEach((g, i) => {
    if (!g.at.length) return;
    const tree = instances('spruce', spruce(31 + i * 17), spruceMaterial(), g.at, g.tint);
    const shade = instances('spruce-shade', spruce(31 + i * 17, true), new THREE.MeshBasicNodeMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }), g.at, g.tint);
    tree.castShadow = shade.receiveShadow = false;
    group.add(tree, shade);
  });
  for (const g of groves.values()) group.add(instances('grove', geometry, material, g.at, g.tint));
  return group;
}

/** Unit house: walls and a gable roof along x, base at y = 0. */
function house(): THREE.BufferGeometry {
  const shape = new THREE.Shape([[-.5, 0], [.5, 0], [.5, .6], [0, 1], [-.5, .6]].map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  return geo.translate(0, 0, -.5).rotateY(Math.PI / 2);
}

export function buildVillage(course: Course, height: Height, roads: PathIndex[], rng: Rng, rapier: typeof RAPIER, world: RAPIER.World): THREE.Group {
  const group = new THREE.Group();
  group.name = 'village-placeholder';
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 1, flatShading: true });
  const homes: THREE.Matrix4[] = [], homeTint: THREE.Color[] = [], bars: THREE.Matrix4[] = [], barTint: THREE.Color[] = [];
  const o = new THREE.Object3D();
  const street = course.loop.filter((s) => s.s >= course.village[0] && s.s <= course.village[1]);
  const beside = (s: Station, lateral: number): [number, number] => [s.x - s.tz * lateral, s.z + s.tx * lateral];
  const solid = (w: number, h: number, d: number) => world.createCollider(rapier.ColliderDesc.cuboid(w / 2, h / 2, d / 2)
    .setTranslation(o.position.x, o.position.y + h / 2, o.position.z).setRotation(o.quaternion));
  const taken: { x: number; z: number; r: number }[] = [];

  for (const side of [-1, 1]) {
    // houses in two loose rows, gable or eaves to the street
    for (const [row, gap] of [[10.5, .92], [31, .6]]) for (let i = 2; i < street.length - 2; i += 1) {
      const s = street[i], w = 8 + rng() * 5, d = 6.5 + rng() * 2, h = 5 + rng() * 1.6;
      const [x, z] = beside(s, side * (s.half + row + rng() * 3));
      const r = Math.hypot(w, d) / 2;
      if (rng() > gap || taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r + .5)) continue;
      if (roads.some((q) => { const n = q.nearest(x, z); return n.dist - n.half < r + 1.6; })) continue;
      taken.push({ x, z, r });
      const y = height(x, z);
      if (y < WATER_Y + 1) continue;
      o.position.set(x, y - .5, z);
      o.rotation.set(0, Math.atan2(-s.tz, s.tx) + (rng() < .4 ? Math.PI / 2 : 0) + (rng() - .5) * .16, 0);
      o.scale.set(w, h, d);
      o.updateMatrix();
      homes.push(o.matrix.clone());
      const grey = .2 + rng() * .1;
      homeTint.push(new THREE.Color(grey, grey, grey * 1.02));
      solid(w, h * .75, d);
    }
    // fence panels along the street, with gaps for the yard gates
    for (let i = 0; i < street.length - 1; i++) {
      if (rng() < .1) continue;
      const [ax, az] = beside(street[i], side * (street[i].half + 1.7)), [bx, bz] = beside(street[i + 1], side * (street[i + 1].half + 1.7));
      const ay = height(ax, az), by = height(bx, bz), l = Math.hypot(bx - ax, bz - az);
      o.position.set((ax + bx) / 2, (ay + by) / 2 - .1, (az + bz) / 2);
      o.rotation.set(0, Math.atan2(-(bz - az), bx - ax), Math.atan2(by - ay, l), 'YZX');
      o.scale.set(l + .05, 1.25, .1);
      o.updateMatrix();
      bars.push(o.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, .5, 0)));
      const g = .17 + rng() * .05;
      barTint.push(new THREE.Color(g, g * .97, g * .92));
      solid(l, 1.25, .12);
    }
  }
  // power poles on one side
  for (let i = 3; i < street.length; i += 9) {
    const [x, z] = beside(street[i], street[i].half + 1.1);
    o.position.set(x, height(x, z) - .3, z);
    o.rotation.set(0, 0, 0);
    o.scale.set(.24, 8.5, .24);
    o.updateMatrix();
    bars.push(o.matrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, .5, 0)));
    barTint.push(new THREE.Color(.3, .29, .27));
    solid(.24, 8.5, .24);
  }
  group.add(instances('houses', house(), material, homes, homeTint), instances('fences', new THREE.BoxGeometry(), material, bars, barTint));
  return group;
}
