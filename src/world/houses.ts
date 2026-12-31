// The houses of the village: log cabins, lime-washed clay houses and boarded ones, with carved window frames, slate or
// tin roofs, porches and sheds. No two are alike. x runs along the ridge, z = depth, the street side is given by `front`.
import { BRICK, GLASS, Mesher, PAINT, PLASTER, SLATE, TIN, WOOD, type Rgb } from './mesher';

export interface HouseSpec {
  w: number;
  d: number;
  /** Height of the walls. */
  h: number;
  wall: 'log' | 'plaster' | 'board';
  roof: 'slate' | 'tin';
  /** Wall paint (plaster, board). */
  tint: Rgb;
  /** Window frames and shutters. */
  trim: Rgb;
  /** Which side looks at the street: a long one or a gable. */
  front: 'long' | 'gable';
  /** A porch hides this wall's windows. */
  porch: 'back' | 'left';
  /** Metres the foundation reaches down the slope. */
  deep: number;
  /** Carvings, single sheets and boards; without it only what shows from far away. */
  fine: boolean;
}
interface Opening { x: number; y: number; w: number; h: number; door?: boolean }

export const BASE = .5; // m: the foundation above the ground
const WHITE: Rgb = [.74, .73, .68], RAW: Rgb = [.5, .5, .5], DARK: Rgb = [.34, .32, .3];
const shade = (c: Rgb, k: number): Rgb => [c[0] * k, c[1] * k, c[2] * k];

/** x ranges of a wall row that no opening interrupts. */
function between(from: number, to: number, y0: number, y1: number, holes: Opening[]): [number, number][] {
  let parts: [number, number][] = [[from, to]];
  for (const q of holes) {
    if (q.y >= y1 - .02 || q.y + q.h <= y0 + .02) continue;
    const a = q.x - q.w / 2, b = q.x + q.w / 2;
    parts = parts.flatMap(([i, j]) => (b <= i || a >= j ? [[i, j]] : [[i, a], [b, j]]) as [number, number][]).filter(([i, j]) => j - i > .02);
  }
  return parts;
}

/** Scalloped lower edge from (0, 0) to (length, 0) hanging down from `top`. */
function lace(length: number, top: number, tooth: number): [number, number][] {
  const out: [number, number][] = [], n = Math.max(1, Math.round(length / tooth)), t = length / n;
  for (let i = 0; i < n; i++) for (const [a, y] of [[0, 0], [.18, -.045], [.5, -.075], [.82, -.045]]) out.push([(i + a) * t, y]);
  out.push([length, 0], [length, top], [0, top]);
  return out;
}

/** Faces that share a plane flicker, so parts either meet inside one another or stand at least a few millimetres apart. `bulge`: how far round logs reach into the opening from below and above. */
function casement(m: Mesher, q: Opening, s: HouseSpec, bulge: [number, number] = [0, 0]): void {
  const { w, h } = q, t = s.trim, z = s.wall === 'log' ? .15 : .06, r = m.r;
  m.at(q.x, q.y + h / 2, 0, 0, () => {
    const curtain = r() < .88 ? .3 + r() * .32 : 0;
    m.quad([-w / 2, -h / 2, -.1], [w / 2, -h / 2, -.1], [w / 2, h / 2, -.1], [-w / 2, h / 2, -.1], [[-1, -1], [1, -1], [1, 1], [-1, 1]], GLASS, [curtain, r(), r()]);
    // sash bars: one upright, one crossbar above the middle
    for (const [x, y, a, b] of [[0, 0, .05, h], [0, h * .17, w, .045], [-w / 2 + .03, 0, .06, h], [w / 2 - .03, 0, .06, h], [0, h / 2 - .03, w, .06], [0, -h / 2 + .03, w, .06]] as [number, number, number, number][]) m.box(x, y, a > b ? -.078 : -.075, a, b, .05, PAINT, WHITE, a > b ? 'x' : 'y', 'n');
    // reveal
    for (const side of [-1, 1]) {
      m.box(side * (w / 2 + .02), 0, (z - .12) / 2, .04, h + .08, z + .12, PAINT, WHITE, 'y', 'n');
      const thick = .04 + bulge[side < 0 ? 0 : 1];
      m.box(0, side * (h / 2 + .04 - thick / 2), (z - .12) / 2, w, thick, z + .12, PAINT, WHITE, 'x', 'n');
      m.box(side * (w / 2 + .08), 0, z + .015, .14, h + .1, .04, PAINT, t, 'y', 'n');
    }
    m.box(0, -h / 2 - .08, z + .06, w + .42, .06, .16, PAINT, t);
    const plain = () => m.box(0, h / 2 + .1, z + .03, w + .4, .17, .06, PAINT, t), wings = q.w > .75 ? [-1, 1] : [];
    if (!s.fine) { plain(); return; }
    m.either(() => {
    // the carved crown and apron of a nalichnik
    m.box(0, h / 2 + .1, z + .02, w + .3, .15, .04, PAINT, t);
    m.box(0, h / 2 + .19, z + .05, w + .5, .05, .13, PAINT, WHITE);
    const a = w / 2 + .2, k = .2 + r() * .1, crown: [number, number][] = r() < .5
      ? [[-a, 0], [a, 0], [a, .05], [a * .62, .07], [a * .45, k * .7], [a * .2, k * .8], [0, k * 1.25], [-a * .2, k * .8], [-a * .45, k * .7], [-a * .62, .07], [-a, .05]]
      : [[-a, 0], [a, 0], [a, .04], [0, k * 1.35], [-a, .04]];
    m.at(0, h / 2 + .215, 0, 0, () => {
      m.plate(crown, z + .05, .04, PAINT, t);
      m.plate([[-.07, .05], [0, .01], [.07, .05], [.05, .11], [0, .15], [-.05, .11]], z + .065, .02, PAINT, WHITE);
    });
    m.at(-w / 2 - .14, -h / 2 - .2, 0, 0, () => m.plate(lace(w + .28, .1, .13), z + .03, .03, PAINT, t));
    for (const side of [-1, 1]) m.box(side * (w / 2 + .08), 0, z + .042, .05, h * .62, .018, PAINT, WHITE, 'y', 'n');
    for (const side of wings) {
      // shutters, folded back; an old one hangs a little
      const wide = w / 2 - .02, tilt = r() < .12 ? (r() - .5) * .16 : 0;
      m.at(side * (w / 2 + .17 + wide / 2), 0, z + .02, 0, () => {
        for (let i = 0; i < 3; i++) m.box((i - 1) * wide / 3, 0, 0, wide / 3 - .008, h + .02, .03, PAINT, shade(t, .92 + r() * .12), 'y', 'n');
        for (const y of [-.32, .32]) m.box(0, y * h, .025, wide, .07, .025, PAINT, WHITE, 'x', 'n');
      }, 0, tilt);
    }
    }, () => {
      plain();
      for (const side of wings) m.box(side * (w * .75 + .16), 0, z + .02, w / 2 - .02, h + .02, .03, PAINT, t, 'y', 'n');
    });
  });
}

function door(m: Mesher, q: Opening, tint: Rgb): void {
  m.at(q.x, q.y, .02, 0, () => {
    const n = 5, a = q.w / n;
    for (let i = 0; i < n; i++) m.box((i - 2) * a, q.h / 2, 0, a - .008, q.h, .05, PAINT, shade(tint, .85 + m.r() * .2), 'y', 'n');
    for (const y of [.25, q.h - .3]) m.box(0, y, .035, q.w - .06, .1, .03, PAINT, shade(tint, .8), 'x', 'n');
    for (const side of [-1, 1]) m.box(side * (q.w / 2 + .05), q.h / 2, .04, .11, q.h + .1, .1, PAINT, WHITE, 'y', 'n');
    m.box(0, q.h + .06, .04, q.w + .24, .13, .1, PAINT, WHITE, 'x', 'n');
    m.box(q.w * .36, q.h * .47, .05, .03, .16, .05, TIN, DARK, 'y');
  });
}

const COURSE = .27, LOG = .152;
const firstLog = (odd: boolean) => odd ? .02 : .155;
/** Logs are cut for an opening where they reach into it by more than a little; the last ones below and above still bulge in. */
export function bulges(q: { y: number; h: number }, odd: boolean): [number, number] {
  const from = firstLog(odd), below = from + Math.floor((q.y + .02 - .1 - from) / COURSE + 1e-6) * COURSE, above = from + Math.ceil((q.y + q.h - .02 + .1 - from) / COURSE - 1e-6) * COURSE;
  return [Math.max(0, below + LOG - q.y), Math.max(0, q.y + q.h - above + LOG)].map((v) => v && v + .006) as [number, number];
}

/** One wall of `long` metres, looking at +z. `odd` walls lay their logs half a course higher, so that corners interlock. */
function wall(m: Mesher, long: number, s: HouseSpec, holes: Opening[], odd: boolean): void {
  const { h } = s, r = m.r, a = -long / 2, b = long / 2;
  if (s.wall === 'log') {
    m.either(() => logs(s.fine ? 8 : 6), () => logs(4));
    function logs(sides: number): void {
    // a window's logs end inside its reveal, not flush with it
    const tone = shade(s.tint, 1), cut = holes.map((q) => q.door ? q : { ...q, w: q.w + .04 });
    for (let y = firstLog(odd); y < h + .1; y += COURSE) for (const [x0, x1] of between(a - .24, b + .24, y - .1, y + .1, cut)) m.log(x0 - (x0 < a ? r() * .1 : 0), x1 + (x1 > b ? r() * .1 : 0), y, -.02, LOG, WOOD, shade(tone, .82 + r() * .3), sides);
    }
  } else if (s.wall === 'board') {
    const courses = (step: number) => {
    for (let y = 0; y < h - .01; y += step) for (const [x0, x1] of between(a, b, y, y + step, holes)) {
      const c = shade(s.tint, .9 + r() * .16), seed = r() * 40, top = Math.min(h, y + step);
      m.quad([x0, y, .035], [x1, y, .035], [x1, top, .01], [x0, top, .01], [[x0, 0], [x1, 0], [x1, step], [x0, step]], PAINT, c, seed);
      m.quad([x0, y, 0], [x1, y, 0], [x1, y, .035], [x0, y, .035], [[x0, 0], [x1, 0], [x1, .03], [x0, .03]], PAINT, shade(c, .5), seed);
    }
    };
    m.either(() => courses(.16), () => courses(h / 2));
    for (const x of [a, b]) m.box(x, h / 2, .02, .16, h, .08, PAINT, WHITE, 'y', 'n');
  } else {
    const rows = [...new Set([0, h, ...holes.flatMap((q) => [q.y, q.y + q.h])])].sort((i, j) => i - j);
    const seed = r() * 40;
    for (let i = 1; i < rows.length; i++) for (const [x0, x1] of between(a, b, rows[i - 1], rows[i], holes)) m.quad([x0, rows[i - 1], 0], [x1, rows[i - 1], 0], [x1, rows[i], 0], [x0, rows[i], 0], [[x0, rows[i - 1]], [x1, rows[i - 1]], [x1, rows[i]], [x0, rows[i]]], PLASTER, s.tint, seed);
  }
  for (const q of holes) (q.door ? door(m, q, s.trim) : casement(m, q, s, s.wall === 'log' ? bulges(q, odd) : undefined));
}

/** One slope: x along the eaves, z from the ridge (0) down to `run`. */
function slope(m: Mesher, w: number, run: number, s: HouseSpec): void {
  const r = m.r, slate = s.roof === 'slate', tone: Rgb = slate ? [.44, .44, .43] : [.5, .5, .5];
  // boards show from below
  m.quad([-w / 2, -.05, 0], [w / 2, -.05, 0], [w / 2, -.05, run], [-w / 2, -.05, run], [[-w / 2, 0], [w / 2, 0], [w / 2, run], [-w / 2, run]], WOOD, shade(RAW, .7));
  const flat = () => m.quad([-w / 2, .04, run], [w / 2, .04, run], [w / 2, .04, 0], [-w / 2, .04, 0], [[run, -w / 2], [run, w / 2], [0, w / 2], [0, -w / 2]], slate ? SLATE : TIN, tone);
  if (!s.fine) { flat(); return; }
  m.either(() => {
  const wide = slate ? 1.05 : .62, long = slate ? 1.55 : run, cols = Math.ceil(w / wide), rows = Math.ceil(run / long), a = w / cols, b = run / rows;
  for (let j = rows - 1; j >= 0; j--) for (let i = 0; i < cols; i++) {
    const x = -w / 2 + i * a, slip = slate && r() < .07 ? .06 + r() * .1 : 0, c = shade(tone, .86 + r() * .26 + (r() < .06 ? .25 : 0));
    m.sheet(x, x + a + (slate ? .04 : 0), j * b, (j + 1) * b + (slate ? .09 : .02) + slip, .012, .045 + r() * .012, slate ? .15 : 9, slate ? .022 : 0, slate ? 4 : 1, slate ? SLATE : TIN, c);
    if (!slate) m.box(x, .05, j * b + b / 2, .025, .045, b, TIN, c, 'z', 'b');
  }
  }, flat);
}

/** The roof over w × d walls of height y, and its gables. */
function roof(m: Mesher, s: HouseSpec, y: number): number {
  const { w, d } = s, rise = d * .39, out = .45, pitch = Math.atan2(rise, d / 2), run = Math.hypot(rise, d / 2) + out, r = m.r;
  for (const side of [0, Math.PI]) m.at(0, y + rise + .08, 0, side, () => slope(m, w + 2 * out, run, s), pitch);
  m.at(0, y + rise + .13, 0, 0, () => { for (const side of [-1, 1]) m.box(0, -.035, side * .1, w + 2 * out, .02, .22, TIN, shade(RAW, .9), 'x', 'b'); });
  for (const side of [-1, 1]) m.at(side * w / 2, y, 0, side * Math.PI / 2, () => {
    const c = s.wall === 'log' ? RAW : s.trim, kind = s.wall === 'log' ? WOOD : PAINT, top = (x: number) => rise * (1 - Math.abs(x) / (d / 2));
    const boards = (n: number) => {
    const a = d / n, bright = s.wall === 'log' ? 1 : .95;
    for (let i = 0; i < n; i++) {
      const x0 = -d / 2 + i * a, x1 = x0 + a - (s.fine ? .006 : 0), z = .03 + (i % 2) * .014, tone = shade(c, bright * (.86 + r() * .24)), parts: [number, number][] = x0 < 0 && x1 > .01 ? [[x0, 0], [0, x1]] : [[x0, x1]];
      for (const [p, q] of parts) m.quad([p, -.02, z], [q, -.02, z], [q, top(q), z], [p, top(p), z], [[0, p], [0, q], [top(q), q], [top(p), p]], kind, tone);
    }
    };
    m.either(() => boards(Math.round(d / .17)), () => boards(6));
    m.box(0, -.02, .07, d + .1, .16, .1, PAINT, s.wall === 'log' ? s.trim : WHITE);
    if (!s.fine) return;
    // attic window, and lace along the edge of the roof
    m.at(0, rise * .22, .05, 0, () => casement(m, { x: 0, y: 0, w: .5, h: .55 }, { ...s, fine: false }));
    for (const half of [-1, 1]) m.at(0, rise + .05, out - .02, 0, () => m.at(half < 0 ? -run : 0, -.17, 0, 0, () => m.either(() => m.plate(lace(run, .2, .16), 0, .035, PAINT, s.trim), () => m.box(run / 2, .08, -.02, run, .2, .035, PAINT, s.trim))), 0, -half * pitch);
  });
  return rise;
}

function chimney(m: Mesher, x: number, y: number, z: number, tall: number): void {
  m.box(x, y + tall / 2, z, .52, tall, .52, BRICK, [.42, .2, .13], 'x', 'b');
  m.box(x, y + tall + .04, z, .64, .12, .64, BRICK, [.4, .2, .14], 'x');
  m.box(x, y + tall + .34, z, .66, .025, .66, TIN, RAW);
  for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.box(x + a * .25, y + tall + .22, z + b * .25, .025, .26, .025, TIN, DARK, 'y');
}

/** Windows spread over a wall. */
const spread = (long: number, n: number, w: number, h: number): Opening[] => Array.from({ length: n }, (_, i) => ({ x: ((i + .5) / n - .5) * long * .92, y: .82, w, h }));

/** Builds a house around the origin of the current frame, the ground at y = 0. Returns where its smoke leaves. */
export function house(m: Mesher, s: HouseSpec): [number, number, number] {
  const { w, d, h } = s, r = m.r, wide = .82 + r() * .16, high = 1.22 + r() * .14;
  const long = Math.max(2, Math.round(w / 2.7)), gable = Math.max(2, Math.round(d / 2.3));
  // foundation: rubble with lime wash, sinking into the slope
  for (const [x, z, a, yaw] of [[0, d / 2, w, 0], [0, -d / 2, w, Math.PI], [w / 2, 0, d, Math.PI / 2], [-w / 2, 0, d, -Math.PI / 2]]) m.at(x, 0, z, yaw, () => m.box(0, (BASE - s.deep) / 2, -.1, a + .24, BASE + s.deep, .34, PLASTER, [.42, .41, .38], 'x', 'bn'));
  m.at(0, BASE, 0, 0, () => {
    const back: Opening[] = spread(w, Math.max(1, long - 1), wide, high);
    m.at(0, 0, d / 2, 0, () => wall(m, w, s, spread(w, long, wide, high), false));
    m.at(0, 0, -d / 2, Math.PI, () => wall(m, w, s, s.fine ? back.slice(0, 1) : [], false));
    m.at(w / 2, 0, 0, Math.PI / 2, () => wall(m, d, s, spread(d, gable, wide, high), true));
    m.at(-w / 2, 0, 0, -Math.PI / 2, () => wall(m, d, s, s.fine && s.porch !== 'left' ? spread(d, 1, wide, high) : [], true));
    const rise = roof(m, s, h);
    chimney(m, -w * .16, h + rise * .55, d * .1, rise * .45 + .75);
    if (s.fine && r() < .7) m.either(() => antenna(m, w * .3, h + rise));
  });
  return [-w * .16, BASE + h + d * .39 + 1.2, d * .1];
}

function antenna(m: Mesher, x: number, y: number): void {
  m.box(x, y + 1.1, 0, .05, 2.4, .05, TIN, DARK, 'y');
  m.box(x, y + 2.15, 0, 1.1, .025, .025, TIN, RAW);
  for (let i = -3; i <= 3; i++) m.box(x + i * .16, y + 2.15, 0, .015, .015, .75 - Math.abs(i) * .05, TIN, RAW, 'z');
}

/** The boarded entrance against the back or the side of a house: lean-to, door, steps and a small roof. Grows towards +z. */
export function porch(m: Mesher, w: number, d: number, s: HouseSpec): void {
  const h = 2.25, lean: HouseSpec = { ...s, wall: 'board', tint: m.r() < .5 ? s.trim : [.4, .38, .34], fine: true };
  m.box(0, (BASE - s.deep) / 2, d / 2, w, BASE + s.deep, d, PLASTER, [.4, .39, .36], 'x', 'bn');
  m.at(0, BASE, d, 0, () => wall(m, w, { ...lean, h }, [{ x: -w * .18, y: .02, w: .86, h: 1.92, door: true }], false));
  for (const side of [-1, 1]) m.at(side * w / 2, BASE, d / 2, side * Math.PI / 2, () => wall(m, d, { ...lean, h }, side > 0 && d > 1.8 ? [{ x: 0, y: .95, w: .6, h: .8 }] : [], false));
  const pitch = .3, run = d / Math.cos(pitch) + .55;
  m.at(0, BASE + h + d * Math.tan(pitch) + .06, 0, 0, () => slope(m, w + .5, run, s), pitch);
  for (let i = 0; i < 3; i++) m.box(-w * .18, BASE - .1 - i * .17, d + .2 + i * .27, 1.3, .05, .3, WOOD, shade(RAW, 1.1));
  for (const x of [-.6, .6]) m.box(-w * .18 + x, BASE - .3, d + .45, .06, .5, .8, WOOD, DARK, 'z');
}

/** Barn, bath house or privy of upright grey boards with a tin or slate roof leaning to the back. Door at +z. */
export function shed(m: Mesher, w: number, d: number, h: number, roofOf: 'slate' | 'tin', deep: number): void {
  const r = m.r, lower = h * .78;
  const boards = (long: number, top: (x: number) => number, gap: [number, number] | null) => {
    const n = Math.round(long / .19), a = long / n;
    for (let i = 0; i < n; i++) {
      const x = -long / 2 + (i + .5) * a;
      if (gap && x > gap[0] && x < gap[1]) continue;
      const y1 = top(x) + .04, y0 = -deep;
      m.box(x, (y0 + y1) / 2, (r() - .5) * .02, a - .012 - r() * .012, y1 - y0, .03, WOOD, shade(RAW, .75 + r() * .4), 'y', 'nb');
    }
  };
  const gate = Math.min(w * .3, 1.1);
  m.at(0, 0, d / 2, 0, () => {
    boards(w, () => h, [-gate, gate]);
    for (const side of gate > .7 ? [-1, 1] : [0]) {
      const a = side ? gate : gate * 2;
      for (let i = 0; i < 4; i++) m.box(side * gate / 2 + (i - 1.5) * a / 4, h * .43, .05, a / 4 - .01, h * .86, .035, WOOD, shade([.5, .46, .42], .8 + r() * .3), 'y');
      for (const y of [.2, .7]) m.box(side * gate / 2, h * y, .085, a * .92, .12, .03, WOOD, DARK);
    }
    m.box(0, h * .93, .02, gate * 2 + .2, h * .14, .05, WOOD, RAW);
  });
  m.at(0, 0, -d / 2, Math.PI, () => boards(w, () => lower, null));
  for (const side of [-1, 1]) m.at(side * w / 2, 0, 0, side * Math.PI / 2, () => boards(d, (x) => (h + lower) / 2 - side * x / d * (h - lower), null));
  const pitch = Math.atan2(h - lower, d), run = d / Math.cos(pitch) + .7;
  m.at(0, h + .1 + .35 * Math.tan(pitch), d / 2 + .35, Math.PI, () => slope(m, w + .5, run, { roof: roofOf, fine: true } as HouseSpec), pitch);
}
