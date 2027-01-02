import * as THREE from 'three/webgpu';
import { fill } from '../look/painter';

/** Loose earth seen from above: see paintings.ts. */
let crumbMap: THREE.DataTexture | undefined;
export function buildCrumbMap(): THREE.DataTexture {
  if (crumbMap) return crumbMap;
  const map = new THREE.DataTexture(null, 1024, 1024, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 8;
  map.generateMipmaps = true;
  fill(map, 'crumbs');
  return crumbMap = map;
}
