import { describe, expect, it } from 'vitest';
import { pixelRatio, QUALITY } from '../src/look/quality';
import { AUTO_DEFAULTS, AutoQuality, LADDER, initialRung, remember, remembered, type Rung } from '../src/look/autoQuality';

/** Feed `seconds` of frames of `dt` ms (GPU `gpu` ms); returns every switch made. */
function run(a: AutoQuality, seconds: number, dt: number | ((a: AutoQuality) => number), gpu = 0): Rung[] {
  const out: Rung[] = [];
  for (let t = 0; t < seconds * 1000;) {
    const d = typeof dt === 'number' ? dt : dt(a);
    t += d;
    const r = a.frame(d, gpu);
    if (r !== null) out.push(r);
  }
  return out;
}
/** Frames that get shorter with fewer pixels: `ms` at full scale. */
const pixels = (ms: number) => (a: AutoQuality) => ms * (.3 + .7 * a.current.scale ** 2);
const names = (rs: Rung[]) => rs.map((r) => `${r.tier}@${r.scale}`);

describe('auto quality', () => {
  it('guesses from the GPU and the screen', () => {
    expect(initialRung('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU, OpenGL 4.5)', 1920 * 1080)).toBe(0);
    expect(initialRung('ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU, OpenGL 4.5)', 3840 * 1600)).toBe(1);
    expect(initialRung('ANGLE (Intel, Mesa Intel(R) Graphics, OpenGL ES 3.2)', 1920 * 1080)).toBe(2);
    expect(initialRung('ANGLE (Intel, Mesa Intel(R) Graphics, OpenGL ES 3.2)', 3840 * 1600)).toBe(4);
    expect(initialRung('ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)', 2205 * 1434)).toBe(1);
    expect(initialRung('webgpu apple metal-3', 2205 * 1434)).toBe(1);
    expect(initialRung('Apple GPU', 1920 * 1080)).toBe(2);
    expect(initialRung('Google SwiftShader', 1920 * 1080)).toBe(LADDER.length - 1);
    expect(initialRung('webgl2', 1920 * 1080)).toBe(1);
  });

  it('stays put at 60 fps and is settled after two clean windows', () => {
    const a = new AutoQuality(0);
    expect(a.settled).toBe(false);
    expect(run(a, 1.9, 16.67, 9)).toEqual([]);
    expect(a.settled).toBe(false);
    expect(run(a, 1, 16.67, 9)).toEqual([]);
    expect(a.settled).toBe(true);
    a.play();
    expect(run(a, 60, 16.67, 9)).toEqual([]);
  });

  it('ignores a jittery frame clock at a steady 60 fps (Firefox)', () => {
    const a = new AutoQuality(2);
    let i = 0;
    expect(run(a, 4, () => (i++ % 2 ? 21 : 12.4), 0)).toEqual([]);
    expect(a.settled).toBe(true);
  });

  it('walks the ladder while settling, behind the curtain', () => {
    const a = new AutoQuality(0);
    // 33 ms on the top two rungs, 60 fps from the third
    const sw = run(a, 8, (q) => (q.rung < 2 ? 33 : 16.67));
    expect(names(sw)).toEqual(['medium@1', 'low@1']);
    expect(a.settled).toBe(true);
    expect(a.rung).toBe(2);
  });

  it('steps down from a rung that only just holds', () => {
    const a = new AutoQuality(1);
    // a frame in five misses (~20% of the time): not bad, not clean
    let i = 0;
    const sw = run(a, 6, (q) => (q.rung === 1 && i++ % 5 === 0 ? 25 : 16.67));
    expect(names(sw)).toEqual(['low@1']);
    expect(a.settled).toBe(true);
  });

  it('steps down from a rung without GPU headroom, even when frames hold', () => {
    const a = new AutoQuality(1);
    // vsync-locked at 60 but the GPU at 15 ms of 16.7: driving will cost more than the start line
    const sw = run(a, 2.5, 16.67, 15);
    expect(names(sw)).toEqual(['low@1']);
    const b = new AutoQuality(1);
    expect(run(b, 6, 16.67, 9)).toEqual([]);
    expect(b.settled).toBe(true);
  });

  it('climbs while settling as long as the GPU has power to spare', () => {
    const a = new AutoQuality(2);
    expect(names(run(a, 8, 16.67, 5))).toEqual(['medium@1', 'high@1']);
    expect(a.settled).toBe(true);
    // the better rung fails: back down for good
    const b = new AutoQuality(2);
    expect(names(run(b, 12, (q) => (q.rung < 2 ? 33 : 16.67), 5))).toEqual(['medium@1', 'low@1']);
    expect(b.settled).toBe(true);
    // no GPU timer: nobody knows, so it stays
    const c = new AutoQuality(2);
    expect(run(c, 8, 16.67, 0)).toEqual([]);
  });

  it('steps down at 3 fps, but not for a single long frame', () => {
    const a = new AutoQuality(1);
    expect(names(run(a, 20, (q) => (q.rung < 3 ? 333 : 16.67)))).toEqual(['low@1', 'low@0.85']);
    const b = new AutoQuality(1);
    let i = 0;
    expect(run(b, 8, () => (i++ % 60 === 30 ? 400 : 16.67))).toEqual([]);
  });

  it('keeps its pixels when the CPU is what the frame waits for', () => {
    const a = new AutoQuality(1);
    expect(names(run(a, 8, 54, 28))).toEqual(['low@1', 'minimal@1']); // a lower tier helps the CPU too, a smaller picture does not
    expect(a.settled).toBe(true);
    a.play();
    expect(run(a, 30, 54, 28)).toEqual([]);
    expect(names(run(a, 9, 54, 50))).toEqual(['minimal@0.85']); // now it is the GPU
  });

  it('is not settled while it is still stepping', () => {
    const a = new AutoQuality(0);
    run(a, 2, 33);
    expect(a.rung).toBe(1);
    expect(a.settled).toBe(false);
  });

  it('only moves the render scale once playing, on sustained misses', () => {
    const a = new AutoQuality(1);
    run(a, 3, 16.67);
    a.play();
    run(a, 5, 16.67);
    // a 1.5 s heavy patch: no change, wherever the windows fall
    expect(run(a, 1.5, 25)).toEqual([]);
    expect(run(a, 6, 16.67)).toEqual([]);
    // sustained: the scale steps, the tier stays
    const sw = run(a, 7, 25);
    expect(names(sw)).toEqual(['medium@0.85']);
    expect(a.current).toEqual({ tier: 'medium', scale: 0.85 });
    // and on down to the smallest scale, never another tier
    const more = run(a, 60, pixels(60));
    expect(names(more)).toEqual(['medium@0.7', 'medium@0.55']);
    expect(run(a, 30, pixels(60))).toEqual([]);
  });

  it('steps the scale back up only with GPU headroom and never into a scale that failed', () => {
    const a = new AutoQuality(4); // low@70%
    run(a, 2, 16.67);
    a.play();
    expect(names(run(a, 40, 16.67, 4))).toEqual(['low@0.85']);
    expect(names(run(a, 40, 16.67, 4))).toEqual(['low@1']);
    // the tier never steps up in play
    expect(run(a, 120, 16.67, 4)).toEqual([]);
    const b = new AutoQuality(2);
    run(b, 2, 16.67);
    b.play();
    run(b, 10, 30); // 100% fails in play
    expect(b.current.scale).toBe(0.85);
    expect(run(b, 120, 16.67, 4)).toEqual([]); // never retries 100%
  });

  it('gives the picture its pixels back where fewer of them are no help (no GPU timer)', () => {
    const a = new AutoQuality(5, AUTO_DEFAULTS, 'minimal', QUALITY.minimal.least);
    expect(names(run(a, 120, 70))).toEqual(['minimal@0.85', 'minimal@0.7', 'minimal@1']);
    // and it does not try again
    expect(run(a, 300, 70)).toEqual([]);
    expect(a.found.vain).toBe(true);
    // the same while settling: on to the next tier, with all its pixels
    const b = new AutoQuality(2);
    run(b, 20, 70);
    expect(b.settled).toBe(true);
    expect(b.current).toEqual({ tier: 'minimal', scale: 1 });
    // where the pixels do cost, the smaller scale stays
    const c = new AutoQuality(5, AUTO_DEFAULTS, 'low', QUALITY.low.least);
    expect(names(run(c, 60, pixels(50)))).toEqual(['low@0.85', 'low@0.7', 'low@0.55']);
  });

  it('tries a better scale after a long clean run (no GPU timer), but not for ever', () => {
    const a = new AutoQuality(4);
    run(a, 2, 16.67);
    a.play();
    expect(run(a, 50, 16.67)).toEqual([]);
    expect(names(run(a, 20, 16.67))).toEqual(['low@0.85']);
    const b = new AutoQuality(4);
    run(b, 2, 16.67);
    b.play();
    const sw = run(b, 1200, (q) => (q.current.scale > .7 ? 24 : 16.67));
    expect(names(sw)).toEqual(['low@0.85', 'low@0.7', 'low@0.85', 'low@0.7']);
  });

  it('starts where the last visit ended, and not with a broken or old note', () => {
    const kept = new Map<string, string>(), had = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => kept.set(k, v) } });
    try {
      expect(remembered('me')).toBeNull();
      remember('me', { rung: 6, scale: 1, vain: true });
      const a = new AutoQuality(0).resume(remembered('me')!);
      expect([a.settled, a.playing, a.current]).toEqual([true, true, { tier: 'minimal', scale: 1 }]);
      expect(run(a, 60, 70)).toEqual([]);
      const [key, value] = [...kept][0];
      kept.set(key, value.replace(/"at":\d+/, '"at":1'));
      expect(remembered('me')).toBeNull();
      for (const bad of ['', 'null', '[]', '{"me":{"rung":99,"scale":1,"at":9e15}}', '{"me":{"rung":1,"scale":7,"at":9e15}}']) {
        kept.set(key, bad);
        expect(remembered('me')).toBeNull();
      }
    } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: had }); }
  });

  it('a tier chosen by hand stays, and only gets coarser where the computer is too slow', () => {
    const a = new AutoQuality(0, AUTO_DEFAULTS, 'low', QUALITY.low.least);
    expect(a.settled).toBe(true);
    expect(a.current).toEqual({ tier: 'low', scale: 1 });
    expect(names(run(a, 60, pixels(70)))).toEqual(['low@0.85', 'low@0.7', 'low@0.55']);
    const b = new AutoQuality(5, AUTO_DEFAULTS, 'high', QUALITY.high.least);
    expect(run(b, 60, 60)).toEqual([]);
    expect(b.current).toEqual({ tier: 'high', scale: 1 });
  });

  it('goes down to the tier for old computers, and straight to it where the pixels are not to blame', () => {
    const a = new AutoQuality(2);
    run(a, 20, 60);
    expect(a.current.tier).toBe('minimal');
    const b = new AutoQuality(2);
    expect(names(run(b, 2, 45, 8))).toEqual(['minimal@1']);
    expect(initialRung('ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11 vs_5_0 ps_5_0, D3D11)', 1366 * 768)).toBe(4);
    expect(initialRung('ANGLE (Intel, Intel(R) UHD Graphics 620 (0x00003EA0) Direct3D11 vs_5_0 ps_5_0, D3D11)', 1920 * 1080)).toBe(2);
  });

  it('draws fewer pixels the lower the tier that was chosen', () => {
    expect(['high', 'medium', 'low', 'minimal'].map((t) => pixelRatio(t, false, 2))).toEqual([2, 1.5, 1.25, 1]);
    expect(['high', 'medium', 'low', 'minimal'].map((t) => pixelRatio(t, true, 2))).toEqual([2, 2, 1.25, 1]);
    expect([pixelRatio(null, false, 2), pixelRatio(null, true, 2), pixelRatio('high', true, 1)]).toEqual([1.5, 2, 1]);
  });
});
