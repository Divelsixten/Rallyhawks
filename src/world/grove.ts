// The deep piece of the forest: where it lies, for the trees, for what covers its floor and for the light in it.
import type { Nearest } from './path';
import { ease, sat } from './numbers';

/** Between these metres of the lap, coming in and going out over FADE, and as far from the road as it is told from the rest (m). */
const FROM = 1250, TO = 1550, FADE = 45, WIDE = 38;

/** 0..1, from the nearest place on the lap. */
export const groveAt = (q: Pick<Nearest, 'dist' | 's'>): number => ease(sat((q.s - FROM) / FADE)) * ease(sat((TO - q.s) / FADE)) * sat((WIDE - q.dist) / 6 + 1);
