// One world for all in a race: what one car knocks over lies there in every browser, and so do its ruts.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { DataTexture, Vector3 } from 'three';
import { Ruts, shareWorld } from '../src/net/common';
import { Session, type Link } from '../src/net/session';
import { AT_ONCE, readWord, shortBroken, type CarState } from '../src/net/wire';
import { Boulders, type Boulder } from '../src/world/boulders';
import type { Broken } from '../src/world/broken';
import { buildCourse } from '../src/world/course';
import { Felling } from '../src/world/felling';
import { Fences } from '../src/world/fences';
import type { Tree } from '../src/world/forest';
import { Soil, Soils } from '../src/world/soil';
import { NL, ROWS } from '../src/world/soilTrack';

const DT = 1 / 120;
function wire(): [Link, Link] {
  const end = (): Link => ({ send: () => {}, close: () => {}, onData: null, onClose: null }), a = end(), b = end();
  a.send = (d) => b.onData?.(d);
  b.send = (d) => a.onData?.(d);
  return [a, b];
}
const clock = () => 1000;
const join = (host: Session) => { const s = new Session(false, { name: 'Gast', car: 'vaz2108', livery: 0 }, 'clear', clock), [a, b] = wire(); host.admit(a); s.join(b); return s; };
const host = () => new Session(true, { name: 'Mia', car: 'vaz2108', livery: 0 }, 'clear', clock);

/** A fence across the road at x = 0, a young birch at 20 and a loose stone at 40. */
function stage() {
  const fences = new Fences(new DataTexture(new Uint8Array(4), 1, 1));
  for (let z = -6; z < 6; z += 2) fences.add('tall', [0, z], [0, z + 2], () => 0, [.5, .5, .5], () => .5);
  fences.meshes();
  const tree: Tree = { x: 20, y: 0, z: .2, yaw: 0, scale: .35, stretch: 1, tone: 1, lean: 0, variant: 2, solid: { setEnabled: () => {} } }, stone: Boulder = { x: 40, y: .05, z: .3, size: .4, yaw: 0, tilt: 0 };
  const felling = new Felling([tree], () => 0), boulders = new Boulders(() => 0);
  boulders.add(stone);
  return { fences, felling, boulders, tree, stone, things: { tree: [felling], fence: [fences], stone: [boulders] } };
}
/** A car that goes from `x` along the road, and what it drives into. */
function drive(s: ReturnType<typeof stage>, x: number, kmh: number, seconds: number, z = .4) {
  const v = new Vector3(kmh / 3.6, 0, 0), car = { position: new Vector3(x, 0, z), velocity: v, forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1), speedKmh: kmh, t: { length: 4, width: 1.65, massKg: 900 },
    lost: new Vector3(), body: { linvel: () => v, angvel: () => ({ x: 0, y: 0, z: 0 }), setLinvel: () => {}, setAngvel: () => {}, applyImpulse: () => {}, applyTorqueImpulse: () => {} } };
  for (let t = 0; t < seconds; t += DT) {
    car.position.addScaledVector(v, DT);
    s.boulders.update(car as never, DT);
    s.felling.step(car as never, DT);
    s.fences.update(car as never, DT);
  }
}
const downIn = (s: ReturnType<typeof stage>) => (s.fences as unknown as { panels: { down: boolean }[] }).panels.map((p) => p.down);

describe('what lies about', () => {
  const some = (x: number): Broken => ({ what: 'stone', x, z: 2, at: [x + 1, 0, 3], v: [1, 2, 3] });

  it('survives the way, and nonsense does not', () => {
    const say = (list: unknown) => { const w = readWord(JSON.stringify({ t: 'broke', id: 1, list })); return w?.t === 'broke' ? w.list : null; };
    expect(say([shortBroken(some(5))])).toEqual([some(5)]);
    expect(say([[9, 1, 1, 1, 1, 1, 1, 1, 1], [0, 1, 1], ['0', 1, 1, 1, 1, 1, 1, 1, 1], null, { what: 'tree' }])).toEqual([]);
    expect(say([[2, 1e9, 0, 0, 0, 0, 1e9, 0, 0]])).toEqual([{ what: 'stone', x: 1e4, z: 0, at: [0, 0, 0], v: [90, 0, 0] }]);
    expect(say(7)).toEqual([]);
    expect(JSON.stringify({ t: 'broke', id: 3, list: Array.from({ length: AT_ONCE }, () => shortBroken({ what: 'stone', x: -2345.678, z: -2345.678, at: [-2345.678, -234.567, -2345.678], v: [-33.333, -33.333, -33.333] })) }).length).toBeLessThan(4000);
  });

  it('reaches everybody else, and whoever comes later', () => {
    const h = host(), a = join(h), b = join(h), heard: string[] = [];
    for (const [n, s] of Object.entries({ h, a, b })) s.onBroke = (o) => heard.push(`${n}${o.x}`);
    a.broke(some(1));
    h.broke(some(2));
    expect(heard).toEqual(['b1', 'h1', 'a2', 'b2']);
    for (let i = 3; i < 90; i++) b.broke(some(i));
    // the same stone again: only where it lies now counts
    b.broke({ ...some(7), at: [99, 0, 0] });
    const late = join(h);
    expect(late.broken.size).toBe(89);
    expect([...late.broken.values()].find((o) => o.x === 7)!.at[0]).toBe(99);
  });

  it('a fence, a tree and a stone that one drives into are down for the other, and for one who is still loading', () => {
    const h = host(), g = join(h), mine = stage(), theirs = stage();
    shareWorld(h, mine.things);
    shareWorld(g, theirs.things);
    drive(theirs, -40, 40, .1); // stands and looks on
    drive(mine, -6, 60, 4);
    expect(downIn(mine).filter(Boolean).length).toBeGreaterThan(0);
    expect(downIn(theirs)).toEqual(downIn(mine));
    expect(mine.tree.fall).toBeGreaterThan(1);
    expect(theirs.tree.fall).toBeGreaterThan(1);
    drive(theirs, -40, 0, 8);
    drive(mine, 200, 0, 8);
    expect(theirs.tree.fall).toBeCloseTo(mine.tree.fall!, 1);
    expect(Math.hypot(mine.stone.x - 40, mine.stone.z - .3)).toBeGreaterThan(1);
    expect(Math.hypot(theirs.stone.x - mine.stone.x, theirs.stone.z - mine.stone.z)).toBeLessThan(.02);
    const late = stage();
    shareWorld(join(h), late.things);
    drive(late, -900, 0, .1);
    expect(downIn(late)).toEqual(downIn(mine));
    expect(late.tree.fall).toBeGreaterThan(1);
    expect(late.stone.x).toBeCloseTo(mine.stone.x, 1);
  });

  it('stays down however far I am, and a stone keeps its place while its ground is out of memory', () => {
    const h = host(), s = stage();
    shareWorld(h, s.things);
    drive(s, -6, 60, 4);
    const down = downIn(s), { x, z } = s.stone;
    s.boulders.remove(s.stone);
    drive(s, 2000, 50, .2);
    expect(downIn(s)).toEqual(down);
    expect(s.tree.fall).toBeGreaterThan(1);
    const again: Boulder = { x: 40, y: .05, z: .3, size: .4, yaw: 0, tilt: 0 };
    s.boulders.add(again);
    expect(again.x).toBeCloseTo(x, 5);
    expect(again.z).toBeCloseTo(z, 5);
  });
});

describe('ruts of others', () => {
  const course = buildCourse(JSON.parse(readFileSync('public/data/altai-course.json', 'utf8')), () => 5);
  const WHEELS = [[1.2, 0, -.7], [1.2, 0, .7], [-1.2, 0, -.7], [-1.2, 0, .7]] as const, S = 1356, L = 1;
  /** Somebody slides sideways over `S`; `here`: I am there, else I come later. Mean change of the ground under the left wheels. */
  const rut = (here: boolean, over: number | ((t: number) => number) = 0) => {
    const soil = new Soil({ stations: course.loop, lap: course.length, forest: [900, 1700], forks: [] }, () => 5), { track } = soil, tile = Math.floor(S / track.step / ROWS), ruts = new Ruts(new Soils([soil]), () => 5, 2, WHEELS, .3);
    const fresh = new Soil({ stations: course.loop, lap: course.length, forest: [900, 1700], forks: [] }, () => 5), all = [tile - 2, tile - 1, tile, tile + 1, tile + 2];
    for (const t of all) fresh.need(t);
    if (here) for (const t of all) soil.need(t);
    const [x0, z0] = track.world(S, L), [x1, z1] = track.world(S + 1, L), yaw = Math.atan2(-(z1 - z0), x1 - x0), turned = { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, v = 15;
    for (let t = -.5; t < .5; t += DT) {
      const x = x0 + (x1 - x0) * v * t, z = z0 + (z1 - z0) * v * t;
      const c = { vx: (x1 - x0) * v - (z1 - z0) * 4, vy: 0, vz: (z1 - z0) * v + (x1 - x0) * 4, wx: 0, wy: 0, wz: 0, steer: 0, omega: [50, 50, 50, 50], jump: 0 } as unknown as CarState;
      ruts.step(DT, c, { x, y: 5 + (typeof over === 'number' ? over : over(t)), z }, turned, true);
    }
    if (!here) for (const t of all) soil.need(t);
    let d = 0;
    for (let i = -10; i < 10; i++) d += (soil.h[soil.index(S + i * .1, L - .7)] - fresh.h[fresh.index(S + i * .1, L - .7)]) / 20;
    return d;
  };
  it('are pressed into my road, at once or when I get there, and not by a car in the air', () => {
    const now = rut(true), later = rut(false);
    expect(now).toBeLessThan(-.005);
    expect(now).toBeGreaterThan(-.09);
    expect(later).toBeCloseTo(now, 3);
    expect(rut(true, .5)).toBe(0);
  }, 30_000);
  it('end where its wheels leave the ground, and go on where they come down', () => {
    const hop = rut(true, (t) => (t < -.3 || t > -.2 ? 0 : .5));
    expect(hop).toBeCloseTo(rut(true), 3);
    expect(Math.abs(rut(true, (t) => (t < -.25 ? 0 : .5)))).toBeLessThan(.001);
  }, 30_000);
});

describe('the map of a side road', () => {
  const course = buildCourse(JSON.parse(readFileSync('public/data/altai-course.json', 'utf8')), () => 5), S = 120, L = 1;
  const pass = (soil: Soil, long = 9) => { // a wheel of somebody else rolls over S
    for (let k = 0; k <= 60; k++) { const [x, z] = soil.track.world(S - 1 + k / 30, L), [x1, z1] = soil.track.world(S + k / 30, L); soil.other(4, x, z, x1 - x, z1 - z, 0, long, DT); }
    soil.other(4, Infinity, Infinity, 1, 0, 0, 0, DT);
  };
  const side = () => new Soil({ stations: course.forks[0], forest: [0, -99], forks: [], road: course.loop }, () => 5);

  it('takes no memory until somebody comes, and none once all are gone; the ruts stay', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000), soil = side(), here = Math.floor(S / soil.track.step / ROWS), all = [here - 2, here - 1, here, here + 1, here + 2], left: number[] = [];
    soil.onTile.push((tile, before) => { if (!tile) left.push(before); });
    try {
      expect(soil.awake).toBe(false);
      expect(soil.water(...soil.track.world(S, L), 1)).toBeLessThanOrEqual(0);
      for (const t of all) soil.need(t);
      expect([soil.awake, soil.texture.image.width]).toEqual([true, NL]);
      const at = () => Array.from({ length: 20 }, (_, i) => soil.h[soil.index(S - .4 + i * .04, L)]), plain = at();
      pass(soil);
      const worn = at();
      expect(Math.min(...worn.map((h, i) => h - plain[i]))).toBeLessThan(-.01);
      for (let i = 0; i < 20; i++) soil.rest();
      expect(soil.awake).toBe(true); // a wheel has just been there
      now.mockReturnValue(60_000);
      for (let i = 0; i < 20; i++) soil.rest();
      expect([soil.awake, soil.h.length, soil.texture.image.width]).toEqual([false, 0, 1]);
      expect(left.sort((a, b) => a - b)).toEqual(all);
      pass(soil); // while it is away
      soil.need(here);
      at().forEach((h, i) => expect(h).toBeCloseTo(worn[i], 3)); // the neighbours are missing: the new one waits
      for (const t of all) soil.need(t);
      expect(Math.min(...at().map((h, i) => h - worn[i]))).toBeLessThan(-.002);
    } finally { now.mockRestore(); }
  }, 30_000);

  it('is there as soon as a wheel touches the ground', () => {
    const soil = side(), [x, z] = soil.track.world(S, 0), hit = () => soil.contact(new Vector3(x, 5.5, z), new Vector3(0, -1, 0), 1)!.distance, before = hit(), now = vi.spyOn(performance, 'now').mockReturnValue(1e9);
    try {
      for (let i = 0; i < 20; i++) soil.rest();
      expect(soil.awake).toBe(false);
      expect(hit()).toBe(before);
    } finally { now.mockRestore(); }
  }, 30_000);
});
