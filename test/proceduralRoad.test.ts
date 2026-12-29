import { describe, expect, it } from 'vitest';
import { FINLAND_GB_LENGTH, generateFinlandGBRoute, roadProfileOffset } from '../src/sim/proceduralRoad';

describe('proceduralRoad (finland_gb / Harjunkulma Extreme)', () => {
  const route = generateFinlandGBRoute(2);

  it('builds a full 2.76 km route with tight hairpins, crests, and no self-intersections', () => {
    expect(route.lengthM).toBe(FINLAND_GB_LENGTH);
    const S = route.samples;
    expect(S.length).toBeGreaterThan(1300);

    let hairpins = 0;
    let crests = 0;
    let maxGrade = 0;
    for (let i = 1; i < S.length - 1; i++) {
      const deg10 = Math.abs(S[i].curv) * 10 * (180 / Math.PI);
      if (deg10 > 26) hairpins++;
      const dy = S[i].y - S[i - 1].y;
      const d = Math.hypot(S[i].x - S[i - 1].x, S[i].z - S[i - 1].z);
      maxGrade = Math.max(maxGrade, Math.abs(dy / d) * 100);
      if (i > 10 && i < S.length - 10 && S[i].y > S[i - 10].y + 1.0 && S[i].y > S[i + 10].y + 1.0 && S[i].y >= S[i - 1].y && S[i].y >= S[i + 1].y) {
        crests++;
      }
    }
    expect(hairpins).toBeGreaterThan(15);
    expect(crests).toBeGreaterThanOrEqual(7);
    expect(maxGrade).toBeLessThan(38);

    // No self-intersections (excluding neighboring samples within 120m along s)
    let minCross = Infinity;
    for (let i = 0; i < S.length; i += 2) {
      for (let j = i + 60; j < S.length; j += 2) {
        minCross = Math.min(minCross, Math.hypot(S[i].x - S[j].x, S[i].z - S[j].z));
      }
    }
    expect(minCross).toBeGreaterThan(30);
  });

  it('includes mixed road surfaces, sculpted ruts, crown, and raised corner berms', () => {
    const surfs = new Set(route.samples.map((s) => s.surface));
    expect(surfs.has('gravel')).toBe(true);
    expect(surfs.has('tarmac')).toBe(true);
    expect(surfs.has('dirt')).toBe(true);

    // Center crown is higher than twin wheel ruts on gravel
    const gravelSm = route.samples.find((s) => s.surface === 'gravel' && s.washboard < 0.05 && Math.abs(s.curv) < 0.005)!;
    const crownY = roadProfileOffset(gravelSm, 0);
    const rutY = roadProfileOffset(gravelSm, 1.18);
    expect(crownY).toBeGreaterThan(rutY + 0.04);

    // Sharp corners have raised outer berm
    const hp = route.samples.find((s) => Math.abs(s.curv) > 0.04)!;
    expect(Math.max(hp.bermLeft, hp.bermRight)).toBeGreaterThan(0.4);
  });

  it('keeps all spectator crowds safely off the road', () => {
    for (const c of route.crowds) {
      const sm = route.samples[Math.round(c.s / route.stepM)];
      const dist = Math.hypot(c.p[0] - sm.x, c.p[2] - sm.z);
      expect(dist).toBeGreaterThan(sm.halfWidth + 5.0);
    }
  });
});
