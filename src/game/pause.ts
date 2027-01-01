// The pause itself, without a menu: P, Esc or Start on the gamepad turn it on and off. While it is on, main.ts works
// out and draws nothing; the last picture stays on the screen. A menu imports `pause`, shows itself through `watch`
// and goes on with `pause.set(false)`.

/** Keys that would work switches of the car or hand the camera to the mouse. */
const DEAF = /^(KeyV|KeyH|Digit\d|Comma|Period)$/;

export class Pause {
  private stopped = false;
  private readonly watchers = new Set<(on: boolean) => void>();

  get on(): boolean { return this.stopped; }

  set(on: boolean): void {
    if (on === this.stopped) return;
    this.stopped = on;
    for (const w of this.watchers) w(on);
  }

  toggle(): void { this.set(!this.stopped); }

  /** `w` is called with every change. Returns how to stop that. */
  watch(w: (on: boolean) => void): () => void {
    this.watchers.add(w);
    return () => { this.watchers.delete(w); };
  }

  /** Keep the car's keys quiet during the pause. */
  attach(target: EventTarget): this {
    target.addEventListener('keydown', (e) => { if (this.stopped && DEAF.test((e as KeyboardEvent).code)) e.stopImmediatePropagation(); }, true);
    return this;
  }
}

export const pause = new Pause();
