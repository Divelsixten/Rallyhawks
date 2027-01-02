import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three/webgpu';
import { beforeAll, describe, expect, it } from 'vitest';
import { clearOfHouses } from '../src/camera/walls';

describe('walls before the camera', () => {
  beforeAll(() => RAPIER.init());

  it('stops at a house, turned or not, but not at a fence, the ground or another car', () => {
    const world = new RAPIER.World({ x: 0, y: 0, z: 0 }), box = (x: number, a: number, b: number, c: number, yaw = 0, body?: RAPIER.RigidBody) =>
      world.createCollider(RAPIER.ColliderDesc.cuboid(a, b, c).setTranslation(x, 0, 0).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }), body);
    box(2, .05, .6, 3);
    box(3, 1.8, 1, .8, 0, world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()));
    box(10, 4, 1.5, 2, Math.PI / 2);
    const clear = clearOfHouses(RAPIER, world);
    world.step();
    expect(clear(new Vector3(0, .3, 0), new Vector3(1, 0, 0), 20)).toBeCloseTo(8, 3);
    expect(clear(new Vector3(0, .3, 0), new Vector3(1, 0, 0), 5)).toBe(5);
    expect(clear(new Vector3(0, .3, 0), new Vector3(-1, 0, 0), 20)).toBe(20);
  });
});
