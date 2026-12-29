// Kazakh Steppe Rally Circuit (Assy Plateau / Trans-Ili Alatau real DEM).
// Features:
//  - Real SE Kazakhstan DEM valley heightmap + distant snow-capped Tian Shan mountain panorama
//  - Flowing ~2.14 km wide gravel rally loop (10.8 m wide for multiplayer) with 4 sculpted jump crests (yumps)
//  - Exact 16-bit RG heightmap DataTexture (NearestFilter) + RGBA8 road/biome/poppy mask for GPU grass & poppies
//  - Steppe sandstone outcrops, subtle rally corner markers, start/finish gate — zero houses, zero pine forests
import * as THREE from 'three/webgpu';
import {
  dot, float, fract, mix, normalWorldGeometry, positionWorld, saturate, sin, smoothstep, texture, vec2, vec3,
} from 'three/tsl';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Road } from '../sim/road';
import type { Surface } from '../sim/tuning';
import type { SurfaceQuery } from '../sim/vehicle';

export const WORLD_SIZE = 1040;
export const HALF_WORLD = WORLD_SIZE / 2;
export const HEIGHT_RES = 512;
const DEM_RES = 256;
const HORIZON_RES = 128;
const HORIZON_SIZE = 11500;
const ROAD_HALF_WIDTH = 5.4; // 10.8 m wide for side-by-side multiplayer racing
const SHOULDER_WIDTH = 2.8;
const CARVE_WIDTH = 16.0;

export interface DemMeta {
  valley: { res: number; scaleM: number };
  horizon: { res: number; scaleM: number };
}

export interface SteppeDem {
  meta: DemMeta;
  valley: Uint16Array;
  horizon: Uint16Array;
}

interface RoadSample {
  x: number;
  z: number;
  y: number;
  tx: number;
  tz: number;
  s: number;
  curvature: number;
}

/** Deterministic PRNG for repeatable steppe rocks & markers across multiplayer clients. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bilinear sample of a normalized Uint16 DEM grid over [-halfSize, +halfSize]. */
function sampleDem(grid: Uint16Array, res: number, halfSize: number, scaleM: number, x: number, z: number): number {
  const u = Math.min(Math.max((x + halfSize) / (halfSize * 2), 0), 1) * (res - 1);
  const v = Math.min(Math.max((z + halfSize) / (halfSize * 2), 0), 1) * (res - 1);
  const x0 = Math.floor(u), x1 = Math.min(res - 1, x0 + 1), tx = u - x0;
  const y0 = Math.floor(v), y1 = Math.min(res - 1, y0 + 1), ty = v - y0;
  const a = grid[y0 * res + x0] * (1 - tx) + grid[y0 * res + x1] * tx;
  const b = grid[y1 * res + x0] * (1 - tx) + grid[y1 * res + x1] * tx;
  return ((a * (1 - ty) + b * ty) / 65535) * scaleM;
}

/** Smooth 0..1 Kazakh spring steppe dryness variation (straw gold on crests, dusty sage in hollows). */
export function meadowDryness(x: number, z: number, h: number): number {
  const n1 = Math.sin(x * 0.015 + 0.7) * Math.cos(z * 0.014 - 0.4) * 0.5 + 0.5;
  const n2 = Math.sin((x * 0.75 - z * 0.65) * 0.036 + 1.8) * 0.5 + 0.5;
  const elev = Math.min(Math.max(h / 34, 0), 1);
  return Math.min(Math.max(n1 * 0.45 + n2 * 0.25 + elev * 0.35 - 0.03, 0), 1);
}

/** Natural clustered 0..1 wild red poppy meadow mask (organic sweeping carpets, never uniform confetti). */
export function poppyPatchAt(x: number, z: number): number {
  // Domain-warped low-frequency blobs so poppies grow in authentic steppe drifts
  const wx = x + Math.sin(z * 0.018 + 0.9) * 28;
  const wz = z + Math.cos(x * 0.016 - 0.5) * 28;
  const p1 = Math.sin(wx * 0.024 + 0.3) * Math.cos(wz * 0.021 - 1.1);
  const p2 = Math.sin((wx * 0.6 + wz * 0.8) * 0.043 + 2.2) * 0.45;
  const p3 = Math.cos((wx * 0.8 - wz * 0.5) * 0.075) * 0.2;
  const raw = (p1 + p2 + p3) * 0.5 + 0.42;
  return Math.min(Math.max(raw, 0), 1);
}

/**
 * Flowing ~2.14 km closed Kazakh Steppe rally loop with sweeping fast corners, S-bends,
 * a wide hairpin, and 4 pronounced Group-B jump crests ("yumps").
 */
function buildSteppeCircuit(dem: SteppeDem, count = 320): RoadSample[] {
  const pts: { x: number; z: number }[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const rx = 318 + 72 * Math.cos(2 * a - 0.35) + 46 * Math.sin(3 * a + 0.6) - 24 * Math.cos(4 * a + 0.2);
    const rz = 292 + 64 * Math.sin(2 * a + 0.5) - 52 * Math.cos(3 * a - 0.25) + 22 * Math.sin(4 * a - 0.4);
    pts.push({ x: Math.cos(a) * rx, z: Math.sin(a) * rz });
  }

  // Arc length & raw DEM height along the circuit
  const sArr = new Float64Array(count);
  const rawY = new Float64Array(count);
  let totalLen = 0;
  for (let i = 0; i < count; i++) {
    if (i > 0) totalLen += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    sArr[i] = totalLen;
    rawY[i] = sampleDem(dem.valley, dem.meta.valley.res, HALF_WORLD, dem.meta.valley.scaleM, pts[i].x, pts[i].z);
  }
  totalLen += Math.hypot(pts[0].x - pts[count - 1].x, pts[0].z - pts[count - 1].z);

  // Smooth road elevation along the loop so climbs/descents flow naturally over the real DEM
  const smoothY = new Float64Array(count);
  const win = 8;
  for (let i = 0; i < count; i++) {
    let sum = 0;
    for (let k = -win; k <= win; k++) sum += rawY[(i + k + count) % count];
    smoothY[i] = sum / (win * 2 + 1);
  }

  // Sculpt 4 asymmetric rally jump crests ("yumps") along fast sections so you genuinely catch air at 90-140 km/h!
  // Each yump: [fraction along lap, height (m), lead-in ramp (m), drop-off landing (m)]
  const yumps: [number, number, number, number][] = [
    [0.09, 3.3, 30, 17], // signature crest shortly after Start/Finish!
    [0.34, 3.8, 34, 18], // big back-straight steppe yump
    [0.61, 3.1, 28, 16], // fast blind sweeper crest
    [0.85, 3.6, 32, 18], // final-sector jump heading back toward start
  ];
  for (let i = 0; i < count; i++) {
    let bump = 0;
    for (const [frac, h, lead, drop] of yumps) {
      let ds = sArr[i] - frac * totalLen;
      if (ds > totalLen * 0.5) ds -= totalLen;
      if (ds < -totalLen * 0.5) ds += totalLen;
      const sigma = ds < 0 ? lead : drop;
      const u = ds / sigma;
      if (Math.abs(u) < 2.6) bump += h * Math.exp(-u * u * 1.45);
    }
    smoothY[i] += bump;
  }

  // Tangents and signed curvature (for placing rally corner chevron markers on sharp outer bends)
  return pts.map((p, i) => {
    const prev = pts[(i - 1 + count) % count];
    const next = pts[(i + 1) % count];
    const dx = next.x - prev.x;
    const dz = next.z - prev.z;
    const l = Math.hypot(dx, dz) || 1;
    const tx = dx / l, tz = dz / l;
    const p2 = pts[(i - 4 + count) % count];
    const n2 = pts[(i + 4) % count];
    const v1x = p.x - p2.x, v1z = p.z - p2.z;
    const v2x = n2.x - p.x, v2z = n2.z - p.z;
    const l1 = Math.hypot(v1x, v1z) || 1, l2 = Math.hypot(v2x, v2z) || 1;
    const cross = (v1x * v2z - v1z * v2x) / (l1 * l2);
    return { x: p.x, z: p.z, y: smoothY[i], tx, tz, s: sArr[i], curvature: cross };
  });
}

/** Spatial grid for fast nearest-road queries when baking 512x512 DEM + mask textures. */
interface RoadQuery {
  dist: number;
  roadY: number;
}

class CircuitIndex {
  private readonly cellSize = 40;
  private readonly cells = new Map<string, number[]>();

  constructor(private readonly loop: RoadSample[]) {
    for (let i = 0; i < loop.length; i++) {
      const a = loop[i];
      const b = loop[(i + 1) % loop.length];
      const minX = Math.floor(Math.min(a.x, b.x) / this.cellSize) - 1;
      const maxX = Math.floor(Math.max(a.x, b.x) / this.cellSize) + 1;
      const minZ = Math.floor(Math.min(a.z, b.z) / this.cellSize) - 1;
      const maxZ = Math.floor(Math.max(a.z, b.z) / this.cellSize) + 1;
      for (let cx = minX; cx <= maxX; cx++) {
        for (let cz = minZ; cz <= maxZ; cz++) {
          const k = `${cx},${cz}`;
          let arr = this.cells.get(k);
          if (!arr) this.cells.set(k, (arr = []));
          arr.push(i);
        }
      }
    }
  }

  nearest(x: number, z: number): RoadQuery {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    const list = this.cells.get(`${cx},${cz}`);
    if (!list) return { dist: 999, roadY: 0 };
    let bestD2 = Infinity;
    let bestY = 0;
    const n = this.loop.length;
    for (const i of list) {
      const a = this.loop[i];
      const b = this.loop[(i + 1) % n];
      const abx = b.x - a.x;
      const abz = b.z - a.z;
      const lenSq = abx * abx + abz * abz || 1;
      const t = Math.min(Math.max(((x - a.x) * abx + (z - a.z) * abz) / lenSq, 0), 1);
      const dx = x - (a.x + abx * t);
      const dz = z - (a.z + abz * t);
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestY = a.y + (b.y - a.y) * t;
      }
    }
    return { dist: Math.sqrt(bestD2), roadY: bestY };
  }
}

interface BakedField {
  heightGrid: Float32Array;
  roadGrid: Float32Array;
  heightTex: THREE.DataTexture;
  maskTex: THREE.DataTexture;
  minY: number;
  maxY: number;
}

/** Bake road-carved Kazakhstan DEM + shared 16-bit height texture and road/biome/poppy mask texture. */
function bakeField(dem: SteppeDem, index: CircuitIndex): BakedField {
  const n = HEIGHT_RES;
  const heightGrid = new Float32Array(n * n);
  const roadGrid = new Float32Array(n * n);
  const maskData = new Uint8Array(n * n * 4);
  let minY = Infinity;
  let maxY = -Infinity;

  for (let j = 0; j < n; j++) {
    const z = ((j + 0.5) / n - 0.5) * WORLD_SIZE;
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n - 0.5) * WORLD_SIZE;
      const rawH = sampleDem(dem.valley, dem.meta.valley.res, HALF_WORLD, dem.meta.valley.scaleM, x, z);
      const q = index.nearest(x, z);
      const d = q.dist;
      roadGrid[j * n + i] = d;

      // Blend raw Kazakhstan DEM cleanly into the carved rally road & embankment
      let h = rawH;
      if (d < ROAD_HALF_WIDTH + CARVE_WIDTH) {
        const w = 1 - Math.min(Math.max((d - ROAD_HALF_WIDTH - 0.8) / CARVE_WIDTH, 0), 1);
        const smooth = w * w * (3 - 2 * w);
        h = rawH * (1 - smooth) + q.roadY * smooth;
      }
      heightGrid[j * n + i] = h;
      if (h < minY) minY = h;
      if (h > maxY) maxY = h;

      // Road & shoulder masks
      const road = 1 - Math.min(Math.max((d - ROAD_HALF_WIDTH) / SHOULDER_WIDTH, 0), 1);
      const roadSmooth = road * road * (3 - 2 * road);
      // Double tyre tracks on the wide steppe rally piste
      const rut = Math.exp(-Math.pow((Math.abs(d - 1.9)) / 0.78, 2)) * roadSmooth;
      const dry = meadowDryness(x, z, h);
      // Wild red poppies grow in sweeping patches across the steppe, never on the gravel piste
      const poppy = poppyPatchAt(x, z) * (1 - roadSmooth);

      const idx = (j * n + i) * 4;
      maskData[idx] = Math.round(roadSmooth * 255);
      maskData[idx + 1] = Math.round(rut * 255);
      maskData[idx + 2] = Math.round(dry * 255);
      maskData[idx + 3] = Math.round(poppy * 255);
    }
  }

  // Encode exact height in 16-bit RG (NearestFilter + manual bilinear in TSL = zero contour glitches on WebGPU & WebGL2)
  const span = Math.max(maxY - minY, 0.01);
  const heightData = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    const q16 = Math.min(65535, Math.max(0, Math.round(((heightGrid[k] - minY) / span) * 65535)));
    heightData[k * 4] = q16 >> 8;
    heightData[k * 4 + 1] = q16 & 255;
    heightData[k * 4 + 2] = 0;
    heightData[k * 4 + 3] = 255;
  }

  const heightTex = new THREE.DataTexture(heightData, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  heightTex.magFilter = THREE.NearestFilter;
  heightTex.minFilter = THREE.NearestFilter;
  heightTex.wrapS = THREE.ClampToEdgeWrapping;
  heightTex.wrapT = THREE.ClampToEdgeWrapping;
  heightTex.colorSpace = THREE.NoColorSpace;
  heightTex.needsUpdate = true;

  const maskTex = new THREE.DataTexture(maskData, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  maskTex.magFilter = THREE.LinearFilter;
  maskTex.minFilter = THREE.LinearFilter;
  maskTex.wrapS = THREE.ClampToEdgeWrapping;
  maskTex.wrapT = THREE.ClampToEdgeWrapping;
  maskTex.colorSpace = THREE.NoColorSpace;
  maskTex.needsUpdate = true;

  return { heightGrid, roadGrid, heightTex, maskTex, minY, maxY };
}

function sampleBaked(grid: Float32Array, x: number, z: number): number {
  const n = HEIGHT_RES;
  const u = Math.min(Math.max((x + HALF_WORLD) / WORLD_SIZE, 0), 1) * (n - 1);
  const v = Math.min(Math.max((z + HALF_WORLD) / WORLD_SIZE, 0), 1) * (n - 1);
  const x0 = Math.floor(u), x1 = Math.min(n - 1, x0 + 1), tx = u - x0;
  const y0 = Math.floor(v), y1 = Math.min(n - 1, y0 + 1), ty = v - y0;
  const a = grid[y0 * n + x0] * (1 - tx) + grid[y0 * n + x1] * tx;
  const b = grid[y1 * n + x0] * (1 - tx) + grid[y1 * n + x1] * tx;
  return a * (1 - ty) + b * ty;
}

function buildTerrainMaterial(maskTex: THREE.DataTexture): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.94, metalness: 0 });
  const uvWorld = vec2(positionWorld.x.add(HALF_WORLD), positionWorld.z.add(HALF_WORLD)).div(WORLD_SIZE);
  const m = texture(maskTex, uvWorld);
  const road = m.r;
  const rut = m.g;
  const dry = m.b;
  const poppy = m.a;

  const gCell = vec2(positionWorld.x, positionWorld.z).mul(3.0).floor();
  const grain = fract(sin(dot(gCell, vec2(127.1, 311.7))).mul(43758.5453)).sub(0.5).mul(0.048);

  // Kazakh Steppe palette (linear RGB): sage-olive lows -> golden straw ridges + subtle red-earth hint under poppy drifts
  const sageEarth = vec3(0.11, 0.12, 0.048);
  const strawEarth = vec3(0.24, 0.195, 0.078);
  const poppyHint = vec3(0.26, 0.12, 0.055);
  const meadow = mix(mix(sageEarth, strawEarth, dry), poppyHint, smoothstep(0.58, 0.92, poppy).mul(0.25));

  // Kazakh Silk-Way ochre-clay gravel piste with dusty ruts
  const verge = vec3(0.21, 0.165, 0.088);
  const gravel = vec3(0.28, 0.22, 0.145);
  const rutDark = vec3(0.17, 0.132, 0.086);

  const vergeMix = smoothstep(0.05, 0.44, road);
  const roadMix = smoothstep(0.42, 0.84, road);
  const roadCol = mix(gravel, rutDark, rut.mul(0.75));
  const baseCol = mix(mix(meadow, verge, vergeMix), roadCol, roadMix);

  mat.colorNode = saturate(baseCol.add(grain.mul(mix(float(0.55), float(1.15), roadMix))));
  return mat;
}

/** Distant snow-dusted Tian Shan / Trans-Ili Alatau mountain ring built from real z=9 Kazakhstan DEM. */
function buildHorizonMountains(dem: SteppeDem, baseOffsetY: number): THREE.Mesh {
  const segs = HORIZON_RES - 1;
  const geo = new THREE.PlaneGeometry(HORIZON_SIZE, HORIZON_SIZE, segs, segs);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const halfH = HORIZON_SIZE / 2;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const dist = Math.hypot(x, z);
    // Keep the central driveable valley cleanly recessed underneath so it never z-fights with the playable terrain
    const outerW = Math.min(Math.max((dist - (HALF_WORLD + 120)) / 1400, 0), 1);
    const smooth = outerW * outerW * (3 - 2 * outerW);
    const mtn = sampleDem(dem.horizon, dem.meta.horizon.res, halfH, dem.meta.horizon.scaleM, x, z);
    const rimLift = Math.min(Math.max((dist - HALF_WORLD) / 3800, 0), 1) * 160;
    const y = smooth > 0.001 ? baseOffsetY - 8 + smooth * (mtn + rimLift) : baseOffsetY - 35;
    pos.setY(i, y);
  }
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0 });
  const h = positionWorld.y.sub(baseOffsetY);
  const slopeUp = saturate(normalWorldGeometry.y);

  // Warm steppe foothills -> slate blue-gray Tian Shan rock -> matte snow-capped ridges
  const foothill = vec3(0.24, 0.21, 0.12);
  const slateRock = vec3(0.18, 0.21, 0.26);
  const snowCap = vec3(0.66, 0.69, 0.74);

  const rockMix = smoothstep(float(45), float(210), h);
  const snowMix = smoothstep(float(330), float(560), h).mul(smoothstep(float(0.45), float(0.76), slopeUp));
  mat.colorNode = mix(mix(foothill, slateRock, rockMix), snowCap, snowMix);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'tian-shan-horizon';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/** Steppe scenery: Start/Finish gate, subtle rally corner chevrons, weathered sandstone outcrops & sparse sagebrush. */
function buildSteppeScenery(loop: RoadSample[], baked: BakedField, rapier: typeof RAPIER, world: RAPIER.World): THREE.Group {
  const group = new THREE.Group();
  group.name = 'steppe-scenery';
  const rng = mulberry32(7875);

  // 1) Minimalist Start/Finish rally gate at loop[0] (matte slate posts + rally-yellow top banner)
  const s0 = loop[0];
  const gateY = sampleBaked(baked.heightGrid, s0.x, s0.z);
  const gate = new THREE.Group();
  gate.position.set(s0.x, gateY, s0.z);
  gate.rotation.y = Math.atan2(-s0.tz, s0.tx); // local +X along road, +Z across road

  const postMat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#2c2e32'), roughness: 0.88, metalness: 0.05 });
  const bannerMat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#e8be32'), roughness: 0.82, metalness: 0 });
  const postGeo = new THREE.BoxGeometry(0.32, 6.2, 0.32);
  const barGeo = new THREE.BoxGeometry(0.36, 0.9, ROAD_HALF_WIDTH * 2 + 2.8);

  const leftPost = new THREE.Mesh(postGeo, postMat);
  leftPost.position.set(0, 3.0, -(ROAD_HALF_WIDTH + 1.3));
  leftPost.castShadow = true;
  const rightPost = new THREE.Mesh(postGeo, postMat);
  rightPost.position.set(0, 3.0, ROAD_HALF_WIDTH + 1.3);
  rightPost.castShadow = true;
  const topBar = new THREE.Mesh(barGeo, bannerMat);
  topBar.position.set(0, 5.7, 0);
  topBar.castShadow = true;
  gate.add(leftPost, rightPost, topBar);
  group.add(gate);

  // 2) Subtle rally corner markers along outside of sharper bends so players read corners at 130 km/h
  const markerPostGeo = new THREE.BoxGeometry(0.14, 1.35, 0.14);
  const markerSignGeo = new THREE.BoxGeometry(0.1, 0.55, 0.65);
  for (let i = 6; i < loop.length; i += 4) {
    const s = loop[i];
    if (Math.abs(s.curvature) < 0.095) continue;
    // Place on the outside of the bend
    const side = s.curvature > 0 ? -1 : 1;
    const nx = -s.tz * side;
    const nz = s.tx * side;
    const mx = s.x + nx * (ROAD_HALF_WIDTH + 1.8);
    const mz = s.z + nz * (ROAD_HALF_WIDTH + 1.8);
    const my = sampleBaked(baked.heightGrid, mx, mz);
    const mk = new THREE.Group();
    mk.position.set(mx, my, mz);
    mk.rotation.y = Math.atan2(-s.tz, s.tx);
    const p = new THREE.Mesh(markerPostGeo, postMat);
    p.position.y = 0.65;
    p.castShadow = true;
    const sign = new THREE.Mesh(markerSignGeo, bannerMat);
    sign.position.y = 1.15;
    sign.castShadow = true;
    mk.add(p, sign);
    group.add(mk);
  }

  // 3) Flat weathered steppe sandstone outcrops (kept >= 14 m from the road centreline)
  const rockGeo = new THREE.DodecahedronGeometry(1, 1);
  const rockMat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#7a6f5e'), roughness: 0.95, metalness: 0, flatShading: true });
  let placedRocks = 0;
  for (let attempt = 0; attempt < 260 && placedRocks < 42; attempt++) {
    const rx = (rng() - 0.5) * (WORLD_SIZE - 90);
    const rz = (rng() - 0.5) * (WORLD_SIZE - 90);
    if (sampleBaked(baked.roadGrid, rx, rz) < ROAD_HALF_WIDTH + 10) continue;
    placedRocks++;
    const ry = sampleBaked(baked.heightGrid, rx, rz);
    const sx = 1.8 + rng() * 3.8;
    const sy = 0.65 + rng() * 1.4;
    const sz = 1.5 + rng() * 3.4;
    const m = new THREE.Mesh(rockGeo, rockMat);
    m.position.set(rx, ry + sy * 0.18, rz);
    m.scale.set(sx, sy, sz);
    m.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
    const col = rapier.ColliderDesc.ball(Math.min(sx, sz) * 0.68).setTranslation(rx, ry + sy * 0.18, rz);
    world.createCollider(col);
  }

  // 4) Sparse low matte steppe sagebrush / saxaul shrubs (zero collision frustration, pure atmosphere)
  const bushGeo = new THREE.IcosahedronGeometry(0.65, 1);
  const bushMat = new THREE.MeshStandardNodeMaterial({ color: new THREE.Color('#5a5f3b'), roughness: 0.95, metalness: 0, flatShading: true });
  let placedBushes = 0;
  for (let attempt = 0; attempt < 400 && placedBushes < 95; attempt++) {
    const bx = (rng() - 0.5) * (WORLD_SIZE - 70);
    const bz = (rng() - 0.5) * (WORLD_SIZE - 70);
    if (sampleBaked(baked.roadGrid, bx, bz) < ROAD_HALF_WIDTH + 4.5) continue;
    placedBushes++;
    const by = sampleBaked(baked.heightGrid, bx, bz);
    const s = 0.7 + rng() * 1.15;
    const m = new THREE.Mesh(bushGeo, bushMat);
    m.position.set(bx, by + 0.22 * s, bz);
    m.scale.set(s * 1.35, s * 0.65, s * 1.25);
    m.rotation.y = rng() * Math.PI * 2;
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }

  return group;
}

export interface Playground {
  group: THREE.Group;
  heightTex: THREE.DataTexture;
  maskTex: THREE.DataTexture;
  minY: number;
  maxY: number;
  road: Road;
  lapLengthM: number;
  surfaceAt: SurfaceQuery;
  spawn(): { position: THREE.Vector3; yawDeg: number };
}

export function buildPlayground(dem: SteppeDem, rapier: typeof RAPIER, world: RAPIER.World): Playground {
  const group = new THREE.Group();
  group.name = 'kazakh-steppe';

  const loop = buildSteppeCircuit(dem);
  const index = new CircuitIndex(loop);
  const baked = bakeField(dem, index);

  // Build smooth DEM terrain mesh (256x256 quads over 1040 m x 1040 m)
  const geo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, DEM_RES, DEM_RES);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, sampleBaked(baked.heightGrid, pos.getX(i), pos.getZ(i)));
  }
  geo.computeVertexNormals();

  const terrain = new THREE.Mesh(geo, buildTerrainMaterial(baked.maskTex));
  terrain.name = 'steppe-terrain';
  terrain.receiveShadow = true;
  group.add(terrain);

  // Exact Rapier trimesh collider from the terrain mesh
  const verts = new Float32Array(pos.array as ArrayLike<number>);
  const indices = new Uint32Array(geo.index!.array as ArrayLike<number>);
  world.createCollider(rapier.ColliderDesc.trimesh(verts, indices));

  // Distant real Kazakhstan Tian Shan mountain panorama
  group.add(buildHorizonMountains(dem, baked.minY));

  // Start/Finish gate, corner markers, steppe sandstone outcrops & sparse sagebrush
  group.add(buildSteppeScenery(loop, baked, rapier, world));

  // Road centerline for lap tracking & multiplayer progress sync
  const pFlat: number[] = [];
  const halfWidths: number[] = [];
  const sList: number[] = [];
  const surfIdx: number[] = [];
  for (const s of loop) {
    pFlat.push(s.x, sampleBaked(baked.heightGrid, s.x, s.z), s.z);
    halfWidths.push(ROAD_HALF_WIDTH);
    sList.push(s.s);
    surfIdx.push(0);
  }
  const last = loop[loop.length - 1];
  const lapLengthM = last.s + Math.hypot(loop[0].x - last.x, loop[0].z - last.z);

  // Repeat the start at the full distance so interpolation covers the final segment too.
  pFlat.push(pFlat[0], pFlat[1], pFlat[2]);
  halfWidths.push(ROAD_HALF_WIDTH);
  sList.push(lapLengthM);
  surfIdx.push(0);
  const road = new Road({ p: pFlat, half_width: halfWidths, s: sList, surface: surfIdx, surfaces: ['gravel'], closed: true });

  const surfaceAt: SurfaceQuery = (_c, _f, point): Surface =>
    sampleBaked(baked.roadGrid, point.x, point.z) < ROAD_HALF_WIDTH + 0.6 ? 'gravel' : 'grass';

  const sStart = loop[0];
  const spawnPos = new THREE.Vector3(sStart.x, sampleBaked(baked.heightGrid, sStart.x, sStart.z) + 0.35, sStart.z);
  const spawnYawDeg = (Math.atan2(sStart.tz, sStart.tx) * 180) / Math.PI;

  return {
    group,
    heightTex: baked.heightTex,
    maskTex: baked.maskTex,
    minY: baked.minY,
    maxY: baked.maxY,
    road,
    lapLengthM,
    surfaceAt,
    spawn: () => ({ position: spawnPos.clone(), yawDeg: spawnYawDeg }),
  };
}
