import { describe, expect, it } from 'vitest';
import { Dirt, splashes } from '../src/car/dirt';

const drive = (d: Dirt, seconds: number, surface: string, { kmh = 80, damp = 0, slip = 150, soil = -1 } = {}) => {
  const wheels = Array.from({ length: 4 }, () => ({ inContact: true, surface, soilEarth: soil, latSlipCms: slip, longSlipCms: 0, contactPoint: { x: 0, z: 0 } }));
  for (let t = 0; t < seconds; t += 1 / 60) d.step({ wheels, speedKmh: kmh }, 1 / 60, () => damp);
};

describe('dirt on the car', () => {
  it('builds up with the metres driven, each ground its own kind', () => {
    const gravel = new Dirt(), woods = new Dirt(), meadow = new Dirt();
    let last = 0;
    for (let k = 0; k < 6; k++) { drive(gravel, 15, 'gravel'); expect(gravel.body.dust).toBeGreaterThan(last + .02); last = gravel.body.dust; }
    drive(woods, 60, 'gravel', { damp: 1, soil: .8 });
    drive(meadow, 30, 'grass');
    expect(gravel.body.mud).toBeLessThan(.05);
    expect(woods.body.mud).toBeGreaterThan(.4);
    expect(woods.body.dust).toBeLessThan(.05);
    expect(meadow.body.grass).toBeGreaterThan(.3);
    expect(gravel.body.grass).toBe(0);
  });

  it('shows on the tyres first, and a standing car stays as it is', () => {
    const d = new Dirt();
    drive(d, 6, 'gravel', { damp: 1, soil: .8 });
    expect(d.tyres[2].mud).toBeGreaterThan(.8);
    expect(d.body.mud).toBeLessThan(.25);
    const before = { ...d.body };
    drive(d, 30, 'gravel', { kmh: 0, slip: 0 });
    expect(d.body.mud).toBeCloseTo(before.mud, 5);
  });

  it('washes off in the ford, not all of it, and dust sticks to wet paint', () => {
    const d = new Dirt();
    drive(d, 90, 'gravel', { damp: 1, soil: .8 });
    const muddy = d.body.mud;
    drive(d, 4, 'water', { kmh: 60 });
    expect(d.body.mud).toBeLessThan(muddy * .45);
    expect(d.body.mud).toBeGreaterThan(muddy * .05);
    expect(d.body.wet).toBeGreaterThan(.9);
    expect(d.tyres[0].mud).toBeLessThan(.05);
    const wet = new Dirt(), dry = new Dirt();
    drive(wet, 4, 'water');
    for (const q of [wet, dry]) drive(q, 20, 'gravel');
    expect(wet.body.mud).toBeGreaterThan(dry.body.mud + .05);
    drive(wet, 120, 'gravel');
    expect(wet.body.wet).toBeLessThan(.1);
  });

  it('leaves traces on the windows where dirt and water meet', () => {
    const dirty = new Dirt(), clean = new Dirt();
    drive(dirty, 90, 'gravel');
    for (const d of [dirty, clean]) { drive(d, 1.5, 'water', { kmh: 50 }); }
    expect(dirty.film.silt).toBeGreaterThan(.1);
    expect(clean.film.silt).toBe(0);
    // the wind empties a moving car's windows of big drops, a standing one keeps them
    const parked = new Dirt();
    drive(parked, 1.5, 'water', { kmh: 50 });
    drive(parked, 10, 'tarmac', { kmh: 0, slip: 0 });
    expect(parked.film.big).toBeGreaterThan(.5);
    for (const d of [dirty, clean]) drive(d, 10, 'tarmac');
    expect(dirty.film.big).toBeLessThan(.1);
    expect(dirty.film.lanes).toBeGreaterThan(.3);
    for (const d of [dirty, clean]) drive(d, 40, 'tarmac');
    expect(dirty.film.stain).toBeGreaterThan(clean.film.stain * 1.5);
    const stained = dirty.film.stain;
    drive(dirty, 4, 'water');
    expect(dirty.film.stain).toBeLessThan(stained * .3);
    for (const v of [...Object.values(dirty.film), ...Object.values(dirty.glass)]) { expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });

  it('has splashes of every height, so that more keep appearing', () => {
    const { data } = splashes().image as { data: Uint8Array }, share = (c: number, over: number) => { let n = 0; for (let i = c; i < data.length; i += 4) if (data[i] > over * 255) n++; return n / (data.length / 4); };
    for (const c of [0, 2]) { expect(share(c, .9)).toBeLessThan(.15); expect(share(c, .5)).toBeGreaterThan(share(c, .8) * 1.3); expect(share(c, .2)).toBeGreaterThan(.15); }
  });
});
