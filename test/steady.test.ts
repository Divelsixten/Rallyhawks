// Which objects of the world are sent to the GPU again, and when.
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Refresh, steady, type Drawn } from '../src/look/steady';

const NONE = 0, SHARED = 1, FULL = 2;
const drawn = (object: THREE.Mesh, monitor = {}, map?: { value: THREE.Texture }): Drawn => ({
  object, geometry: object.geometry, getMonitor: () => monitor, getAttributes: () => Object.values(object.geometry.attributes) as THREE.BufferAttribute[],
  getBindings: () => [{ bindings: map ? [{ textureNode: map }] : [] }],
});
const world = () => {
  const group = new THREE.Group(), mesh = new THREE.Mesh(new THREE.PlaneGeometry());
  group.add(mesh);
  steady(group);
  return mesh;
};
/** Past the first pictures, in which everything is sent. */
const settle = (r: Refresh, d: Drawn) => { for (let i = 0; i < 4; i++) r.of(d, i); };

describe('refreshing steady objects', () => {
  it('leaves everything outside the world to three', () => {
    expect(new Refresh().of(drawn(new THREE.Mesh(new THREE.PlaneGeometry())), 1)).toBe(null);
  });
  it('sends the shared values once per picture and shader', () => {
    const r = new Refresh(), monitor = {}, a = drawn(world(), monitor), b = drawn(world(), monitor);
    expect(r.of(a, 0)).toBe(FULL);
    settle(r, a);
    settle(r, b);
    expect([r.of(a, 10), r.of(b, 10), r.of(a, 11), r.of(b, 11)]).toEqual([SHARED, NONE, SHARED, NONE]);
  });
  it('notices a moved object, changed attributes and another texture', () => {
    const map = { value: new THREE.Texture() }, r = new Refresh(), mesh = world(), d = drawn(mesh, {}, map);
    settle(r, d);
    expect(r.of(d, 10)).toBe(SHARED);
    mesh.position.x = 1;
    mesh.updateMatrixWorld();
    expect([r.of(d, 11), r.of(d, 12)]).toEqual([FULL, SHARED]);
    mesh.geometry.attributes.position.needsUpdate = true;
    expect([r.of(d, 13), r.of(d, 14)]).toEqual([FULL, SHARED]);
    map.value = new THREE.Texture();
    expect([r.of(d, 15), r.of(d, 16)]).toEqual([FULL, SHARED]);
  });
  it('sends everything now and then all the same', () => {
    const r = new Refresh(), d = drawn(world());
    settle(r, d);
    expect(Array.from({ length: 64 }, (_, i) => r.of(d, 20 + i)).filter((v) => v === FULL).length).toBe(2);
  });
});
