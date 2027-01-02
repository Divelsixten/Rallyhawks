// Shaders are built by the graphics driver, and that is the longest part of loading. Asked for one after the other, each
// has to be finished before the next begins; asked for all at once, the driver builds them side by side on all cores.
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
