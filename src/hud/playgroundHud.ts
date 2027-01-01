// Minimal Swiss-editorial HUD for the Altai rally circuit (lap timer, air-time pill, telemetry).
export function fmtTime(s: number): string {
  const tenths = Math.round(s * 10);
  const seconds = Math.floor(tenths / 10) % 60;
  return `${Math.floor(tenths / 600)}:${String(seconds).padStart(2, '0')}.${tenths % 10}`;
}

export class PlaygroundHud {
  readonly root: HTMLDivElement;
  private speedEl: HTMLSpanElement;
  private gearEl: HTMLSpanElement;
  private surfaceEl: HTMLSpanElement;
  private hintEl: HTMLDivElement;
  private lapNumEl: HTMLSpanElement;
  private lapTimeEl: HTMLSpanElement;
  private bestEl: HTMLDivElement;
  private airEl: HTMLDivElement;
  private hintHidden = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'pg-hud';
    this.root.innerHTML = `
      <div class="pg-badge">
        <span class="pg-title">RALLYHAWKS</span>
        <span class="pg-tag">ALTAI</span>
      </div>
      <div class="pg-lap">
        <div class="pg-lap-row"><span class="pg-lap-lbl">LAP <span class="pg-lap-num">1</span></span><span class="pg-lap-time">0:00.0</span></div>
        <div class="pg-best"></div>
      </div>
      <div class="pg-air"></div>
      <div class="pg-hint">
        <span><kbd>WASD</kbd> Drive</span>
        <span><kbd>Space</kbd> Handbrake</span>
        <span><kbd>C</kbd> Camera</span>
        <span><kbd>R</kbd> Reset</span>
        <span><kbd>F</kbd> Repair</span>
        <span><kbd>V</kbd> Look, click switches</span>
        <span><kbd>M</kbd> Sound</span>
        <span><kbd>P</kbd> Pause</span>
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
    this.lapNumEl = this.root.querySelector('.pg-lap-num')!;
    this.lapTimeEl = this.root.querySelector('.pg-lap-time')!;
    this.bestEl = this.root.querySelector('.pg-best')!;
    this.airEl = this.root.querySelector('.pg-air')!;
  }

  update(speedKmh: number, gear: number, surface: string, lap: number, lapTimeS: number, bestLapS: number | null, airDisplayS: number): void {
    const k = Math.round(Math.abs(speedKmh));
    this.speedEl.textContent = String(k);
    this.gearEl.textContent = gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear);
    this.surfaceEl.textContent = surface === 'grass' ? 'STEPPE' : surface === 'rock' ? 'TIMBER' : surface.toUpperCase();
    this.lapNumEl.textContent = String(lap);
    this.lapTimeEl.textContent = fmtTime(lapTimeS);
    if (bestLapS !== null) {
      this.bestEl.textContent = `BEST ${fmtTime(bestLapS)}`;
      this.bestEl.classList.add('show');
    }
    if (airDisplayS >= 0.25) {
      this.airEl.textContent = `AIR ${airDisplayS.toFixed(1)}s`;
      this.airEl.classList.add('show');
    } else {
      this.airEl.classList.remove('show');
    }
    if (!this.hintHidden && k > 18) {
      this.hintHidden = true;
      this.hintEl.classList.add('faded');
    }
  }
}
