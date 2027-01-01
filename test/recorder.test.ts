import { describe, expect, it } from 'vitest';
import { summarise, type Note } from '../src/hud/recorder';

// t ms x y z kmh | physics car world mirror picture rest | gpu calls ktris heap programs textures scale
const WIDE = 19;
function drive(frames: number, ms: (i: number) => number, change: (row: number[], i: number) => void = () => {}) {
  const rows = new Float32Array(frames * WIDE);
  for (let i = 0, t = 0; i < frames; i++) {
    const row = [t, ms(i), i, 0, -i, 90, 1, 1, 2, 1, 3, .5, 8, 300, 900, 200, 50, 80, 1];
    change(row, i);
    rows.set(row, i * WIDE);
    t += ms(i);
  }
  return rows;
}

describe('stutter recorder', () => {
  it('finds a long frame, where it was and what it was spent on', () => {
    const at60 = drive(200, (i) => i === 120 ? 50 : 16.7, (r, i) => { if (i === 120) r[8] = 34; });
    const s = summarise(at60, 200, [[120 * 16.7 + 5, 'impact'] as Note]);
    expect(s.stutters).toHaveLength(1);
    expect(s.stutters[0]).toMatchObject({ x: 120, z: -120, cause: 'world', near: ['impact'] });
    expect(s.fps).toBeGreaterThan(58);
    expect(s.slowest1).toBeGreaterThan(30);
  });

  it('blames the graphics card when our own work was short, and names shaders and memory', () => {
    const s = summarise(drive(200, (i) => i === 60 || i === 120 ? 60 : 16.7, (r, i) => { if (i > 60) r[16] = 51; if (i > 120) r[15] = 150; }), 200, []);
    expect(s.stutters.map((e) => e.cause).sort()).toEqual(['graphics card or browser, memory clean-up', 'graphics card or browser, new shader']);
  });

  it('does not call a slow stretch a stutter, nor another tab', () => {
    expect(summarise(drive(300, (i) => i < 100 ? 16.7 : 30), 300, []).stutters.length).toBeLessThan(17);
    expect(summarise(drive(200, (i) => i === 120 ? 4000 : 16.7), 200, [[120 * 16.7 + 20, 'hidden']]).stutters).toEqual([]);
  });
});
