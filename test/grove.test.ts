import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createWorld, initPhysics } from '../src/sim/physics';
import { buildPlayground, type Playground } from '../src/world/playground';
import { groveAlong } from '../src/world/grove';
import { heightOf } from '../src/world/felling';

const json = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const binary = (name: string) => { const b = readFileSync(`public/data/${name}.bin`); return new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2); };

describe('The deep forest', () => {
  let pg: Playground;
  beforeAll(async () => {
    const rapier = await initPhysics();
    pg = buildPlayground({ meta: json('altai-dem'), valley: binary('altai-dem'), horizon: binary('altai-horizon'), course: json('altai-course') }, rapier, createWorld(rapier));
  }, 60000);

  it('comes and goes softly along the lap and ends beside the road', () => {
    let was = 0;
    for (let s = 1000; s < 2000; s++) { const k = groveAlong(s); expect(Math.abs(k - was)).toBeLessThan(.05); was = k; }
    const at = (s: number, out: number) => { const p = pg.course.loop.find((q) => q.s >= s)!; return pg.groveAt(p.x - p.tz * out, p.z + p.tx * out); };
    expect([at(1400, 0), at(1800, 0), at(3000, 0)]).toEqual([1, 1, 0]);
    expect(pg.groveAt(-900, 900)).toBe(0);
    const [old, ...others] = pg.course.forks; // the old road through the forest, and two in the open
    expect(Math.min(...old.map((p) => pg.groveAt(p.x, p.z)))).toBeGreaterThan(.9);
    for (const f of others) expect(Math.max(...f.map((p) => pg.groveAt(p.x, p.z)))).toBe(0);
  });

  it('has something of every kind lying about, nothing of it on the road and nothing solid close to it', () => {
    const { items } = pg.understorey, count = new Map<string, number>();
    for (const i of items) {
      count.set(i.kind, (count.get(i.kind) ?? 0) + 1);
      const gap = Math.min(...[...pg.course.loop, ...pg.course.forks.flat()].map((s) => Math.hypot(s.x - i.x, s.z - i.z) - s.half));
      expect(gap).toBeGreaterThan(i.solid ? 2.8 : .7);
      expect(pg.groveAt(i.x, i.z)).toBeGreaterThan(0);
    }
    console.log([...count].join(' '), pg.trees.length);
    for (const k of ['trunk', 'stumpA', 'stumpB', 'rootsA', 'rootsB', 'rockA', 'branches']) expect(count.get(k) ?? 0, k).toBeGreaterThan(5);
  });

  it('has only low trees right beside the road, so that the next bend stays in sight', () => {
    const near = pg.trees.filter((t) => pg.groveAt(t.x, t.z) > .5 && t.variant === 2 && Math.min(...[...pg.course.loop, ...pg.course.forks.flat()].map((s) => Math.hypot(s.x - t.x, s.z - t.z) - s.half)) < 3);
    expect(near.length).toBeGreaterThan(0);
    for (const t of near) expect(heightOf(t)).toBeLessThan(3);
  });
});
