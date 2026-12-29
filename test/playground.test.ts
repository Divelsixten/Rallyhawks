import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createWorld, initPhysics } from '../src/sim/physics';
import { buildPlayground, meadowDryness, terrainHeight } from '../src/world/playground';

describe('playground terrain and road', () => {
  it('evaluates smooth finite rolling-hills height and dryness in [0, 1]', () => {
    const center = terrainHeight(0, 0);
    const rim = terrainHeight(340, 0);
    expect(Number.isFinite(center)).toBe(true);
    expect(rim).toBeGreaterThan(center); // perimeter hills frame the valley
    for (const [x, z] of [[0, 0], [150, -80], [-220, 190]]) {
      const d = meadowDryness(x, z, terrainHeight(x, z));
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1);
    }
  });

  it('spawns on the gravel road and reports grass away from the road', async () => {
    const rapier = await initPhysics();
    const world = createWorld(rapier);
    const pg = buildPlayground(rapier, world);
    const sp = pg.spawn();
    expect(pg.surfaceAt(null as never, undefined, sp.position)).toBe('gravel');
    expect(pg.surfaceAt(null as never, undefined, new THREE.Vector3(0, 0, 0))).toBe('grass');
  });
});
