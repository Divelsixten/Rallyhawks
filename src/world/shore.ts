// Where the land meets the lake: stands of reed in the shallows and boulders the ice has pushed up the bank.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PathIndex } from './course';
import { material } from './deadwood';
import { Reeds, type Clump } from './reeds';
import { mulberry32, noise } from './relief';
import { stone } from './roadFloor';
import { HALF_WORLD, WATER_Y } from './terrain';

export function buildShore(height: (x: number, z: number) => number, roads: PathIndex[], bridge: [number, number], detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World): { group: THREE.Group; reeds: Reeds } {
  const group = new THREE.Group(), r = mulberry32(7741), o = new THREE.Object3D();
  group.name = 'shore';
  const reeds: Clump[] = [], rocks: THREE.Matrix4[][] = [[], [], []];
  for (let i = 0; i < 420_000; i++) {
    const x = -HALF_WORLD + 5 + r() * (HALF_WORLD + 45), z = 60 + r() * (HALF_WORLD - 65), pick = r(), a = r(), b = r();
    const y = height(x, z);
    if (y < WATER_Y - .75 || y > WATER_Y + .75) continue;
    const road = roads[0].nearest(x, z), gap = road.dist - road.half;
    if (gap < 1.4 || (road.s > bridge[0] - 4 && road.s < bridge[1] + 4 && gap < 3)) continue;
    const wild = noise(x / 23 + 5, z / 23 + 2);
    if (y < WATER_Y + .22 && y > WATER_Y - .6 && wild + pick * .2 > .58) {
      reeds.push({ x, y: y - .04, z, yaw: a * 6.283, wide: .85 + b * .5, tall: .75 + b * .45, tone: .78 + pick * .44, hue: (wild * 7 + a) % 1 });
    } else if (pick < (gap < 25 ? .032 : .008) && wild < .52 && gap > 1.9) {
      const s = .25 + a ** 2 * 1.15;
      if (gap < s + 1.1) continue;
      o.position.set(x, y + s * .15, z);
      o.rotation.set((b - .5) * .5, a * 40, (pick * 20 - .5) * .3);
      o.scale.setScalar(s);
      o.updateMatrix();
      rocks[i % 3].push(o.matrix.clone());
      if (gap < 30) world.createCollider(rapier.ColliderDesc.ball(s * .74).setTranslation(x, y + s * .06, z));
    }
  }

  const rough = material(detail, true);
  for (const list of rocks) {
    const g = stone(r, 3, 12, .72);
    g.setAttribute('aWood', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count), 1));
    const mesh = new THREE.InstancedMesh(g, rough, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.name = 'shore-rocks';
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return { group, reeds: new Reeds(reeds, height) };
}
