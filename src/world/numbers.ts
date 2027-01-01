// Seeded lattice noise and small helpers. No imports: the soil's worker uses them too.
export const sat = (t: number) => Math.max(0, Math.min(1, t));
export const ease = (t: number) => t * t * (3 - 2 * t);
export const blend = (a: number, b: number, t: number) => a + (b - a) * t;

/** Deterministic PRNG for repeatable scenery across multiplayer clients. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(x: number, y: number) {
  let h = (Math.imul(x + 1777, 0x1f123bb5) ^ Math.imul(y - 39, 0x05491333)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function noise(x: number, z: number, mask = -1) {
  const i = Math.floor(x), j = Math.floor(z);
  const a = ease(x - i), b = ease(z - j);
  return blend(blend(hash(i & mask, j & mask), hash((i + 1) & mask, j & mask), a),
    blend(hash(i & mask, (j + 1) & mask), hash((i + 1) & mask, (j + 1) & mask), a), b);
}

/** 0..1 from one whole number. */
export const cellHash = (n: number) => {
  let h = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};

const real = new Float32Array(1), bits = new Uint32Array(real.buffer);
/** The bits of a number as a half float, as textures take them. */
export function toHalf(v: number): number {
  real[0] = v;
  const b = bits[0], sign = b >>> 16 & 0x8000, e = (b >>> 23 & 255) - 112, m = b & 0x7fffff;
  if (e >= 31) return sign | 0x7bff;
  if (e > 0) return sign | e << 10 | m >> 13;
  return e < -10 ? sign : sign | (m | 0x800000) >> 14 - e;
}
