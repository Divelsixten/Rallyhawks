import { describe, expect, it } from 'vitest';
import { cracked } from '../src/car/rearMirrors';
import { mulberry32 } from '../src/world/relief';

describe('a broken mirror', () => {
  const wide = .121, high = .0315, cols = 192, rows = 50;
  /** Pieces: pixels side by side that have tipped the same way. */
  const pieces = (px: Uint8Array) => {
    const count = new Map<string, number>();
    for (let i = 0; i < cols * rows; i++) { const k = `${px[i * 4]},${px[i * 4 + 1]}`; count.set(k, (count.get(k) ?? 0) + 1); }
    return [...count.values()].sort((a, b) => b - a);
  };
  it('falls into a few large pieces, most of which stay in the frame', () => {
    for (let seed = 1; seed < 30; seed++) {
      const px = cracked(wide, high, cols, rows, mulberry32(seed)), all = pieces(px), gone = px.filter((_, i) => i % 4 === 3).reduce((a, v) => a + (v ? 1 : 0), 0) / (cols * rows);
      expect(all.length).toBeGreaterThan(5);
      expect(all.length).toBeLessThan(40);
      // two thirds of the glass are in pieces larger than 2 cm²
      const big = 2 / (wide * high * 4e4) * cols * rows;
      expect(all.filter((n) => n > big).reduce((a, n) => a + n, 0) / (cols * rows)).toBeGreaterThan(.6);
      expect(gone).toBeLessThan(.5);
    }
  });
  it('has cracks where one piece meets the next', () => {
    const px = cracked(wide, high, cols, rows, mulberry32(4), [0, 0]), y = 10;
    for (let x = 1; x < cols; x++) {
      const i = (y * cols + x) * 4;
      if (px[i] !== px[i - 4]) expect(Math.min(px[i + 2], px[i - 2])).toBeLessThan(130);
    }
  });
});
