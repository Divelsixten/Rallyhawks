// Controls #boot in two modes:
// - 'kino' (initial site open -> workshop): seamless dark fade matching Entwurf 2's top brand & bottom hairline.
// - 'dossier' (loading a stage): editorial stage card with self-drawing route silhouette & real weather/car info.
import type { RouteSvgData, StageEntry } from './prefs';

export interface DossierInfo {
  stage: StageEntry;
  carName: string;
  weatherName: string;
  route?: RouteSvgData | null;
}

export function clampProgress(p: number): number {
  if (!Number.isFinite(p)) return 0;
  return Math.min(1, Math.max(0, p));
}

export function routeDashOffset(pathLength: number, progress: number): number {
  return pathLength * (1 - clampProgress(progress));
}

export class BootScreen {
  private readonly el: HTMLElement | null;
  private readonly bars: HTMLElement[];
  private readonly kinoPct: HTMLElement | null;
  private readonly kinoStep: HTMLElement | null;
  private readonly dossierKicker: HTMLElement | null;
  private readonly dossierMeta: HTMLElement | null;
  private readonly dossierTitle: HTMLElement | null;
  private readonly dossierNote: HTMLElement | null;
  private readonly dossierFacts: HTMLElement | null;
  private readonly dossierMap: HTMLElement | null;
  private dossierRoute: SVGPathElement | null;
  private readonly dossierStep: HTMLElement | null;
  private readonly dossierPct: HTMLElement | null;
  private routeLen = 0;

  constructor(root: HTMLElement | null = document.getElementById('boot')) {
    this.el = root;
    this.bars = root ? [...root.querySelectorAll<HTMLElement>('.boot-bar-fill')] : [];
    this.kinoPct = root?.querySelector('.boot-pct') ?? null;
    this.kinoStep = root?.querySelector('.boot-step') ?? null;
    this.dossierKicker = root?.querySelector('.boot-d-kicker') ?? null;
    this.dossierMeta = root?.querySelector('.boot-d-meta') ?? null;
    this.dossierTitle = root?.querySelector('.boot-d-title') ?? null;
    this.dossierNote = root?.querySelector('.boot-d-note') ?? null;
    this.dossierFacts = root?.querySelector('.boot-d-facts') ?? null;
    this.dossierMap = root?.querySelector('.boot-d-map') ?? null;
    this.dossierRoute = root?.querySelector<SVGPathElement>('.boot-d-route-fill') ?? null;
    this.dossierStep = root?.querySelector('.boot-d-step') ?? null;
    this.dossierPct = root?.querySelector('.boot-d-pct') ?? null;
    this.measureRoute();
  }

  private measureRoute(): void {
    if (this.dossierRoute && typeof this.dossierRoute.getTotalLength === 'function') {
      this.routeLen = this.dossierRoute.getTotalLength();
      this.dossierRoute.style.strokeDasharray = String(this.routeLen);
      this.dossierRoute.style.strokeDashoffset = String(this.routeLen);
    } else {
      this.routeLen = 0;
    }
  }

  /** Switch to Proposal 2 (Etappen-Dossier) and reveal the curtain for stage loading. */
  showDossier(info: DossierInfo): void {
    if (!this.el) return;
    this.el.dataset.mode = 'dossier';
    if (this.dossierKicker) this.dossierKicker.textContent = info.stage.region.toUpperCase();
    if (this.dossierMeta) this.dossierMeta.textContent = `${info.carName.toUpperCase()}  ·  ${info.weatherName.toUpperCase()}`;
    if (this.dossierTitle) this.dossierTitle.textContent = info.stage.name;
    if (this.dossierNote) this.dossierNote.textContent = info.stage.note;
    if (this.dossierFacts) {
      this.dossierFacts.innerHTML = `
        <div><dt>Länge</dt><dd>${info.stage.lengthKm.toFixed(1)} km</dd></div>
        <div><dt>Höhenmeter</dt><dd>+${info.stage.elevationM} m</dd></div>
        <div><dt>Belag</dt><dd>${info.stage.surface.split('·')[0].trim()}</dd></div>
      `;
    }
    if (this.dossierMap && info.route?.path) {
      const r = info.route;
      this.dossierMap.innerHTML = `
        <svg viewBox="${r.viewBox}" class="boot-d-svg">
          <path d="${r.path}" fill="none" stroke="rgba(246,244,238,0.16)" stroke-width="2" stroke-linejoin="round" />
          <path class="boot-d-route-fill" d="${r.path}" fill="none" stroke="#f6f4ee" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" />
          ${r.sectors.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2.6" fill="#f6f4ee" opacity="0.65" />`).join('')}
          <circle cx="${r.start[0]}" cy="${r.start[1]}" r="4.2" fill="#e04533" />
        </svg>
      `;
      this.dossierRoute = this.dossierMap.querySelector<SVGPathElement>('.boot-d-route-fill');
      this.measureRoute();
    }
    this.setProgress(0.06, 'Gelände & Physik werden geladen…');
    this.el.classList.remove('gone');
  }

  setProgress(progress: number, stepLabel: string): void {
    const p = clampProgress(progress);
    const pctText = `${Math.round(p * 100)} %`;
    const widthCss = `${(p * 100).toFixed(1)}%`;
    this.el?.style.setProperty('--boot-p', p.toFixed(3));
    for (const b of this.bars) b.style.width = widthCss;
    if (this.kinoPct) this.kinoPct.textContent = pctText;
    if (this.kinoStep) this.kinoStep.textContent = stepLabel;
    if (this.dossierPct) this.dossierPct.textContent = pctText;
    if (this.dossierStep) this.dossierStep.textContent = stepLabel;
    if (this.dossierRoute && this.routeLen > 0) {
      this.dossierRoute.style.strokeDashoffset = routeDashOffset(this.routeLen, p).toFixed(1);
    }
  }

  hide(remove = false): void {
    if (!this.el) return;
    this.el.classList.add('gone');
    if (remove) {
      const target = this.el;
      setTimeout(() => target.remove(), 500);
    }
  }
}
