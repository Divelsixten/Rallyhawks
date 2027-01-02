// Real rally pacenotes generated directly from Course curvature and stage hazards,
// with a speed-adaptive co-driver caller for Tung Tung Sahur.
import type { Course, CourseData } from '../world/course';

export type PaceToken =
  | 'A_Pace_Links'
  | 'A_Pace_Rechts'
  | 'A_Pace_1'
  | 'A_Pace_2'
  | 'A_Pace_3'
  | 'A_Pace_4'
  | 'A_Pace_5'
  | 'A_Pace_6'
  | 'A_Pace_Spitzkehre'
  | 'A_Pace_Kuppe'
  | 'A_Pace_Bruecke'
  | 'A_Pace_Furt'
  | 'A_Pace_PassAuf'
  | 'A_Pace_MachtZu'
  | 'A_Pace_MachtAuf'
  | 'A_Pace_Lang'
  | 'A_Pace_Voll'
  | 'A_Pace_50'
  | 'A_Pace_100'
  | 'A_Pace_200'
  | 'A_Pace_Ziel';

export const PACE_TOKENS: readonly PaceToken[] = [
  'A_Pace_Links', 'A_Pace_Rechts',
  'A_Pace_1', 'A_Pace_2', 'A_Pace_3', 'A_Pace_4', 'A_Pace_5', 'A_Pace_6',
  'A_Pace_Spitzkehre', 'A_Pace_Kuppe', 'A_Pace_Bruecke', 'A_Pace_Furt',
  'A_Pace_PassAuf', 'A_Pace_MachtZu', 'A_Pace_MachtAuf', 'A_Pace_Lang', 'A_Pace_Voll',
  'A_Pace_50', 'A_Pace_100', 'A_Pace_200', 'A_Pace_Ziel',
];

export interface Pacenote {
  /** Distance along the lap where this feature starts (m). */
  s: number;
  /** Distance where the feature ends (m), used for spacing calls. */
  endS: number;
  /** Ordered sequence of spoken voice clips. */
  tokens: PaceToken[];
}

const GRADE_TOKEN: Record<1 | 2 | 3 | 4 | 5 | 6, PaceToken> = {
  1: 'A_Pace_1',
  2: 'A_Pace_2',
  3: 'A_Pace_3',
  4: 'A_Pace_4',
  5: 'A_Pace_5',
  6: 'A_Pace_6',
};

/** Classify peak curvature (1/m) and total turn angle (rad) into rally severity 1..6 or hairpin. */
export function classifyCorner(peakK: number, totalAngleRad: number): { grade: 1 | 2 | 3 | 4 | 5 | 6; hairpin: boolean } {
  const absK = Math.abs(peakK);
  const deg = Math.abs(totalAngleRad) * (180 / Math.PI);
  if (deg >= 122 && absK >= 0.052) return { grade: 1, hairpin: true };
  if (absK >= 0.055) return { grade: 1, hairpin: false };
  if (absK >= 0.039) return { grade: 2, hairpin: false };
  if (absK >= 0.027) return { grade: 3, hairpin: false };
  if (absK >= 0.018) return { grade: 4, hairpin: false };
  if (absK >= 0.012) return { grade: 5, hairpin: false };
  return { grade: 6, hairpin: false };
}

const HAZARDS: ReadonlySet<PaceToken> = new Set<PaceToken>(['A_Pace_PassAuf', 'A_Pace_Voll', 'A_Pace_Ziel']);

/** Generate an ordered list of rally pacenotes for the entire lap from Course geometry and hazards. */
export function buildPacenotes(course: Course, data?: Pick<CourseData, 'level'>): Pacenote[] {
  const { loop, length } = course;
  const n = loop.length;
  if (n < 8 || length <= 0) return [];
  const spacing = length / n;

  // 1. Segment contiguous corners where |curvature| >= MIN_K (sign > 0 = Rechts, < 0 = Links)
  const MIN_K = 0.009;
  interface RawCorner { startIdx: number; endIdx: number; sign: 1 | -1; peakK: number; totalAngle: number; firstPeak: number; secondPeak: number }
  const raw: RawCorner[] = [];

  let i = 0;
  while (i < n) {
    const k = loop[i].curvature;
    if (Math.abs(k) < MIN_K) { i++; continue; }
    const sign: 1 | -1 = k > 0 ? 1 : -1;
    const startIdx = i;
    while (i < n && loop[i].curvature * sign >= MIN_K * 0.72) i++;
    const endIdx = i - 1;

    // Merge tiny same-sign straight gaps (< 14 m) into one flowing corner
    const prev = raw[raw.length - 1];
    if (prev && prev.sign === sign && (startIdx - prev.endIdx) * spacing < 14) {
      prev.endIdx = endIdx;
    } else {
      raw.push({ startIdx, endIdx, sign, peakK: 0, totalAngle: 0, firstPeak: 0, secondPeak: 0 });
    }
  }

  const notes: Pacenote[] = [];
  for (const c of raw) {
    const mid = Math.floor((c.startIdx + c.endIdx) / 2);
    let peakK = 0, totalAngle = 0, firstPeak = 0, secondPeak = 0;
    for (let j = c.startIdx; j <= c.endIdx; j++) {
      const ak = Math.abs(loop[j].curvature);
      if (ak > peakK) peakK = ak;
      totalAngle += ak * spacing;
      if (j <= mid) { if (ak > firstPeak) firstPeak = ak; }
      else { if (ak > secondPeak) secondPeak = ak; }
    }
    const deg = totalAngle * (180 / Math.PI);
    // Ignore shallow road micro-bends that don't need a call
    if (deg < 18 && peakK < 0.014) continue;

    const { grade, hairpin } = classifyCorner(peakK, totalAngle);
    const dir: PaceToken = c.sign > 0 ? 'A_Pace_Rechts' : 'A_Pace_Links';
    const tokens: PaceToken[] = [];
    if (hairpin) {
      tokens.push('A_Pace_Spitzkehre', dir);
    } else {
      tokens.push(dir, GRADE_TOKEN[grade]);
    }
    const lenM = (c.endIdx - c.startIdx + 1) * spacing;
    if (!hairpin && lenM >= 68) {
      tokens.push('A_Pace_Lang');
    } else if (!hairpin && grade <= 4 && firstPeak > 0.008 && secondPeak > firstPeak * 1.38) {
      tokens.push('A_Pace_MachtZu');
    } else if (!hairpin && grade <= 4 && secondPeak > 0.008 && firstPeak > secondPeak * 1.38) {
      tokens.push('A_Pace_MachtAuf');
    }
    notes.push({ s: loop[c.startIdx].s, endS: loop[c.endIdx].s, tokens });
  }

  // 2. Add real stage hazards (crests, wooden bridge, lake ford, concrete airstrip, finish)
  for (const s of course.crests) {
    notes.push({ s, endS: s + 25, tokens: ['A_Pace_PassAuf', 'A_Pace_Kuppe'] });
  }
  if (course.bridge && course.bridge[1] > course.bridge[0]) {
    notes.push({ s: course.bridge[0], endS: course.bridge[1], tokens: ['A_Pace_PassAuf', 'A_Pace_Bruecke'] });
  }
  if (data?.level) {
    for (const [from, to, height] of data.level) {
      if (height < 0) notes.push({ s: from, endS: to, tokens: ['A_Pace_PassAuf', 'A_Pace_Furt'] });
    }
  }
  if (course.airstrip && course.airstrip[1] > course.airstrip[0]) {
    notes.push({ s: course.airstrip[0], endS: course.airstrip[1], tokens: ['A_Pace_Voll'] });
  }
  if (length > 200) {
    notes.push({ s: length - 95, endS: length, tokens: ['A_Pace_Ziel'] });
  }

  // 3. Sort along the lap and join overcrowded notes (< 24 m apart): a hazard and a bend are called together, of two hazards the later one
  notes.sort((a, b) => a.s - b.s);
  const filtered: Pacenote[] = [];
  for (const n of notes) {
    const prev = filtered[filtered.length - 1];
    if (prev && n.s - prev.s < 24) {
      const hazard = HAZARDS.has(n.tokens[0]), before = HAZARDS.has(prev.tokens[0]);
      if (hazard && before) filtered[filtered.length - 1] = n;
      else if (hazard || before) { prev.tokens.push(...n.tokens); prev.endS = Math.max(prev.endS, n.endS); }
      continue;
    }
    filtered.push(n);
  }

  // 4. Append straight-distance calls (50 / 100 / 200) after notes with clear straights ahead
  for (let k = 0; k < filtered.length; k++) {
    const cur = filtered[k];
    if (cur.tokens.includes('A_Pace_Ziel')) continue;
    const next = filtered[(k + 1) % filtered.length];
    const gap = k + 1 < filtered.length ? next.s - cur.endS : (length - cur.endS) + next.s;
    if (gap >= 175) cur.tokens.push('A_Pace_200');
    else if (gap >= 85) cur.tokens.push('A_Pace_100');
    else if (gap >= 44) cur.tokens.push('A_Pace_50');
  }

  return filtered;
}

/** Speed-adaptive caller that fires each pacenote once per lap ahead of the car. */
export class PacenoteCaller {
  private lastS = 0;
  private lap = 0;
  private readonly calledLap = new Map<number, number>();
  private primed = false;

  constructor(readonly notes: readonly Pacenote[], readonly lapLength: number) {}

  reset(): void {
    this.lastS = 0;
    this.lap = 0;
    this.calledLap.clear();
    this.primed = false;
  }

  /** Advance with current lap distance `s` (m) and forward speed `forwardSpeedMs` (m/s). Returns notes to speak now. */
  step(s: number, forwardSpeedMs: number): Pacenote[] {
    if (!this.notes.length || this.lapLength <= 0) return [];
    const normS = ((s % this.lapLength) + this.lapLength) % this.lapLength;
    if (!this.primed) {
      this.lastS = normS;
      this.primed = true;
      return [];
    }
    // Detect finish line wraparound
    if (this.lastS - normS > this.lapLength * 0.5) {
      this.lap++;
    }
    this.lastS = normS;

    // Don't call notes while stationary or reversing
    if (forwardSpeedMs < 2.2) return [];

    // Dynamic lookahead: ~55 m at slow pace up to ~150 m at high speed (~3.2–4.5 s ahead)
    const lead = Math.min(150, Math.max(52, 42 + forwardSpeedMs * 2.8));
    const out: Pacenote[] = [];

    for (let i = 0; i < this.notes.length; i++) {
      const note = this.notes[i];
      // Skip finish call right at the start of lap 0
      if (note.tokens[0] === 'A_Pace_Ziel' && this.lap === 0 && normS < this.lapLength * 0.5) continue;

      let ahead = note.s - normS;
      let targetLap = this.lap;
      if (ahead < -this.lapLength * 0.5) {
        ahead += this.lapLength;
        targetLap = this.lap + 1;
      }
      if (ahead > 8 && ahead <= lead && this.calledLap.get(i) !== targetLap) {
        this.calledLap.set(i, targetLap);
        out.push(note);
      }
    }
    return out;
  }
}
