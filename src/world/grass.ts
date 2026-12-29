// Dense instanced WebGPU/TSL Kazakh Steppe wind-swept grass.
// Locked to the baked 16-bit Kazakhstan DEM heightmap (zero floating blades, zero contour glitches),
// with toroidal world-cell wrapping, rolling steppe gusts, car bending, and seamless straw/sage blending.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraViewMatrix, clamp, cos, dot, float, floor, fract, length, max, mix, normalize,
  positionLocal, sin, smoothstep, texture, uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { breeze, meadowBase } from './meadow';
import { U } from '../look/uniforms';
import { HALF_WORLD, DEM_RES, HEIGHT_RES, WORLD_SIZE } from './playground';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

const CELL_SIZE = 0.58; // m between clump cells (~3 clumps / m², ~15 blades / m²)

/** Piecewise planar interpolation on the exact triangles of the physics surface. */
export function sampleHeightTSL(heightTex: THREE.DataTexture, worldXZ: V2, minY: number, maxY: number): N {
  const size = DEM_RES + 1;
  const f = clamp(worldXZ.div(WORLD_SIZE).add(.5).mul(DEM_RES),0,DEM_RES-.0001);
  const cell = floor(f);
  const uv = cell.add(.5).div(size);
  const local = f.sub(cell);
  const upper = local.x.add(local.y).greaterThan(1).select(float(1),float(0));
  const read = (at: V2) => {
    const h = texture(heightTex,at).level(float(0)) as unknown as V4;
    return h.r.mul(65280/65535).add(h.g.mul(255/65535));
  };
  const h10 = read(uv.add(vec2(1/size,0)));
  const h01 = read(uv.add(vec2(0,1/size)));
  const corner = read(uv.add(upper.div(size)));
  const a = mix(local.x,float(1).sub(local.y),upper);
  const b = mix(local.y,float(1).sub(local.x),upper);
  return corner.add(h10.sub(corner).mul(a)).add(h01.sub(corner).mul(b)).mul(maxY-minY).add(minY);
}

export const steppeWindGustTSL = breeze;

/** Share the contact area across plants. Fade out when the chassis leaves the ground. */
export function plantOffset(xz: V2, y: N, gust: N, tip: N, scale: N, localY: N) {
  const offset = xz.sub(U.carPos.xz);
  const dist = max(length(offset), .05);
  const contact = float(1).sub(smoothstep(.75, 1.95, U.carPos.y.sub(y)));
  const crush = float(1).sub(smoothstep(.8,2.68,dist)).mul(contact);
  const away = offset.div(dist).mul(crush).mul(.68).mul(tip).mul(scale);
  const bow = gust.mul(.39).add(.22).mul(tip.mul(tip)).mul(scale).mul(float(1).sub(crush.mul(.75)));
  return vec3(away.x.add(bow.mul(.84)), localY.mul(crush).mul(-.73).sub(bow.abs().mul(.22)), away.y.add(bow.mul(.54)));
}

export function fieldFade(distance: N, halfSpan: N, seed: N) {
  // Stagger the transition so the plants do not reveal a moving circular rim.
  const start = halfSpan.mul(seed.mul(.26).add(.40));
  const end = halfSpan.mul(seed.mul(.16).add(.8));
  return float(1).sub(smoothstep(start, end, distance));
}

function buildClumpGeometry(gridN: number): THREE.InstancedBufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const blades = 5;

  for (let b = 0; b < blades; b++) {
    // Two tall curved pennants and a fan of three shorter blades. The clump
    // still costs nine triangles. Only the tallest blades need a knee.
    const angle = b * 2.4;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const ox = ca * (.07 + b * .027), oz = sa * (.07 + b * .027);
    const lean = [.23,.145,.19,.28,.17][b];
    const height = [.84,.99,.61,.55,.75][b];
    const w = [.036,.028,.045,.051,.04][b];
    const base = positions.length / 3;
    const strip = (y: number, reach: number, width: number) => {
      positions.push(ox + ca * reach - sa * width, y, oz + sa * reach + ca * width);
      uvs.push(b / blades, Math.max(0, y / height));
    };
    strip(-.072, 0, -w);
    strip(-.072, 0, w);
    if (b < 2) {
      strip(height * .59, lean * .24, -w * .59);
      strip(height * .59, lean * .24, w * .59);
      indices.push(base,base+1,base+2, base+1,base+3,base+2, base+2,base+3,base+4);
    } else {
      indices.push(base,base+1,base+2);
    }
    strip(height, lean, 0);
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
    this.centerU.value.set(carPos.x + camForwardXZ.x * 13, carPos.z + camForwardXZ.z * 13);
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

    // Hash integer world cells so camera motion cannot perturb a blade's random seed.
    const worldCell = cell.add(floor(this.centerU.sub(halfSpan).div(CELL_SIZE)));
    const baseXZ = worldCell.mul(CELL_SIZE) as V2;

    const h1 = fract(sin(dot(worldCell, vec2(127.1, 311.7))).mul(43758.5453)) as N;
    const h2 = fract(sin(dot(worldCell, vec2(269.5, 183.3))).mul(43758.5453)) as N;
    const h3 = fract(sin(dot(worldCell, vec2(419.2, 371.9))).mul(43758.5453)) as N;

    const jitter = vec2(h1.sub(0.5), h2.sub(0.5)).mul(CELL_SIZE * 0.88);
    const clumpXZ = baseXZ.add(jitter) as V2;

    const worldUv = clumpXZ.div(WORLD_SIZE).mul((HEIGHT_RES-1)/HEIGHT_RES).add(.5);
    const mask = texture(this.maskTex, worldUv).level(float(0));
    const roadMask = mask.r as unknown as N;
    const dryness = mask.b as unknown as N;

    const distFromCenter = length(clumpXZ.sub(this.centerU));
    const ringFade = fieldFade(distFromCenter,halfSpan,h1);
    const insideBounds = float(1).sub(smoothstep(float(HALF_WORLD - 22), float(HALF_WORLD - 5), max(clumpXZ.x.abs(), clumpXZ.y.abs())));
    const roadClear = float(1).sub(smoothstep(0.12, 0.72, roadMask));
    const randH = float(.62).add(h3.mul(.59)).add(float(1).sub(dryness).mul(.15));
    const clumpScale = roadClear.mul(ringFade).mul(insideBounds).mul(randH) as N;

    const rotA = h1.mul(6.2831853);
    const cr = cos(rotA);
    const sr = sin(rotA);
    const loc = positionLocal as unknown as V3;
    const widthVis = clumpScale.mul(.68).add(.32).mul(smoothstep(.012,.14,clumpScale));
    const rotPos = vec3(
      loc.x.mul(cr).add(loc.z.mul(sr)),
      loc.y,
      loc.z.mul(cr).sub(loc.x.mul(sr)),
    ).mul(vec3(widthVis, clumpScale, widthVis));

    const gust = steppeWindGustTSL(clumpXZ, h2);
    const groundY = sampleHeightTSL(this.heightTex, clumpXZ, this.minY, this.maxY);
    const bend = plantOffset(clumpXZ,groundY,gust,tip,clumpScale,rotPos.y);
    mat.positionNode = vec3(clumpXZ.x,groundY,clumpXZ.y).add(rotPos).add(bend);

    const tilt = gust.mul(.36).mul(tip);
    const nWorld = normalize(vec3(tilt.mul(0.8), float(0.92), tilt.mul(0.5)));
    mat.normalNode = cameraViewMatrix.mul(vec4(nWorld, 0)).xyz.toVarying('v_grassNormal').normalize();

    // Kazakh spring steppe color ramp: sage-olive roots -> warm straw-gold sunlit tips
    const rootCol = meadowBase(dryness).mul(.89);

    const tipSage = vec3(.201,.243,.094);
    const tipGold = vec3(.50,.348,.106);
    const bladeTint = float(1.05).sub(bladeVar.mul(.33)).add(h3.sub(.5).mul(.22));
    const tipCol = mix(tipSage, tipGold, dryness).mul(bladeTint);

    const sheen = clamp(gust.mul(0.5).add(0.5), float(0), float(1)).mul(tip.mul(tip)).mul(.25);
    const sunWarm = vec3(0.48, 0.36, 0.12).mul(sheen);
    mat.colorNode = mix(rootCol, tipCol, smoothstep(0.05, 0.92, tip)).add(sunWarm).toVarying('v_grassCol');

    return mat;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
