// Shifting down by hand: the gearbox refuses a gear in which the road would tear the engine apart.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createWorld, initPhysics } from '../src/sim/physics';
import { loadCarTuning } from '../src/sim/tuning';
import { Vehicle } from '../src/sim/vehicle';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));

it('goes down a gear at a fitting speed only', async () => {
  const r = await initPhysics(), world = createWorld(r), data = json('cars/vaz2108');
  const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'vaz2108'), () => 'gravel', data.wheel_pos_cm);
  const down = (gear: number, kmh: number) => { v.gear = gear; v.forwardSpeed = kmh / 3.6; v.shiftDown(); return v.gear; };
  expect(down(5, 140)).toBe(4);
  expect(down(3, 120)).toBe(3);
  expect(down(2, 90)).toBe(2);
  expect(down(3, 50)).toBe(2);
});
