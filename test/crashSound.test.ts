import { beforeEach, describe, expect, it } from 'vitest';
import { bodyThump, crashMix, crunch, debris, draught, glassBurst, glassCrack, lampTinkle, looseTin, rattle, scrape, wear } from '../src/audio/crashModel';
import { click, groan, latch, panelSlam, washerJet, wiperDry, wiperTurn, wiperWet } from '../src/audio/cabinModel';
import { fenceMix, ironClang, postSnap, woodClatter, woodSnap } from '../src/audio/fenceModel';
import { pop, popMix } from '../src/audio/popModel';
import { softClip } from '../src/audio/rallyModel';
import { mulberry32 } from '../src/world/relief';

const SR = 48000, SEEDS = [1, 2, 3, 4, 5];
const KINDS = {
  thump: bodyThump, soft: (s: number, r: () => number) => crunch(s, r, .2), hard: (s: number, r: () => number) => crunch(s, r, 1),
  debris, scrape, crack: glassCrack, burst: glassBurst, lamp: lampTinkle, tin: looseTin,
  woodSnap, postSnap, woodClatter, ironClang, panelSlam, latch, groan, wiperWet, wiperDry, wiperTurn, washerJet, click,
  bang: (s: number, r: () => number) => pop(s, r, 1), crackle: (s: number, r: () => number) => pop(s, r, .1),
};
const rms = (x: Float32Array, a = 0, b = x.length) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));
/** The pitch in the middle of the sound's energy (Hz): from the size of its steps against its own size. */
const bright = (x: Float32Array) => {
  let d = 0;
  for (let i = 1; i < x.length; i++) d += (x[i] - x[i - 1]) ** 2;
  return 2 * Math.asin(Math.min(1, Math.sqrt(d / x.length) / rms(x) / 2)) * SR / (2 * Math.PI);
};
/** Seconds until all but a hundredth of the energy is out. */
const lasts = (x: Float32Array) => {
  const all = x.reduce((s, v) => s + v * v, 0);
  let sum = 0, i = 0;
  while (sum < all * .99) sum += x[i++] ** 2;
  return i / SR;
};
const mean = (f: (r: () => number) => number) => SEEDS.reduce((s, k) => s + f(mulberry32(k)), 0) / SEEDS.length;

describe('the sound of a crash', () => {
  let r: () => number;
  beforeEach(() => { r = mulberry32(5); });

  for (const [name, make] of Object.entries(KINDS)) it(`${name}: clean, full scale, and over in the end`, () => {
    for (const seed of SEEDS) {
      const x = make(SR, mulberry32(seed)), n = x.length;
      let peak = 0;
      for (const v of x) { if (!Number.isFinite(v)) throw new Error('not a number'); peak = Math.max(peak, Math.abs(v)); }
      expect(peak).toBeLessThanOrEqual(1);
      expect(peak).toBeGreaterThan(.95);
      expect(Math.abs(x[0])).toBeLessThan(.02);
      expect(Math.abs(x[n - 1])).toBeLessThan(.001);
      expect(rms(x, n - 480, n)).toBeLessThan(.25 * rms(x));
    }
    // the same sound at the lower rates crashAudio.ts makes some of them in
    for (const rate of [11025, 22050, 44100]) expect(make(rate, mulberry32(9)).length / rate).toBeCloseTo(make(SR, mulberry32(9)).length / SR, 2);
  });

  it('glass is brighter than metal, metal brighter than the blow', () => {
    const at = Object.fromEntries(Object.entries(KINDS).map(([k, make]) => [k, mean((q) => bright(make(SR, q)))]));
    expect(at.soft).toBeGreaterThan(3 * at.thump);
    expect(at.burst).toBeGreaterThan(1.8 * at.hard);
    expect(at.lamp).toBeGreaterThan(1.8 * at.hard);
    expect(at.crack).toBeGreaterThan(at.hard);
    // laminated glass snaps, it doesn't ring
    expect(at.crack).toBeLessThan(at.burst);
    expect(mean((q) => lasts(glassCrack(SR, q)))).toBeLessThan(.2);
  });

  it('hard hits are longer and louder, and each sample is another one', () => {
    expect(mean((q) => lasts(crunch(SR, q, 1)))).toBeGreaterThan(1.3 * mean((q) => lasts(crunch(SR, q, .2))));
    const a = crunch(SR, mulberry32(1), 1), b = crunch(SR, mulberry32(2), 1);
    let same = 0;
    for (let i = 0; i < a.length; i++) same += a[i] * (b[i] ?? 0);
    expect(Math.abs(same) / a.length).toBeLessThan(.2 * rms(a) * rms(b));
    let last = crashMix(0, 0, 0);
    for (const [kmh, depth] of [[10, .01], [25, .04], [50, .09], [80, .16]]) {
      const m = crashMix(kmh, depth, .3);
      expect(m.thump).toBeGreaterThan(last.thump);
      expect(m.crunch).toBeGreaterThan(last.crunch);
      expect(m.pitch).toBeLessThanOrEqual(last.pitch);
      last = m;
    }
    expect(last.hard).toBe(true);
    expect(last.debris).toBeGreaterThan(.2);
  });

  it('a graze scrapes and does not crunch', () => {
    const graze = crashMix(15, 0, 1), blow = crashMix(60, .15, 1);
    expect(graze.crunch).toBe(0);
    expect(graze.debris).toBe(0);
    expect(graze.scrape).toBeGreaterThan(.2);
    expect(blow.scrape).toBeLessThan(graze.scrape);
  });

  it('the hardest crash with glass stays below full scale', () => {
    const m = crashMix(200, .3, 1), curve = softClip(.6), sum = new Float32Array(SR * 1.7);
    const add = (x: Float32Array, k: number) => x.forEach((v, i) => { sum[i] += v * k; });
    add(bodyThump(SR, r), m.thump * 1.15);
    add(crunch(SR, r, 1), m.crunch);
    add(scrape(SR, r), m.scrape);
    add(debris(SR, r), m.debris);
    for (let i = 0; i < 2; i++) add(glassBurst(SR, r), 1.1);
    // crashAudio.ts: into the curve, then its own level, the surface group (outside, from the seat) and the master
    let peak = 0;
    for (const v of sum) peak = Math.max(peak, Math.abs(curve[Math.round((Math.min(1, Math.max(-1, v * .7)) + 1) / 2 * 2048)]) * Math.max(1.6 * 1.2, 1.25 * 1.4) * .85);
    expect(peak).toBeLessThan(.95);
    expect(peak).toBeGreaterThan(.5);
  });

  it('every sample comes to an end, whatever the dice say', () => {
    for (let seed = 100; seed < 160; seed++) for (const make of Object.values(KINDS)) expect(make(8000, mulberry32(seed)).length).toBeGreaterThan(100);
  }, 20000);

  /** Share of the energy between `a` and `b` (Hz) in the first `long` seconds. */
  const share = (x: Float32Array, a: number, b: number, long: number) => {
    const n = Math.floor(long * SR), band = (hz: number) => { const k = 1 - Math.exp(-2 * Math.PI * hz / SR); let y = 0, z = 0; return x.subarray(0, n).map((v) => { y += (v - y) * k; z += (y - z) * k; return z; }); };
    const lo = band(a), hi = band(b);
    return (rms(hi.map((v, i) => v - lo[i])) / rms(x, 0, n)) ** 2;
  };

  it('wood cracks instead of going plop', () => {
    expect(mean((q) => share(woodSnap(SR, q), 1000, 8000, .03))).toBeGreaterThan(.2);
    expect(mean((q) => bright(woodSnap(SR, q)))).toBeGreaterThan(2 * mean((q) => bright(bodyThump(SR, q))));
    expect(mean((q) => bright(postSnap(SR, q)))).toBeLessThan(mean((q) => bright(woodSnap(SR, q))));
    // over within a quarter of a second, but the boards clatter on; iron rings
    expect(mean((q) => lasts(woodSnap(SR, q)))).toBeLessThan(.4);
    expect(mean((q) => lasts(woodClatter(SR, q)))).toBeGreaterThan(.5);
    expect(mean((q) => lasts(ironClang(SR, q)))).toBeGreaterThan(.3);
  });

  it('the exhaust bangs: sharp, short, in the low middle, never twice the same', () => {
    const big = (q: () => number) => pop(SR, q, 1), small = (q: () => number) => pop(SR, q, .1);
    // full force within three thousandths of a second
    for (const seed of SEEDS) { const x = big(mulberry32(seed)); expect(Math.max(...x.subarray(0, .003 * SR).map(Math.abs))).toBeGreaterThan(.6); }
    expect(mean((q) => share(big(q), 80, 600, .1))).toBeGreaterThan(.3);
    expect(mean((q) => share(big(q), 1000, 6000, .006))).toBeGreaterThan(.1);
    expect(mean((q) => lasts(big(q)))).toBeLessThan(.2);
    expect(mean((q) => bright(small(q)))).toBeGreaterThan(mean((q) => bright(big(q))));
    expect(mean((q) => lasts(small(q)))).toBeLessThan(mean((q) => lasts(big(q))));
    const avg = (i: number, lag: boolean) => mean((q) => popMix(i, lag, q).level);
    expect(avg(1.2, false)).toBeGreaterThan(1.2 * avg(.5, false));
    expect(avg(.7, true)).toBeLessThan(.6 * avg(.7, false));
    const r2 = mulberry32(3), many = Array.from({ length: 40 }, () => popMix(1, false, r2));
    expect(new Set(many.map((m) => m.after.length)).size).toBeGreaterThan(2);
    expect(new Set(many.map((m) => m.level.toFixed(3))).size).toBeGreaterThan(30);
    for (const m of many) for (const [, level] of m.after) expect(level).toBeLessThan(.6);
  });

  it('a faster hit on a fence is louder and brighter, more panels are no louder', () => {
    const slow = fenceMix('picket', 15, 0), fast = fenceMix('picket', 90, 0);
    expect(fast.snap).toBeGreaterThan(1.4 * slow.snap);
    expect(fast.bright).toBeGreaterThan(2 * slow.bright);
    for (let n = 1; n < 8; n++) expect(fenceMix('tall', 90, n).snap).toBeLessThan(.7 * fenceMix('tall', 90, 0).snap);
    expect(fenceMix('logs', 50, 0).post).toBe(0);
    expect(fenceMix('gate', 50, 0).post).toBeGreaterThan(fenceMix('snow', 50, 0).post);
  });

  it('rattles only a bent car on rough ground, and never wildly', () => {
    expect(rattle(0, 3).rate).toBe(0);
    expect(rattle(1, 0).rate).toBe(0);
    expect(rattle(.8, .8).rate).toBeGreaterThan(rattle(.2, .8).rate);
    let total = 0;
    for (let i = 0; i < 100; i++) total = wear(total, .3);
    expect(total).toBeLessThanOrEqual(1);
    expect(rattle(total, 99).rate).toBeLessThanOrEqual(7);
    expect(rattle(total, 99).level).toBeLessThanOrEqual(1);
    expect(draught([])).toBe(0);
    expect(draught(['windscreen'])).toBeGreaterThan(draught(['rear']));
    expect(draught(['doorLeft'])).toBeGreaterThan(draught(['quarterLeft']));
    expect(draught(['doorLeft', 'doorRight', 'rear', 'quarterLeft', 'quarterRight'])).toBe(1);
  });
});
