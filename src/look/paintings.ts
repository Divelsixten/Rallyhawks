// Pictures made of noise and thousands of small shapes, as bytes (RGBA). No three here: a worker paints them while the page
// loads the rest (see painter.ts). Everything is seeded: they always come out the same.
import { hash, mulberry32, noise, sat } from '../world/numbers';

/**
 * Loose earth seen from above, 2.5 m to a side, tileable: r height of crumbs and clods, g grit (0 = none, else
 * its tone), b fine grain, a needles and bits of bark. Painted once from a few thousand small shapes.
 */
function crumbs(): Uint8Array {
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
  return bytes;
}

/** Smooth drift, irregular broken edges, gravel, fine grit. */
function detail(): Uint8Array {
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
  return bytes;
}

/** A small periodic ground cover atlas viewed from above. One texel is 4 cm. */
function cover(): Uint8Array {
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
  return bytes;
}

/** Soft mud, dust and water droplets round the frame, 256 to a side. */
function lens(): Uint8Array {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const rng = mulberry32(90210);

  // Splatter droplets clustered toward corners & edges, keeping the center clear
  const splats: { x: number; y: number; r: number; a: number; rim: number }[] = [];
  const count = 95;
  for (let i = 0; i < count; i++) {
    const angle = rng() * Math.PI * 2;
    // Push droplets outward (0.28..0.68 from center)
    const dist = 0.28 + Math.pow(rng(), 0.72) * 0.42;
    const x = 0.5 + Math.cos(angle) * dist * 1.12;
    const y = 0.5 + Math.sin(angle) * dist * 0.96;
    const r = 0.016 + Math.pow(rng(), 2.1) * 0.075;
    const a = 0.35 + rng() * 0.65;
    const rim = rng() > 0.45 ? 1 : 0.3;
    splats.push({ x, y, r, a, rim });
  }
  // Fine mist specks near perimeter
  for (let i = 0; i < 140; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = 0.24 + rng() * 0.5;
    splats.push({
      x: 0.5 + Math.cos(angle) * dist * 1.05,
      y: 0.5 + Math.sin(angle) * dist * 0.95,
      r: 0.005 + rng() * 0.012,
      a: 0.25 + rng() * 0.5,
      rim: 0.6,
    });
  }

  for (let py = 0; py < size; py++) {
    const v = (py + 0.5) / size;
    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      // Clear safe zone in middle of lens
      const cdx = (u - 0.5) * 1.35;
      const cdy = (v - 0.5) * 1.5;
      const cDist = Math.hypot(cdx, cdy);
      const edgeMask = Math.min(1, Math.max(0, (cDist - 0.26) / 0.38));

      let alpha = 0;
      let sheen = 0;
      for (let i = 0; i < splats.length; i++) {
        const s = splats[i];
        const dx = u - s.x;
        const dy = v - s.y;
        const d = Math.hypot(dx, dy);
        if (d < s.r) {
          const n = d / s.r;
          // Soft organic droplet body + bright ring meniscus near the rim
          const body = (1 - n * n) * (1 - n * 0.4) * s.a;
          const ring = Math.exp(-Math.pow((n - 0.82) / 0.14, 2)) * s.a * s.rim;
          if (body > alpha) alpha = body;
          if (ring > sheen) sheen = ring;
        }
      }

      const finalA = Math.min(1, alpha * edgeMask * 0.85);
      const finalS = Math.min(1, sheen * edgeMask);
      const idx = (py * size + px) * 4;
      data[idx] = Math.round(finalS * 255);     // R = droplet meniscus highlight
      data[idx + 1] = Math.round(finalA * 255); // G = dirt opacity
      data[idx + 2] = Math.round(finalA * 255); // B = dirt opacity
      data[idx + 3] = Math.round(Math.max(finalA, finalS) * 255);
    }
  }
  return data;
}

const SIZE = 512;
/**
 * Splashes, repeating. red: mud, green: a cloudy film, blue: round drops. Each splash has its own height in red and blue:
 * what lies above 1 - amount is there, so with more dirt come more splashes, and the old ones grow.
 */
function splashes(): Uint8Array {
  const r = mulberry32(911), px = new Uint8Array(SIZE * SIZE * 4), at = (x: number, y: number) => 4 * ((x & (SIZE - 1)) + (y & (SIZE - 1)) * SIZE);
  const blob = (channel: number, x: number, y: number, size: number, rank: number, long: number, turn: number, rough: number) => {
    const reach = Math.ceil(size * long * 1.9), c = Math.cos(turn), s = Math.sin(turn), p1 = r() * 7, p2 = r() * 7, p3 = r() * 7;
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const u = (i * c + j * s) / long, v = -i * s + j * c, a = Math.atan2(v, u), edge = 1 + rough * (Math.sin(a * 3 + p1) * .5 + Math.sin(a * 5 + p2) * .35 + Math.sin(a * 9 + p3) * .2), d = Math.hypot(u, v) / (size * edge);
      if (d > 1.5) continue;
      const k = at(Math.round(x) + i, Math.round(y) + j) + channel, h = rank * (1 - .55 * d * d * .6);
      px[k] = Math.max(px[k], Math.round(255 * sat(h)));
    }
  };
  for (let i = 0; i < 3600; i++) {
    const big = r() ** 6, x = r() * SIZE, y = r() * SIZE, size = .8 + big * 8, rank = .25 + .75 * r();
    blob(0, x, y, size, rank, 1 + r() * .5, r() * Math.PI, .35);
    // a big one has thrown small ones about
    if (big > .25) for (let k = 0; k < 7; k++) { const a = r() * 6.3, far = size * (1.3 + r() * 1.6); blob(0, x + Math.cos(a) * far, y + Math.sin(a) * far, .8 + r() * 1.6, rank * (.8 + r() * .2), 1 + r(), a, .1); }
  }
  for (let i = 0; i < 1500; i++) blob(2, r() * SIZE, r() * SIZE, 1 + r() ** 4 * 5.5, .2 + .8 * r(), 1 + r() * .25, Math.PI / 2, .08);
  // clouds that meet at the border: four copies blended
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const u = x / SIZE, v = y / SIZE, cloud = (a: number, b: number) => noise(a / 70, b / 70) * .5 + noise(a / 22, b / 22) * .3 + noise(a / 7, b / 7) * .2;
    const n = (cloud(x, y) * (1 - u) + cloud(x - SIZE, y) * u) * (1 - v) + (cloud(x, y - SIZE) * (1 - u) + cloud(x - SIZE, y - SIZE) * u) * v;
    px[at(x, y) + 1] = Math.round(255 * sat((n - .5) * 1.7 + .5 + (r() - .5) * .16));
    px[at(x, y) + 3] = 255;
  }
  return px;
}

export const PAINT = { detail, crumbs, splashes, cover, lens };
export type Painting = keyof typeof PAINT;
