// Rain, wind, wet tyres and thunder, minus the Web Audio: how loud each is, and the sounds themselves.
import { clamp, ramp } from './mix';
import { buffer, finish, ping, type Sound } from './strike';

export interface Weathered {
  rain: number; wet: number; wind: number; kmh: number;
  /** Heard from the seat, and the share of the cabin that is open (windows gone). */
  inside: boolean; open: number;
  wheels: readonly { inContact: boolean; surface: string; soilEarth: number; deep?: number }[];
}
/** Loudness of each layer, 0 = silent. */
export interface WeatherMix { /** Rain all around. */ rain: number; /** Drumming on the roof, ticking on the glass. */ roof: number; glass: number; /** Tyres on a wet road, tyres in a puddle. */ hiss: number; slosh: number; wind: number }

/** How much a wet ground hisses under a tyre: concrete most, soil swallows it. */
const HISS: Record<string, number> = { tarmac: 1, rock: 1, gravel: .5, dirt: .3, grass: .25 };

export function weatherMix(w: Weathered): WeatherMix {
  let hiss = 0, slosh = 0;
  for (const q of w.wheels) {
    if (!q.inContact) continue;
    hiss += .25 * (HISS[q.surface] ?? 0) * (1 - .75 * clamp(q.soilEarth, 0, 1));
    slosh += .25 * ramp(q.deep ?? 0, .003, .05);
  }
  const fast = ramp(w.kmh, 8, 130), out = w.inside ? .38 + .62 * clamp(w.open, 0, 1) : 1, in_ = w.inside ? 1 : .1, rain = clamp(w.rain, 0, 1) ** .8;
  return {
    rain: .85 * rain * out,
    // at speed the wind drives the rain against the windscreen
    roof: 1.15 * rain * in_, glass: rain * in_ * (.4 + .7 * ramp(w.kmh, 0, 110)),
    hiss: 1.5 * w.wet * hiss * fast ** 1.25 * (w.inside ? .7 : 1), slosh: 2.2 * slosh * ramp(w.kmh, 4, 75) ** 1.2,
    wind: .55 * clamp(w.wind - 1, 0, 1.6) * out,
  };
}

/** A flash `far` metres away: seconds until it is heard, how loud, nothing above `bright` (Hz), and whether it cracks or only rolls. */
export function thunderAt(far: number): { late: number; level: number; bright: number; near: boolean } {
  const d = Math.max(0, far) || 0;
  return { late: d / 340, level: 1.5 / (1 + d / 900), bright: 190 + 9000 * Math.exp(-d / 520), near: d < 1300 };
}

/** To a loudness (rms), with single peaks rounded off. */
function even(x: Sound, rms: number): Sound {
  let sum = 0;
  for (const v of x) sum += v * v;
  const k = rms / Math.sqrt(sum / x.length + 1e-12);
  for (let i = 0; i < x.length; i++) x[i] = .7 * Math.tanh(x[i] * k / .7);
  return x;
}
const pole = (hz: number, sampleRate: number): number => 1 - Math.exp(-2 * Math.PI * hz / sampleRate);

/** Seamless noise between two pitches; `swell` 0..1: how much its loudness wanders, `pace` times a second. */
function band(sampleRate: number, r: () => number, seconds: number, low: number, high: number, swell = 0, pace = 5): Sound {
  const out = buffer(sampleRate, seconds), n = out.length, noise = Float32Array.from({ length: n }, () => r() * 2 - 1), a = pole(high, sampleRate), b = pole(low, sampleRate);
  const waves = Array.from({ length: Math.max(3, Math.round(seconds * pace)) }, () => 1 - swell * r());
  let one = 0, two = 0, base = 0;
  // the second time round the filters have settled, so that the end runs into the beginning
  for (let i = 0; i < 2 * n; i++) {
    const k = i % n, t = k / n * waves.length, h = Math.floor(t), u = (1 - Math.cos((t - h) * Math.PI)) / 2;
    one += (noise[k] - one) * a;
    two += (one - two) * a;
    base += (two - base) * b;
    out[k] = (two - base) * (waves[h] * (1 - u) + waves[(h + 1) % waves.length] * u);
  }
  return out;
}

/** Strews `each` second as many drops over a loop: every one a few tones between `low` and `high` that die away at once. */
function drops(out: Sound, sampleRate: number, r: () => number, each: number, low: number, high: number, long: number, level: number): void {
  const n = out.length;
  for (let at = 0; (at += -Math.log(1 - r()) / each * sampleRate) < n;) {
    const size = r() ** 2.2, hz = (high - (high - low) * size) * (.85 + .3 * r()), loud = level * (.15 + .85 * size), rise = (.0005 + .0008 * size) * sampleRate;
    for (const [k, share] of [[1, 1], [1.72 + .3 * r(), .45]] as const) {
      const w = 2 * Math.PI * Math.min(hz * k / sampleRate, .42), fade = k / (long * (.5 + size) * sampleRate), phase = r() * 6.283;
      for (let j = 0, end = Math.min(n, 6 / fade); j < end; j++) out[(Math.floor(at) + j) % n] += loud * share * (1 - Math.exp(-j / rise)) * Math.exp(-j * fade) * Math.sin(phase + w * j);
    }
  }
}

/** Rain on the land around: an even rush with the nearest drops just standing out of it. */
export function rainLoop(sampleRate: number, r: () => number): Sound {
  const out = even(band(sampleRate, r, 7, 420, 5200, .25, 1.4), .11);
  drops(out, sampleRate, r, 260, 900, 4200, .004, .09);
  return even(out, .12);
}
/** Rain on the thin roof over your head: each drop a dull little drum beat, hundreds of them a roll. */
export function roofLoop(sampleRate: number, r: () => number): Sound {
  const out = even(band(sampleRate, r, 7, 90, 700, .3, 2), .03);
  drops(out, sampleRate, r, 210, 210, 950, .011, .3);
  drops(out, sampleRate, r, 9, 120, 260, .03, .5);
  return even(out, .12);
}
/** Drops against glass: short, brighter, harder. */
export function glassLoop(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, 6);
  drops(out, sampleRate, r, 85, 1100, 3400, .0045, .5);
  return even(out, .07);
}
/** Water torn off the road by the tread. */
export const hissLoop = (sampleRate: number, r: () => number): Sound => even(band(sampleRate, r, 5, 900, 5600, .35, 17), .11);
/** Moving air, and water that rolls along under the floor. */
export const airLoop = (sampleRate: number, r: () => number): Sound => even(band(sampleRate, r, 6, 60, 1500, .5, 3), .13);

/** A wheel hits a puddle: the water slams against the wheel arch, then patters down again. */
export function splash(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .85), deep = 62 + 22 * r(), sheet = .035 + .03 * r();
  let low = 0, two = 0, dull = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate, x = r() * 2 - 1, k = pole(500 + 3800 * Math.exp(-t / .09), sampleRate);
    low += (x - low) * k;
    two += (low - two) * k;
    dull += (x - dull) * .03;
    out[i] = two * (1 - Math.exp(-t / .006)) * (Math.exp(-t / sheet) * 1.6 + .32 * Math.exp(-t / .22)) + dull * 3.2 * Math.exp(-t / .05)
      + .75 * Math.sin(6.283 * deep * (t - .7 * t * t)) * (1 - Math.exp(-t / .004)) * Math.exp(-t / .055);
  }
  for (let k = 0; k < 34; k++) ping(out, .05 + .6 * r() ** 1.5, 380 + 1500 * r(), .005 + .008 * r(), .11 * (.3 + .7 * r()), r, sampleRate, 1);
  return finish(out, sampleRate, .2, 1.4);
}

/**
 * Thunder is the sound of a channel kilometres long, and each bend of it arrives on its own. `claps`: when (s), how hard and
 * how long (s) each of them is; `edge` 0..1: the tearing crack of a near one.
 */
function thunder(sampleRate: number, r: () => number, seconds: number, claps: [at: number, hard: number, long: number][], edge: number): Sound {
  const out = buffer(sampleRate, seconds), loud = new Float32Array(out.length), rip = new Float32Array(out.length);
  for (const [at, hard, long] of claps) for (let i = Math.floor(at * sampleRate); i < out.length; i++) {
    const t = i / sampleRate - at, e = hard * (1 - Math.exp(-t / (.004 + .1 * long * (1 - edge)))) * Math.exp(-t / long);
    if (t > long * 9) break;
    loud[i] += e;
    if (edge) rip[i] += hard * Math.exp(-t / (.02 + .05 * long));
  }
  const a = pole(95, sampleRate), b = pole(340, sampleRate), c = pole(5200, sampleRate), floor = pole(24, sampleRate);
  let d1 = 0, d2 = 0, m1 = 0, m2 = 0, h1 = 0, h2 = 0, rest = 0, grain = 0;
  for (let i = 0; i < out.length; i++) {
    const x = r() * 2 - 1;
    d1 += (x - d1) * a; d2 += (d1 - d2) * a; rest += (d2 - rest) * floor;
    m1 += (x - m1) * b; m2 += (m1 - m2) * b;
    // the crack is torn, not smooth: bursts a few thousandths of a second long
    if (r() < 260 / sampleRate) grain = .3 + 1.4 * r();
    grain *= 1 - 90 / sampleRate;
    h1 += (x * grain - h1) * c; h2 += (h1 - h2) * .04;
    out[i] = loud[i] * ((d2 - rest) * 15 + (m2 - d2) * 4.5) + rip[i] * (h1 - h2) * 5 * edge;
  }
  return finish(out, sampleRate, Math.min(2.5, seconds / 3), 1.6);
}

/** Close by: it tears, bangs, and rumbles away. */
export function crackle(sampleRate: number, r: () => number): Sound {
  const claps: [number, number, number][] = [[0, .55, .05], [.07 + .1 * r(), 1, .3]];
  for (let at = .3, n = 5 + Math.floor(3 * r()); n > 0; n--) claps.push([at += .12 + .5 * r(), .55 * Math.exp(-at / 2) * (.5 + .7 * r()), .3 + .5 * r()]);
  return thunder(sampleRate, r, 6, claps, 1);
}
/** Far away: only the deep part comes through, rolling to and fro for a long time. */
export function roll(sampleRate: number, r: () => number): Sound {
  const claps: [number, number, number][] = [], top = 1 + 1.6 * r();
  for (let at = 0, n = 9 + Math.floor(5 * r()); n > 0; n--) { claps.push([at, (.35 + .65 * r()) * Math.exp(-(((at - top) / 2.6) ** 2)) + .05, .45 + .7 * r()]); at += .25 + .8 * r(); }
  return thunder(sampleRate, r, 10, claps, 0);
}
