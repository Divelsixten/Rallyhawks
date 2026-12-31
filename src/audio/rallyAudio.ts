// Gear whine, stones on the floor and a rough edge on the engine, made in code (rallyModel.ts decides when and how loud).
import { events } from '../game/events';
import type { Vehicle } from '../sim/vehicle';
import { enginePush, gearWhine, rasp, stoneHit, stoneRate, woodBreak, stoneThud } from './rallyModel';
import type { AudioSystem } from './system';

const WHINE = .05, STONE = .15, STONE_INSIDE = .2, BOOM = .16, BOOM_INSIDE = .42, HITS = 10, RUSH = .32, RUMBLE = .7, MUD = .3;

export class RallyAudio {
  /** Put the engine through this. */
  readonly input: AudioNode;
  private readonly tones: { osc: OscillatorNode; pick: (s: ReturnType<typeof gearWhine>) => number }[];
  private readonly whine: GainNode;
  /** The engine under load: louder on the power, with a deep push at the beat of its firing. */
  private readonly press: GainNode;
  private readonly boom: { gain: GainNode; beats: { osc: OscillatorNode; order: number }[] };
  private load = 0;
  private readonly nodes: AudioNode[];
  private readonly hits: AudioBuffer[];
  private readonly rush: { src: AudioBufferSourceNode; tone: BiquadFilterNode; gain: GainNode };
  private readonly boards: AudioBuffer[];
  private readonly thuds: AudioBuffer[];
  /** Soft ground: a rumble under the floor, and mud that smears when the car slides. */
  private readonly rumble: { tone: BiquadFilterNode; gain: GainNode };
  private readonly mud: { tone: BiquadFilterNode; gain: GainNode };
  private readonly silence: () => void;
  private broke = 0;
  private wet = 0;
  private plunge = 0;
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
    const press = this.press = ctx.createGain(), deep = ctx.createGain();
    tin.connect(press).connect(engine);
    deep.gain.value = 0;
    deep.connect(engine);
    this.boom = { gain: deep, beats: ([[2, 1], [1, .55], [4, .3]] as const).map(([order, level]) => {
      const osc = ctx.createOscillator(), g = ctx.createGain();
      osc.frequency.value = 30 * order;
      g.gain.value = level;
      osc.connect(g).connect(deep);
      osc.start();
      return { osc, order };
    }) };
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
    // water under the floor: noise that swells with speed, with a thump of it on the way in
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), wave = noise.getChannelData(0);
    for (let i = 0; i < wave.length; i++) wave[i] = Math.random() * 2 - 1;
    this.rush = { src: ctx.createBufferSource(), tone: ctx.createBiquadFilter(), gain: ctx.createGain() };
    this.rush.src.buffer = noise;
    this.rush.src.loop = true;
    this.rush.tone.type = 'lowpass';
    this.rush.gain.gain.value = 0;
    this.rush.src.connect(this.rush.tone).connect(this.rush.gain).connect(sys.groups.surface);
    this.rush.src.start();
    const from = (type: BiquadFilterType, hz: number, q: number) => {
      const tone = ctx.createBiquadFilter(), gain = ctx.createGain();
      tone.type = type;
      tone.frequency.value = hz;
      tone.Q.value = q;
      gain.gain.value = 0;
      this.rush.src.connect(tone).connect(gain).connect(sys.groups.surface);
      return { tone, gain };
    };
    this.rumble = from('lowpass', 90, .8);
    this.mud = from('bandpass', 420, .7);
    this.nodes = [press, deep, this.rumble.tone, this.rumble.gain, this.mud.tone, this.mud.gain, this.rush.tone, this.rush.gain, input, clean, drive, shape, wet, tin, whine, soft];
    const recorded = (count: number, make: typeof stoneHit) => Array.from({ length: count }, () => {
      const data = make(ctx.sampleRate, Math.random), buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      return buffer;
    });
    this.hits = recorded(HITS, stoneHit);
    this.boards = recorded(4, woodBreak);
    this.thuds = recorded(3, stoneThud);
    const knock = (kind: AudioBuffer[], level: number, pitch: number) => {
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = kind[Math.floor(Math.random() * kind.length)];
      src.playbackRate.value = pitch * (.88 + Math.random() * .24);
      g.gain.value = level;
      src.connect(g).connect(sys.groups.surface);
      src.onended = () => g.disconnect();
      src.start();
    };
    const off = [events.on('breakable', (e) => {
      // a car takes several panels at once: one crash of wood, not five
      if (ctx.currentTime - this.broke < .07) return;
      this.broke = ctx.currentTime;
      knock(e.sound === 'stone' ? this.thuds : this.boards, e.volume * .8, e.pitch);
    }), events.on('thump', (e) => e.from === 'joint' ? knock(this.thuds, .1 + .3 * e.strength, 1.3) : e.from === 'slab' ? knock(this.thuds, .25 + .6 * e.strength, .48) : knock(this.thuds, .2 + .5 * e.strength, .62))];
    // loose things in the cabin rattle on after a hard landing
    off.push(events.on('landing', (e) => {
      if (!sys.inside) return;
      for (let i = 0; i < 6; i++) setTimeout(() => knock(this.hits, .5 * e.strength * .72 ** i, 1.5 + Math.random()), 30 + i * 55 + Math.random() * 25);
    }));
    this.silence = () => off.forEach((f) => f());
  }

  update(dt: number): void {
    const v = this.vehicle, now = this.sys.ctx.currentTime;
    const s = gearWhine({ wheelRadS: v.forwardSpeed / v.t.wheelRadius, gear: v.gear, finalDrive: v.t.finalDrive, load: v.throttleInput, shifting: v.shiftTimer > 0 });
    this.whine.gain.setTargetAtTime(s.whine * WHINE, now, .03);
    for (const { osc, pick } of this.tones) osc.frequency.setTargetAtTime(Math.min(6000, Math.max(20, pick(s))), now, .02);

    this.load += ((v.shiftTimer > 0 ? 0 : v.input.throttle) - this.load) * (1 - Math.exp(-dt * (v.input.throttle > this.load ? 14 : 7)));
    const p = enginePush(v.rpm, this.load);
    this.press.gain.setTargetAtTime(p.volume, now, .02);
    this.boom.gain.gain.setTargetAtTime(p.boom * (this.sys.inside ? BOOM_INSIDE : BOOM), now, .03);
    for (const { osc, order } of this.boom.beats) osc.frequency.setTargetAtTime(Math.max(12, v.rpm / 60 * order), now, .02);

    const wet = v.wheels.filter((w) => w.inContact && w.surface === 'water').length / 4, fast = Math.min(v.speedKmh / 80, 1);
    if (wet > 0 && this.wet === 0) this.plunge = fast;
    this.wet = wet;
    this.plunge *= Math.exp(-dt * 3.5);
    this.rush.gain.gain.setTargetAtTime(RUSH * (wet * fast + this.plunge), now, .04);
    this.rush.tone.frequency.setTargetAtTime(500 + 2600 * fast + 1800 * this.plunge, now, .05);

    let soft = 0, smear = 0;
    for (const w of v.wheels) if (w.inContact && w.soilEarth > 0) {
      soft += w.soilEarth / 4;
      smear += w.soilEarth / 4 * Math.min(1, Math.hypot(w.latSlipCms, w.longSlipCms) / 700);
    }
    this.rumble.gain.gain.setTargetAtTime(RUMBLE * soft * fast, now, .06);
    this.rumble.tone.frequency.setTargetAtTime(60 + 70 * fast, now, .1);
    this.mud.gain.gain.setTargetAtTime(MUD * smear * Math.min(1, fast * 2), now, .05);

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
    g.gain.value = (this.sys.inside ? STONE_INSIDE : STONE) * force * (.12 + Math.random() ** 3);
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
    this.silence();
    this.rush.src.stop();
    for (const { osc } of [...this.tones, ...this.boom.beats]) osc.stop();
    for (const n of this.nodes) n.disconnect();
  }
}
