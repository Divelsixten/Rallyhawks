// The visible soil: a ribbon of chunks over the height map, fine near the camera.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { plantReach } from './meadow';
import { CELL, HALF, type Soil } from './soil';
import { soilMaterial } from './soilLook';
import { ForestFloor } from './forestFloor';

const CHUNK = 125; // cells along the road: 5 m
const LEVELS = [2, 5, 25]; // cells per quad along; across as fine as that allows
const RANGES = [16, 42]; // m from the camera

export class SoilGround {
  readonly group = new THREE.Group();
  private readonly chunks: { x: number; y: number; z: number; levels: THREE.Mesh[] }[] = [];
  private readonly floor: ForestFloor;

  constructor(soil: Soil, base: (x: number, z: number) => number, plain: THREE.Node<'vec3'>, detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World) {
    this.group.name = 'living-soil';
    const material = soilMaterial(soil, detail, plain);
    for (let first = 0; first + CHUNK <= soil.ns; first += CHUNK) {
      const [x, z] = soil.world((first + CHUNK / 2) * CELL, 0);
      const levels = LEVELS.map((step) => {
        const mesh = new THREE.Mesh(ribbon(soil, base, first, step), material);
        mesh.receiveShadow = true;
        mesh.visible = false;
        this.group.add(mesh);
        return mesh;
      });
      this.chunks.push({ x, y: base(x, z), z, levels });
    }
    this.floor = new ForestFloor(soil, base, rapier, world);
    this.group.add(this.floor.group);
  }

  update(eye: THREE.Vector3): void {
    for (const c of this.chunks) {
      const d = Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z), level = d < RANGES[0] ? 0 : d < RANGES[1] ? 1 : 2;
      c.levels.forEach((m, i) => { m.visible = i === level; });
    }
    this.floor.update(eye, plantReach.value as number);
  }
}

/** One chunk of plain road surface; the vertex shader adds the soil. Skirts close the seams. */
function ribbon(soil: Soil, base: (x: number, z: number) => number, first: number, step: number): THREE.BufferGeometry {
  const wide = Math.min(step, 10), nl = Math.round(soil.nl / wide), ns = CHUNK / step | 0, rows = ns + (CHUNK % step ? 2 : 1);
  const position: number[] = [], uv: number[] = [], along: number[] = [], up: number[] = [], drop: number[] = [], index: number[] = [];
  const add = (j: number, i: number, low: number) => {
    const s = (first + Math.min(j * step, CHUNK)) * CELL, l = i * wide * CELL - HALF, f = soil.frame(s);
    const x = f.x - f.tz * l, z = f.z + f.tx * l, e = .5;
    position.push(x, base(x, z), z);
    uv.push(i / nl, s / (soil.ns * CELL));
    const dx = (base(x + e, z) - base(x - e, z)) / (2 * e), dz = (base(x, z + e) - base(x, z - e)) / (2 * e), n = Math.hypot(dx, 1, dz);
    up.push(-dx / n, 1 / n, -dz / n);
    along.push(f.tx, 0, f.tz);
    drop.push(low);
    return drop.length - 1;
  };
  // the rim dives under the terrain
  for (let j = 0; j < rows; j++) for (let i = 0; i <= nl; i++) add(j, i, i === 0 || i === nl ? .1 : 0);
  const n = nl + 1;
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < nl; i++) {
    const k = i + j * n;
    index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
  }
  for (const j of [0, rows - 1]) {
    const low = Array.from({ length: n }, (_, i) => add(j, i, .12));
    for (let i = 0; i < nl; i++) {
      const a = i + j * n, b = a + 1, c = low[i], d = low[i + 1];
      if (j) index.push(a, b, c, b, d, c);
      else index.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(up, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('aAlong', new THREE.Float32BufferAttribute(along, 3));
  geo.setAttribute('aUp', new THREE.Float32BufferAttribute(up, 3));
  geo.setAttribute('aDrop', new THREE.Float32BufferAttribute(drop, 1));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}
