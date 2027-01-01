import { afterEach, describe, expect, it } from 'vitest';
import { Dirt, type Driven } from '../src/car/dirt';
import { FRAMES, Glass, LEFT, MOST, RainDrops, REAR, RIGHT, SCREEN, type XYZ } from '../src/car/rainDrops';
import { BLADES, polar, Wipers } from '../src/car/wipers';
import { setPuddles } from '../src/world/puddles';
import { weather } from '../src/world/weather';

/** Four flat windows that fill most of their frames. */
function glass(): Glass {
  const tri: number[] = [], sheet: number[] = [];
  FRAMES.forEach((f, s) => {
    const p = (a: number, b: number): XYZ => { const u = f.u0 + a * f.wide, v = f.v0 + b * f.high; return [0, 1, 2].map((k) => f.low[k] + u * f.right[k] + v * f.up[k]) as unknown as XYZ; };
    const [a, b, c, d] = [p(.05, .05), p(.95, .05), p(.95, .9), p(.05, .9)];
    tri.push(...a, ...b, ...c, ...a, ...c, ...d);
    sheet.push(s, s);
  });
  return new Glass(tri, sheet);
}
const still = { rain: 0, speed: 0, pull: [0, -9.8, 0] as XYZ, swing: 0 };
const run = (d: RainDrops, seconds: number, now: Partial<typeof still>, dt = 1 / 60) => { for (let t = 0; t < seconds; t += dt) d.step(dt, { ...still, ...now }); };
/** Lets one drop of this size go and says how far it came (right, up) in a second. */
const go = (s: number, r: number, now: Partial<typeof still>): [number, number] => {
  const d = new RainDrops(glass()), f = FRAMES[s], u = f.u0 + f.wide * .5, v = f.v0 + f.high * .5;
  d.add(s, u, v, r);
  run(d, 1, now);
  return d.count ? [d.u[0] - u, d.v[0] - v] : [NaN, NaN];
};

describe('rain on the windows', () => {
  it('knows its glass and where a drop lies on it', () => {
    const g = glass(), at = [0, 0, 0];
    expect(g.on(SCREEN, 0, .3)).toBe(true);
    expect(g.on(SCREEN, -.69, .3)).toBe(false);
    g.place(SCREEN, .1, .3, at, 0);
    const f = FRAMES[SCREEN];
    [0, 1, 2].forEach((k) => expect(at[k]).toBeCloseTo(f.low[k] + .1 * f.right[k] + .3 * f.up[k], 3));
    expect(g.area[LEFT]).toBeCloseTo(FRAMES[LEFT].wide * .9 * FRAMES[LEFT].high * .85, 3);
  });

  it('holds small drops, lets heavy ones run down, and leaves beads behind them', () => {
    expect(Math.hypot(...go(SCREEN, 1.2, {}))).toBeLessThan(1e-6);
    expect(go(SCREEN, 4, {})[1]).toBeLessThan(-.03);
    const d = new RainDrops(glass());
    d.add(SCREEN, 0, .5, 4.5);
    run(d, .6, {});
    expect(d.count).toBeGreaterThan(4);
    expect(Math.max(...d.r.slice(0, d.count))).toBeLessThan(4.5);
  });

  it('is pushed by the wind: up the windscreen and back along the sides, and hardly at the rear', () => {
    const [, slow] = go(SCREEN, 3.4, { speed: 5 }), [, fast] = go(SCREEN, 3.4, { speed: 24 });
    expect(slow).toBeLessThan(0);
    expect(fast).toBeGreaterThan(.02);
    for (const s of [LEFT, RIGHT]) expect(go(s, 3.4, { speed: 24 })[0]).toBeLessThan(-.02);
    expect(go(REAR, 4.4, { speed: 24 })[1]).toBeLessThan(0);
    // hard braking throws them forward, in a right-hand bend they go to the left
    expect(go(LEFT, 3.4, { pull: [9, -9.8, 0] })[0]).toBeGreaterThan(.01);
    expect(go(SCREEN, 3.6, { pull: [0, -9.8, -9] })[0]).toBeLessThan(-.01);
  });

  it('comes where the rain hits, in bounds, and dries when it is over', () => {
    const d = new RainDrops(glass()), on = (s: number) => d.sheet.slice(0, d.count).filter((q) => q === s).length;
    run(d, 3, { rain: 1, speed: 25 });
    expect(on(SCREEN)).toBeGreaterThan(20 * (on(REAR) + 1));
    run(d, 20, { rain: 1 });
    expect(on(REAR)).toBeGreaterThan(20);
    expect(d.count).toBeLessThanOrEqual(MOST);
    d.room = 300;
    d.clear();
    run(d, 10, { rain: 1 });
    expect(d.count).toBeLessThanOrEqual(300);
    run(d, 200, { speed: 20 });
    expect(d.any).toBe(false);
  });

  it('is cleared by the wipers, and is back at once', () => {
    const d = new RainDrops(glass()), b = BLADES[0], swept = () => Array.from(d.u.slice(0, d.count)).filter((u, i) => { const p = polar(b, u, d.v[i]); return d.sheet[i] === SCREEN && p.far > b.from && p.far < b.to && p.swing > .1 && p.swing < b.swing - .1; }).length;
    run(d, 4, { rain: 1 });
    const before = swept();
    for (let k = 1; k <= 20; k++) d.step(1 / 60, { ...still, rain: 1, swing: k / 20 });
    expect(swept()).toBeLessThan(before * .35);
    const after = swept();
    run(d, .7, { rain: 1, swing: 1 });
    expect(swept()).toBeGreaterThan(after + 4);
  });

  it('leaves no drop where the window is gone', () => {
    const d = new RainDrops(glass());
    run(d, 2, { rain: 1 });
    d.missing([true, false, false, false, false, false]);
    run(d, 1, { rain: 1 });
    expect(d.sheet.slice(0, d.count)).not.toContain(SCREEN);
    expect(d.sheet.slice(0, d.count)).toContain(REAR);
  });
});

describe('the car in the rain', () => {
  const car = (kmh: number, surface = 'gravel'): Driven => ({ speedKmh: kmh, wheels: [0, 1, 2, 3].map(() => ({ inContact: true, surface, soilEarth: 0, latSlipCms: 0, longSlipCms: 0, contactPoint: { x: 0, z: 0 } })) });
  const drive = (d: Dirt, seconds: number, c: Driven) => { for (let t = 0; t < seconds; t += .05) d.step(c, .05, () => 0); };
  afterEach(() => { weather.set('clear', true); setPuddles(() => 0); });

  it('is washed by it, in a storm more than in rain, from the top down', () => {
    const wash = (kind: 'clear' | 'rain' | 'storm') => { const d = new Dirt(); d.body.mud = d.body.dust = .8; weather.set(kind, true); drive(d, 40, car(0)); return d; };
    const [dry, rain, storm] = [wash('clear'), wash('rain'), wash('storm')];
    expect(dry.body.mud).toBe(.8);
    expect(dry.shower.rinse).toBe(0);
    expect(rain.body.mud).toBeLessThan(.75);
    expect(storm.body.mud).toBeLessThan(rain.body.mud);
    expect(storm.shower.rinse).toBeGreaterThan(rain.shower.rinse);
    expect(storm.glass.dust).toBeLessThan(storm.body.dust);
  });

  it('gets muddy on wet gravel instead of dusty, and dries again', () => {
    const go = (kind: 'clear' | 'rain') => { const d = new Dirt(); weather.set(kind, true); drive(d, 30, car(70)); return d; };
    const dry = go('clear'), wet = go('rain');
    expect(wet.body.mud).toBeGreaterThan(dry.body.mud + .1);
    expect(wet.body.dust).toBeLessThan(dry.body.dust);
    weather.set('clear', true);
    drive(wet, 150, car(70));
    expect(wet.shower.soak).toBe(0);
    expect(wet.body.wet).toBeLessThan(.05);
  });

  it('takes brown water from puddles', () => {
    const go = (deep: number) => { const d = new Dirt(); setPuddles(() => deep); drive(d, 3, car(60)); return d; };
    const none = go(0), pool = go(.06);
    expect(pool.body.wet).toBeGreaterThan(none.body.wet + .1);
    expect(pool.body.mud).toBeGreaterThan(none.body.mud);
  });

  it('wipes its windscreen by itself, as hard as it rains', () => {
    const w = new Wipers(), g = { dust: 0, mud: 0, wet: 0, grass: 0 }, none = { dust: 0, mud: 0, wet: 0, wash: 0 }, pace = (rain: number) => { w.rain = rain; for (let t = 0; t < 1; t += .05) w.step(.05, g, none, .05); return w.pace; };
    expect([.1, .5, 1, 0].map(pace)).toEqual(['interval', 'slow', 'fast', 'off']);
    w.mode = 'off';
    expect(pace(1)).toBe('off');
  });
});
