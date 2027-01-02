// The player car's sound (UE URallyCarAudioComponent): engine layers, the limiter, turbo whistle and
// blow-off, tyre roll and skids. Reads the vehicle each frame; never writes to it.
//
// The limiter's cuts (15-24 a second) are scheduled on the audio clock rather than sampled per frame:
// each cut is a value curve on the engine bus gain (the volume dip) and on a shared detune source
// wired into every layer (the rpm dip), so it stays even at any frame rate.
import type { Vehicle } from '../sim/vehicle';
import { events } from '../game/events';
import { Blowoff, EngineSound, limiterEnv, turboWhistle, type EngineLayerSpec } from './engineModel';
import { CabinAudio } from './cabinAudio';
import { CrashAudio } from './crashAudio';
import { ExhaustAudio } from './exhaustAudio';
import { HerdAudio } from './herdAudio';
import { blowerSound, MADE, voiceOf } from './madeEngine';
import { RallyAudio } from './rallyAudio';
import { softClip } from './rallyModel';
import { surfaceMix } from './surfaceModel';
import type { AudioSystem, Loop } from './system';
import { Vector3 } from 'three';

const CURVE_POINTS = 24;
/** The blower from outside, and from the seat right behind it. */
const BLOWER = 1.6, BLOWER_INSIDE = 1.9;
/** Share of the original limiter cut: in a slide the wheels spin up to it all the time, and full cuts rattle in the ear. */
const SOFT_CUT = .35;
/** The rolling itself, against the stones and the engine; its hiss above this pitch only tires the ear. */
const ROLL = 5.5, SKID = .4, ROLL_HZ = 1500;

export class CarAudio {
  readonly engine: EngineSound;
  private layers: Loop[] = [];
  private readonly bus: GainNode;
  private readonly detune: ConstantSourceNode;
  private readonly rally: RallyAudio;
  readonly crash: CrashAudio;
  readonly cabin: CabinAudio;
  readonly pipe: ExhaustAudio;
  readonly herd: HerdAudio;
  private turbo: Loop | null = null;
  /** The blower on the bonnet. */
  private readonly blower: Loop | null = null;
  private readonly blowoff = new Blowoff();
  private readonly roll: { gravel: Loop; tarmac: Loop; skidGravel: Loop; skidTarmac: Loop };
  /** Forest floor swallows the bright part of the gravel loops. */
  private readonly muffle: BiquadFilterNode;
  private readonly round: WaveShaperNode;
  private readonly even: DynamicsCompressorNode;
  private readonly dull: BiquadFilterNode;
  private limiterOrigin = -1;
  private scheduledUntil = 0;
  private popsSeen = 0;
  private readonly exhaust = new Vector3();
  /** Engine voice level of the last frame (engine volume x limiter), for the readout. */
  level = 0;
  /** The weather turns the dry roll down (weather.json audio.dry_surface_scale: rain 0.6, snow 0.35). */
  dryScale = 1;
  /** Audio-clock times of the last limiter cuts scheduled (tools/check/audio.mjs reads the rate), and skips. */
  readonly cutLog: number[] = [];
  cutSkips = 0;

  static sounds(sys: AudioSystem, car: string): string[] {
    const m = sys.mix;
    return [
      ...Object.entries(sys.manifest.sounds).filter(([, e]) => e.kind === 'engine' && e.car === car).map(([n]) => n),
      'A_Turbo_Whistle', 'A_Turbo_Blowoff', m.surfaces.gravel_loop, m.surfaces.tarmac_loop, m.skid.gravel_loop, m.skid.tarmac_loop,
    ];
  }

  constructor(readonly sys: AudioSystem, readonly vehicle: Vehicle, readonly car: string, seed = 1) {
    const ctx = sys.ctx;
    this.bus = ctx.createGain();
    this.rally = new RallyAudio(sys, vehicle, voiceOf(car));
    this.crash = new CrashAudio(sys, vehicle);
    this.cabin = new CabinAudio(sys);
    this.pipe = new ExhaustAudio(sys, voiceOf(car));
    this.herd = new HerdAudio(sys);
    this.bus.connect(this.rally.input);
    this.detune = ctx.createConstantSource();
    this.detune.offset.value = 0;
    this.detune.start();
    const specs: (EngineLayerSpec & { name: string })[] = Object.entries(sys.manifest.sounds)
      .filter(([, e]) => e.kind === 'engine' && e.car === car)
      .map(([name, e]) => ({ name, ref: e.ref_rpm ?? 1000, off: e.layer === 'off' }))
      .sort((a, b) => a.ref - b.ref);
    const t = vehicle.t;
    this.engine = new EngineSound(sys.mix.engine, { car: t.id, idleRpm: t.idleRpm, maxRpm: t.maxRpm }, specs, mulberry(seed));
    // EngineSound sorts its layers the same way (ascending ref, stable), so indices line up
    this.layers = specs.map((s) => sys.loop(s.name, 'engine', { out: this.bus, detune: this.detune }));
    if (t.turbo.enabled) this.turbo = sys.loop('A_Turbo_Whistle', 'engine', { out: this.bus });
    if (MADE[car]?.blower) this.blower = sys.loop(MADE[car].blower, 'engine');
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 18000;
    // the recordings crackle: single grains stand 25 dB out of the rolling and hurt. Round them off, then take the edge away.
    const round = this.round = ctx.createWaveShaper(), even = this.even = ctx.createDynamicsCompressor(), dull = this.dull = ctx.createBiquadFilter();
    round.curve = softClip(.3);
    even.threshold.value = -30;
    even.ratio.value = 6;
    even.attack.value = .002;
    even.release.value = .15;
    dull.type = 'lowpass';
    dull.frequency.value = 1800;
    this.muffle.connect(round).connect(even).connect(dull).connect(sys.groups.surface);
    const m = sys.mix;
    this.roll = {
      gravel: sys.loop(m.surfaces.gravel_loop, 'surface', { out: this.muffle }),
      tarmac: sys.loop(m.surfaces.tarmac_loop, 'surface'),
      skidGravel: sys.loop(m.skid.gravel_loop, 'surface', { out: this.muffle }),
      skidTarmac: sys.loop(m.skid.tarmac_loop, 'surface'),
    };
  }

  update(dt: number): void {
    const v = this.vehicle;
    const sys = this.sys;
    const en = this.engine;
    const throttle = v.input.throttle;
    en.update(dt, {
      throttle,
      simRpm: v.rpm,
      gear: v.gear,
      forwardKmh: v.forwardSpeedKmh,
      airTime: v.airTime,
      wheels: v.wheels.map((w, i) => ({ inContact: w.inContact, latSlipCms: w.latSlipCms, longSlipCms: w.longSlipCms, driven: v.defs[i].driven })),
    });
    this.scheduleLimiter();
    this.crash.update(dt);
    this.cabin.update(dt);
    this.pipe.update(dt);
    this.rally.open = this.crash.open;
    this.rally.hush = Math.max(this.crash.hush, this.pipe.hush);
    sys.setOpen(this.crash.open);
    this.rally.update(dt);
    for (let i = 0; i < this.layers.length; i++) this.layers[i].set(en.weights[i] * en.volume, en.pitch[i], dt, 0.012);
    this.level = en.volume;
    if (this.blower) {
      const b = blowerSound(en.rpmDipped, v.t.maxRpm, v.shiftTimer > 0 ? en.load * .3 : en.load);
      this.blower.set(b.level * (sys.inside ? BLOWER_INSIDE : BLOWER) * (1 - .4 * this.rally.hush), b.pitch, dt, .02);
    }

    // limiter pops: an exhaust pop (fx draws the flame, exhaustAudio.ts plays it)
    while (this.popsSeen < en.limiterPops) {
      this.popsSeen++;
      this.exhaust.copy(v.forward).multiplyScalar(-2).add(v.position);
      events.emit('backfire', { pos: this.exhaust.clone(), intensity: 0.55 + Math.random() * 0.35, antilag: en.antilagPop() });
    }

    // turbo
    const tu = sys.mix.turbo;
    if (this.turbo) {
      const w = turboWhistle(tu, v.turboBoost, en.rpm01);
      this.turbo.set(w.level, w.pitch, dt);
      const fire = this.blowoff.update(dt, throttle, v.turboBoost, tu.blowoff_min_boost);
      if (fire > 0) sys.play('A_Turbo_Blowoff', 'engine', tu.blowoff_volume * fire, 0.95 + Math.random() * 0.13);
    }

    // tyres
    const s = surfaceMix(sys.mix, v.wheels, v.speedKmh);
    this.muffle.frequency.setTargetAtTime(ROLL_HZ * (650 / ROLL_HZ) ** s.soft, sys.ctx.currentTime, 0.08);
    this.roll.gravel.set(s.rollGravel * ROLL * this.dryScale, s.pitchGravel, dt);
    this.roll.tarmac.set(s.rollTarmac * this.dryScale, s.pitchTarmac, dt);
    this.roll.skidGravel.set(s.skidGravel * SKID, s.skidPitchGravel, dt);
    this.roll.skidTarmac.set(s.skidTarmac, s.skidPitchTarmac, dt);
  }

  /** The limiter cuts scheduled and not yet over: [start, end] on the audio clock. */
  private curves: [number, number][] = [];

  /** Cuts on the audio clock: a volume dip on the bus and an rpm dip (cents) on every layer. */
  private scheduleLimiter(): void {
    const en = this.engine;
    const ctx = this.sys.ctx;
    const now = ctx.currentTime;
    const g = this.bus.gain;
    const d = this.detune.offset;
    if (!en.limiter) {
      if (this.limiterOrigin >= 0) {
        this.limiterOrigin = -1;
        g.cancelScheduledValues(now);
        d.cancelScheduledValues(now);
        // a cut already running keeps going (cancelScheduledValues only drops events that start after now), and
        // Firefox refuses any other event inside a curve (NotSupportedError): return to rest after it ends
        const running = this.curves.find(([a, b]) => a < now && b > now);
        const from = running ? running[1] + 0.001 : now;
        g.setTargetAtTime(1, from, 0.005);
        d.setTargetAtTime(0, from, 0.005);
        this.curves.length = 0;
      }
      return;
    }
    if (this.limiterOrigin < 0) {
      this.limiterOrigin = this.scheduledUntil = now;
    }
    const hz = en.num('limiter_hz', 18);
    const duty = Math.min(Math.max(en.num('limiter_duty', 0.45), 0.1), 0.9);
    const len = duty / hz;
    const drop = en.num('limiter_drop_rpm', 450);
    const horizon = now + 0.1;
    for (const t of en.cutTimes(this.limiterOrigin, this.scheduledUntil, horizon)) {
      const vol = new Float32Array(CURVE_POINTS);
      const cents = new Float32Array(CURVE_POINTS);
      for (let k = 0; k < CURVE_POINTS; k++) {
        const e = limiterEnv((k / (CURVE_POINTS - 1)) * duty, duty);
        vol[k] = 1 - (1 - en.limiterVolume(e)) * SOFT_CUT;
        cents[k] = 1200 * Math.log2(Math.max(0.5, 1 - (drop * SOFT_CUT * e) / Math.max(1, en.rpm)));
      }
      const at = Math.max(t, now + 0.002);
      try {
        g.setValueCurveAtTime(vol, at, len);
        d.setValueCurveAtTime(cents, at, len);
        this.curves.push([at, at + len]);
        while (this.curves.length && this.curves[0][1] < now) this.curves.shift();
        this.cutLog.push(at);
        if (this.cutLog.length > 512) this.cutLog.splice(0, 256);
      } catch {
        // overlapped a curve still running (a frame hitch): skip this cut
        this.cutSkips++;
      }
    }
    this.scheduledUntil = horizon;
  }

  dispose(): void {
    for (const l of this.layers) l.dispose();
    this.turbo?.dispose();
    this.blower?.dispose();
    for (const l of Object.values(this.roll)) l.dispose();
    this.rally.dispose();
    this.crash.dispose();
    this.cabin.dispose();
    this.pipe.dispose();
    this.herd.dispose();
    this.detune.stop();
    this.bus.disconnect();
    for (const n of [this.muffle, this.round, this.even, this.dull]) n.disconnect();
  }
}

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
