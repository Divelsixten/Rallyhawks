// Every sound made in code: how many different ones, the share of the sample rate they need, and how one is made.
import { click, groan, latch, panelSlam, washerJet, wiperDry, wiperTurn, wiperWet } from './cabinModel';
import { bodyThump, crunch, debris, glassBurst, glassCrack, lampTinkle, looseTin, scrape } from './crashModel';
import { ironClang, postSnap, woodClatter, woodSnap } from './fenceModel';
import { gallop } from './hoofModel';
import { pop } from './popModel';
import { digLoop, sprayLoop } from './rallyModel';
import { airLoop, crackle, glassLoop, hissLoop, rainLoop, roll, roofLoop, splash } from './weatherModel';

export const MAKERS = {
  crash: {
    thump: [3, .5, bodyThump], soft: [4, .5, (s: number, r: () => number) => crunch(s, r, .15 + .2 * r())], hard: [4, .5, (s: number, r: () => number) => crunch(s, r, .75 + .25 * r())],
    debris: [2, 1, debris], scrape: [3, .5, scrape], crack: [2, 1, glassCrack], burst: [3, 1, glassBurst], lamp: [3, 1, lampTinkle], tin: [6, .5, looseTin],
    snap: [5, 1, woodSnap], post: [3, 1, postSnap], clatter: [4, .5, woodClatter], iron: [3, 1, ironClang],
  },
  cabin: {
    slam: [3, .5, panelSlam], latch: [2, 1, latch], groan: [2, .5, groan], rip: [2, .5, (s: number, r: () => number) => crunch(s, r, .55)],
    wet: [2, .5, wiperWet], dry: [3, .5, wiperDry], turn: [2, .5, wiperTurn], jet: [1, 1, washerJet], click: [3, 1, click],
  },
  exhaust: {
    bang: [6, 1, (s: number, r: () => number) => pop(s, r, .6 + .4 * r())],
    crackle: [6, 1, (s: number, r: () => number) => pop(s, r, .3 * r())],
  },
  herd: { gallop: [6, .5, gallop] },
  /** Loops: loose ground under a sliding car. */
  slide: {
    dig: [1, 1, digLoop], spray: [1, 1, sprayLoop],
  },
  weather: {
    crack: [2, 1, crackle], roll: [3, .5, roll], splash: [4, .5, splash],
  },
  /** Loops of the rain. */
  downpour: {
    rain: [1, 1, rainLoop], roof: [1, 1, roofLoop], glass: [1, 1, glassLoop], hiss: [1, 1, hissLoop], air: [1, 1, airLoop],
  },
} as const;
