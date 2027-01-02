// One shader for things that look the same, and nothing lost on the way to the graphics card.
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { shareBuilds, shareInstancing } from '../src/look/ahead';

type Data = { version: number };
/** As much of three's renderer as is asked for. */
function fake() {
  const sent: string[] = [], versions = new Map<object, { version?: number }>();
  const get = (a: object) => { let v = versions.get(a); if (!v) versions.set(a, v = {}); return v; };
  const renderer = {
    currentSamples: 0, target: null as { textures: { format: number; type: number }[] } | null,
    getRenderTarget() { return this.target; },
    backend: { capabilities: { getUniformBufferLimit: () => 65536 }, updateAttribute: () => { sent.push('late'); } },
    // like three's: a new attribute over a buffer that is already there is taken to be up to date
    _attributes: { get, update(a: { data?: Data }) { const d = get(a), now = a.data!.version; if (d.version !== undefined && d.version < now) sent.push('changed'); d.version = now; } },
    _nodes: { getForRenderCacheKey: (_r: unknown) => 0 },
  };
  return { renderer, sent };
}
const given = (r: unknown) => r as THREE.WebGPURenderer;

describe('shaders shared', () => {
  it('places of copies are attributes, other blocks stay', () => {
    const { renderer } = fake();
    shareInstancing(given(renderer));
    shareInstancing(given(renderer)); // a second renderer must not undo it
    const limit = (object: THREE.Object3D) => (THREE.NodeBuilder.prototype as unknown as { getUniformBufferLimit(): number }).getUniformBufferLimit.call({ object, renderer } as never);
    expect(limit(new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.Material(), 3))).toBe(0);
    expect(limit(new THREE.Mesh())).toBe(65536);
  });

  it('sends places that changed just before another shader began to read them', () => {
    const { renderer, sent } = fake(), data = { version: 0 }, rows = [{ data }, { data }];
    shareInstancing(given(renderer));
    const { _attributes: a } = renderer as unknown as { _attributes: { update(x: object, type: number): void } };
    a.update(rows[0], 1);
    expect(sent).toEqual([]);
    data.version++;
    a.update(rows[1], 1);
    expect(sent).toEqual(['late']);
    a.update({ data }, 1);
    expect(sent).toEqual(['late']);
  });

  it('one text for pictures with the same outputs', () => {
    const { renderer } = fake(), of = (id: number, mrt: { id: number } | null = null, material = new THREE.Material()) => ({ context: { id, mrt }, material, getCacheKey() { return this.context.id; } });
    shareBuilds(given(renderer));
    const key = (r: unknown) => renderer._nodes.getForRenderCacheKey(r);
    const scene = of(4), lake = of(7), onCanvas = of(1), many = of(9, { id: 3 });
    renderer.target = { textures: [{ format: 1, type: 2 }] };
    const first = key(scene);
    expect(key(lake)).toBe(first);
    expect(key(many)).not.toBe(first);
    renderer.target = { textures: [{ format: 1, type: 5 }] };
    expect(key(of(8))).not.toBe(first);
    renderer.target = null;
    expect(key(onCanvas)).not.toBe(first);
    expect(key(lake), 'the same when it is thrown away').toBe(first);
    expect(lake.context.id).toBe(7);
  });
});
