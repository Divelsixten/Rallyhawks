// What stands behind a hill need not be drawn. Only the bare ground counts here, never trees or houses.
type Height = (x: number, z: number) => number;
type Point = { x: number; y: number; z: number };

const NEAR = 60, STEP = 9, SURE = 1; // m: closer things always count as seen; between samples; the ground must stand this far above the line

/** Whether the ground hides the point at height `top` (m) from `eye`. */
export function hidden(height: Height, eye: Point, x: number, top: number, z: number): boolean {
  const dx = x - eye.x, dy = top - eye.y, dz = z - eye.z, n = Math.ceil(Math.hypot(dx, dz) / STEP);
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (height(eye.x + dx * t, eye.z + dz * t) > eye.y + dy * t + SURE) return true;
  }
  return false;
}

/** Whether anything of a thing at (x, z), `wide` m around and up to the height `top`, can show over the ground between. */
export function inSight(height: Height, eye: Point, x: number, z: number, wide: number, top: number): boolean {
  const dx = x - eye.x, dz = z - eye.z, far = Math.hypot(dx, dz);
  if (far < NEAR + wide) return true;
  // across the line of sight: the middle and both sides; the back counts too, it may stand higher
  const ax = -dz / far * wide, az = dx / far * wide, bx = dx / far * wide, bz = dz / far * wide;
  return !(hidden(height, eye, x, top, z) && hidden(height, eye, x + ax, top, z + az) && hidden(height, eye, x - ax, top, z - az) && hidden(height, eye, x + bx, top, z + bz));
}
