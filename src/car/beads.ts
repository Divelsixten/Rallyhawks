// The fine drops that stand on wet glass and paint: one picture for both (rainGlass.ts, dirt.ts).
import * as THREE from 'three/webgpu';
import { mulberry32 } from '../world/relief';

const SIDE = 512;
/** Metres one repeat of the fine drops covers. */
export const BEADS = .3;
let beads: THREE.DataTexture | null = null;
/**
 * Fine drops, repeating. red, green: where in its drop a point lies, from the middle to the edge; blue: a height, as in
 * `splashes`: what lies above 1 - amount is there, so the drops grow, and more of them come; alpha: a number for each.
 */
export function beadMap(): THREE.DataTexture {
  if (beads) return beads;
  const r = mulberry32(402), px = new Uint8Array(SIDE * SIDE * 4), taken = new Uint8Array(SIDE * SIDE), wrap = (x: number) => x & (SIDE - 1);
  for (let i = 0; i < px.length; i += 4) { px[i] = px[i + 1] = 128; }
  // the large ones first, the small ones fill the gaps, and none touches another
  for (let n = 0; n < 5200; n++) {
    const size = n < 200 ? 4.2 + 2.4 * r() : n < 1100 ? 2.6 + 1.6 * r() : 1.5 + 1.1 * r(), x = r() * SIDE, y = r() * SIDE, reach = Math.ceil(size * 1.35) + 1, p1 = r() * 7, p2 = r() * 7, rank = n < 200 ? .2 + .5 * r() : .25 + .75 * r(), id = 255 * r(), squash = .88 + .24 * r();
    const shape = (i: number, j: number) => { const a = Math.atan2(j, i); return Math.hypot(i * squash, j / squash) / (size * (1 + .1 * Math.sin(2 * a + p1) + .07 * Math.sin(3 * a + p2))); };
    let free = true;
    for (let j = -reach; j <= reach && free; j++) for (let i = -reach; i <= reach; i++) if (shape(i, j) < 1.18 && taken[wrap(Math.round(x) + i) + SIDE * wrap(Math.round(y) + j)]) { free = false; break; }
    if (!free) continue;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const d = shape(i, j), k = wrap(Math.round(x) + i) + SIDE * wrap(Math.round(y) + j);
      if (d > 1.18) continue;
      taken[k] = 1;
      const a = Math.atan2(j, i), e = Math.min(d, 1);
      px[4 * k] = 127.5 + 127 * e * Math.cos(a);
      px[4 * k + 1] = 127.5 + 127 * e * Math.sin(a);
      px[4 * k + 2] = Math.max(0, 255 * rank * (1 - .75 * d * d));
      px[4 * k + 3] = id;
    }
  }
  beads = new THREE.DataTexture(px, SIDE, SIDE);
  beads.wrapS = beads.wrapT = THREE.RepeatWrapping;
  beads.magFilter = THREE.LinearFilter;
  beads.minFilter = THREE.LinearMipmapLinearFilter;
  beads.generateMipmaps = true;
  beads.anisotropy = 4;
  beads.needsUpdate = true;
  return beads;
}
