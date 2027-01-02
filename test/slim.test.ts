// Shorter lists of triangles over the same corners (car/slimmer.ts, car/slim.ts), without a picture.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { Cutout } from '../src/car/cutout';
import { shapeOf, sighted, type Hidden } from '../src/car/slim';
import { layered, slim, slimPacked, weld, type Order } from '../src/car/slimmer';

/** A ball of radius 1 in units of half a metre. */
const ball = (more: Partial<Order> = {}): Order & { g: THREE.BufferGeometry } => {
  const g = new THREE.SphereGeometry(1, 96, 64), at = g.attributes.position.array as Float32Array, index = Uint32Array.from(g.index!.array);
  return { g, at, scale: .5, index, marks: new Uint32Array(index.length / 3), more: g.attributes.normal.array as Float32Array, weights: [.5, .5, .5], lock: null, below: null, levels: [{ error: .003, bare: true, only: null }, { error: .003, bare: false, only: null }], ...more };
};

describe('shorter lists', () => {
  it('weld corners that carry the same numbers', () => {
    const { ids, first } = weld(Uint32Array.from([0, 1, 2, 3, 1, 0]), Float32Array.from([1, 2, 3, 4, 5, 6, 1, 2, 3, 7, 8, 9]), 3);
    expect([...ids]).toEqual([0, 1, 0, 2, 1, 0]);
    expect(first).toEqual([0, 1, 3]);
  });

  it('leave most triangles out and stay within the error', async () => {
    const o = ball(), [shadow, picture] = await slim(o), whole = o.index.length;
    expect(shadow.index.length).toBeLessThan(whole / 5);
    expect(picture.index.length).toBeLessThan(whole * .6);
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (const { index } of [shadow, picture]) for (let t = 0; t < index.length; t += 3) {
      a.fromArray(o.at, 3 * index[t]); b.fromArray(o.at, 3 * index[t + 1]); c.fromArray(o.at, 3 * index[t + 2]);
      // the middle of a flat triangle lies deepest under the round skin; the error is that of the whole skin around it, not of its worst spot
      expect((1 - a.add(b).add(c).divideScalar(3).length()) * o.scale).toBeLessThan(.003 * 2);
    }
  });

  it('come out the same from a mesh that is packed into whole numbers, one kind beside the other', async () => {
    const o = ball(), count = o.at.length / 3, array = new Int16Array(count * 7);
    for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) { array[7 * i + k] = Math.round(o.at[3 * i + k] * 32767); array[7 * i + 4 + k] = Math.round(o.more[3 * i + k] * 32767); }
    const kind = (offset: number) => ({ array, size: 3, stride: 7, offset, unit: 1 / 32767 }), { at: _, more: __, ...rest } = o;
    const [a, b] = [await slim(o), await slimPacked({ ...rest, place: kind(0), kinds: [kind(4)] })];
    a.forEach((l, i) => expect(Math.abs(b[i].index.length / l.index.length - 1)).toBeLessThan(.05));
  });

  it('never melt triangles together that are hidden for different reasons', async () => {
    const o = ball(), half = (t: number) => +(o.at[3 * o.index[3 * t]] > 0);
    o.marks = o.marks.map((_, t) => half(t));
    for (const { index, marks } of await slim(o)) {
      expect(marks.length).toBe(index.length / 3);
      expect(new Set(marks).size).toBe(2);
      marks.forEach((m, t) => { if (!m) for (let k = 0; k < 3; k++) expect(o.at[3 * index[3 * t + k]]).toBeLessThan(.1); });
    }
  });

  it('leave out what cannot be seen, and keep corners that have to stay', async () => {
    const o = ball(), count = o.at.length / 3;
    o.lock = new Uint8Array(count).fill(1);
    o.levels = [{ error: .01, bare: false, only: Uint8Array.from(o.marks, (_, t) => +(t % 2 === 0)) }];
    const [l] = await slim(o);
    expect(l.index.length / 3).toBe(o.marks.length / 2);
  });

  it('leave sheets alone that lie on each other', async () => {
    // a plate of 2 m, wavy by less than the error, with a stripe a millimetre above it in the same mesh
    const sheet = (x0: number, x1: number, up: number) => { const g = new THREE.PlaneGeometry(x1 - x0, 2, Math.round((x1 - x0) * 30), 60).translate((x0 + x1) / 2, 0, 0), p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, up + Math.sin(p.getX(i) * 9) * Math.sin(p.getY(i) * 8) * .0015); return g; };
    const plate = sheet(-1, 1, 0), stripe = sheet(-.1, .1, .001), many = plate.attributes.position.count;
    const at = Float32Array.from([...plate.attributes.position.array, ...stripe.attributes.position.array]), index = Uint32Array.from([...plate.index!.array, ...Array.from(stripe.index!.array, (i) => i + many)]);
    const o: Order = { at, scale: 1, index, marks: new Uint32Array(index.length / 3), more: new Float32Array(at.length), weights: [.1, .1, .1], lock: null, below: null, levels: [{ error: .003, bare: false, only: null }] };
    const fixed = layered(o), inside = (i: number) => Math.abs(at[3 * i]) < .099;
    for (let i = 0; i < fixed.length; i++) if (inside(i)) expect(fixed[i]).toBe(1); else if (Math.abs(at[3 * i]) > .2) expect(fixed[i]).toBe(0);
    const count = (list: Uint32Array) => { let n = 0; for (let t = 0; t < list.length; t += 3) n += +(inside(list[t]) && inside(list[t + 1]) && inside(list[t + 2])); return n; };
    const [l] = await slim(o);
    expect(count(l.index)).toBe(count(index));
    expect(l.index.length).toBeLessThan(index.length * .45);
    // the same with the stripe as a mesh of its own
    const alone = { ...o, index: index.slice(0, plate.index!.count), marks: new Uint32Array(plate.index!.count / 3) }, corners = Float32Array.from([...stripe.index!.array].flatMap((i) => [...at.slice(3 * (i + many), 3 * (i + many) + 3)]));
    expect(layered(alone).some((f) => f)).toBe(false);
    expect([...layered({ ...alone, below: corners })].reduce((a, b) => a + b, 0)).toBeGreaterThan(300);
  });

  it('follow what is cut out of the whole mesh', () => {
    const g = new THREE.BoxGeometry(1, 1, 1), c = Cutout.of(g).mark('door', (_a, _b, _c, t) => t < 2), whole = [...c.whole], left = () => { const { start, count } = g.drawRange; return [...g.index!.array.slice(start, start + count)]; };
    c.reserve([12, 6]);
    expect([...g.index!.array.slice(0, 36)]).toEqual(whole);
    c.draw(0);
    expect(left()).toEqual(whole); // not there yet
    c.offer(0, Uint32Array.from([0, 1, 2, 4, 5, 6, 8, 9, 10]), Uint32Array.from([c.reasons[0], 0, 0]));
    c.offer(1, new Uint32Array(9), new Uint32Array(3)); // too long for its room
    expect(left()).toEqual(whole);
    c.draw(0);
    expect(left()).toEqual([0, 1, 2, 4, 5, 6, 8, 9, 10]);
    c.hide('door', true);
    expect(left()).toEqual(whole.slice(6));
    c.draw(0);
    expect(left()).toEqual([4, 5, 6, 8, 9, 10]);
    c.draw(1);
    expect(left()).toEqual(whole.slice(6));
    c.hide('door', false);
    c.draw(0);
    expect(left()).toEqual([0, 1, 2, 4, 5, 6, 8, 9, 10]);
  });
});

describe('what can be seen of a closed car', () => {
  it('is known for the mesh it was made for only', () => {
    const list = { n: 10, shape: 7, seen: btoa(String.fromCharCode(0b00000101, 0b10)) };
    expect([...sighted(list, 10, 7)!]).toEqual([1, 0, 1, 0, 0, 0, 0, 0, 0, 1]);
    expect(sighted(list, 11, 7)).toBeNull();
    expect(sighted(list, 10, 8)).toBeNull();
    expect(sighted(undefined, 10, 7)).toBeNull();
    const g = new THREE.BoxGeometry(), at = g.attributes.position as THREE.BufferAttribute, whole = Uint32Array.from(g.index!.array), shape = shapeOf(at, whole, 1);
    expect(shapeOf(at, whole, 1)).toBe(shape);
    at.setX(5, at.getX(5) + .001);
    expect(shapeOf(at, whole, 1)).not.toBe(shape);
  });

  for (const id of ['vaz2108', 'fulvia', 'falcon']) it(`was made from the present ${id} (tools/convert/carSight.mjs)`, () => {
    const file = `public/assets/cars/${id}.sight.json`;
    expect(existsSync(file)).toBe(true);
    const { glb, meshes } = JSON.parse(readFileSync(file, 'utf8')) as { glb: string; meshes: Hidden }, model = readFileSync(`public/assets/cars/${id}.glb`);
    expect(glb).toBe(createHash('sha256').update(model).digest('hex').slice(0, 10));
    for (const [name, list] of Object.entries(meshes)) { const seen = sighted(list, list.n, list.shape)!.reduce((a, b) => a + b, 0); expect(seen, name).toBeLessThan(list.n); }
    // the engine of the Falcon stands out of its bonnet and is no mesh of its own
    expect(Object.keys(meshes)).toContain(id === 'falcon' ? 'bodysuspention' : 'bodyengine');
  });
});
