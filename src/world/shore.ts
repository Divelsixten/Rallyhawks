// Where the land meets the lake: stands of reed in the shallows and boulders the ice has pushed up the bank.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PathIndex } from './course';
import { Reeds, type Clump } from './reeds';
import { mulberry32, noise } from './relief';
import { rock } from './nearby';
import { bedded, type Stone, type Stones } from './stones';
import { HALF_WORLD, WATER_Y } from './terrain';

export function buildShore(height: (x: number, z: number) => number, roads: PathIndex[], bridge: [number, number], stones: Stones, rapier: typeof RAPIER, world: RAPIER.World): { group: THREE.Group; reeds: Reeds } {
  const group = new THREE.Group(), r = mulberry32(7741), o = new THREE.Object3D();
  group.name = 'shore';
  const reeds: Clump[] = [];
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
      o.rotation.set((b - .5) * .3, a * 40, (pick * 20 - .5) * .3);
      const lie: Stone = { x, y: y + s * .1, z, size: [s, s, s], turn: bedded(o.quaternion, s * .8, x, z, height), sort: 'worn', warm: b * .55, moss: 0, solid: gap < 30 };
      stones.add(lie);
      if (lie.solid) world.createCollider(rock(rapier, lie));
    }
  }

  return { group, reeds: new Reeds(reeds, height) };
}
