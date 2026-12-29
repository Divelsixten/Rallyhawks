// Builds the dedicated exaggerated, gritty procedural Group B rally stage (`finland_gb`: "Harjunkulma Extreme")
// directly in memory, reusing `env_finland.glb`, `terrainMaterials()`, `instanceMaterials()`, and the Stage class.
import * as THREE from 'three/webgpu';
import {
  FINLAND_GB_ID, fbm2, generateFinlandGBRoute, noise2, roadProfileOffset, type ProcRoute, type ProcSample,
} from '../sim/proceduralRoad';
import { Road, type RoadData } from '../sim/road';
import type { StageJson } from './stage';

function rngMake(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Cross-section offsets normalized/meters: rich road detail + berms + ditches + rolling hillsides. */
const OUTER_OFFSETS = [-72, -46, -26, -15, -8.5, -5.2];
const ROAD_FRACS = [-1.0, -0.82, -0.56, -0.34, 0, 0.34, 0.56, 0.82, 1.0];
const OUTER_POS = [5.2, 8.5, 15, 26, 46, 72];
const N_COLS = OUTER_OFFSETS.length + ROAD_FRACS.length + OUTER_POS.length; // 21 verts across!

function lateralAt(sm: ProcSample, ci: number): number {
  if (ci < OUTER_OFFSETS.length) {
    return -sm.halfWidth + OUTER_OFFSETS[ci] + (ci === OUTER_OFFSETS.length - 1 ? 3.8 : 0);
  }
  const ri = ci - OUTER_OFFSETS.length;
  if (ri < ROAD_FRACS.length) {
    return ROAD_FRACS[ri] * sm.halfWidth;
  }
  const pi = ri - ROAD_FRACS.length;
  return sm.halfWidth + OUTER_POS[pi] - (pi === 0 ? 3.8 : 0);
}

/** Smooth continuous surface height including sculpted ruts, crown, washboard, berms, ditches & gorge walls. */
function vertexHeight(sm: ProcSample, lat: number, wx: number, wz: number): number {
  const hw = sm.halfWidth;
  const absLat = Math.abs(lat);
  if (absLat <= hw + 1.9) {
    return sm.y + roadProfileOffset(sm, lat);
  }
  // Organic edge wobble + drainage ditch just outside the gravel shoulder / berm
  const beyond = absLat - (hw + 1.9);
  const ditch = Math.exp(-(((beyond - 1.5) / 1.4) ** 2)) * 0.55;
  const blend = clamp(beyond / 12, 0, 1);
  const sBlend = blend * blend * (3 - 2 * blend);
  const edgeBase = sm.y + roadProfileOffset(sm, Math.sign(lat) * (hw + 1.9));
  // Dramatic Nordic hills + rocky switchback gorge cliffs + valley amphitheatre around jumps
  const n1 = fbm2(wx * 0.013, wz * 0.013);
  const n2 = fbm2(wx * 0.042 + 4.1, wz * 0.042 - 7.3);
  const inGorge = (sm.s > 930 && sm.s < 1230 ? Math.sin(((sm.s - 930) / 300) * Math.PI) : 0)
    + (sm.s > 1580 && sm.s < 1900 ? Math.sin(((sm.s - 1580) / 320) * Math.PI) : 0);
  const hillUp = Math.max(0, n1 + 0.35) * 14 + n2 * 3.8 + inGorge * clamp(beyond * 0.32, 0, 15);
  // Subtle lower depression beside the muddy valley ford so water spreads naturally
  const inFord = sm.s > 1390 && sm.s < 1510 ? Math.sin(((sm.s - 1390) / 120) * Math.PI) : 0;
  const natural = sm.y - 0.8 + hillUp * (1 - inFord * 0.72) - inFord * 0.9;
  return lerp(edgeBase - ditch, natural, sBlend);
}

type Slot = 'Gravel' | 'Tarmac' | 'Dirt' | 'Grass' | 'Rock' | 'Water';

interface Acc {
  pos: number[];
  col: number[];
}

function pushTri(
  acc: Acc,
  p0: [number, number, number], c0: [number, number, number],
  p1: [number, number, number], c1: [number, number, number],
  p2: [number, number, number], c2: [number, number, number],
) {
  acc.pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
  acc.col.push(c0[0], c0[1], c0[2], c1[0], c1[1], c1[2], c2[0], c2[1], c2[2]);
}

/** Deliberate, gritty vertex color palette matching materials.ts (pre-double-decode look!). */
function vertexColor(sm: ProcSample, lat: number, wx: number, wz: number, wy: number): [number, number, number] {
  const hw = sm.halfWidth;
  const wobble = noise2(sm.s * 0.19, lat * 0.5) * 0.32;
  const absLat = Math.abs(lat) + wobble;
  const nFine = noise2(wx * 0.55, wz * 0.55) * 0.5 + 0.5;
  const nMed = fbm2(wx * 0.08, wz * 0.08) * 0.5 + 0.5;

  if (absLat <= hw * 1.04) {
    // On the road! Express real grit: twin packed dark tire ruts, dusty loose shoulders, brake wear, wet mud!
    const rut = Math.exp(-(((Math.abs(lat) - 1.18) / 0.48) ** 2));
    const edgeLoose = clamp((absLat - hw * 0.62) / (hw * 0.42), 0, 1);
    const grit = (nFine - 0.5) * 0.10 + (nMed - 0.5) * 0.07;
    let r = 0.64, g = 0.57, b = 0.45;
    if (sm.surface === 'tarmac') {
      r = 0.34; g = 0.35; b = 0.37;
      // Slightly paler polished wheel tracks + darker patched tar cracks
      r += rut * 0.06; g += rut * 0.06; b += rut * 0.05;
      if (nFine > 0.72) { r -= 0.08; g -= 0.08; b -= 0.07; }
      // Dusty gravel tracked onto edges of tarmac transition
      r = lerp(r, 0.56, edgeLoose * 0.55);
      g = lerp(g, 0.49, edgeLoose * 0.55);
      b = lerp(b, 0.39, edgeLoose * 0.55);
    } else if (sm.surface === 'dirt') {
      r = 0.44; g = 0.34; b = 0.23;
      // Darker compacted mud/loam in the ruts + lighter sandy gravel tossed outward
      r = lerp(r, 0.31, rut * 0.65);
      g = lerp(g, 0.24, rut * 0.65);
      b = lerp(b, 0.16, rut * 0.65);
      r = lerp(r, 0.56, edgeLoose * 0.5);
      g = lerp(g, 0.45, edgeLoose * 0.5);
      b = lerp(b, 0.31, edgeLoose * 0.5);
    } else {
      // Gritty rally gravel: darker packed ruts, bright loose dusty shoulders, mottled stones
      r = lerp(r, 0.47, rut * 0.72);
      g = lerp(g, 0.41, rut * 0.72);
      b = lerp(b, 0.33, rut * 0.72);
      r = lerp(r, 0.74, edgeLoose * 0.65);
      g = lerp(g, 0.65, edgeLoose * 0.65);
      b = lerp(b, 0.50, edgeLoose * 0.65);
    }
    // Darkened brake-scrub & gravel-fan marks before heavy hairpins!
    if (sm.brakeWear > 0.05) {
      const wear = sm.brakeWear * (0.45 + 0.55 * rut);
      r = lerp(r, r * 0.66, wear);
      g = lerp(g, g * 0.64, wear);
      b = lerp(b, b * 0.62, wear);
    }
    // Wet darkening near the muddy valley ford
    if (sm.wetness > 0.02) {
      const wet = sm.wetness * (0.55 + 0.45 * (1 - edgeLoose));
      r *= 1 - wet * 0.38;
      g *= 1 - wet * 0.36;
      b *= 1 - wet * 0.30;
    }
    return [clamp(r + grit, 0.1, 0.96), clamp(g + grit * 0.9, 0.1, 0.96), clamp(b + grit * 0.8, 0.1, 0.96)];
  }

  // Rocky gorge cliffs / outcrops on steep sides
  const inGorge = (sm.s > 935 && sm.s < 1225) || (sm.s > 1585 && sm.s < 1895);
  if (inGorge && Math.abs(lat) > hw + 5 && wy > sm.y + 3.2 && nMed > 0.42) {
    const shade = lerp(0.38, 0.56, nFine);
    return [shade, shade * 0.98, shade * 0.95];
  }

  // Raised gritty dirt/grass berm just outside sharp corners
  const bermHere = lat < 0 ? sm.bermLeft : sm.bermRight;
  if (bermHere > 0.15 && Math.abs(lat) < hw + 2.6) {
    return [
      clamp(0.58 + (nFine - 0.5) * 0.12, 0.1, 0.95),
      clamp(0.49 + (nFine - 0.5) * 0.10, 0.1, 0.95),
      clamp(0.34 + (nFine - 0.5) * 0.08, 0.1, 0.95),
    ];
  }

  // Rich Nordic grassland / moss / pine-needle forest floor variation
  const moss = clamp(nMed, 0, 1);
  const r = lerp(0.28, 0.43, moss) + (nFine - 0.5) * 0.07;
  const g = lerp(0.43, 0.54, moss) + (nFine - 0.5) * 0.09;
  const b = lerp(0.19, 0.25, moss) + (nFine - 0.5) * 0.05;
  return [clamp(r, 0.08, 0.92), clamp(g, 0.12, 0.92), clamp(b, 0.06, 0.92)];
}

function quadSlot(sm: ProcSample, cMid: number): Slot {
  const lat = lateralAt(sm, cMid);
  const hw = sm.halfWidth;
  if (Math.abs(lat) <= hw * 1.03) {
    if (sm.surface === 'tarmac') return 'Tarmac';
    if (sm.surface === 'dirt') return 'Dirt';
    return 'Gravel';
  }
  const inGorge = (sm.s > 935 && sm.s < 1225) || (sm.s > 1585 && sm.s < 1895);
  if (inGorge && Math.abs(lat) > hw + 6.5) return 'Rock';
  return 'Grass';
}

export interface ProceduralStageBundle {
  json: StageJson;
  instances: Float32Array;
  terrainGroup: THREE.Group;
  collidingNames: Set<string>;
}

export function buildFinlandGBStage(): ProceduralStageBundle {
  const route: ProcRoute = generateFinlandGBRoute(2);
  const S = route.samples;
  const n = S.length;

  // Compute grid of vertex positions & colors once
  const gridPos: [number, number, number][][] = new Array(n);
  const gridCol: [number, number, number][][] = new Array(n);
  const minB = [Infinity, Infinity, Infinity];
  const maxB = [-Infinity, -Infinity, -Infinity];

  for (let i = 0; i < n; i++) {
    const sm = S[i];
    const rowP: [number, number, number][] = new Array(N_COLS);
    const rowC: [number, number, number][] = new Array(N_COLS);
    for (let c = 0; c < N_COLS; c++) {
      const lat = lateralAt(sm, c);
      const wx = sm.x + sm.rx * lat;
      const wz = sm.z + sm.rz * lat;
      const wy = vertexHeight(sm, lat, wx, wz);
      rowP[c] = [wx, wy, wz];
      rowC[c] = vertexColor(sm, lat, wx, wz, wy);
      if (wx < minB[0]) minB[0] = wx;
      if (wy < minB[1]) minB[1] = wy;
      if (wz < minB[2]) minB[2] = wz;
      if (wx > maxB[0]) maxB[0] = wx;
      if (wy > maxB[1]) maxB[1] = wy;
      if (wz > maxB[2]) maxB[2] = wz;
    }
    gridPos[i] = rowP;
    gridCol[i] = rowC;
  }

  // Partition into chunked terrain nodes (~120 m segments) per material slot so Rapier trimeshes stay super snappy
  const SEG_CHUNK = 60; // 60 * 2m = 120m chunks
  const terrainGroup = new THREE.Group();
  terrainGroup.name = 'proc_terrain';
  const tiles: { mesh: string; p: number[] }[] = [];
  const collidingNames = new Set<string>();

  for (let start = 0; start < n - 1; start += SEG_CHUNK) {
    const end = Math.min(n - 1, start + SEG_CHUNK);
    const nodeName = `Tile_GB_${start}`;
    const node = new THREE.Group();
    node.name = nodeName;
    const bySlot = new Map<Slot, Acc>();
    const getAcc = (slot: Slot) => {
      let a = bySlot.get(slot);
      if (!a) bySlot.set(slot, (a = { pos: [], col: [] }));
      return a;
    };

    for (let i = start; i < end; i++) {
      const sm = S[i];
      for (let c = 0; c < N_COLS - 1; c++) {
        const slot = quadSlot(sm, c + 0.5);
        const acc = getAcc(slot);
        const p00 = gridPos[i][c], c00 = gridCol[i][c];
        const p01 = gridPos[i][c + 1], c01 = gridCol[i][c + 1];
        const p10 = gridPos[i + 1][c], c10 = gridCol[i + 1][c];
        const p11 = gridPos[i + 1][c + 1], c11 = gridCol[i + 1][c + 1];
        // Right-handed +Y up winding (check cross((p10 - p00), (p01 - p00)) points upward)
        pushTri(acc, p00, c00, p01, c01, p11, c11);
        pushTri(acc, p00, c00, p11, c11, p10, c10);
      }
    }

    for (const [slot, acc] of bySlot) {
      if (!acc.pos.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(acc.col, 3));
      g.computeVertexNormals();
      g.computeBoundingBox();
      g.computeBoundingSphere();
      // Pass a tiny placeholder material carrying the slot name so Stage.buildTerrain binds terrainMaterials()[slot]
      const mat = new THREE.MeshBasicMaterial({ name: slot });
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = `${nodeName}_${slot}`;
      node.add(mesh);
    }

    terrainGroup.add(node);
    const mid = S[Math.floor((start + end) / 2)];
    tiles.push({ mesh: nodeName, p: [mid.x, mid.y, mid.z] });
    collidingNames.add(nodeName);
  }

  // Water surface ribbon spanning the valley muddy ford (non-colliding so the car splashes straight through!)
  const ford = route.fordRanges[0];
  const fAcc: Acc = { pos: [], col: [] };
  const fStart = Math.max(0, Math.floor((ford.s0 - 18) / route.stepM));
  const fEnd = Math.min(n - 1, Math.ceil((ford.s1 + 18) / route.stepM));
  for (let i = fStart; i < fEnd; i++) {
    const a = S[i], b = S[i + 1];
    const w = 22;
    const al: [number, number, number] = [a.x - a.rx * w, ford.water, a.z - a.rz * w];
    const ar: [number, number, number] = [a.x + a.rx * w, ford.water, a.z + a.rz * w];
    const bl: [number, number, number] = [b.x - b.rx * w, ford.water, b.z - b.rz * w];
    const br: [number, number, number] = [b.x + b.rx * w, ford.water, b.z + b.rz * w];
    const wc: [number, number, number] = [0.22, 0.34, 0.38];
    pushTri(fAcc, al, wc, ar, wc, br, wc);
    pushTri(fAcc, al, wc, br, wc, bl, wc);
  }
  const wg = new THREE.BufferGeometry();
  wg.setAttribute('position', new THREE.Float32BufferAttribute(fAcc.pos, 3));
  wg.setAttribute('color', new THREE.Float32BufferAttribute(fAcc.col, 3));
  wg.computeVertexNormals();
  const waterNode = new THREE.Group();
  waterNode.name = 'Water_Ford_GB';
  waterNode.add(new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ name: 'Water' })));
  terrainGroup.add(waterNode);

  // Build RoadData for Stage / RoadTracker / HUD / minimap / crowds / autopilot
  const roadP: number[] = [];
  const roadHW: number[] = [];
  const roadS: number[] = [];
  const roadSurfIdx: number[] = [];
  const surfList = ['gravel', 'tarmac', 'dirt'];
  for (const sm of S) {
    roadP.push(sm.x, sm.y + roadProfileOffset(sm, 0), sm.z);
    roadHW.push(sm.halfWidth);
    roadS.push(sm.s);
    roadSurfIdx.push(Math.max(0, surfList.indexOf(sm.surface)));
  }
  const roadData: RoadData = { p: roadP, half_width: roadHW, s: roadS, surface: roadSurfIdx, surfaces: surfList };
  const road = new Road(roadData);

  // Scatter rich Finnish props & forest reusing env_finland.glb — strictly clear of the road!
  const rng = rngMake(19860412);
  const byMesh = new Map<string, number[]>();
  const addInst = (mesh: string, x: number, y: number, z: number, rotY: number, scale: number, tint = rng()) => {
    let arr = byMesh.get(mesh);
    if (!arr) byMesh.set(mesh, (arr = []));
    arr.push(x, y, z, rotY, scale, tint);
  };
  const safePlace = (smIdx: number, lat: number, minRoadGap: number): [number, number, number] | null => {
    const sm = S[smIdx];
    const wx = sm.x + sm.rx * lat;
    const wz = sm.z + sm.rz * lat;
    if (road.distanceTo(wx, wz) < sm.halfWidth + minRoadGap) return null;
    const wy = vertexHeight(sm, lat, wx, wz);
    return [wx, wy, wz];
  };

  // 1) Rally marker posts flanking tight corners, hairpins, jumps & crest kickers
  for (let i = 6; i < n - 6; i += 6) {
    const sm = S[i];
    const exciting = Math.abs(sm.curv) > 0.015 || sm.brakeWear > 0.25 || i % 18 === 0;
    if (!exciting) continue;
    for (const side of [-1, 1]) {
      const p = safePlace(i, side * (sm.halfWidth + 1.15), 0.9);
      if (p) addInst('SM_MarkerPost_BW', p[0], p[1] - 0.08, p[2], Math.atan2(-sm.tz, sm.tx) + (side > 0 ? 0 : Math.PI), 1.0);
    }
  }

  // 2) Wooden fences & hay bales on outer corners & braking zones (fun deflectable trackside grit!)
  for (let i = 10; i < n - 10; i += 4) {
    const sm = S[i];
    if (Math.abs(sm.curv) > 0.021) {
      const outside = sm.curv > 0 ? -1 : 1;
      const p = safePlace(i, outside * (sm.halfWidth + 2.3), 1.6);
      if (p) {
        const yaw = -Math.atan2(sm.tz, sm.tx);
        if (i % 8 === 0) addInst('SM_HayBale', p[0], p[1], p[2], yaw + (rng() - 0.5) * 0.25, 1.0 + rng() * 0.15);
        else addInst('SM_Fence_Wood', p[0], p[1], p[2], yaw, 1.0);
      }
    }
  }

  // 3) Rally banners framing the big launch crests, hairpins, ford & finish
  const bannerS = [110, 190, 465, 660, 765, 875, 995, 1140, 1440, 1570, 2040, 2220, 2385, 2595];
  bannerS.forEach((bs, bi) => {
    const idx = clamp(Math.round(bs / route.stepM), 0, n - 1);
    const sm = S[idx];
    const side = bi % 2 === 0 ? 1 : -1;
    const p = safePlace(idx, side * (sm.halfWidth + 3.2), 2.5);
    if (p) addInst(bi % 2 === 0 ? 'SM_Banner_Oil' : 'SM_Banner_Righto', p[0], p[1], p[2], -Math.atan2(sm.tz, sm.tx) + Math.PI * 0.5, 1.05);
  });

  // 4) Landmarks: Finnish farmhouses, sheds, saunas, tractors, log trucks, service vans
  const landmarks: [number, number, string, number][] = [
    [18, -14, 'SM_FarmHouse_FI', 1], [34, 15, 'SM_ServiceVan', 1], [52, -13, 'SM_Tractor', 1],
    [455, -16, 'SM_FarmHouse_FI', 1.05], [478, -13, 'SM_Shed_FI', 1], [1418, -17, 'SM_Sauna_FI', 1],
    [1462, 16, 'SM_ServiceVan', 1], [1985, -14, 'SM_LogTruck', 1], [2025, 12, 'SM_LogPile', 1.05],
    [2065, -11, 'SM_LogPile', 1.1], [2110, 11.5, 'SM_LogPile', 1.0], [2160, -12, 'SM_LogPile', 1.05],
    [2670, -16, 'SM_FarmHouse_FI', 1], [2700, 14, 'SM_Shed_FI', 1], [2715, 12, 'SM_Tractor', 1],
  ];
  for (const [ls, lat, mesh, sc] of landmarks) {
    const idx = clamp(Math.round(ls / route.stepM), 0, n - 1);
    const sm = S[idx];
    const p = safePlace(idx, lat, 4.5);
    if (p) addInst(mesh, p[0], p[1], p[2], -Math.atan2(sm.tz, sm.tx) + (rng() - 0.5) * 0.6, sc);
  }

  // 5) Gorge & canyon boulders / jagged rocks hugging the switchbacks
  for (let i = 4; i < n - 4; i += 2) {
    const sm = S[i];
    const rocky = (sm.s > 925 && sm.s < 1235) || (sm.s > 1560 && sm.s < 1915);
    if (!rocky && rng() > 0.10) continue;
    for (const side of [-1, 1]) {
      if (rng() > (rocky ? 0.65 : 0.35)) continue;
      const lat = side * (sm.halfWidth + (rocky ? 3.2 + rng() * 14 : 6.0 + rng() * 24));
      const p = safePlace(i, lat, 2.5);
      if (!p) continue;
      const rMesh = rocky && rng() > 0.55 ? 'SM_Boulder_A' : (['SM_Rock_A', 'SM_Rock_B', 'SM_Rock_C'] as const)[Math.floor(rng() * 3)];
      addInst(rMesh, p[0], p[1] - 0.25, p[2], rng() * Math.PI * 2, rocky ? 0.9 + rng() * 0.9 : 0.65 + rng() * 0.65);
    }
  }

  // 6) Dense multi-species Nordic forest + shrubs + tall grass + flowers + fireweed along verges!
  const trees = ['SM_Spruce_A', 'SM_Spruce_B', 'SM_Spruce_C', 'SM_Birch_A', 'SM_Birch_B', 'SM_Birch_C', 'SM_Pine_A', 'SM_Pine_B'];
  const shrubs = ['SM_Bush_A', 'SM_Bush_B', 'SM_Juniper_A'];
  const groundCover = ['SM_TallGrass_A', 'SM_GrassTuft_A', 'SM_GrassTuft_B', 'SM_FlowerSpecks_A', 'SM_FlowerSpecks_B', 'SM_Fireweed_A'];

  for (let i = 0; i < n; i += 2) {
    const sm = S[i];
    // Trees: 4–6 per slice per side stretching back across the hills
    const treeCount = sm.s > 1250 && sm.s < 1510 ? 3 : 6;
    for (let k = 0; k < treeCount; k++) {
      const side = rng() > 0.5 ? 1 : -1;
      const dist = sm.halfWidth + 5.8 + rng() ** 1.35 * 52;
      const p = safePlace(i, side * dist, 4.6);
      if (!p) continue;
      const mesh = rng() < 0.04 ? (rng() > 0.5 ? 'SM_DeadSnag_A' : 'SM_DeadSnag_B') : trees[Math.floor(rng() * trees.length)];
      addInst(mesh, p[0], p[1] - 0.12, p[2], rng() * Math.PI * 2, 0.78 + rng() * 0.52);
    }
    // Verge shrubs & wildflowers right behind the gritty berm/ditch
    for (let k = 0; k < 4; k++) {
      const side = rng() > 0.5 ? 1 : -1;
      const lat = side * (sm.halfWidth + 2.4 + rng() * 14);
      const p = safePlace(i, lat, 1.8);
      if (!p) continue;
      if (k === 0 && rng() > 0.35) {
        addInst(shrubs[Math.floor(rng() * shrubs.length)], p[0], p[1] - 0.05, p[2], rng() * Math.PI * 2, 0.75 + rng() * 0.6);
      } else {
        addInst(groundCover[Math.floor(rng() * groundCover.length)], p[0], p[1] - 0.02, p[2], rng() * Math.PI * 2, 0.8 + rng() * 0.55);
      }
    }
  }

  // Pack into flat Float32Array [x, y, z, rotY, scale, tint]
  let total = 0;
  for (const arr of byMesh.values()) total += arr.length / 6;
  const instances = new Float32Array(total * 6);
  const instanceRanges: Record<string, [number, number]> = {};
  let cursor = 0;
  for (const [mesh, arr] of byMesh) {
    const count = arr.length / 6;
    instances.set(arr, cursor * 6);
    instanceRanges[mesh] = [cursor, count];
    cursor += count;
  }

  const json: StageJson = {
    id: FINLAND_GB_ID,
    name: 'harjunkulma extreme',
    location: 'finland',
    surface: 'gravel',
    length_m: route.lengthM,
    road: roadData,
    variants: {
      forward: { start_s: 28, finish_s: route.lengthM - 52 },
      reverse: { start_s: route.lengthM - 52, finish_s: 28 },
    },
    features: route.features,
    crowds: route.crowds,
    tiles,
    unique_meshes: [],
    water_level: ford.water,
    fords: route.fordRanges,
    bounds: [minB, maxB],
    bin: {
      floats_per_instance: 6,
      instances: instanceRanges,
      breakables: {},
    },
    env_meshes: [...byMesh.keys(), 'SM_StartArch', 'SM_FinishArch', 'SM_Spectator_A', 'SM_Spectator_B', 'SM_Spectator_C'],
  };

  return { json, instances, terrainGroup, collidingNames };
}
