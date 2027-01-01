// three works out the place of every object again for every picture. For things that never move, once is enough.
import type * as THREE from 'three/webgpu';

/** `group` and what is in it stay where they are. What is added later must lie at the origin, as its geometry is, or be added before the next picture. */
export function still<G extends THREE.Object3D>(group: G): G {
  const place = group.updateMatrixWorld.bind(group);
  let size = -1;
  group.updateMatrixWorld = () => {
    if (group.children.length === size) return;
    size = group.children.length;
    place(true);
  };
  return group;
}
