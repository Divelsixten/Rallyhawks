import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { lightAxes, onGrid, SunShadows, worldBox } from '../src/look/shadows';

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

  it('draw the two maps of the world in turns, but both after a jump', () => {
    const sun = new THREE.DirectionalLight(), s = new SunShadows(sun, 2, 2048, 170), eye = new THREE.PerspectiveCamera(), dir = new THREE.Vector3(-.38, -.233, .895).normalize();
    const maps = (s as unknown as { world: { due: boolean; light: { shadow: { autoUpdate: boolean }; position: THREE.Vector3 } }[] }).world, [near, far] = maps;
    const step = (dx: number) => { eye.position.x += dx; eye.updateMatrixWorld(); s.place(eye, eye.position, dir); return maps.map((m) => m.light.shadow.autoUpdate); };
    expect(step(0)).toEqual([true, true]);
    // new maps are drawn even for the mirror, which would otherwise keep their first, discarded textures
    s.freeze(true);
    expect(maps.map((m) => m.light.shadow.autoUpdate)).toEqual([true, true]);
    s.freeze(false);
    const before = far.light.position.clone();
    expect(step(.4)).toEqual([true, false]);
    expect(far.light.position.equals(before)).toBe(true); // the matrix waits with the map
    s.freeze(true);
    expect(near.light.shadow.autoUpdate).toBe(false);
    s.freeze(false);
    expect(far.light.shadow.autoUpdate).toBe(false);
    expect(step(.4)).toEqual([false, true]);
    expect(step(.4)).toEqual([true, false]);
    expect(step(50)).toEqual([true, true]);
  });
});
