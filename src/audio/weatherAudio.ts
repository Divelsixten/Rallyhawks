// The weather as it is heard (weatherModel.ts decides how loud): rain outside and on the car, wet tyres, puddles, wind and
// thunder. Nothing of it exists before the first cloud, and every loop that falls silent is stopped.
import { events } from '../game/events';
import type { Vehicle } from '../sim/vehicle';
import { weather } from '../world/weather';
import { order, Samples, type Kinds } from './samples';
import type { AudioSystem } from './system';
import { thunderAt, weatherMix, type Weathered } from './weatherModel';

/** Below this nobody hears it; a loop that has been below it for so long (s) is stopped. */
const SILENT = .004, LINGER = .8;

class Layer {
  private sound: AudioBuffer | null = null;
  private src: AudioBufferSourceNode | null = null;
  private readonly gain: GainNode;
  private readonly tone: BiquadFilterNode;
  private quiet = 0;

  constructor(private readonly sys: AudioSystem, kind: Kinds<'downpour'>, out: AudioNode, private readonly hz = 18000) {
    const { ctx } = sys;
    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.tone = ctx.createBiquadFilter();
    this.tone.type = 'lowpass';
    this.tone.Q.value = .5;
    this.tone.frequency.value = Math.min(hz, ctx.sampleRate * .45);
    this.tone.connect(this.gain).connect(out);
    const sound = (data: Float32Array<ArrayBuffer>) => {
      this.sound = ctx.createBuffer(1, data.length, ctx.sampleRate);
      this.sound.copyToChannel(data, 0);
    };
    order('downpour', kind, ctx.sampleRate, sound);
  }

  set(level: number, dt: number, hz = this.hz, pace = 1, slow = .08): void {
    const { ctx } = this.sys, now = ctx.currentTime;
    // one loudness that is no number would silence the whole car for good
    const loud = Number.isFinite(level + hz + pace) ? level : 0;
    this.quiet = loud > SILENT ? 0 : this.quiet + dt;
    if (loud > SILENT && !this.src && this.sound) {
      this.src = ctx.createBufferSource();
      this.src.buffer = this.sound;
      this.src.loop = true;
      this.src.connect(this.tone);
      this.src.start(0, Math.random() * this.sound.duration);
    }
    if (!this.src) return;
    this.gain.gain.setTargetAtTime(loud > SILENT ? loud : 0, now, slow);
    if (loud > SILENT) {
      this.tone.frequency.setTargetAtTime(Math.min(hz, ctx.sampleRate * .45), now, .1);
      this.src.playbackRate.setTargetAtTime(pace, now, .1);
    } else if (this.quiet > LINGER) this.stop();
  }

  stop(): void {
    this.src?.stop();
    this.src?.disconnect();
    this.src = null;
  }

  dispose(): void {
    this.stop();
    this.gain.disconnect();
  }
}

export class WeatherAudio {
  private layers: Record<'rain' | 'roof' | 'glass' | 'hiss' | 'slosh' | 'wind', Layer> | null = null;
  private samples: Samples<'weather'> | null = null;
  /** Flashes seen, and the seconds until each is heard. */
  private readonly coming: { far: number; left: number }[] = [];
  private gust = .5;
  private gustTo = .5;
  private readonly now: { -readonly [K in keyof Weathered]: Weathered[K] };
  private readonly off: (() => void)[];

  constructor(private readonly sys: AudioSystem, private readonly vehicle: Vehicle) {
    this.now = { rain: 0, wet: 0, wind: 1, kmh: 0, inside: false, open: 0, wheels: vehicle.wheels };
    this.off = [
      events.on('lightning', ({ far }) => { if (sys.running && this.coming.length < 6) this.coming.push({ far, left: thunderAt(far).late }); }),
      events.on('puddle', (e) => this.samples?.play('splash', { level: .75 * e.strength, out: sys.groups.surface, pos: e.pos, pitch: 1.2 - .35 * e.strength, bright: 1400 + 7000 * e.strength })),
    ];
  }

  /** `open`: share of the cabin without windows. */
  update(dt: number, open: number): void {
    const { sys, vehicle, now } = this, { air, wet } = weather;
    if (!this.layers) {
      if (air.rain < .01 && wet < .02 && air.wind < 1.03 && air.thunder < .01 && !this.coming.length) return;
      const { groups } = sys;
      this.samples = new Samples(sys, 'weather');
      this.layers = { rain: new Layer(sys, 'rain', groups.weather), roof: new Layer(sys, 'roof', groups.weather), glass: new Layer(sys, 'glass', groups.weather), hiss: new Layer(sys, 'hiss', groups.surface), slosh: new Layer(sys, 'air', groups.surface), wind: new Layer(sys, 'air', groups.weather) };
    }
    now.rain = air.rain;
    now.wet = wet;
    now.wind = air.wind;
    now.kmh = vehicle.speedKmh;
    now.inside = sys.inside;
    now.open = open;
    const m = weatherMix(now), { rain, roof, glass, hiss, slosh, wind } = this.layers, fast = Math.min(1, now.kmh / 120) || 0;
    if (Math.random() < dt * .5) this.gustTo = Math.random();
    this.gust += (this.gustTo - this.gust) * Math.min(1, dt * .8);
    rain.set(m.rain, dt, 3200 + 9000 * now.rain, 1, .2);
    roof.set(m.roof, dt, undefined, 1, .2);
    glass.set(m.glass, dt, undefined, 1 + .12 * fast, .2);
    hiss.set(m.hiss, dt, 2200 + 6500 * fast, .8 + .35 * fast);
    slosh.set(m.slosh, dt, 420 + 1500 * fast, .9 + .3 * fast, .03);
    wind.set(m.wind * (.45 + .9 * this.gust), dt, 240 + 520 * this.gust * Math.min(2, now.wind), .7 + .3 * this.gust, .3);

    if (sys.paused) return; // sound waits with the game
    for (let i = this.coming.length - 1; i >= 0; i--) {
      const c = this.coming[i];
      if ((c.left -= dt) > 0) continue;
      this.coming.splice(i, 1);
      const t = thunderAt(c.far), out = sys.groups.weather;
      if (t.near) this.samples!.play('crack', { level: t.level, out, bright: t.bright });
      this.samples!.play('roll', { level: t.level * (t.near ? .6 : 1), out, bright: Math.max(t.bright, 260), late: t.near ? .5 : 0 });
    }
  }

  dispose(): void {
    for (const f of this.off) f();
    this.samples?.dispose();
    if (this.layers) for (const l of Object.values(this.layers)) l.dispose();
  }
}
