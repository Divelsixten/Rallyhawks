// Fuel that burns in the exhaust instead of the engine, minus the Web Audio.
import { clamp } from './mix';
import { buffer, finish, ring, type Mode, type Sound } from './strike';

/** One bang out of a short side pipe: the blast, the crack of its front, and the pipe that hums after it. `big` 0 (a crackle) .. 1. */
export function pop(sampleRate: number, r: () => number, big: number): Sound {
  const out = buffer(sampleRate, .12 + .2 * big), push = new Float32Array(out.length), body = 215 - 85 * big + 30 * r(), rate = 48000 / sampleRate;
  const air = 1 - Math.exp(-2 * Math.PI * (3600 - 900 * big) / sampleRate), slow = 1 - Math.exp(-2 * Math.PI * 800 / sampleRate), deep = 1 - Math.exp(-2 * Math.PI * 420 / sampleRate);
  // one blast, and often a second part of the charge right behind it
  const blasts = [[0, 1], ...(r() < .25 + .4 * big ? [[.006 + .011 * r(), .35 + .4 * r()]] : [])];
  let one = 0, two = 0, low = 0, rumble = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate, x = r() * 2 - 1;
    let crack = 0, puff = 0;
    for (const [at, level] of blasts) {
      const s = t - at;
      if (s < 0) continue;
      crack += level * Math.exp(-s / (.0022 + .0018 * big));
      puff += level * Math.exp(-s / (.011 + .02 * big));
      out[i] += level * Math.sin(6.283 * (body * s + .9 * (1 - Math.exp(-s * 75)))) * Math.exp(-s / (.012 + .016 * big)) * (.55 + .4 * big);
    }
    one += (x - one) * air;
    two += (one - two) * air;
    low += (two - low) * slow;
    rumble += (x - rumble) * deep;
    out[i] += (two - low) * crack * 2.6 + rumble * puff * 1.5;
    push[i] = x * crack * .09 * rate;
  }
  for (const [at, level] of blasts) push[Math.floor(at * sampleRate)] += level * .5;
  // closed at the engine, open at the end: the odd tones of a pipe full of hot gas
  const pipe = 118 + 22 * r();
  ring(out, push, 0, [1, 3, 5, 7, 9, 13].map((k): Mode => ({ hz: pipe * k * (.97 + .06 * r()), level: .5 / (1 + .12 * k), long: (.012 + .022 * big) / (1 + .1 * k) })), sampleRate, 1);
  return finish(out, sampleRate, .03, 1.5 + .7 * big);
}

export interface PopMix { level: number; pitch: number; /** A full bang, or only a crackle. */ big: boolean; /** Small ones that follow: when (s) and how loud against the first. */ after: [at: number, level: number][] }
/** What one `backfire` sounds like: no two are alike, and hardly ever does one come alone. */
export function popMix(intensity: number, antilag: boolean, r: () => number): PopMix {
  const k = clamp((intensity - .4) / .8, 0, 1), after: PopMix['after'] = [];
  // the crackle that trickles out behind a bang: irregular, thinner and thinner
  for (let at = 0, level = .55, n = antilag ? (r() < .4 ? 1 : 0) : Math.floor(r() * (2 + 3 * k)); n > 0; n--) {
    at += .022 + .085 * r() ** 1.6;
    level *= .5 + .4 * r();
    after.push([at, level]);
  }
  return { level: (antilag ? .38 : .72 + .28 * k) * (.72 + .42 * r()), pitch: (1.14 - .2 * k) * (.9 + .2 * r()) * (antilag ? 1.15 : 1), big: !antilag && r() < .55 + .45 * k, after };
}
