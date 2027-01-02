// Atmospheric native <dialog> Pause Menu overlay matching the Altai / Direction D rally UI.
import { WEATHER_NAMES, WEATHERS, type WeatherKind } from '../world/weather';
import { QUALITY_LABELS, QUALITY_PREFS, type QualityPref } from '../menu/prefs';
import { keepFocus } from '../menu/focus';
import { fmtDelta, fmtTime } from './playgroundHud';

export interface PauseSnapshot {
  carName: string;
  stageName: string;
  stageDistM: number;
  stageLenM: number;
  lapTimeS: number;
  sectorDelta: number | null;
  muted: boolean;
  cameraName: string;
  assistOn: boolean;
  weather: WeatherKind;
  /** In a room the weather is the host's; the others only see it. */
  weatherFixed?: boolean;
  coDriverOn?: boolean;
  quality?: QualityPref;
}

export interface PauseActions {
  onResume: () => void;
  onRestart: () => void;
  onRepair: () => void;
  onToggleMute: () => boolean;
  onCycleCamera: () => string;
  onToggleAssist: () => boolean;
  onWeather: (kind: WeatherKind) => void;
  onQuality?: (q: QualityPref) => void;
  onToggleCoDriver?: () => boolean;
  onMainMenu?: () => void;
}

/** What the views are called. */
const CAMERAS: Record<string, string> = { chase: 'Verfolger', cockpit: 'Cockpit' };

const CONTROLS_LIST: readonly [string, string][] = [
  ['W / S', 'Gas / Bremse'],
  ['A / D', 'Lenken'],
  ['Leertaste', 'Handbremse'],
  ['Umschalt', 'Kupplung treten'],
  ['E / Q', 'Hoch- / herunterschalten (Getriebe manuell)'],
  ['C', 'Kamera wechseln'],
  ['R', 'Auf Strecke zurücksetzen'],
  ['F', 'Fahrzeug reparieren'],
  ['L / K', 'Abblendlicht / Zusatzscheinwerfer'],
  ['I', 'Innenlicht'],
  ['J / U', 'Scheibenwischer / Waschanlage'],
  ['B  ·  , / .', 'Warnblinker · Blinker links / rechts'],
  ['H', 'Hupe'],
  ['T', 'Traktionshilfe ein / aus'],
  ['M', 'Ton ein / aus'],
  ['P / Esc', 'Pause'],
];

export class PauseMenu {
  readonly dialog: HTMLDialogElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly subEl: HTMLParagraphElement;
  private readonly timeEl: HTMLDivElement;
  private readonly timeMetaEl: HTMLDivElement;
  private readonly detailEl: HTMLDivElement;
  private readonly buttons: HTMLButtonElement[];
  private panel: 'none' | 'controls' | 'settings' = 'none';
  private snapshot: PauseSnapshot | null = null;

  constructor(parent: HTMLElement, private readonly actions: PauseActions) {
    this.dialog = document.createElement('dialog');
    this.dialog.id = 'pause-menu';
    this.dialog.setAttribute('aria-labelledby', 'pause-title');
    this.dialog.innerHTML = `
      <div class="pause-shell">
        <div class="pause-left">
          <div class="pause-head">
            <span class="pause-kicker">PAUSIERT</span>
            <h1 id="pause-title" class="pause-title">Altai Steppe</h1>
            <p class="pause-sub"></p>
          </div>
          <div class="pause-rule" aria-hidden="true"></div>
          <nav class="pause-nav" aria-label="Pausenmenü">
            <button type="button" class="pause-item" data-act="resume" autofocus>Fortfahren</button>
            <button type="button" class="pause-item" data-act="restart">Etappe neu starten</button>
            <button type="button" class="pause-item" data-act="repair">Fahrzeug reparieren</button>
            <button type="button" class="pause-item" data-act="controls">Steuerung</button>
            <button type="button" class="pause-item" data-act="settings">Einstellungen</button>
            ${actions.onMainMenu ? '<button type="button" class="pause-item" data-act="main-menu">Hauptmenü</button>' : ''}
          </nav>
          <p class="pause-hint">ESC Fortfahren &nbsp;&nbsp;·&nbsp;&nbsp; ↑ ↓ Auswählen &nbsp;&nbsp;·&nbsp;&nbsp; ENTER Bestätigen</p>
        </div>
        <div class="pause-right">
          <div class="pause-detail" hidden></div>
          <div class="pause-summary">
            <div class="pause-time">0:00.0</div>
            <div class="pause-time-meta">Aktuelle Etappenzeit</div>
          </div>
        </div>
      </div>
    `;
    parent.appendChild(this.dialog);

    this.titleEl = this.dialog.querySelector('.pause-title')!;
    this.subEl = this.dialog.querySelector('.pause-sub')!;
    this.timeEl = this.dialog.querySelector('.pause-time')!;
    this.timeMetaEl = this.dialog.querySelector('.pause-time-meta')!;
    this.detailEl = this.dialog.querySelector('.pause-detail')!;
    this.buttons = [...this.dialog.querySelectorAll<HTMLButtonElement>('.pause-item')];

    this.dialog.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
      if (!btn) return;
      keepFocus(this.dialog, () => this.handleAction(btn.dataset.act!, btn.dataset.kind));
    });

    this.dialog.addEventListener('keydown', (e) => {
      if (!e.key.startsWith('Arrow')) return;
      e.preventDefault();
      const here = document.activeElement as HTMLButtonElement, options = [...this.detailEl.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const inside = options.includes(here), list = inside ? options : this.buttons, idx = list.indexOf(here), step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
      // sideways from the menu into what is open beside it, and from its first button back
      if (!inside && e.key === 'ArrowRight') return options[0]?.focus();
      if (!inside && e.key === 'ArrowLeft') return;
      if (inside && e.key === 'ArrowLeft' && idx === 0) return (this.buttons.find((b) => b.classList.contains('is-open')) ?? this.buttons[0]).focus();
      list[idx < 0 ? 0 : (idx + step + list.length) % list.length].focus();
    });

    // Native <dialog> handles Esc and close(); reset returnValue and notify caller once.
    this.dialog.addEventListener('close', () => {
      this.dialog.returnValue = '';
      this.panel = 'none';
      this.renderDetail();
      this.actions.onResume();
    });
  }

  get open(): boolean {
    return this.dialog.open;
  }

  show(snap: PauseSnapshot): void {
    this.snapshot = snap;
    this.panel = 'none';
    const stageKm = Math.max(0.1, snap.stageLenM / 1000);
    const curKm = Math.min(stageKm, Math.max(0, snap.stageDistM / 1000));
    this.titleEl.textContent = snap.stageName;
    this.subEl.textContent = `${snap.carName}  ·  Etappe ${curKm.toFixed(1)} / ${stageKm.toFixed(1)} km`;
    this.timeEl.textContent = fmtTime(snap.lapTimeS);
    this.timeMetaEl.textContent = snap.sectorDelta !== null
      ? `Aktuelle Etappenzeit  ·  Sektor ${fmtDelta(snap.sectorDelta)}`
      : 'Aktuelle Etappenzeit';
    this.renderDetail();
    if (!this.dialog.open) this.dialog.showModal();
    this.buttons[0].focus();
  }

  /** The weather has changed while the menu is open (the host's choice). */
  setWeather(kind: WeatherKind): void {
    if (!this.snapshot) return;
    this.snapshot.weather = kind;
    if (this.open) keepFocus(this.dialog, () => this.renderDetail());
  }

  close(): void {
    if (this.dialog.open) this.dialog.close();
  }

  private handleAction(act: string, kind?: string): void {
    switch (act) {
      case 'weather':
        if (this.snapshot && !this.snapshot.weatherFixed) this.actions.onWeather(this.snapshot.weather = kind as WeatherKind);
        this.renderDetail();
        break;
      case 'quality':
        if (this.snapshot) this.actions.onQuality?.(this.snapshot.quality = kind as QualityPref);
        this.renderDetail();
        break;
      case 'resume':
        this.close();
        break;
      case 'restart':
        this.actions.onRestart();
        this.close();
        break;
      case 'repair':
        this.actions.onRepair();
        this.close();
        break;
      case 'controls':
        this.panel = this.panel === 'controls' ? 'none' : 'controls';
        this.renderDetail();
        break;
      case 'settings':
        this.panel = this.panel === 'settings' ? 'none' : 'settings';
        this.renderDetail();
        break;
      case 'toggle-mute':
        if (this.snapshot) this.snapshot.muted = this.actions.onToggleMute();
        this.renderDetail();
        break;
      case 'cycle-camera':
        if (this.snapshot) this.snapshot.cameraName = this.actions.onCycleCamera();
        this.renderDetail();
        break;
      case 'toggle-assist':
        if (this.snapshot) this.snapshot.assistOn = this.actions.onToggleAssist();
        this.renderDetail();
        break;
      case 'toggle-codriver':
        if (this.snapshot && this.actions.onToggleCoDriver) {
          this.snapshot.coDriverOn = this.actions.onToggleCoDriver();
          this.renderDetail();
        }
        break;
      case 'main-menu':
        this.actions.onMainMenu?.();
        break;
    }
  }

  private renderDetail(): void {
    this.buttons.forEach((b) => {
      const active = (b.dataset.act === 'controls' && this.panel === 'controls') || (b.dataset.act === 'settings' && this.panel === 'settings');
      b.classList.toggle('is-open', active);
    });
    if (this.panel === 'none' || !this.snapshot) {
      this.detailEl.hidden = true;
      this.detailEl.innerHTML = '';
      return;
    }
    this.detailEl.hidden = false;
    if (this.panel === 'controls') {
      this.detailEl.innerHTML = `
        <h2 class="pause-detail-title">Steuerung</h2>
        <dl class="pause-keys">${CONTROLS_LIST.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>
      `;
      return;
    }
    const s = this.snapshot;
    this.detailEl.innerHTML = `
      <h2 class="pause-detail-title">Einstellungen</h2>
      <div class="pause-opts">
        <button type="button" class="pause-opt" data-act="toggle-mute"><span>Ton</span><strong>${s.muted ? 'Aus' : 'Ein'}</strong></button>
        ${this.actions.onToggleCoDriver ? `<button type="button" class="pause-opt" data-act="toggle-codriver"><span>Beifahrer</span><strong>${s.coDriverOn !== false ? 'Ein' : 'Aus'}</strong></button>` : ''}
        <button type="button" class="pause-opt" data-act="cycle-camera"><span>Kamera</span><strong>${CAMERAS[s.cameraName] ?? s.cameraName}</strong></button>
        <button type="button" class="pause-opt" data-act="toggle-assist"><span>Traktionshilfe</span><strong>${s.assistOn ? 'Ein' : 'Aus'}</strong></button>
      </div>
      ${this.actions.onQuality ? `<h2 class="pause-detail-title pause-weather-title">Grafikqualität</h2>
      <div class="pause-weather" role="group" aria-label="Grafikqualität">
        ${QUALITY_PREFS.map((q) => `<button type="button" class="pause-opt" data-act="quality" data-kind="${q}" aria-pressed="${q === s.quality}"><span>${QUALITY_LABELS[q]}</span></button>`).join('')}
      </div>` : ''}
      <h2 class="pause-detail-title pause-weather-title">Wetter${s.weatherFixed ? ' · bestimmt der Gastgeber' : ''}</h2>
      <div class="pause-weather" role="group" aria-label="Wetter">
        ${WEATHERS.map((k) => `<button type="button" class="pause-opt" data-act="weather" data-kind="${k}" aria-pressed="${k === s.weather}"${s.weatherFixed ? ' disabled' : ''}><span>${WEATHER_NAMES[k]}</span></button>`).join('')}
      </div>
    `;
  }
}
