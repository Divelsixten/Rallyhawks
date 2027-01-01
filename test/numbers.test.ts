import { DataUtils } from 'three/webgpu';
import { expect, it } from 'vitest';
import { toHalf } from '../src/world/numbers';

it('writes half floats like three, to the last bit but one', () => {
  for (const v of [0, 1, -1, .5, .04, -.45, .00013, -3e-6, 1e-9, 1000, .3333]) {
    expect(Math.abs(toHalf(v) - DataUtils.toHalfFloat(v)), String(v)).toBeLessThanOrEqual(1);
    expect(DataUtils.fromHalfFloat(toHalf(v))).toBeCloseTo(v, v > 10 ? 0 : 3);
  }
});
