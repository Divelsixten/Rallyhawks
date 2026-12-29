// Browser WebSocket client for Backroad Rally multiplayer.
// Persists player ID, active room code, and driver info in sessionStorage so page navigation
// between the menu lobby and a stage run reconnects seamlessly to the exact same room slot.
import type {
  CarSnapshot,
  CarStatePayload,
  ClientMessage,
  RoomConfig,
  RoomSnapshot,
  RoomSummary,
  ServerMessage,
} from './protocol';

const SESSION_KEY = 'backroad-rally.mp';

export interface MpSession {
  playerId: string;
  roomCode: string | null;
  name: string;
  car: string;
  livery: number;
}

function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fallback below
  }
  return `p_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function loadMpSession(defaultName = 'driver'): MpSession {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MpSession>;
      if (parsed && typeof parsed.playerId === 'string' && parsed.playerId.length >= 4) {
        return {
          playerId: parsed.playerId,
          roomCode: typeof parsed.roomCode === 'string' ? parsed.roomCode : null,
          name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim().slice(0, 18) : defaultName,
          car: typeof parsed.car === 'string' ? parsed.car : 'swift',
          livery: typeof parsed.livery === 'number' ? parsed.livery : 0,
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  const s: MpSession = { playerId: makeId(), roomCode: null, name: defaultName, car: 'swift', livery: 0 };
  saveMpSession(s);
  return s;
}

export function saveMpSession(s: MpSession): void {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}

export function clearMpRoom(): void {
  const s = loadMpSession();
  s.roomCode = null;
  saveMpSession(s);
}

type ListenerMap = {
  connected: (connected: boolean) => void;
  rooms: (rooms: RoomSummary[]) => void;
  room: (room: RoomSnapshot | null) => void;
  raceStart: (room: RoomSnapshot, startAt: number) => void;
  carsTick: (cars: CarSnapshot[], serverTime: number) => void;
  error: (message: string) => void;
  ping: (ms: number) => void;
};

export class MpClient {
  private ws: WebSocket | null = null;
  private reconnectTimer = 0;
  private pingTimer = 0;
  private closedByUser = false;
  private listeners: { [K in keyof ListenerMap]: Set<ListenerMap[K]> } = {
    connected: new Set(),
    rooms: new Set(),
    room: new Set(),
    raceStart: new Set(),
    carsTick: new Set(),
    error: new Set(),
    ping: new Set(),
  };

  readonly session: MpSession;
  connected = false;
  room: RoomSnapshot | null = null;
  rooms: RoomSummary[] = [];
  pingMs = 0;
  lastError = '';

  constructor(defaultName = 'driver') {
    this.session = loadMpSession(defaultName);
  }

  on<K extends keyof ListenerMap>(event: K, fn: ListenerMap[K]): () => void {
    this.listeners[event].add(fn);
    return () => this.listeners[event].delete(fn);
  }

  private emit<K extends keyof ListenerMap>(event: K, ...args: Parameters<ListenerMap[K]>): void {
    for (const fn of this.listeners[event]) {
      (fn as (...a: unknown[]) => void)(...args);
    }
  }

  private wsUrl(): string {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return;
    this.closedByUser = false;
    try {
      const ws = new WebSocket(this.wsUrl());
      this.ws = ws;

      ws.addEventListener('open', () => {
        this.connected = true;
        this.lastError = '';
        this.emit('connected', true);
        this.send({ type: 'list_rooms' });
        if (this.session.roomCode) {
          this.send({
            type: 'join_room',
            code: this.session.roomCode,
            playerId: this.session.playerId,
            name: this.session.name,
            car: this.session.car,
            livery: this.session.livery,
          });
        }
        clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(() => this.send({ type: 'ping', t: performance.now() }), 4000);
        this.send({ type: 'ping', t: performance.now() });
      });

      ws.addEventListener('message', (ev) => {
        this.onMessage(String(ev.data));
      });

      ws.addEventListener('close', () => {
        this.connected = false;
        this.ws = null;
        clearInterval(this.pingTimer);
        this.emit('connected', false);
        if (!this.closedByUser) {
          clearTimeout(this.reconnectTimer);
          this.reconnectTimer = window.setTimeout(() => this.connect(), 1500);
        }
      });

      ws.addEventListener('error', () => {
        // close event triggers reconnect
      });
    } catch {
      this.connected = false;
      this.emit('connected', false);
    }
  }

  disconnect(): void {
    this.closedByUser = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.pingTimer);
    this.ws?.close();
    this.ws = null;
    this.connected = false;
  }

  private send(msg: ClientMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  private onMessage(raw: string): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    switch (msg.type) {
      case 'welcome':
        // keep our persistent playerId if already created
        break;
      case 'pong': {
        this.pingMs = Math.max(0, Math.round(performance.now() - msg.t));
        this.emit('ping', this.pingMs);
        break;
      }
      case 'rooms_list': {
        this.rooms = msg.rooms;
        this.emit('rooms', msg.rooms);
        break;
      }
      case 'room_state': {
        this.room = msg.room;
        this.session.roomCode = msg.room.code;
        saveMpSession(this.session);
        this.lastError = '';
        this.emit('room', msg.room);
        break;
      }
      case 'room_left': {
        this.room = null;
        this.session.roomCode = null;
        saveMpSession(this.session);
        this.emit('room', null);
        break;
      }
      case 'race_start': {
        this.room = msg.room;
        this.session.roomCode = msg.room.code;
        saveMpSession(this.session);
        this.emit('room', msg.room);
        this.emit('raceStart', msg.room, msg.startAt);
        break;
      }
      case 'cars_tick': {
        if (this.room) {
          this.room.cars = msg.cars;
        }
        this.emit('carsTick', msg.cars, msg.serverTime);
        break;
      }
      case 'error': {
        this.lastError = msg.message;
        // If rejoin failed because room no longer exists, clear stale roomCode
        if (/not found/i.test(msg.message) && this.session.roomCode) {
          this.session.roomCode = null;
          saveMpSession(this.session);
          this.room = null;
          this.emit('room', null);
        }
        this.emit('error', msg.message);
        break;
      }
    }
  }

  // ------------------------------------------------------------------ actions

  get isHost(): boolean {
    return !!this.room && this.room.hostId === this.session.playerId;
  }

  get myPlayer() {
    return this.room?.players.find((p) => p.id === this.session.playerId) ?? null;
  }

  refreshRooms(): void {
    this.send({ type: 'list_rooms' });
  }

  createRoom(name: string, car: string, livery: number, config?: Partial<RoomConfig>): void {
    this.session.name = name.trim().slice(0, 18) || 'driver';
    this.session.car = car;
    this.session.livery = livery;
    saveMpSession(this.session);
    this.send({
      type: 'create_room',
      playerId: this.session.playerId,
      name: this.session.name,
      car,
      livery,
      config,
    });
  }

  joinRoom(code: string, name: string, car: string, livery: number): void {
    this.session.name = name.trim().slice(0, 18) || 'driver';
    this.session.car = car;
    this.session.livery = livery;
    this.session.roomCode = code.trim().toUpperCase();
    saveMpSession(this.session);
    this.send({
      type: 'join_room',
      code: this.session.roomCode,
      playerId: this.session.playerId,
      name: this.session.name,
      car,
      livery,
    });
  }

  leaveRoom(): void {
    this.session.roomCode = null;
    saveMpSession(this.session);
    this.send({ type: 'leave_room' });
    this.room = null;
    this.emit('room', null);
  }

  updatePlayer(patch: { name?: string; car?: string; livery?: number; ready?: boolean }): void {
    if (patch.name !== undefined) this.session.name = patch.name.trim().slice(0, 18) || 'driver';
    if (patch.car !== undefined) this.session.car = patch.car;
    if (patch.livery !== undefined) this.session.livery = patch.livery;
    saveMpSession(this.session);
    this.send({ type: 'update_player', ...patch });
  }

  updateConfig(config: Partial<RoomConfig>): void {
    this.send({ type: 'update_config', config });
  }

  startRace(): void {
    this.send({ type: 'start_race' });
  }

  returnToLobby(): void {
    this.send({ type: 'return_to_lobby' });
  }

  sendCarState(state: CarStatePayload): void {
    this.send({ type: 'car_state', state });
  }

  sendFinish(total: number, penalties: number, dnf: boolean): void {
    this.send({ type: 'race_finish', total, penalties, dnf });
  }
}
