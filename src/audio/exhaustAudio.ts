// The bangs from the exhaust: every `backfire` event (fx/exhaust.ts on lift-off and shifts, the rev limiter in carAudio.ts).
import { events } from '../game/events';
import { PLAIN, type RallyVoice } from './madeEngine';
import { popMix } from './popModel';
import { softClip } from './rallyModel';
import { Samples } from './samples';
import type { AudioSystem } from './system';

/** Loudness from outside and from the seat, where it comes through the floor, and what the floor lets through (Hz). */
const LEVEL = 1.7, LEVEL_INSIDE = 1.15, FLOOR = 850;

export class ExhaustAudio {
  readonly samples: Samples<'exhaust'>;
  /** The engine steps back for the moment of a bang, 0..1. */
  hush = 0;
  private readonly off: () => void;
  private readonly floor: BiquadFilterNode;
  private readonly round: WaveShaperNode;
  private readonly out: GainNode;

  constructor(private readonly sys: AudioSystem, private readonly voice: RallyVoice = PLAIN) {
    const { ctx } = sys;
    this.samples = new Samples(sys, 'exhaust');
    this.floor = ctx.createBiquadFilter();
    this.floor.type = 'lowpass';
    this.floor.Q.value = .6;
    this.round = ctx.createWaveShaper();
    this.round.curve = softClip(.6);
    this.out = ctx.createGain();
    this.floor.connect(this.round).connect(this.out).connect(sys.groups.engine);
    this.off = events.on('backfire', (e) => {
      const m = popMix(e.intensity, e.antilag, Math.random);
      m.pitch *= voice.deep;
      this.hush = Math.max(this.hush, m.level * (e.antilag ? .5 : .9));
      this.samples.play(m.big ? 'bang' : 'crackle', { level: m.level, pitch: m.pitch, out: this.floor, pos: e.pos });
      for (const [late, level] of m.after) this.samples.play('crackle', { level: m.level * level, pitch: m.pitch * (.9 + .3 * Math.random()), out: this.floor, pos: e.pos, late });
    });
  }

  update(dt: number): void {
    const { inside, ctx } = this.sys;
    this.hush *= Math.exp(-dt / .07);
    this.floor.frequency.setTargetAtTime(inside ? FLOOR : 18000, ctx.currentTime, .05);
    this.out.gain.setTargetAtTime(this.voice.bangs * (inside ? LEVEL_INSIDE : LEVEL), ctx.currentTime, .05);
  }

  dispose(): void {
    this.off();
    this.samples.dispose();
    for (const n of [this.floor, this.round, this.out]) n.disconnect();
  }
}
