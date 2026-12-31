import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { woodBreak } from '../src/audio/rallyModel';
import { events } from '../src/game/events';
import { createWorld, initPhysics } from '../src/sim/physics';
import type { Vehicle } from '../src/sim/vehicle';
import { buildCourse, PathIndex, type Course } from '../src/world/course';
import { mulberry32 } from '../src/world/relief';
import { Village } from '../src/world/village';

let village: Village, course: Course, main: PathIndex;
beforeAll(async () => {
  const rapier = await initPhysics(), world = createWorld(rapier), pixel = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  course = buildCourse(JSON.parse(readFileSync('public/data/altai-course.json', 'utf8')), () => 5);
  main = new PathIndex([course.loop], true);
  village = new Village(course, () => 5, [main, new PathIndex(course.forks, false)], pixel, rapier, world);
});

describe('village', () => {
  it('lines the street with houses and keeps the road clear', () => {
    expect(village.built.length).toBeGreaterThan(60);
    for (const h of village.built) { const n = main.nearest(h.x, h.z); expect(n.dist - n.half).toBeGreaterThan(1.8); }
    const v = new THREE.Vector3();
    let tris = 0;
    for (const o of village.group.children) {
      const g = (o as THREE.Mesh).geometry;
      if (o.name === 'houses') {
        tris += g.index!.count / 3;
        const p = g.getAttribute('position'), n = g.getAttribute('normal');
        for (let i = 0; i < p.count; i += 23) {
          expect(Number.isFinite(p.getX(i) + p.getY(i) + p.getZ(i) + n.getX(i) + n.getY(i) + n.getZ(i))).toBe(true);
          if (p.getY(i) > 8) continue;
          const q = main.nearest(p.getX(i), p.getZ(i));
          expect(q.dist - q.half).toBeGreaterThan(.9);
        }
      } else if (o.name.startsWith('fence')) for (let i = 0, m = new THREE.Matrix4(); i < (o as THREE.InstancedMesh).count; i++) {
        (o as THREE.InstancedMesh).getMatrixAt(i, m);
        v.setFromMatrixPosition(m);
        const q = main.nearest(v.x, v.z);
        expect(q.dist - q.half).toBeGreaterThan(1.2);
      }
    }
    console.log('village triangles', tris, 'places', village.built.length);
    const far = village.group.children.filter((o) => o.name === 'houses-far').reduce((n, o) => n + (o as THREE.Mesh).geometry.index!.count / 3, 0), fence = village.group.children.filter((o) => o.name.startsWith('fence')).map((o) => (o as THREE.InstancedMesh).count + 'x' + (o as THREE.Mesh).geometry.index!.count / 3);
    console.log('far', far, village.group.children.length, fence.join(' '));
    expect(far).toBeLessThan(tris / 2.2);
  });

  it('gives in where a car drives through a fence, and stands again later', () => {
    const mesh = village.group.children.find((o) => o.name === 'fence-tall') as THREE.InstancedMesh, m = new THREE.Matrix4();
    mesh.getMatrixAt(0, m);
    const at = new THREE.Vector3().setFromMatrixPosition(m), across = new THREE.Vector3(m.elements[8], 0, m.elements[10]);
    let vel = across.clone().multiplyScalar(15), heard = 0;
    const off = events.on('breakable', () => { heard++; });
    const car = { position: at.clone().addScaledVector(across, -1.5), velocity: vel, forward: across, right: new THREE.Vector3(-across.z, 0, across.x), speedKmh: 54, body: { linvel: () => vel, setLinvel: (q: THREE.Vector3) => { vel = q; } } };
    const drive = () => village.collide(car as unknown as Vehicle, 1 / 120);
    car.velocity = across.clone();
    drive();
    expect(village.broken).toBe(0); // a nudge is not enough
    car.velocity = across.clone().multiplyScalar(15);
    drive();
    expect(village.broken).toBeGreaterThan(0);
    expect(heard).toBe(village.broken);
    expect(vel.x ** 2 + vel.z ** 2).toBeLessThan(15 * 15);
    expect(vel.x ** 2 + vel.z ** 2).toBeGreaterThan(12 * 12);
    car.position = at.clone().addScalar(400);
    drive();
    expect(village.broken).toBe(0);
    off();
  });

  it('cracks like wood', () => {
    const s = woodBreak(16000, mulberry32(3));
    expect(Math.max(...s.map(Math.abs))).toBeLessThanOrEqual(1);
    expect(s.every(Number.isFinite)).toBe(true);
    expect(Math.max(...s.slice(0, 1600).map(Math.abs))).toBeGreaterThan(.5);
  });
});
