import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createWorld, initPhysics } from '../src/sim/physics';
import { buildPlayground, meadowDryness, poppyPatchAt, type DemMeta, type SteppeDem } from '../src/world/playground';

function loadDem(): SteppeDem {
  const meta = JSON.parse(readFileSync('public/data/steppe-dem.json', 'utf8')) as DemMeta;
  const toU16 = (p: string) => {
    const b = readFileSync(p);
    return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  return { meta, valley: toU16('public/data/steppe-dem.bin'), horizon: toU16('public/data/steppe-horizon.bin') };
}

describe('kazakh steppe DEM circuit', () => {
  it('keeps steppe dryness and wild poppy patch masks within [0, 1]', () => {
    for (const [x, z] of [[0, 0], [220, -140], [-310, 260], [400, 120]]) {
      const d = meadowDryness(x, z, 12);
      const p = poppyPatchAt(x, z);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });

  it('builds a ~2.5 km+ DEM rally circuit that spawns on gravel and reports steppe grass off-road', async () => {
    const rapier = await initPhysics();
    const world = createWorld(rapier);
    const pg = buildPlayground(loadDem(), rapier, world);
    expect(pg.lapLengthM).toBeGreaterThan(2000);
    expect(pg.maxY).toBeGreaterThan(pg.minY + 10);
    const sp = pg.spawn();
    expect(pg.surfaceAt(null as never, undefined, sp.position)).toBe('gravel');
    expect(pg.surfaceAt(null as never, undefined, new THREE.Vector3(0, 0, 0))).toBe('grass');
  });
});
