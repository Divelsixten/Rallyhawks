// Procedural lens dirt / mud & water droplet mask texture (zero external asset downloads).
// Biased toward the outer frame edges so the driver's center view of the road stays clear.
import * as THREE from 'three/webgpu';
import { fill } from './painter';

/** Soft mud/dust/water splatter droplets around the frame: see paintings.ts. */
export function createLensDirtTexture(): THREE.DataTexture {
  const tex = new THREE.DataTexture(null, 256, 256, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  fill(tex, 'lens');
  return tex;
}
