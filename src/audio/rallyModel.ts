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

/** Dry boards giving way: a crack, then splinters and pieces that clatter to the ground (mono, peak 1). */
export function woodBreak(sampleRate: number, r: () => number): Float32Array<ArrayBuffer> {
  const n = Math.floor(sampleRate * .75), out = new Float32Array(n);
  const knocks = Array.from({ length: 11 }, (_, i) => ({ at: i < 3 ? r() * .025 : .04 + r() ** 1.6 * .55, f: 170 + 640 * r(), a: i < 3 ? 1 : .15 + .4 * r(), d: 26 + 50 * r() }));
  for (const k of knocks) {
    const from = Math.floor(k.at * sampleRate);
    let dull = 0;
    for (let i = from; i < n; i++) {
      const t = (i - from) / sampleRate;
      if (t > .25) break;
      dull += ((r() * 2 - 1) - dull) * .4;
      out[i] += k.a * Math.min(1, t * 3000) * (dull * 1.6 * Math.exp(-t * 85) + (Math.sin(6.283 * k.f * t) * .6 + Math.sin(6.283 * k.f * 2.7 * t) * .3) * Math.exp(-t * k.d));
    }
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
