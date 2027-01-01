// Direction D In-Game HUD: open 210° Stage Chronograph Crescent, vertical stage pace rail,
// open top-right timing, real vehicle telltales, physical needle/jolt animations, and Night Mode Stufe 2.
import { Needle } from '../car/instruments';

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

const SVG_NS = 'http://www.w3.org/2000/svg';
const CX = 152, CY = 160;
const RPM_START = 165, RPM_SWEEP = 210, RPM_MAX_SCALE = 8;
const R_IN = 116, R_OUT = 132, R_NUM = 144;
const COOL_START = 178, COOL_END = 236, R_COOL = 102;
const RAIL_TOP = 18, RAIL_BOT = 362, RAIL_SPAN = RAIL_BOT - RAIL_TOP, RAIL_X = 34;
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
    const [x1, y1] = polar(CX, CY, major ? R_IN : R_IN + 7, deg);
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
  const [cxC, cyC] = polar(CX, CY, 91, COOL_START - 4);
  const [cxH, cyH] = polar(CX, CY, 91, COOL_END + 4);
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

  private readonly railFillEl: SVGLineElement;
  private readonly railDotEl: SVGCircleElement;
  private readonly railTotEl: HTMLSpanElement;
  private readonly railCurEl: HTMLSpanElement;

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

      <div class="hud-rail" aria-hidden="true">
        <span class="hud-rail-tot">0.0</span>
        <span class="hud-rail-cur">0.0</span>
        <svg class="hud-rail-svg" width="48" height="380" viewBox="0 0 48 380" fill="none">
          <line class="hud-rail-track" x1="${RAIL_X}" y1="${RAIL_TOP}" x2="${RAIL_X}" y2="${RAIL_BOT}" stroke-width="2" stroke-linecap="round"/>
          <line class="hud-rail-fill" x1="${RAIL_X}" y1="${RAIL_BOT}" x2="${RAIL_X}" y2="${RAIL_BOT}" stroke-width="2.4" stroke-linecap="round"/>
          <line class="hud-rail-cap" x1="${RAIL_X - 5}" y1="${RAIL_TOP}" x2="${RAIL_X + 5}" y2="${RAIL_TOP}" stroke-width="2"/>
          <line class="hud-rail-cap is-start" x1="${RAIL_X - 4}" y1="${RAIL_BOT}" x2="${RAIL_X + 4}" y2="${RAIL_BOT}" stroke-width="1.5"/>
          <line class="hud-rail-sec" x1="${RAIL_X - 5}" y1="${(RAIL_BOT - 0.25 * RAIL_SPAN).toFixed(1)}" x2="${RAIL_X}" y2="${(RAIL_BOT - 0.25 * RAIL_SPAN).toFixed(1)}" stroke-width="1.4"/>
          <line class="hud-rail-sec" x1="${RAIL_X - 5}" y1="${(RAIL_BOT - 0.50 * RAIL_SPAN).toFixed(1)}" x2="${RAIL_X}" y2="${(RAIL_BOT - 0.50 * RAIL_SPAN).toFixed(1)}" stroke-width="1.4"/>
          <line class="hud-rail-sec" x1="${RAIL_X - 5}" y1="${(RAIL_BOT - 0.75 * RAIL_SPAN).toFixed(1)}" x2="${RAIL_X}" y2="${(RAIL_BOT - 0.75 * RAIL_SPAN).toFixed(1)}" stroke-width="1.4"/>
          <circle class="hud-rail-dot" cx="${RAIL_X}" cy="${RAIL_BOT}" r="4.5"/>
        </svg>
      </div>

      <div class="hud-crescent">
        <div class="hud-crescent-bg" aria-hidden="true"></div>
        <svg class="hud-crescent-svg" width="304" height="248" viewBox="0 0 304 248" fill="none" aria-hidden="true">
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
          <line class="hud-slash" x1="118" y1="112" x2="106" y2="164" stroke-width="2.5" stroke-linecap="round"/>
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

    this.railFillEl = this.root.querySelector('.hud-rail-fill')!;
    this.railDotEl = this.root.querySelector('.hud-rail-dot')!;
    this.railTotEl = this.root.querySelector('.hud-rail-tot')!;
    this.railCurEl = this.root.querySelector('.hud-rail-cur')!;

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
    this.waterNeedle.value = 62;
    void SVG_NS;
  }

  /** Trigger subtle vertical inertia on the cluster after jump landings or impacts. */
  jolt(strength: number): void {
    if (this.reducedMotion) return;
    this.joltTarget = Math.min(5, Math.max(this.joltTarget, strength * 4.2));
  }

  update(s: HudTelemetry): void {
    const dt = Math.min(Math.max(s.dt, 0), 0.05);
    this.time += dt;

    // 1. Night Mode Stufe 2: smooth warm-ivory glow & anti-glare dim driven by lampU.dark & lampU.dash
    const { glow, unlit } = nightLevels(s.dark, s.dash);
    this.root.style.setProperty('--hud-night', glow.toFixed(3));
    this.root.style.setProperty('--hud-unlit', unlit.toFixed(3));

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

    this.rpmFillEl.setAttribute('d', ringSectorPath(CX, CY, R_IN, R_OUT, RPM_START, Math.min(rpmDeg, redStart)));
    this.rpmRedFillEl.setAttribute('d', smoothRpmK > 7 ? ringSectorPath(CX, CY, R_IN, R_OUT, redStart, rpmDeg) : '');
    const [tx1, ty1] = polar(CX, CY, R_IN - 7, rpmDeg);
    const [tx2, ty2] = polar(CX, CY, R_OUT + 2, rpmDeg);
    this.rpmTipEl.setAttribute('x1', tx1.toFixed(1));
    this.rpmTipEl.setAttribute('y1', ty1.toFixed(1));
    this.rpmTipEl.setAttribute('x2', tx2.toFixed(1));
    this.rpmTipEl.setAttribute('y2', ty2.toFixed(1));
    this.rpmTipEl.style.opacity = smoothRpmK > 0.08 ? '1' : '0';
    this.clusterEl.classList.toggle('is-redline', smoothRpmK >= 7);

    for (const tk of this.ticks) {
      tk.el.classList.toggle('is-covered', tk.rpm > 0 && tk.rpm <= smoothRpmK + 0.02);
    }
    for (const nm of this.nums) {
      nm.el.classList.toggle('is-lit', nm.rpm <= smoothRpmK + 0.15);
    }

    // 3. Analog coolant temperature (60..120 °C, red hot warning >= 105 °C)
    const waterC = this.waterNeedle.step(dt, s.waterC);
    const coolDeg = coolToDeg(waterC);
    this.coolFillEl.setAttribute('d', arcStrokePath(CX, CY, R_COOL, COOL_START, coolDeg));
    const [cx, cy] = polar(CX, CY, R_COOL, coolDeg);
    this.coolDotEl.setAttribute('cx', cx.toFixed(1));
    this.coolDotEl.setAttribute('cy', cy.toFixed(1));
    const hot = waterC >= 105;
    this.coolFillEl.classList.toggle('is-hot', hot);
    this.coolDotEl.classList.toggle('is-hot', hot);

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
      this.speedDigits[i].classList.toggle('is-lead', i < lead);
    }

    // 6. Real telltale lamps (no Check Engine)
    for (const k of Object.keys(this.lamps) as (keyof HudTelltales)[]) {
      this.lamps[k].classList.toggle('is-on', s.telltales[k]);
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
    this.timeEl.textContent = fmtTime(s.lapTimeS);
    const stageKm = Math.max(0.1, s.stageLenM / 1000);
    const curKm = Math.min(stageKm, Math.max(0, s.stageDistM / 1000));
    this.distCurEl.textContent = curKm.toFixed(1);
    this.distTotEl.textContent = ` / ${stageKm.toFixed(1)} km`;

    const showDelta = s.sectorDelta !== null && s.sectorDeltaAge < 5.5;
    this.deltaEl.classList.toggle('is-visible', showDelta);
    if (s.sectorDelta !== null) {
      this.deltaEl.textContent = fmtDelta(s.sectorDelta);
      this.deltaEl.classList.toggle('is-fast', s.sectorDelta <= 0);
      this.deltaEl.classList.toggle('is-slow', s.sectorDelta > 0);
    }

    // 9. Right-edge vertical stage pace rail (no minimap)
    const frac = Math.min(1, Math.max(0, s.stageLenM > 0 ? s.stageDistM / s.stageLenM : 0));
    const carY = RAIL_BOT - frac * RAIL_SPAN;
    this.railFillEl.setAttribute('y1', carY.toFixed(1));
    this.railDotEl.setAttribute('cy', carY.toFixed(1));
    this.railTotEl.textContent = stageKm.toFixed(1);
    this.railCurEl.textContent = curKm.toFixed(1);
    this.railCurEl.style.transform = `translate3d(0, ${(carY - 7).toFixed(1)}px, 0)`;

    // 10. Landing inertia damped bounce on cluster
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
