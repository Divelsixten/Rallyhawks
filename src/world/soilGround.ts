// The visible soil: a ribbon of chunks over the height map, fine near the camera.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { plantReach } from './meadow';
import { CELL, COLUMN, HALF, type Soil } from './soil';
import { soilMaterial } from './soilLook';
import { ForestFloor } from './forestFloor';

const CHUNK = 125; // cells along the road: 5 m
const LEVELS = [2, 5, 25]; // cells per quad along; across as fine as that allows
const RANGES = [16, 42]; // m from the camera
const AHEAD = 14, FORGET = 100; // m: when a finer level is built before it is needed, and when it is dropped

interface Chunk { first: number; x: number; y: number; z: number; levels: (THREE.Mesh | null)[] }

export class SoilGround {
  readonly group = new THREE.Group();
  private readonly chunks: Chunk[] = [];
  private readonly floor: ForestFloor;
  private readonly material: THREE.Material;
  private readonly index: THREE.BufferAttribute[] = [];

  constructor(private readonly soil: Soil, private readonly base: (x: number, z: number) => number, plain: THREE.Node<'vec3'>, detail: THREE.DataTexture,
    rapier: typeof RAPIER, world: RAPIER.World, roadside: [number, number]) {
    this.group.name = 'living-soil';
    this.material = soilMaterial(soil, detail, plain);
    for (let first = 0; first + CHUNK <= soil.ns; first += CHUNK) {
      const [x, z] = soil.world((first + CHUNK / 2) * CELL, 0), chunk: Chunk = { first, x, y: base(x, z), z, levels: LEVELS.map(() => null) };
      this.build(chunk, LEVELS.length - 1);
      this.chunks.push(chunk);
    }
    this.floor = new ForestFloor(soil, base, rapier, world, roadside);
    this.group.add(this.floor.group);
  }

  private build(c: Chunk, level: number): THREE.Mesh {
    const geo = ribbon(this.soil, this.base, c.first, LEVELS[level], this.index[level]);
    this.index[level] ??= geo.index!;
    const mesh = c.levels[level] = new THREE.Mesh(geo, this.material);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  /** The far level always exists. Finer ones are built as the camera comes near, at most one per frame ahead of time. */
  update(eye: THREE.Vector3): void {
    let spare = 1;
    for (const c of this.chunks) {
      const d = Math.hypot(c.x - eye.x, c.y - eye.y, c.z - eye.z), level = d < RANGES[0] ? 0 : d < RANGES[1] ? 1 : 2;
      if (!c.levels[level]) this.build(c, level);
      for (const [i, range] of RANGES.entries()) {
        const mesh = c.levels[i];
        if (!mesh && spare && d < range + AHEAD) {
          this.build(c, i);
          spare--;
        } else if (mesh && d > FORGET) {
          mesh.geometry.setIndex(null); // shared with the other chunks
          mesh.geometry.dispose();
          this.group.remove(mesh);
          c.levels[i] = null;
        }
      }
      c.levels.forEach((m, i) => { if (m) m.visible = i === level; });
    }
    this.floor.update(eye, plantReach.value as number);
  }
}

/** One chunk of plain road surface; the vertex shader adds the soil. Skirts close the seams. */
function ribbon(soil: Soil, base: (x: number, z: number) => number, first: number, step: number, index?: THREE.BufferAttribute): THREE.BufferGeometry {
  const wide = Math.min(step, 10), nl = Math.round(soil.nl / wide), ns = CHUNK / step | 0, rows = ns + (CHUNK % step ? 2 : 1);
  const n = nl + 1, count = n * (rows + 2), column = Math.floor(first / COLUMN);
  const position = new Float32Array(3 * count), up = new Float32Array(3 * count), along = new Float32Array(3 * count), spot = new Float32Array(3 * count), uv = new Float32Array(2 * count);
  // the slope of the plain road changes slowly: every half metre is enough
  const SLOPE = .5, lots = Math.round(2 * HALF / SLOPE) + 1, slopes = new Float32Array(2 * lots);
  let k = 0;
  const add = (j: number, low: number, rim: number) => {
    const s = (first + Math.min(j * step, CHUNK)) * CELL, f = soil.frame(s), e = .5;
    for (let q = 0; q < lots; q++) {
      const l = q * SLOPE - HALF, x = f.x - f.tz * l, z = f.z + f.tx * l;
      slopes[2 * q] = (base(x + e, z) - base(x - e, z)) / (2 * e);
      slopes[2 * q + 1] = (base(x, z + e) - base(x, z - e)) / (2 * e);
    }
    for (let i = 0; i <= nl; i++, k++) {
      const l = i * wide * CELL - HALF, x = f.x - f.tz * l, z = f.z + f.tx * l;
      position.set([x, base(x, z), z], 3 * k);
      uv.set(soil.texel(s, l, column), 2 * k);
      const q = Math.min((l + HALF) / SLOPE, lots - 1.001), a = Math.floor(q), t = q - a;
      const dx = slopes[2 * a] * (1 - t) + slopes[2 * a + 2] * t, dz = slopes[2 * a + 1] * (1 - t) + slopes[2 * a + 3] * t, m = Math.hypot(dx, 1, dz);
      up.set([-dx / m, 1 / m, -dz / m], 3 * k);
      along.set([f.tx, 0, f.tz], 3 * k);
      // where a fork goes on into its own map the soil keeps its look up to the rim
      const side = Math.min(Math.abs(l), 5.5 + 2 * Math.max(0, soil.edge(s, l)));
      spot.set([i === 0 || i === nl ? rim : low, side, soil.margin(s, l)], 3 * k);
    }
  };
  // the rim dives under the terrain
  for (let j = 0; j < rows; j++) add(j, 0, .1);
  add(0, .12, .12);
  add(rows - 1, .12, .12);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(up, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 3));
  geo.setAttribute('aSpot', new THREE.BufferAttribute(spot, 3));
  if (!index) {
    const list: number[] = [];
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < nl; i++) {
      const v = i + j * n;
      list.push(v, v + 1, v + n, v + 1, v + n + 1, v + n);
    }
    for (const [row, skirt] of [[0, rows], [rows - 1, rows + 1]]) for (let i = 0; i < nl; i++) {
      const a = i + row * n, b = a + 1, c = i + skirt * n, d = c + 1;
      if (row) list.push(a, b, c, b, d, c);
      else list.push(a, c, b, b, c, d);
    }
    index = new THREE.Uint16BufferAttribute(list, 1);
  }
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}
