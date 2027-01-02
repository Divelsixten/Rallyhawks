// What a car tells the others about itself, 20 times a second, as 64 bytes; and the few words that travel as text.
import type { WeatherKind } from '../world/weather';
import { WEATHERS } from '../world/weather';
import type { Broken } from '../world/broken';

/** Goes up with every change that older pages would not understand. */
export const PROTOCOL = 2;
export const MOST_PLAYERS = 4;
/** States per second. */
export const RATE = 20;

export interface CarState {
  id: number;
  /** The host's clock when it was so (s). */
  time: number;
  x: number; y: number; z: number;
  qx: number; qy: number; qz: number; qw: number;
  vx: number; vy: number; vz: number;
  wx: number; wy: number; wz: number;
  /** Angle of the front wheels (rad) and speed of each wheel (rad/s). */
  steer: number;
  omega: [number, number, number, number];
  rpm: number;
  throttle: number;
  brake: boolean; lights: boolean; reverse: boolean;
  /** For what its driver does with his hands; older pages do not send it. */
  handbrake: boolean; gear: number;
  /** It was put somewhere else: nothing may slide there. Counts up. */
  jump: number;
  lap: number;
  /** Metres along the lap, and the best lap so far (s, 0 = none). */
  s: number; best: number;
}

export const STATE_BYTES = 64;
const i16 = (v: number, scale: number) => Math.max(-32767, Math.min(32767, Math.round(v * scale)));

export function packState(c: CarState): ArrayBuffer {
  const out = new ArrayBuffer(STATE_BYTES), d = new DataView(out);
  d.setUint8(0, c.id);
  d.setUint8(1, (c.brake ? 1 : 0) | (c.lights ? 2 : 0) | (c.reverse ? 4 : 0) | (c.handbrake ? 8 : 0) | Math.min(7, Math.max(0, c.gear + 1)) << 4);
  d.setUint8(2, c.jump & 255);
  d.setUint8(3, Math.min(255, c.lap));
  d.setFloat64(4, c.time, true);
  d.setFloat32(12, c.x, true); d.setFloat32(16, c.y, true); d.setFloat32(20, c.z, true);
  [c.qx, c.qy, c.qz, c.qw].forEach((v, i) => d.setInt16(24 + 2 * i, i16(v, 32767), true));
  [c.vx, c.vy, c.vz].forEach((v, i) => d.setInt16(32 + 2 * i, i16(v, 200), true));
  [c.wx, c.wy, c.wz].forEach((v, i) => d.setInt16(38 + 2 * i, i16(v, 1000), true));
  d.setInt16(44, i16(c.steer, 10000), true);
  c.omega.forEach((v, i) => d.setInt16(46 + 2 * i, i16(v, 50), true));
  d.setUint8(54, Math.round(Math.min(1, Math.max(0, c.throttle)) * 255));
  d.setUint8(55, Math.round(Math.min(1, Math.max(0, c.rpm / 12000)) * 255));
  d.setFloat32(56, c.s, true);
  d.setFloat32(60, c.best, true);
  return out;
}

/** Null if it is no state, or one with numbers that are none: whoever sends that must not break the others' game. */
export function unpackState(b: ArrayBuffer): CarState | null {
  if (b.byteLength !== STATE_BYTES) return null;
  const d = new DataView(b), flags = d.getUint8(1), q = [0, 1, 2, 3].map((i) => d.getInt16(24 + 2 * i, true) / 32767), l = Math.hypot(...q);
  const c: CarState = {
    id: d.getUint8(0), jump: d.getUint8(2), lap: d.getUint8(3), time: d.getFloat64(4, true),
    x: d.getFloat32(12, true), y: d.getFloat32(16, true), z: d.getFloat32(20, true),
    qx: q[0] / l, qy: q[1] / l, qz: q[2] / l, qw: q[3] / l,
    vx: d.getInt16(32, true) / 200, vy: d.getInt16(34, true) / 200, vz: d.getInt16(36, true) / 200,
    wx: d.getInt16(38, true) / 1000, wy: d.getInt16(40, true) / 1000, wz: d.getInt16(42, true) / 1000,
    steer: d.getInt16(44, true) / 10000,
    omega: [0, 1, 2, 3].map((i) => d.getInt16(46 + 2 * i, true) / 50) as CarState['omega'],
    throttle: d.getUint8(54) / 255, rpm: d.getUint8(55) / 255 * 12000,
    brake: !!(flags & 1), lights: !!(flags & 2), reverse: !!(flags & 4), handbrake: !!(flags & 8), gear: (flags >> 4 & 7) - 1,
    s: d.getFloat32(56, true), best: d.getFloat32(60, true),
  };
  const fine = l > .5 && [c.time, c.x, c.y, c.z, c.s, c.best].every(Number.isFinite) && Math.abs(c.x) < 1e4 && Math.abs(c.y) < 1e4 && Math.abs(c.z) < 1e4;
  return fine ? c : null;
}

export interface Player { id: number; name: string; car: string; livery: number; loaded: boolean }

/** A dent, in the car's own coordinates (game/damage.ts). */
export interface Knock { at: [number, number, number]; dir: [number, number, number]; depth: number; wide: number; scrape: number }

export type Word =
  | { t: 'hello'; v: number; name: string; car: string; livery: number }
  /** Another car from the garage, while still in the lobby. */
  | { t: 'car'; car: string; livery: number }
  | { t: 'no'; why: 'full' | 'version' }
  | { t: 'welcome'; you: number }
  | { t: 'room'; players: Player[]; weather: WeatherKind; racing: boolean }
  | { t: 'launch' }
  | { t: 'loaded' }
  /** The start, on the host's clock (s). */
  | { t: 'go'; at: number }
  | { t: 'ping'; at: number }
  | { t: 'pong'; at: number; host: number }
  | { t: 'knock'; id: number; knock: Knock }
  /** All the dents my car has by now, for somebody who has just come (`to`). */
  | { t: 'marks'; id: number; to: number; list: Knock[] }
  | { t: 'whole'; id: number }
  /** Trees, fences and stones that are no longer where they were. */
  | { t: 'broke'; id: number; list: Broken[] };

/** So many fit into one word. */
export const AT_ONCE = 25;
/** So many dents of a car are told to latecomers, the newest ones. */
export const MOST_MARKS = 30;

const text = (v: unknown, most: number): string => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f<>&"']/g, '').trim().slice(0, most);
const number = (v: unknown, lo: number, hi: number): number => typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : lo;
const three = (v: unknown, most: number): [number, number, number] => [0, 1, 2].map((i) => number(Array.isArray(v) ? v[i] : 0, -most, most)) as [number, number, number];
export const cleanName = (v: unknown): string => text(v, 16) || 'Gast';
const player = (v: unknown): Player => {
  const o = (v ?? {}) as Record<string, unknown>;
  return { id: number(o.id, 0, MOST_PLAYERS - 1) | 0, name: cleanName(o.name), car: text(o.car, 24), livery: number(o.livery, 0, 31) | 0, loaded: o.loaded === true };
};

const KINDS = ['tree', 'fence', 'stone'] as const;
/** As short as it goes: one in front of the other. */
export const shortBroken = ({ what, x, z, at, v }: Broken): number[] => [KINDS.indexOf(what), ...[x, z, ...at, ...v].map((n) => Math.round(n * 1000) / 1000)];
function broken(v: unknown): Broken | null {
  if (!Array.isArray(v) || v.length !== 9 || !v.every(Number.isFinite) || !KINDS[v[0]]) return null;
  const n = v as number[];
  return { what: KINDS[n[0]], x: number(n[1], -1e4, 1e4), z: number(n[2], -1e4, 1e4), at: three(n.slice(3, 6), 1e4), v: three(n.slice(6, 9), 90) };
}

const unit = (dir: [number, number, number]): Knock['dir'] | null => { const l = Math.hypot(...dir); return l < .1 ? null : dir.map((v) => v / l) as Knock['dir']; };
/** As short as it goes. */
export const shortKnock = (k: Knock): number[] => [...k.at, ...k.dir, k.depth, k.wide, k.scrape].map((n) => Math.round(n * 1000) / 1000);
const longKnock = (v: unknown): Knock | null => {
  const n = Array.isArray(v) ? v : [], dir = unit(three(n.slice(3, 6), 1));
  return dir && { at: three(n.slice(0, 3), 3), dir, depth: number(n[6], 0, .5), wide: number(n[7], .1, 1.5), scrape: number(n[8], 0, 1) };
};

/** Everything from outside passes here: what is unknown or out of bounds is dropped or cut to size. */
export function readWord(raw: unknown): Word | null {
  let o: Record<string, unknown>;
  try { o = typeof raw === 'string' && raw.length < 4000 ? JSON.parse(raw) as Record<string, unknown> : {}; } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  const id = number(o.id, 0, MOST_PLAYERS - 1) | 0;
  switch (o.t) {
    case 'hello': return { t: 'hello', v: number(o.v, 0, 1e6), name: cleanName(o.name), car: text(o.car, 24), livery: number(o.livery, 0, 31) | 0 };
    case 'car': return { t: 'car', car: text(o.car, 24), livery: number(o.livery, 0, 31) | 0 };
    case 'no': return { t: 'no', why: o.why === 'full' ? 'full' : 'version' };
    case 'welcome': return { t: 'welcome', you: number(o.you, 0, MOST_PLAYERS - 1) | 0 };
    case 'room': return { t: 'room', players: (Array.isArray(o.players) ? o.players : []).slice(0, MOST_PLAYERS).map(player), weather: WEATHERS.find((w) => w === o.weather) ?? 'clear', racing: o.racing === true };
    case 'launch': case 'loaded': return { t: o.t };
    case 'go': return { t: 'go', at: number(o.at, 0, 1e12) };
    case 'ping': return { t: 'ping', at: number(o.at, 0, 1e12) };
    case 'pong': return { t: 'pong', at: number(o.at, 0, 1e12), host: number(o.host, 0, 1e12) };
    case 'broke': return { t: 'broke', id, list: (Array.isArray(o.list) ? o.list : []).slice(0, AT_ONCE).map(broken).filter((b) => b !== null) };
    case 'marks': return { t: 'marks', id, to: number(o.to, 0, MOST_PLAYERS - 1) | 0, list: (Array.isArray(o.list) ? o.list : []).slice(0, MOST_MARKS).map(longKnock).filter((k) => k !== null) };
    case 'whole': return { t: 'whole', id };
    case 'knock': {
      const k = (o.knock ?? {}) as Record<string, unknown>, dir = unit(three(k.dir, 1));
      if (!dir) return null;
      return { t: 'knock', id, knock: { at: three(k.at, 3), dir, depth: number(k.depth, 0, .5), wide: number(k.wide, .1, 1.5), scrape: number(k.scrape, 0, 1) } };
    }
    default: return null;
  }
}
