import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { createWorld, initPhysics } from '../src/sim/physics';
import { buildPlayground, type Playground } from '../src/world/playground';
import { groveAt } from '../src/world/grove';
import { heightOf } from '../src/world/felling';

const json = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'));
const binary = (name: string) => { const b = readFileSync(`public/data/${name}.bin`); return new Uint16Array(b.buffer, b.byteOffset, b.byteLength / 2); };

describe('The deep piece of the forest', () => {
  let pg: Playground;
  beforeAll(async () => {
    const rapier = await initPhysics();
    pg = buildPlayground({ meta: json('altai-dem'), valley: binary('altai-dem'), horizon: binary('altai-horizon'), course: json('altai-course') }, rapier, createWorld(rapier));
  }, 60000);

  it('comes and goes softly along the lap and ends beside the road', () => {
    let was = 0;
    for (let s = 1200; s < 1600; s++) { const k = groveAt({ s, dist: 0 }); expect(Math.abs(k - was)).toBeLessThan(.05); was = k; }
    expect(groveAt({ s: 1400, dist: 0 })).toBe(1);
    expect(groveAt({ s: 1400, dist: 60 })).toBe(0);
    expect(groveAt({ s: 3000, dist: 0 })).toBe(0);
    expect(groveAt({ s: NaN, dist: Infinity }) || 0).toBe(0);
  });

  it('has something of every kind lying about, nothing of it on the road and nothing solid close to it', () => {
    const { items } = pg.understorey, count = new Map<string, number>();
    for (const i of items) {
      count.set(i.kind, (count.get(i.kind) ?? 0) + 1);
      const gap = Math.min(...pg.course.loop.map((s) => Math.hypot(s.x - i.x, s.z - i.z) - s.half));
      expect(gap).toBeGreaterThan(i.solid ? 2.8 : .7);
      expect(pg.groveAt(i.x, i.z)).toBeGreaterThan(0);
    }
    console.log([...count].join(' '));
    for (const k of ['trunk', 'stumpA', 'stumpB', 'rootsA', 'rootsB', 'rockA', 'branches']) expect(count.get(k) ?? 0, k).toBeGreaterThan(5);
  });

  it('has only low trees right beside the road, so that the next bend stays in sight', () => {
    const near = pg.trees.filter((t) => pg.groveAt(t.x, t.z) > .5 && t.variant === 2 && Math.min(...pg.course.loop.map((s) => Math.hypot(s.x - t.x, s.z - t.z) - s.half)) < 3);
    expect(near.length).toBeGreaterThan(0);
    for (const t of near) expect(heightOf(t)).toBeLessThan(3);
  });
});
