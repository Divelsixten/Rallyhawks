// Controls #boot in two modes:
// - 'kino' (initial site open -> workshop): VAZ-2108 headlight Match-Cut with smooth progress bar.
// - 'dossier' (loading a stage): editorial stage dossier with smoothly interpolated white route trace.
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

/** Smoothly interpolate displayed progress toward milestone target, creeping gently toward ceiling while awaiting async work. */
export function stepSmoothProgress(cur: number, target: number, ceiling: number, dt: number): number {
  const safeDt = Math.min(Math.max(dt, 0), 0.1);
  const t = clampProgress(target);
  const c = Math.max(t, clampProgress(ceiling));
  if (cur < t) {
    const next = cur + (t - cur) * (1 - Math.exp(-safeDt * 6.5));
    return Math.abs(t - next) < 0.002 ? t : next;
  }
  if (t >= 1) return 1;
  return cur + (c - cur) * (1 - Math.exp(-safeDt * 0.5));
}

export class BootScreen {
  private readonly el: HTMLElement | null;
  private readonly bars: HTMLElement[];
  private readonly kinoStep: HTMLElement | null;
  private readonly dossierKicker: HTMLElement | null;
  private readonly dossierMeta: HTMLElement | null;
  private readonly dossierTitle: HTMLElement | null;
  private readonly dossierNote: HTMLElement | null;
  private readonly dossierFacts: HTMLElement | null;
  private readonly dossierMap: HTMLElement | null;
  private dossierRoute: SVGPathElement | null;
  private readonly dossierStep: HTMLElement | null;

  private routeLen = 0;
  private shown = 0.04;
  private target = 0.08;
  private ceiling = 0.35;
  private rafId = 0;
  private lastNow = 0;

  constructor(root: HTMLElement | null = document.getElementById('boot')) {
    this.el = root;
    this.bars = root ? [...root.querySelectorAll<HTMLElement>('.boot-bar-fill')] : [];
    this.kinoStep = root?.querySelector('.boot-step') ?? null;
    this.dossierKicker = root?.querySelector('.boot-d-kicker') ?? null;
    this.dossierMeta = root?.querySelector('.boot-d-meta') ?? null;
    this.dossierTitle = root?.querySelector('.boot-d-title') ?? null;
    this.dossierNote = root?.querySelector('.boot-d-note') ?? null;
    this.dossierFacts = root?.querySelector('.boot-d-facts') ?? null;
    this.dossierMap = root?.querySelector('.boot-d-map') ?? null;
    this.dossierRoute = root?.querySelector<SVGPathElement>('.boot-d-route-fill') ?? null;
    this.dossierStep = root?.querySelector('.boot-d-step') ?? null;
    this.measureRoute();
    this.startLoop();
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

  private applyVisual(p: number): void {
    const clamped = clampProgress(p);
    const widthCss = `${(clamped * 100).toFixed(2)}%`;
    this.el?.style.setProperty('--boot-p', clamped.toFixed(3));
    for (const b of this.bars) b.style.width = widthCss;
    if (this.dossierRoute && this.routeLen > 0) {
      this.dossierRoute.style.strokeDashoffset = routeDashOffset(this.routeLen, clamped).toFixed(1);
    }
  }

  private startLoop(): void {
    if (this.rafId || typeof requestAnimationFrame !== 'function') return;
    if (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.shown = this.target;
      this.applyVisual(this.shown);
      return;
    }
    this.lastNow = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(Math.max(0, now - this.lastNow) / 1000, 0.08);
      this.lastNow = now;
      this.shown = stepSmoothProgress(this.shown, this.target, this.ceiling, dt);
      this.applyVisual(this.shown);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (!this.rafId) return;
    cancelAnimationFrame(this.rafId);
    this.rafId = 0;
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
    this.shown = 0.02;
    this.target = 0.08;
    this.ceiling = 0.38;
    this.applyVisual(this.shown);
    if (this.dossierStep) this.dossierStep.textContent = 'Gelände & Physik werden geladen…';
    this.el.classList.remove('gone');
    this.startLoop();
  }

  setProgress(progress: number, stepLabel: string, ceiling = progress): void {
    this.target = clampProgress(progress);
    this.ceiling = Math.max(this.target, clampProgress(ceiling));
    if (this.kinoStep) this.kinoStep.textContent = stepLabel;
    if (this.dossierStep) this.dossierStep.textContent = stepLabel;
    if (this.target >= 1 || !this.rafId) {
      this.shown = this.target;
      this.applyVisual(this.shown);
    }
  }

  hide(remove = false): void {
    this.stopLoop();
    if (!this.el) return;
    this.el.classList.add('gone');
    if (remove) {
      const target = this.el;
      setTimeout(() => target.remove(), 500);
    }
  }
}
