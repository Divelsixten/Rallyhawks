import { describe, expect, it } from 'vitest';
import { BLADES, COLS, Film, polar, ROWS, spot, Wipers } from '../src/car/wipers';

const none = { dust: 0, mud: 0, wet: 0, wash: 0 }, mean = (a: Float32Array, k: number, c0: number, c1: number, r0 = 8, r1 = 50) => {
  let s = 0, n = 0;
  for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++, n++) s += a[k * COLS * ROWS + r * COLS + c];
  return s / n;
};
const run = (w: Wipers, seconds: number, glass: { dust: number; mud: number; wet: number; grass: number }, arrival = none, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) w.step(dt, glass, arrival, .05); };
const stroke = (f: Film, g: { dust: number; mud: number; wet: number; grass: number }, n = 1) => {
  for (let i = 0; i < n; i++) for (const k of [0, 1] as const) { f.sweep(k, 0, BLADES[k].swing, g); f.turn(k, BLADES[k].swing, 1); f.sweep(k, BLADES[k].swing, 0, g); f.turn(k, 0, -1); }
};

describe('windscreen wipers', () => {
  it('rest when there is no glass left to wipe', () => {
    const w = new Wipers(), g = { dust: .6, mud: .5, wet: .6, grass: 0 };
    w.mode = 'fast';
    run(w, 1.3, g);
    w.bare = true;
    run(w, 2, g);
    expect([w.moving, w.swing, w.jet]).toEqual([false, 0, 0]);
    w.repair();
    run(w, .5, g);
    expect(w.moving).toBe(true);
  });

  it('know where each blade lies', () => {
    for (const b of BLADES) for (const s of [0, .4, b.swing]) for (const r of [b.from, .4, b.to]) {
      const p = spot(b, s, r), back = polar(b, p.u, p.v);
      expect(back.swing).toBeCloseTo(s, 6);
      expect(back.far).toBeCloseTo(r, 6);
      // never off the glass
      expect(p.v).toBeLessThan(.64);
      expect(Math.abs(p.u)).toBeLessThan(.68);
    }
    // the driver looks out at the left
    const eye = polar(BLADES[0], -.35, .25);
    expect(eye.swing).toBeGreaterThan(0);
    expect(eye.swing).toBeLessThan(BLADES[0].swing);
    expect(eye.far).toBeGreaterThan(BLADES[0].from);
  });

  it('smear damp mud, scrape dry mud only partly, and clean with water', () => {
    const after = (wet: number, n: number) => { const f = new Film(); stroke(f, { dust: .5, mud: .6, wet, grass: 0 }, n); return { mud: mean(f.mud, 0, 20, 70), smear: mean(f.smear, 0, 20, 70), dust: mean(f.dust, 0, 20, 70) }; };
    const dry = after(0, 1), damp = after(.15, 1), wet = after(1, 1);
    expect(dry.mud).toBeGreaterThan(.2);
    expect(damp.mud).toBeLessThan(dry.mud);
    expect(damp.smear).toBeGreaterThan(dry.smear * 2);
    expect(damp.smear).toBeGreaterThan(.12);
    expect(wet.mud).toBeLessThan(.06);
    expect(wet.smear).toBeLessThan(damp.smear);
    // with fresh water on the glass the film goes as well
    const f = new Film(), g = { dust: .5, mud: .6, wet: 1, grass: 0 };
    for (let i = 0; i < 4; i++) { stroke(f, g); f.wet.fill(.7); }
    expect(mean(f.smear, 0, 20, 70)).toBeLessThan(.07);
    expect(dry.dust).toBeLessThan(.15);
  });

  it('heap the mud up where they turn and beyond their tips, and leave the rest of the glass alone', () => {
    const f = new Film(), g = { dust: .3, mud: .6, wet: .3, grass: 0 };
    stroke(f, g);
    const turn = Math.round(Film.column(BLADES[0], BLADES[0].swing));
    expect(mean(f.mud, 0, turn + 1, turn + 3)).toBeGreaterThan(1);
    expect(mean(f.mud, 0, 20, 80, ROWS - 3, ROWS - 1)).toBeGreaterThan(.65);
    expect(f.mud[0]).toBeCloseTo(.6, 5);
    for (const a of [f.mud, f.dust, f.wet, f.smear]) for (const v of a) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(2); }
  });

  it('wipe the same whether frames are long or short', () => {
    const g = { dust: .6, mud: .5, wet: .3, grass: 0 }, [a, b] = [1 / 144, 1 / 12].map((dt) => { const w = new Wipers(); w.mode = 'slow'; run(w, 1.3, g, none, dt); return w.film; });
    expect(mean(a.mud, 0, 10, 85)).toBeCloseTo(mean(b.mud, 0, 10, 85), 1);
  });

  it('rest when nothing is to be done, and work by themselves when something is', () => {
    const w = new Wipers(), clean = { dust: .1, mud: 0, wet: 0, grass: 0 };
    run(w, 5, clean);
    expect(w.swing).toBe(0);
    expect(w.film.live).toBe(false);
    let strokes = 0, jets = 0;
    w.on = { turn: (up) => { if (up) strokes++; }, washer: (on) => { if (on) jets++; } };
    const muddy = { dust: .6, mud: .5, wet: 0, grass: 0 };
    run(w, 14, muddy);
    expect(jets).toBeGreaterThanOrEqual(1);
    expect(strokes).toBeGreaterThan(2);
    const s = w.film.sight(muddy);
    expect(s.mud).toBeLessThan(.1);
    expect(s.dust).toBeLessThan(.15);
    // and home again
    run(w, 30, muddy);
    expect(w.swing).toBe(0);
    expect(w.moving).toBe(false);
  });

  it('keep the pace of a real car, pause between strokes and stop at home', () => {
    const count = (mode: 'slow' | 'fast' | 'interval') => { const w = new Wipers(); let n = 0; w.on.turn = (up) => { if (up) n++; }; w.mode = mode; run(w, 60, { dust: 0, mud: 0, wet: 1, grass: 0 }); return n; };
    expect(Math.abs(count('slow') - 45)).toBeLessThanOrEqual(1);
    expect(Math.abs(count('fast') - 65)).toBeLessThanOrEqual(1);
    expect(count('interval')).toBeGreaterThan(9);
    expect(count('interval')).toBeLessThan(15);
    const w = new Wipers();
    w.mode = 'slow';
    run(w, .5, { dust: 0, mud: 0, wet: 1, grass: 0 });
    expect(w.swing).toBeGreaterThan(.3);
    w.mode = 'off';
    run(w, 2, { dust: 0, mud: 0, wet: 1, grass: 0 });
    expect(w.swing).toBe(0);
  });

  it('let new dirt land on what they have cleaned, and water fill up again', () => {
    const w = new Wipers(), g = { dust: .5, mud: .5, wet: 1, grass: 0 };
    w.mode = 'fast';
    run(w, 5, g);
    w.mode = 'off';
    run(w, 2, g);
    const before = w.film.sight(g);
    run(w, 30, g, { dust: .02, mud: .03, wet: 0, wash: 0 });
    expect(w.film.sight(g).mud).toBeGreaterThan(before.mud + .3);
    run(w, 1, g, { dust: 0, mud: 0, wet: 3, wash: .8 });
    expect(w.film.sight(g).wet).toBeGreaterThan(.85);
  });
});
