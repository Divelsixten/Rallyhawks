// Entwurf 2 (Bottom Cinema Strip) Main Menu, Garage, Singleplayer, Multiplayer, Settings, and Credits UI.
import { keepFocus } from './focus';
import { fmtOdo } from '../hud/playgroundHud';
import { chooseWeather, WEATHER_NAMES, WEATHERS, type WeatherKind } from '../world/weather';
import {
  CREDITS,
  QUALITY_LABELS,
  QUALITY_PREFS,
  savePrefs,
  STAGES,
  type CarId,
  type CarSummary,
  type LaunchConfig,
  type MenuPrefs,
  type QualityPref,
  type RouteSvgData,
} from './prefs';
import { Lobby } from './lobby';
import type { MenuView, WorkshopLightsState } from './workshop';

export interface MainMenuCallbacks {
  onViewChange: (view: MenuView) => void;
  onSelectCar: (id: CarId, liveryIndex: number) => Promise<void> | void;
  onSelectLivery: (id: CarId, liveryIndex: number) => void;
  onToggleLamp: (which: 'lights' | 'spots' | 'hazard') => WorkshopLightsState;
  onToggleDim: () => WorkshopLightsState;
  onQuality?: (q: QualityPref) => void;
  onResetOrbit: () => void;
  getLightsState: () => WorkshopLightsState;
  onLaunch: (cfg: LaunchConfig) => void;
}

const NAV_ITEMS: readonly { id: Exclude<MenuView, 'main'>; label: string }[] = [
  { id: 'single', label: 'Einzelspieler' },
  { id: 'multi', label: 'Mehrspieler' },
  { id: 'garage', label: 'Garage' },
  { id: 'settings', label: 'Einstellungen' },
  { id: 'credits', label: 'Credits' },
];

const CAMERA_NAMES = ['Verfolger', 'Cockpit'] as const;

function renderRouteSvg(route: RouteSvgData | null): string {
  if (!route?.path) return '';
  return `
    <svg class="rh-route-svg" viewBox="${route.viewBox}" width="220" height="170" aria-hidden="true">
      <path d="${route.path}" fill="none" stroke="rgba(10,12,14,0.65)" stroke-width="5" stroke-linejoin="round" />
      <path d="${route.path}" fill="none" stroke="rgba(246,244,238,0.88)" stroke-width="2.1" stroke-linejoin="round" />
      ${route.sectors.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="#f6f4ee" opacity="0.8" />`).join('')}
      <circle cx="${route.start[0]}" cy="${route.start[1]}" r="4.2" fill="#e04533" stroke="#0d0f11" stroke-width="1.4" />
    </svg>
  `;
}

export class MainMenu {
  readonly root: HTMLDivElement;
  private readonly metaEl: HTMLDivElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly navButtons = new Map<MenuView, HTMLButtonElement>();
  private readonly ctaLabelEl: HTMLSpanElement;
  private readonly ctaSubEl: HTMLSpanElement;

  private view: MenuView = 'main';
  private settingsTab: 'graphics' | 'driving' | 'audio' = 'graphics';
  private weather: WeatherKind;
  private prefs: MenuPrefs;
  private busyCar = false;
  private gone = false;
  private readonly lobby: Lobby;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;

  constructor(
    parent: HTMLElement,
    private readonly cars: readonly CarSummary[],
    initialPrefs: MenuPrefs,
    initialWeather: WeatherKind,
    private readonly odoMeters: number,
    private readonly route: RouteSvgData | null,
    private readonly cb: MainMenuCallbacks,
    invited: string | null = null,
  ) {
    this.prefs = { ...initialPrefs };
    this.weather = initialWeather;
    this.lobby = new Lobby({
      me: () => ({ car: this.prefs.carId, livery: this.prefs.liveryIndex }),
      weather: () => this.weather,
      carName: (id) => this.cars.find((c) => c.id === id)?.name ?? id,
      changed: () => {
        if (this.gone) return;
        this.renderChrome();
        if (this.view === 'multi') this.renderBody();
      },
      launch: (room) => this.cb.onLaunch({ stageId: 'altai', weather: room.session.weather, prefs: { ...this.prefs }, room }),
    }, invited);

    this.root = document.createElement('div');
    this.root.id = 'rh-menu';
    this.root.dataset.view = 'main';
    this.root.innerHTML = `
      <div class="rh-scrim" aria-hidden="true"></div>
      <header class="rh-top">
        <button type="button" class="rh-brand" data-act="go-main" aria-label="Rallyhawks Hauptmenü">RALLYHAWKS</button>
        <div class="rh-meta"></div>
      </header>
      <main class="rh-stage" aria-live="polite"></main>
      <footer class="rh-strip">
        <div class="rh-rule" aria-hidden="true"></div>
        <div class="rh-strip-row">
          <nav class="rh-nav" aria-label="Hauptnavigation">
            ${NAV_ITEMS.map((item) => `<button type="button" class="rh-nav-item" data-act="nav" data-view="${item.id}">${item.label}</button>`).join('')}
          </nav>
          <button type="button" class="rh-cta" data-act="cta">
            <span class="rh-cta-main">Letzte Etappe →</span>
            <span class="rh-cta-sub"></span>
          </button>
        </div>
      </footer>
    `;
    parent.appendChild(this.root);

    this.metaEl = this.root.querySelector('.rh-meta')!;
    this.bodyEl = this.root.querySelector('.rh-stage')!;
    this.ctaLabelEl = this.root.querySelector('.rh-cta-main')!;
    this.ctaSubEl = this.root.querySelector('.rh-cta-sub')!;
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('.rh-nav-item')) {
      this.navButtons.set(btn.dataset.view as MenuView, btn);
    }

    this.root.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!btn) return;
      keepFocus(this.bodyEl, () => this.handleAction(btn));
    });

    this.root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (this.lobby.typed(el) || el.dataset.act !== 'volume') return;
      this.prefs.masterVolume = Math.min(1, Math.max(0, Number(el.value) / 100));
      if (this.prefs.masterVolume > 0 && this.prefs.muted) this.prefs.muted = false;
      savePrefs(this.prefs);
      const out = this.bodyEl.querySelector<HTMLElement>('[data-vol-out]');
      if (out) out.textContent = `${Math.round(this.prefs.masterVolume * 100)} %`;
    });

    this.root.addEventListener('submit', (e) => {
      e.preventDefault();
      this.lobby.act('mp-join');
    });

    this.onKeyDownBound = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && this.view !== 'main') {
        e.preventDefault();
        this.setView('main');
      }
    };
    addEventListener('keydown', this.onKeyDownBound);

    this.renderChrome();
    this.renderBody();
    if (invited) this.setView('multi');
  }

  private activeCar(): CarSummary {
    return this.cars.find((c) => c.id === this.prefs.carId) ?? this.cars[0];
  }

  setView(next: MenuView): void {
    if (this.view === next) return;
    this.view = next;
    this.root.dataset.view = next;
    this.cb.onViewChange(next);
    this.renderChrome();
    this.renderBody();
  }

  /** Refresh after async 3D car load completes (so switch availability updates). */
  refresh(): void {
    this.renderChrome();
    if (this.view === 'garage') this.renderBody();
  }

  private renderChrome(): void {
    const car = this.activeCar();
    const stage = STAGES[0];
    this.metaEl.textContent = `${car.name.toUpperCase()}  ·  ${fmtOdo(this.odoMeters)} KM`;

    for (const [id, btn] of this.navButtons) {
      btn.classList.toggle('is-active', id === this.view);
      btn.setAttribute('aria-current', id === this.view ? 'page' : 'false');
    }

    const { room } = this.lobby, waits = this.view === 'multi' && !!room && !this.lobby.starts;
    (this.ctaLabelEl.parentElement as HTMLButtonElement).disabled = waits;
    if (room) {
      const n = room.session.players.length;
      this.ctaLabelEl.textContent = this.view !== 'multi' ? 'Zurück zum Raum →' : waits ? 'Warte auf Start …' : 'Rennen starten →';
      this.ctaSubEl.textContent = `Raum ${room.code} · ${n} Spieler · ${WEATHER_NAMES[room.session.weather]}`;
      return;
    }
    switch (this.view) {
      case 'main':
        this.ctaLabelEl.textContent = this.odoMeters > 0 ? 'Letzte Etappe →' : 'Etappe starten →';
        this.ctaSubEl.textContent = `${stage.name} · ${stage.lengthKm.toFixed(1)} km · ${WEATHER_NAMES[this.weather]}`;
        break;
      case 'single':
        this.ctaLabelEl.textContent = 'Etappe starten →';
        this.ctaSubEl.textContent = `${stage.name} · ${WEATHER_NAMES[this.weather]}`;
        break;
      case 'garage':
        this.ctaLabelEl.textContent = 'Weiter zur Etappe →';
        this.ctaSubEl.textContent = `${car.name} · ${stage.name}`;
        break;
      default:
        this.ctaLabelEl.textContent = 'Zurück →';
        this.ctaSubEl.textContent = 'Hauptmenü';
        break;
    }
  }

  private renderBody(): void {
    switch (this.view) {
      case 'main':
        this.bodyEl.innerHTML = '';
        return;
      case 'single':
        this.renderSingle();
        return;
      case 'multi':
        this.renderMulti();
        return;
      case 'garage':
        this.renderGarage();
        return;
      case 'settings':
        this.renderSettings();
        return;
      case 'credits':
        this.renderCredits();
        return;
    }
  }

  private renderSingle(): void {
    const stage = STAGES[0];
    this.bodyEl.innerHTML = `
      <section class="rh-panel rh-panel-left" aria-label="Einzelspieler">
        <span class="rh-kicker">EINZELSPIELER · ETAPPENWAHL</span>
        <h1 class="rh-heading">${stage.name}</h1>
        <p class="rh-lead">${stage.region} &nbsp;·&nbsp; ${stage.lengthKm.toFixed(1)} km &nbsp;·&nbsp; +${stage.elevationM} m</p>
        <p class="rh-copy">${stage.note}</p>
        ${renderRouteSvg(this.route)}
        <dl class="rh-specs-inline">
          <div><dt>Untergrund</dt><dd>${stage.surface}</dd></div>
          <div><dt>Fahrzeug</dt><dd>${this.activeCar().name}</dd></div>
        </dl>
        <div class="rh-block">
          <span class="rh-label">Wetter</span>
          <div class="rh-choice-row" role="group" aria-label="Wetter wählen">
            ${WEATHERS.map((w) => `<button type="button" class="rh-choice" data-act="weather" data-kind="${w}" aria-pressed="${w === this.weather}">${WEATHER_NAMES[w]}</button>`).join('')}
          </div>
        </div>
        <p class="rh-footnote">Weitere Etappen werden an dieser Stelle ergänzt.</p>
      </section>
    `;
  }

  private renderMulti(): void {
    // what is being typed or is under the keyboard stays so
    const had = document.activeElement as HTMLElement | null, act = had && this.bodyEl.contains(had) ? had.dataset.act : undefined, kind = had?.dataset.kind;
    this.bodyEl.innerHTML = this.lobby.html();
    if (act) this.bodyEl.querySelector<HTMLElement>(`[data-act="${act}"]${kind ? `[data-kind="${kind}"]` : ''}`)?.focus();
  }

  private renderGarage(): void {
    const car = this.activeCar();
    const lights = this.cb.getLightsState();
    const liveries = car.car.liveries;
    const activeLivery = liveries.length > 0 ? this.prefs.liveryIndex % liveries.length : 0;

    this.bodyEl.innerHTML = `
      <div class="rh-garage-layout">
        <section class="rh-panel rh-garage-left" aria-label="Fahrzeugauswahl">
          <span class="rh-kicker">GARAGE · ${car.group.toUpperCase()}</span>
          <div class="rh-car-list" role="radiogroup" aria-label="Fahrzeug">
            ${this.cars.map((c) => `
              <button type="button" class="rh-car-btn" data-act="car" data-car="${c.id}" role="radio" aria-checked="${c.id === car.id}" ${this.busyCar ? 'aria-busy="true"' : ''}>
                <span class="rh-car-name">${c.name}</span>
                <span class="rh-car-sub">${c.drivetrain} · ${c.massKg} kg</span>
              </button>
            `).join('')}
          </div>

          <dl class="rh-specs-grid">
            <div><dt>Antrieb</dt><dd>${car.drivetrain}</dd></div>
            <div><dt>Gewicht</dt><dd>${car.massKg} kg</dd></div>
            <div><dt>Drehmoment</dt><dd>${car.torqueNm} Nm</dd></div>
            <div><dt>Getriebe</dt><dd>${car.gears}-Gang</dd></div>
            <div><dt>Drehzahl</dt><dd>${(car.maxRpm / 1000).toFixed(1)}k RPM</dd></div>
            <div><dt>Spitze</dt><dd>${car.topSpeedKmh} km/h</dd></div>
          </dl>
          ${car.car.home ? `<p class="rh-footnote">Zu Hause auf: ${car.car.home}</p>` : ''}

          ${liveries.length > 0 ? `
            <div class="rh-block">
              <span class="rh-label">Lackierung · ${liveries[activeLivery].name}</span>
              <div class="rh-swatches" role="group" aria-label="Lackierung wählen">
                ${liveries.map((l, idx) => `
                  <button type="button" class="rh-swatch" data-act="livery" data-idx="${idx}" aria-pressed="${idx === activeLivery}" title="${l.name}">
                    <span class="rh-swatch-dot" style="background:linear-gradient(135deg, ${l.paint1} 52%, ${l.paint2} 52%, ${l.paint2} 78%, ${l.paint3} 78%)"></span>
                  </button>
                `).join('')}
              </div>
            </div>
          ` : `
            <p class="rh-footnote">${car.id === 'falcon' ? 'GT 351 · Safari Restomod' : `Originale Team-Lackierung #${car.id === 'fulvia' ? 18 : 13}`}</p>
          `}
        </section>

        <aside class="rh-panel rh-garage-right" aria-label="Werkstatt-Ansicht">
          <span class="rh-label">Werkstatt & Licht</span>
          <div class="rh-toggle-col">
            <button type="button" class="rh-toggle" data-act="lamp" data-lamp="lights" aria-pressed="${lights.lights}">
              <span>Abblendlicht</span><strong>${lights.lights ? 'Ein' : 'Aus'}</strong>
            </button>
            ${lights.hasSwitches ? `
              <button type="button" class="rh-toggle" data-act="lamp" data-lamp="spots" aria-pressed="${lights.spots}">
                <span>Rally-Spots</span><strong>${lights.spots ? 'Ein' : 'Aus'}</strong>
              </button>
              <button type="button" class="rh-toggle" data-act="lamp" data-lamp="hazard" aria-pressed="${lights.hazard}">
                <span>Warnblinker</span><strong>${lights.hazard ? 'Ein' : 'Aus'}</strong>
              </button>
            ` : ''}
            <button type="button" class="rh-toggle" data-act="dim" aria-pressed="${lights.dimmed}">
              <span>Halle dimmen</span><strong>${lights.dimmed ? 'Ein' : 'Aus'}</strong>
            </button>
            <button type="button" class="rh-toggle rh-toggle-subtle" data-act="reset-orbit">
              <span>Kamera zurücksetzen</span>
            </button>
          </div>
        </aside>
      </div>
      <div class="rh-orbit-hint" aria-hidden="true">Maus ziehen: 360° drehen &nbsp;·&nbsp; Mausrad: Zoom</div>
    `;
  }

  private renderSettings(): void {
    const p = this.prefs;
    const tab = this.settingsTab;
    let content = '';
    if (tab === 'graphics') {
      content = `
        <div class="rh-set-row">
          <span class="rh-set-name">Grafikqualität</span>
          <div class="rh-choice-row">
            ${QUALITY_PREFS.map((q) => `<button type="button" class="rh-choice" data-act="quality" data-val="${q}" aria-pressed="${p.quality === q}">${QUALITY_LABELS[q]}</button>`).join('')}
          </div>
        </div>
        <div class="rh-set-row">
          <span class="rh-set-name">Post-Processing (Bloom, DoF, AO)</span>
          <button type="button" class="rh-toggle" data-act="toggle-pref" data-key="post" aria-pressed="${p.post}"><strong>${p.post ? 'Ein' : 'Aus'}</strong></button>
        </div>
      `;
    } else if (tab === 'driving') {
      content = `
        <div class="rh-set-row">
          <span class="rh-set-name">Getriebe</span>
          <div class="rh-choice-row">
            <button type="button" class="rh-choice" data-act="transmission" data-val="auto" aria-pressed="${p.transmission === 'auto'}">Automatik</button>
            <button type="button" class="rh-choice" data-act="transmission" data-val="manual" aria-pressed="${p.transmission === 'manual'}">Manuell</button>
          </div>
        </div>
        <div class="rh-set-row">
          <span class="rh-set-name">Traktionshilfe</span>
          <button type="button" class="rh-toggle" data-act="toggle-pref" data-key="tractionAssist" aria-pressed="${p.tractionAssist}"><strong>${p.tractionAssist ? 'Ein' : 'Aus'}</strong></button>
        </div>
        <div class="rh-set-row">
          <span class="rh-set-name">Standard-Kamera</span>
          <div class="rh-choice-row">
            ${CAMERA_NAMES.map((name, i) => `<button type="button" class="rh-choice" data-act="camera" data-val="${i}" aria-pressed="${p.cameraPreset === i}">${name}</button>`).join('')}
          </div>
        </div>
      `;
    } else {
      content = `
        <div class="rh-set-row">
          <span class="rh-set-name">Ton</span>
          <button type="button" class="rh-toggle" data-act="toggle-pref" data-key="muted" aria-pressed="${!p.muted}"><strong>${p.muted ? 'Aus' : 'Ein'}</strong></button>
        </div>
        <div class="rh-set-row">
          <span class="rh-set-name">Gesamtlautstärke</span>
          <div class="rh-slider-wrap">
            <input type="range" class="rh-slider" min="0" max="100" step="5" value="${Math.round(p.masterVolume * 100)}" data-act="volume" aria-label="Gesamtlautstärke" />
            <span class="rh-slider-val" data-vol-out>${Math.round(p.masterVolume * 100)} %</span>
          </div>
        </div>
        <div class="rh-set-row">
          <span class="rh-set-name">Beifahrer-Ansagen</span>
          <button type="button" class="rh-toggle" data-act="toggle-pref" data-key="coDriver" aria-pressed="${p.coDriver}"><strong>${p.coDriver ? 'Ein' : 'Aus'}</strong></button>
        </div>
      `;
    }

    this.bodyEl.innerHTML = `
      <section class="rh-panel rh-panel-wide" aria-label="Einstellungen">
        <span class="rh-kicker">EINSTELLUNGEN</span>
        <div class="rh-tabs" role="tablist">
          <button type="button" class="rh-tab" role="tab" data-act="stab" data-tab="graphics" aria-selected="${tab === 'graphics'}">Grafik</button>
          <button type="button" class="rh-tab" role="tab" data-act="stab" data-tab="driving" aria-selected="${tab === 'driving'}">Fahren</button>
          <button type="button" class="rh-tab" role="tab" data-act="stab" data-tab="audio" aria-selected="${tab === 'audio'}">Audio</button>
        </div>
        <div class="rh-set-list">${content}</div>
      </section>
    `;
  }

  private renderCredits(): void {
    this.bodyEl.innerHTML = `
      <section class="rh-panel rh-panel-credits" aria-label="Credits">
        <span class="rh-kicker">CREDITS & LIZENZEN</span>
        <h1 class="rh-heading">Quellen & 3D-Assets</h1>
        <div class="rh-credits-cols">
          ${CREDITS.map((group) => `
            <div class="rh-credit-group">
              <h2 class="rh-label">${group.category}</h2>
              <ul class="rh-credit-list">
                ${group.items.map((it) => `
                  <li>
                    <div class="rh-credit-title">${it.title}</div>
                    <div class="rh-credit-meta">${it.author} &nbsp;·&nbsp; <span>${it.license}</span></div>
                  </li>
                `).join('')}
              </ul>
            </div>
          `).join('')}
        </div>
      </section>
    `;
  }

  private handleAction(el: HTMLElement): void {
    const act = el.dataset.act;
    switch (act) {
      case 'go-main':
        this.setView('main');
        return;
      case 'nav': {
        const target = el.dataset.view as MenuView;
        this.setView(this.view === target ? 'main' : target);
        return;
      }
      case 'mp-open': case 'mp-leave': case 'mp-copy':
        this.lobby.act(act);
        return;
      case 'cta':
        if (this.lobby.room) {
          if (this.view !== 'multi') this.setView('multi');
          else if (this.lobby.starts) this.lobby.room.session.launch();
        } else if (this.view === 'main' || this.view === 'single' || this.view === 'garage') {
          this.lobby.giveUp();
          this.cb.onLaunch({
            stageId: 'altai',
            weather: this.weather,
            prefs: { ...this.prefs },
          });
        } else {
          this.setView('main');
        }
        return;
      case 'weather': {
        const kind = el.dataset.kind as WeatherKind;
        this.weather = kind;
        chooseWeather(kind);
        this.lobby.room?.session.setWeather(kind);
        this.renderChrome();
        this.renderBody();
        return;
      }
      case 'car': {
        const id = el.dataset.car as CarId;
        if (id === this.prefs.carId || this.busyCar) return;
        this.prefs.carId = id;
        this.prefs.liveryIndex = 0;
        savePrefs(this.prefs);
        this.lobby.room?.session.setCar(id, 0);
        this.busyCar = true;
        this.renderChrome();
        this.renderGarage();
        void Promise.resolve(this.cb.onSelectCar(id, 0)).finally(() => {
          this.busyCar = false;
          this.renderChrome();
          if (this.view === 'garage') this.renderGarage();
        });
        return;
      }
      case 'livery': {
        const idx = Number(el.dataset.idx) || 0;
        this.prefs.liveryIndex = idx;
        savePrefs(this.prefs);
        this.cb.onSelectLivery(this.prefs.carId, idx);
        this.renderGarage();
        return;
      }
      case 'lamp':
        this.cb.onToggleLamp(el.dataset.lamp as 'lights' | 'spots' | 'hazard');
        this.renderGarage();
        return;
      case 'dim':
        this.cb.onToggleDim();
        this.renderGarage();
        return;
      case 'reset-orbit':
        this.cb.onResetOrbit();
        return;
      case 'stab':
        this.settingsTab = el.dataset.tab as 'graphics' | 'driving' | 'audio';
        this.renderSettings();
        return;
      case 'quality':
        this.prefs.quality = el.dataset.val as QualityPref;
        savePrefs(this.prefs);
        this.cb.onQuality?.(this.prefs.quality);
        this.renderSettings();
        return;
      case 'transmission':
        this.prefs.transmission = el.dataset.val === 'manual' ? 'manual' : 'auto';
        savePrefs(this.prefs);
        this.renderSettings();
        return;
      case 'camera':
        this.prefs.cameraPreset = Number(el.dataset.val) === 1 ? 1 : 0;
        savePrefs(this.prefs);
        this.renderSettings();
        return;
      case 'toggle-pref': {
        const key = el.dataset.key as 'post' | 'tractionAssist' | 'muted' | 'coDriver';
        this.prefs[key] = !this.prefs[key];
        savePrefs(this.prefs);
        this.renderSettings();
        return;
      }
    }
  }

  dispose(): void {
    this.gone = true;
    removeEventListener('keydown', this.onKeyDownBound);
    this.root.remove();
  }
}
