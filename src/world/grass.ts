// Dense instanced WebGPU/TSL Kazakh Steppe wind-swept grass.
// Locked to the baked 16-bit Kazakhstan DEM heightmap (zero floating blades, zero contour glitches),
// with toroidal world-cell wrapping, rolling steppe gusts, car bending, and seamless straw/sage blending.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, clamp, cos, dot, float, floor, fract, length, max, mix, normalize,
  positionLocal, sin, smoothstep, texture, time, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { U } from '../look/uniforms';
import { HALF_WORLD, HEIGHT_RES, WORLD_SIZE } from './playground';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

const CELL_SIZE = 0.58; // m between clump cells (~3 clumps / m², ~9 blades / m²)

/**
 * Exact 4-tap manual bilinear decode of the 16-bit RG heightmap (NearestFilter).
 * Works identically on WebGPU (WGSL textureSampleLevel) and WebGL2 with zero 8-bit wrap artifacts.
 */
export function sampleHeightTSL(heightTex: THREE.DataTexture, worldXZ: V2, minY: number, maxY: number): N {
  const n = float(HEIGHT_RES);
  const uv = worldXZ.add(HALF_WORLD).div(WORLD_SIZE);
  const f = clamp(uv.mul(n).sub(0.5), float(0), float(HEIGHT_RES - 1.001));
  const i0 = floor(f);
  const frac = f.sub(i0);
  const uv00 = i0.add(0.5).div(n);
  const uv10 = i0.add(vec2(1.5, 0.5)).div(n);
  const uv01 = i0.add(vec2(0.5, 1.5)).div(n);
  const uv11 = i0.add(vec2(1.5, 1.5)).div(n);
  const dec = (t: V4) => t.r.mul(65280 / 65535).add(t.g.mul(255 / 65535));
  const h00 = dec(texture(heightTex, uv00).level(float(0)) as unknown as V4);
  const h10 = dec(texture(heightTex, uv10).level(float(0)) as unknown as V4);
  const h01 = dec(texture(heightTex, uv01).level(float(0)) as unknown as V4);
  const h11 = dec(texture(heightTex, uv11).level(float(0)) as unknown as V4);
  const hx0 = mix(h00, h10, frac.x);
  const hx1 = mix(h01, h11, frac.x);
  return mix(hx0, hx1, frac.y).mul(maxY - minY).add(minY) as N;
}

/** Shared Kazakh steppe wind-wave gust field so grass and wild poppies ripple in lockstep. */
export function steppeWindGustTSL(clumpXZ: V2, phaseRand: N): N {
  const t = time.mul(U.wind);
  const wave1 = sin(dot(clumpXZ, vec2(0.082, 0.052)).sub(t.mul(2.15)).add(sin(dot(clumpXZ, vec2(-0.032, 0.044))).mul(1.4)));
  const wave2 = sin(dot(clumpXZ, vec2(0.165, -0.088)).sub(t.mul(3.5)).add(phaseRand.mul(3.0)));
  return wave1.mul(0.66).add(wave2.mul(0.34)) as N;
}

function buildClumpGeometry(gridN: number): THREE.InstancedBufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const blades = 3;

  for (let b = 0; b < blades; b++) {
    const angle = (b / blades) * Math.PI * 2 + b * 0.41;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);
    const px = -sa;
    const pz = ca;
    const ox = ca * 0.08;
    const oz = sa * 0.08;
    const lean = 0.14 + (b % 2) * 0.08;
    const hScale = 0.85 + b * 0.13;
    const halfW = 0.055;
    const base = positions.length / 3;

    positions.push(
      ox - px * halfW, -0.06, oz - pz * halfW,
      ox + px * halfW, -0.06, oz + pz * halfW,
      ox + ca * lean * 0.35 - px * halfW * 0.65, 0.42 * hScale, oz + sa * lean * 0.35 - pz * halfW * 0.65,
      ox + ca * lean * 0.35 + px * halfW * 0.65, 0.42 * hScale, oz + sa * lean * 0.35 + pz * halfW * 0.65,
      ox + ca * lean, 0.88 * hScale, oz + sa * lean,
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
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), WORLD_SIZE);
  return geo;
}

export class GrassField {
  readonly mesh: THREE.Mesh;
  private readonly centerU = uniform(new THREE.Vector2(0, 0));
  private readonly spanU = uniform(1);
  private gridN: number;

  constructor(
    private heightTex: THREE.DataTexture,
    private maskTex: THREE.DataTexture,
    private minY: number,
    private maxY: number,
    gridN = 220,
  ) {
    this.gridN = gridN;
    this.spanU.value = gridN * CELL_SIZE;
    this.mesh = new THREE.Mesh(buildClumpGeometry(gridN), this.buildMaterial());
    this.mesh.name = 'steppe-grass';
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

  update(carPos: THREE.Vector3, camForwardXZ: THREE.Vector3): void {
    this.centerU.value.set(carPos.x + camForwardXZ.x * 26, carPos.z + camForwardXZ.z * 26);
  }

  private buildMaterial(): THREE.MeshStandardNodeMaterial {
    const mat = new THREE.MeshStandardNodeMaterial({
      roughness: 0.87,
      metalness: 0,
      side: THREE.DoubleSide,
    });

    const cell = attribute('aCell', 'vec2') as unknown as V2;
    const uvAttr = attribute('uv', 'vec2') as unknown as V2;
    const tip = uvAttr.y as unknown as N;
    const bladeVar = uvAttr.x as unknown as N;

    const span = this.spanU as unknown as N;
    const halfSpan = span.mul(0.5);

    const rawOff = cell.mul(CELL_SIZE).sub(this.centerU).add(halfSpan);
    const wrapped = rawOff.sub(span.mul(floor(rawOff.div(span)))).sub(halfSpan);
    const baseXZ = this.centerU.add(wrapped) as V2;

    const h1 = fract(sin(dot(baseXZ, vec2(127.1, 311.7))).mul(43758.5453)) as N;
    const h2 = fract(sin(dot(baseXZ, vec2(269.5, 183.3))).mul(43758.5453)) as N;
    const h3 = fract(sin(dot(baseXZ, vec2(419.2, 371.9))).mul(43758.5453)) as N;

    const jitter = vec2(h1.sub(0.5), h2.sub(0.5)).mul(CELL_SIZE * 0.88);
    const clumpXZ = baseXZ.add(jitter) as V2;

    const worldUv = clumpXZ.add(HALF_WORLD).div(WORLD_SIZE);
    const mask = texture(this.maskTex, worldUv).level(float(0));
    const roadMask = mask.r as unknown as N;
    const dryness = mask.b as unknown as N;

    const distFromCenter = length(clumpXZ.sub(this.centerU));
    const ringFade = float(1).sub(smoothstep(halfSpan.mul(0.68), halfSpan.mul(0.96), distFromCenter));
    const insideBounds = float(1).sub(smoothstep(float(HALF_WORLD - 22), float(HALF_WORLD - 5), max(clumpXZ.x.abs(), clumpXZ.y.abs())));
    const roadClear = float(1).sub(smoothstep(0.12, 0.72, roadMask));
    const randH = float(0.66).add(h3.mul(0.64));
    const clumpScale = roadClear.mul(ringFade).mul(insideBounds).mul(randH) as N;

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

    const gust = steppeWindGustTSL(clumpXZ, h2);
    const bendAmt = gust.mul(0.36).add(0.16).mul(tip.mul(tip)).mul(clumpScale);
    const windOff = vec3(bendAmt.mul(0.84), bendAmt.abs().mul(-0.18), bendAmt.mul(0.54));

    const toClump = clumpXZ.sub(vec2(U.carPos.x, U.carPos.z));
    const carDist = max(length(toClump), 0.05);
    const carPush = float(1).sub(smoothstep(0.7, 2.8, carDist));
    const pushDir = toClump.div(carDist);
    const carBend = vec3(pushDir.x.mul(carPush).mul(0.68).mul(tip), carPush.mul(-0.62).mul(rotPos.y), pushDir.y.mul(carPush).mul(0.68).mul(tip));

    const groundY = sampleHeightTSL(this.heightTex, clumpXZ, this.minY, this.maxY);
    mat.positionNode = vec3(clumpXZ.x, groundY, clumpXZ.y).add(rotPos).add(windOff).add(carBend);

    const tilt = gust.mul(0.28).mul(tip);
    const nWorld = normalize(vec3(tilt.mul(0.8), float(0.92), tilt.mul(0.5)));
    mat.normalNode = cameraViewMatrix.mul(vec4(nWorld, 0)).xyz.toVarying('v_grassNormal').normalize();

    // Kazakh spring steppe color ramp: sage-olive roots -> warm straw-gold sunlit tips
    const rootSage = vec3(0.11, 0.12, 0.048);
    const rootStraw = vec3(0.24, 0.195, 0.078);
    const rootCol = mix(rootSage, rootStraw, dryness).mul(0.72);

    const tipSage = vec3(0.26, 0.28, 0.10);
    const tipGold = vec3(0.50, 0.39, 0.135);
    const bladeTint = float(0.9).add(bladeVar.mul(0.16)).add(h3.sub(0.5).mul(0.12));
    const tipCol = mix(tipSage, tipGold, dryness).mul(bladeTint);

    const sheen = clamp(gust.mul(0.5).add(0.5), float(0), float(1)).mul(tip.mul(tip)).mul(0.18);
    const sunWarm = vec3(0.48, 0.36, 0.12).mul(sheen);
    mat.colorNode = mix(rootCol, tipCol, smoothstep(0.05, 0.92, tip)).add(sunWarm).toVarying('v_grassCol');

    return mat;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
