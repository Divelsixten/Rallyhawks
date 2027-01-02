import { describe, expect, it } from 'vitest';
import { MAKERS } from '../src/audio/makers';
import { thunderAt, weatherMix, type Weathered } from '../src/audio/weatherModel';
import { mulberry32 } from '../src/world/numbers';
import { AIRS } from '../src/world/weather';

const wheels = (surface: string, deep = 0, soilEarth = -1) => Array.from({ length: 4 }, () => ({ inContact: true, surface, soilEarth, deep }));
const mix = (o: Partial<Weathered> = {}) => weatherMix({ rain: 1, wet: 1, wind: 1, kmh: 90, inside: false, open: 0, wheels: wheels('gravel'), ...o });

describe('the sound of the weather', () => {
  it('is silent in clear weather, at any speed', () => {
    const { rain, wind } = AIRS.clear;
    for (const kmh of [0, 60, 160]) for (const inside of [false, true]) expect(Object.values(mix({ rain, wind, wet: 0, kmh, inside })).every((v) => v === 0)).toBe(true);
  });

  it('drums on the roof inside the car and rushes outside of it', () => {
    const seat = mix({ inside: true }), road = mix();
    expect(seat.roof).toBeGreaterThan(road.roof * 5);
    expect(seat.rain).toBeLessThan(road.rain * .5);
    // through a missing window more of it comes in
    expect(mix({ inside: true, open: .8 }).rain).toBeGreaterThan(seat.rain * 1.5);
  });

  it('hisses under fast tyres, on concrete more than in the mud, and roars in a puddle', () => {
    expect(mix({ kmh: 5 }).hiss).toBe(0);
    expect(mix({ kmh: 120 }).hiss).toBeGreaterThan(mix({ kmh: 50 }).hiss * 2);
    expect(mix({ wheels: wheels('tarmac') }).hiss).toBeGreaterThan(mix({ wheels: wheels('gravel', 0, 1) }).hiss * 4);
    expect(mix().slosh).toBe(0);
    expect(mix({ wheels: wheels('gravel', .05) }).slosh).toBeGreaterThan(1);
  });

  it('lets thunder come after the flash, cracking near by and only rolling from afar', () => {
    const near = thunderAt(340), far = thunderAt(3400);
    expect([near.late, far.late]).toEqual([1, 10]);
    expect([near.near, far.near]).toEqual([true, false]);
    expect(near.level).toBeGreaterThan(far.level * 2);
    expect(near.bright).toBeGreaterThan(4000);
    expect(far.bright).toBeLessThan(300);
    expect(Object.values(thunderAt(NaN)).every((v) => typeof v === 'boolean' || Number.isFinite(v))).toBe(true);
  });

  const all = (['weather', 'downpour'] as const).flatMap((set) => Object.entries(MAKERS[set]).map(([kind, [, , make]]) => ({ set, kind, make })));
  it.each(all)('makes a clean $kind', ({ set, make }) => {
    const x = make(24000, mulberry32(5));
    let most = 0, sum = 0;
    for (const v of x) { most = Math.max(most, Math.abs(v)); sum += v * v; }
    expect(Number.isFinite(sum)).toBe(true);
    expect(most).toBeLessThanOrEqual(1);
    expect(Math.sqrt(sum / x.length)).toBeGreaterThan(.03);
    if (set === 'weather') expect(Math.abs(x[x.length - 1])).toBeLessThan(.01);
    else {
      // a loop: where it starts again it jumps no more than anywhere else, and nowhere it is quiet
      let steps = 0;
      for (let i = 1; i < x.length; i++) steps = Math.max(steps, Math.abs(x[i] - x[i - 1]));
      expect(Math.abs(x[0] - x[x.length - 1])).toBeLessThanOrEqual(steps);
      for (let k = 0; k < 8; k++) expect(Math.hypot(...x.subarray(k * x.length / 8, k * x.length / 8 + 2400))).toBeGreaterThan(.02 * Math.sqrt(2400));
    }
  });
});
