// Seeded lattice noise. All measurements are in world metres except texture coordinates.
import * as THREE from 'three/webgpu';

export { blend, ease, mulberry32, noise, sat } from './numbers';
import { hash, noise, sat } from './numbers';

/**
 * Hills, hollows and gullies that the survey is too coarse to show, added to its height `h` (m). They keep away from the
 * places that need level ground (`calm`: x, z, radius), run out towards the lake and end before the edge of the world.
 */
export function hills(x: number, z: number, h: number, calm: [number, number, number][], half: number): number {
  let free = sat((h - 1.3) / 3) * sat((half - 15 - Math.max(Math.abs(x), Math.abs(z))) / 90);
  for (const [cx, cz, r] of calm) free = Math.min(free, sat((Math.hypot(x - cx, z - cz) - r) / 45));
  if (!free) return 0;
  const lump = (size: number, from: number) => noise(x / size + from, z / size + from * .7) - .5;
  const rise = lump(88, 5.2) * 18.3 + lump(41, 11.4) * 8 + lump(19, 3.1) * 1.8;
  return Math.max(rise * free, -.4 * Math.max(0, h - 2));
}

// Tileable packed texture: smooth drift, irregular broken edges, gravel, fine grit.
// Mipmaps prevent the stones from scintillating at speed.
export function buildDetailMap() {
  const size = 512;
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; ++y) for (let x = 0; x < size; ++x) {
    const oct = (n: number) => noise(x * n / size, y * n / size, n - 1);
    const k = (x + size * y) * 4;
    const grain = hash(x, y);
    bytes[k] = 255 * (oct(4) * .54 + oct(8) * .27 + oct(16) * .13 + oct(32) * .06);
    bytes[k + 1] = 255 * (oct(16) * .49 + oct(32) * .27 + oct(64) * .16 + oct(128) * .08);
    bytes[k + 2] = 255 * (oct(128) * .72 + oct(256) * .28);
    bytes[k + 3] = 255 * grain;
  }
  const map = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

// A small periodic ground cover atlas viewed from above. One texel is 4 cm.
// Mipmaps average narrow straw strokes and red blooms into the long-range colour.
export function buildCoverMap() {
  const size = 512;
  const bytes = new Uint8Array(size * size * 4);
  const pixel = (x:number,y:number) => 4*((Math.floor(x)&511)+size*(Math.floor(y)&511));
  for (let k=0;k<bytes.length;k+=4) {
    bytes[k]=127;
    bytes[k+3]=255;
  }
  for (let i=0;i<11300;i++) {
    const x=hash(i,0)*size, z=hash(i,1)*size;
    const intensity=hash(i,2)*215+22;
    const arc=hash(i,3)*1.25-.34;
    const length=6+hash(i,4)*11;
    for (let j=0;j<length;j++) {
      const px=x+j*Math.cos(arc), pz=z+j*Math.sin(arc)+j*j*.011;
      bytes[pixel(px,pz)]=intensity;
      if (j < length*.59) bytes[pixel(px,pz+1)]=intensity;
    }
  }
  for (let i=0;i<509;i++) {
    const x=hash(i,11)*size, z=hash(i,12)*size;
    for (let j=0;j<3;j++) {
      const a=x+11*hash(i,13+j), b=z+11*hash(i,20+j);
      for (let v=-3;v<=3;v++) for (let u=-4;u<=4;u++) {
        const d=u*u+1.68*v*v;
        if (d<15) bytes[pixel(a+u,b+v)+1]=255*sat((15-d)/6);
      }
    }
  }
  const map = new THREE.DataTexture(bytes,size,size,THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 4;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
