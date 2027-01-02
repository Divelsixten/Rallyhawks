// Co-driver (Tung Tung Sahur) pacenote audio player with rally helmet intercom DSP.
import { PACE_TOKENS, type PaceToken } from '../game/pacenotes';
import type { AudioSystem } from './system';

/** Build a subtle soft-clip curve for authentic rally helmet-intercom warmth. */
function makeIntercomCurve(): Float32Array<ArrayBuffer> {
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * 1.45) / Math.tanh(1.45);
  }
  return curve;
}

export class PacenotesAudio {
  enabled = true;
  private readonly bus: GainNode;
  private readonly active: AudioBufferSourceNode[] = [];
  private nextTime = 0;
  private readonly queue: PaceToken[][] = [];

  constructor(private readonly sys: AudioSystem) {
    const ctx = sys.ctx;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 300;
    hp.Q.value = 0.7;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3500;
    lp.Q.value = 0.75;

    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 1750;
    presence.Q.value = 1.1;
    presence.gain.value = 4.5;

    const drive = ctx.createWaveShaper();
    drive.curve = makeIntercomCurve();

    this.bus = ctx.createGain();
    this.bus.gain.value = 1.55;
    // Route into sfx so pause, mute, and master volume apply automatically
    this.bus.connect(hp).connect(lp).connect(presence).connect(drive).connect(sys.groups.sfx);

    void sys.loadAll(PACE_TOKENS);
  }

  /** Queue a phrase (e.g. ['A_Pace_Rechts', 'A_Pace_3', 'A_Pace_MachtZu']). */
  say(tokens: readonly PaceToken[]): void {
    if (!this.enabled || !tokens.length || !this.sys.running || this.sys.paused) return;
    // Keep queue fresh: if more than 2 calls back up, drop older queued call so notes stay timely
    if (this.queue.length >= 2) this.queue.shift();
    this.queue.push([...tokens]);
    this.pump();
  }

  /** Cancel any in-flight or queued speech (on pause, stage restart, or mute toggle). */
  clear(): void {
    this.queue.length = 0;
    this.nextTime = 0;
    for (const src of this.active.splice(0)) {
      try { src.stop(); } catch { /* already ended */ }
      src.disconnect();
    }
  }

  private pump(): void {
    if (!this.sys.running || this.sys.paused) return;
    const ctx = this.sys.ctx;
    const now = ctx.currentTime;
    // Only schedule next phrase once the previous phrase is nearly finished
    if (this.nextTime > now + 0.12) return;
    const phrase = this.queue.shift();
    if (!phrase) return;

    let t = Math.max(now + 0.02, this.nextTime + 0.14);
    this.playClick(t - 0.015);

    for (const tok of phrase) {
      const buf = this.sys.buffers.get(tok);
      if (!buf) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(this.bus);
      src.onended = () => {
        const idx = this.active.indexOf(src);
        if (idx >= 0) this.active.splice(idx, 1);
        src.disconnect();
        this.pump();
      };
      this.active.push(src);
      src.start(t);
      // Slight 55 ms overlap keeps consecutive words ("Rechts 3") flowing naturally like rally radio
      t += Math.max(0.18, buf.duration - 0.055);
    }
    this.nextTime = t;
  }

  /** Tiny 14 ms PTT intercom squelch tick before a call. */
  private playClick(when: number): void {
    const ctx = this.sys.ctx;
    const len = Math.max(1, Math.round(ctx.sampleRate * 0.014));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.sin((i / len) * Math.PI);
      d[i] = (Math.random() * 2 - 1) * env * 0.09;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(this.bus);
    src.onended = () => src.disconnect();
    src.start(Math.max(ctx.currentTime, when));
  }
}
