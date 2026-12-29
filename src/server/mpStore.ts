// Pure server-authoritative multiplayer room and race state store.
// Decoupled from WebSocket transport so every rule is fast and unit-testable.
import {
  MAX_PLAYERS_PER_ROOM,
  PLAYER_COLORS,
  ROOM_CODE_LENGTH,
  isFiniteCarState,
  normalizeRoomCode,
  sanitizeCar,
  sanitizeLivery,
  sanitizeName,
  validateRoomConfig,
  type CarSnapshot,
  type CarStatePayload,
  type PlayerInfo,
  type RoomConfig,
  type RoomSnapshot,
  type RoomStatus,
  type RoomSummary,
} from '../net/protocol';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DISCONNECT_GRACE_MS = 25_000;

interface InternalRoom {
  code: string;
  hostId: string;
  status: RoomStatus;
  config: RoomConfig;
  countdownStartAt: number | null;
  raceStartAt: number | null;
  players: Map<string, PlayerInfo>;
  cars: Map<string, CarSnapshot>;
  disconnectedAt: Map<string, number>;
  createdAt: number;
  dirtyCars: boolean;
}

export interface JoinResult {
  ok: true;
  room: RoomSnapshot;
  isNewPlayer: boolean;
}

export interface ErrorResult {
  ok: false;
  error: string;
}

export class MpStore {
  private rooms = new Map<string, InternalRoom>();
  private playerRoom = new Map<string, string>();
  private rng: () => number;

  constructor(rng: () => number = Math.random) {
    this.rng = rng;
  }

  private generateCode(): string {
    for (let attempt = 0; attempt < 100; attempt++) {
      let code = '';
      for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
        code += CODE_ALPHABET[Math.floor(this.rng() * CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    return `R${Date.now().toString(36).toUpperCase().slice(-3)}`;
  }

  private pickColor(room: InternalRoom): string {
    const used = new Set([...room.players.values()].map((p) => p.color));
    for (const c of PLAYER_COLORS) if (!used.has(c)) return c;
    return PLAYER_COLORS[room.players.size % PLAYER_COLORS.length];
  }

  private toSnapshot(room: InternalRoom): RoomSnapshot {
    return {
      code: room.code,
      hostId: room.hostId,
      status: room.status,
      config: { ...room.config },
      countdownStartAt: room.countdownStartAt,
      raceStartAt: room.raceStartAt,
      players: [...room.players.values()].map((p) => ({ ...p })),
      cars: [...room.cars.values()].map((c) => ({ ...c })),
    };
  }

  private emptyCar(id: string, now: number): CarSnapshot {
    return {
      id,
      x: 0, y: 0, z: 0,
      qx: 0, qy: 0, qz: 0, qw: 1,
      speedKmh: 0,
      gear: 1,
      steer: 0,
      progress: 0,
      clock: 0,
      finished: false,
      finishTime: null,
      penalties: 0,
      dnf: false,
      updatedAt: now,
    };
  }

  listRooms(): RoomSummary[] {
    const out: RoomSummary[] = [];
    for (const r of this.rooms.values()) {
      const activeCount = [...r.players.values()].filter((p) => p.connected).length;
      if (activeCount === 0 && r.status === 'lobby') continue;
      const host = r.players.get(r.hostId);
      out.push({
        code: r.code,
        hostName: host?.name ?? 'Host',
        stage: r.config.stage,
        reverse: r.config.reverse,
        weather: r.config.weather,
        condition: r.config.condition,
        playerCount: r.players.size,
        maxPlayers: MAX_PLAYERS_PER_ROOM,
        status: r.status,
      });
    }
    return out.sort((a, b) => b.playerCount - a.playerCount || a.code.localeCompare(b.code));
  }

  getRoomCodeOf(playerId: string): string | null {
    return this.playerRoom.get(playerId) ?? null;
  }

  getRoomSnapshot(code: string): RoomSnapshot | null {
    const r = this.rooms.get(normalizeRoomCode(code));
    return r ? this.toSnapshot(r) : null;
  }

  getDirtyCarRooms(): { code: string; cars: CarSnapshot[] }[] {
    const out: { code: string; cars: CarSnapshot[] }[] = [];
    for (const r of this.rooms.values()) {
      if (!r.dirtyCars) continue;
      r.dirtyCars = false;
      out.push({ code: r.code, cars: [...r.cars.values()].map((c) => ({ ...c })) });
    }
    return out;
  }

  createRoom(playerId: string, name: unknown, car: unknown, livery: unknown, config?: Partial<RoomConfig>, now = Date.now()): JoinResult {
    this.leaveRoom(playerId, true);
    const code = this.generateCode();
    const room: InternalRoom = {
      code,
      hostId: playerId,
      status: 'lobby',
      config: validateRoomConfig(config),
      countdownStartAt: null,
      raceStartAt: null,
      players: new Map(),
      cars: new Map(),
      disconnectedAt: new Map(),
      createdAt: now,
      dirtyCars: false,
    };
    const player: PlayerInfo = {
      id: playerId,
      name: sanitizeName(name),
      color: PLAYER_COLORS[0],
      car: sanitizeCar(car),
      livery: sanitizeLivery(livery),
      ready: true,
      connected: true,
      pingMs: 0,
    };
    room.players.set(playerId, player);
    room.cars.set(playerId, this.emptyCar(playerId, now));
    this.rooms.set(code, room);
    this.playerRoom.set(playerId, code);
    return { ok: true, room: this.toSnapshot(room), isNewPlayer: true };
  }

  /** Idempotent join: reconnecting players preserve their slot, color, host status, and car record. */
  joinRoom(rawCode: string, playerId: string, name: unknown, car: unknown, livery: unknown, now = Date.now()): JoinResult | ErrorResult {
    const code = normalizeRoomCode(rawCode);
    const room = this.rooms.get(code);
    if (!room) return { ok: false, error: `Room "${code || rawCode}" not found.` };

    // Rejoin existing player slot idempotently
    const existing = room.players.get(playerId);
    if (existing) {
      existing.connected = true;
      existing.name = sanitizeName(name, existing.name);
      if (car !== undefined) existing.car = sanitizeCar(car);
      if (livery !== undefined) existing.livery = sanitizeLivery(livery);
      room.disconnectedAt.delete(playerId);
      this.playerRoom.set(playerId, code);
      return { ok: true, room: this.toSnapshot(room), isNewPlayer: false };
    }

    if (room.players.size >= MAX_PLAYERS_PER_ROOM) {
      return { ok: false, error: `Room "${code}" is full (${MAX_PLAYERS_PER_ROOM}/${MAX_PLAYERS_PER_ROOM}).` };
    }

    // Leave any previous room first
    this.leaveRoom(playerId, true);

    const player: PlayerInfo = {
      id: playerId,
      name: sanitizeName(name),
      color: this.pickColor(room),
      car: sanitizeCar(car),
      livery: sanitizeLivery(livery),
      ready: false,
      connected: true,
      pingMs: 0,
    };
    room.players.set(playerId, player);
    room.cars.set(playerId, this.emptyCar(playerId, now));
    this.playerRoom.set(playerId, code);
    return { ok: true, room: this.toSnapshot(room), isNewPlayer: true };
  }

  updatePlayer(playerId: string, patch: { name?: unknown; car?: unknown; livery?: unknown; ready?: unknown }): RoomSnapshot | null {
    const code = this.playerRoom.get(playerId);
    if (!code) return null;
    const room = this.rooms.get(code);
    if (!room) return null;
    const p = room.players.get(playerId);
    if (!p) return null;
    if (patch.name !== undefined) p.name = sanitizeName(patch.name, p.name);
    if (patch.car !== undefined) p.car = sanitizeCar(patch.car);
    if (patch.livery !== undefined) p.livery = sanitizeLivery(patch.livery);
    if (typeof patch.ready === 'boolean') p.ready = patch.ready;
    return this.toSnapshot(room);
  }

  updateConfig(playerId: string, patch: Partial<RoomConfig>): { ok: true; room: RoomSnapshot } | ErrorResult {
    const code = this.playerRoom.get(playerId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return { ok: false, error: 'Not in a room.' };
    if (room.hostId !== playerId) return { ok: false, error: 'Only the host can change room settings.' };
    if (room.status !== 'lobby') return { ok: false, error: 'Cannot change settings while racing.' };
    room.config = validateRoomConfig(patch, room.config);
    return { ok: true, room: this.toSnapshot(room) };
  }

  startRace(playerId: string, now = Date.now()): { ok: true; room: RoomSnapshot; startAt: number } | ErrorResult {
    const code = this.playerRoom.get(playerId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return { ok: false, error: 'Not in a room.' };
    if (room.hostId !== playerId) return { ok: false, error: 'Only the host can start the race.' };
    if (room.players.size < 1) return { ok: false, error: 'No players in room.' };
    room.status = 'racing';
    room.countdownStartAt = now;
    room.raceStartAt = now + 2000;
    for (const id of room.players.keys()) {
      room.cars.set(id, this.emptyCar(id, now));
    }
    room.dirtyCars = true;
    return { ok: true, room: this.toSnapshot(room), startAt: room.raceStartAt };
  }

  returnToLobby(playerId: string, now = Date.now()): { ok: true; room: RoomSnapshot } | ErrorResult {
    const code = this.playerRoom.get(playerId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return { ok: false, error: 'Not in a room.' };
    if (room.hostId !== playerId) return { ok: false, error: 'Only the host can return the room to the lobby.' };
    room.status = 'lobby';
    room.countdownStartAt = null;
    room.raceStartAt = null;
    for (const [id, p] of room.players) {
      p.ready = id === room.hostId;
      room.cars.set(id, this.emptyCar(id, now));
    }
    return { ok: true, room: this.toSnapshot(room) };
  }

  updateCarState(playerId: string, payload: CarStatePayload, now = Date.now()): boolean {
    if (!isFiniteCarState(payload)) return false;
    const code = this.playerRoom.get(playerId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return false;
    const car = room.cars.get(playerId);
    if (!car) return false;
    car.x = payload.x;
    car.y = payload.y;
    car.z = payload.z;
    car.qx = payload.qx;
    car.qy = payload.qy;
    car.qz = payload.qz;
    car.qw = payload.qw;
    car.speedKmh = payload.speedKmh;
    car.gear = payload.gear;
    car.steer = payload.steer;
    car.progress = Math.max(0, Math.min(1, payload.progress));
    car.clock = Math.max(0, payload.clock);
    car.updatedAt = now;
    room.dirtyCars = true;
    return true;
  }

  recordFinish(playerId: string, total: number, penalties: number, dnf: boolean, now = Date.now()): RoomSnapshot | null {
    const code = this.playerRoom.get(playerId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return null;
    const car = room.cars.get(playerId);
    if (!car || car.finished) return this.toSnapshot(room);
    car.finished = true;
    car.dnf = !!dnf;
    car.penalties = Number.isFinite(penalties) ? Math.max(0, penalties) : 0;
    car.finishTime = Number.isFinite(total) ? Math.max(0, total) : 0;
    if (!dnf) car.progress = 1;
    car.updatedAt = now;
    room.dirtyCars = true;

    const allDone = [...room.players.values()].every((p) => !p.connected || room.cars.get(p.id)?.finished);
    if (allDone && room.status === 'racing') {
      room.status = 'finished';
    }
    return this.toSnapshot(room);
  }

  /** Mark socket disconnected (keeps slot during grace period for page-load handoffs between lobby and stage). */
  disconnectPlayer(playerId: string, now = Date.now()): { code: string; room: RoomSnapshot } | null {
    const code = this.playerRoom.get(playerId);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) return null;
    const p = room.players.get(playerId);
    if (!p) return null;
    p.connected = false;
    room.disconnectedAt.set(playerId, now);
    return { code: room.code, room: this.toSnapshot(room) };
  }

  /** Explicitly leave a room (removes player immediately, transfers host, deletes empty room). */
  leaveRoom(playerId: string, _silent = false): { code: string; room: RoomSnapshot | null } | null {
    const code = this.playerRoom.get(playerId);
    if (!code) return null;
    this.playerRoom.delete(playerId);
    const room = this.rooms.get(code);
    if (!room) return null;
    room.players.delete(playerId);
    room.cars.delete(playerId);
    room.disconnectedAt.delete(playerId);
    if (room.players.size === 0) {
      this.rooms.delete(code);
      return { code, room: null };
    }
    if (room.hostId === playerId) {
      const nextHost = [...room.players.values()].find((p) => p.connected) ?? [...room.players.values()][0];
      room.hostId = nextHost.id;
      nextHost.ready = true;
    }
    return { code, room: this.toSnapshot(room) };
  }

  /** Purge players disconnected longer than the grace window. */
  sweepExpired(now = Date.now()): { code: string; room: RoomSnapshot | null }[] {
    const changed: { code: string; room: RoomSnapshot | null }[] = [];
    const expired: string[] = [];
    for (const r of this.rooms.values()) {
      for (const [id, at] of r.disconnectedAt) {
        if (now - at > DISCONNECT_GRACE_MS) expired.push(id);
      }
    }
    for (const id of expired) {
      const res = this.leaveRoom(id);
      if (res) changed.push(res);
    }
    return changed;
  }

  getRoomCount(): number {
    return this.rooms.size;
  }
}
