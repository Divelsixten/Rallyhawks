// Gear whine, stones on the floor and a rough edge on the engine, made in code (rallyModel.ts decides when and how loud).
import { events } from '../game/events';
import type { Vehicle } from '../sim/vehicle';
import { slideSound, enginePush, gearWhine, stoneKnock, rasp, stoneHit, stoneRate, stoneThud } from './rallyModel';
import { PLAIN, type RallyVoice } from './madeEngine';
import { order } from './samples';
import type { AudioSystem } from './system';

const WHINE = .05, WHINE_INSIDE = .13, INTAKE = .06, INTAKE_INSIDE = .55, OPEN = 18000, STONE = 2.2, DIG = 2.4, SPRAY = 1.9, BOOM = .16, BOOM_INSIDE = .42, HITS = 10, RUSH = .32, RUMBLE = .7, MUD = .3, WIND = .4;

export class RallyAudio {
  /** Put the engine through this. */
  readonly input: AudioNode;
  private readonly tones: { osc: OscillatorNode; pick: (s: ReturnType<typeof gearWhine>) => number }[];
  private readonly whine: GainNode;
  /** The engine under load: louder on the power, with a deep push at the beat of its firing. */
  private readonly press: GainNode;
  /** Stones pass through here: thuds against the floor, no clicks in the ear. */
  private readonly floor: BiquadFilterNode;
  private readonly boom: { gain: GainNode; beats: { osc: OscillatorNode; order: number }[] };
  private load = 0;
  /** The same engine twice: from outside its exhaust, from the seat the block through the bulkhead, humming in the tin. */
  private readonly exhaust: { tone: BiquadFilterNode; gain: GainNode };
  private readonly block: GainNode;
  /** Air drawn in under the bonnet, chopped by the pistons. */
  private readonly intake: { tone: BiquadFilterNode; gain: GainNode; beat: OscillatorNode };
  private readonly nodes: AudioNode[];
  private readonly hits: AudioBuffer[];
  private readonly rush: { src: AudioBufferSourceNode; tone: BiquadFilterNode; gain: GainNode };
  private readonly thuds: AudioBuffer[];
  /** Soft ground: a rumble under the floor, and mud that smears when the car slides. */
  private readonly rumble: { tone: BiquadFilterNode; gain: GainNode };
  private readonly mud: { tone: BiquadFilterNode; gain: GainNode };
  /** Wind through windows that are gone. */
  private readonly wind: { tone: BiquadFilterNode; gain: GainNode };
  /** How open the cabin is, 0..1. */
  open = 0;
  /** A crash drowns the engine for a moment, 0..1. */
  hush = 0;
  private readonly silence: () => void;
  private closed = false;
  private broke = 0;
  private wet = 0;
  private plunge = 0;
  private due = 0;
  /** The slide on loose ground, in layers: earth shoved along, and two sprays of pebbles at different pace. */
  private readonly slide: { src: AudioBufferSourceNode; tone: BiquadFilterNode; gain: GainNode; layer: 'dig' | 'spray' }[];
  private playing = 0;

  constructor(private readonly sys: AudioSystem, private readonly vehicle: Vehicle, private readonly voice: RallyVoice = PLAIN) {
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
    // even out its peaks and lift the rest: that is what makes an engine loud, not higher peaks
    const dense = ctx.createDynamicsCompressor(), lift = ctx.createGain(), body = ctx.createBiquadFilter();
    dense.threshold.value = -26;
    dense.knee.value = 12;
    dense.ratio.value = 5;
    dense.attack.value = .004;
    dense.release.value = .12;
    body.type = 'peaking';
    body.frequency.value = 750;
    body.Q.value = .7;
    body.gain.value = 4;
    lift.gain.value = 1.25 * voice.loud;
    const exhaust = this.exhaust = { tone: ctx.createBiquadFilter(), gain: ctx.createGain() }, block = this.block = ctx.createGain(), wall = ctx.createBiquadFilter();
    exhaust.tone.type = wall.type = 'lowpass';
    exhaust.tone.frequency.value = OPEN;
    wall.frequency.value = 2600;
    block.gain.value = 0;
    const cabin = ([[105, 8, 2.2], [235, 7, 2.5], [520, 6, 1.6]] as const).map(([hz, db, q]) => {
      const mode = ctx.createBiquadFilter();
      mode.type = 'peaking';
      mode.frequency.value = hz;
      mode.gain.value = db;
      mode.Q.value = q;
      return mode;
    });
    tin.connect(exhaust.tone).connect(exhaust.gain).connect(body);
    cabin.reduce<AudioNode>((from, mode) => from.connect(mode), input).connect(wall).connect(block).connect(body);
    body.connect(dense).connect(press).connect(lift).connect(engine);
    deep.gain.value = 0;
    deep.connect(engine);
    const floor = this.floor = ctx.createBiquadFilter();
    floor.type = 'lowpass';
    floor.frequency.value = 700;
    floor.Q.value = .5;
    floor.connect(sys.groups.surface);
    this.boom = { gain: deep, beats: voice.beats.map(([order, level]) => {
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
    const chop = ctx.createGain(), depth = ctx.createGain();
    this.intake = { tone: ctx.createBiquadFilter(), gain: ctx.createGain(), beat: ctx.createOscillator() };
    this.intake.tone.type = 'bandpass';
    this.intake.tone.Q.value = 1.1;
    this.intake.gain.gain.value = 0;
    this.intake.beat.type = 'triangle';
    chop.gain.value = depth.gain.value = .5;
    this.intake.beat.connect(depth).connect(chop.gain);
    this.rush.src.connect(this.intake.tone).connect(chop).connect(this.intake.gain).connect(engine);
    this.intake.beat.start();
    this.rumble = from('lowpass', 90, .8);
    this.mud = from('bandpass', 420, .7);
    this.wind = from('bandpass', 500, .5);
    this.nodes = [...cabin, wall, block, exhaust.tone, exhaust.gain, this.intake.tone, this.intake.gain, chop, depth, dense, lift, body, floor, press, deep, this.rumble.tone, this.rumble.gain, this.mud.tone, this.mud.gain, this.wind.tone, this.wind.gain, this.rush.tone, this.rush.gain, input, clean, drive, shape, wet, tin, whine, soft];
    const recorded = (count: number, make: (sampleRate: number, r: () => number) => Float32Array<ArrayBuffer>) => Array.from({ length: count }, () => {
      const data = make(ctx.sampleRate, Math.random), buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      return buffer;
    });
    this.slide = ([['dig', 1], ['spray', 1], ['spray', .71]] as const).map(([layer, pace]) => {
      const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), gain = ctx.createGain();
      src.loop = true;
      src.playbackRate.value = pace;
      tone.type = 'lowpass';
      tone.Q.value = .5;
      gain.gain.value = 0;
      src.connect(tone).connect(gain).connect(sys.groups.surface);
      // some seconds of loose ground take a while to make: silent until then
      order('slide', layer, ctx.sampleRate, (data) => {
        if (this.closed) return;
        const sound = ctx.createBuffer(1, data.length, ctx.sampleRate);
        sound.copyToChannel(data, 0);
        src.buffer = sound;
        src.start(0, Math.random() * 4);
      });
      return { src, tone, gain, layer };
    });
    this.hits = recorded(HITS, stoneHit);
    this.thuds = recorded(3, stoneThud);
    const knock = (kind: AudioBuffer[], level: number, pitch: number, out: AudioNode = this.floor) => {
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = kind[Math.floor(Math.random() * kind.length)];
      src.playbackRate.value = pitch * (.88 + Math.random() * .24);
      g.gain.value = level;
      src.connect(g).connect(out);
      src.onended = () => g.disconnect();
      src.start();
    };
    const off = [events.on('breakable', (e) => {
      // fences: crashAudio.ts
      if (e.sound !== 'stone' || e.other || ctx.currentTime - this.broke < .07) return;
      this.broke = ctx.currentTime;
      knock(this.thuds, e.volume * .8, e.pitch);
    }), events.on('thump', (e) => e.from === 'joint' ? knock(this.thuds, .1 + .3 * e.strength, 1.3) : e.from === 'slab' ? knock(this.thuds, .25 + .6 * e.strength, .48) : knock(this.thuds, .2 + .5 * e.strength, .62))];
    // loose things in the cabin rattle on after a hard landing
    off.push(events.on('landing', (e) => {
      if (!sys.inside) return;
      for (let i = 0; i < 6; i++) setTimeout(() => knock(this.thuds, .12 * e.strength * .72 ** i, 1.8 + Math.random()), 30 + i * 55 + Math.random() * 25);
    }));
    this.silence = () => off.forEach((f) => f());
  }

  update(dt: number): void {
    const v = this.vehicle, now = this.sys.ctx.currentTime;
    const s = gearWhine({ wheelRadS: v.forwardSpeed / v.t.wheelRadius, gear: v.gear, finalDrive: v.t.finalDrive, load: v.throttleInput, shifting: v.shiftTimer > 0 });
    this.whine.gain.setTargetAtTime(s.whine * (this.sys.inside ? WHINE_INSIDE : WHINE), now, .03);
    for (const { osc, pick } of this.tones) osc.frequency.setTargetAtTime(Math.min(6000, Math.max(20, pick(s))), now, .02);

    this.load += ((v.shiftTimer > 0 ? 0 : v.input.throttle) - this.load) * (1 - Math.exp(-dt * (v.input.throttle > this.load ? 14 : 7)));
    const p = enginePush(v.rpm, this.load), aside = 1 - .55 * this.hush;
    const { inside } = this.sys, fire = Math.max(24, v.rpm / 60 * this.voice.fires);
    this.exhaust.tone.frequency.setTargetAtTime(inside ? 1100 + 1900 * this.open : OPEN, now, .05);
    this.exhaust.gain.gain.setTargetAtTime(inside ? .45 + .2 * this.open : 1, now, .05);
    this.block.gain.setTargetAtTime(inside ? .8 : 0, now, .05);
    this.intake.beat.frequency.setTargetAtTime(fire, now, .02);
    this.intake.tone.frequency.setTargetAtTime(Math.min(1300, 180 + fire * 3.2), now, .03);
    this.intake.gain.gain.setTargetAtTime(this.voice.intake * (inside ? INTAKE_INSIDE : INTAKE) * this.load ** 1.5 * Math.min(1, v.rpm / 4500), now, .03);
    this.press.gain.setTargetAtTime(p.volume * aside, now, .02);
    this.boom.gain.gain.setTargetAtTime(this.voice.push * p.boom * aside * (this.sys.inside ? BOOM_INSIDE : BOOM), now, .03);
    for (const { osc, order } of this.boom.beats) osc.frequency.setTargetAtTime(Math.max(12, v.rpm / 60 * order), now, .02);

    const wet = v.wheels.filter((w) => w.inContact && w.surface === 'water').length / 4, fast = Math.min(v.speedKmh / 80, 1);
    if (wet > 0 && this.wet === 0) this.plunge = fast;
    this.wet = wet;
    this.plunge *= Math.exp(-dt * 3.5);
    this.rush.gain.gain.setTargetAtTime(RUSH * (wet * fast + this.plunge), now, .04);
    this.rush.tone.frequency.setTargetAtTime(500 + 2600 * fast + 1800 * this.plunge, now, .05);

    const gust = this.open && inside ? Math.min(1.4, v.speedKmh / 90) : 0;
    this.wind.gain.gain.setTargetAtTime(WIND * this.open * gust ** 2, now, .1);
    this.wind.tone.frequency.setTargetAtTime(280 + 420 * gust, now, .1);

    let soft = 0, smear = 0;
    for (const w of v.wheels) if (w.inContact && w.soilEarth > 0) {
      soft += w.soilEarth / 4;
      smear += w.soilEarth / 4 * Math.min(1, Math.hypot(w.latSlipCms, w.longSlipCms) / 700);
    }
    this.rumble.gain.gain.setTargetAtTime(RUMBLE * soft * fast, now, .06);
    this.rumble.tone.frequency.setTargetAtTime(60 + 70 * fast, now, .1);
    this.mud.gain.gain.setTargetAtTime(MUD * smear * Math.min(1, fast * 2), now, .05);

    const slide = slideSound(v.wheels, v.speedKmh);
    this.slide.forEach((l, i) => {
      const k = slide[l.layer];
      l.gain.gain.setTargetAtTime((l.layer === 'dig' ? DIG : SPRAY) * k ** 1.2, now, k > .05 ? .05 : .12);
      l.tone.frequency.setTargetAtTime(l.layer === 'dig' ? 180 + 260 * k : 600 + 2000 * k, now, .06);
      l.src.playbackRate.setTargetAtTime([.8, .85, .62][i] + [.35, .3, .2][i] * (.5 * k + .5 * fast), now, .15);
    });

    const { rate, force } = stoneRate(v.wheels, v.speedKmh);
    this.due += rate * (1 - .45 * v.wet) * dt; // wet stones stick
    while (this.due > 0) {
      this.due += Math.log(1 - Math.random()); // gaps as irregular as rain
      if (this.playing < 12) this.hit(now + Math.random() * dt, force);
    }
  }

  /** One stone under the floor: the bigger, the rarer, the deeper and the harder. */
  private hit(when: number, force: number): void {
    const { ctx } = this.sys, k = stoneKnock(Math.random() ** 2.2), kind = k.heavy ? this.thuds : this.hits;
    const src = ctx.createBufferSource(), tone = ctx.createBiquadFilter(), g = ctx.createGain(), pan = ctx.createStereoPanner();
    src.buffer = kind[Math.floor(Math.random() * kind.length)];
    src.playbackRate.value = k.pitch * (.9 + Math.random() * .2);
    tone.type = 'lowpass';
    tone.frequency.value = k.tone;
    tone.Q.value = .5;
    g.gain.value = STONE * force * k.level;
    pan.pan.value = (Math.random() - .5) * .8;
    src.connect(tone).connect(g).connect(pan).connect(this.floor);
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
    this.closed = true;
    for (const l of this.slide) {
      if (l.src.buffer) l.src.stop();
      l.gain.disconnect();
    }
    for (const { osc } of [...this.tones, ...this.boom.beats]) osc.stop();
    this.intake.beat.stop();
    for (const n of this.nodes) n.disconnect();
  }
}
