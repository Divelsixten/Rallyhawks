// Kazakh Steppe Rally Circuit (Assy Plateau / Trans-Ili Alatau real DEM).
// Features:
//  - Real SE Kazakhstan DEM valley heightmap + distant snow-capped Tian Shan mountain panorama
//  - Flowing ~2.14 km wide gravel rally loop (10.8 m wide for multiplayer) with 4 sculpted jump crests (yumps)
//  - Exact 16-bit RG heightmap DataTexture (NearestFilter) + RGBA8 road/biome/poppy mask for GPU grass & poppies
//  - Steppe sandstone outcrops, subtle rally corner markers, start/finish gate — zero houses, zero pine forests
import * as THREE from 'three/webgpu';
import { courseMarks } from './courseMarks';
import { terrainMaterial } from './meadow';
import { buildPanorama } from './panorama';
import { buildDetailMap, noise, sat } from './relief';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Road } from '../sim/road';
import type { Surface } from '../sim/tuning';
import type { SurfaceQuery } from '../sim/vehicle';

export const WORLD_SIZE = 1040;
export const HALF_WORLD = WORLD_SIZE / 2;
export const HEIGHT_RES = 512;
export const DEM_RES = 256;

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
  const elev = sat(h / 34);
  const hummocks = noise(x / 81 + n1*.7,z / 64 + n2*.4);
  return sat(.5 + (n1-.5)*.85 + (n2-.5)*.5 + (elev-.35)*.51 +
    (hummocks-.5)*.49 + (noise(x/23,z/18)-.5)*.16);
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
  // Shorter ribbons break up the large low-frequency patches. One drift frames the start.
  const drift = (cx:number,cz:number,sx:number,sz:number) => {
    const dx=x-cx, dz=z-cz;
    return sat(1.05 - ((dx*.85-dz*.53)/sx)**2 - ((dz*.85+dx*.53)/sz)**2);
  };
  const start = Math.max(drift(415,17,14,26),drift(395,35,11,20),drift(401,1,9,13));
  const flecks = noise(wx/17,wz/12)*.44 + noise(x/6,z/6)*.23 - .335;
  return sat(Math.max(raw,start)+flecks);
}

// Sculpt 4 asymmetric rally jump crests ("yumps") along fast sections so you genuinely catch air at 90-140 km/h!
// Each yump: [fraction along lap, height (m), lead-in ramp (m), drop-off landing (m)]
const YUMPS: [number, number, number, number][] = [
  [0.09, 3.3, 30, 17], // signature crest shortly after Start/Finish!
  [0.34, 3.8, 34, 18], // big back-straight steppe yump
  [0.61, 3.1, 28, 16], // fast blind sweeper crest
  [0.85, 3.6, 32, 18], // final-sector jump heading back toward start
];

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

  for (let i = 0; i < count; i++) {
    let bump = 0;
    for (const [frac, h, lead, drop] of YUMPS) {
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
  side: number;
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
    if (!list) return { dist: 999, roadY: 0, side: 1 };
    let bestD2 = Infinity;
    let bestY = 0, side = 1;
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
        side = abx * dz - abz * dx >= 0 ? 1 : -1;
        bestY = a.y + (b.y - a.y) * t;
      }
    }
    return { dist: Math.sqrt(bestD2), roadY: bestY, side };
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
      // Interpolate lateral distance first, then shade sub-metre ruts in the fragment shader.
      const lateral = sat(.5 + q.side * d / 32);
      const dry = meadowDryness(x, z, h);
      // Wild red poppies grow in sweeping patches across the steppe, never on the gravel piste
      const poppy = poppyPatchAt(x, z) * (1 - roadSmooth);

      const idx = (j * n + i) * 4;
      maskData[idx] = Math.round(roadSmooth * 255);
      maskData[idx + 1] = Math.round(lateral * 255);
      maskData[idx + 2] = Math.round(dry * 255);
      maskData[idx + 3] = Math.round(poppy * 255);
    }
  }

  // Store the actual ground vertices, including both borders. A 16-bit
  // coordinate and the same triangle split as PlaneGeometry pin the plants to Rapier.
  const span = Math.max(maxY - minY, .01);
  const stride = DEM_RES + 1;
  const heightData = new Uint8Array(stride * stride * 4);
  for (let j=0;j<stride;j++) for (let i=0;i<stride;i++) {
    const k = i + stride*j;
    const y = sampleBaked(heightGrid, WORLD_SIZE * (i/DEM_RES-.5), WORLD_SIZE * (j/DEM_RES-.5));
    const q = Math.round(65535*sat((y-minY)/span));
    heightData[4*k] = q >> 8;
    heightData[4*k+1] = q & 255;
    heightData[4*k+3] = 255;
  }

  const heightTex = new THREE.DataTexture(heightData, stride, stride, THREE.RGBAFormat, THREE.UnsignedByteType);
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

/** Steppe scenery: Start/Finish gate, subtle rally corner chevrons, weathered sandstone outcrops & sparse sagebrush. */
function buildSteppeScenery(loop: RoadSample[], baked: BakedField, lapLengthM: number, rapier: typeof RAPIER, world: RAPIER.World): THREE.Group {
  const group = new THREE.Group();
  group.name = 'steppe-scenery';
  const rng = mulberry32(7875);

  group.add(courseMarks(loop,(x,z)=>sampleBaked(baked.heightGrid,x,z),ROAD_HALF_WIDTH,
    YUMPS.map(([fraction]) => fraction*lapLengthM)));

  // Keep the physical rock positions on the original PRNG stream. Small scree
  // and leaf variations use an independent stream and never add colliders.
  const variation = mulberry32(28561);
  const transform = new THREE.Object3D();
  const place = (mesh: THREE.InstancedMesh, colour: THREE.Color) => {
    transform.updateMatrix();
    mesh.setMatrixAt(mesh.count,transform.matrix);
    mesh.setColorAt(mesh.count,colour);
    mesh.count++;
  };
  const batch = (name:string, geometry:THREE.BufferGeometry, count:number, shadows=true) => {
    const material = new THREE.MeshStandardNodeMaterial({roughness:.98,flatShading:true});
    const mesh = new THREE.InstancedMesh(geometry,material,count);
    mesh.name = name;
    mesh.count = 0;
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    group.add(mesh);
    return mesh;
  };
  const slab = new THREE.IcosahedronGeometry(1,1);
  const vertices = slab.getAttribute('position');
  for (let k=0;k<vertices.count;k++) {
    const x=vertices.getX(k), y=vertices.getY(k), z=vertices.getZ(k);
    vertices.setXYZ(k,x+.16*y,Math.min(y,.7+.17*x-.08*z),z+.09*x);
  }
  slab.computeVertexNormals();
  const rocks = batch('sandstone',slab,42);
  const fragments = batch('scree',new THREE.IcosahedronGeometry(1,0),42*4,false);
  const rust = new THREE.Color('#877561'), grey = new THREE.Color('#686662');
  const tone = new THREE.Color();
  for (let attempt = 0; attempt < 260 && rocks.count < 42; attempt++) {
    const rx = (rng() - 0.5) * (WORLD_SIZE - 90);
    const rz = (rng() - 0.5) * (WORLD_SIZE - 90);
    if (sampleBaked(baked.roadGrid, rx, rz) < ROAD_HALF_WIDTH + 10) continue;
    const ry = sampleBaked(baked.heightGrid, rx, rz);
    const sx = 1.8 + rng() * 3.8;
    const sy = 0.65 + rng() * 1.4;
    const sz = 1.5 + rng() * 3.4;
    transform.position.set(rx,ry+sy*.18,rz);
    transform.scale.set(sx,sy,sz);
    transform.rotation.set((rng() - 0.5) * 0.25, rng() * Math.PI * 2, (rng() - 0.5) * 0.25);
    place(rocks,tone.copy(grey).lerp(rust,variation()));
    const col = rapier.ColliderDesc.ball(Math.min(sx, sz) * 0.68).setTranslation(rx, ry + sy * 0.18, rz);
    world.createCollider(col);
    // Exposed edges split along a common bedding plane.
    const yaw = transform.rotation.y;
    for (let i=0;i<4;i++) {
      const along = sx * (i%2===0 ? -1 : 1) * (.7+variation()*.65);
      const x = rx + Math.cos(yaw)*along + variation()-.5;
      const z = rz - Math.sin(yaw)*along + variation()-.5;
      const scale = .16 + variation()*.27;
      transform.position.set(x,sampleBaked(baked.heightGrid,x,z),z);
      transform.scale.set(sx*scale,sy*scale,sz*scale);
      transform.rotation.set(variation()*.3,yaw+variation()*.5,variation()*.25);
      place(fragments,tone.copy(grey).lerp(rust,variation()));
    }
  }

  // Irregular cushions of low sage. Vary the light on each branch.
  const sage = batch('sagebrush',new THREE.IcosahedronGeometry(1,0),95*7);
  const dark = new THREE.Color('#505434'), pale = new THREE.Color('#919065');
  for (let attempt = 0; attempt < 400 && sage.count < 95*7; attempt++) {
    const x = (rng() - 0.5) * (WORLD_SIZE - 70);
    const z = (rng() - 0.5) * (WORLD_SIZE - 70);
    if (sampleBaked(baked.roadGrid, x, z) < ROAD_HALF_WIDTH + 4.5) continue;
    const y = sampleBaked(baked.heightGrid,x,z);
    const size = .7 + rng()*1.15;
    const angle = rng()*Math.PI*2;
    for (let i=0;i<7;i++) {
      const a=angle + i*2.4, spread = Math.sqrt(i/6);
      transform.position.set(x+.66*size*spread*Math.cos(a), y+.22*size, z+.55*size*spread*Math.sin(a));
      transform.scale.set(.32*size,(.6-.25*spread+variation()*.2)*size,.29*size);
      transform.rotation.set(0,-a,-spread*.85);
      place(sage,tone.copy(dark).lerp(pale,variation()*.7));
    }
  }

  // A few fans of loose gravel on the verges. Use true triangular ground
  // heights even for these small decorations to avoid hovering on a bank.
  const pebbles = batch('roadside-grit',new THREE.OctahedronGeometry(1),loop.length*12,false);
  const h = baked.heightTex.image.data as Uint8Array;
  const height = (i:number) => baked.minY+(baked.maxY-baked.minY)*(h[i*4]*256+h[i*4+1])/65535;
  for (const s of loop) for (const side of [-1,1]) {
    if (variation() < .34) continue;
    const radius = ROAD_HALF_WIDTH + variation()*1.45;
    for (let j=0;j<6;j++) {
      const l = side * (radius + variation()*.65-.3), a = variation()*4-2;
      const x=s.x+s.tx*a-s.tz*l, z=s.z+s.tz*a+s.tx*l;
      const u=(x/WORLD_SIZE+.5)*DEM_RES, v=(z/WORLD_SIZE+.5)*DEM_RES;
      const i=Math.floor(u), k=Math.floor(v), idx=i+k*(DEM_RES+1);
      const f=u-i, g=v-k;
      const y = f+g<=1
        ? (1-f-g)*height(idx)+f*height(idx+1)+g*height(idx+DEM_RES+1)
        : (f+g-1)*height(idx+DEM_RES+2)+(1-g)*height(idx+1)+(1-f)*height(idx+DEM_RES+1);
      const r=.028+.126*variation()**2;
      transform.position.set(x,y,z);
      transform.rotation.set(0,variation()*Math.PI,variation()*.36);
      transform.scale.set(1.2*r,.61*r,.86*r);
      place(pebbles,tone.copy(grey).lerp(rust,variation()).multiplyScalar(.82+variation()*.8));
    }
  }

  return group;
}

export interface Playground {
  group: THREE.Group;
  heightTex: THREE.DataTexture;
  maskTex: THREE.DataTexture;
  /** Tileable noise shared by the terrain and the plants. */
  detail: THREE.DataTexture;
  /** Terrain normal x, z packed to 0..1, so plants can take the light of the slope they stand on. */
  slopeTex: THREE.DataTexture;
  minY: number;
  maxY: number;
  road: Road;
  lapLengthM: number;
  surfaceAt: SurfaceQuery;
  spawn(): { position: THREE.Vector3; yawDeg: number };
}

/** The terrain's vertex normals as a texture (r = x, g = z), filtered between the vertices. */
function bakeSlope(normal: THREE.BufferAttribute): THREE.DataTexture {
  const n = DEM_RES + 1;
  const data = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) {
    data[4 * k] = Math.round((normal.getX(k) * .5 + .5) * 255);
    data[4 * k + 1] = Math.round((normal.getZ(k) * .5 + .5) * 255);
    data[4 * k + 3] = 255;
  }
  const map = new THREE.DataTexture(data, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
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
  const slopeTex = bakeSlope(geo.getAttribute('normal') as THREE.BufferAttribute);

  const detail = buildDetailMap();
  const terrain = new THREE.Mesh(geo, terrainMaterial(baked.maskTex, detail, WORLD_SIZE));
  terrain.name = 'steppe-terrain';
  terrain.receiveShadow = true;
  group.add(terrain);

  // Exact Rapier trimesh collider from the terrain mesh
  const verts = new Float32Array(pos.array as ArrayLike<number>);
  const indices = new Uint32Array(geo.index!.array as ArrayLike<number>);
  world.createCollider(rapier.ColliderDesc.trimesh(verts, indices));

  // Distant real Kazakhstan Tian Shan mountain panorama
  group.add(buildPanorama(HALF_WORLD, DEM_RES,
    (x,z) => sampleBaked(baked.heightGrid,x,z),
    (x,z) => sampleDem(dem.horizon, dem.meta.horizon.res, HORIZON_SIZE / 2, dem.meta.horizon.scaleM, x,z),
    detail));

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

  group.add(buildSteppeScenery(loop, baked, lapLengthM, rapier, world));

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
    detail,
    slopeTex,
    minY: baked.minY,
    maxY: baked.maxY,
    road,
    lapLengthM,
    surfaceAt,
    spawn: () => ({ position: spawnPos.clone(), yawDeg: spawnYawDeg }),
  };
}
