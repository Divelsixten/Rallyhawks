// What a crash sounds like, minus the Web Audio: a blow against the body, sheet metal that folds, parts that fall on the
// road, glass, and what rattles ever after. Each sample is made in code from `r` = a random number 0..1, so no two are
// alike; crashMix decides how loud each one plays.
import type { Pane } from '../game/events';
import { clamp, ramp } from './mix';
import { buffer, finish, ping, ring, type Mode, type Sound } from './strike';

/** The blow itself: most of a ton that stops, felt more than heard. */
export function bodyThump(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .5), f = 64 + 18 * r(), box = 128 + 40 * r(), a = 1 - Math.exp(-2 * Math.PI * 260 / sampleRate);
  let one = 0, two = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    one += (r() * 2 - 1 - one) * a;
    two += (one - two) * a;
    // the pitch drops as the metal gives way
    out[i] = Math.sin(6.283 * (f * t + 2.2 * (1 - Math.exp(-t * 22)))) * Math.exp(-t * 11) + .45 * Math.sin(6.283 * box * t + 1) * Math.exp(-t * 19) + 3.6 * two * Math.exp(-t * 26);
  }
  return finish(out, sampleRate, .06, 1.2);
}

/**
 * Sheet metal that folds. It doesn't ring like a bell: it gives way in hundreds of small buckles, in the first instant all
 * at once, then in one or more further folds, each with its own tones because the sheet has a new shape by then.
 */
export function crunch(sampleRate: number, r: () => number, hard: number): Sound {
  const long = .4 + .75 * hard, out = buffer(sampleRate, long), folds = [{ at: 0, level: 1, fade: .035 + .045 * hard }];
  for (let k = 0, at = 0; k < 1 + Math.round(hard * 3); k++) {
    at += (.045 + .07 * r()) * (1 + .22 * k);
    folds.push({ at, level: (.42 + .4 * r()) * .8 ** k, fade: .035 + .055 * (.4 + .6 * r()) * (.5 + hard) });
  }
  for (const { at, level, fade } of folds) {
    const from = Math.floor(at * sampleRate), n = Math.min(out.length - from, Math.floor((fade * 6 + .12) * sampleRate));
    if (n < 200) continue;
    const push = new Float32Array(n), rough = new Float32Array(n);
    for (let t = 0; ;) {
      const now = Math.exp(-t / fade);
      t += -Math.log(1 - r()) / (35 + 1500 * now);
      const i = Math.floor(t * sampleRate);
      if (i >= n - 1) break;
      // many small buckles and a few big ones
      const size = Math.min(6, .35 * (1 - r()) ** -.55) * Math.exp(-t / fade) ** .8 * (r() < .5 ? -1 : 1);
      push[i] += size;
      push[i + 1] -= size * .55;
      rough[i] += Math.abs(size);
    }
    // a panel between its folds: low tones that boom shortly, high ones that only tick
    const base = (140 + 90 * r()) * (1.15 - .35 * hard), modes: Mode[] = [];
    for (let m = 0; m < 22; m++) {
      const hz = base * (1 + m * .62 + m * m * .045) * (.9 + .2 * r());
      modes.push({ hz, level: (.5 + r()) * Math.min(1, (600 / hz) ** .7), long: (.006 + .02 * Math.min(1, 420 / hz)) * (.7 + .6 * r()) });
    }
    ring(out, push, from, modes, sampleRate, level);
    // paint, seams and fillers tear along
    const hold = Math.exp(-1 / (.0035 * sampleRate)), a = 1 - Math.exp(-2 * Math.PI * (1700 + 900 * hard + 900 * r()) / sampleRate), b = 1 - Math.exp(-2 * Math.PI * 350 / sampleRate);
    let env = 0, one = 0, two = 0, low = 0;
    for (let i = 0; i < n; i++) {
      env = env * hold + rough[i] * .12;
      one += ((r() * 2 - 1) * env - one) * a;
      two += (one - two) * a;
      low += (two - low) * b;
      out[from + i] += (two - low) * level * 1.5;
    }
  }
  return finish(out, sampleRate, .05, 2.6);
}

/** What has come loose falls on the road, bounces and comes to rest. */
export function debris(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, 1.6);
  for (let k = 0; k < 11; k++) {
    const big = r() ** 2, hz = 2900 - 2100 * big + 500 * r(), long = .0035 + .011 * big;
    let at = .08 + .5 * r() ** 1.3, gap = .1 + .13 * r(), level = .3 + .7 * big;
    for (let b = 0; b < 7 && at < 1.5 && level > .03; b++) {
      ping(out, at, hz * (.94 + .12 * r()), long, level, r, sampleRate, 5);
      const from = Math.floor(at * sampleRate);
      let dull = 0;
      for (let i = 0, n = Math.min(out.length - from, .02 * sampleRate); i < n; i++) {
        dull += (r() * 2 - 1 - dull) * (.55 - .35 * big);
        out[from + i] += dull * 2.2 * level * Math.exp(-i / (.003 * sampleRate));
      }
      at += gap;
      gap *= .55 + .18 * r();
      level *= .42 + .25 * r();
    }
  }
  return finish(out, sampleRate, .1);
}

/** Metal dragged along something hard: it catches and lets go, rough, without a tune. */
export function scrape(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, 1.1), push = new Float32Array(out.length), steps = Array.from({ length: 48 }, () => .25 + .75 * r() ** 1.4);
  let slow = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate, s = t / 1.1 * (steps.length - 1), k = Math.floor(s), u = s - k, rub = steps[k] * (1 - u) + (steps[k + 1] ?? .3) * u;
    slow += (r() * 2 - 1 - slow) * .35;
    push[i] = (slow + (r() < .012 ? (r() * 2 - 1) * 5 : 0)) * rub * Math.min(1, t / .03) * Math.min(1, (1.1 - t) / .45);
  }
  const modes = Array.from({ length: 18 }, (_, m): Mode => ({ hz: 330 * 1.155 ** m * (.9 + .2 * r()), level: (.5 + r()) * (m < 4 ? .7 : 1), long: .0022 + .004 * r() }));
  ring(out, push, 0, modes, sampleRate, 1);
  return finish(out, sampleRate, .1);
}

/** A laminated windscreen gives: one dry snap, no ringing, then the cracks run on in ticks. */
export function glassCrack(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .5), n = Math.floor(.03 * sampleRate);
  let dull = 0;
  for (let i = 0; i < n; i++) {
    dull += (r() * 2 - 1 - dull) * .5;
    out[i] += dull * 1.5 * Math.exp(-i / (.0032 * sampleRate));
  }
  ping(out, 0, 620 + 200 * r(), .009, .9, r, sampleRate, 4);
  ping(out, .0015, 2300 + 700 * r(), .005, .8, r, sampleRate, 3);
  for (let t = .012, gap = .006; t < .42; t += gap * (.4 + 1.2 * r()), gap *= 1.16) ping(out, t, 2600 + 3200 * r(), .0016 + .0022 * r(), (.12 + .5 * r() ** 2) * Math.exp(-t * 5), r, sampleRate, 2);
  return finish(out, sampleRate, .03);
}

/** A tempered pane bursts into thousands of crumbs, which then patter down for a second. */
export function glassBurst(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, 1.5), a = 1 - Math.exp(-2 * Math.PI * 2600 / sampleRate);
  let low = 0;
  for (let i = 0, n = .35 * sampleRate; i < n; i++) {
    const t = i / sampleRate, x = r() * 2 - 1;
    low += (x - low) * a;
    out[i] += (x - low) * .95 * (Math.exp(-t / .012) + .3 * Math.exp(-t / .085));
  }
  ping(out, 0, 420 + 160 * r(), .012, .7, r, sampleRate, 3);
  for (let t = .001; t < 1.4;) {
    const now = Math.exp(-t / .055), fall = Math.exp(-(((t - .34) / .2) ** 2)) * .55 + Math.exp(-t / .5) * .2;
    t += -Math.log(1 - r()) / (1500 * now + 330 * fall + 5);
    const big = r() ** 3;
    ping(out, t, 3000 + 5600 * r() * (1 - .5 * big), .0025 + .011 * big, (.16 + .5 * big) * (now + .75 * fall + .03), r, sampleRate, 2);
  }
  return finish(out, sampleRate, .15);
}

/** A lamp glass: a pop and a few shards that tinkle. */
export function lampTinkle(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .75);
  for (let i = 0, n = .02 * sampleRate; i < n; i++) out[i] += (r() * 2 - 1) * .7 * Math.exp(-i / (.0025 * sampleRate));
  ping(out, 0, 1150 + 300 * r(), .006, .8, r, sampleRate, 3);
  for (let k = 0; k < 26; k++) {
    const t = .004 + .5 * r() ** 2.1;
    ping(out, t, 3000 + 4200 * r(), .004 + .016 * r() ** 2, (.15 + .55 * r() ** 1.6) * Math.exp(-t * 4.2), r, sampleRate, 3);
  }
  return finish(out, sampleRate, .1);
}

/** A bent panel that taps against its neighbour once or twice: thin, short, not bright. */
export function looseTin(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .16), hz = 420 + 420 * r();
  ping(out, 0, hz, .014, 1, r, sampleRate, 5);
  if (r() < .7) ping(out, .018 + .03 * r(), hz * (.97 + .06 * r()), .011, .35 + .3 * r(), r, sampleRate, 5);
  return finish(out, sampleRate, .03);
}

export interface CrashMix { thump: number; crunch: number; /** Take the folding of a hard hit. */ hard: boolean; debris: number; scrape: number; pitch: number }
/** How loud each layer plays. `kmh` = speed lost in the hit, `depth` of the new dent (m), `rub` 0..1 paint lost. */
export function crashMix(kmh: number, depth: number, rub: number): CrashMix {
  const force = ramp(kmh, 4, 75), dent = ramp(depth, 0, .14), blow = clamp(.55 * force + .55 * dent, 0, 1);
  return {
    thump: .16 + .74 * force ** .8,
    crunch: dent > 0 ? .1 + .75 * blow ** .85 : 0,
    hard: blow > .45,
    debris: .34 * ramp(blow, .4, 1),
    // a deep dent is a blow, not a scrape
    scrape: rub * (.16 + .3 * Math.sqrt(force)) * (1 - .8 * dent),
    // a big fold is a low one
    pitch: 1.16 - .28 * blow,
  };
}

/** Wear of the body by one hit, for the rattling: never more than 1 in all. */
export const wear = (total: number, depth: number): number => total + (1 - total) * clamp(depth * 2.2, 0, .5);

/** How open the cabin is, 0..1, without these windows. */
export const draught = (gone: Iterable<Pane>): number => Math.min(1, [...gone].reduce((sum, p) => sum + (p.startsWith('door') ? .45 : p === 'rear' ? .3 : p === 'windscreen' ? .6 : .2), 0));

/** Taps per second and their loudness of whatever has come loose; `shake` = how fast the wheels jump (m/s). */
export function rattle(total: number, shake: number): { rate: number; level: number } {
  const on = ramp(shake, .12, 1.3);
  return { rate: total > .02 ? (1 + 6 * total) * on : 0, level: (.25 + .75 * on) * (.3 + .7 * total) };
}
