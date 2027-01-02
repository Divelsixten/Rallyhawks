// Direction D In-Game HUD: open 210° Stage Chronograph Crescent, vertical stage pace rail,
// open top-right timing, real vehicle telltales, physical needle/jolt animations, and Night Mode Stufe 2.
import { Needle } from '../car/instruments';
import { pause } from '../game/pause';

export function fmtTime(s: number): string {
  const tenths = Math.round(s * 10);
  const seconds = Math.floor(tenths / 10) % 60;
  return `${Math.floor(tenths / 600)}:${String(seconds).padStart(2, '0')}.${tenths % 10}`;
}

export function fmtDelta(s: number): string {
  const sign = s <= 0 ? '-' : '+';
  return `${sign}${Math.abs(s).toFixed(2)}`;
}

/** Split km/h into 3 digits plus the number of dimmed leading zeros (0..2). */
export function splitSpeedDigits(kmh: number): [string, string, string, number] {
  const n = Math.min(999, Math.max(0, Math.round(Math.abs(kmh))));
  const str = String(n).padStart(3, '0');
  const lead = n < 10 ? 2 : n < 100 ? 1 : 0;
  return [str[0], str[1], str[2], lead];
}

export function fmtOdo(meters: number): string {
  const km = Math.floor(Math.max(0, meters) / 1000) % 100000;
  return String(km).padStart(5, '0');
}

/** Night Mode Stufe 2 blend from shader uniforms: warm backlit glow when dark + lights on, soft dim if lights off. */
export function nightLevels(dark: number, dash: number): { glow: number; unlit: number } {
  const d = Math.min(1, Math.max(0, dark));
  const l = Math.min(1, Math.max(0, dash));
  return {
    glow: d * (0.2 + 0.8 * l),
    unlit: d * (1 - l),
  };
}

export interface HudTelltales {
  turnLeft: boolean;
  turnRight: boolean;
  handbrake: boolean;
  lowBeam: boolean;
  highBeam: boolean;
  hazard: boolean;
}

export interface HudTelemetry {
  dt: number;
  speedKmh: number;
  rpm: number;
  maxRpm: number;
  gear: number;
  waterC: number;
  stageDistM: number;
  stageLenM: number;
  lapTimeS: number;
  sectorDelta: number | null;
  sectorDeltaAge: number;
  telltales: HudTelltales;
  dark: number;
  dash: number;
}

const CX = 152, CY = 152;
const RPM_START = 165, RPM_SWEEP = 210, RPM_MAX_SCALE = 8;
const R_IN = 108, R_OUT = 122, R_NUM = 135;
const COOL_START = 178, COOL_END = 236, R_COOL = 95;
const ODO_KEY = 'rallyhawks.odo_m';

function polar(cx: number, cy: number, r: number, deg: number): [number, number] {
  const rad = (deg * Math.PI) / 180;
  return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
}

export function ringSectorPath(cx: number, cy: number, rIn: number, rOut: number, startDeg: number, endDeg: number): string {
  const span = endDeg - startDeg;
  if (span <= 0.05) return '';
  const [ox1, oy1] = polar(cx, cy, rOut, startDeg);
  const [ox2, oy2] = polar(cx, cy, rOut, endDeg);
  const [ix2, iy2] = polar(cx, cy, rIn, endDeg);
  const [ix1, iy1] = polar(cx, cy, rIn, startDeg);
  const large = span > 180 ? 1 : 0;
  return `M${ox1.toFixed(1)} ${oy1.toFixed(1)}A${rOut} ${rOut} 0 ${large} 1 ${ox2.toFixed(1)} ${oy2.toFixed(1)}L${ix2.toFixed(1)} ${iy2.toFixed(1)}A${rIn} ${rIn} 0 ${large} 0 ${ix1.toFixed(1)} ${iy1.toFixed(1)}Z`;
}

export function arcStrokePath(cx: number, cy: number, r: number, startDeg: number, endDeg: number): string {
  const span = endDeg - startDeg;
  if (span <= 0.05) return '';
  const [x1, y1] = polar(cx, cy, r, startDeg);
  const [x2, y2] = polar(cx, cy, r, endDeg);
  const large = span > 180 ? 1 : 0;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)}A${r} ${r} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

const rpmToDeg = (v: number) => RPM_START + (Math.min(RPM_MAX_SCALE, Math.max(0, v)) / RPM_MAX_SCALE) * RPM_SWEEP;
const coolToDeg = (c: number) => COOL_START + (Math.min(1, Math.max(0, (c - 60) / 60))) * (COOL_END - COOL_START);

function readOdo(): number {
  try {
    const raw = localStorage.getItem(ODO_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeOdo(meters: number): void {
  try {
    localStorage.setItem(ODO_KEY, String(Math.round(meters)));
  } catch {
    // Storage disabled or quota exceeded; ignore silently.
  }
}

function buildTicksMarkup(): string {
  const out: string[] = [];
  for (let i = 0; i <= 16; i++) {
    const v = i * 0.5;
    const deg = rpmToDeg(v);
    const major = i % 2 === 0;
    const [x1, y1] = polar(CX, CY, major ? R_IN : R_IN + 6, deg);
    const [x2, y2] = polar(CX, CY, R_OUT, deg);
    const cls = `hud-tick${major ? ' is-major' : ''}${v >= 7 ? ' is-red' : ''}`;
    out.push(`<line class="${cls}" data-rpm="${v}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`);
  }
  return out.join('');
}

function buildNumeralsMarkup(): string {
  const out: string[] = [];
  for (let n = 0; n <= 8; n++) {
    const [nx, ny] = polar(CX, CY, R_NUM, rpmToDeg(n));
    out.push(`<text class="hud-rpm-num${n >= 7 ? ' is-red' : ''}" data-rpm="${n}" x="${nx.toFixed(1)}" y="${(ny + 4).toFixed(1)}" text-anchor="middle">${n}</text>`);
  }
  const [cxC, cyC] = polar(CX, CY, 85, COOL_START - 4);
  const [cxH, cyH] = polar(CX, CY, 85, COOL_END + 4);
  out.push(`<text class="hud-cool-lbl" x="${cxC.toFixed(1)}" y="${(cyC + 3).toFixed(1)}" text-anchor="middle">C</text>`);
  out.push(`<text class="hud-cool-lbl is-hot" x="${cxH.toFixed(1)}" y="${(cyH + 3).toFixed(1)}" text-anchor="middle">H</text>`);
  return out.join('');
}

export class PlaygroundHud {
  readonly root: HTMLDivElement;
  private readonly timeEl: HTMLDivElement;
  private readonly distCurEl: HTMLSpanElement;
  private readonly distTotEl: HTMLSpanElement;
  private readonly deltaEl: HTMLDivElement;

  private readonly clusterEl: HTMLDivElement;
  private readonly rpmFillEl: SVGPathElement;
  private readonly rpmRedFillEl: SVGPathElement;
  private readonly rpmTipEl: SVGLineElement;
  private readonly ticks: { el: SVGLineElement; rpm: number }[];
  private readonly nums: { el: SVGTextElement; rpm: number }[];

  private readonly coolFillEl: SVGPathElement;
  private readonly coolDotEl: SVGCircleElement;
  private readonly gearEl: HTMLSpanElement;
  private readonly speedDigits: [HTMLSpanElement, HTMLSpanElement, HTMLSpanElement];
  private readonly odoEl: HTMLDivElement;
  private readonly lamps: Record<keyof HudTelltales, SVGSVGElement>;
  private readonly keysEl: HTMLDivElement;
  private readonly keysBtn: HTMLButtonElement;
  private readonly keysStrip: HTMLDivElement;

  private readonly rpmNeedle = new Needle(420, 27);
  private readonly waterNeedle = new Needle(9, 6);
  private readonly joltSpring = new Needle(160, 14);
  private joltTarget = 0;
  private time = 0;
  private lastGear = '';
  private shiftKick = 0;
  private odoMeters = readOdo();
  private lastSavedOdoKm = Math.floor(this.odoMeters / 1000);
  private reducedMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  private _keysOpen = false;

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'pg-hud';
    const redStart = rpmToDeg(7);
    const redEnd = rpmToDeg(8);
    const coolHot = coolToDeg(105);

    this.root.innerHTML = `
      <div class="hud-timing" aria-label="Etappenzeit">
        <div class="hud-time">0:00.0</div>
        <div class="hud-dist"><span class="hud-dist-cur">0.0</span><span class="hud-dist-tot"> / 0.0 km</span></div>
        <div class="hud-delta"></div>
      </div>

      <div class="hud-keys">
        <button type="button" class="hud-keys-btn" aria-expanded="false" aria-controls="hud-keys-strip" aria-label="Fahrzeug-Tasten (Tab)">
          <span>TAB</span>
          <svg class="hud-keys-chev" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 6l6 6-6 6"/>
          </svg>
        </button>
        <div class="hud-keys-wrap">
          <div id="hud-keys-strip" class="hud-keys-strip" role="region" aria-label="Fahrzeug-Tasten" aria-hidden="true">
            <span class="hud-key-item"><span class="hud-key-cap">C/V</span><span class="hud-key-lbl">Sicht</span></span>
            <span class="hud-key-sep" aria-hidden="true"></span>
            <span class="hud-key-item"><span class="hud-key-cap">L/K</span><span class="hud-key-lbl">Licht</span></span>
            <span class="hud-key-sep" aria-hidden="true"></span>
            <span class="hud-key-item"><span class="hud-key-cap">I</span><span class="hud-key-lbl">Innen</span></span>
            <span class="hud-key-sep" aria-hidden="true"></span>
            <span class="hud-key-item"><span class="hud-key-cap">J/U</span><span class="hud-key-lbl">Wischer</span></span>
          </div>
        </div>
      </div>

      <div class="hud-crescent">
        <div class="hud-crescent-bg" aria-hidden="true"></div>
        <svg class="hud-crescent-svg" width="304" height="246" viewBox="0 0 304 246" fill="none" aria-hidden="true">
          <path class="hud-rpm-track" d="${ringSectorPath(CX, CY, R_IN, R_OUT, RPM_START, redStart)}"/>
          <path class="hud-rpm-redtrack" d="${ringSectorPath(CX, CY, R_IN, R_OUT, redStart, redEnd)}"/>
          <path class="hud-rpm-fill" d=""/>
          <path class="hud-rpm-redfill" d=""/>
          ${buildTicksMarkup()}
          <line class="hud-rpm-tip" x1="${CX}" y1="${CY}" x2="${CX}" y2="${CY}" stroke-width="3" stroke-linecap="round"/>
          <path class="hud-cool-track" d="${arcStrokePath(CX, CY, R_COOL, COOL_START, coolHot)}" stroke-width="3.2" stroke-linecap="round"/>
          <path class="hud-cool-hot" d="${arcStrokePath(CX, CY, R_COOL, coolHot, COOL_END)}" stroke-width="3.2" stroke-linecap="round"/>
          <path class="hud-cool-fill" d="" stroke-width="3.2" stroke-linecap="round"/>
          <circle class="hud-cool-dot" cx="${CX}" cy="${CY}" r="3"/>
          <line class="hud-slash" x1="120" y1="108" x2="108" y2="158" stroke-width="2.5" stroke-linecap="round"/>
          ${buildNumeralsMarkup()}
        </svg>

        <div class="hud-readout">
          <span class="hud-gear">N</span>
          <div class="hud-speed">
            <span class="hud-digit is-lead">0</span><span class="hud-digit is-lead">0</span><span class="hud-digit">0</span>
          </div>
          <span class="hud-unit">km/h</span>
        </div>

        <div class="hud-telltales" aria-hidden="true">
          <svg class="hud-lamp is-green" data-lamp="turnLeft" width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M11 4L4.5 10L11 16V12.5H16V7.5H11V4Z" fill="currentColor"/></svg>
          <svg class="hud-lamp is-red" data-lamp="handbrake" width="15" height="15" viewBox="0 0 20 20" fill="none"><circle cx="10" cy="10" r="5.5" stroke="currentColor" stroke-width="1.6"/><path d="M3.6 5.8C2.4 7 1.8 8.4 1.8 10C1.8 11.6 2.4 13 3.6 14.2M16.4 5.8C17.6 7 18.2 8.4 18.2 10C18.2 11.6 17.6 13 16.4 14.2M10 6.8V10.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="10" cy="13" r="0.95" fill="currentColor"/></svg>
          <svg class="hud-lamp is-green" data-lamp="lowBeam" width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M10.5 5.2C14.1 5.2 16.8 7.2 16.8 10C16.8 12.8 14.1 14.8 10.5 14.8H9.2C8.8 13.3 8.8 6.7 9.2 5.2H10.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M6.8 7L3.2 8.2M6.8 10L3.2 11.2M6.8 13L3.2 14.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          <svg class="hud-lamp is-blue" data-lamp="highBeam" width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M10.5 5.2C14.1 5.2 16.8 7.2 16.8 10C16.8 12.8 14.1 14.8 10.5 14.8H9.2C8.8 13.3 8.8 6.7 9.2 5.2H10.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M6.8 6.8H3M6.8 10H3M6.8 13.2H3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
          <svg class="hud-lamp is-red" data-lamp="hazard" width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M10 3.3L17.2 15.8H2.8L10 3.3Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M10 7.2L13.8 13.8H6.2L10 7.2Z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>
          <svg class="hud-lamp is-green" data-lamp="turnRight" width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M9 4L15.5 10L9 16V12.5H4V7.5H9V4Z" fill="currentColor"/></svg>
        </div>

        <div class="hud-odo">${fmtOdo(this.odoMeters)}</div>
      </div>
    `;
    parent.appendChild(this.root);

    this.timeEl = this.root.querySelector('.hud-time')!;
    this.distCurEl = this.root.querySelector('.hud-dist-cur')!;
    this.distTotEl = this.root.querySelector('.hud-dist-tot')!;
    this.deltaEl = this.root.querySelector('.hud-delta')!;

    this.clusterEl = this.root.querySelector('.hud-crescent')!;
    this.rpmFillEl = this.root.querySelector('.hud-rpm-fill')!;
    this.rpmRedFillEl = this.root.querySelector('.hud-rpm-redfill')!;
    this.rpmTipEl = this.root.querySelector('.hud-rpm-tip')!;
    this.ticks = [...this.root.querySelectorAll<SVGLineElement>('.hud-tick')].map(el => ({ el, rpm: Number(el.dataset.rpm) }));
    this.nums = [...this.root.querySelectorAll<SVGTextElement>('.hud-rpm-num')].map(el => ({ el, rpm: Number(el.dataset.rpm) }));

    this.coolFillEl = this.root.querySelector('.hud-cool-fill')!;
    this.coolDotEl = this.root.querySelector('.hud-cool-dot')!;
    this.gearEl = this.root.querySelector('.hud-gear')!;
    const digits = [...this.root.querySelectorAll<HTMLSpanElement>('.hud-digit')];
    this.speedDigits = [digits[0], digits[1], digits[2]];
    this.odoEl = this.root.querySelector('.hud-odo')!;
    this.lamps = {
      turnLeft: this.root.querySelector('[data-lamp="turnLeft"]')!,
      turnRight: this.root.querySelector('[data-lamp="turnRight"]')!,
      handbrake: this.root.querySelector('[data-lamp="handbrake"]')!,
      lowBeam: this.root.querySelector('[data-lamp="lowBeam"]')!,
      highBeam: this.root.querySelector('[data-lamp="highBeam"]')!,
      hazard: this.root.querySelector('[data-lamp="hazard"]')!,
    };
    this.keysEl = this.root.querySelector('.hud-keys')!;
    this.keysBtn = this.root.querySelector('.hud-keys-btn')!;
    this.keysStrip = this.root.querySelector('.hud-keys-strip')!;
    this.keysBtn.addEventListener('click', () => {
      this.setKeysOpen(!this._keysOpen);
      this.keysBtn.blur(); // keep Space bound to handbrake instead of re-clicking button
    });
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Tab' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || pause.on) return;
      e.preventDefault();
      this.setKeysOpen(!this._keysOpen);
    });
    this.waterNeedle.value = 62;
  }

  get keysOpen(): boolean { return this._keysOpen; }

  setKeysOpen(open: boolean): void {
    this._keysOpen = open;
    this.keysEl.classList.toggle('is-open', open);
    this.keysBtn.setAttribute('aria-expanded', String(open));
    this.keysStrip.setAttribute('aria-hidden', String(!open));
  }

  /** Trigger subtle vertical inertia on the cluster after jump landings or impacts. */
  jolt(strength: number): void {
    if (this.reducedMotion) return;
    this.joltTarget = Math.min(5, Math.max(this.joltTarget, strength * 4.2));
  }

  /** What each element shows. Writing to the page costs layout and paint even if nothing changes, so only news are written. */
  private readonly shown = new Map<Element, Record<string, string | boolean>>();

  /** `what`: 'text', an attribute, a style (`opacity`, `--...`), or with true / false a class. */
  private put(el: HTMLElement | SVGElement, what: string, value: string | boolean): void {
    let had = this.shown.get(el);
    if (!had) this.shown.set(el, (had = {}));
    if (had[what] === value) return;
    had[what] = value;
    if (typeof value === 'boolean') el.classList.toggle(what, value);
    else if (what === 'text') el.textContent = value;
    else if (what === 'opacity' || what.startsWith('--')) el.style.setProperty(what, value);
    else el.setAttribute(what, value);
  }

  update(s: HudTelemetry): void {
    const dt = Math.min(Math.max(s.dt, 0), 0.1);
    this.time += dt;

    // 1. Night Mode Stufe 2: smooth warm-ivory glow & anti-glare dim driven by lampU.dark & lampU.dash
    const { glow, unlit } = nightLevels(s.dark, s.dash);
    this.put(this.root, '--hud-night', glow.toFixed(3));
    this.put(this.root, '--hud-unlit', unlit.toFixed(3));

    // 2. Spring-damper RPM + rev-limiter micro-flutter near redline
    const rawRpmK = Math.max(0, s.rpm / 1000);
    const maxRpmK = Math.max(7.2, s.maxRpm / 1000);
    let targetRpmK = rawRpmK;
    const nearLimiter = !this.reducedMotion && rawRpmK >= maxRpmK * 0.96;
    if (nearLimiter) {
      targetRpmK += (Math.sin(this.time * 88) * 0.08 + Math.sin(this.time * 53 + 1.2) * 0.06);
    }
    const smoothRpmK = Math.min(RPM_MAX_SCALE, Math.max(0, this.rpmNeedle.step(dt, targetRpmK)));
    const rpmDeg = rpmToDeg(smoothRpmK);
    const redStart = rpmToDeg(7);

    this.put(this.rpmFillEl, 'd', ringSectorPath(CX, CY, R_IN, R_OUT, RPM_START, Math.min(rpmDeg, redStart)));
    this.put(this.rpmRedFillEl, 'd', smoothRpmK > 7 ? ringSectorPath(CX, CY, R_IN, R_OUT, redStart, rpmDeg) : '');
    const [tx1, ty1] = polar(CX, CY, R_IN - 7, rpmDeg);
    const [tx2, ty2] = polar(CX, CY, R_OUT + 2, rpmDeg);
    this.put(this.rpmTipEl, 'x1', tx1.toFixed(1));
    this.put(this.rpmTipEl, 'y1', ty1.toFixed(1));
    this.put(this.rpmTipEl, 'x2', tx2.toFixed(1));
    this.put(this.rpmTipEl, 'y2', ty2.toFixed(1));
    this.put(this.rpmTipEl, 'opacity', smoothRpmK > 0.08 ? '1' : '0');
    this.put(this.clusterEl, 'is-redline', smoothRpmK >= 7);

    for (const tk of this.ticks) {
      this.put(tk.el, 'is-covered', tk.rpm > 0 && tk.rpm <= smoothRpmK + 0.02);
    }
    for (const nm of this.nums) {
      this.put(nm.el, 'is-lit', nm.rpm <= smoothRpmK + 0.15);
    }

    // 3. Analog coolant temperature (60..120 °C, red hot warning >= 105 °C)
    const waterC = this.waterNeedle.step(dt, s.waterC);
    const coolDeg = coolToDeg(waterC);
    this.put(this.coolFillEl, 'd', arcStrokePath(CX, CY, R_COOL, COOL_START, coolDeg));
    const [cx, cy] = polar(CX, CY, R_COOL, coolDeg);
    this.put(this.coolDotEl, 'cx', cx.toFixed(1));
    this.put(this.coolDotEl, 'cy', cy.toFixed(1));
    const hot = waterC >= 105;
    this.put(this.coolFillEl, 'is-hot', hot);
    this.put(this.coolDotEl, 'is-hot', hot);

    // 4. Gear with crisp shift-kick pulse
    const gearStr = s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear);
    if (gearStr !== this.lastGear) {
      if (this.lastGear && !this.reducedMotion) this.shiftKick = 1;
      this.lastGear = gearStr;
      this.gearEl.textContent = gearStr;
    }
    if (this.shiftKick > 0) {
      this.shiftKick = Math.max(0, this.shiftKick - dt / 0.12);
      const kick = Math.sin(this.shiftKick * Math.PI);
      this.gearEl.style.transform = `translate3d(0, ${(-2.5 * kick).toFixed(2)}px, 0) scale(${(1 + 0.09 * kick).toFixed(3)})`;
    } else if (this.gearEl.style.transform) {
      this.gearEl.style.transform = '';
    }

    // 5. Open 3-digit km/h readout with dimmed leading zeros
    const [d0, d1, d2, lead] = splitSpeedDigits(s.speedKmh);
    const vals = [d0, d1, d2];
    for (let i = 0; i < 3; i++) {
      if (this.speedDigits[i].textContent !== vals[i]) this.speedDigits[i].textContent = vals[i];
      this.put(this.speedDigits[i], 'is-lead', i < lead);
    }

    // 6. Real telltale lamps (no Check Engine)
    for (const k of Object.keys(this.lamps) as (keyof HudTelltales)[]) {
      this.put(this.lamps[k], 'is-on', s.telltales[k]);
    }

    // 7. 5-digit odometer (real distance accumulated, persisted per whole km)
    if (Math.abs(s.speedKmh) > 0.5) {
      this.odoMeters += (Math.abs(s.speedKmh) / 3.6) * dt;
      const wholeKm = Math.floor(this.odoMeters / 1000);
      if (wholeKm !== this.lastSavedOdoKm) {
        this.lastSavedOdoKm = wholeKm;
        this.odoEl.textContent = fmtOdo(this.odoMeters);
        writeOdo(this.odoMeters);
      }
    }

    // 8. Top-right open timing + stage km (no BEST) + cleanly separated sector delta
    this.put(this.timeEl, 'text', fmtTime(s.lapTimeS));
    const stageKm = Math.max(0.1, s.stageLenM / 1000);
    const curKm = Math.min(stageKm, Math.max(0, s.stageDistM / 1000));
    this.put(this.distCurEl, 'text', curKm.toFixed(1));
    this.put(this.distTotEl, 'text', ` / ${stageKm.toFixed(1)} km`);

    const showDelta = s.sectorDelta !== null && s.sectorDeltaAge < 5.5;
    this.put(this.deltaEl, 'is-visible', showDelta);
    if (s.sectorDelta !== null) {
      this.put(this.deltaEl, 'text', fmtDelta(s.sectorDelta));
      this.put(this.deltaEl, 'is-fast', s.sectorDelta <= 0);
      this.put(this.deltaEl, 'is-slow', s.sectorDelta > 0);
    }

    // 9. Landing inertia damped bounce on cluster
    if (!this.reducedMotion) {
      this.joltTarget *= Math.exp(-dt * 18);
      if (this.joltTarget < 0.02) this.joltTarget = 0;
      const dy = this.joltSpring.step(dt, this.joltTarget);
      if (Math.abs(dy) > 0.03) {
        this.clusterEl.style.transform = `translate3d(0, ${Math.min(6, Math.max(-3, dy)).toFixed(2)}px, 0)`;
      } else if (this.clusterEl.style.transform) {
        this.clusterEl.style.transform = '';
      }
    }
  }
}
