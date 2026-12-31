import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { lightAxes, onGrid, worldBox } from '../src/look/shadows';

describe('shadow maps', () => {
  it('move in whole texels across the light, never further than one away', () => {
    const dir = new THREE.Vector3(-.38, -.233, .895).normalize(), { right, up } = lightAxes(dir), { half } = worldBox(24), texels = 2048;
    const first = onGrid(new THREE.Vector3(310, 40, -220), dir, half, texels);
    for (let i = 1; i < 200; i++) {
      const at = new THREE.Vector3(310 + i * .137, 40 + i * .011, -220 + i * .291), p = onGrid(at.clone(), dir, half, texels), step = p.clone().sub(first);
      for (const [axis, size] of [[right, 2 * half.x / texels], [up, 2 * half.y / texels]] as const) {
        const n = step.dot(axis) / size;
        expect(Math.abs(n - Math.round(n))).toBeLessThan(1e-5);
        expect(Math.abs(p.clone().sub(at).dot(axis))).toBeLessThan(size);
      }
    }
  });
});
