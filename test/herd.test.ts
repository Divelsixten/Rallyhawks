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

  it('moves on only when nobody sees it', () => {
    const herd = new Herd(way, open, findPastures(way, open), 9, 7);
    herd.update(.1, car(0, 20), unseen);
    const there = herd.centre, across = car(Math.atan2(-there.z, -there.x) * R, 20);
    for (let i = 0; i < 100; i++) herd.update(.1, across, () => true);
    expect(herd.moves).toBe(1);
    for (let i = 0; i < 20; i++) herd.update(.1, across, unseen);
    expect(herd.moves).toBe(2);
  });
});
