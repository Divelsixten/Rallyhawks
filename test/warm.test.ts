import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { Copies, forCopies } from '../src/look/instances';
import { showEverything } from '../src/look/warm';

describe('showEverything', () => {
  it('shows one thing of every look, and puts everything back', () => {
    const scene = new THREE.Scene(), hidden = new THREE.Group(), lamp = new THREE.PointLight(), mat = new THREE.MeshBasicNodeMaterial(), box = () => new THREE.Mesh(new THREE.BoxGeometry(), mat);
    const [a, b] = [box(), box()], other = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicNodeMaterial()), none = new THREE.InstancedMesh(new THREE.BoxGeometry(), mat, 4);
    none.count = 0;
    hidden.visible = false;
    hidden.add(a, b, other, none, lamp);
    scene.add(hidden);
    const undo = showEverything(scene);
    expect([hidden, a, b, other, none].map((o) => o.visible)).toEqual([true, true, false, true, true]);
    expect(lamp.visible).toBe(false); // another light would be another shader
    expect([none.count, a.geometry.drawRange.count, a.frustumCulled]).toEqual([1, 3, false]);
    undo();
    expect([hidden, a, b, other, none, lamp].map((o) => o.visible)).toEqual([false, true, true, true, true, true]);
    expect([none.count, a.geometry.drawRange.count, a.frustumCulled]).toEqual([0, Infinity, true]);
  });

  it('lets what is in view be drawn whole', () => {
    const scene = new THREE.Scene(), box = new THREE.Mesh(new THREE.BoxGeometry());
    scene.add(box);
    showEverything(scene);
    expect(box.geometry.drawRange.count).toBe(Infinity);
  });
});

it('copies lie within their bounding sphere', () => {
  const c = new Copies(new THREE.BoxGeometry(), forCopies(new THREE.MeshBasicNodeMaterial()), 3);
  c.place(0, new THREE.Matrix4().makeTranslation(-10, 0, 0));
  c.place(1, new THREE.Matrix4().makeTranslation(10, 0, 0));
  c.shown = 2;
  c.computeBoundingSphere();
  expect(c.boundingSphere!.radius).toBeCloseTo(10 + Math.sqrt(.75), 2);
  expect(c.boundingSphere!.center.length()).toBeLessThan(.01);
});
