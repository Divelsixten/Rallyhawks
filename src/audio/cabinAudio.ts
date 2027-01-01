// Doors, bonnet and hatch, wipers, washer, switches and the horn (cabinModel.ts makes the samples).
import { events, type GameEvents } from '../game/events';
import { Samples } from './samples';
import type { AudioSystem } from './system';

/** The bonnet and the hatch are bigger than a door, and the hatch carries a pane. */
const SIZE: Record<GameEvents['panel']['panel'], number> = { doorLeft: 1, doorRight: 1, hatch: .88, bonnet: 1.08 };
/** The two notes of the horn (Hz), and how loud it is. Nobody holds it longer than this (s). */
const HORN = [415, 498] as const, HORN_LEVEL = .2, HORN_MOST = 12;

export class CabinAudio {
  readonly samples: Samples<'cabin'>;
  private readonly off: (() => void)[];
  private readonly out: GainNode;
  /** What sits in the cabin or on its glass is next to the driver, and faint from outside. */
  private readonly near: GainNode;
  private horn: { notes: OscillatorNode[]; gain: GainNode } | null = null;
  private held = 0;
  private slammed = -9;

  constructor(private readonly sys: AudioSystem) {
    const { ctx } = sys;
    this.samples = new Samples(sys, 'cabin');
    this.out = ctx.createGain();
    this.near = ctx.createGain();
    this.near.gain.value = .12;
    this.near.connect(this.out).connect(sys.groups.surface);
    this.off = [
      events.on('panel', (e) => this.panel(e)),
      events.on('wiper', (e) => this.wiper(e.wet, e.turn)),
      events.on('washer', () => this.samples.play('jet', { level: .2, out: this.near })),
      events.on('switch', (e) => this.samples.play('click', { level: .3, out: this.near, pitch: e.on ? 1 : .86 })),
      events.on('horn', (e) => this.sound(e.on)),
    ];
  }

  update(dt: number): void {
    this.near.gain.setTargetAtTime(this.sys.inside ? 1 : .12, this.sys.ctx.currentTime, .05);
    if (this.horn && (this.held += dt) > HORN_MOST) this.sound(false);
  }

  /** The indicator's relay: call it at each change of the lamp. */
  relay(on: boolean): void {
    this.samples.play('click', { level: .13, out: this.near, pitch: on ? .78 : .66 });
  }

  private panel({ panel, what, strength, pos }: GameEvents['panel']): void {
    const { samples, out, sys } = this, k = Math.min(1, Math.max(0, strength)), pitch = SIZE[panel], now = sys.ctx.currentTime;
    if (what === 'slam') {
      // a loose door on a rough road mustn't hammer
      if (now - this.slammed < .09) return;
      const rest = Math.min(1, (now - this.slammed) / .8);
      this.slammed = now;
      samples.play('slam', { level: (.12 + .6 * k) * (.5 + .5 * rest), out, pos, pitch: pitch * (1.1 - .15 * k), bright: 1800 + 9000 * k });
    } else if (what === 'open') {
      samples.play('latch', { level: .2 + .25 * k, out, pos, pitch });
    } else {
      samples.play('groan', { level: .25 + .35 * k, out, pos, pitch: pitch * (1.1 - .2 * k) });
      samples.play('rip', { level: (what === 'tear' ? .45 : .2) + .4 * k, out, pos, pitch: pitch * 1.1, late: what === 'tear' ? .05 : .02 });
      if (what === 'tear') samples.play('latch', { level: .4, out, pos, pitch: .8, late: .03 });
    }
  }

  private wiper(wet: number, turn: 'up' | 'down'): void {
    const { samples, near: out } = this, water = Math.min(1, Math.max(0, wet));
    samples.play('turn', { level: .2, out, pitch: turn === 'up' ? 1 : .92 });
    samples.play('wet', { level: .05 + .1 * water, out, pitch: turn === 'up' ? 1.05 : .95, late: .06 });
    // a film of water is enough to keep the rubber quiet
    if (water < .3) samples.play('dry', { level: .2 * (1 - water / .3), out, pitch: turn === 'up' ? 1 : .9, late: .07 });
  }

  private sound(on: boolean): void {
    const { ctx } = this.sys, now = ctx.currentTime;
    if (!on) {
      if (!this.horn) return;
      const { notes, gain } = this.horn;
      this.horn = null;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setTargetAtTime(0, now, .012);
      for (const o of notes) o.stop(now + .1);
      notes[0].onended = () => gain.disconnect();
      return;
    }
    if (this.horn || !this.sys.running) return;
    this.held = 0;
    // a membrane that beats against its stop: harsh, strongest around 2 kHz
    const gain = ctx.createGain(), bell = ctx.createBiquadFilter(), soft = ctx.createBiquadFilter();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(HORN_LEVEL, now, .012);
    bell.type = 'peaking';
    bell.frequency.value = 2100;
    bell.Q.value = 1.1;
    bell.gain.value = 9;
    soft.type = 'lowpass';
    soft.frequency.value = 5200;
    const notes = HORN.map((hz) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(hz * .94, now);
      o.frequency.setTargetAtTime(hz, now, .02);
      o.connect(bell);
      o.start(now);
      return o;
    });
    bell.connect(soft).connect(gain).connect(this.out);
    this.horn = { notes, gain };
  }

  dispose(): void {
    this.sound(false);
    this.samples.dispose();
    for (const f of this.off) f();
    this.near.disconnect();
    this.out.disconnect();
  }
}
