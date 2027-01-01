// Finds stutters (temporary, for hunting them): REC at the top right notes every frame of a drive, where the car was and
// what the time went into. STOP saves it all as a file and shows the worst moments.
// It writes into memory set aside when the recording starts, so that it does not cause the stutters it looks for.
import { events } from '../game/events';

/** The parts of our own work in a frame, in their order. */
export const PARTS = ['physics', 'car', 'world', 'mirror', 'picture', 'rest'] as const;
const COLUMNS = ['t', 'ms', 'x', 'y', 'z', 'kmh', ...PARTS, 'gpu', 'calls', 'ktris', 'heap', 'programs', 'textures', 'scale'] as const;
type Column = (typeof COLUMNS)[number];
const AT = Object.fromEntries(COLUMNS.map((c, i) => [c, i])) as Record<Column, number>;
const WIDE = COLUMNS.length;
/** Frames in one recording: ten minutes at 144 a second. */
const ROOM = 86_400;
const NOTED = ['landing', 'impact', 'breakable', 'damage', 'glass', 'lamp', 'panel', 'repair', 'splash'] as const;

export type Note = [t: number, what: string];
export interface Stutter { t: number; ms: number; usual: number; x: number; z: number; kmh: number; cause: string; near: string[] }
export interface Summary { frames: number; seconds: number; fps: number; slowest1: number; stutters: Stutter[] }

const median = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1] ?? 0;

/** A stutter lasts much longer than the frames just before it: a stretch that is slow throughout has none. */
export function summarise(rows: Float32Array, frames: number, notes: readonly Note[]): Summary {
  const at = (i: number, c: Column) => rows[i * WIDE + AT[c]];
  const times = Array.from({ length: frames }, (_, i) => at(i, 'ms')), total = times.reduce((a, b) => a + b, 0);
  const own = (i: number) => PARTS.reduce((s, p) => s + at(i, p), 0);
  const stutters: Stutter[] = [];
  for (let i = 10; i < frames; i++) {
    const before = Array.from({ length: Math.min(i, 30) }, (_, k) => i - 1 - k), usual = median(before.map((k) => times[k])), ms = times[i], t = at(i, 't');
    if (ms < usual * 1.6 || ms < usual + 6) continue;
    if (notes.some(([n, what]) => what === 'hidden' && n > t - 500 && n < t + ms + 500)) continue; // another tab was in front
    let cause = 'graphics card or browser', most = ms - own(i) - median(before.map((k) => times[k] - own(k)));
    for (const p of PARTS) {
      const more = at(i, p) - median(before.map((k) => at(k, p)));
      if (more > most) { most = more; cause = p; }
    }
    const next = Math.min(i + 1, frames - 1);
    if (at(next, 'programs') > at(i - 1, 'programs')) cause += ', new shader';
    if (at(next, 'textures') > at(i - 1, 'textures')) cause += ', new texture';
    if (at(next, 'heap') < at(i - 1, 'heap') - 2) cause += ', memory clean-up';
    const near = [...new Set(notes.filter(([n]) => n > t - 300 && n < t + ms).map(([, what]) => what))];
    stutters.push({ t, ms, usual, x: at(i, 'x'), z: at(i, 'z'), kmh: at(i, 'kmh'), cause, near });
  }
  const worst = [...times].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(frames / 100)));
  return { frames, seconds: total / 1000, fps: total ? frames * 1000 / total : 0, slowest1: worst.reduce((a, b) => a + b, 0) / worst.length, stutters: stutters.sort((a, b) => b.ms - b.usual - a.ms + a.usual) };
}

export interface FrameFacts { x: number; y: number; z: number; kmh: number; gpu: number; calls: number; ktris: number; programs: number; textures: number; scale: number }

export class Recorder {
  on = false;
  private rows = new Float32Array(0);
  private notes: Note[] = [];
  private frames = 0;
  private open = false;
  private started = 0;
  private mark = 0;
  private readonly button = document.createElement('button');
  private readonly report = document.createElement('pre');

  /** `about`: what the machine is and how the picture is drawn, for the file. */
  constructor(parent: HTMLElement, private readonly about: () => Record<string, unknown>) {
    const box = document.createElement('div');
    box.id = 'recorder';
    this.button.textContent = '● REC';
    this.button.tabIndex = -1;
    // it must not take the keys: Space is the handbrake
    this.button.addEventListener('mousedown', (e) => e.preventDefault());
    this.button.addEventListener('click', () => { this.button.blur(); if (this.on) this.stop(); else this.start(); });
    this.report.hidden = true;
    this.report.addEventListener('click', () => { this.report.hidden = true; });
    box.append(this.button, this.report);
    parent.appendChild(box);
    for (const k of NOTED) events.on(k, () => this.note(k));
    document.addEventListener('visibilitychange', () => this.note('hidden'));
  }

  private note(what: string): void {
    if (this.on) this.notes.push([performance.now() - this.started, what]);
  }

  private start(): void {
    this.rows = new Float32Array(ROOM * WIDE);
    this.notes = [];
    this.frames = 0;
    this.open = false;
    this.started = performance.now();
    this.on = true;
    this.report.hidden = true;
    this.button.textContent = '■ STOP';
    this.button.classList.add('on');
  }

  /** At the start of a frame: how long the one before lasted is known only now. */
  begin(now: number): void {
    if (!this.on) return;
    if (this.open) {
      this.rows[this.frames * WIDE + AT.ms] = now - this.started - this.rows[this.frames * WIDE + AT.t];
      if (++this.frames >= ROOM) return this.stop();
    }
    this.open = true;
    this.rows[this.frames * WIDE + AT.t] = now - this.started;
    this.mark = performance.now();
  }

  /** The game stands still: the frame under way does not count, nor does the time until the next one. */
  skip(): void { this.open = false; }

  /** `part` is done: the time since the last call went into it. */
  done(part: (typeof PARTS)[number]): void {
    if (!this.on || !this.open) return;
    const now = performance.now();
    this.rows[this.frames * WIDE + AT[part]] = now - this.mark;
    this.mark = now;
  }

  facts(f: FrameFacts): void {
    if (!this.on || !this.open) return;
    const k = this.frames * WIDE, heap = (performance as { memory?: { usedJSHeapSize: number } }).memory; // Chrome only
    for (const c in f) this.rows[k + AT[c as keyof FrameFacts]] = f[c as keyof FrameFacts];
    this.rows[k + AT.heap] = heap ? heap.usedJSHeapSize / 1e6 : 0;
  }

  private stop(): void {
    this.on = false;
    this.button.textContent = '● REC';
    this.button.classList.remove('on');
    if (!this.frames) return;
    const sum = summarise(this.rows, this.frames, this.notes);
    const rows = Array.from({ length: this.frames }, (_, i) => Array.from(this.rows.subarray(i * WIDE, (i + 1) * WIDE), (v) => Math.round(v * 100) / 100));
    const url = URL.createObjectURL(new Blob([JSON.stringify({ about: this.about(), summary: sum, columns: COLUMNS, notes: this.notes, rows })], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `rallyhawks-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.rows = new Float32Array(0);
    this.report.textContent = [
      `${sum.fps.toFixed(0)} fps · slowest 1 % ${sum.slowest1.toFixed(0)} ms · ${sum.stutters.length} stutters in ${sum.seconds.toFixed(0)} s`,
      ...sum.stutters.slice(0, 6).map((s) => `${s.ms.toFixed(0)} ms at ${(s.t / 1000).toFixed(1)} s · ${s.cause}${s.near.length ? ` · ${s.near.join(', ')}` : ''}`),
      `saved as ${a.download}`,
    ].join('\n');
    this.report.hidden = false;
  }
}
