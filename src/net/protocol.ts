// Shared multiplayer protocol types and pure validation helpers.
// Safe to import from both the Node.js server (server.ts) and the browser client.

export const MAX_PLAYERS_PER_ROOM = 8;
export const ROOM_CODE_LENGTH = 4;
export const TICK_INTERVAL_MS = 50; // 20 Hz server broadcast

export const VALID_STAGES = ['finland_gb', 'finland', 'japan', 'alps', 'wales', 'arizona', 'vermont'] as const;
export const VALID_CONDITIONS = ['morning', 'afternoon', 'sunset', 'night', 'fog'] as const;
export const VALID_WEATHERS = ['clear', 'rain', 'snow'] as const;
export const VALID_CARS = ['swift', 'pip', 'lama', 'quint', 'kaze'] as const;

export const PLAYER_COLORS = [
  '#E8452C', // Rally Vermilion
  '#2596FF', // Racing Blue
  '#2FB36D', // British Racing Green
  '#F0B429', // Timing Amber
  '#A66CFF', // Motorsport Violet
  '#FF6FA8', // Coral Pink
  '#00C2B8', // Teal
  '#FF8A3D', // Tangerine
] as const;

export type RoomStatus = 'lobby' | 'countdown' | 'racing' | 'finished';

export interface RoomConfig {
  stage: string;
  reverse: boolean;
  condition: string;
  weather: string;
  damage: boolean;
}

export interface PlayerInfo {
  id: string;
  name: string;
  color: string;
  car: string;
  livery: number;
  ready: boolean;
  connected: boolean;
  pingMs: number;
}

export interface CarStatePayload {
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  speedKmh: number;
  gear: number;
  steer: number;
  progress: number; // 0..1 along stage
  clock: number;
}

export interface CarSnapshot extends CarStatePayload {
  id: string;
  finished: boolean;
  finishTime: number | null;
  penalties: number;
  dnf: boolean;
  updatedAt: number;
}

export interface RoomSummary {
  code: string;
  hostName: string;
  stage: string;
  reverse: boolean;
  weather: string;
  condition: string;
  playerCount: number;
  maxPlayers: number;
  status: RoomStatus;
}

export interface RoomSnapshot {
  code: string;
  hostId: string;
  status: RoomStatus;
  config: RoomConfig;
  countdownStartAt: number | null;
  raceStartAt: number | null;
  players: PlayerInfo[];
  cars: CarSnapshot[];
}

export interface StandingEntry {
  id: string;
  name: string;
  color: string;
  car: string;
  position: number;
  progress: number;
  finished: boolean;
  finishTime: number | null;
  penalties: number;
  dnf: boolean;
  gap: number;
}

export type ClientMessage =
  | { type: 'list_rooms' }
  | { type: 'create_room'; playerId: string; name: string; car: string; livery: number; config?: Partial<RoomConfig> }
  | { type: 'join_room'; code: string; playerId: string; name: string; car: string; livery: number }
  | { type: 'leave_room' }
  | { type: 'update_player'; name?: string; car?: string; livery?: number; ready?: boolean }
  | { type: 'update_config'; config: Partial<RoomConfig> }
  | { type: 'start_race' }
  | { type: 'return_to_lobby' }
  | { type: 'car_state'; state: CarStatePayload }
  | { type: 'race_finish'; total: number; penalties: number; dnf: boolean }
  | { type: 'ping'; t: number };

export type ServerMessage =
  | { type: 'welcome'; playerId: string; serverTime: number }
  | { type: 'rooms_list'; rooms: RoomSummary[] }
  | { type: 'room_state'; room: RoomSnapshot }
  | { type: 'room_left'; reason?: string }
  | { type: 'race_start'; room: RoomSnapshot; startAt: number }
  | { type: 'cars_tick'; cars: CarSnapshot[]; serverTime: number }
  | { type: 'error'; message: string }
  | { type: 'pong'; t: number; serverTime: number };

export function normalizeRoomCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, ROOM_CODE_LENGTH);
}

export function sanitizeName(raw: unknown, fallback = 'Driver'): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/\s+/g, ' ').trim().slice(0, 18);
  return cleaned || fallback;
}

export function sanitizeCar(raw: unknown): string {
  if (typeof raw === 'string' && (VALID_CARS as readonly string[]).includes(raw)) return raw;
  return 'swift';
}

export function sanitizeLivery(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.round(raw) : 0;
  return Math.max(0, Math.min(31, n));
}

export function sanitizeStage(raw: unknown): string {
  if (typeof raw === 'string' && (VALID_STAGES as readonly string[]).includes(raw)) return raw;
  return 'finland';
}

export function sanitizeCondition(raw: unknown): string {
  if (typeof raw === 'string' && (VALID_CONDITIONS as readonly string[]).includes(raw)) return raw;
  return 'afternoon';
}

export function sanitizeWeather(raw: unknown): string {
  if (typeof raw === 'string' && (VALID_WEATHERS as readonly string[]).includes(raw)) return raw;
  return 'clear';
}

export function validateRoomConfig(input?: Partial<RoomConfig>, base?: RoomConfig): RoomConfig {
  const def: RoomConfig = base ?? {
    stage: 'finland',
    reverse: false,
    condition: 'afternoon',
    weather: 'clear',
    damage: true,
  };
  return {
    stage: input?.stage !== undefined ? sanitizeStage(input.stage) : def.stage,
    reverse: typeof input?.reverse === 'boolean' ? input.reverse : def.reverse,
    condition: input?.condition !== undefined ? sanitizeCondition(input.condition) : def.condition,
    weather: input?.weather !== undefined ? sanitizeWeather(input.weather) : def.weather,
    damage: typeof input?.damage === 'boolean' ? input.damage : def.damage,
  };
}

export function isFiniteCarState(s: unknown): s is CarStatePayload {
  if (!s || typeof s !== 'object') return false;
  const v = s as Record<string, unknown>;
  for (const k of ['x', 'y', 'z', 'qx', 'qy', 'qz', 'qw', 'speedKmh', 'gear', 'steer', 'progress', 'clock']) {
    if (typeof v[k] !== 'number' || !Number.isFinite(v[k] as number)) return false;
  }
  return true;
}

/** Deterministic standings order: finished (not DNF) by finishTime, then racing by progress, then DNF last. */
export function computeStandings(room: Pick<RoomSnapshot, 'players' | 'cars'>): StandingEntry[] {
  const carById = new Map(room.cars.map((c) => [c.id, c]));
  const items = room.players.map((p) => {
    const c = carById.get(p.id);
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      car: p.car,
      position: 1,
      progress: c ? Math.max(0, Math.min(1, c.progress)) : 0,
      finished: !!c?.finished,
      finishTime: c?.finishTime ?? null,
      penalties: c?.penalties ?? 0,
      dnf: !!c?.dnf,
      gap: 0,
    };
  });
  items.sort((a, b) => {
    if (a.dnf !== b.dnf) return a.dnf ? 1 : -1;
    if (a.finished !== b.finished) return a.finished ? -1 : 1;
    if (a.finished && b.finished) {
      const ta = a.finishTime ?? Infinity;
      const tb = b.finishTime ?? Infinity;
      if (ta !== tb) return ta - tb;
    }
    if (b.progress !== a.progress) return b.progress - a.progress;
    return a.id.localeCompare(b.id);
  });
  const leaderTime = items[0]?.finished && !items[0]?.dnf ? items[0].finishTime ?? 0 : 0;
  return items.map((entry, idx) => ({
    ...entry,
    position: idx + 1,
    gap: entry.finished && !entry.dnf && idx > 0 && entry.finishTime !== null ? Math.max(0, entry.finishTime - leaderTime) : 0,
  }));
}
