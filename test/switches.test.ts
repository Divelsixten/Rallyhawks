import * as THREE from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { aimAt, Board, lampOf, SWITCHES, type Pedals } from '../src/car/switches';

const idle: Pedals = { brake: false, reverse: false, handbrake: false };

describe('dashboard switches', () => {
  it('turn lamps on and off again', () => {
    const b = new Board(), heard: string[] = [];
    b.events = { switch: (id, on) => heard.push(`${id}${on}`) };
    expect(b.lamp('head', -1, idle)).toBe(0);
    b.press('lights');
    b.press('lights', false); // letting go changes nothing
    expect(b.lamp('head', -1, idle)).toBe(1);
    expect(b.lamp('tail', 1, idle)).toBeGreaterThan(0);
    expect(b.lamp('tail', 1, { ...idle, brake: true })).toBe(1);
    expect(b.signal('lights', idle)).toBe(true);
    b.press('lights');
    expect(b.lamp('head', -1, idle)).toBe(0);
    expect(heard).toEqual(['lightstrue', 'lightstrue']);
  });

  it('leave a broken lamp dark until the repair', () => {
    const b = new Board();
    b.press('lights');
    b.glass = (l) => ({ glow: l === 'frontLeft' ? 0 : 1, scatter: 0 });
    expect(b.lamp('head', -1, idle)).toBe(0);
    expect(b.lamp('head', 1, idle)).toBe(1);
    b.glass = (l) => ({ glow: l === 'frontLeft' ? .5 : 1, scatter: .6 });
    expect(b.lamp('head', -1, idle)).toBe(.5);
    b.glass = () => ({ glow: 1, scatter: 0 });
    expect(b.lamp('head', -1, idle)).toBe(1);
  });

  it('go on by themselves in the dark, unless the driver has seen to them', () => {
    const b = new Board(), wait = (s: number, dark: number) => { for (let t = 0; t < s; t += .05) b.step(.05, dark); return b.on.lights; };
    expect(wait(5, .1)).toBe(false);
    expect(wait(.5, .8)).toBe(false); // just a tree
    expect(wait(.1, 0)).toBe(false);
    expect(wait(1, .8)).toBe(true);
    expect(wait(1, 0)).toBe(true);
    expect(wait(3, 0)).toBe(false);
    b.press('lights');
    expect(wait(9, 0)).toBe(true);
    b.press('lights');
    expect(wait(9, 1)).toBe(false);
  });

  it('light the brake lamps with the foot only', () => {
    const b = new Board();
    expect(b.lamp('tail', -1, { ...idle, handbrake: true })).toBe(0);
    expect(b.lamp('tail', -1, { ...idle, brake: true })).toBe(1);
    expect(b.lamp('reverse', -1, { ...idle, reverse: true })).toBe(1);
    b.press('spots');
    b.glass = (l) => ({ glow: l === 'extraLeftTop' ? 0 : 1, scatter: 0 });
    expect([b.lamp('spotTop', -1, idle), b.lamp('spotLow', -1, idle), b.lamp('spotTop', 1, idle)]).toEqual([0, 1, 1]);
  });

  it('blink on one side, or on both', () => {
    const b = new Board(), run = () => { const seen = { l: new Set<number>(), r: new Set<number>() }; let ticks = 0; b.events.tick = () => ticks++; for (let i = 0; i < 240; i++) { b.step(1 / 60); seen.l.add(b.lamp('turnFront', -1, idle)); seen.r.add(b.lamp('turnRear', 1, idle)); } return { l: seen.l.size, r: seen.r.size, ticks }; };
    b.indicate(-1);
    const one = run();
    expect([one.l, one.r]).toEqual([2, 1]);
    // some 85 times a minute, each with a tick and a tock
    expect(one.ticks).toBeGreaterThan(9);
    expect(one.ticks).toBeLessThan(14);
    b.indicate(-1);
    expect(run()).toEqual({ l: 1, r: 1, ticks: 0 });
    b.press('hazard');
    expect([run().l, run().r]).toEqual([2, 2]);
  });

  it('sound the horn and spray only while held', () => {
    const b = new Board(), horn: boolean[] = [], wash: boolean[] = [];
    b.events.horn = (on) => horn.push(on);
    b.act.washer = (on) => wash.push(on);
    for (const id of ['horn', 'washer'] as const) { b.press(id, false); b.press(id); b.press(id); b.press(id, false); b.press(id, false); }
    expect(horn).toEqual([true, false]);
    expect(wash).toEqual([true, false]);
  });

  it('are found by looking at them, and only then', () => {
    const eye = new THREE.Vector3(-.13, 1.13, -.35), look = (x: number, y: number, z: number) => aimAt(eye, new THREE.Vector3(x, y, z).sub(eye).normalize())?.id ?? null;
    for (const s of SWITCHES) expect(look(...s.at)).toBe(s.id);
    expect(look(10, 1, -.3)).toBeNull();
    expect(look(.58, .9, .3)).toBeNull();
  });

  it('have keys of their own', () => {
    expect(new Set(SWITCHES.map((s) => s.key)).size).toBe(SWITCHES.length);
    for (const s of SWITCHES) expect(s.key).toMatch(/^([1-9]|H)$/);
  });

  it('know the lenses of the model', () => {
    expect(lampOf('outer_glass_FRONT', .66, .45)).toBe('head');
    expect(lampOf('outer_glass_FRONT', .66, -.65)).toBe('turnFront');
    expect(lampOf('inner_glass_REAR', .63, .65)).toBe('turnRear');
    expect(lampOf('inner_glass_REAR', .6, -.46)).toBe('reverse');
    expect(lampOf('inner_glass_REAR', .66, -.46)).toBe('tail');
    expect(lampOf('glass', .66, .45)).toBeNull();
  });
});
