import { describe, expect, it } from 'vitest';
import { foliageAtlas } from '../src/world/foliage';
import { SHOT, TREES, VIEWS, frame, portraits, treeGeometry } from '../src/world/trees';

const covered = (data: Uint8Array) => { let n = 0; for (let k = 3; k < data.length; k += 4) if (data[k] > 127) n++; return n / (data.length / 4); };

describe('Trees', () => {
  it('get cheaper with distance and stay inside the frame of their picture', () => {
    for (const o of TREES) {
      const [near, mid, shade] = ([0, 1, 2] as const).map((d) => treeGeometry(o, d)), f = frame(o);
      const count = (g: typeof near) => g.index!.count / 3;
      expect(count(near)).toBeLessThan(3600);
      expect(count(mid)).toBeLessThan(count(near) / 2);
      expect(count(shade)).toBeLessThan(count(mid) * .7);
      const p = near.attributes.position;
      for (let i = 0; i < p.count; i++) {
        expect(p.getY(i)).toBeLessThan(f.tall);
        expect(Math.hypot(p.getX(i), p.getZ(i))).toBeLessThan(f.half * 1.15);
      }
    }
  });

  it('keep their needles in every mip level', () => {
    const levels = foliageAtlas(), full = covered(levels[0].data);
    for (const l of levels.slice(1, 7)) expect(Math.abs(covered(l.data) - full)).toBeLessThan(.06);
  });

  it('each have a picture for the distance, from every side', () => {
    const strip = portraits();
    for (let view = 0; view < VIEWS; view++) TREES.forEach((_, t) => {
      let n = 0;
      for (let y = view * SHOT.height; y < (view + 1) * SHOT.height; y++) for (let x = 0; x < SHOT.width; x++) if (strip.data[4 * (x + t * SHOT.width + y * strip.width) + 3] > 127) n++;
      expect(n / (SHOT.width * SHOT.height)).toBeGreaterThan(.02);
    });
  });
});
