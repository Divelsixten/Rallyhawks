import * as THREE from 'three/webgpu';
import { mulberry32 } from './numbers';

/**
 * Loose earth seen from above, 2.5 m to a side, tileable: r height of crumbs and clods, g grit (0 = none, else
 * its tone), b fine grain, a needles and bits of bark. Painted once from a few thousand small shapes.
 */
let crumbMap: THREE.DataTexture | undefined;
export function buildCrumbMap(): THREE.DataTexture {
  if (crumbMap) return crumbMap;
  const size = 1024, bytes = new Uint8Array(size * size * 4), r = mulberry32(60617);
  const height = new Float32Array(size * size), wrap = (v: number) => v & (size - 1);
  for (let k = 0; k < size * size; k++) {
    bytes[4 * k + 2] = 90 + r() * 90;
    height[k] = .1 + r() * .04;
  }
  const crumb = (radius: number, lift: number, grit: number) => {
    const cx = r() * size, cy = r() * size, turn = r() * Math.PI, c = Math.cos(turn), s = Math.sin(turn), long = .65 + r() * .35;
    const corners = 3 + Math.floor(r() * 3), phase = r() * 6, tone = 70 + r() * 185;
    for (let y = -Math.ceil(radius); y <= radius; y++) for (let x = -Math.ceil(radius); x <= radius; x++) {
      const u = x * c + y * s, v = (y * c - x * s) / long, a = Math.atan2(v, u);
      const d = Math.hypot(u, v) / (radius * (.82 + .18 * Math.cos(corners * a + phase)));
      if (d >= 1) continue;
      const k = wrap(Math.floor(cx + x)) + wrap(Math.floor(cy + y)) * size;
      const h = .1 + lift * Math.pow(1 - d * d, .75) * (1 + .12 * Math.cos(a + phase));
      if (h <= height[k]) continue;
      height[k] = h;
      bytes[4 * k + 1] = grit ? tone : 0;
    }
  };
  for (let i = 0; i < 420; i++) crumb(8 + r() * 13, .3 + r() * .5, 0);
  for (let i = 0; i < 2600; i++) crumb(4 + r() * 7, .16 + r() * .32, 0);
  for (let i = 0; i < 14000; i++) crumb(1.5 + r() * 2.6, .05 + r() * .13, 0);
  for (let i = 0; i < 2300; i++) crumb(1.8 + r() ** 3 * 6, .12 + r() * .24, 1);
  for (let i = 0; i < 5200; i++) {
    const x = r() * size, y = r() * size, a = r() * Math.PI, n = 9 + r() * 14, tone = 110 + r() * 145, bow = (r() - .5) * .03;
    for (let j = 0; j < n; j++) bytes[4 * (wrap(Math.floor(x + j * Math.cos(a + bow * j))) + wrap(Math.floor(y + j * Math.sin(a + bow * j))) * size) + 3] = tone;
  }
  for (let k = 0; k < size * size; k++) bytes[4 * k] = Math.min(255, height[k] * 255);
  const map = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.anisotropy = 8;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return crumbMap = map;
}
