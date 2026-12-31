import { expect, test } from 'vitest';
import { house } from '../src/world/houses';
import { Mesher, PAINT, WOOD } from '../src/world/mesher';
import { mulberry32 } from '../src/world/relief';

/** Triangles of one kind as corners and plane (normal, distance). */
function flats(m: Mesher, kind: number) {
  const g = m.build()[0], P = g.attributes.position, S = g.attributes.aSurf, I = g.index!, out: { t: number[][]; n: number[]; d: number }[] = [];
  for (let i = 0; i < I.count; i += 3) {
    if (S.getW(I.getX(i)) !== kind) continue;
    const t = [0, 1, 2].map((k) => { const v = I.getX(i + k); return [P.getX(v), P.getY(v), P.getZ(v)]; });
    const [e, f] = [t[1], t[2]].map((p) => p.map((v, k) => v - t[0][k])), c = [e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]], l = Math.hypot(...c);
    if (l > 1e-4) { const n = c.map((v) => v / l); out.push({ t, n, d: n[0] * t[0][0] + n[1] * t[0][1] + n[2] * t[0][2] }); }
  }
  return out;
}

test('no log lies in the same plane as the painted wood around a window: both would flicker', () => {
  const m = new Mesher(mulberry32(5));
  house(m, { w: 8, d: 6, h: 2.7, wall: 'log', roof: 'slate', tint: [.5, .4, .3], trim: [.1, .4, .3], front: 'long', porch: 'back', deep: .5, fine: true });
  const paint = flats(m, PAINT);
  let fights = 0;
  for (const w of flats(m, WOOD)) {
    const mid = [0, 1, 2].map((k) => (w.t[0][k] + w.t[1][k] + w.t[2][k]) / 3);
    for (const p of paint) {
      if (w.n[0] * p.n[0] + w.n[1] * p.n[1] + w.n[2] * p.n[2] < .999 || Math.abs(p.n[0] * mid[0] + p.n[1] * mid[1] + p.n[2] * mid[2] - p.d) > .002) continue;
      const inside = p.t.every((a, k) => { const b = p.t[(k + 1) % 3], u = b.map((v, i) => v - a[i]), v = mid.map((q, i) => q - a[i]); return (u[1] * v[2] - u[2] * v[1]) * p.n[0] + (u[2] * v[0] - u[0] * v[2]) * p.n[1] + (u[0] * v[1] - u[1] * v[0]) * p.n[2] > 1e-6; });
      if (inside) fights++;
    }
  }
  expect(fights).toBe(0);
});
