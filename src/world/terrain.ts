// The drivable ground: one 2 m height grid shared by the mesh, the physics and the plants.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type RAPIER from '@dimforge/rapier3d-compat';

export const WORLD_SIZE = 1800;
export const HALF_WORLD = WORLD_SIZE / 2;
/** Grid cells per side. */
export const DEM_RES = 900;
/** Samples per side of the height, slope and mask textures: one per grid vertex. */
export const HEIGHT_RES = DEM_RES + 1;
/** World height of the lake. */
export const WATER_Y = 0;

const CHUNK = 60; // cells
const STEPS = [1, 2, 4]; // cells per quad in the three levels of detail
/** m from the camera to the chunk's edge. The coarser levels are never as near as AFAR in meadow.ts and are coloured for that. */
export const RANGES = [150, 420];
const BLOCK = 3; // chunks per side that are drawn as one where all of them are far
const SKIRT = 1.6; // m, hides the cracks between levels

export const gridToWorld = (i: number) => (i / DEM_RES - .5) * WORLD_SIZE;

/** Height on the grid's triangles, exactly as the wheels feel it. */
export function heightOn(grid: Float32Array, x: number, z: number): number {
  const u = Math.min(Math.max((x / WORLD_SIZE + .5) * DEM_RES, 0), DEM_RES - 1e-4);
  const v = Math.min(Math.max((z / WORLD_SIZE + .5) * DEM_RES, 0), DEM_RES - 1e-4);
  const i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, k = i + j * HEIGHT_RES;
  return f + g <= 1
    ? grid[k] * (1 - f - g) + grid[k + 1] * f + grid[k + HEIGHT_RES] * g
    : grid[k + HEIGHT_RES + 1] * (f + g - 1) + grid[k + 1] * (1 - g) + grid[k + HEIGHT_RES] * (1 - f);
}

/** Unit normals (x, y, z per vertex) from central differences. */
export function gridNormals(grid: Float32Array): Float32Array {
  const n = HEIGHT_RES, step = WORLD_SIZE / DEM_RES, out = new Float32Array(n * n * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = i + j * n;
    const w = i ? k - 1 : k, e = i < n - 1 ? k + 1 : k, s = j ? k - n : k, t = j < n - 1 ? k + n : k;
    const nx = (grid[w] - grid[e]) / ((e - w) * step), nz = (grid[s] - grid[t]) / (((t - s) / n) * step);
    const l = Math.hypot(nx, 1, nz);
    out[3 * k] = nx / l;
    out[3 * k + 1] = 1 / l;
    out[3 * k + 2] = nz / l;
  }
  return out;
}

/** Quads split along the same diagonal as the physics, with a skirt around the border. */
function chunkIndex(side: number): THREE.BufferAttribute {
  const index: number[] = [], n = side + 1;
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    const k = i + j * n;
    index.push(k, k + n, k + 1, k + n, k + n + 1, k + 1);
  }
  border(side).forEach((k, b, all) => {
    const c = (b + 1) % all.length, low = n * n;
    index.push(k, all[c], low + b, all[c], low + c, low + b);
  });
  return new THREE.BufferAttribute(new Uint16Array(index), 1);
}

/** Vertex indices around a chunk, counter-clockwise seen from above. */
function border(side: number): number[] {
  const n = side + 1, out: number[] = [];
  for (let i = 0; i < side; i++) out.push(i);
  for (let i = 0; i < side; i++) out.push(side + i * n);
  for (let i = 0; i < side; i++) out.push(n * n - 1 - i);
  for (let i = 0; i < side; i++) out.push(side * n - i * n);
  return out;
}

function chunkGeometry(grid: Float32Array, normals: Float32Array, ci: number, cj: number, step: number, index: THREE.BufferAttribute): THREE.BufferGeometry {
  const side = CHUNK / step, n = side + 1, rim = border(side), count = n * n + rim.length;
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const gi = ci * CHUNK + i * step, gj = cj * CHUNK + j * step, k = gi + gj * HEIGHT_RES, o = 3 * (i + j * n);
    position[o] = gridToWorld(gi);
    position[o + 1] = grid[k];
    position[o + 2] = gridToWorld(gj);
    normal.set(normals.subarray(3 * k, 3 * k + 3), o);
  }
  rim.forEach((k, b) => {
    const o = 3 * (n * n + b);
    position.copyWithin(o, 3 * k, 3 * k + 3);
    position[o + 1] -= SKIRT;
    normal.copyWithin(o, 3 * k, 3 * k + 3);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}

export class TerrainMesh {
  readonly group = new THREE.Group();
  private readonly chunks: { x: number; z: number; levels: THREE.Mesh[]; level: number }[] = [];
  private readonly blocks: { mesh: THREE.Mesh; chunks: number[] }[] = [];

  /** `wood`: under trees 0..1, by grid vertex. `material`: for a piece that is always `far` away, and one that is `open`: without trees. */
  constructor(grid: Float32Array, normals: Float32Array, wood: Float32Array, material: (less: { far: boolean; open: boolean }) => THREE.Material) {
    this.group.name = 'steppe-terrain';
    const indices = STEPS.map((s) => chunkIndex(CHUNK / s)), open: boolean[] = [], made = new Map<string, THREE.Material>();
    const like = (far: boolean, open: boolean) => { const key = `${far} ${open}`, m = made.get(key) ?? material({ far, open }); made.set(key, m); return m; };
    for (let cj = 0; cj < DEM_RES / CHUNK; cj++) for (let ci = 0; ci < DEM_RES / CHUNK; ci++) {
      let bare = true;
      for (let j = cj * CHUNK; j <= (cj + 1) * CHUNK; j++) for (let i = ci * CHUNK; i <= (ci + 1) * CHUNK; i++) if (wood[i + j * HEIGHT_RES] > 0) bare = false;
      open.push(bare);
      const levels = STEPS.map((step, l) => {
        const mesh = new THREE.Mesh(chunkGeometry(grid, normals, ci, cj, step, indices[l]), like(l > 0, bare));
        mesh.receiveShadow = true;
        mesh.visible = l === STEPS.length - 1;
        mesh.matrixAutoUpdate = false;
        return mesh;
      });
      this.group.add(...levels);
      this.chunks.push({ x: gridToWorld((ci + .5) * CHUNK), z: gridToWorld((cj + .5) * CHUNK), levels, level: STEPS.length - 1 });
    }
    const side = DEM_RES / CHUNK;
    for (let bj = 0; bj < side; bj += BLOCK) for (let bi = 0; bi < side; bi += BLOCK) {
      const chunks: number[] = [];
      for (let j = bj; j < Math.min(bj + BLOCK, side); j++) for (let i = bi; i < Math.min(bi + BLOCK, side); i++) chunks.push(i + j * side);
      const geo = mergeGeometries(chunks.map((k) => this.chunks[k].levels[STEPS.length - 1].geometry));
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, like(true, chunks.every((k) => open[k])));
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
      this.blocks.push({ mesh, chunks });
    }
  }

  /** Pick each chunk's level of detail for this viewpoint. */
  update(eye: THREE.Vector3): void {
    const half = CHUNK * WORLD_SIZE / DEM_RES / 2;
    for (const c of this.chunks) {
      const d = Math.hypot(Math.max(Math.abs(c.x - eye.x) - half, 0), Math.max(Math.abs(c.z - eye.z) - half, 0));
      c.level = d < RANGES[0] ? 0 : d < RANGES[1] ? 1 : 2;
      c.levels.forEach((m, l) => { m.visible = l === c.level; });
    }
    for (const b of this.blocks) {
      b.mesh.visible = b.chunks.every((k) => this.chunks[k].level === STEPS.length - 1);
      if (b.mesh.visible) for (const k of b.chunks) this.chunks[k].levels[STEPS.length - 1].visible = false;
    }
  }
}

/** Rapier stores the columns (x) one after another. */
export function heightfieldCollider(rapier: typeof RAPIER, grid: Float32Array): RAPIER.ColliderDesc {
  const n = HEIGHT_RES, columns = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) columns[j + i * n] = grid[i + j * n];
  return rapier.ColliderDesc.heightfield(DEM_RES, DEM_RES, columns, { x: WORLD_SIZE, y: 1, z: WORLD_SIZE },
    rapier.HeightFieldFlags.FIX_INTERNAL_EDGES); // a chassis that bottoms out must slide, not trip over a seam
}
