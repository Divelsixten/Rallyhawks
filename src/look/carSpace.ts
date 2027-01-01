// The inside of the car as a box, so that water, grass, stones and flying bits that reach through its floor are not drawn.
import * as THREE from 'three/webgpu';
import { abs, max, positionWorld, select, vec3, vec4 } from 'three/tsl';
import { uniform } from './shared';

type V3 = THREE.Node<'vec3'>;
/** World to car. */
export const toCar = uniform(new THREE.Matrix4());
/** Floor to waist with bonnet and boot, then the cabin up to the roof: middle and half size, in the car's metres. */
export const HULL = [[0, .58, 0], [1.84, .33, .7]] as const, CABIN = [[-.5, 1.06, 0], [1, .24, .56]] as const;

/** True where a point of the world (default: this pixel) lies outside the car. */
export function outsideCar(at: V3 = positionWorld as unknown as V3): THREE.Node<'bool'> {
  const p = (toCar.mul(vec4(at, 1)) as unknown as THREE.Node<'vec4'>).xyz.toVar();
  const off = ([mid, half]: typeof HULL | typeof CABIN) => { const d = abs(p.sub(vec3(...mid))).sub(vec3(...half)); return max(d.x, max(d.y, d.z)); };
  return off(HULL).min(off(CABIN)).greaterThan(0) as unknown as THREE.Node<'bool'>;
}

/** Keep a material out of the car, besides whatever else it leaves out. */
export function keepOutside(mat: THREE.NodeMaterial): void {
  const own = mat.maskNode as THREE.Node<'bool'> | null, out = outsideCar();
  if (!mat.maskShadowNode) mat.maskShadowNode = own ?? (vec3(1).x.greaterThan(0) as THREE.Node<'bool'>);
  mat.maskNode = own ? own.and(out) : out;
}

/** The same for a see-through material. */
export const fadeOutside = (opacity: THREE.Node<'float'>, at?: V3): THREE.Node<'float'> => select(outsideCar(at), opacity, 0) as unknown as THREE.Node<'float'>;
