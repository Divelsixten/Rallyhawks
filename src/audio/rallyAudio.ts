// Gear whine, stones on the floor and a rough edge on the engine, made in code (rallyModel.ts decides when and how loud).
import type { Vehicle } from '../sim/vehicle';
import { gearWhine, rasp, stoneHit, stoneRate } from './rallyModel';
import type { AudioSystem } from './system';

const WHINE = .05, STONE = .34, HITS = 10;

export class RallyAudio {
  /** Put the engine through this. */
  readonly input: AudioNode;
  private readonly tones: { osc: OscillatorNode; pick: (s: ReturnType<typeof gearWhine>) => number }[];
  private readonly whine: GainNode;
  private readonly nodes: AudioNode[];
  private readonly hits: AudioBuffer[];
  private due = 0;
  private playing = 0;

  constructor(private readonly sys: AudioSystem, private readonly vehicle: Vehicle) {
    const { ctx } = sys, engine = sys.groups.engine;
    // half of the engine passes untouched, the other half through the rasp, with some tin in the upper middle
    const input = ctx.createGain(), clean = ctx.createGain(), drive = ctx.createGain(), shape = ctx.createWaveShaper(), wet = ctx.createGain(), tin = ctx.createBiquadFilter();
    clean.gain.value = .62;
    drive.gain.value = 1.5;
    shape.curve = rasp(.55);
    shape.oversample = '2x';
    wet.gain.value = .3;
    tin.type = 'peaking';
    tin.frequency.value = 2100;
    tin.Q.value = .9;
    tin.gain.value = 4.5;
    input.connect(clean).connect(tin);
    input.connect(drive).connect(shape).connect(wet).connect(tin);
    tin.connect(engine);
    this.input = input;

    const whine = this.whine = ctx.createGain(), soft = ctx.createBiquadFilter();
    whine.gain.value = 0;
    soft.type = 'lowpass';
    soft.frequency.value = 3200;
    soft.connect(whine).connect(engine);
    this.tones = ([['sawtooth', .3, (s) => s.gear], ['sine', .8, (s) => s.gear * 1.004], ['triangle', .5, (s) => s.final]] as [OscillatorType, number, (s: ReturnType<typeof gearWhine>) => number][]).map(([type, level, pick]) => {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = 50;
      g.gain.value = level;
      osc.connect(g).connect(soft);
      osc.start();
      return { osc, pick };
    });
    this.nodes = [input, clean, drive, shape, wet, tin, whine, soft];
    this.hits = Array.from({ length: HITS }, () => {
      const data = stoneHit(ctx.sampleRate, Math.random), buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      return buffer;
    });
  }

  update(dt: number): void {
    const v = this.vehicle, now = this.sys.ctx.currentTime;
    const s = gearWhine({ wheelRadS: v.forwardSpeed / v.t.wheelRadius, gear: v.gear, finalDrive: v.t.finalDrive, load: v.throttleInput, shifting: v.shiftTimer > 0 });
    this.whine.gain.setTargetAtTime(s.whine * WHINE, now, .03);
    for (const { osc, pick } of this.tones) osc.frequency.setTargetAtTime(Math.min(6000, Math.max(20, pick(s))), now, .02);

    const { rate, force } = stoneRate(v.wheels, v.speedKmh);
    this.due += rate * dt;
    while (this.due > 0) {
      this.due += Math.log(1 - Math.random()); // gaps as irregular as rain
      if (this.playing < 12) this.hit(now + Math.random() * dt, force);
    }
  }

  private hit(when: number, force: number): void {
    const { ctx, groups } = this.sys, src = ctx.createBufferSource(), g = ctx.createGain(), pan = ctx.createStereoPanner();
    src.buffer = this.hits[Math.floor(Math.random() * HITS)];
    src.playbackRate.value = .7 + Math.random() * .8;
    g.gain.value = STONE * force * (.12 + Math.random() ** 3);
    pan.pan.value = (Math.random() - .5) * .9;
    src.connect(g).connect(pan).connect(groups.surface);
    this.playing++;
    src.onended = () => {
      this.playing--;
      pan.disconnect();
    };
    src.start(when);
  }

  dispose(): void {
    for (const { osc } of this.tones) osc.stop();
    for (const n of this.nodes) n.disconnect();
  }
}
