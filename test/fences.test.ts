import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { CABIN, HULL } from '../src/look/carSpace';
import { bounce } from '../src/world/fences';

const DT = 1 / 120;
/** A piece waits ahead of a car that comes at `kmh`; how deep its middle got into the car, and how fast it flew off. */
function meet(size: [number, number, number], height: number, kmh: number, z = .1, turn = 0) {
  const car = { position: new Vector3(), velocity: new Vector3(kmh / 3.6, 0, 0), forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1) };
  const b = { p: new Vector3(2.6, height, z), v: new Vector3(), q: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), turn), spin: new Vector3(), size: new Vector3(...size) };
  let deep = 0, fast = 0, blow = 0;
  for (let t = 0; t < .7; t += DT) {
    b.v.y -= 9.8 * DT;
    b.p.addScaledVector(b.v, DT);
    car.position.addScaledVector(car.velocity, DT);
    blow = Math.max(blow, bounce(b, car, DT));
    const at = b.p.clone().sub(car.position);
    for (const [mid, half] of [HULL, CABIN]) deep = Math.max(deep, Math.min(...at.toArray().map((v, k) => half[k] - Math.abs(v - mid[k]))));
    fast = Math.max(fast, b.v.length());
    expect(b.v.length()).toBeLessThan(kmh / 3.6 * 2.5 + 8);
  }
  return { deep, fast, blow };
}

describe('pieces of a fence', () => {
  it('bounce off bonnet and windscreen instead of flying through the car', () => {
    for (const kmh of [30, 80, 130]) for (const height of [.4, .7, 1, 1.2]) for (const z of [-.5, .1, .6]) for (const turn of [0, 1.2]) for (const size of [[.09, .5, .025], [.15, 1.5, .05]] as const)
      expect(meet([...size], height, kmh, z, turn).deep, `${kmh} ${height} ${z} ${turn} ${size}`).toBeLessThan(.02);
  });

  it('have a weight: a thick board knocks harder and is flung less than a slat', () => {
    const slat = meet([.09, .5, .025], .7, 80), board = meet([.15, 1.5, .06], .7, 80);
    expect(board.blow).toBeGreaterThan(slat.blow * 4);
    expect(slat.fast).toBeGreaterThan(board.fast * 1.05);
  });
});
