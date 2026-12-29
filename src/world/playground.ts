// Rallyhawks Playground: rolling warm-diorama hills, a flowing gravel rally loop,
// a shared mask/biome texture (used by both terrain and WebGPU grass), Rapier collider,
// and a handful of stylized matte pine clusters and mossy boulders.
import * as THREE from 'three/webgpu';
import {
  dot, float, fract, mix, positionWorld, saturate, sin, smoothstep, texture, vec2, vec3,
} from 'three/tsl';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Surface } from '../sim/tuning';
import type { SurfaceQuery } from '../sim/vehicle';

export const WORLD_SIZE = 720;
export const HALF_WORLD = WORLD_SIZE / 2;
const GRID_SEGS = 240;
const MASK_RES = 512;
const ROAD_HALF_WIDTH = 4.6;
const SHOULDER_WIDTH = 2.4;

/**
 * Smooth rolling-hills heightfield (metres).
 * Keep in exact sync with terrainHeightTSL() in grass.ts so every grass clump sits cleanly on the ground.
 */
export function terrainHeight(x: number, z: number): number {
  const h1 = Math.sin(x * 0.0085 + 0.4) * Math.cos(z * 0.0075 - 0.3) * 11.5;
  const h2 = Math.sin((x * 0.6 + z * 0.8) * 0.014) * 5.0;
  const h3 = Math.cos((x * 0.7 - z * 0.5) * 0.026 + 1.1) * 2.1;
  const h4 = Math.sin(x * 0.052) * Math.sin(z * 0.048) * 0.65;
  const r2 = (x * x + z * z) / (HALF_WORLD * HALF_WORLD);
  const rim = Math.min(r2 * r2, 1.5) * 18.0;
  return h1 + h2 + h3 + h4 + rim;
}

/** Smooth 0..1 meadow dryness/straw variation (higher on hilltops & sunny patches). */
export function meadowDryness(x: number, z: number, h: number): number {
  const n1 = Math.sin(x * 0.021 + 0.7) * Math.cos(z * 0.019 - 0.4) * 0.5 + 0.5;
  const n2 = Math.sin((x * 0.8 - z * 0.6) * 0.047 + 1.9) * 0.5 + 0.5;
  const elev = Math.min(Math.max((h + 6) / 24, 0), 1);
  return Math.min(Math.max(n1 * 0.45 + n2 * 0.25 + elev * 0.4 - 0.05, 0), 1);
}

interface RoadSample {
  x: number;
  z: number;
  tx: number;
  tz: number;
}

/** Organic ~1.1 km closed rally loop with sweeping corners, an S-bend, and a tight hairpin. */
function buildRoadLoop(count = 240): RoadSample[] {
  const pts: { x: number; z: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const rx = 152 + 34 * Math.cos(2 * a - 0.4) + 18 * Math.sin(3 * a + 0.7);
    const rz = 128 + 28 * Math.sin(2 * a + 0.6) - 22 * Math.cos(3 * a - 0.2);
    pts.push({ x: Math.cos(a) * rx, z: Math.sin(a) * rz });
  }
  return pts.map((p, i) => {
    const prev = pts[(i - 1 + count) % count];
    const next = pts[(i + 1) % count];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const l = Math.hypot(dx, dz) || 1;
    return { x: p.x, z: p.z, tx: dx / l, tz: dz / l };
  });
}

function pointSegDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz || 1;
  const t = Math.min(Math.max(((px - ax) * abx + (pz - az) * abz) / lenSq, 0), 1);
  const dx = px - (ax + abx * t);
  const dz = pz - (az + abz * t);
  return dx * dx + dz * dz;
}

export function roadDistance(loop: RoadSample[], x: number, z: number): number {
  let best = Infinity;
  const n = loop.length;
  for (let i = 0; i < n; i++) {
    const a = loop[i];
    const b = loop[(i + 1) % n];
    const d2 = pointSegDistSq(x, z, a.x, a.z, b.x, b.z);
    if (d2 < best) best = d2;
  }
  return Math.sqrt(best);
}

/** Deterministic PRNG for repeatable tree/rock placement. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Shared RGBA8 mask texture (512x512): R = road surface, G = tyre ruts, B = meadow dryness. */
function buildMaskTexture(loop: RoadSample[]): { tex: THREE.DataTexture; roadGrid: Float32Array } {
  const data = new Uint8Array(MASK_RES * MASK_RES * 4);
  const roadGrid = new Float32Array(MASK_RES * MASK_RES);
  for (let j = 0; j < MASK_RES; j++) {
    const z = ((j + 0.5) / MASK_RES - 0.5) * WORLD_SIZE;
    for (let i = 0; i < MASK_RES; i++) {
      const x = ((i + 0.5) / MASK_RES - 0.5) * WORLD_SIZE;
      const d = roadDistance(loop, x, z);
      roadGrid[j * MASK_RES + i] = d;
      // 1 inside road, smoothly fading to 0 across the shoulder
      const road = 1 - Math.min(Math.max((d - ROAD_HALF_WIDTH) / SHOULDER_WIDTH, 0), 1);
      const roadSmooth = road * road * (3 - 2 * road);
      // Two worn tyre tracks at ~1.6 m from centreline
      const rut = Math.exp(-Math.pow((Math.abs(d - 1.55)) / 0.65, 2)) * roadSmooth;
      const h = terrainHeight(x, z);
      const dry = meadowDryness(x, z, h);
      const idx = (j * MASK_RES + i) * 4;
      data[idx] = Math.round(roadSmooth * 255);
      data[idx + 1] = Math.round(rut * 255);
      data[idx + 2] = Math.round(dry * 255);
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, MASK_RES, MASK_RES, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return { tex, roadGrid };
}

/** Fast O(1) road-distance lookup from the baked 512x512 grid (used by Rapier surfaceAt). */
function lookupRoadDist(grid: Float32Array, x: number, z: number): number {
  const gx = Math.min(Math.max(Math.floor(((x + HALF_WORLD) / WORLD_SIZE) * MASK_RES), 0), MASK_RES - 1);
  const gz = Math.min(Math.max(Math.floor(((z + HALF_WORLD) / WORLD_SIZE) * MASK_RES), 0), MASK_RES - 1);
  return grid[gz * MASK_RES + gx];
}

function buildTerrainMaterial(maskTex: THREE.DataTexture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.94, metalness: 0 });
  const uvWorld = vec2(positionWorld.x.add(HALF_WORLD), positionWorld.z.add(HALF_WORLD)).div(WORLD_SIZE);
  const m = texture(maskTex, uvWorld);
  const road = m.r;
  const rut = m.g;
  const dry = m.b;

  // Fine world-space gravel/earth grain so close-up surfaces feel tactile without external textures
  const gCell = vec2(positionWorld.x, positionWorld.z).mul(3.2).floor();
  const grain = fract(sin(dot(gCell, vec2(127.1, 311.7))).mul(43758.5453)).sub(0.5).mul(0.05);

  // Stylized Warm Diorama palette (linear RGB, matching grass roots seamlessly)
  const oliveSoil = vec3(0.095, 0.115, 0.042);
  const strawSoil = vec3(0.22, 0.185, 0.068);
  const meadow = mix(oliveSoil, strawSoil, dry);

  const verge = vec3(0.18, 0.145, 0.075);
  const gravel = vec3(0.22, 0.185, 0.135);
  const rutDark = vec3(0.135, 0.112, 0.082);

  const vergeMix = smoothstep(0.05, 0.45, road);
  const roadMix = smoothstep(0.42, 0.85, road);
  const roadCol = mix(gravel, rutDark, rut.mul(0.75));
  const baseCol = mix(mix(meadow, verge, vergeMix), roadCol, roadMix);

  mat.colorNode = saturate(baseCol.add(grain.mul(mix(float(0.5), float(1.1), roadMix))));
  return mat;
}

/** Stylized tall matte pine/cypress trees & mossy boulders — cohesive with the warm diorama palette. */
function buildScenery(loop: RoadSample[], rapier: typeof RAPIER, world: RAPIER.World): THREE.Group {
  const group = new THREE.Group();
  group.name = 'scenery';
  const rng = mulberry32(4109);

  // Tall layered stylized conifers (echoing itwasdry.com's tall dark grove silhouette)
  const trunkMat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#4a3a2c'), roughness: 0.94, metalness: 0 });
  const crownMats = [
    new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#2c3c28'), roughness: 0.92, metalness: 0 }),
    new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#36472f'), roughness: 0.92, metalness: 0 }),
    new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#243322'), roughness: 0.93, metalness: 0 }),
  ];

  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 6.5, 7);
  trunkGeo.translate(0, 3.25, 0);
  const cone1 = new THREE.ConeGeometry(1.9, 6.2, 7);
  cone1.translate(0, 6.8, 0);
  const cone2 = new THREE.ConeGeometry(1.5, 5.6, 7);
  cone2.translate(0, 9.8, 0);
  const cone3 = new THREE.ConeGeometry(1.05, 4.6, 7);
  cone3.translate(0, 12.6, 0);

  const placeTree = (x: number, z: number, scale: number, matIdx: number) => {
    const y = terrainHeight(x, z) - 0.25;
    const t = new THREE.Group();
    t.position.set(x, y, z);
    t.rotation.y = rng() * Math.PI * 2;
    t.scale.set(scale * (0.85 + rng() * 0.3), scale, scale * (0.85 + rng() * 0.3));
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    const cm = crownMats[matIdx % crownMats.length];
    for (const g of [cone1, cone2, cone3]) {
      const m = new THREE.Mesh(g, cm);
      m.castShadow = true;
      m.receiveShadow = true;
      t.add(m);
    }
    t.add(trunk);
    group.add(t);

    // Solid trunk collider so driving straight into a tree stops the car
    const col = rapier.ColliderDesc.cylinder(3.0 * scale, 0.35 * scale).setTranslation(x, y + 3.0 * scale, z);
    world.createCollider(col);
  };

  // Iconic tight grove of 5 tall pines visible right ahead of the spawn bend
  const s0 = loop[14];
  const nx0 = -s0.tz;
  const nz0 = s0.tx;
  const groveX = s0.x + nx0 * 14;
  const groveZ = s0.z + nz0 * 14;
  for (let i = 0; i < 5; i++) {
    const ox = (rng() - 0.5) * 8;
    const oz = (rng() - 0.5) * 8;
    placeTree(groveX + ox, groveZ + oz, 1.05 + rng() * 0.45, i);
  }

  // Natural scattered groves across the valley and distant hills (kept >= 11 m from road centreline)
  let clusters = 0;
  for (let attempt = 0; attempt < 220 && clusters < 18; attempt++) {
    const cx = (rng() - 0.5) * 520;
    const cz = (rng() - 0.5) * 520;
    if (roadDistance(loop, cx, cz) < 15) continue;
    clusters++;
    const count = 2 + Math.floor(rng() * 4);
    for (let k = 0; k < count; k++) {
      const tx = cx + (rng() - 0.5) * 14;
      const tz = cz + (rng() - 0.5) * 14;
      if (roadDistance(loop, tx, tz) < 11) continue;
      placeTree(tx, tz, 0.78 + rng() * 0.65, clusters + k);
    }
  }

  // Weathered matte boulders along ridges and bends
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  const rockMat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#6a665d'), roughness: 0.94, metalness: 0, flatShading: true });
  for (let i = 0; i < 36; i++) {
    const rx = (rng() - 0.5) * 480;
    const rz = (rng() - 0.5) * 480;
    if (roadDistance(loop, rx, rz) < 10.5) continue;
    const ry = terrainHeight(rx, rz);
    const sx = 1.0 + rng() * 2.2;
    const sy = 0.65 + rng() * 1.1;
    const sz = 1.0 + rng() * 2.0;
    const m = new THREE.Mesh(rockGeo, rockMat);
    m.position.set(rx, ry + sy * 0.25, rz);
    m.scale.set(sx, sy, sz);
    m.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.4);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    const col = rapier.ColliderDesc.ball(Math.min(sx, sz) * 0.75).setTranslation(rx, ry + sy * 0.25, rz);
    world.createCollider(col);
  }

  return group;
}

export interface Playground {
  group: THREE.Group;
  maskTex: THREE.DataTexture;
  surfaceAt: SurfaceQuery;
  spawn(): { position: THREE.Vector3; yawDeg: number };
}

export function buildPlayground(rapier: typeof RAPIER, world: RAPIER.World): Playground {
  const group = new THREE.Group();
  group.name = 'playground';

  const loop = buildRoadLoop();
  const { tex: maskTex, roadGrid } = buildMaskTexture(loop);

  // Smooth rolling-hills terrain geometry
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, GRID_SEGS, GRID_SEGS);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();

  const terrain = new THREE.Mesh(geo, buildTerrainMaterial(maskTex));
  terrain.name = 'terrain';
  terrain.receiveShadow = true;
  group.add(terrain);

  // Exact Rapier trimesh collider from the terrain mesh
  const verts = new Float32Array(pos.array as ArrayLike<number>);
  const idxAttr = geo.index!;
  const indices = new Uint32Array(idxAttr.array as ArrayLike<number>);
  const col = rapier.ColliderDesc.trimesh(verts, indices);
  world.createCollider(col);

  // Stylized pine groves and mossy boulders
  group.add(buildScenery(loop, rapier, world));

  const surfaceAt: SurfaceQuery = (_c, _f, point): Surface =>
    lookupRoadDist(roadGrid, point.x, point.z) < ROAD_HALF_WIDTH + 0.5 ? 'gravel' : 'grass';

  const sStart = loop[0];
  const spawnPos = new THREE.Vector3(sStart.x, terrainHeight(sStart.x, sStart.z) + 0.35, sStart.z);
  // Vehicle +X forward, +Z right -> UE yawDeg = atan2(tz, tx) in degrees
  const spawnYawDeg = (Math.atan2(sStart.tz, sStart.tx) * 180) / Math.PI;

  return {
    group,
    maskTex,
    surfaceAt,
    spawn: () => ({ position: spawnPos.clone(), yawDeg: spawnYawDeg }),
  };
}
