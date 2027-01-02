// A galloping horse, minus the Web Audio: four hooves, three close together and one behind, then a moment in the air.
import { buffer, finish, ring, type Sound } from './strike';

/** One stride on dry ground (s from hoof to hoof, loudness). */
const BEATS: [number, number][] = [[0, .7], [.105, .85], [.135, .75], [.235, 1]];

export function gallop(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .5), push = new Float32Array(out.length);
  for (const [at, loud] of BEATS) {
    const from = Math.floor((at + .012 * r()) * sampleRate), level = loud * (.75 + .4 * r()), soft = Math.floor((.0035 + .002 * r()) * sampleRate);
    // the hoof presses the ground in rather than knocking on it
    for (let i = 0; i < soft; i++) push[from + i] += level * Math.sin(Math.PI * i / soft) / soft * 9;
    const edge = 1 - Math.exp(-2 * Math.PI * 900 / sampleRate);
    let low = 0;
    for (let i = 0, n = .05 * sampleRate; i < n; i++) {
      low += (r() * 2 - 1 - low) * edge;
      out[from + i] += low * level * .22 * Math.min(1, i / (.002 * sampleRate)) * Math.exp(-i / (.011 * sampleRate));
    }
  }
  const hz = 78 + 26 * r();
  ring(out, push, 0, [{ hz, level: 1, long: .028 }, { hz: hz * 1.9, level: .5, long: .016 }, { hz: hz * 3.3, level: .22, long: .009 }], sampleRate, .6);
  return finish(out, sampleRate, .06, 1.2);
}
