// The common start and the order on the road.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gridPlace, ranking } from '../src/net/field';
import { MOST_PLAYERS } from '../src/net/wire';
import { Road } from '../src/sim/road';
import { buildCourse } from '../src/world/course';

const loop = buildCourse(JSON.parse(readFileSync('public/data/altai-course.json', 'utf8')), () => 5).loop;
const all = [...loop, { ...loop[0], s: loop[1].s * loop.length }];
const road = new Road({ closed: true, p: all.flatMap((s) => [s.x, s.y, s.z]), half_width: all.map((s) => s.half), s: all.map((s) => s.s), surface: all.map(() => 0), surfaces: ['gravel'] });

describe('the field', () => {
  it('gives everybody a place of their own on the road, before the line', () => {
    const s0 = road.length - 12, places = Array.from({ length: MOST_PLAYERS }, (_, id) => gridPlace(road, s0, id));
    for (const [i, a] of places.entries()) {
      const at = road.project(a.position);
      expect(Math.abs(at.lateral) + 1).toBeLessThan(at.halfWidth);
      expect(at.s).toBeGreaterThan(s0 - 20);
      expect(at.s).toBeLessThan(s0 + .5);
      // a car is 4 m long and 1.7 m wide
      for (const b of places.slice(0, i)) expect(a.position.distanceTo(b.position)).toBeGreaterThan(4.6);
    }
    expect(gridPlace(road, 3, 2).position.distanceTo(road.sampleAt(road.length - 8).p)).toBeLessThan(2.5);
  });
  it('ranks by laps, then by the way on the lap', () => {
    expect(ranking([{ n: 'a', lap: 1, s: 900 }, { n: 'b', lap: 2, s: 10 }, { n: 'c', lap: 1, s: 950 }]).map((r) => r.n)).toEqual(['b', 'c', 'a']);
  });
});
