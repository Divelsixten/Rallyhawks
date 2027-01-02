import { expect, it } from 'vitest';
import { Trodden } from '../src/world/trodden';

/** Drive wheel 0 along x, 30 m/s at 60 frames. */
const drive = (t: Trodden, from: number, to: number, z = 0, slip = 0) => {
  for (let x = from; x <= to; x += .5) { t.wheel(0, x, z, slip); t.step(1 / 60, x, z); }
};

it('leaves an unbroken track as wide as a tyre, and nothing beside it', () => {
  const t = new Trodden(() => true);
  drive(t, 0, 20);
  for (let x = .5; x < 19.5; x += .1) expect(t.flat(x, 0), `${x}`).toBe(1);
  for (const z of [-.6, .6]) expect(t.flat(10, z)).toBe(0);
  expect(t.flat(-1, 0)).toBe(0);
  expect(t.flat(21, 0)).toBe(0);
});

it('brushes the grass under the floor only a little', () => {
  const t = new Trodden(() => true);
  for (let x = 0; x < 5; x += .5) t.floor(0, x, 0);
  expect(t.flat(2, 0)).toBeCloseTo(.3, 1);
});

it('lets it rise slowly, also while nobody is there to see', () => {
  const t = new Trodden(() => true);
  drive(t, 0, 5);
  // a lap of three minutes, far away
  for (let i = 0; i < 1800; i++) t.step(.1, 500, 500);
  t.step(.1, 0, 0);
  for (let i = 0; i < 60; i++) t.step(.1, 0, 0);
  expect(t.flat(2, 0)).toBeGreaterThan(.3);
  expect(t.flat(2, 0)).toBeLessThan(.6);
  for (let i = 0; i < 2400; i++) t.step(.1, 0, 0);
  expect(t.flat(2, 0)).toBe(0);
});

it('draws no line to where a car is put, flies, or is not known to be, and none on bare road', () => {
  const t = new Trodden((x) => x > 0);
  t.wheel(0, 1, 0);
  t.wheel(0, 30, 0);
  t.wheel(0, 30.5, 0);
  t.lift(0);
  t.wheel(0, 32.5, 0);
  t.wheel(0, Infinity, Infinity);
  t.wheel(0, 34, 0);
  for (const x of [2, 15, 31.5, 33.3]) expect(t.flat(x, 0), `${x}`).toBe(0);
  const road = new Trodden(() => false);
  drive(road, 0, 20);
  expect(road.pieces.size).toBe(0);
});

it('tears the grass out where a wheel spins, not where it rolls', () => {
  const torn = (slip: number) => { const t = new Trodden(() => true); drive(t, 0, 4, 0, slip); return Math.max(...[...t.pieces.values()].map((p) => p.texels.reduce((a, v, k) => k % 4 === 3 ? Math.max(a, v) : a, 0))); };
  expect(torn(.5)).toBe(0);
  expect(torn(9)).toBeGreaterThan(150);
});
