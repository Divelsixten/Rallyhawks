import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Road } from '../src/sim/road';
import { CircuitClock } from '../src/game/circuit';
import { fmtDelta, fmtOdo, fmtTime, nightLevels, ringSectorPath, splitSpeedDigits } from '../src/hud/playgroundHud';

function loopRoad(): Road {
  const n = 64, r = 200;
  const p: number[] = [], half_width: number[] = [], s: number[] = [], surface: number[] = [];
  for (let i = 0; i <= n; i++) {
    const a = i === n ? 0 : (i / n) * Math.PI * 2;
    p.push(Math.cos(a) * r, 0, Math.sin(a) * r);
    half_width.push(4);
    s.push((i / n) * 2 * Math.PI * r);
    surface.push(0);
  }
  return new Road({ closed: true, p, half_width, s, surface, surfaces: ['gravel'] });
}

describe('Direction D HUD helpers & sector timing', () => {
  it('formats speed digits with dimmed leading zero count', () => {
    expect(splitSpeedDigits(0)).toEqual(['0', '0', '0', 2]);
    expect(splitSpeedDigits(7)).toEqual(['0', '0', '7', 2]);
    expect(splitSpeedDigits(84)).toEqual(['0', '8', '4', 1]);
    expect(splitSpeedDigits(168)).toEqual(['1', '6', '8', 0]);
    expect(splitSpeedDigits(-42)).toEqual(['0', '4', '2', 1]);
  });

  it('formats time, sector deltas, and 5-digit odometer', () => {
    expect(fmtTime(102.8)).toBe('1:42.8');
    expect(fmtDelta(-0.42)).toBe('-0.42');
    expect(fmtDelta(0.384)).toBe('+0.38');
    expect(fmtOdo(0)).toBe('00000');
    expect(fmtOdo(4_218_900)).toBe('04218');
  });

  it('blends Night Mode Stufe 2 glow and unlit dimming cleanly', () => {
    expect(nightLevels(0, 0)).toEqual({ glow: 0, unlit: 0 });
    expect(nightLevels(0, 0.35)).toEqual({ glow: 0, unlit: 0 });
    expect(nightLevels(1, 1)).toEqual({ glow: 1, unlit: 0 });
    expect(nightLevels(1, 0)).toEqual({ glow: 0.2, unlit: 1 });
  });

  it('generates valid SVG sector arcs and omits degenerate spans', () => {
    expect(ringSectorPath(152, 160, 116, 132, 165, 165)).toBe('');
    const d = ringSectorPath(152, 160, 116, 132, 165, 326);
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
  });

  it('computes real sector deltas on subsequent laps and resets cleanly', () => {
    const road = loopRoad();
    const clock = new CircuitClock(road);
    const vel = new Vector3(20, 0, 0);
    const driveLap = (stepDt: number) => {
      for (let i = 1; i <= 400; i++) {
        clock.step(stepDt, road.sampleAt((i / 400) * road.length).p, vel);
      }
    };
    driveLap(0.1);
    expect(clock.lap).toBe(2);
    expect(clock.sectorDelta).toBeNull(); // lap 1 only seeds reference splits

    // Drive lap 2 faster (0.09s per step -> negative delta at sector 1/2/3)
    driveLap(0.09);
    expect(clock.lap).toBe(3);
    expect(clock.sectorDelta).not.toBeNull();
    expect(clock.sectorDelta!).toBeLessThan(0);

    clock.reset(road.sampleAt(0).p);
    expect(clock.lap).toBe(1);
    expect(clock.elapsed).toBe(0);
    expect(clock.sectorDelta).toBeNull();
  });
});
