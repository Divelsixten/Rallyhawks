// Where rain water gathers on a road: a level sheet of water for every dip of a flat stretch. Only the height of each
// sheet is laid down here. Its outline and its depth come from the soil's own relief (soil.ts): what lies lower is under
// water, so ruts fill first, and a wheel that digs deeper finds more of it.
import { blend, cellHash, ease, sat } from './numbers';
import { HALF, type Track } from './soilTrack';

/** Height (m over the plain road) that no hole reaches down to: no water. */
export const NONE = -.35;
/** How much lower the water stands when the rain has only just begun (m). */
const DROP = .24;
/** How far below its full height the water stands while puddles are this full (0..1). soilLook.ts says the same. */
export const lowered = (full: number): number => full > 0 ? DROP * (1 - full) ** 1.5 : 10;
export const LOWERED = { drop: DROP, power: 1.5, none: 10 };

const GRID = .5, ACROSS = Math.round(2 * HALF / GRID) + 1; // m, and points across the road
const EVERY = 1.25; // m along the road between two places where water may stand
const FLAT = .024, STEEP = .065; // rise per metre: up to here water stays, from here on it runs off

export class PuddleField {
  /** Height of the water over the plain road at every GRID metres when all puddles are full. */
  private readonly level: Float32Array;
  private readonly rows: number;
  private readonly cell: number;
  /** Centre, height above the sea, size, for checks. */
  readonly sheets: { s: number; l: number; y: number; r: number }[] = [];

  /** `base`: height of the plain road, `lowest`: no puddles below this, the lake is there. */
  constructor(private readonly track: Track, base: (x: number, z: number) => number, lowest = -Infinity) {
    this.rows = Math.max(2, Math.round(track.length / GRID));
    this.cell = track.length / this.rows;
    this.level = new Float32Array((this.rows + 1) * ACROSS).fill(NONE);
    const count = Math.floor(track.length / EVERY), height = (s: number, l: number) => base(...track.world(s, l)), { bridge, airstrip } = track.data;
    for (let k = 0; k < count; k++) {
      const r = (n: number) => cellHash(k * 613 + n * 7919 + (track.closed ? 0 : 99991)), s = (k + .1 + .8 * r(1)) * EVERY;
      if (!track.closed && (s < 4 || s > track.length - 4)) continue;
      if (track.wet(s) > 0 || (bridge && s > bridge[0] - 5 && s < bridge[1] + 5)) continue;
      const mid = height(s, 0), steep = Math.abs(height(s + 2.5, 0) - height(s - 2.5, 0)) / 5, calm = 1 - ease(sat((steep - FLAT) / (STEEP - FLAT)));
      if (mid < lowest) continue;
      // water runs together where the road goes down and up again
      const sag = sat(((height(s + 9, 0) + height(s - 9, 0)) / 2 - mid) / .25), chance = calm * (.55 + .45 * sag);
      if (r(2) > chance) continue;
      const half = track.frame(s).half, beside = r(3) < .22 && !(airstrip && s > airstrip[0] - 4 && s < airstrip[1] + 4);
      const l = beside ? (half + .2 + r(4) * 1.1) * (r(5) < .5 ? -1 : 1) : (r(4) - .5) * 2 * Math.max(half - .8, .5);
      if (track.margin(s, l) < 2.5) continue;
      const big = r(6) ** 1.7 * (.6 + .4 * sag) * (.4 + .6 * calm), size = .8 + 3.4 * big, lift = (beside ? .024 : -.01) + .022 * r(7) + .03 * big;
      this.fill(s, l, height(s, l) + lift, size, size * (1.2 + 1.2 * r(8)), (r(9) - .5) * .9, height);
    }
  }

  /** One sheet of water, level at `y` and up to `wide` and `long` metres from its middle. */
  private fill(s: number, l: number, y: number, wide: number, long: number, turn: number, height: (s: number, l: number) => number): void {
    const reach = Math.max(wide, long) * 1.3, c = Math.cos(turn), q = Math.sin(turn), { track, cell, rows } = this;
    this.sheets.push({ s, l, y, r: wide });
    for (let j = Math.ceil((s - reach) / cell); j <= (s + reach) / cell; j++) {
      if (!track.closed && (j < 0 || j > rows)) continue;
      for (let i = Math.max(0, Math.ceil((l - reach + HALF) / GRID)); i < ACROSS && i * GRID - HALF <= l + reach; i++) {
        const a = j * cell - s, b = i * GRID - HALF - l, far = Math.hypot((a * c + b * q) / long, (b * c - a * q) / wide);
        if (far >= 1.3) continue;
        const at = i * GRID - HALF, row = track.closed ? (j % rows + rows) % rows : j, k = row * ACROSS + i;
        const rim = Math.max(ease(sat((far - .5) / .8)), ease(sat((Math.abs(at) - HALF + 1.6) / 1.2)));
        this.level[k] = Math.max(this.level[k], blend(Math.min(y - height(j * cell, at), .12), NONE, rim));
        if (track.closed && !row) this.level[rows * ACROSS + i] = this.level[k];
      }
    }
  }

  /** Height of the full puddles' surface over the plain road (m), NONE or little above it where there is no water. */
  at(s: number, l: number): number {
    const { level, track, rows } = this, u = Math.min(Math.max((l + HALF) / GRID, 0), ACROSS - 1.001);
    let v = s / this.cell;
    v = track.closed ? (v % rows + rows) % rows : Math.min(Math.max(v, 0), rows - .001);
    const i = Math.floor(u), j = Math.min(Math.floor(v), rows - 1), a = u - i, b = v - j, k = i + j * ACROSS, n = k + ACROSS;
    return (level[k] * (1 - a) + level[k + 1] * a) * (1 - b) + (level[n] * (1 - a) + level[n + 1] * a) * b;
  }
}
