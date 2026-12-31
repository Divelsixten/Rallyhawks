// The lake: waves and foam of the wheels, the reed beside it, and when its mirror is drawn.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { sprayField } from '../src/fx/spray';
import { Mirror } from '../src/look/mirror';
import { reedGeometry } from '../src/world/reeds';
import { Ripples, TANK, type Paddle } from '../src/world/ripples';

const wheel = (x: number, speed: number): Paddle => ({ x, z: 0, vx: speed, vz: 0, deep: 1, slip: 0, out: 1 });
const most = (r: Ripples) => r.h.reduce((m, h) => Math.max(m, Math.abs(h)), 0);
/** One wheel through the water for a second, starting at x = 100. */
function drive(r = new Ripples(), speed = 12) {
  for (let i = 0; i < 60; i++) r.update(1 / 60, 100 + speed * i / 60, 0, [wheel(100 + speed * i / 60, speed)]);
  return r;
}

describe('ripples', () => {
  it('pile up before a wheel, run away from its path and leave foam behind', () => {
    const r = drive(), x = 100 + 12 * 59 / 60;
    expect(Math.max(...[.1, .2, .3, .4].map((d) => r.at(x + d, 0)))).toBeGreaterThan(.01);
    let aside = 0;
    for (let b = -4; b < 4; b += .125) aside = Math.max(aside, Math.abs(r.at(x - 5, b < 0 ? b - .6 : b + .6)));
    expect(aside).toBeGreaterThan(.002);
    expect(most(r)).toBeLessThanOrEqual(.1601);
    expect(r.foam.reduce((m, f) => Math.max(m, f), 0)).toBeGreaterThan(.5);
  });

  it('do nothing under a car at rest, die away behind a car, and end as still water', () => {
    const still = new Ripples();
    for (let i = 0; i < 60; i++) still.update(1 / 60, 100, 0, [wheel(100, 0)]);
    expect(most(still)).toBe(0);
    const r = drive(), before = most(r);
    for (let i = 0; i < 180; i++) r.update(1 / 60, 111.8, 0, []);
    expect(most(r)).toBeLessThan(before * .3);
    for (let i = 0; i < 240; i++) r.update(1 / 60, 111.8, 0, []);
    expect(most(r)).toBe(0);
    expect((r.map.image.data as unknown as Uint16Array).every((v) => v === 0)).toBe(true);
  });

  it('stay where they are when the car moves on, and are gone after a jump', () => {
    const r = drive(), x = 109, before = r.foam.slice(), k = (Math.floor(x / .125) % TANK) + 0 * TANK;
    r.update(0, 113, 0, []);
    expect(r.foam[k]).toBe(before[k]);
    expect(before[k]).toBeGreaterThan(.1);
    r.update(0, 900, 0, []);
    expect(most(r)).toBe(0);
  });
});

describe('reed', () => {
  it('is one plant in three details: the same size, always lighter, dark at the foot', () => {
    const [a, b, c] = ([0, 1, 2] as const).map((d) => reedGeometry(d, 7741));
    const tris = [a, b, c].map((g) => g.index!.count / 3);
    expect(tris[0]).toBeLessThan(2200);
    expect(tris[1]).toBeLessThan(tris[0] / 3);
    expect(tris[2]).toBeLessThan(100);
    const top = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!.max.y; };
    expect(Math.abs(top(a) - top(b))).toBeLessThan(.25);
    expect(Math.abs(top(a) - top(c))).toBeLessThan(.5);
    for (const g of [a, b, c]) for (const k of ['position', 'normal', 'aColour']) expect(g.getAttribute(k).array.every(Number.isFinite)).toBe(true);
    const p = a.getAttribute('position'), colour = a.getAttribute('aColour'), sum = [0, 0], n = [0, 0];
    for (let i = 0; i < p.count; i++) { const at = p.getY(i) < .4 ? 0 : p.getY(i) > 1.4 ? 1 : -1; if (at >= 0) { sum[at] += colour.getY(i); n[at]++; } }
    expect(sum[0] / n[0]).toBeLessThan(sum[1] / n[1] * .45);
  });
});

describe('spray and mirror', () => {
  it('paints drops that end inside their tile', () => {
    const f = sprayField(), side = Math.sqrt(f.length / 4);
    for (let y = 0; y < side; y++) for (let t = 0; t < 4; t++) expect(f[t * side + y * side * 4] + f[t * side + side - 1 + y * side * 4]).toBe(0);
    expect(f.reduce((s, v) => s + (v > 100 ? 1 : 0), 0) / f.length).toBeGreaterThan(.08);
  });

  it('is only drawn with water ahead', () => {
    const wet = (x: number) => x > 40, mirror = new Mirror(null as unknown as THREE.WebGPURenderer, new THREE.Scene(), 0, wet, []);
    const eye = new THREE.PerspectiveCamera(60, 1.78);
    eye.position.set(0, 3, 0);
    eye.lookAt(50, 2, 0);
    eye.updateMatrixWorld();
    expect(mirror.sees(eye)).toBe(true);
    eye.lookAt(-50, 2, 0);
    eye.updateMatrixWorld();
    expect(mirror.sees(eye)).toBe(false);
  });
});
