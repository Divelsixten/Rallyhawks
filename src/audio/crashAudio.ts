// Plays what hits do to the car: the blow, the metal, the glass, and the rattling that stays until the car is repaired
// (crashModel.ts makes the samples and decides how loud).
import { events, type GameEvents, type Pane } from '../game/events';
import type { Vehicle } from '../sim/vehicle';
import { crashMix, draught, rattle, wear } from './crashModel';
import { fenceHush, fenceMix } from './fenceModel';
import { ramp } from './mix';
import { softClip } from './rallyModel';
import { Samples, type Kinds } from './samples';
import type { AudioSystem } from './system';

/** Loudness from outside and from the seat: of everything here, and of the rattling in it. At most CRASH * .56 goes to the surface group. */
const DRIVE = .7, CRASH = 1.6, CRASH_INSIDE = 1.25, RATTLE = .35, RATTLE_INSIDE = .65;
/** Hits closer together than this are one, unless the next is much harder (s). */
const GAP = .13;
type Kind = Kinds<'crash'>;
/** Panels that break within this time belong to one crash (s). */
const SAME_FENCE = .7;

export class CrashAudio {
  /** How open the cabin is, 0..1, for the wind and the engine (rallyAudio.ts). */
  open = 0;
  /** Just after a blow nothing else is heard: 1 = the engine steps back, 0 = not at all. */
  hush = 0;
  /** How much of the body is bent, 0..1. */
  worn = 0;
  readonly samples: Samples<'crash'>;
  private readonly bus: GainNode;
  private readonly round: WaveShaperNode;
  private readonly out: GainNode;
  /** From the seat the metal comes through the body: dull. The glass breaks beside the driver. */
  private readonly body: BiquadFilterNode;
  private readonly gone = new Set<Pane>();
  private readonly off: (() => void)[];
  // what has happened since the last frame: one crash may report itself more than once
  private bump: GameEvents['impact'] | null = null;
  private crash: GameEvents['damage'] | null = null;
  private since = 9;
  private force = 0;
  /** Crashes in quick succession, each a little quieter than the one before. */
  private heat = 0;
  private cracked = -9;
  private broke = -9;
  private next = 0;
  /** Broken so far in this crash through a fence. */
  private panels = 0;
  private readonly compression = [0, 0, 0, 0];
  private shake = 0;
  private tired = 0;
  private due = -1;

  constructor(private readonly sys: AudioSystem, private readonly vehicle: Vehicle) {
    const { ctx } = sys;
    this.bus = ctx.createGain();
    this.bus.gain.value = DRIVE;
    this.round = ctx.createWaveShaper();
    this.round.curve = softClip(.6);
    this.out = ctx.createGain();
    this.out.gain.value = CRASH;
    this.body = ctx.createBiquadFilter();
    this.body.type = 'lowpass';
    this.body.Q.value = .5;
    this.body.connect(this.bus).connect(this.round).connect(this.out).connect(sys.groups.surface);
    this.samples = new Samples(sys, 'crash');

    this.off = [
      events.on('impact', (e) => { if (!e.marked && (!this.bump || e.speed > this.bump.speed)) this.bump = e; }),
      events.on('breakable', (e) => { if (e.category === 'fence') this.fence(e); }),
      events.on('damage', (e) => {
        this.worn = wear(this.worn, e.depth);
        if (!this.crash || e.kmh > this.crash.kmh) this.crash = e;
      }),
      events.on('glass', (e) => {
        if (e.gone) {
          this.gone.add(e.pane);
          this.open = draught(this.gone);
          this.play('burst', .75 + .35 * e.force, 1, this.bus, e.pos);
        } else if (ctx.currentTime - this.cracked > .15) {
          this.cracked = ctx.currentTime;
          this.play('crack', .7 + .4 * e.force, 1.08 - .16 * e.force, this.bus, e.pos);
        }
      }),
      events.on('lamp', (e) => this.play('lamp', .6, 1, this.body, e.pos, .01 + .03 * Math.random())),
      events.on('mirror', (e) => this.play('lamp', .5, 1.25, this.body, e.pos, .02 + .04 * Math.random())),
      events.on('panel', ({ panel, what }) => {
        if (what !== 'tear' || (panel !== 'doorLeft' && panel !== 'doorRight')) return;
        this.gone.add(panel);
        this.open = draught(this.gone);
      }),
      events.on('repair', () => {
        this.worn = this.open = this.heat = this.hush = this.tired = 0;
        this.gone.clear();
      }),
    ];
  }

  /** Once a frame, while the sound runs. */
  update(dt: number): void {
    const { crash, bump, sys } = this;
    this.crash = this.bump = null;
    this.since += dt;
    this.heat *= Math.exp(-dt / 1.2);
    this.hush *= Math.exp(-dt / .22);
    this.out.gain.setTargetAtTime(sys.inside ? CRASH_INSIDE : CRASH, sys.ctx.currentTime, .05);
    this.body.frequency.setTargetAtTime(sys.inside ? 2600 : 15000, sys.ctx.currentTime, .05);
    const kmh = Math.max(crash?.kmh ?? 0, bump?.speed ?? 0);
    if (kmh && (this.since > GAP || kmh > this.force * 1.5)) {
      this.since = 0;
      this.force = kmh;
      const less = 1 / (1 + .5 * this.heat);
      this.heat += 1;
      if (crash) this.hit(crash, kmh, less);
      else this.play('thump', (.2 + .5 * ramp(kmh, 4, 60)) * less, 1.15, this.body, bump!.pos);
    }
    this.loose(dt);
  }

  private hit(e: GameEvents['damage'], kmh: number, less: number): void {
    const m = crashMix(kmh, e.depth, e.scrape), { inside } = this.sys;
    this.hush = Math.max(this.hush, m.crunch * less);
    this.play('thump', m.thump * (inside ? 1.15 : .9), 1, this.body, e.pos);
    this.play(m.hard ? 'hard' : 'soft', m.crunch * less, m.pitch, this.body, e.pos, .004);
    this.play('scrape', m.scrape * less, m.pitch * (.85 + .4 * ramp(this.vehicle.speedKmh, 10, 90)), this.body, e.pos, .03);
    this.play('debris', m.debris * (inside ? .5 : 1), 1, this.body, e.pos, .05);
  }

  /** Each panel breaks by itself, a little after the one before: more of them make the crash longer, not louder. */
  private fence(e: GameEvents['breakable']): void {
    const now = this.sys.ctx.currentTime, { inside } = this.sys;
    if (e.other) { // somewhere over there
      const m = fenceMix(e.mesh, e.speed, 0), bright = m.bright * (inside ? .5 : 1);
      this.samples.play(e.sound === 'iron' ? 'iron' : 'snap', { level: m.snap * .8 * this.sys.spatial(e.pos, this.sys.mix.attenuation.world).gain, pitch: m.pitch, out: this.bus, pos: e.pos, late: 0, bright });
      return;
    }
    if (now - this.broke > SAME_FENCE) this.panels = 0;
    const nth = this.panels++, m = fenceMix(e.mesh, e.speed, nth), bright = m.bright * (inside ? .6 : 1);
    // several fall in the same step of the physics
    const late = Math.max(0, this.next - now) + (nth ? .008 + .03 * Math.random() : 0);
    if (late > .5) return;
    this.broke = now;
    this.next = now + late + .035;
    this.hush = Math.max(this.hush, fenceHush(e.speed) * (nth ? .6 : 1));
    this.play('thump', m.thump, 1.2, this.body, e.pos);
    const play = (kind: Kind, level: number, pitch: number, after: number) => this.samples.play(kind, { level, pitch, out: this.bus, pos: e.pos, late: late + after, bright });
    if (e.sound === 'iron') return play('iron', m.snap * .8, m.pitch, 0);
    play('snap', m.snap, m.pitch, 0);
    play('post', m.post, m.pitch, .004 + .02 * Math.random());
    // the boards are in the air first, and behind the car by the time they land
    if (nth < 6) play('clatter', m.clatter * (inside ? .55 : 1), m.pitch, .12 + .2 * Math.random());
  }

  /** Bent panels tap as the wheels jump. After some seconds of it they settle, so that a rough road doesn't clatter without end. */
  private loose(dt: number): void {
    const { wheels } = this.vehicle;
    let jump = 0;
    wheels.forEach((w, i) => {
      jump += Math.abs(w.compression - this.compression[i]) / 4;
      this.compression[i] = w.compression;
    });
    this.shake += (Math.min(jump / Math.max(dt, .001), 3) - this.shake) * (1 - Math.exp(-dt * 12));
    const k = rattle(this.worn, this.shake);
    this.tired += (Math.min(1, k.rate / 4) - this.tired) * (1 - Math.exp(-dt / 5));
    this.due += k.rate * (1 - .6 * this.tired) * dt;
    if (this.due < 0) return;
    this.due = Math.log(1 - Math.random());
    this.play('tin', k.level * (.4 + .6 * Math.random()) * (this.sys.inside ? RATTLE_INSIDE : RATTLE), .8 + .4 * Math.random(), this.body);
  }

  private play(kind: Kind, level: number, pitch: number, out: AudioNode, pos?: { x: number; y: number; z: number }, late = 0): void {
    this.samples.play(kind, { level, pitch, out, pos, late });
  }

  dispose(): void {
    this.samples.dispose();
    for (const f of this.off) f();
    for (const n of [this.body, this.bus, this.round, this.out]) n.disconnect();
  }
}
