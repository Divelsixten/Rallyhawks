import { describe, expect, it } from 'vitest';
import { findPastures, GALLOP, GRAZE, Herd, type Way } from '../src/world/herd';

const R = 500, way: Way = { length: 2 * Math.PI * R, at: (s) => { const a = s / R; return { x: R * Math.cos(a), z: R * Math.sin(a), tx: -Math.sin(a), tz: Math.cos(a) }; } };
const open = () => true, unseen = () => false;
const car = (s: number, speed: number) => { const p = way.at(s); return { x: p.x, z: p.z, s, speed }; };

describe('the herd', () => {
  it('finds no pasture where nothing is open', () => {
    expect(findPastures(way, () => false)).toEqual({ near: [], far: [] });
    expect(findPastures(way, open).near.length).toBeGreaterThan(4);
  });

  it('takes fright, gallops beside the car and calms down in the steppe', () => {
    const near = [{ s: 400, side: 1 as const, off: 23, run: 300 }], herd = new Herd(way, open, { near, far: [] }, 9, 4, 1), v = 15, dt = 1 / 60;
    let s = 100, beside = 0, closest = Infinity, apart = Infinity, step = 0;
    herd.update(dt, car(s, v), unseen);
    const first = herd.horses.map((h) => ({ ...h }));
    expect(herd.horses.every((h) => h.gait === GRAZE && h.speed === 0)).toBe(true);
    for (let t = 0; t < 75; t += dt) {
      s += v * dt;
      const c = car(s, v), old = herd.horses.map((h) => [h.x, h.z]);
      herd.update(dt, c, () => true);
      let some = 0;
      herd.horses.forEach((h, i) => {
        const d = Math.hypot(h.x - c.x, h.z - c.z);
        closest = Math.min(closest, d);
        step = Math.max(step, Math.hypot(h.x - old[i][0], h.z - old[i][1]));
        if (d < 45 && h.gait > GALLOP - .3) some++;
        for (const o of herd.horses) if (o !== h) apart = Math.min(apart, Math.hypot(h.x - o.x, h.z - o.z));
      });
      if (some > 5) beside += dt;
    }
    expect(first.length).toBe(9);
    expect(beside).toBeGreaterThan(9);
    expect(closest).toBeGreaterThan(8);
    expect(apart).toBeGreaterThan(.8);
    expect(step).toBeLessThan(17.5 * dt); // nobody jumps
    expect(herd.mood).toBe('graze');
    expect(herd.horses.every((h) => h.speed < .1)).toBe(true);
  });

  it('stands somewhere else on every lap, by the road on one in three, and moves only when nobody sees it', () => {
    const herd = new Herd(way, open, findPastures(way, open), 9, 7), L = way.length, LAPS = 600;
    let beside = 0, passed = 0;
    for (let lap = 0; lap < LAPS; lap++) {
      // nobody looks away before 300 m of the lap are driven
      for (let s = 2; s < L; s += 50) {
        const before = herd.moves;
        herd.update(.1, car(s, 0), () => s < 300 && lap > 0);
        if (s < 300 && lap > 0) expect(herd.moves).toBe(before);
      }
      expect(herd.moves).toBe(lap + 1);
      const p = herd['place']!;
      if (p.run) beside++;
      if (p.s > 300) passed++;
    }
    expect(passed).toBe(LAPS);
    expect(beside / LAPS).toBeGreaterThan(.27);
    expect(beside / LAPS).toBeLessThan(.4);
  });

  it('does not move when the car turns round at the line', () => {
    const herd = new Herd(way, open, findPastures(way, open), 9, 3);
    for (const s of [5, way.length - 5, 5, way.length - 5, 5, 400, 900]) herd.update(.1, car(s, 20), unseen);
    expect(herd.moves).toBe(1);
  });
});
