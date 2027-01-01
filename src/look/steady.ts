// Less work per object. For every object with a shader of its own, three's WebGPURenderer works out and sends all of its
// values again for every picture, whether or not any changed: with some two hundred objects that was the largest part of
// the processor's time in a frame. In the world around the car only the shared values change (camera, wind, light; they
// are in the render group, see shared.ts), so its objects need no more than those, until their own data change.
import type * as THREE from 'three/webgpu';

/** three's RenderObjectRefreshType. */
const NONE = 0, SHARED = 1, FULL = 2;
/** Every so many pictures an object is refreshed all the same: what this file does not watch (a texture made anew) heals by itself. */
const ANYWAY = 32;

interface Versioned { version: number }
type Attribute = Versioned & { data?: Versioned };
/** What is used of three's internal render object. */
export interface Drawn {
  object: THREE.Object3D & { instanceMatrix?: Versioned | null };
  geometry: THREE.BufferGeometry;
  getMonitor(): { renderId?: number };
  getAttributes(): Attribute[];
  getBindings(): { bindings: { textureNode?: { value: THREE.Texture } }[] }[];
}
interface Known { seen: number; stamp: number; matrix: Float64Array; textures: { value: THREE.Texture }[] }

const roots = new WeakSet<THREE.Object3D>();
/** Nothing in these groups has values of its own that change, except places, attributes and textures. */
export const steady = (...groups: THREE.Object3D[]): void => { for (const g of groups) roots.add(g); };

export class Refresh {
  private readonly within = new WeakMap<THREE.Object3D, boolean>();
  private readonly known = new WeakMap<Drawn, Known>();

  private isSteady(o: THREE.Object3D): boolean {
    let is = this.within.get(o);
    if (is === undefined) {
      is = false;
      for (let p: THREE.Object3D | null = o; p && !is; p = p.parent) is = roots.has(p);
      this.within.set(o, is);
    }
    return is;
  }

  /** What has to be sent for this object in picture `renderId`; null = let three decide. */
  of(r: Drawn, renderId: number): number | null {
    if (!this.isSteady(r.object)) return null;
    let k = this.known.get(r);
    if (!k) {
      // the bindings exist only after the first refresh
      this.known.set(r, k = { seen: 0, stamp: -1, matrix: new Float64Array(16), textures: [] });
      return FULL;
    }
    if (k.seen++ === 0) k.textures = r.getBindings().flatMap((g) => g.bindings).flatMap((b) => b.textureNode ? [b.textureNode] : []);
    let stamp = r.object.instanceMatrix?.version ?? 0, moved = false;
    for (const a of r.getAttributes()) stamp += (a.data ?? a).version;
    stamp += r.geometry.index?.version ?? 0;
    for (const t of k.textures) stamp += t.value.id * 4096 + t.value.version;
    const now = r.object.matrixWorld.elements, { matrix } = k;
    for (let i = 0; i < 16; i++) if (matrix[i] !== now[i]) { matrix[i] = now[i]; moved = true; }
    if (moved || stamp !== k.stamp || k.seen < 4 || (k.seen + r.object.id) % ANYWAY === 0) {
      k.stamp = stamp;
      return FULL;
    }
    // the first object of a shader sends the shared values for all of them
    const monitor = r.getMonitor();
    if (monitor.renderId === renderId) return NONE;
    monitor.renderId = renderId;
    return SHARED;
  }
}

/** After `renderer.init()`. */
export function easeRenderer(renderer: THREE.WebGPURenderer): void {
  const nodes = (renderer as unknown as { _nodes?: { needsRefresh(r: Drawn): number; getNodeFrameForRender(r: Drawn): { renderId: number } } })._nodes;
  if (!nodes?.needsRefresh || !nodes.getNodeFrameForRender) return; // another version of three: slower, but right
  const refresh = new Refresh(), all = nodes.needsRefresh.bind(nodes);
  nodes.needsRefresh = (r) => refresh.of(r, nodes.getNodeFrameForRender(r).renderId) ?? all(r);
}
