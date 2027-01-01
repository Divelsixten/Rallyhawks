import { expect, it } from 'vitest';
import { inSight } from '../src/world/sight';

const eye = { x: 0, y: 2, z: 0 }, ridge = (tall: number, side = Infinity) => (x: number, z: number) => Math.abs(x - 100) < 15 && z < side ? tall : 0;

it('hides what stands behind a hill, and nothing else', () => {
  expect(inSight(() => 0, eye, 200, 0, 10, 8)).toBe(true); // open ground
  expect(inSight(ridge(20), eye, 200, 0, 10, 8)).toBe(false);
  expect(inSight(ridge(4), eye, 200, 0, 10, 8)).toBe(true); // the roof shows
  expect(inSight(ridge(20, 2), eye, 200, 0, 10, 8)).toBe(true); // one side shows
  expect(inSight(ridge(20), { ...eye, y: 60 }, 200, 0, 10, 8)).toBe(true); // in the air
  expect(inSight(() => 50, eye, 40, 0, 10, 8)).toBe(true); // close by
});
