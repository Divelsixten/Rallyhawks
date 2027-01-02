import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { buildRouteSvg, routeMap } from '../src/world/routeMap';

const points = JSON.parse(readFileSync('public/data/altai-course.json', 'utf8')).points as [number, number][];

test('menu and tablet show the same lap', () => {
  const tablet = routeMap(points, 512, 352, 30), menu = buildRouteSvg(points, 512, 352, 30);
  const drawn = menu.path.replace(/[MLZ]/g, '').trim().split(/\s+/).map(Number);
  expect(drawn).toHaveLength(points.length * 2);
  tablet.line.forEach(([x, y], i) => { expect(drawn[2 * i]).toBeCloseTo(x, 0); expect(drawn[2 * i + 1]).toBeCloseTo(y, 0); });
  for (const [x, y] of [...tablet.line, ...tablet.sectors, tablet.start]) { expect(x).toBeGreaterThanOrEqual(29.9); expect(x).toBeLessThanOrEqual(482.1); expect(y).toBeGreaterThanOrEqual(29.9); expect(y).toBeLessThanOrEqual(322.1); }
});
