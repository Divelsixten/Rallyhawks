// Shaders are built by the graphics driver, and that is the longest part of loading. Asked for one after the other, each
// has to be finished before the next begins; asked for all at once, the driver builds them side by side on all cores.
import { NodeBuilder } from 'three/webgpu';
import type * as THREE from 'three/webgpu';

interface Pipelines { getForRender(r: unknown, promises?: Promise<unknown>[] | null): unknown; isReady?(r: unknown): boolean }

/**
 * Calls `draw` once only to ask for every shader it uses, and waits until all are built. Nothing of it can be seen: what
 * has no shader yet is left out. Draw again afterwards.
 */
export async function buildAhead(renderer: THREE.WebGPURenderer, draw: () => void): Promise<number> {
  const pipelines = (renderer as unknown as { _pipelines?: Pipelines })._pipelines;
  if (!pipelines?.isReady) return 0; // another version of three: they are built while drawing
  const backend = renderer.backend as unknown as { isWebGLBackend?: boolean; parallel?: object | null };
  if (backend.isWebGLBackend && !backend.parallel) return 0; // this browser cannot build them in the background
  const asked: Promise<unknown>[] = [], own = Object.hasOwn(pipelines, 'getForRender'), one = pipelines.getForRender;
  pipelines.getForRender = function (r) { return one.call(this, r, asked); };
  try { draw(); } finally { if (own) pipelines.getForRender = one; else delete (pipelines as Partial<Pipelines>).getForRender; }
  await Promise.all(asked);
  return asked.length;
}

interface Uploads { get(a: object): { version?: number }; update(a: { data?: { version: number } }, type: number): void }
let limit = (): number => 0;
function noLimit(this: { object?: THREE.Object3D }): number { return (this.object as THREE.InstancedMesh | undefined)?.isInstancedMesh ? 0 : limit.call(this); }

/**
 * three hands the places of an InstancedMesh to the shader in a block that carries the mesh's own number and count, so that
 * every heap of stones and every row of pickets had a program of its own, though all of them do the same. As vertex
 * attributes the places have no name: one program for all, and the browser finds it in its cache at the next start.
 */
export function shareInstancing(renderer: THREE.WebGPURenderer): void {
  const builder = NodeBuilder.prototype as unknown as { getUniformBufferLimit(): number; object?: THREE.Object3D };
  if (builder.getUniformBufferLimit !== noLimit) {
    limit = builder.getUniformBufferLimit;
    builder.getUniformBufferLimit = noLimit;
  }
  const attributes = (renderer as unknown as { _attributes: Uploads })._attributes, update = attributes.update.bind(attributes), sent = new WeakMap<object, number>();
  // three takes it for granted that a buffer it already has is up to date when another shader begins to read it. Places
  // that were changed just before would then never get to the graphics card.
  attributes.update = (attribute, type) => {
    const { data } = attribute, late = !!data && attributes.get(attribute).version === undefined && sent.has(data) && sent.get(data) !== data.version;
    update(attribute, type);
    if (late) (renderer.backend as unknown as { updateAttribute(a: object): void }).updateAttribute(attribute);
    if (data) sent.set(data, data.version);
  };
}
interface Built {
  context: { id: number; mrt: { id: number } | null }; material: THREE.Material; renderer: THREE.Renderer;
  getCacheKey(): number;
}

/**
 * three writes the shader of a thing anew for every kind of picture it is drawn into: the scene, the lake, the car's
 * mirrors. The text only depends on a picture's outputs, so pictures with the same outputs share what has been written.
 */
export function shareBuilds(renderer: THREE.WebGPURenderer): void {
  const nodes = (renderer as unknown as { _nodes?: { getForRenderCacheKey?(r: Built): number } })._nodes;
  if (!nodes?.getForRenderCacheKey) return; // another version of three: slower, but right
  const kinds = new Map<string, number>(), keys = new WeakMap<Built, number>();
  nodes.getForRenderCacheKey = (r) => {
    // asked again when the thing is thrown away, in the midst of any picture: the answer has to stay the same
    let key = keys.get(r);
    if (key === undefined) {
      const { context } = r, target = renderer.getRenderTarget();
      // on the canvas the colours are turned into the screen's
      const outputs = target ? target.textures.map((t) => `${t.format}:${t.type}`).join() : `canvas ${context.id}`;
      const kind = [outputs, context.mrt?.id, r.material.alphaToCoverage && renderer.currentSamples].join('|');
      if (!kinds.has(kind)) kinds.set(kind, -1 - kinds.size);
      r.context = { ...context, id: kinds.get(kind)! };
      try { key = r.getCacheKey(); } finally { r.context = context; }
      keys.set(r, key);
    }
    return key;
  };
}
