// Full-stack entry point: Express + WebSocket multiplayer server + Vite middleware (dev) / dist (prod).
// Runs HTTP and WebSockets together on port 3000 (0.0.0.0).
import express from 'express';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { WebSocketServer, WebSocket } from 'ws';
import { MpStore } from './src/server/mpStore';
import {
  TICK_INTERVAL_MS,
  type ClientMessage,
  type RoomSnapshot,
  type ServerMessage,
} from './src/net/protocol';

const PORT = Number(process.env.PORT ?? 3000);
const HOST = '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

interface ClientConn {
  ws: WebSocket;
  playerId: string;
  alive: boolean;
}

const store = new MpStore();
const conns = new Map<WebSocket, ClientConn>();
const playerSocket = new Map<string, WebSocket>();

function send(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcastRoom(code: string, msg: ServerMessage): void {
  const room = store.getRoomSnapshot(code);
  if (!room) return;
  for (const p of room.players) {
    const ws = playerSocket.get(p.id);
    if (ws) send(ws, msg);
  }
}

function broadcastRoomsList(): void {
  const msg: ServerMessage = { type: 'rooms_list', rooms: store.listRooms() };
  for (const c of conns.values()) {
    if (!store.getRoomCodeOf(c.playerId)) send(c.ws, msg);
  }
}

function emitRoomState(room: RoomSnapshot): void {
  broadcastRoom(room.code, { type: 'room_state', room });
}

function handleMessage(conn: ClientConn, raw: string): void {
  let msg: ClientMessage;
  try {
    msg = JSON.parse(raw) as ClientMessage;
  } catch {
    send(conn.ws, { type: 'error', message: 'Invalid message format.' });
    return;
  }
  if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') return;

  switch (msg.type) {
    case 'ping': {
      send(conn.ws, { type: 'pong', t: Number(msg.t) || 0, serverTime: Date.now() });
      break;
    }

    case 'list_rooms': {
      send(conn.ws, { type: 'rooms_list', rooms: store.listRooms() });
      break;
    }

    case 'create_room': {
      const pid = typeof msg.playerId === 'string' && msg.playerId.length >= 4 ? msg.playerId.slice(0, 64) : conn.playerId;
      rebindPlayerId(conn, pid);
      const res = store.createRoom(conn.playerId, msg.name, msg.car, msg.livery, msg.config);
      emitRoomState(res.room);
      broadcastRoomsList();
      break;
    }

    case 'join_room': {
      const pid = typeof msg.playerId === 'string' && msg.playerId.length >= 4 ? msg.playerId.slice(0, 64) : conn.playerId;
      rebindPlayerId(conn, pid);
      const res = store.joinRoom(msg.code, conn.playerId, msg.name, msg.car, msg.livery);
      if (!res.ok) {
        send(conn.ws, { type: 'error', message: res.error });
        return;
      }
      emitRoomState(res.room);
      broadcastRoomsList();
      break;
    }

    case 'leave_room': {
      const res = store.leaveRoom(conn.playerId);
      send(conn.ws, { type: 'room_left' });
      if (res?.room) emitRoomState(res.room);
      broadcastRoomsList();
      break;
    }

    case 'update_player': {
      const room = store.updatePlayer(conn.playerId, {
        name: msg.name,
        car: msg.car,
        livery: msg.livery,
        ready: msg.ready,
      });
      if (room) emitRoomState(room);
      break;
    }

    case 'update_config': {
      const res = store.updateConfig(conn.playerId, msg.config);
      if (!res.ok) {
        send(conn.ws, { type: 'error', message: res.error });
        return;
      }
      emitRoomState(res.room);
      broadcastRoomsList();
      break;
    }

    case 'start_race': {
      const res = store.startRace(conn.playerId);
      if (!res.ok) {
        send(conn.ws, { type: 'error', message: res.error });
        return;
      }
      broadcastRoom(res.room.code, { type: 'race_start', room: res.room, startAt: res.startAt });
      broadcastRoomsList();
      break;
    }

    case 'return_to_lobby': {
      const res = store.returnToLobby(conn.playerId);
      if (!res.ok) {
        send(conn.ws, { type: 'error', message: res.error });
        return;
      }
      emitRoomState(res.room);
      broadcastRoomsList();
      break;
    }

    case 'car_state': {
      store.updateCarState(conn.playerId, msg.state);
      break;
    }

    case 'race_finish': {
      const room = store.recordFinish(conn.playerId, msg.total, msg.penalties, msg.dnf);
      if (room) emitRoomState(room);
      break;
    }
  }
}

function rebindPlayerId(conn: ClientConn, nextId: string): void {
  if (conn.playerId === nextId) return;
  if (playerSocket.get(conn.playerId) === conn.ws) {
    playerSocket.delete(conn.playerId);
  }
  conn.playerId = nextId;
  playerSocket.set(nextId, conn.ws);
}

async function start() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, rooms: store.getRoomCount(), clients: conns.size });
  });

  app.get('/api/rooms', (_req, res) => {
    res.json({ rooms: store.listRooms() });
  });

  const server = createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    const conn: ClientConn = { ws, playerId: randomUUID(), alive: true };
    conns.set(ws, conn);
    playerSocket.set(conn.playerId, ws);
    send(ws, { type: 'welcome', playerId: conn.playerId, serverTime: Date.now() });

    ws.on('pong', () => {
      conn.alive = true;
    });

    ws.on('message', (data) => {
      handleMessage(conn, data.toString());
    });

    ws.on('close', () => {
      conns.delete(ws);
      if (playerSocket.get(conn.playerId) === ws) {
        playerSocket.delete(conn.playerId);
      }
      const res = store.disconnectPlayer(conn.playerId);
      if (res) {
        emitRoomState(res.room);
        broadcastRoomsList();
      }
    });

    ws.on('error', () => {
      // handled by close
    });
  });

  // Broadcast live car states at ~20 Hz for active rooms
  const tickTimer = setInterval(() => {
    const now = Date.now();
    for (const batch of store.getDirtyCarRooms()) {
      broadcastRoom(batch.code, { type: 'cars_tick', cars: batch.cars, serverTime: now });
    }
  }, TICK_INTERVAL_MS);

  // Heartbeat & expired disconnected-player sweep
  const sweepTimer = setInterval(() => {
    for (const c of conns.values()) {
      if (!c.alive) {
        c.ws.terminate();
        continue;
      }
      c.alive = false;
      c.ws.ping();
    }
    const swept = store.sweepExpired();
    if (swept.length) {
      for (const s of swept) if (s.room) emitRoomState(s.room);
      broadcastRoomsList();
    }
  }, 5_000);

  if (IS_PROD && existsSync(resolve('dist/index.html'))) {
    const distDir = resolve('dist');
    app.use((req, res, next) => {
      if (req.path.endsWith('.glb.gz')) {
        res.setHeader('Content-Type', 'application/gzip');
      }
      next();
    });
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(resolve(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, allowedHosts: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, HOST, () => {
    console.log(`backroad rally listening on http://${HOST}:${PORT} (${IS_PROD ? 'production' : 'development'})`);
  });

  const shutdown = () => {
    clearInterval(tickTimer);
    clearInterval(sweepTimer);
    wss.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

void start();
