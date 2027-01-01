import { describe, expect, it } from 'vitest';
import { AIRS, WEATHERS, WeatherState, weatherU } from '../src/world/weather';

const run = (w: WeatherState, s: number) => { for (let i = 0; i < s * 20; i++) w.step(.05); };

describe('weather', () => {
  it('leaves everything as it was while the sky is clear', () => {
    const w = new WeatherState();
    run(w, 60);
    expect([w.air, w.wet, w.puddles, w.flash]).toEqual([AIRS.clear, 0, 0, 0]);
  });

  it('soaks the ground before the puddles fill, and dries it again more slowly', () => {
    const w = new WeatherState();
    w.set('rain');
    run(w, 15);
    expect(w.air.rain).toBeCloseTo(.55, 1);
    expect(w.wet).toBeGreaterThan(w.puddles);
    run(w, 80);
    expect(w.puddles).toBeCloseTo(.825, 2);
    w.set('clear');
    run(w, 30);
    expect(w.air.rain).toBe(0);
    expect(w.puddles).toBeGreaterThan(.5);
    run(w, 300);
    expect([w.wet, w.puddles]).toEqual([0, 0]);
  });

  it('can start in any weather as if it had always been like that', () => {
    for (const kind of WEATHERS) {
      const w = new WeatherState();
      w.set(kind, true);
      expect(w.air).toEqual(AIRS[kind]);
      const { wet, puddles } = w;
      w.step(.05);
      expect([w.wet, w.puddles]).toEqual([wet, puddles]);
      expect(weatherU.cover.value).toBe(AIRS[kind].cover);
    }
  });

  it('flashes only in a thunderstorm', () => {
    const count = (kind: 'rain' | 'storm') => { const w = new WeatherState(() => .5); let n = 0; w.onFlash = () => n++; w.set(kind, true); run(w, 120); return n; };
    expect(count('rain')).toBe(0);
    expect(count('storm')).toBeGreaterThan(5);
  });
});
