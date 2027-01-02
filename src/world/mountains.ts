// The ranges on the skyline: real mountains of the Altai, painted by tools/convert/mountains.py with the light of the
// game's sun. Three of them stand behind each other as rings around the map, so that they shift against each other as
// the car moves. The picture has no transparent part: each ring is cut out along the height of its skyline, which
// keeps the edge fine at any size. Until the picture is there (or without it) panorama.ts shows plain ranges.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dFdx, dFdy, length, min, mix, positionWorld, saturate, smoothstep, texture, uv, vec2 } from 'three/tsl';
import { publicUrl } from '../data';
import { fogPixel } from '../look/fog';
import { inWeather, standsOut } from '../look/airLight';
import { loadHills } from './hills';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;

export interface RangesMeta {
  /** Towards the sun they are painted for. */
  sun: number[];
  /** Pixels of the picture, and what is repeated at both ends of each part. */
  sheet: [number, number];
  gutter: number;
  perDegree: number;
  /** Brightness of a white pixel. */
  bright: number;
  lineFrom: number;
  lineUnit: number;
  /** One half of one range (0 = the nearest): its rows in the picture, the elevation of the lowest (deg), its skyline per column as steps. */
  parts: { range: number; half: number; row: number; rows: number; low: number; line: number[] }[];
}

/** How far away the rings stand (m): beyond the last hills and the lake, before the sky. */
export const RINGS = [6950, 7750, 8600];
const COLUMNS = 96, ROWS = 3;

/** Elevation (deg) of a part's skyline at each column of the picture. */
export function skylineOf(part: RangesMeta['parts'][number], { lineFrom, lineUnit }: RangesMeta): Float32Array {
  let sum = 0;
  return Float32Array.from(part.line, (d) => lineFrom + (sum += d) * lineUnit);
}

/** The rings, farthest first: they are drawn in this order, each over the one behind. Their upper edge follows the skyline. */
export function ringGeometry(meta: RangesMeta, lines: Float32Array[]): THREE.BufferGeometry {
  const { parts, sheet: [wide, high], gutter, perDegree } = meta, position: number[] = [], uvs: number[] = [], sky: number[] = [], index: number[] = [];
  const order = parts.map((_, i) => i).sort((a, b) => parts[b].range - parts[a].range);
  for (const i of order) {
    const { range, half, row, rows, low } = parts[i], span = 180 / COLUMNS, top = low + (rows - 1) / perDegree, first = position.length / 3;
    const peak = Array.from({ length: COLUMNS }, (_, c) => {
      let m = low;
      for (let x = Math.floor(gutter + c * span * perDegree) - 1; x <= gutter + (c + 1) * span * perDegree + 1; x++) m = Math.max(m, lines[i][x]);
      return Math.min(top, m + .12);
    });
    for (let c = 0; c <= COLUMNS; c++) {
      const a = (half * 180 + c * span) * Math.PI / 180, upTo = Math.max(peak[Math.max(0, c - 1)], peak[Math.min(COLUMNS - 1, c)]);
      for (let j = 0; j <= ROWS; j++) {
        const e = low + (upTo - low) * j / ROWS;
        position.push(Math.cos(a) * RINGS[range], Math.tan(e * Math.PI / 180) * RINGS[range], Math.sin(a) * RINGS[range]);
        uvs.push((gutter + c * span * perDegree) / wide, (row + (e - low) * perDegree) / high);
        sky.push((i + .5) / parts.length, e);
        if (c && j) { const k = first + c * (ROWS + 1) + j, l = k - ROWS - 1; index.push(l - 1, k - 1, l, l, k - 1, k); }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('aSkyline', new THREE.Float32BufferAttribute(sky, 2));
  g.setIndex(index);
  return g;
}

function paint(map: THREE.Texture, line: THREE.Texture, bright: number): THREE.Material {
  // it belongs to the sky: it leaves no depth, so the post chain lays no fog over it, and takes the haze over the ground itself
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide });
  const at = attribute('aSkyline', 'vec2') as unknown as V2, over = texture(line, vec2(uv().x, at.x)).level(0 as unknown as N).r.sub(at.y);
  // (at a cliff the skyline drops within a pixel: taken for a slope, that would leave a pale line all the way down)
  const down = dFdy(over).abs() as unknown as N, aside = min(dFdx(over).abs(), down.mul(3));
  mat.opacityNode = saturate(over.div(length(vec2(aside, down)).max(1e-5)).add(.5)).mul(standsOut(at.y as unknown as N));
  // the air over these distances is in the picture: the game's haze closes the foot, so that it is never darker than the hills in front, and thins out above
  const clear = inWeather((texture(map, uv()).rgb as unknown as V3).mul(bright) as unknown as V3);
  mat.colorNode = mix(clear, fogPixel(clear, positionWorld as unknown as V3, cameraPosition as unknown as V3), smoothstep(1, 4.5, at.y).mul(-.75).add(1));
  return mat;
}

/** Empty and out of sight until the picture is there. */
export const mountains: THREE.Mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicNodeMaterial());
mountains.name = 'altai-mountains';
mountains.visible = false;
mountains.frustumCulled = false; // all around
mountains.renderOrder = -2; // before the lake

/** What to do when they stand: the plain ranges go. */
const waiting: (() => void)[] = [];
export function whenMountains(f: () => void): void {
  if (mountains.visible) f(); else waiting.push(f);
}

/** The ranges, and the hills in front of them. Either does without the other. */
export const loadMountains = (): Promise<unknown> => Promise.all([loadRanges(), loadHills().catch((e) => console.warn('hills', e))]);

async function loadRanges(): Promise<void> {
  const [meta, map] = await Promise.all([
    fetch(publicUrl('assets/mountains.json')).then((r) => { if (!r.ok) throw new Error(`mountains.json: ${r.status}`); return r.json() as Promise<RangesMeta>; }),
    new THREE.TextureLoader().loadAsync(publicUrl('assets/mountains.webp')),
  ]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.flipY = false;
  const lines = meta.parts.map((p) => skylineOf(p, meta)), [wide] = meta.sheet, heights = new Uint16Array(wide * lines.length);
  lines.forEach((l, i) => l.forEach((e, x) => { heights[i * wide + x] = THREE.DataUtils.toHalfFloat(e); }));
  const line = new THREE.DataTexture(heights, wide, lines.length, THREE.RedFormat, THREE.HalfFloatType);
  line.minFilter = line.magFilter = THREE.LinearFilter;
  line.needsUpdate = true;
  mountains.geometry = ringGeometry(meta, lines);
  mountains.material = paint(map, line, meta.bright);
  mountains.visible = true;
  for (const f of waiting.splice(0)) f();
}
