// Minimal Swiss-editorial HUD for the Rallyhawks Playground.
export class PlaygroundHud {
  readonly root: HTMLDivElement;
  private speedEl: HTMLSpanElement;
  private gearEl: HTMLSpanElement;
  private surfaceEl: HTMLSpanElement;
  private hintEl: HTMLDivElement;
  private hintHidden = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'pg-hud';
    this.root.innerHTML = `
      <div class="pg-badge">
        <span class="pg-title">RALLYHAWKS</span>
        <span class="pg-tag">PLAYGROUND</span>
      </div>
      <div class="pg-hint">
        <span><kbd>WASD</kbd> Drive</span>
        <span><kbd>Space</kbd> Handbrake</span>
        <span><kbd>C</kbd> Camera</span>
        <span><kbd>R</kbd> Reset</span>
        <span><kbd>M</kbd> Sound</span>
      </div>
      <div class="pg-telemetry">
        <div class="pg-meta">
          <span class="pg-surface">GRAVEL</span>
          <span class="pg-gear">1</span>
        </div>
        <div class="pg-speed"><span class="pg-num">0</span><span class="pg-unit">km/h</span></div>
      </div>
    `;
    parent.appendChild(this.root);
    this.speedEl = this.root.querySelector('.pg-num')!;
    this.gearEl = this.root.querySelector('.pg-gear')!;
    this.surfaceEl = this.root.querySelector('.pg-surface')!;
    this.hintEl = this.root.querySelector('.pg-hint')!;
  }

  update(speedKmh: number, gear: number, surface: string): void {
    const k = Math.round(Math.abs(speedKmh));
    this.speedEl.textContent = String(k);
    this.gearEl.textContent = gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear);
    this.surfaceEl.textContent = surface.toUpperCase();
    if (!this.hintHidden && k > 18) {
      this.hintHidden = true;
      this.hintEl.classList.add('faded');
    }
  }
}
