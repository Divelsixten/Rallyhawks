// The 2 m height grid of the drivable world, for everyone who reads it: the page, and the workers, which do without three.
export const WORLD_SIZE = 1800;
export const HALF_WORLD = WORLD_SIZE / 2;
/** Grid cells per side. */
export const DEM_RES = 900;
/** Samples per side of the height, slope and mask textures: one per grid vertex. */
export const HEIGHT_RES = DEM_RES + 1;
/** World height of the lake. */
export const WATER_Y = 0;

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
