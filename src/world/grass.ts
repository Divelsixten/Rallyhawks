// Dense instanced WebGPU/TSL wind-swept grass inspired by It Was Dry Yesterday & Windillion.
// Uses a toroidal world-locked grid around the camera focus so lush grass extends seamlessly
// wherever you drive, in a single instanced draw call:
//  - Wind calculated once per clump (rolling hillside gusts + fine tip flutter)
//  - Car interaction bends and flattens blades smoothly around and under the car
//  - Root color matches the terrain olive/straw biome with zero floating seam; tips catch warm grazing sunlight
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, cos, dot, float, floor, fract, length, max, min, mix, normalize,
  positionLocal, saturate, sin, smoothstep, texture, time, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { U } from '../look/uniforms';
import { HALF_WORLD, WORLD_SIZE } from './playground';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;

const CELL_SIZE = 0.58; // m between clump cells (~3 clumps / m², ~9 blades / m²)

/**
 * Exact TSL mirror of terrainHeight() in playground.ts so every clump sits flush with the terrain.
 */
function terrainHeightTSL(x: N, z: N): N {
  const h1 = sin(x.mul(0.0085).add(0.4)).mul(cos(z.mul(0.0075).sub(0.3))).mul(11.5);
  const h2 = sin(x.mul(0.6).add(z.mul(0.8)).mul(0.014)).mul(5.0);
  const h3 = cos(x.mul(0.7).sub(z.mul(0.5)).mul(0.026).add(1.1)).mul(2.1);
  const h4 = sin(x.mul(0.052)).mul(sin(z.mul(0.048))).mul(0.65);
  const r2 = x.mul(x).add(z.mul(z)).div(HALF_WORLD * HALF_WORLD);
  const rim = min(r2.mul(r2), 1.5).mul(18.0);
  return h1.add(h2).add(h3).add(h4).add(rim) as N;
}

/**
 * One clump = 3 crossed, slightly curved tapered grass blades (9 triangles per clump).
 * uv.y = 0 at root, 1 at tip; uv.x = blade variation 0..1.
 */
function buildClumpGeometry(gridN: number): THREE.InstancedBufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const blades = 3;

  for (let b = 0; b < blades; b++) {
    const angle = (b / blades) * Math.PI * 2 + (b * 0.41);
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    // Perpendicular for blade width
    const px = -sa;
    const pz = ca;
    const ox = ca * 0.08;
    const oz = sa * 0.08;
    const lean = 0.14 + (b % 2) * 0.08;
    const hScale = 0.85 + b * 0.13;
    const halfW = 0.055;
    const base = positions.length / 3;

    // 3 height rings (root, mid, upper) + 1 sharp tip = 7 verts, 5 tris -> use 2 rings + tip = 5 verts, 3 tris!
    // Root (y = -0.05 below ground so slopes never expose floating roots)
    positions.push(
      ox - px * halfW, -0.05, oz - pz * halfW,
      ox + px * halfW, -0.05, oz + pz * halfW,
      // Mid (y = 0.42)
      ox + ca * lean * 0.35 - px * halfW * 0.65, 0.42 * hScale, oz + sa * lean * 0.35 - pz * halfW * 0.65,
      ox + ca * lean * 0.35 + px * halfW * 0.65, 0.42 * hScale, oz + sa * lean * 0.35 + pz * halfW * 0.65,
      // Tip (y = 0.86)
      ox + ca * lean, 0.86 * hScale, oz + sa * lean,
    );
    const bv = b / blades;
    uvs.push(bv, 0, bv, 0, bv, 0.5, bv, 0.5, bv, 1);
    indices.push(
      base, base + 1, base + 2,
      base + 1, base + 3, base + 2,
      base + 2, base + 3, base + 4,
    );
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
  // Disable CPU frustum culling on the dynamic world-wrapped field
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), WORLD_SIZE);
  return geo;
}

export class GrassField {
  readonly mesh: THREE.Mesh;
  private readonly centerU = uniform(new THREE.Vector2(0, 0));
  private readonly spanU = uniform(1);
  private readonly sunDirU = uniform(new THREE.Vector3(0.5, 0.4, 0.5));
  private gridN: number;

  constructor(private maskTex: THREE.DataTexture, gridN = 220) {
    this.gridN = gridN;
    this.spanU.value = gridN * CELL_SIZE;
    const geo = buildClumpGeometry(gridN);
    const mat = this.buildMaterial();
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = 'grass';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
  }

  setDensity(gridN: number): void {
    if (gridN === this.gridN) return;
    this.gridN = gridN;
    this.spanU.value = gridN * CELL_SIZE;
    const old = this.mesh.geometry;
    this.mesh.geometry = buildClumpGeometry(gridN);
    old.dispose();
  }

  /** Keep the toroidal grass field centered slightly ahead of the car along camera look direction. */
  update(carPos: THREE.Vector3, camForwardXZ: THREE.Vector3, toSun: THREE.Vector3): void {
    this.centerU.value.set(carPos.x + camForwardXZ.x * 16, carPos.z + camForwardXZ.z * 16);
    this.sunDirU.value.copy(toSun).normalize();
  }

  private buildMaterial(): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.86,
      metalness: 0,
      side: THREE.DoubleSide,
    });

    const cell = attribute('aCell', 'vec2') as unknown as V2;
    const uvAttr = attribute('uv', 'vec2') as unknown as V2;
    const tip = uvAttr.y as unknown as N;
    const bladeVar = uvAttr.x as unknown as N;

    const span = this.spanU as unknown as N;
    const halfSpan = span.mul(0.5);

    // Toroidal wrap: every instance stays strictly locked to its world-space cell (zero swimming)
    const rawOff = cell.mul(CELL_SIZE).sub(this.centerU).add(halfSpan);
    const wrapped = rawOff.sub(span.mul(floor(rawOff.div(span)))).sub(halfSpan);
    const baseXZ = this.centerU.add(wrapped) as V2;

    // Stable per-clump pseudo-random hashes from fixed world cell coordinates
    const h1 = fract(sin(dot(baseXZ, vec2(127.1, 311.7))).mul(43758.5453)) as N;
    const h2 = fract(sin(dot(baseXZ, vec2(269.5, 183.3))).mul(43758.5453)) as N;
    const h3 = fract(sin(dot(baseXZ, vec2(419.2, 371.9))).mul(43758.5453)) as N;

    const jitter = vec2(h1.sub(0.5), h2.sub(0.5)).mul(CELL_SIZE * 0.88);
    const clumpXZ = baseXZ.add(jitter) as V2;

    // Sample shared playground road & biome mask (.level(0) required for vertex-stage sampling in WGSL/WebGPU)
    const worldUv = clumpXZ.add(HALF_WORLD).div(WORLD_SIZE);
    const mask = texture(this.maskTex, worldUv).level(float(0));
    const roadMask = mask.r as unknown as N;
    const dryness = mask.b as unknown as N;

    // Smooth edge fade at the outer ring & natural thinning along gravel road shoulders
    const distFromCenter = length(clumpXZ.sub(this.centerU));
    const ringFade = float(1).sub(smoothstep(halfSpan.mul(0.68), halfSpan.mul(0.96), distFromCenter));
    const insideBounds = float(1).sub(smoothstep(float(HALF_WORLD - 18), float(HALF_WORLD - 4), max(clumpXZ.x.abs(), clumpXZ.y.abs())));
    const roadClear = float(1).sub(smoothstep(0.12, 0.72, roadMask));
    const randH = float(0.68).add(h3.mul(0.62));
    const clumpScale = roadClear.mul(ringFade).mul(insideBounds).mul(randH) as N;

    // Random Y rotation per clump
    const rotA = h1.mul(6.2831853);
    const cr = cos(rotA);
    const sr = sin(rotA);
    const loc = positionLocal as unknown as V3;
    const widthVis = clumpScale.mul(0.85).add(0.15).mul(smoothstep(0.01, 0.08, clumpScale));
    const rotPos = vec3(
      loc.x.mul(cr).add(loc.z.mul(sr)),
      loc.y,
      loc.z.mul(cr).sub(loc.x.mul(sr)),
    ).mul(vec3(widthVis, clumpScale, widthVis));

    // Rolling hillside wind waves — calculated once per clump (Windillion / itwasdry trick)
    const t = time.mul(U.wind);
    const wave1 = sin(dot(clumpXZ, vec2(0.085, 0.055)).sub(t.mul(2.1)).add(sin(dot(clumpXZ, vec2(-0.035, 0.045))).mul(1.35)));
    const wave2 = sin(dot(clumpXZ, vec2(0.17, -0.09)).sub(t.mul(3.4)).add(h2.mul(3.0)));
    const gust = wave1.mul(0.65).add(wave2.mul(0.35)) as N;
    const bendAmt = gust.mul(0.34).add(0.16).mul(tip.mul(tip)).mul(clumpScale);
    const windOff = vec3(bendAmt.mul(0.84), bendAmt.abs().mul(-0.18), bendAmt.mul(0.54));

    // Car interaction: grass bends outward and flattens under the car
    const toClump = clumpXZ.sub(vec2(U.carPos.x, U.carPos.z));
    const carDist = max(length(toClump), 0.05);
    const carPush = float(1).sub(smoothstep(0.7, 2.7, carDist));
    const pushDir = toClump.div(carDist);
    const carBend = vec3(pushDir.x.mul(carPush).mul(0.65).mul(tip), carPush.mul(-0.62).mul(rotPos.y), pushDir.y.mul(carPush).mul(0.65).mul(tip));

    const groundY = terrainHeightTSL(clumpXZ.x as unknown as N, clumpXZ.y as unknown as N);
    const worldPos = vec3(clumpXZ.x, groundY, clumpXZ.y).add(rotPos).add(windOff).add(carBend);
    mat.positionNode = worldPos;

    // Soft upward-tilted world normal converted to view space (TSL normalNode expects view space)
    const tilt = gust.mul(0.28).mul(tip);
    const nWorld = normalize(vec3(tilt.mul(0.8), float(0.92), tilt.mul(0.5)));
    mat.normalNode = cameraViewMatrix.mul(vec4(nWorld, 0)).xyz.toVarying('v_grassNormal').normalize();

    // Seamless terrain-to-tip color gradient + warm sun-grazing highlight on wind gusts
    const rootOlive = vec3(0.095, 0.115, 0.042);
    const rootStraw = vec3(0.22, 0.185, 0.068);
    const rootCol = mix(rootOlive, rootStraw, dryness).mul(0.72);

    const tipSage = vec3(0.24, 0.27, 0.088);
    const tipGold = vec3(0.46, 0.37, 0.125);
    const bladeTint = float(0.9).add(bladeVar.mul(0.16)).add(h3.sub(0.5).mul(0.12));
    const tipCol = mix(tipSage, tipGold, dryness).mul(bladeTint);

    // Subtle golden sheen as wind gusts catch the low afternoon sunlight
    const sheen = saturate(gust.mul(0.5).add(0.5)).mul(tip.mul(tip)).mul(0.16);
    const sunWarm = vec3(0.45, 0.34, 0.11).mul(sheen);
    const col = mix(rootCol, tipCol, smoothstep(0.05, 0.92, tip)).add(sunWarm);
    mat.colorNode = col.toVarying('v_grassCol');

    return mat;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
