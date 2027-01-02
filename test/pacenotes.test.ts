import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildPacenotes, classifyCorner, PACE_TOKENS, PacenoteCaller } from '../src/game/pacenotes';
import { buildCourse, type CourseData } from '../src/world/course';

describe('Rally pacenotes (Tung Tung Sahur)', () => {
  it('classifies corner severity across grades 1..6 and hairpins', () => {
    expect(classifyCorner(0.075, 2.4)).toEqual({ grade: 1, hairpin: true });
    expect(classifyCorner(0.06, 1.3)).toEqual({ grade: 1, hairpin: false });
    expect(classifyCorner(0.042, 1.1)).toEqual({ grade: 2, hairpin: false });
    expect(classifyCorner(0.03, 0.9)).toEqual({ grade: 3, hairpin: false });
    expect(classifyCorner(0.02, 0.8)).toEqual({ grade: 4, hairpin: false });
    expect(classifyCorner(0.014, 0.6)).toEqual({ grade: 5, hairpin: false });
    expect(classifyCorner(0.009, 0.5)).toEqual({ grade: 6, hairpin: false });
  });

  it('generates real Altai pacenotes covering corners 1–6, hazards, and manifest-backed audio clips', () => {
    const courseData = JSON.parse(readFileSync(resolve(process.cwd(), 'public/data/altai-course.json'), 'utf8')) as CourseData;
    const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'public/audio/manifest.json'), 'utf8')) as { sounds: Record<string, unknown> };
    const course = buildCourse(courseData, () => 0);
    const notes = buildPacenotes(course, courseData);

    expect(notes.length).toBeGreaterThan(25);
    const allTokens = new Set(notes.flatMap((n) => n.tokens));
    expect(allTokens.has('A_Pace_Links')).toBe(true);
    expect(allTokens.has('A_Pace_Rechts')).toBe(true);
    expect(allTokens.has('A_Pace_Kuppe')).toBe(true);
    expect(allTokens.has('A_Pace_Bruecke')).toBe(true);
    expect(allTokens.has('A_Pace_Furt')).toBe(true);
    expect(allTokens.has('A_Pace_Voll')).toBe(true);
    expect(allTokens.has('A_Pace_Ziel')).toBe(true);

    // a bend right beside a hazard is called with it, not left out
    const tight = course.loop.filter((q) => q.s > 5680 && q.s < 5760).reduce((a, q) => Math.abs(q.curvature) > Math.abs(a.curvature) ? q : a);
    expect(Math.abs(tight.curvature)).toBeGreaterThan(.012);
    expect(notes.some((n) => n.s > 5660 && n.s <= tight.s && n.tokens.some((t) => t === 'A_Pace_Links' || t === 'A_Pace_Rechts'))).toBe(true);

    // Every single pacenote token must exist in manifest.json
    for (const tok of PACE_TOKENS) {
      expect(manifest.sounds[tok]).toBeDefined();
    }
  });

  it('calls notes once ahead of the car, ignores stationary/reverse, and resets cleanly', () => {
    const caller = new PacenoteCaller([
      { s: 120, endS: 160, tokens: ['A_Pace_Rechts', 'A_Pace_3'] },
      { s: 320, endS: 360, tokens: ['A_Pace_Links', 'A_Pace_2'] },
    ], 1000);

    expect(caller.step(0, 0)).toEqual([]);
    expect(caller.step(50, 0)).toEqual([]); // stationary -> silent
    expect(caller.step(50, -5)).toEqual([]); // reversing -> silent

    const first = caller.step(50, 20);
    expect(first).toHaveLength(1);
    expect(first[0].tokens).toEqual(['A_Pace_Rechts', 'A_Pace_3']);
    // Same position again does not repeat the call
    expect(caller.step(55, 20)).toEqual([]);

    caller.reset();
    caller.step(0, 20);
    expect(caller.step(50, 20)).toHaveLength(1);
  });
});
