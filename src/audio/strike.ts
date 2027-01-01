// What every blow is made of: things that ring when they are struck, and a clean beginning and end.
export type Sound = Float32Array<ArrayBuffer>;
/** One way a thing rings: pitch (Hz), loudness, and seconds until it has died down to a third. */
export interface Mode { hz: number; level: number; long: number }

/** Rings `modes` with the knocks in `push` (times `gain`) from sample `from` on, and adds the sound to `out`. */
export function ring(out: Float32Array, push: Float32Array, from: number, modes: Mode[], sampleRate: number, gain: number): void {
  const n = Math.min(push.length, out.length - from);
  let first = 0, last = n - 1;
  while (first < n && !push[first]) first++;
  while (last > first && !push[last]) last--;
  for (const { hz, level, long } of modes) {
    if (hz > sampleRate * .45) continue;
    const w = 2 * Math.PI * hz / sampleRate, d = Math.exp(-1 / (long * sampleRate)), a = 2 * d * Math.cos(w), b = d * d, k = level * Math.sin(w) * gain;
    let one = 0, two = 0;
    // after the last knock only until it has died away
    const end = Math.min(n, last + Math.ceil(9 * long * sampleRate));
    for (let i = first; i < end; i++) {
      const y = a * one - b * two + push[i];
      two = one;
      one = y;
      out[from + i] += k * y;
    }
  }
}

/** A small thing struck once at `at` (s): a few tones that die away. */
export function ping(out: Float32Array, at: number, hz: number, long: number, level: number, r: () => number, sampleRate: number, tones = 3): void {
  const from = Math.floor(at * sampleRate), soft = Math.exp(-1 / (.00025 * sampleRate));
  for (let m = 0; m < tones; m++) {
    const w = 2 * Math.PI * hz * (1 + m * (.55 + .35 * r())) / sampleRate, fade = (1 + .7 * m) / (long * sampleRate), phase = r() * 6.283, n = Math.min(out.length - from, Math.ceil(7 / fade));
    if (w > 2.7) continue;
    // a pointer that turns and shrinks by the same step each time: no sine to work out per sample
    const d = Math.exp(-fade), c = d * Math.cos(w), s = d * Math.sin(w);
    let x = Math.cos(phase) * level / (1 + .8 * m), y = Math.sin(phase) * level / (1 + .8 * m), rise = 1;
    for (let i = 0; i < n; i++) {
      out[from + i] += y * (1 - rise);
      const q = c * x - s * y;
      y = s * x + c * y;
      x = q;
      rise *= soft;
    }
  }
}

/** To a highest peak of 1, without a step at either end. `press` squeezes the peaks towards the rest: fuller, not higher. */
export function finish(out: Sound, sampleRate: number, fadeS: number, press = 0): Sound {
  // whatever pushes the speaker out for long is not sound
  const a = 1 - Math.exp(-2 * Math.PI * 28 / sampleRate), rise = .0006 * sampleRate, fade = fadeS * sampleRate;
  let rest = 0, peak = 1e-9;
  for (let i = 0; i < out.length; i++) {
    rest += (out[i] - rest) * a;
    out[i] = (out[i] - rest) * Math.min(1, i / rise) * Math.min(1, (out.length - 1 - i) / fade);
    peak = Math.max(peak, Math.abs(out[i]));
  }
  for (let i = 0; i < out.length; i++) out[i] = press ? Math.tanh(out[i] / peak * press) / Math.tanh(press) : out[i] / peak;
  return out;
}

export const buffer = (sampleRate: number, seconds: number): Sound => new Float32Array(Math.floor(sampleRate * seconds));
