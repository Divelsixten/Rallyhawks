import { describe, expect, it } from 'vitest';
import { LONG, ROCK, Slabs } from '../src/world/slabs';

const strip = () => new Slabs([5514, 5688]);
const dt = 1 / 120;

describe('the old concrete strip', () => {
  it('is the same for every player and leaves no loose slab at its ends', () => {
    expect(strip().all).toEqual(strip().all);
    const slabs = strip(), loose = slabs.all.filter((q) => q.loose);
    expect(loose.length).toBeGreaterThan(5);
    for (const q of loose) expect(Math.min(q.s - slabs.from, slabs.to - q.s)).toBeGreaterThan(LONG);
  });

  it('a loose slab rocks under a wheel, throws up the car behind and comes back to rest', () => {
    const slabs = strip(), q = slabs.all.find((a) => a.loose && a.loose.rest > 0)!, near = q.s - LONG / 2 + .05;
    expect(slabs.hop(near, q.l, .2, 25)).toBe(0); // nothing to climb yet
    for (let i = 0; i < 24; i++) { slabs.press(q.s + 2.5, q.l, 6000); slabs.step(dt); }
    expect(q.pitch).toBeCloseTo(-ROCK.most, 3);
    expect(slabs.hop(near, q.l, .2, 25)).toBeGreaterThan(1.5);
    expect(slabs.hop(near + .3, q.l, .2, 25)).toBe(0); // only once, on the way in
    for (let i = 0; i < 120 * 8; i++) slabs.step(dt);
    expect(q.pitch).toBe(q.loose!.rest);
  });

  it('a fixed slab does not move', () => {
    const slabs = strip(), q = slabs.all.find((a) => !a.loose)!, { pitch } = q;
    for (let i = 0; i < 60; i++) { slabs.press(q.s + 2.5, q.l, 6000); slabs.step(dt); }
    expect(q.pitch).toBe(pitch);
  });
});
