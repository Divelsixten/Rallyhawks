import { describe, expect, it } from 'vitest';
import { MpStore } from '../src/server/mpStore';
import {
  MAX_PLAYERS_PER_ROOM,
  computeStandings,
  isFiniteCarState,
  normalizeRoomCode,
  sanitizeName,
} from '../src/net/protocol';
import { GAME_DEFAULTS, loadGameSettings } from '../src/settings';
import { pageKind, parsePlay, playQuery } from '../src/menu/nav';

describe('protocol helpers', () => {
  it('normalizes room codes', () => {
    expect(normalizeRoomCode(' ab12-z ')).toBe('AB12');
    expect(normalizeRoomCode('r7k9')).toBe('R7K9');
    expect(normalizeRoomCode('')).toBe('');
  });

  it('sanitizes driver names', () => {
    expect(sanitizeName('  Anna   K  ')).toBe('Anna K');
    expect(sanitizeName('')).toBe('Driver');
    expect(sanitizeName('abcdefghijklmnopqrstuvwxyz')).toHaveLength(18);
  });

  it('validates finite car state payloads', () => {
    const valid = { x: 1, y: 2, z: 3, qx: 0, qy: 0, qz: 0, qw: 1, speedKmh: 80, gear: 3, steer: -5, progress: 0.4, clock: 12.3 };
    expect(isFiniteCarState(valid)).toBe(true);
    expect(isFiniteCarState({ ...valid, x: NaN })).toBe(false);
    expect(isFiniteCarState({ ...valid, speedKmh: Infinity })).toBe(false);
    expect(isFiniteCarState(null)).toBe(false);
  });

  it('computes deterministic standings: finished by time, racing by progress, DNF last', () => {
    const out = computeStandings({
      players: [
        { id: 'a', name: 'A', color: '#111', car: 'swift', livery: 0, ready: true, connected: true, pingMs: 10 },
        { id: 'b', name: 'B', color: '#222', car: 'swift', livery: 0, ready: true, connected: true, pingMs: 12 },
        { id: 'c', name: 'C', color: '#333', car: 'swift', livery: 0, ready: true, connected: true, pingMs: 14 },
        { id: 'd', name: 'D', color: '#444', car: 'swift', livery: 0, ready: true, connected: true, pingMs: 16 },
      ],
      cars: [
        { id: 'a', x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speedKmh: 0, gear: 1, steer: 0, progress: 1, clock: 100, finished: true, finishTime: 95.5, penalties: 0, dnf: false, updatedAt: 0 },
        { id: 'b', x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speedKmh: 0, gear: 1, steer: 0, progress: 1, clock: 90, finished: true, finishTime: 90.0, penalties: 0, dnf: false, updatedAt: 0 },
        { id: 'c', x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speedKmh: 100, gear: 4, steer: 0, progress: 0.72, clock: 60, finished: false, finishTime: null, penalties: 0, dnf: false, updatedAt: 0 },
        { id: 'd', x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, speedKmh: 0, gear: 0, steer: 0, progress: 0.9, clock: 40, finished: true, finishTime: 40, penalties: 0, dnf: true, updatedAt: 0 },
      ],
    });
    expect(out.map((s) => s.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(out[0].position).toBe(1);
    expect(out[1].gap).toBeCloseTo(5.5);
    expect(out[3].dnf).toBe(true);
  });
});

describe('MpStore', () => {
  it('creates rooms, joins idempotently, and enforces room capacity', () => {
    const store = new MpStore(() => 0.1);
    const created = store.createRoom('host1', 'Host', 'swift', 0, { stage: 'japan', weather: 'rain' });
    expect(created.ok).toBe(true);
    expect(created.room.config.stage).toBe('japan');
    expect(created.room.config.weather).toBe('rain');

    const code = created.room.code;
    const rejoin = store.joinRoom(code, 'host1', 'Host Renamed', 'pip', 1);
    expect(rejoin.ok).toBe(true);
    if (rejoin.ok) {
      expect(rejoin.isNewPlayer).toBe(false);
      expect(rejoin.room.players).toHaveLength(1);
      expect(rejoin.room.hostId).toBe('host1');
      expect(rejoin.room.players[0].name).toBe('Host Renamed');
    }

    for (let i = 2; i <= MAX_PLAYERS_PER_ROOM; i++) {
      const r = store.joinRoom(code, `p${i}`, `P${i}`, 'swift', 0);
      expect(r.ok).toBe(true);
    }
    const overflow = store.joinRoom(code, 'p9', 'Overflow', 'swift', 0);
    expect(overflow.ok).toBe(false);
  });

  it('restricts config changes and startRace to host and handles returnToLobby', () => {
    const store = new MpStore(() => 0.2);
    const { room } = store.createRoom('h', 'Host', 'swift', 0);
    store.joinRoom(room.code, 'g', 'Guest', 'pip', 0);

    expect(store.updateConfig('g', { stage: 'alps' }).ok).toBe(false);
    const cfgOk = store.updateConfig('h', { stage: 'alps', reverse: true, damage: false });
    expect(cfgOk.ok).toBe(true);
    if (cfgOk.ok) {
      expect(cfgOk.room.config.stage).toBe('alps');
      expect(cfgOk.room.config.reverse).toBe(true);
      expect(cfgOk.room.config.damage).toBe(false);
    }

    expect(store.startRace('g').ok).toBe(false);
    const started = store.startRace('h', 1000);
    expect(started.ok).toBe(true);
    if (started.ok) {
      expect(started.room.status).toBe('racing');
      expect(started.startAt).toBe(3000);
    }

    // Cannot update config while racing
    expect(store.updateConfig('h', { stage: 'wales' }).ok).toBe(false);

    // Finish players
    store.recordFinish('h', 82.4, 0, false);
    const done = store.recordFinish('g', 85.1, 5, false);
    expect(done?.status).toBe('finished');

    // Return to lobby resets status and ready flags
    const lobby = store.returnToLobby('h');
    expect(lobby.ok).toBe(true);
    if (lobby.ok) {
      expect(lobby.room.status).toBe('lobby');
      expect(lobby.room.players.find((p) => p.id === 'g')?.ready).toBe(false);
    }
  });

  it('transfers host on leave, keeps disconnected players during grace period, and deletes empty rooms', () => {
    const store = new MpStore(() => 0.3);
    const { room } = store.createRoom('h', 'Host', 'swift', 0, undefined, 0);
    store.joinRoom(room.code, 'g', 'Guest', 'swift', 0, 0);

    const disc = store.disconnectPlayer('h', 1000);
    expect(disc?.room.players.find((p) => p.id === 'h')?.connected).toBe(false);
    // Still inside 25s grace period
    expect(store.sweepExpired(20_000)).toHaveLength(0);
    expect(store.getRoomSnapshot(room.code)?.players).toHaveLength(2);

    // Past 25s grace period -> host removed & host transferred to guest
    const swept = store.sweepExpired(27_000);
    expect(swept).toHaveLength(1);
    expect(swept[0].room?.hostId).toBe('g');

    // Leaving last player deletes the room
    const last = store.leaveRoom('g');
    expect(last?.room).toBeNull();
    expect(store.getRoomCount()).toBe(0);
  });

  it('tracks dirty car states for tick broadcasts', () => {
    const store = new MpStore(() => 0.4);
    store.createRoom('h', 'Host', 'swift', 0);
    expect(store.getDirtyCarRooms()).toHaveLength(0);
    const ok = store.updateCarState('h', {
      x: 10, y: 1, z: -5, qx: 0, qy: 0, qz: 0, qw: 1, speedKmh: 112, gear: 4, steer: 2, progress: 0.33, clock: 15,
    });
    expect(ok).toBe(true);
    const dirty = store.getDirtyCarRooms();
    expect(dirty).toHaveLength(1);
    expect(dirty[0].cars[0].speedKmh).toBe(112);
    expect(store.getDirtyCarRooms()).toHaveLength(0);
  });
});

describe('transmission default & multiplayer nav', () => {
  it('defaults transmission to automatic', () => {
    expect(GAME_DEFAULTS.transmission).toBe('auto');
    expect(loadGameSettings().transmission).toBe('auto');
  });

  it('parses and serializes multiplayer play URLs cleanly', () => {
    const p = new URLSearchParams('mode=multiplayer&mp=R7K2&stage=alps&dir=reverse&car=kaze&livery=2&cond=sunset&weather=rain&damage=0');
    expect(pageKind(p)).toBe('play');
    const parsed = parsePlay(p);
    expect(parsed).toEqual({
      mode: 'multiplayer',
      mp: 'R7K2',
      stage: 'alps',
      reverse: true,
      car: 'kaze',
      livery: 2,
      cond: 'sunset',
      weather: 'rain',
      damage: false,
    });
    expect(playQuery(parsed!)).toContain('mode=multiplayer');
    expect(playQuery(parsed!)).toContain('mp=R7K2');
    expect(playQuery(parsed!)).toContain('damage=0');
  });
});
