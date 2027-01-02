import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle } from '../src/sim/vehicle';
import { Felling, fellSpeed, packFall, WAYS } from '../src/world/felling';
import type { Tree } from '../src/world/forest';
import { buildCourse, PathIndex } from '../src/world/course';
import { Wayside } from '../src/world/wayside';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
let r: Awaited<ReturnType<typeof initPhysics>>;
beforeAll(async () => { r = await initPhysics(); });

/** Rolls at `kmh` along +x into a tree; the speed (km/h) just after, and the tree. */
function into(kmh: number, variant: number, scale: number, z = .2): { left: number; x: number; tree: Tree; felling: Felling; v: Vehicle } {
  const world = createWorld(r), data = json('cars/vaz2108');
  world.createCollider(r.ColliderDesc.cuboid(200, 1, 200).setTranslation(0, -1, 0));
  const tree: Tree = { x: 0, y: -.1, z, yaw: 0, scale, stretch: 1, tone: 1, lean: 0, variant }, radius = [.23, .25, .075, .24, .2, .13, .1, .2][variant] * scale;
  tree.solid = world.createCollider(r.ColliderDesc.cylinder(2, radius).setTranslation(0, 1.8, z));
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm), felling = new Felling([tree], () => 0);
  v.arcade = createArcade(v);
  const sim = new Simulation(world, v);
  world.step();
  v.teleport(new THREE.Vector3(-12, .02, 0), 0);
  sim.snap();
  for (let t = 0; t < .4; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput());
  v.launch(kmh / 3.6);
  sim.snap();
  for (let t = 0; t < 12 / (kmh / 3.6) + .15; t += PHYSICS_DT) sim.advance(PHYSICS_DT, noInput(), (dt, i) => { felling.step(v, dt); return i; });
  const left = v.velocity.x * 3.6, { x } = v.position;
  for (let t = 0; t < 6; t += PHYSICS_DT) felling.step(v, PHYSICS_DT);
  return { left, x, tree, felling, v };
}

describe('felling trees', () => {
  it('takes more speed the thicker the trunk', () => {
    expect(fellSpeed(.05) * 3.6).toBeLessThan(12);
    expect(fellSpeed(.13) * 3.6).toBeGreaterThan(30);
    expect(fellSpeed(.25) * 3.6).toBeGreaterThan(90);
  });

  it('lets a sapling fold over without stopping the car', () => {
    const { left, tree, felling } = into(40, 2, .7);
    expect(tree.fall).toBeGreaterThan(1);
    expect(left).toBeGreaterThan(30);
    expect(felling.falling).toHaveLength(0); // it has come to rest
  });

  it('fells a young birch for some of the speed', () => {
    const { left, tree } = into(50, 6, .8), free = into(50, 6, .8, 30).left;
    expect(tree.fall).toBeGreaterThan(1);
    expect(left).toBeLessThan(free - 1.5);
    expect(left).toBeGreaterThan(20);
  });

  it('never fells a grown tree, however fast the car', () => {
    for (const [variant, scale] of [[0, .9], [1, 1.1], [3, 1], [5, 1]]) {
      const { left, x, tree } = into(130, variant, scale);
      expect(tree.fall).toBeUndefined();
      expect(left).toBeLessThan(40);
      expect(x).toBeLessThan(-1);
    }
  });

  it('puts the trees up again once the car is far away', () => {
    const { tree, felling, v } = into(40, 2, .7), solid: boolean[] = [];
    tree.solid = { setEnabled: (on) => solid.push(on) };
    v.position.set(500, 0, 0);
    felling.step(v, PHYSICS_DT);
    expect(tree.fall).toBeUndefined();
    expect(solid).toEqual([true]);
  });

  it('packs direction and angle into one number', () => {
    for (const way of [-3, -.5, 0, 1, 6.2831]) for (const angle of [0, .4, 1.6]) {
      const k = Math.fround(packFall(way, angle)) - 1;
      expect(Math.cos(Math.floor(k) * 2 * Math.PI / WAYS - way)).toBeGreaterThan(.99999);
      expect((k % 1) * Math.PI).toBeCloseTo(angle, 2);
    }
  });
});

describe('the power line', () => {
  it('stops a car at the struts as well as at the poles', () => {
    const world = createWorld(r), data = json('altai-course'), course = buildCourse(data, () => 5), found: number[] = [];
    new Wayside(course, data, () => 5, [new PathIndex([course.loop], true)], new THREE.DataTexture(new Uint8Array(4), 1, 1), r, world);
    world.step();
    world.forEachCollider((c) => { if (c.shapeType() === r.ShapeType.Cylinder && c.radius() < .13) found.push(c.translation().y); });
    expect(found.length).toBeGreaterThan(5);
    // the foot is in the ground, the head at the pole
    world.forEachCollider((c) => {
      if (c.shapeType() !== r.ShapeType.Cylinder || c.radius() > .13) return; // the poles are thicker
      const q = c.rotation(), up = new THREE.Vector3(0, c.halfHeight(), 0).applyQuaternion(new THREE.Quaternion(q.x, q.y, q.z, q.w)), mid = c.translation(), head = new THREE.Vector3(mid.x, mid.y, mid.z).add(up);
      expect(mid.y - up.y).toBeLessThan(4.8);
      expect(head.y).toBeGreaterThan(9.5);
      let near = Infinity;
      world.forEachCollider((o) => { 
        if (o.shapeType() !== r.ShapeType.Cylinder || o.radius() < .13) return;
        const t = o.translation(), w = o.rotation(), axis = new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion(w.x, w.y, w.z, w.w));
        near = Math.min(near, new THREE.Ray(new THREE.Vector3(t.x, t.y, t.z).addScaledVector(axis, -4), axis).distanceToPoint(head));
      });
      expect(near).toBeLessThan(.2);
    });
  });
});
