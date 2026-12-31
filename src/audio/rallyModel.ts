// What a stripped rally car adds to its engine, minus the Web Audio: the whine of straight-cut gears and stones
// against the bare floor. Sound only; nothing here touches the drive.
import { clamp, ramp } from './mix';

export interface RallySound {
  /** Tooth-mesh frequency of the gear in use (Hz) and of the final drive; loudness 0..1. */
  gear: number;
  final: number;
  whine: number;
}

/** Straight-cut gears sing with the speed of their shafts, loudest under load, and fall silent while shifting. */
export function gearWhine(o: { wheelRadS: number; gear: number; finalDrive: number; load: number; shifting: boolean }): RallySound {
  const shaft = Math.abs(o.wheelRadS) / (2 * Math.PI) * o.finalDrive; // gearbox output, turns per second
  const teeth = 31 - 3 * clamp(o.gear, 1, 5); // the driven wheel gets smaller with every gear
  return {
    gear: shaft * teeth, final: shaft * 11,
    whine: o.gear === 0 || o.shifting ? 0 : ramp(shaft, 4, 45) * (.45 + .55 * clamp(o.load, 0, 1)),
  };
}

/** Stones that hit the floor per second, and how hard (0..1). Damp forest floor throws few of them. */
export function stoneRate(wheels: readonly { inContact: boolean; surface: string; soilEarth: number; latSlipCms: number; longSlipCms: number }[], kmh: number): { rate: number; force: number } {
  let loose = 0, slip = 0;
  for (const w of wheels) {
    if (!w.inContact || (w.surface !== 'gravel' && w.surface !== 'dirt')) continue;
    loose += .25 * (1 - .94 * clamp(w.soilEarth, 0, 1));
    slip += .25 * ramp(Math.hypot(w.latSlipCms, w.longSlipCms), 150, 900);
  }
  const speed = ramp(kmh, 18, 120);
  return { rate: loose * (28 * speed + 20 * slip * ramp(kmh, 5, 40)), force: clamp(.25 + .6 * speed + .3 * slip, 0, 1) };
}

/** One stone on sheet metal: a short click and a few badly damped modes of the panel. `r` returns 0..1. */
export function stoneHit(sampleRate: number, r: () => number): Float32Array<ArrayBuffer> {
  const n = Math.floor(sampleRate * (.07 + .08 * r())), out = new Float32Array(n), base = 260 + 520 * r();
  const modes = [1, 1.59 + r() * .2, 2.41 + r() * .3, 3.7 + r() * .6, 5.9 + r()].map((k, i) => ({ w: 2 * Math.PI * base * k / sampleRate, a: (.3 + r()) / (1 + i * .55), d: (55 + 45 * i + 40 * r()) / sampleRate }));
  let peak = 1e-6, dull = 0;
  for (let i = 0; i < n; i++) {
    dull += ((r() * 2 - 1) - dull) * .55;
    let v = dull * Math.exp(-i / (sampleRate * .0022)) * 1.3;
    for (const m of modes) v += m.a * Math.sin(m.w * i) * Math.exp(-m.d * i);
    out[i] = v * Math.min(1, i / (sampleRate * .0015)) * Math.min(1, (n - i) / 200);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < n; i++) out[i] /= peak;
  return out;
}

/** Transfer curve that roughens the engine: a little lopsided, so it adds even and odd overtones, and never louder than 1. */
export function rasp(amount: number, points = 1024): Float32Array<ArrayBuffer> {
  const out = new Float32Array(points), k = 1 + 5 * amount, bias = .18 * amount, zero = Math.tanh(k * bias), top = Math.tanh(k * (1 + bias)) - zero;
  for (let i = 0; i < points; i++) {
    const x = i / (points - 1) * 2 - 1;
    out[i] = clamp((Math.tanh(k * (x + bias)) - zero) / top, -1, 1);
  }
  return out;
}

/** A stone against the sill: a dull knock with a short rattle after it. */
export function stoneThud(sampleRate: number, r: () => number): Float32Array<ArrayBuffer> {
  const n = Math.floor(sampleRate * .42), out = new Float32Array(n), f = 74 + 26 * r(), ring = 310 + 160 * r();
  let dull = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate, late = Math.max(0, t - .06);
    dull += ((r() * 2 - 1) - dull) * .22;
    out[i] = Math.min(1, t * 900) * (Math.sin(6.283 * f * t * (1 - t * .5)) * Math.exp(-t * 15) + dull * 1.7 * Math.exp(-t * 34) + Math.sin(6.283 * ring * t) * .16 * Math.exp(-t * 26) + (late ? dull * .35 * Math.exp(-late * 14) : 0));
  }
  const peak = out.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-6);
  for (let i = 0; i < n; i++) out[i] = out[i] / peak * Math.min(1, (n - i) / 400);
  return out;
}

/** What the right foot does to the engine's voice. `load` 0..1; `boom` is strongest where the tin body hums along (3000-4500 rpm). */
export function enginePush(rpm: number, load: number): { volume: number; boom: number } {
  const hum = Math.exp(-(((rpm - 3700) / 1500) ** 2));
  return { volume: .72 + .5 * load, boom: (.12 + .88 * load) * (.45 + .55 * hum) * Math.min(1, rpm / 1500) };
}

/** How a stone of `size` 0 (gravel) .. 1 (a fist) sounds against the floor: always dull, big ones deep and hard. */
export function stoneKnock(size: number): { heavy: boolean; pitch: number; tone: number; level: number } {
  const heavy = size > .45;
  return { heavy, pitch: heavy ? 1.5 - .75 * size : .85 - .5 * size, tone: 850 - 520 * size, level: .22 + .78 * size };
}

/** Transfer curve that leaves quiet sound alone and never lets anything past `ceiling`. */
export function softClip(ceiling: number, points = 2049): Float32Array<ArrayBuffer> {
  const out = new Float32Array(points);
  for (let i = 0; i < points; i++) out[i] = ceiling * Math.tanh((i / (points - 1) * 2 - 1) / ceiling);
  return out;
}

/** Takes the clicks out of a gravel recording, in place: above 900 Hz no grain may stand out of the hiss around it. */
export function smoothGrains(x: Float32Array, sampleRate: number): void {
  const n = x.length, low = Float32Array.from(x), a = 1 - Math.exp(-2 * Math.PI * 900 / sampleRate);
  // there and back twice, so that the two bands stay in step
  for (let pass = 0; pass < 2; pass++) {
    let q = low[0];
    for (let i = 0; i < n; i++) low[i] = q += (low[i] - q) * a;
    for (let i = n - 1; i >= 0; i--) low[i] = q += (low[i] - q) * a;
  }
  const sum = new Float64Array(n + 1);
  const loudness = (half: number) => (i: number) => { const p = Math.max(0, i - half), q = Math.min(n, i + half); return Math.sqrt((sum[q] - sum[p]) / (q - p)); };
  const even = (band: Float32Array, short: number) => {
    for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + band[i] ** 2;
    const now = loudness(Math.round(short * sampleRate)), around = loudness(Math.round(.2 * sampleRate));
    const gain = Float32Array.from(band, (_, i) => Math.min(1, .8 * around(i) / (now(i) + 1e-9)));
    for (let i = 0; i < n; i++) band[i] *= gain[i];
  };
  const high = Float32Array.from(x, (v, i) => v - low[i]);
  even(high, .0015);
  even(high, .0015);
  even(low, .012);
  for (let i = 0; i < n; i++) x[i] = low[i] + high[i];
}

/** What the tyres do to loose ground when the car slides: `dig` pushes it aside, `spray` is what flies off. All 0..1. */
export function slideSound(wheels: readonly { inContact: boolean; surface: string; soilEarth: number; latSlipCms: number; longSlipCms: number }[], kmh: number): { dig: number; spray: number } {
  let dig = 0, spray = 0;
  for (const w of wheels) {
    if (!w.inContact || (w.surface !== 'gravel' && w.surface !== 'dirt')) continue;
    const slip = ramp(Math.hypot(w.latSlipCms, w.longSlipCms), 130, 950) * .25;
    dig += slip;
    spray += slip * (1 - .75 * clamp(w.soilEarth, 0, 1));
  }
  const moving = .35 + .65 * ramp(kmh, 5, 70);
  return { dig: dig * moving, spray: spray * moving };
}

/** Seamless loop of earth being shoved along: deep noise that heaves and catches, never twice the same way. */
export function digLoop(sampleRate: number, r: () => number, seconds = 5): Float32Array<ArrayBuffer> {
  const n = Math.floor(sampleRate * seconds), out = new Float32Array(n), a = 1 - Math.exp(-2 * Math.PI * 210 / sampleRate), b = 1 - Math.exp(-2 * Math.PI * 45 / sampleRate);
  const heave = Array.from({ length: Math.round(seconds * 13) }, () => .35 + .65 * r());
  let one = 0, two = 0, deep = 0;
  // the second time round the filters have settled, so that the end runs into the beginning
  const noise = Float32Array.from({ length: n }, () => r() * 2 - 1);
  for (let i = 0; i < 2 * n; i++) {
    const k = i % n, t = k / n * heave.length, h = Math.floor(t), u = (1 - Math.cos((t - h) * Math.PI)) / 2;
    one += (noise[k] - one) * a;
    two += (one - two) * a;
    deep += (two - deep) * b;
    out[k] = (two - deep) * (heave[h] * (1 - u) + heave[(h + 1) % heave.length] * u);
  }
  return level(out, .16);
}

/** Seamless loop of pebbles in their hundreds, each a dull little knock: together they crunch, none of them clicks. */
export function sprayLoop(sampleRate: number, r: () => number, seconds = 6): Float32Array<ArrayBuffer> {
  const n = Math.floor(sampleRate * seconds), out = new Float32Array(n);
  let at = 0;
  while (at < n) {
    at += -Math.log(1 - r()) / 420 * sampleRate;
    const size = r() ** 1.8, w = 2 * Math.PI * (1700 - 1300 * size) * (.85 + .3 * r()) / sampleRate, fade = 1 / ((.004 + .012 * size) * sampleRate), rise = .0016 * sampleRate, loud = (.25 + .75 * size) * (.5 + .5 * r()), phase = r() * 6.283;
    for (let j = 0, long = 6 / fade; j < long; j++) out[(Math.floor(at) + j) % n] += loud * (1 - Math.exp(-j / rise)) * Math.exp(-j * fade) * Math.sin(phase + w * j);
  }
  return level(out, .16);
}

/** To a loudness (rms), with single peaks rounded off. */
function level(x: Float32Array<ArrayBuffer>, rms: number): Float32Array<ArrayBuffer> {
  const k = rms / Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
  return x.map((v) => .6 * Math.tanh(v * k / .6));
}
