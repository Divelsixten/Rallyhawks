// Seeded lattice noise. All measurements are in world metres except texture coordinates.
import * as THREE from 'three/webgpu';

export { blend, ease, mulberry32, noise, sat } from './numbers';
export { hills } from './bake';
import { fill } from '../look/painter';

// Tileable packed texture: smooth drift, irregular broken edges, gravel, fine grit.
// Mipmaps prevent the stones from scintillating at speed.
export function buildDetailMap() {
  const map = new THREE.DataTexture(null, 512, 512, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = true;
  fill(map, 'detail');
  return map;
}

// A small periodic ground cover atlas viewed from above. One texel is 4 cm.
// Mipmaps average narrow straw strokes and red blooms into the long-range colour.
export function buildCoverMap() {
  const map = new THREE.DataTexture(null, 512, 512, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = true;
  fill(map, 'cover');
  return map;
}
