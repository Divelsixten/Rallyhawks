// The cabin from half a metre away. Every part has a surface of its own (tools/convert/cabin.py makes the pictures), light
// comes in through the windows only (tools/convert/cabinLight.mjs has measured how much reaches each corner), smooth
// things mirror those windows, and hard edges are rounded a little, so that they catch the light.
import * as THREE from 'three/webgpu';
import { abs, attribute, cameraWorldMatrix, cross, dFdx, dFdy, float, int, materialColor, materialMetalness, materialNormal, max, min, mix, normalize, normalLocal, positionView, positionWorld, pow, reflect, saturate, select, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3, vec4 } from 'three/tsl';
import { lampU } from '../look/lamps';
import { uniform } from '../look/shared';
import { plainEdges } from './slim';
import { imagePixels } from '../data';
import { skyAt } from '../world/sky';
import type { N, V2, V3, V4 } from '../world/vegetation';

/** Columns of the picture; 8 = smooth paint, which borrows the wrinkles of the panel. The last column holds stains, chips and scratches. */
const METAL = 6, BELT = 7, MARKS = 8, COLUMNS = 9;
interface Surface {
  /** Metres one repeat covers. */
  size: number;
  /** How strong its relief and its light and dark are. */
  relief: number; tone: number;
  /** How well it mirrors the windows, and how much its fibres glow at a flat angle. */
  gloss: number; fuzz: number;
  tint: [number, number, number];
}
/** In the order cabinLight.mjs numbers them. */
const SURFACES: Surface[] = [
  { size: .3, relief: .8, tone: .5, gloss: .45, fuzz: 0, tint: [1, 1, 1.02] }, // grained plastic
  { size: .27, relief: 1.7, tone: 1.5, gloss: 0, fuzz: 1, tint: [1.02, 1.06, 1.2] }, // seats
  { size: .42, relief: 2.2, tone: 2.6, gloss: 0, fuzz: .4, tint: [1.45, 1.3, 1.12] }, // carpet
  { size: .27, relief: 1, tone: .5, gloss: 0, fuzz: .5, tint: [1.9, 1.85, 1.75] }, // felt under the roof
  { size: .2, relief: 1.1, tone: .8, gloss: 0, fuzz: 1.2, tint: [.8, .8, .82] }, // velvet on the steering wheel
  { size: .22, relief: 1.5, tone: .5, gloss: .4, fuzz: 0, tint: [.8, .8, .82] }, // wrinkle paint on the panel
  { size: .3, relief: .35, tone: .3, gloss: .7, fuzz: 0, tint: [1, 1, 1] }, // bare metal
  { size: .12, relief: 1.8, tone: 1.4, gloss: .06, fuzz: .4, tint: [1, 1, 1] }, // belts
  { size: .3, relief: .12, tone: .08, gloss: .5, fuzz: 0, tint: [1, 1, 1] }, // paint
  { size: .3, relief: .05, tone: .05, gloss: 1.5, fuzz: 0, tint: [1, 1, 1] }, // lacquered wood
  { size: .14, relief: .5, tone: .3, gloss: .5, fuzz: .15, tint: [1, 1, 1] }, // leather
];

export async function loadCabinDetail(): Promise<THREE.DataArrayTexture> {
  const { data, width } = await imagePixels('assets/cabin.webp'), side = width / COLUMNS, to = new Uint8Array(4 * side * side * COLUMNS);
  for (let c = 0; c < COLUMNS; c++) for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) for (let row = 0; row < 3; row++) {
    to[4 * (x + side * (y + side * c)) + row] = data[4 * (x + c * side + (y + row * side) * width)];
  }
  const map = new THREE.DataArrayTexture(to, side, side, COLUMNS);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

/**
 * Splits a mesh into single triangles that know how far each spot is from the next hard edge (`aEdge`, m) and where the
 * surface would face if that edge were round (`aSoft`). `toFrame`: the mesh in the frame of the part it is rigid in (`aMetres`).
 */
export function roundEdges(from: THREE.BufferGeometry, toFrame: THREE.Matrix4): THREE.BufferGeometry {
  const index = from.index!, count = index.count, g = new THREE.BufferGeometry(), HARD = Math.cos(.6), SOFT = 1;
  const spread = (name: string, size: number) => {
    const a = from.getAttribute(name), to = new Float32Array(count * size);
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) to[i * size + k] = a.getComponent(index.getX(i), k);
    return to;
  };
  const position = spread('position', 3), normal = spread('normal', 3), metres = new Float32Array(count * 3), p = new THREE.Vector3(), q = new THREE.Vector3();
  for (let i = 0; i < count; i++) p.fromArray(position, i * 3).applyMatrix4(toFrame).toArray(metres, i * 3);
  // corners at the same place, and every direction the surface has there
  const place = new Map<number, number>(), at = new Uint32Array(count), facing: number[][] = [];
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [0, 1, 2].map((k) => Math.round((metres[i * 3 + k] + 4) * 2500)), key = (x * 65536 + y) * 65536 + z;
    let n = place.get(key);
    if (n === undefined) { place.set(key, n = facing.length); facing.push([]); }
    at[i] = n;
    const f = facing[n], [a, b, c] = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]];
    let known = false;
    for (let k = 0; k < f.length && !known; k += 3) known = f[k] * a + f[k + 1] * b + f[k + 2] * c > .97;
    if (!known) f.push(a, b, c);
  }
  // an edge is hard where the two triangles along it face different ways
  const edges = new Map<number, number>(), hard = new Uint8Array(count), pairs = facing.length, next = (i: number) => i % 3 === 2 ? i - 2 : i + 1;
  const faces = (i: number, j: number) => normal[i * 3] * normal[j * 3] + normal[i * 3 + 1] * normal[j * 3 + 1] + normal[i * 3 + 2] * normal[j * 3 + 2];
  for (let i = 0; i < count; i++) {
    const j = next(i), a = at[i], b = at[j], key = a < b ? a * pairs + b : b * pairs + a, other = edges.get(key);
    if (other === undefined) { edges.set(key, i); continue; }
    const [m, n] = at[other] === a ? [other, next(other)] : [next(other), other];
    if (Math.min(faces(i, m), faces(j, n)) < HARD) hard[i] = hard[other] = 1;
  }
  const edge = new Float32Array(count * 3).fill(SOFT), soft = new Int8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const j = next(i), k = next(j), f = facing[at[i]];
    if (hard[i]) { // the distance from this edge grows evenly towards the corner across
      p.fromArray(metres, j * 3).sub(q.fromArray(metres, i * 3));
      const long = p.length(), high = p.cross(new THREE.Vector3().fromArray(metres, k * 3).sub(q)).length() / Math.max(long, 1e-6), e = i % 3;
      edge[i * 3 + e] = edge[j * 3 + e] = 0;
      edge[k * 3 + e] = high;
    }
    p.set(0, 0, 0);
    for (let n = 0; n < f.length; n += 3) p.add(q.fromArray(f, n));
    if (p.lengthSq() < .01) p.fromArray(normal, i * 3);
    p.normalize().multiplyScalar(127);
    soft.set([Math.round(p.x), Math.round(p.y), Math.round(p.z)], i * 4);
  }
  g.setAttribute('position', new THREE.BufferAttribute(position, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(spread('uv', 2), 2));
  g.setAttribute('aLight', new THREE.BufferAttribute(from.getAttribute('_light') ? spread('_light', 4) : new Float32Array(count * 4).fill(.5), 4));
  g.setAttribute('aMetres', new THREE.BufferAttribute(metres, 3));
  g.setAttribute('aEdge', new THREE.BufferAttribute(edge, 3));
  g.setAttribute('aSoft', new THREE.BufferAttribute(soft, 4, true));
  g.setIndex(new THREE.BufferAttribute(Uint32Array.from({ length: count }, (_, i) => i), 1));
  g.computeBoundingSphere();
  return g;
}

/** Gives every cabin mesh its surface. `frame`: the part each mesh is rigid in, so that the pattern sticks to it; `shell`: the leaning body. */
export function dressCabin(meshes: THREE.Mesh[], frame: (m: THREE.Mesh) => THREE.Object3D, detail: THREE.DataArrayTexture, shell: THREE.Object3D): void {
  const made = new Map<THREE.Material, THREE.MeshStandardNodeMaterial>(), toFrame = new THREE.Matrix4();
  const toCabin = uniform(new THREE.Matrix4());
  toCabin.onRenderUpdate(() => { toCabin.value.copy(shell.matrixWorld).invert(); });
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const old = mesh.material as THREE.MeshStandardMaterial, whole = mesh.geometry;
    mesh.geometry = roundEdges(whole, toFrame.copy(frame(mesh).matrixWorld).invert().multiply(mesh.matrixWorld));
    whole.dispose();
    if (!made.has(old)) made.set(old, dressed(old, detail, toCabin as unknown as THREE.Node<'mat4'>));
    mesh.material = made.get(old)!;
  }
}

/** The inside of the cabin as a box, in the shell's own coordinates (it hangs .3 m up), and the height of the windows. */
const LOW = new THREE.Vector3(-1.05, 0, -.7), HIGH = new THREE.Vector3(.85, 1.02, .7), SILL = .61, LINTEL = .95;

function dressed(old: THREE.MeshStandardMaterial, detail: THREE.DataArrayTexture, toCabin: THREE.Node<'mat4'>): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  for (const map of [old.map, old.normalMap]) if (map) map.anisotropy = 8;
  Object.assign(mat, { name: old.name, map: old.map, normalMap: old.normalMap, roughnessMap: old.roughnessMap, metalnessMap: old.metalnessMap, roughness: old.roughness, metalness: old.metalness, side: old.side });
  mat.normalScale.copy(old.normalScale);
  mat.color.copy(old.color);

  // WebGPU carries no more than 16 values from the corners to the pixels: light and kind share one, the rest is looked up here
  const light = varying(attribute('aLight', 'vec4')).toVar() as unknown as V4, layer = light.w.mul(15).round().toVar() as unknown as N;
  const day = light.x as unknown as N, open = light.y as unknown as N, is = (k: number): N => step(abs(layer.sub(k)), .5) as unknown as N;
  const by = (value: (s: Surface) => [number, number, number, number]): V4 => SURFACES.reduce((sum, s, k) => sum.add(vec4(...value(s)).mul(is(k))) as unknown as V4, vec4(0) as unknown as V4).toVar() as unknown as V4;
  const own = by((s) => [s.size, s.relief, s.tone, s.gloss]), tint = by((s) => [...s.tint, s.fuzz]);

  // bare metal and the red belts are only known by the car's own pictures
  const base = (materialColor as unknown as V4).rgb.toVar() as unknown as V3, metal = smoothstep(.35, .65, materialMetalness as unknown as N).toVar() as unknown as N;
  const belt = (old.name === 'salon_2' ? smoothstep(.04, .12, base.r.sub(base.g)) : float(0)).toVar() as unknown as N;
  const m = SURFACES[METAL], b = SURFACES[BELT], also = (v: N, metals: number, belts: number): N => mix(mix(v, float(belts), step(.5, belt)), float(metals), step(.5, metal)) as unknown as N;
  const size = also(own.x as unknown as N, m.size, b.size), relief = also(own.y as unknown as N, m.relief, b.relief), tone = also(own.z as unknown as N, m.tone, b.tone);
  const column = also(min(layer, 8).sub(step(7.5, layer).mul(3)).mul(step(layer, 9.5)) as unknown as N, METAL, BELT).round().toInt();

  // each spot takes the picture from the side it faces most
  const at = varying(attribute('aMetres', 'vec3')) as unknown as V3, n = normalLocal as unknown as V3, a = n.abs();
  const top = step(max(a.x, a.z), a.y), side = step(a.x, a.z), front = float(1).sub(side);
  const uv = select(top.greaterThan(.5), at.xz, select(side.greaterThan(.5), at.xy, at.zy)) as unknown as V2;
  const d = (texture(detail, uv.div(size)).depth(column) as unknown as V4).toVar() as unknown as V4, marks = (texture(detail, uv.div(mix(float(.71), float(.24), is(8))).add(vec2(.37, .11))).depth(int(MARKS)) as unknown as V4).toVar() as unknown as V4;
  /** Changes slowly along the whole car, so that chips do not come back at every repeat. */
  const wide = texture(detail, uv.div(3.1)).depth(int(MARKS)).x as unknown as N;
  const stain = marks.x, chip = marks.y, scratch = marks.z;

  // hands have polished the velvet where they hold the wheel
  const grip = is(4).mul(smoothstep(.09, .13, at.z.abs())).mul(smoothstep(-.02, .04, at.y)) as unknown as N;
  const hard = is(0).add(is(5)).add(is(8)).mul(float(1).sub(belt)) as unknown as N;

  // round edges: within a few millimetres the surface turns towards the one next to it
  const near = varying(attribute('aEdge', 'vec3')) as unknown as V3, rim = float(1).sub(smoothstep(0, .0045, min(near.x, min(near.y, near.z)).add(plainEdges as unknown as N))).toVar() as unknown as N;
  const soft = varying((attribute('aSoft', 'vec4') as unknown as V4).xyz) as unknown as V3;
  const u = vec3(top.add(side.mul(float(1).sub(top))).min(1), 0, front.mul(float(1).sub(top))), v = vec3(0, float(1).sub(top), top);
  // (transformNormalToView makes its result one long, so it must never see the difference, which is nothing on a flat sheet)
  const slope = d.xy.sub(.5).mul(relief).mul(float(1).sub(grip.mul(.8)));
  const bent = normalize((materialNormal as unknown as V3).add(transformNormalToView(soft.add(1e-5)).sub(transformNormalToView(n)).mul(rim.mul(.85))).add(transformNormalToView(u).mul(slope.x)).add(transformNormalToView(v).mul(slope.y))).toVar() as unknown as V3;
  mat.normalNode = bent;

  const eye = normalize(positionView as unknown as V3).negate() as unknown as V3, flat = pow(float(1).sub(saturate(bent.dot(eye))), 3) as unknown as N;
  let worn = base.mul(mix(tint.xyz, vec3(1), max(metal, belt))).mul(d.z.sub(.5).mul(tone).add(1).max(.2)).mul(stain.sub(.5).mul(.35).add(1)) as unknown as V3;
  worn = worn.mul(tint.w.mul(flat).mul(1.3).add(1)).mul(grip.mul(.5).add(1)) as unknown as V3;
  // fingers, boots and helmets: fine scratches, paint gone along the edges, chips down to the steel
  const gone = hard.mul(max(rim.mul(smoothstep(.45, .7, stain)).mul(.6), scratch.mul(.35))) as unknown as N;
  worn = mix(worn, worn.mul(.55).add(.075), gone.mul(float(1).sub(metal))) as unknown as V3;
  worn = mix(worn, vec3(.13, .12, .11), is(8).mul(smoothstep(.74, .86, chip)).mul(smoothstep(.5, .62, wide))) as unknown as V3;
  // mud on the carpet where the feet are, dust on whatever faces up
  const feet = is(2).mul(float(1).sub(smoothstep(.3, .55, at.y))).mul(smoothstep(-.35, .3, at.x)), mud = feet.mul(smoothstep(.42, .72, stain.add(d.z.sub(.5).mul(.5)))).mul(.75);
  const dust = smoothstep(.5, .95, n.y).mul(smoothstep(.3, .75, stain)).mul(.22);
  worn = mix(mix(worn, vec3(.19, .15, .095), dust), vec3(.15, .105, .06).mul(d.z.add(.5)), mud) as unknown as V3;
  mat.colorNode = worn;

  // light from the sky comes in through the windows only; a little of it bounces about
  mat.aoNode = saturate(day.mul(day).mul(3.4).add(open.mul(open).mul(.42)));
  mat.metalnessNode = metal.mul(.35);
  mat.roughnessNode = float(.85);

  // what smooth surfaces mirror: the way out of the cabin, through a window or onto its dark lining
  const gloss = also(own.w.add(grip.mul(.12)) as unknown as N, m.gloss, b.gloss).mul(float(1).sub(dust.mul(2))).mul(stain.sub(.5).mul(-.8).add(1).clamp(.3, 1.3)) as unknown as N;
  const ray = (cameraWorldMatrix.mul(vec4(reflect(eye.negate(), bent), 0)) as unknown as V4).xyz.toVar() as unknown as V3;
  const from = (toCabin.mul(vec4(positionWorld as unknown as V3, 1)) as unknown as V4).xyz, way = (toCabin.mul(vec4(ray, 0)) as unknown as V4).xyz.toVar() as unknown as V3;
  const walls = mix(vec3(LOW), vec3(HIGH), step(0, way)).sub(from).div(way.add(1e-4)) as unknown as V3, out = from.y.add(way.y.mul(min(walls.x, min(walls.y, walls.z)).max(0))) as unknown as N;
  const blur = mix(float(.05), float(.14), hard.mul(float(1).sub(is(8))));
  const window = smoothstep(float(SILL).sub(blur), float(SILL).add(blur), out).mul(float(1).sub(smoothstep(float(LINTEL).sub(blur), float(LINTEL).add(blur), out)));
  const outside = mix(vec3(.15, .125, .07), skyAt(ray), smoothstep(-.06, .1, ray.y)) as unknown as V3;
  const mirrored = mix(vec3(.018), outside, window).mul(open) as unknown as V3;
  const share = mix(float(.035).add(flat.mul(.3)), float(.62), metal);
  // the lamp under the roof, between the seats
  const toLamp = vec3(-.12, 1.2, 0).sub(from).toVar() as unknown as V3, faces = normalize(cross(dFdx(from), dFdy(from))).dot(normalize(toLamp)).abs().mul(.85).add(.15), lit = base.mul(vec3(1, .78, .5)).mul(faces).mul(lampU.cabin as unknown as N).mul(float(.13).div(toLamp.dot(toLamp).add(.12)));
  mat.emissiveNode = mirrored.mul(mix(vec3(1), base.mul(1.3), metal)).mul(share).mul(gloss).add(lit) as unknown as V3;
  return mat;
}
