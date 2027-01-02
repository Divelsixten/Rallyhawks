import { describe, expect, it } from 'vitest';
import { blowerLoop, BLOWER_RPM, engineLoop, loopSize, V4, V8 } from '../src/audio/engineSim';
import { blowerSound, MADE, PLAIN, voiceOf } from '../src/audio/madeEngine';
import { MAKERS } from '../src/audio/makers';
import { mulberry32 } from '../src/world/numbers';
import falcon from '../public/data/cars/falcon.json';
import fulvia from '../public/data/cars/fulvia.json';
import tuning from '../public/data/cars_tuning.json';

const RATE = 24000, rms = (x: ArrayLike<number>) => Math.sqrt(Array.from(x).reduce((s, v) => s + v * v, 0) / x.length);
/** How much of a loop beats `order` times a turn of the crank. */
const beat = (x: Float32Array, cycles: number, order: number) => {
  let c = 0, s = 0;
  const w = 2 * Math.PI * order * cycles * 2 / x.length;
  x.forEach((v, i) => { c += v * Math.cos(w * i); s += v * Math.sin(w * i); });
  return 2 * Math.hypot(c, s) / x.length;
};
const made = { V8: { b: V8, fires: 4 }, V4: { b: V4, fires: 2 } };
const play = (b: typeof V8, rpm: number, pull = true) => ({ x: engineLoop(b, rpm, pull, RATE, mulberry32(351)), cycles: loopSize(rpm, RATE).cycles });

describe('engines that are worked out', () => {
  it('a loop holds whole cycles at very nearly the speed asked for', () => {
    for (const rpm of [850, 2900, 7600]) expect(Math.abs(loopSize(rpm, 48000).rpm / rpm - 1)).toBeLessThan(.002);
  });

  for (const [name, { b, fires }] of Object.entries(made)) {
    it(`${name}: sound at every speed, evenly loud, no step where it starts over`, () => {
      for (const [speeds, pull] of [[b.on, true], [b.off, false]] as const) for (const rpm of speeds) {
        const { x } = play(b, rpm, pull), steps = Array.from(x, (v, i) => Math.abs(v - x[(i + x.length - 1) % x.length]));
        expect(x.every(Number.isFinite)).toBe(true);
        expect(rms(x)).toBeGreaterThan(.04);
        expect(Math.max(...Array.from(x, Math.abs))).toBeLessThan(.9);
        expect(steps[0]).toBeLessThanOrEqual(Math.max(...steps.slice(1)) * 1.05);
      }
    });
    it(`${name}: the beat of its firing stands out, and grows louder with the revs`, () => {
      const { x, cycles } = play(b, b.on[5]), near = [.5, 1, 2, 3, 4, 5, 6, 8].map((k) => beat(x, cycles, k));
      expect(beat(x, cycles, fires)).toBeGreaterThan(rms(near) * .6);
      expect(rms(play(b, b.on[6]).x)).toBeGreaterThan(rms(play(b, b.on[2]).x) * 1.1);
      expect(rms(play(b, b.off[2], false).x)).toBeLessThan(rms(play(b, b.on[4]).x) * .6);
    });
  }

  it('only the crossed crank burbles: each bank of the V8 fires unevenly', () => {
    const odd = (b: typeof V8, fires: number) => { const { x, cycles } = play(b, 2900); return rms([1.5, 2.5, 3, 3.5].map((k) => beat(x, cycles, k * fires / 4))) / beat(x, cycles, fires); };
    expect(odd(V8, 4)).toBeGreaterThan(odd({ ...V8, fires: [0, 180, 360, 540, 90, 270, 450, 630], uneven: 0 }, 4) * 1.5);
  });

  it('keeps its voice from day to day, and falcon and fulvia have their own', () => {
    expect(play(V4, 3700).x).toEqual(play(V4, 3700).x);
    for (const [car, data] of Object.entries({ falcon, fulvia })) {
      const m = MADE[car], max = tuning.cars[car as 'falcon' | 'fulvia'].engine.max_rpm;
      expect(data).not.toHaveProperty('sounds_like');
      expect(Math.abs(m.build.on[6] / max - 1)).toBeLessThan(.05);
      for (const kind of [...m.build.on, ...m.build.off.map((r) => `${r}off`)]) expect(MAKERS[m.set]).toHaveProperty(String(kind));
    }
    expect(voiceOf('falcon').loud).toBeGreaterThan(voiceOf('fulvia').loud);
    expect(voiceOf('vaz2108')).toBe(PLAIN);
  });
});

describe('the blower', () => {
  it('howls between the beats of the engine, under load and with the revs', () => {
    const x = blowerLoop(RATE, mulberry32(671)), turns = x.length / RATE * BLOWER_RPM / 60, at = (order: number) => beat(x, turns / 2, order);
    expect(at(8.7)).toBeGreaterThan(at(8) * 10);
    expect(at(8.7)).toBeGreaterThan(at(4) * 10);
    expect(Math.abs(x[0] - x[x.length - 1])).toBeLessThan(.3);
    const s = (rpm: number, load: number) => blowerSound(rpm, 6800, load).level;
    expect(s(6000, 1)).toBeGreaterThan(s(2000, 1) * 2);
    expect(s(6000, 1)).toBeGreaterThan(s(6000, 0) * 4);
    expect(s(0, 1)).toBe(0);
  });
});
