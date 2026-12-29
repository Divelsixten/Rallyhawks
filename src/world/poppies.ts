// Wild Kazakh steppe red poppies (Papaver pavoninum) — toroidal WebGPU/TSL instanced pass.
// Blooms only in natural sweeping patches (maskTex.a), sharing exact DEM height, wind-wave gusts,
// and car-bending physics with GrassField so flowers sway in total harmony with the steppe grass.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, cos, dot, float, floor, fract, length, max, mix, normalize,
  positionLocal, sin, smoothstep, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { U } from '../look/uniforms';
import { HALF_WORLD, WORLD_SIZE } from './playground';
import { sampleHeightTSL, steppeWindGustTSL } from './grass';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;

const POPPY_CELL = 1.05; // m between poppy cluster cells

/**
 * One cluster = 3 slender stems with cupped 4-petal poppy heads (18 triangles per cluster).
 * uv.x = 0 for stem, 1 for petals, 0.5 for dark center; uv.y = height factor (0 root -> 1 blossom).
 */
function buildPoppyClusterGeometry(gridN: number): THREE.InstancedBufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const flowers = 3;

  for (let f = 0; f < flowers; f++) {
    const a = (f / flowers) * Math.PI * 2 + f * 0.55;
    const ox = Math.cos(a) * (0.14 + f * 0.05);
    const oz = Math.sin(a) * (0.14 + f * 0.05);
    const h = 0.64 + (f % 3) * 0.12;
    const sw = 0.018;

    // Slender stem quad
    const sb = positions.length / 3;
    const px = -Math.sin(a) * sw;
    const pz = Math.cos(a) * sw;
    positions.push(
      ox - px, -0.04, oz - pz,
      ox + px, -0.04, oz + pz,
      ox - px * 0.7, h, oz - pz * 0.7,
      ox + px * 0.7, h, oz + pz * 0.7,
    );
    uvs.push(0, 0, 0, 0, 0, 0.92, 0, 0.92);
    indices.push(sb, sb + 1, sb + 2, sb + 1, sb + 3, sb + 2);

    // Cupped 4-petal poppy blossom (octagonal shallow bowl centered at (ox, h, oz))
    const cb = positions.length / 3;
    const r = 0.125 + (f % 2) * 0.025;
    // Dark stamen center slightly recessed inside the cup
    positions.push(ox, h - 0.01, oz);
    uvs.push(0.45, 0.98);
    const petals = 6;
    for (let p = 0; p < petals; p++) {
      const pa = (p / petals) * Math.PI * 2 + a;
      const cupLift = (p % 2 === 0 ? 0.055 : 0.032);
      positions.push(ox + Math.cos(pa) * r, h + cupLift, oz + Math.sin(pa) * r);
      uvs.push(1, 1);
    }
    for (let p = 0; p < petals; p++) {
      const next = (p + 1) % petals;
      indices.push(cb, cb + 1 + p, cb + 1 + next);
    }
  }

  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  const count = gridN * gridN;
  const cells = new Float32Array(count * 2);
  let k = 0;
  for (let j = 0; j < gridN; j++) {
    for (let i = 0; i < gridN; i++) {
      cells[k++] = i;
      cells[k++] = j;
    }
  }
  geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), WORLD_SIZE);
  return geo;
}

export class PoppyField {
  readonly mesh: THREE.Mesh;
  private readonly centerU = uniform(new THREE.Vector2(0, 0));
  private readonly spanU = uniform(1);
  private gridN: number;

  constructor(
    private heightTex: THREE.DataTexture,
    private maskTex: THREE.DataTexture,
    private minY: number,
    private maxY: number,
    gridN = 116,
  ) {
    this.gridN = gridN;
    this.spanU.value = gridN * POPPY_CELL;
    this.mesh = new THREE.Mesh(buildPoppyClusterGeometry(gridN), this.buildMaterial());
    this.mesh.name = 'steppe-poppies';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
  }

  setDensity(grassGrid: number): void {
    const next = Math.max(56, Math.round(grassGrid * 0.54));
    if (next === this.gridN) return;
    this.gridN = next;
    this.spanU.value = next * POPPY_CELL;
    const old = this.mesh.geometry;
    this.mesh.geometry = buildPoppyClusterGeometry(next);
    old.dispose();
  }

  update(carPos: THREE.Vector3, camForwardXZ: THREE.Vector3): void {
    this.centerU.value.set(carPos.x + camForwardXZ.x * 26, carPos.z + camForwardXZ.z * 26);
  }

  private buildMaterial(): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.84,
      metalness: 0,
      side: THREE.DoubleSide,
    });

    const cell = attribute('aCell', 'vec2') as unknown as V2;
    const uvAttr = attribute('uv', 'vec2') as unknown as V2;
    const part = uvAttr.x as unknown as N; // 0 = stem, 0.45 = dark center, 1 = scarlet petals
    const tip = uvAttr.y as unknown as N;

    const span = this.spanU as unknown as N;
    const halfSpan = span.mul(0.5);

    const rawOff = cell.mul(POPPY_CELL).sub(this.centerU).add(halfSpan);
    const wrapped = rawOff.sub(span.mul(floor(rawOff.div(span)))).sub(halfSpan);
    const baseXZ = this.centerU.add(wrapped) as V2;

    const h1 = fract(sin(dot(baseXZ, vec2(157.3, 289.1))).mul(43758.5453)) as N;
    const h2 = fract(sin(dot(baseXZ, vec2(313.7, 141.9))).mul(43758.5453)) as N;
    const h3 = fract(sin(dot(baseXZ, vec2(461.1, 397.3))).mul(43758.5453)) as N;

    const jitter = vec2(h1.sub(0.5), h2.sub(0.5)).mul(POPPY_CELL * 0.9);
    const clumpXZ = baseXZ.add(jitter) as V2;

    const worldUv = clumpXZ.add(HALF_WORLD).div(WORLD_SIZE);
    const mask = texture(this.maskTex, worldUv).level(float(0));
    const roadMask = mask.r as unknown as N;
    const poppyMask = mask.a as unknown as N;

    // Only bloom inside natural sweeping steppe poppy carpets (soft organic edge, never uniform grid)
    const distFromCenter = length(clumpXZ.sub(this.centerU));
    const ringFade = float(1).sub(smoothstep(halfSpan.mul(0.66), halfSpan.mul(0.95), distFromCenter));
    const insideBounds = float(1).sub(smoothstep(float(HALF_WORLD - 22), float(HALF_WORLD - 5), max(clumpXZ.x.abs(), clumpXZ.y.abs())));
    const roadClear = float(1).sub(smoothstep(0.08, 0.45, roadMask));
    // Threshold against per-cell random so patch borders feather organically into scattered solo poppies
    const patchDensity = smoothstep(float(0.36), float(0.76), poppyMask);
    const bloomKeep = smoothstep(h3.mul(0.65), h3.mul(0.65).add(0.18), patchDensity);
    const randSize = float(0.75).add(h2.mul(0.55));
    const clumpScale = roadClear.mul(ringFade).mul(insideBounds).mul(bloomKeep).mul(randSize) as N;

    const rotA = h1.mul(6.2831853);
    const cr = cos(rotA);
    const sr = sin(rotA);
    const loc = positionLocal as unknown as V3;
    const rotPos = vec3(
      loc.x.mul(cr).add(loc.z.mul(sr)),
      loc.y,
      loc.z.mul(cr).sub(loc.x.mul(sr)),
    ).mul(clumpScale);

    // Exact same wind waves + car bending as GrassField so poppies move with the steppe grass
    const gust = steppeWindGustTSL(clumpXZ, h2);
    const bendAmt = gust.mul(0.38).add(0.16).mul(tip.mul(tip)).mul(clumpScale);
    const windOff = vec3(bendAmt.mul(0.84), bendAmt.abs().mul(-0.18), bendAmt.mul(0.54));

    const toClump = clumpXZ.sub(vec2(U.carPos.x, U.carPos.z));
    const carDist = max(length(toClump), 0.05);
    const carPush = float(1).sub(smoothstep(0.7, 2.8, carDist));
    const pushDir = toClump.div(carDist);
    const carBend = vec3(pushDir.x.mul(carPush).mul(0.7).mul(tip), carPush.mul(-0.66).mul(rotPos.y), pushDir.y.mul(carPush).mul(0.7).mul(tip));

    const groundY = sampleHeightTSL(this.heightTex, clumpXZ, this.minY, this.maxY);
    mat.positionNode = vec3(clumpXZ.x, groundY, clumpXZ.y).add(rotPos).add(windOff).add(carBend);

    const nWorld = normalize(vec3(gust.mul(0.24), float(0.95), gust.mul(0.16)));
    mat.normalNode = cameraViewMatrix.mul(vec4(nWorld, 0)).xyz.toVarying('v_poppyNormal').normalize();

    // Natural muted Kazakh scarlet-vermilion petals + dark charcoal center + olive stem (never neon!)
    const stemCol = vec3(0.14, 0.16, 0.065);
    const centerCol = vec3(0.03, 0.025, 0.025);
    const crimson = vec3(0.56, 0.075, 0.045);
    const vermilion = vec3(0.74, 0.135, 0.065);
    const petalCol = mix(crimson, vermilion, h1);
    const headCol = mix(centerCol, petalCol, smoothstep(0.42, 0.85, part));
    mat.colorNode = mix(stemCol, headCol, smoothstep(0.15, 0.35, part)).toVarying('v_poppyCol');

    return mat;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
