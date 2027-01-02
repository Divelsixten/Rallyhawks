// Cars whose engine is worked out (engineSim.ts) instead of recorded, and what is special about hearing them.
import { BLOWER_RPM, loopSize, V4, V8, type EngineBuild } from './engineSim';
import { clamp, ramp } from './mix';
import type { AudioSystem } from './system';

export interface RallyVoice {
  /** Ignitions per turn of the crank. */
  fires: number;
  /** The push on the power: which orders of the crank, how loud each, and all of it. */
  beats: readonly (readonly [order: number, level: number])[]; push: number;
  /** Loudness of the engine against that of an ordinary car; of the air it draws; and of its bangs, and how deep these are. */
  loud: number; intake: number; bangs: number; deep: number;
}
/** A small car with four cylinders. */
export const PLAIN: RallyVoice = { fires: 2, beats: [[2, 1], [1, .55], [4, .3]], push: 1, loud: 1, intake: 1, bangs: 1, deep: 1 };

export const MADE: Record<string, { set: 'v8' | 'v4'; build: EngineBuild; voice: RallyVoice; blower?: string }> = {
  falcon: { set: 'v8', build: V8, blower: 'Blower_Loop', voice: { fires: 4, beats: [[2, .9], [4, .7], [1.5, .5]], push: 1.15, loud: 1.3, intake: .8, bangs: 1.35, deep: .74 } },
  fulvia: { set: 'v4', build: V4, voice: { fires: 2, beats: [[2, .8], [1, .7], [1.5, .3]], push: .7, loud: .95, intake: 1.35, bangs: 1, deep: 1.12 } },
};
export const voiceOf = (car: string): RallyVoice => MADE[car]?.voice ?? PLAIN;

const nameOf = (car: string, rpm: number, pull: boolean) => `Made_${car}_${rpm}${pull ? '' : '_Off'}`;
/** One loop that stands for the whole engine, for the cars of others. */
export const farVoice = (car: string): { name: string; rpm: number } | null => Object.hasOwn(MADE, car) ? { name: nameOf(car, MADE[car].build.on[4], true), rpm: MADE[car].build.on[4] } : null;

/** Has the sounds of a car made that has no recordings, and lists them beside the recorded ones. `far`: only what others hear of it. */
export function makeVoice(sys: AudioSystem, car: string, far = false): void {
  const made = MADE[car];
  if (!made) return;
  const { set, build, blower } = made, rate = Math.min(48000, sys.ctx.sampleRate);
  for (const pull of [true, false]) for (const wanted of pull ? build.on : build.off) {
    const name = nameOf(car, wanted, pull), { rpm, samples } = loopSize(wanted, rate);
    if (far && name !== farVoice(car)?.name) continue;
    sys.make(name, { kind: 'engine', loop: true, ch: 1, dur: samples / rate, db: 0, lufs: null, car, ref_rpm: rpm, layer: pull ? 'on' : 'off', idle: pull && wanted === build.on[0] }, set, `${wanted}${pull ? '' : 'off'}`, rate);
  }
  if (blower && !far) sys.make(blower, { kind: 'sfx', loop: true, ch: 1, dur: 2, db: 0, lufs: null }, set, 'blower', rate);
}

/** The blower howls with the revs and the load; off the throttle its bypass opens, and only the gears are left singing. */
export function blowerSound(rpm: number, maxRpm: number, load: number): { level: number; pitch: number } {
  const fast = clamp(rpm / maxRpm, 0, 1.1);
  return { level: (.16 + .84 * clamp(load, 0, 1) ** .8) * (.12 + .88 * fast ** 1.3) * ramp(rpm, 300, 900), pitch: rpm / BLOWER_RPM };
}
