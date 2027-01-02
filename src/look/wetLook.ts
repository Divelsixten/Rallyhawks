// Rain on everything under the sky. Water fills the pores of soil, stone, wood and leaves: less light comes back, and
// the colours get deeper. In dry weather `wet` is 0 and the colours pass through unchanged.
import * as THREE from 'three/webgpu';
import { cameraPosition, exp2, float, materialColor, mix, normalize, output, positionWorld, vec4 } from 'three/tsl';
import { LOWERED } from '../world/puddleField';
import { weatherU } from '../world/weather';
import { uniform } from './shared';

type N = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

/** How bright the car's tail lamps are, 0..1: puddles behind it glow with them. */
export const tailU = uniform(0);

/** A dry colour as it looks when `wet` (0..1): the darker channels lose more, so it gets more saturated too. */
export const wetTone = (c: V3, wet: N): V3 => mix(c, c.mul(c.mul(.55).add(.44)), wet) as unknown as V3;

/** How far below its full height the water in the puddles stands now (m), as `lowered` in puddleField.ts. */
export const loweredU = (): N => {
  const p = weatherU.puddles as unknown as N;
  return p.greaterThan(0).select(exp2(float(1).sub(p).max(1e-4).log2().mul(LOWERED.power)).mul(LOWERED.drop), float(LOWERED.none)) as unknown as N;
};

/** How steeply the eye looks down on level ground here: 0 along it, 1 from above. */
export const steepness = (): N => normalize((cameraPosition as unknown as V3).sub(positionWorld as unknown as V3)).y.clamp(0, 1) as unknown as N;
/**
 * The picture of a surface that mirrors `share` of its surroundings. What it mirrors is added to the finished picture
 * (wetLight.ts), which finds the share in the alpha channel, where solid things have 1.
 */
export const mirroring = (share: N): V4 => vec4(output.rgb, 1).mul(float(1).sub(share)) as unknown as V4;
/** A film of water on level stone or tarmac. */
export const wetSheen = (mat: THREE.NodeMaterial, much: number): void => {
  mat.outputNode = mirroring(float(1).sub(steepness()).pow(4).mul(much).mul(weatherU.wet as unknown as N) as unknown as N);
};

/** Let a lit material get wet. `much`: leaves shed most of the water. */
export function soaking<M extends THREE.NodeMaterial>(mat: M, much = mat.side === THREE.DoubleSide ? .6 : .85): M {
  mat.userData.wet = true;
  const own = ((mat.colorNode ? vec4(mat.colorNode as V4) : materialColor) as unknown as V4).toVar() as unknown as V4;
  mat.colorNode = vec4(wetTone(own.rgb as unknown as V3, (weatherU.wet as unknown as N).mul(much) as unknown as N), own.a);
  return mat;
}

/** The same for every lit material below `o` that has not got it yet. */
export function soak(o: THREE.Object3D): void {
  o.traverse((m) => {
    for (const mat of [(m as THREE.Mesh).material ?? []].flat() as THREE.NodeMaterial[])
      if (mat.isNodeMaterial && mat.lights && !(mat as THREE.MeshBasicNodeMaterial).isMeshBasicNodeMaterial && !mat.userData.wet) soaking(mat);
  });
}

/**
 * Light added to the picture (sparks, glare on glass) would also fill up the alpha channel, and puddles seen through a
 * windscreen would mirror nothing: let it leave that channel alone.
 */
export function spareMirrors(o: THREE.Object3D): void {
  o.traverse((m) => {
    for (const mat of [(m as THREE.Mesh).material ?? []].flat()) if (mat.blending === THREE.AdditiveBlending && !mat.premultipliedAlpha) {
      mat.blending = THREE.CustomBlending;
      mat.blendSrc = THREE.SrcAlphaFactor;
      mat.blendDst = mat.blendDstAlpha = THREE.OneFactor;
      mat.blendSrcAlpha = THREE.ZeroFactor;
    }
  });
}
