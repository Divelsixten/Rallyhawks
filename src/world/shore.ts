// Where the land meets the lake: stands of reed in the shallows and boulders the ice has pushed up the bank.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { attribute, positionLocal, vec2, vec3 } from 'three/tsl';
import type { PathIndex } from './course';
import { material } from './deadwood';
import { mulberry32, noise } from './relief';
import { stone } from './roadFloor';
import { HALF_WORLD, WATER_Y } from './terrain';
import { WIND, gustAt, upNormal, type N, type V2, type V3 } from './vegetation';

const CELL = 90; // m: reeds are culled in squares

/** A clump of reed: arching blades and stems with golden plumes. aBend: 0 at the foot, 1 at the tip. */
function reed(r: () => number): THREE.BufferGeometry {
  const p: number[] = [], c: number[] = [], bend: number[] = [], index: number[] = [];
  const strip = (x: number, z: number, h: number, w: number, lean: number, plume: boolean) => {
    const a = r() * 6.283, ux = Math.cos(a), uz = Math.sin(a), first = p.length / 3, dry = r();
    const rows = plume ? [[0, .5, 0], [.5, .45, .06], [.75, .35, .14], [.96, .2, .27]] : [[0, 1, 0], [.45, .95, .16], [.8, .6, .6], [1, 0, 1]];
    for (const [t, wide, over] of rows) for (const side of [-1, 1]) {
      p.push(x + ux * lean * over - uz * side * w * wide, h * (t - (plume ? 0 : .12 * over)), z + uz * lean * over + ux * side * w * wide);
      bend.push(t);
      const k = .4 + .6 * t;
      c.push(.13 + .15 * dry * k, .14 + .09 * k, .045 + .035 * dry);
    }
    for (let i = 0; i < 3; i++) { const k = first + 2 * i; index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    // a loose tassel: slender tufts off the upper stem, all hanging over to one side
    if (plume) for (let b = 0; b < 13; b++) {
      const f = b / 12, t = .76 + .2 * f, over = lean * (.14 + .13 * f), long = (.3 - .12 * f) * (.7 + r() * .6), turn = a + (r() - .5) * 2.6 * (1 - f * .6), vx = Math.cos(turn), vz = Math.sin(turn), wide = .007 + r() * .006, k = p.length / 3, tone = .8 + r() * .45;
      const at = (q: number, side: number, rise: number) => { p.push(x + ux * over + vx * long * q - vz * side * wide, h * t + long * rise, z + uz * over + vz * long * q + vx * side * wide); bend.push(t + .1 * q); c.push(.33 * tone, .245 * tone, .125 * tone); };
      at(0, 0, 0); at(.42, -1, .3); at(.42, 1, .3); at(.95, 0, .12);
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  };
  for (let i = 0; i < 24; i++) {
    const a = r() * 6.283, d = Math.sqrt(r()) * .5, plume = i % 4 === 0;
    strip(Math.cos(a) * d, Math.sin(a) * d, (plume ? 1.9 : 1.2) + r() * .55, plume ? .011 : .013 + r() * .008, .3 + r() * .5, plume);
  }
  const g = new THREE.BufferGeometry(), up = new Float32Array(p.length);
  for (let i = 1; i < up.length; i += 3) up[i] = 1;
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(up, 3)); // lit like the ground they stand on
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  g.setAttribute('aBend', new THREE.Float32BufferAttribute(bend, 1));
  g.setIndex(index);
  return g;
}

export function buildShore(height: (x: number, z: number) => number, roads: PathIndex[], bridge: [number, number], detail: THREE.DataTexture, rapier: typeof RAPIER, world: RAPIER.World): THREE.Group {
  const group = new THREE.Group(), r = mulberry32(7741), o = new THREE.Object3D();
  group.name = 'shore';
  const reeds = new Map<string, { at: THREE.Matrix4; tone: number }[]>(), rocks: THREE.Matrix4[][] = [[], [], []];
  for (let i = 0; i < 420_000; i++) {
    const x = -HALF_WORLD + 5 + r() * (HALF_WORLD + 45), z = 60 + r() * (HALF_WORLD - 65), pick = r(), a = r(), b = r();
    const y = height(x, z);
    if (y < WATER_Y - .75 || y > WATER_Y + .75) continue;
    const road = roads[0].nearest(x, z), gap = road.dist - road.half;
    if (gap < 1.4 || (road.s > bridge[0] - 4 && road.s < bridge[1] + 4 && gap < 3)) continue;
    const wild = noise(x / 23 + 5, z / 23 + 2);
    if (y < WATER_Y + .22 && y > WATER_Y - .6 && wild + pick * .2 > .58) {
      o.position.set(x, y - .04, z);
      o.rotation.set(0, a * 6.283, 0);
      o.scale.set(.85 + b * .5, .75 + b * .5, .85 + b * .5);
      o.updateMatrix();
      const key = Math.floor(x / CELL) + ',' + Math.floor(z / CELL), list = reeds.get(key);
      const item = { at: o.matrix.clone(), tone: .8 + pick * .4 };
      if (list) list.push(item); else reeds.set(key, [item]);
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

  const leaf = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide, vertexColors: true });
  const bend = attribute('aBend', 'float') as unknown as N, here = vec2(positionLocal.x, positionLocal.z) as unknown as V2;
  const gust = gustAt(here, positionLocal.x.mul(.7) as unknown as N), push = WIND.mul(gust.mul(.42).add(.05)).mul(bend.mul(bend));
  leaf.normalNode = upNormal; // both sides alike
  leaf.positionNode = (positionLocal as unknown as V3).add(vec3(push.x, push.x.abs().mul(-.25), push.y));
  const shape = reed(r), tone = new THREE.Color();
  for (const list of reeds.values()) {
    const mesh = new THREE.InstancedMesh(shape, leaf, list.length);
    list.forEach((q, i) => { mesh.setMatrixAt(i, q.at); mesh.setColorAt(i, tone.setScalar(q.tone)); });
    mesh.name = 'reeds';
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    group.add(mesh);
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
  return group;
}
