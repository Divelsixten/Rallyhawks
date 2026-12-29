// Procedural lens dirt / mud & water droplet mask texture (zero external asset downloads).
// Biased toward the outer frame edges so the driver's center view of the road stays clear.
import * as THREE from 'three/webgpu';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Build a 256×256 RGBA DataTexture holding soft mud/dust/water splatter droplets around the frame perimeter. */
export function createLensDirtTexture(size = 256): THREE.DataTexture {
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

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}
