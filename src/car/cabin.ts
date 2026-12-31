// The feel of the cabin from half a metre away: grained plastic, woven belts and seats, stains, and dust on what faces up.
// It lies over the car's own textures, which are too coarse for that (tools/convert/cabin.py makes the two pictures).
import * as THREE from 'three/webgpu';
import { attribute, float, materialColor, materialMetalness, materialNormal, max, mix, normalLocal, normalize, select, smoothstep, step, texture, transformNormalToView, varying, vec2, vec3 } from 'three/tsl';
import { publicUrl } from '../data';
import type { N, V2, V3, V4 } from '../world/vegetation';

/** Metres one repeat of the pictures covers, as they were photographed. */
const GRAIN = .3, WEAVE = .16;

export async function loadCabinDetail(): Promise<{ grain: THREE.Texture; weave: THREE.Texture }> {
  const load = async (name: string) => {
    const t = await new THREE.TextureLoader().loadAsync(publicUrl(`assets/${name}.webp`));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    return t;
  };
  const [grain, weave] = await Promise.all([load('grain'), load('weave')]);
  return { grain, weave };
}

/** Lays the detail over every cabin mesh. `frame`: the part each mesh is rigid in, so that the pattern sticks to it. */
export function dressCabin(meshes: THREE.Mesh[], frame: (m: THREE.Mesh) => THREE.Object3D, detail: { grain: THREE.Texture; weave: THREE.Texture }): void {
  const made = new Map<THREE.Material, THREE.MeshStandardNodeMaterial>(), toFrame = new THREE.Matrix4(), p = new THREE.Vector3();
  for (const mesh of meshes) {
    mesh.updateWorldMatrix(true, false);
    const f = frame(mesh), at = mesh.geometry.getAttribute('position'), metres = new Float32Array(at.count * 3);
    toFrame.copy(f.matrixWorld).invert().multiply(mesh.matrixWorld);
    for (let i = 0; i < at.count; i++) p.fromBufferAttribute(at, i).applyMatrix4(toFrame).toArray(metres, i * 3);
    mesh.geometry.setAttribute('aMetres', new THREE.BufferAttribute(metres, 3));
    const old = mesh.material as THREE.MeshStandardMaterial;
    if (!made.has(old)) made.set(old, dressed(old, detail));
    mesh.material = made.get(old)!;
  }
}

function dressed(old: THREE.MeshStandardMaterial, { grain, weave }: { grain: THREE.Texture; weave: THREE.Texture }): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial();
  for (const map of [old.map, old.normalMap]) if (map) map.anisotropy = 8;
  Object.assign(mat, { name: old.name, map: old.map, normalMap: old.normalMap, roughnessMap: old.roughnessMap, metalnessMap: old.metalnessMap, aoMap: old.aoMap, roughness: old.roughness, metalness: old.metalness, side: old.side });
  mat.normalScale.copy(old.normalScale);
  mat.color.copy(old.color);

  // there is nothing around to mirror, so bare metal would be black
  mat.metalnessNode = (materialMetalness as unknown as N).mul(.3);

  // each spot takes the picture from the side it faces most
  const at = varying(attribute('aMetres', 'vec3')) as unknown as V3, n = normalLocal as unknown as V3, a = n.abs();
  const top = step(max(a.x, a.z), a.y), side = step(a.x, a.z), front = float(1).sub(side);
  const uv = select(top.greaterThan(.5), at.xz, select(side.greaterThan(.5), at.xy, at.zy)) as unknown as V2;
  const base = (materialColor as unknown as V4).rgb as unknown as V3, red = smoothstep(.04, .12, base.r.sub(base.g)); // belts and seats are the red cloth in here
  const cloth = old.name === 'salon_2' ? red : float(0);
  const hard = texture(grain, uv.div(GRAIN)) as unknown as V4, soft = texture(weave, uv.div(WEAVE)) as unknown as V4;
  const d = mix(hard.rgb, soft.rgb, cloth) as unknown as V3, slope = d.xy.sub(vec2(.5)).mul(mix(float(.75), float(1.5), cloth));
  const stain = (texture(grain, uv.div(.83).add(vec2(.37, .11))) as unknown as V4).b;

  // the picture's two directions on that side
  const u = vec3(top.add(side.mul(float(1).sub(top))).min(1), 0, front.mul(float(1).sub(top))), v = vec3(0, float(1).sub(top), top);
  mat.normalNode = normalize((materialNormal as unknown as V3).add(transformNormalToView(u).mul(slope.x)).add(transformNormalToView(v).mul(slope.y))) as unknown as V3;
  const worn = base.mul(d.z.sub(.5).mul(.55).add(1)).mul(stain.sub(.5).mul(.7).add(1)) as unknown as V3;
  const dust = smoothstep(.5, .95, n.y).mul(smoothstep(.3, .75, stain)).mul(.34) as unknown as N;
  mat.colorNode = mix(worn, vec3(.21, .165, .105), dust) as unknown as V3;
  return mat;
}
