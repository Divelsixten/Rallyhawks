// The deep forest beside the road: where it lies, for the trees, for what covers its floor and for the light in it.
import type { Course, PathIndex, Station } from './course';
import { ease, sat } from './numbers';

/** Between these metres of the lap, coming in and going out over FADE, and as far from the road as it is told from the rest (m). */
const FROM = 1060, TO = 1925, FADE = 45, WIDE = 38;
const beside = (dist: number) => sat((WIDE - dist) / 6 + 1);

/** 0..1 along the lap. */
export const groveAlong = (s: number): number => ease(sat((s - FROM) / FADE)) * ease(sat((TO - s) / FADE));

/** 0..1 at a place. The old road through the forest belongs to it, the other forks lie in the open. */
export const groveOf = (main: PathIndex, forks: PathIndex) => (x: number, z: number): number => {
  const q = main.nearest(x, z), lap = groveAlong(q.s) * beside(q.dist);
  return lap < 1 && x > 500 && z > -260 && z < 330 ? Math.max(lap, beside(forks.nearest(x, z).dist)) : lap;
};
export type Grove = ReturnType<typeof groveOf>;

/** The roads in it. */
export const groveRoads = (course: Pick<Course, 'loop' | 'forks'>, grove: Grove): Station[] => [...course.loop, ...course.forks.flat()].filter((s) => grove(s.x, s.z) > .3);
