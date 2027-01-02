// Houses and sheds, for the chase camera: it must not stand in a room or look through a wall.
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Vector3 } from 'three/webgpu';

/** Half a wall's height and length at least (m): fences, barriers and posts are smaller, the camera looks over them. */
const TALL = .95, WIDE = 1.2;

/** How far the way is clear of walls, at most `most` metres. `world`: with all its houses already built. */
export function clearOfHouses(rapier: typeof RAPIER, world: RAPIER.World): (from: Vector3, way: Vector3, most: number) => number {
  const walls = new Set<number>(), ray = new rapier.Ray({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
  world.forEachCollider((c) => {
    if (c.shapeType() !== rapier.ShapeType.Cuboid || c.parent()?.isDynamic()) return;
    const h = c.halfExtents();
    if (h && h.y >= TALL && Math.max(h.x, h.z) >= WIDE) walls.add(c.handle);
  });
  const isWall = (c: RAPIER.Collider) => walls.has(c.handle);
  return (from, way, most) => {
    ray.origin = from;
    ray.dir = way;
    return world.castRay(ray, most, true, undefined, undefined, undefined, undefined, isWall)?.timeOfImpact ?? most;
  };
}
