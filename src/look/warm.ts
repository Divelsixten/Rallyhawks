// A shader is written and compiled when a thing is first drawn, which can stop the game for a quarter of a second.
// For one frame behind the boot screen everything in the world is therefore drawn, whatever is in view.
import * as THREE from 'three/webgpu';

/** Show one thing of every look in `scene`, a single triangle each. Returns what puts all of it back. */
export function showEverything(scene: THREE.Object3D): () => void {
  const undo: (() => void)[] = [], looks = new Set<string>(), ranges = new Set<THREE.BufferGeometry>();
  const visit = (o: THREE.Object3D, seen: boolean) => {
    const was = o.visible, on = seen && was, mesh = o as THREE.InstancedMesh;
    undo.push(() => { o.visible = was; });
    if (mesh.isMesh) {
      const g = mesh.geometry, key = [[mesh.material].flat().map((m) => m.uuid), Object.keys(g.attributes).sort(), !!g.index, o.receiveShadow, o.castShadow, o.layers.mask, mesh.isInstancedMesh && o.uuid].join();
      const first = !looks.has(key) && (g.index ?? g.attributes.position)?.count > 0;
      o.visible = on || first;
      if (first) {
        looks.add(key);
        const { frustumCulled, count } = mesh, many = g as THREE.InstancedBufferGeometry, copies = many.instanceCount;
        undo.push(() => { o.frustumCulled = frustumCulled; });
        o.frustumCulled = false;
        if (mesh.isInstancedMesh && !count) { mesh.count = 1; undo.push(() => { mesh.count = count; }); }
        if (many.isInstancedBufferGeometry && !copies) { many.instanceCount = 1; undo.push(() => { many.instanceCount = copies; }); }
        if (!on && !ranges.has(g)) {
          ranges.add(g);
          const { start, count: n } = g.drawRange;
          undo.push(() => g.setDrawRange(start, n));
          g.setDrawRange(start, 3);
        }
      }
    } else o.visible = (o as THREE.Light).isLight || (o as THREE.Sprite).isSprite ? on : true;
    for (const c of o.children) visit(c, on);
  };
  visit(scene, true);
  return () => { for (let i = undo.length - 1; i >= 0; i--) undo[i](); };
}
