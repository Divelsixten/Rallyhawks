import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DataTexture, Matrix4, Quaternion, Vector3 } from 'three';
import { CABIN, HULL } from '../src/look/carSpace';
import { bounce, Fences, MARK_HALF, timber, type FenceKind, type Lump, type Mark } from '../src/world/fences';

const DT = 1 / 120;
/** A piece waits ahead of a car that comes at `kmh`; how deep its middle got into the car, and how fast it flew off. */
function meet(size: [number, number, number], height: number, kmh: number, z = .1, turn = 0) {
  const car = { position: new Vector3(), velocity: new Vector3(kmh / 3.6, 0, 0), forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1) };
  const b = { p: new Vector3(2.6, height, z), v: new Vector3(), q: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), turn), spin: new Vector3(), size: new Vector3(...size) };
  let deep = 0, fast = 0, blow = 0;
  for (let t = 0; t < .7; t += DT) {
    b.v.y -= 9.8 * DT;
    b.p.addScaledVector(b.v, DT);
    car.position.addScaledVector(car.velocity, DT);
    blow = Math.max(blow, bounce(b, car, DT));
    const at = b.p.clone().sub(car.position);
    for (const [mid, half] of [HULL, CABIN]) deep = Math.max(deep, Math.min(...at.toArray().map((v, k) => half[k] - Math.abs(v - mid[k]))));
    fast = Math.max(fast, b.v.x);
    expect(b.v.length()).toBeLessThan(kmh / 3.6 * 2.5 + 8);
  }
  return { deep, fast, blow };
}

describe('pieces of a fence', () => {
  it('bounce off bonnet and windscreen instead of flying through the car', () => {
    for (const kmh of [30, 80, 130]) for (const height of [.4, .7, 1, 1.2]) for (const z of [-.5, .1, .6]) for (const turn of [0, 1.2]) for (const size of [[.09, .5, .025], [.15, 1.5, .05]] as const)
      expect(meet([...size], height, kmh, z, turn).deep, `${kmh} ${height} ${z} ${turn} ${size}`).toBeLessThan(.02);
  });

  it('have a weight: a thick board knocks harder and is flung less than a slat', () => {
    const slat = meet([.09, .5, .025], .7, 80), board = meet([.15, 1.5, .06], .7, 80);
    expect(board.blow).toBeGreaterThan(slat.blow * 4);
    // the same touch gives the slat more speed
    const touched = (size: [number, number, number]) => {
      const b = { p: new Vector3(1.86, .7, .1), v: new Vector3(), q: new Quaternion(), spin: new Vector3(), size: new Vector3(...size) };
      bounce(b, { position: new Vector3(), velocity: new Vector3(22, 0, 0), forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1) }, DT);
      return b.v.length();
    };
    expect(touched([.09, .5, .025])).toBeGreaterThan(touched([.15, 1.5, .06]) * 1.5);
  });
});

type Inside = { pieces: (Lump & { awake: boolean; splinter: boolean; held: unknown; boxes: { at: Vector3; size: Vector3 }[] })[]; panels: { down: boolean; bent: Matrix4 | null }[] };
const KINDS: FenceKind[] = ['picket', 'tall', 'rail', 'iron', 'logs', 'snow', 'gate'];
/** A car goes straight through a fence that stands across its way on ground of this slope, and stops far behind it. */
function crash(kind: FenceKind, kmh: number, seconds = 10, slope = 0, shift = .4) {
  const ground = (x: number, z: number) => slope * x + slope * .4 * z, fences = new Fences(new DataTexture(new Uint8Array(4), 1, 1)), inside = fences as unknown as Inside;
  for (let z = -6; z < 6; z += 2) fences.add(kind, [0, z], [0, z + 2], ground, [.5, .5, .5], () => .5);
  fences.meshes();
  const v = new Vector3(kmh / 3.6, 0, 0), car = { position: new Vector3(-6, 0, shift), velocity: v, forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1), speedKmh: kmh, lost: new Vector3(), body: { linvel: () => v, setLinvel: () => {} } };
  let top = 0;
  for (let t = 0; t < seconds; t += DT) {
    car.position.addScaledVector(v, DT);
    car.position.y = ground(car.position.x, car.position.z);
    fences.update(car as never, DT);
    for (const b of inside.pieces) if (!b.splinter) top = Math.max(top, b.p.y - ground(b.p.x, b.p.z));
  }
  const pieces = inside.pieces.filter((b) => !b.splinter);
  return { fences, inside, pieces, ground, top, far: pieces.map((b) => Math.hypot(b.p.x, b.p.z)).sort((a, b) => a - b) };
}

describe('a fence that breaks', () => {
  // wood breaks differently every time, the test must not
  beforeEach(() => { let a = Number(process.env.SEED ?? 1); vi.spyOn(Math, 'random').mockImplementation(() => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; }); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('falls and slides a few metres, it does not sail away', () => {
    for (const kind of KINDS) for (const [kmh, half, most] of [[30, 10, 15], [60, 15, 26], [100, 22, 38]]) {
      const { far, top } = crash(kind, kmh, 6), at = `${kind} ${kmh}`;
      expect(far.length, at).toBeGreaterThan(3);
      expect(far[Math.floor(far.length / 2)], at).toBeLessThan(half);
      expect(far.at(-1), at).toBeLessThan(most);
      expect(top, at).toBeLessThan(2.8);
    }
  });

  it('has the weight of wood, and iron moves least', () => {
    const kilos = (kind: FenceKind) => { const t = timber(kind, 1, [1, 1, 1], () => .5); return [...t.posts, ...t.rails, ...t.pales].reduce((sum, b) => sum + b.size.x * b.size.y * b.size.z * b.heavy, 0); };
    expect(kilos('picket')).toBeGreaterThan(18);
    expect(kilos('picket')).toBeLessThan(40);
    expect(kilos('iron')).toBeGreaterThan(20);
    expect(crash('iron', 100, 6).far.at(-1)).toBeLessThan(22);
  });

  it('comes to rest lying on the ground, on a slope too, with nothing sunk into it', () => {
    for (const slope of [0, .18]) for (const kind of KINDS) {
      const { pieces, ground } = crash(kind, 70, 14, slope), at = `${kind} ${slope}`, c = new Vector3(), n = new Vector3(-slope, 1, -slope * .4).normalize();
      expect(pieces.filter((b) => b.awake).length, at).toBe(0);
      for (const b of pieces) {
        let low = Infinity;
        for (let i = 0; i < 8; i++) {
          c.set(i & 1 ? .5 : -.5, i & 2 ? .5 : -.5, i & 4 ? .5 : -.5).multiply(b.size).applyQuaternion(b.q).add(b.p);
          low = Math.min(low, c.y - ground(c.x, c.z));
        }
        if (b.held) continue; // stumps and what still hangs on a post
        expect(low, at).toBeGreaterThan(-.06);
        expect(low, at).toBeLessThan(.06);
        const { x, y, z } = b.size, [thin, next] = [x, y, z].sort((p, q) => p - q);
        if (thin * 2.5 > next) continue;
        const up = (thin === x ? c.set(1, 0, 0) : thin === y ? c.set(0, 1, 0) : c.set(0, 0, 1)).applyQuaternion(b.q);
        expect(Math.abs(up.dot(n)), `${at} lies flat`).toBeGreaterThan(.7);
      }
    }
  });

  it('breaks at a touch, however slow, and not before', () => {
    for (const kind of KINDS) {
      expect(crash(kind, 3, .5).inside.panels.some((p) => p.down), kind).toBe(false); // still 3.5 m away
      const { inside } = crash(kind, 3, 5.2);
      expect(inside.panels.filter((p) => p.down).length, kind).toBeGreaterThan(0);
      expect(inside.panels.filter((p) => p.down).length, kind).toBeLessThan(3);
    }
  });

  it('pulls the next panels askew, and all of it stands again when the car is far away', () => {
    const { fences, inside } = crash('tall', 70, 2);
    expect(inside.panels.some((p) => p.bent && !p.down)).toBe(true);
    const gone = { position: new Vector3(900, 0, 0), velocity: new Vector3(), forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1), speedKmh: 0, body: {} };
    fences.update(gone as never, DT);
    fences.update(gone as never, DT);
    expect(fences.broken).toBe(0);
    expect(inside.panels.some((p) => p.bent)).toBe(false);
    expect(inside.pieces.length).toBe(0);
  });

  it('keeps the number of pieces within bounds along a whole street of fences', () => {
    const fences = new Fences(new DataTexture(new Uint8Array(4), 1, 1)), inside = fences as unknown as Inside, v = new Vector3(20, 0, 0);
    for (let x = 0; x < 120; x += 2) fences.add('picket', [x, .5], [x + 2, .5], () => 0, [1, 1, 1], () => .5);
    const meshes = fences.meshes();
    const car = { position: new Vector3(-6, 0, 0), velocity: v, forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1), speedKmh: 72, lost: new Vector3(), body: { linvel: () => v, setLinvel: () => {} } };
    let most = 0;
    for (let t = 0; t < 6.5; t += DT) { car.position.addScaledVector(v, DT); fences.update(car as never, DT); most = Math.max(most, inside.pieces.length); }
    expect(fences.broken).toBe(60);
    expect(most).toBeLessThanOrEqual(110);
    for (const m of meshes) expect((m as unknown as { shown: number }).shown).toBeLessThanOrEqual(384);
    for (const b of inside.pieces) expect([...b.p.toArray(), ...b.q.toArray()].every(Number.isFinite)).toBe(true);
  });
});

describe('signs and posts by the road', () => {
  /** The car drives past or over one that stands `aside` m beside its middle. */
  const meetMark = (kind: FenceKind, kmh: number, aside: number) => {
    const fences = new Fences(new DataTexture(new Uint8Array(4), 1, 1), undefined, true), half = MARK_HALF[kind as Mark], inside = fences as unknown as Inside;
    fences.add(kind, [0, aside - half], [0, aside + half], () => 0, [1, .5, .5], () => .5);
    fences.meshes();
    const v = new Vector3(kmh / 3.6, 0, 0), car = { position: new Vector3(-6, 0, 0), velocity: v, forward: new Vector3(1, 0, 0), right: new Vector3(0, 0, 1), speedKmh: kmh, lost: new Vector3(), body: { linvel: () => v, setLinvel: (q: Vector3) => { v.x = q.x; } } };
    let down = 0;
    // it stands again once the car is far away, so the car stops before that
    for (let t = 0; t < 11; t += DT) { if (car.position.x < 100) car.position.addScaledVector(v, DT); fences.update(car as never, DT); down = Math.max(down, fences.broken); }
    return { down, kept: v.x * 3.6 / kmh, pieces: inside.pieces.filter((b) => !b.splinter) };
  };
  it('are knocked over, cost hardly any speed and come to rest on the ground', () => {
    for (const kind of ['arrow', 'marker', 'stake'] as const) for (const kmh of [20, 70, 130]) {
      const { down, kept, pieces } = meetMark(kind, kmh, .5);
      expect(down, `${kind} ${kmh}`).toBe(1);
      expect(kept).toBeGreaterThan(.97);
      expect(kept).toBeLessThan(1);
      for (const b of pieces) {
        expect(b.awake, `${kind} ${kmh}`).toBe(false);
        expect(b.p.y).toBeLessThan(.6);
        expect(b.p.length()).toBeLessThan(45);
      }
    }
  });
  it('stand when the car passes beside them', () => {
    for (const kind of ['arrow', 'marker', 'stake'] as const) expect(meetMark(kind, 80, 1.9).down, kind).toBe(0);
  });
});
