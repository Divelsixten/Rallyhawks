// What kind of ground does to a tyre, beyond how slippery it is: how far it must slip before it holds, how late it answers,
// and what a slide costs. And how well each car gets on with it (`grounds` in cars_tuning.json).
import type { Surface } from './tuning';

/** How a car gets on with one kind of ground against the ordinary car: pulling away, stopping, holding a bend. */
export interface Knack { drive: number; brake: number; grip: number }
/** `loose` and `mud` come on top: beside the packed line, and when forest floor is soaked. */
export type Knacks = Record<'hard' | 'gravel' | 'forest' | 'loose' | 'mud', Knack>;

export interface Feel {
  /** Slip angle at which the tyre holds best, against that of the car. */
  peak: number;
  /** How far a wheel rolls before it holds in a new direction (m). */
  late: number;
  /** How hard a sliding car digs in sideways, and how much of that drives it on (slide_bite, slide_carry). */
  bite: number; carry: number;
  /** What a full slide holds the car back with (m/s²): the earth it shoves along. */
  shove: number;
  /** Rolling resistance even on the packed line (1 = doubled). */
  drag: number;
}
/** The one place to tune how different the grounds feel. */
export const FEELS: Record<'hard' | 'gravel' | 'forest', Feel> = {
  // direct, and over at once when it goes
  hard: { peak: .8, late: .2, bite: 1.25, carry: .7, shove: 1.2, drag: 0 },
  // swims on its stones: answers late, slides long and evenly, and loses little by it
  gravel: { peak: 1.4, late: 1.7, bite: .5, carry: 1.25, shove: 0, drag: 0 },
  // soft and tough: holds early, and a slide shoves earth along until the speed is gone
  forest: { peak: .95, late: .6, bite: 1.05, carry: .3, shove: 3.4, drag: 1.4 },
};

const PLACE: Record<Surface, 'hard' | 'gravel' | 'forest'> = { tarmac: 'hard', rock: 'hard', gravel: 'gravel', dirt: 'forest', grass: 'forest', snow: 'gravel', water: 'forest', none: 'gravel' };
const sat = (x: number) => Math.min(Math.max(x, 0), 1);

/** `earth`: 1 = damp forest floor, 0 = dry gravel, below 0 = no living soil here (SoilHit). */
export function feelOf<K extends keyof Feel>(key: K, on: Surface, earth: number): number {
  return earth < 0 ? FEELS[PLACE[on]][key] : FEELS.gravel[key] + (FEELS.forest[key] - FEELS.gravel[key]) * sat(earth);
}

/** `loose` 0..1: beside the packed line; `wet` 0..1. */
export function knackOf(k: Knacks, key: keyof Knack, on: Surface, earth: number, loose: number, wet: number): number {
  const e = earth < 0 ? (PLACE[on] === 'forest' ? 1 : 0) : sat(earth);
  if (PLACE[on] === 'hard') return k.hard[key];
  return (k.gravel[key] + (k.forest[key] - k.gravel[key]) * e) * (1 + (k.loose[key] - 1) * sat(loose) * (.35 + .65 * e)) * (1 + (k.mud[key] - 1) * sat(wet) * e);
}
