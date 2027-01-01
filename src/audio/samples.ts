// Sounds made in code while the game loads, and played as one-shots.
import { MAKERS } from './makers';
import type { Order } from './soundWorker';
import type { AudioSystem } from './system';

export type Set = keyof typeof MAKERS;
export type Kinds<S extends Set> = keyof (typeof MAKERS)[S] & string;
export interface Voice { level: number; out: AudioNode; pitch?: number; pos?: { x: number; y: number; z: number }; /** Seconds from now. */ late?: number; /** Nothing above this (Hz). */ bright?: number }

/** One maker for all sets; it ends when its last order is delivered. */
const orders = new Map<number, (data: Float32Array<ArrayBuffer>) => void>();
let worker: Worker | null = null, last = 0;
export function order<S extends Set>(set: S, kind: Kinds<S>, rate: number, done: (data: Float32Array<ArrayBuffer>) => void): void {
  if (!worker) {
    worker = new Worker(new URL('./soundWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { id, data } }: MessageEvent<{ id: number; data: Float32Array<ArrayBuffer> }>) => {
      orders.get(id)?.(data);
      orders.delete(id);
      if (orders.size) return;
      worker?.terminate();
      worker = null;
    };
    worker.onerror = (e) => console.warn('sounds', e.message);
  }
  orders.set(++last, done);
  worker.postMessage({ id: last, set, kind, rate } satisfies Order);
}

/** At most this many voices of one set at a time. */
const MOST = 28;

export class Samples<S extends Set> {
  private readonly made = {} as Record<Kinds<S>, AudioBuffer[]>;
  private readonly last: Partial<Record<Kinds<S>, number>> = {};
  private playing = 0;
  private closed = false;

  constructor(private readonly sys: AudioSystem, set: S) {
    const { ctx } = sys;
    for (const [kind, [count, share]] of Object.entries(MAKERS[set]) as [Kinds<S>, readonly [number, number, unknown]][]) {
      const rate = Math.max(22050, ctx.sampleRate * share), list: AudioBuffer[] = this.made[kind] = [];
      for (let i = 0; i < count; i++) order(set, kind, rate, (data) => {
        if (this.closed) return;
        const sound = ctx.createBuffer(1, data.length, rate);
        sound.copyToChannel(data, 0);
        list.push(sound);
      });
    }
  }

  /** How many are ready. */
  get ready(): number { return (Object.values(this.made) as AudioBuffer[][]).reduce((n, l) => n + l.length, 0); }

  play(kind: Kinds<S>, v: Voice): void {
    const { ctx } = this.sys, list = this.made[kind];
    if (!list.length || v.level < .003 || !this.sys.running || this.playing >= MOST) return;
    // never the same one twice running
    let pick = Math.floor(Math.random() * list.length);
    if (pick === this.last[kind]) pick = (pick + 1) % list.length;
    this.last[kind] = pick;
    const src = ctx.createBufferSource(), g = ctx.createGain(), pan = ctx.createStereoPanner();
    src.buffer = list[pick];
    src.playbackRate.value = (v.pitch ?? 1) * (.92 + Math.random() * .16);
    g.gain.value = v.level;
    pan.pan.value = v.pos ? this.sys.spatial(v.pos, this.sys.mix.attenuation.world).pan * .8 : (Math.random() - .5) * .8;
    if (v.bright) {
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = Math.min(v.bright, ctx.sampleRate * .45);
      tone.Q.value = .5;
      src.connect(tone).connect(g);
    } else src.connect(g);
    g.connect(pan).connect(v.out);
    this.playing++;
    src.onended = () => {
      this.playing--;
      pan.disconnect();
    };
    src.start(ctx.currentTime + (v.late ?? 0));
  }

  dispose(): void {
    this.closed = true;
  }
}
