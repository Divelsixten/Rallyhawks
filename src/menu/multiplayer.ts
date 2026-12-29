// Multiplayer browser and live room lobby screen (left-side panel over the live 3D diorama).
import { loadDriverName, saveDriverName } from '../settings';
import type { MpClient } from '../net/mpClient';
import {
  MAX_PLAYERS_PER_ROOM,
  VALID_CONDITIONS,
  VALID_WEATHERS,
  normalizeRoomCode,
  type RoomSnapshot,
} from '../net/protocol';
import { CAR_IDS, type MenuData } from './data';
import { el, esc, label, panel, type Screen } from './ui';

export interface MultiplayerHooks {
  client: MpClient;
  data: MenuData;
  getPick(): { car: string; livery: number; stage: string; reverse: boolean; cond: string; weather: string };
  setCar(car: string, livery: number): void;
  previewStage(stage: string, cond: string, weather: string): void;
  onBack(): void;
  onRebuild(): void;
}

function stageLabel(data: MenuData, id: string): string {
  return data.menu.stages.find((s) => s.id === id)?.name ?? id;
}

function carLabel(data: MenuData, id: string): string {
  return data.cars.find((c) => c.id === id)?.name ?? id;
}

export function multiplayerScreen(hooks: MultiplayerHooks): Screen {
  const { client } = hooks;
  const p = panel('mp-panel', [28, 34], 0.94);

  const head = el('div', 'mp-head', p);
  const titleWrap = el('div', '', head);
  label(titleWrap, 'ONLINE RALLY', 12, 600, true, 'eyebrow');
  label(titleWrap, client.room ? `Lobby · ${client.room.code}` : 'Multiplayer', 32, 700, false, 'display-title');

  // Real WebSocket connection status (never decorative)
  const conn = el('div', `mp-conn${client.connected ? ' ok' : ''}`, head);
  const connLabel = client.connected
    ? (client.pingMs > 0 ? `Connected · ${client.pingMs} ms` : 'Connected')
    : 'Connecting…';
  conn.textContent = connLabel;

  const errorBox = el('div', 'mp-error', p);
  if (client.lastError) {
    errorBox.textContent = client.lastError;
    errorBox.style.display = '';
  } else {
    errorBox.style.display = 'none';
  }

  if (!client.room) {
    buildBrowser(p, hooks);
  } else {
    buildLobby(p, hooks, client.room);
  }

  return {
    el: p,
    rows: [],
    onBack: () => {
      if (client.room) {
        client.leaveRoom();
        hooks.onRebuild();
      } else {
        hooks.onBack();
      }
    },
  };
}

function buildBrowser(parent: HTMLElement, hooks: MultiplayerHooks): void {
  const { client, data } = hooks;
  const driverName = loadDriverName();

  // Driver name row
  const profile = el('div', 'mp-field', parent);
  const nameLbl = el('label', 'mp-label-sm', profile, 'Driver name');
  nameLbl.htmlFor = 'mp-driver-name';
  const nameInput = el('input', 'mp-input', profile);
  nameInput.id = 'mp-driver-name';
  nameInput.type = 'text';
  nameInput.maxLength = 18;
  nameInput.value = driverName;
  nameInput.placeholder = 'Your driver name';
  nameInput.addEventListener('change', () => {
    const clean = saveDriverName(nameInput.value);
    nameInput.value = clean;
  });

  // Primary create / join controls
  const actions = el('div', 'mp-actions-row', parent);
  const createBtn = el('button', 'mp-btn primary', actions, 'Create Room');
  createBtn.type = 'button';
  createBtn.addEventListener('click', () => {
    const name = saveDriverName(nameInput.value);
    const pick = hooks.getPick();
    const cond = pick.cond === 'stage' ? 'afternoon' : pick.cond;
    const weather = pick.weather === 'stage' ? 'clear' : pick.weather;
    client.createRoom(name, pick.car, pick.livery, {
      stage: pick.stage,
      reverse: pick.reverse,
      condition: cond,
      weather,
      damage: true,
    });
  });

  const joinWrap = el('div', 'mp-join-inline', actions);
  const codeInput = el('input', 'mp-input code', joinWrap);
  codeInput.type = 'text';
  codeInput.maxLength = 4;
  codeInput.placeholder = 'CODE';
  codeInput.setAttribute('aria-label', 'Room code');
  codeInput.addEventListener('input', () => {
    codeInput.value = normalizeRoomCode(codeInput.value);
  });
  const joinBtn = el('button', 'mp-btn', joinWrap, 'Join');
  joinBtn.type = 'button';
  const doJoin = () => {
    const code = normalizeRoomCode(codeInput.value);
    if (code.length < 4) return;
    const name = saveDriverName(nameInput.value);
    const pick = hooks.getPick();
    client.joinRoom(code, name, pick.car, pick.livery);
  };
  joinBtn.addEventListener('click', doJoin);
  codeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doJoin();
  });

  // Public open rooms list
  const listHead = el('div', 'mp-section-head', parent);
  el('span', '', listHead, 'OPEN ROOMS');
  const refreshBtn = el('button', 'mp-link-btn', listHead, 'Refresh');
  refreshBtn.type = 'button';
  refreshBtn.addEventListener('click', () => client.refreshRooms());

  const list = el('div', 'mp-room-list', parent);
  if (!client.rooms.length) {
    el('div', 'mp-empty', list, 'No active rooms yet. Create one to start a race.');
  } else {
    for (const r of client.rooms) {
      const row = el('div', 'mp-room-row', list);
      const info = el('div', 'mp-room-info', row);
      el('div', 'mp-room-code', info, r.code);
      const meta = el('div', 'mp-room-meta', info);
      meta.innerHTML = `<strong>${esc(r.hostName)}</strong> · ${esc(stageLabel(data, r.stage))}${r.reverse ? ' (rev)' : ''} · ${esc(r.weather)}`;
      const right = el('div', 'mp-room-right', row);
      el('span', 'mp-room-count', right, `${r.playerCount}/${r.maxPlayers}`);
      const status = el('span', `mp-room-status${r.status === 'racing' ? ' live' : ''}`, right, r.status === 'racing' ? 'Racing' : 'Lobby');
      status.setAttribute('aria-label', `Status: ${r.status}`);
      const btn = el('button', 'mp-btn small', right, 'Join');
      btn.type = 'button';
      btn.disabled = r.playerCount >= r.maxPlayers;
      btn.addEventListener('click', () => {
        const name = saveDriverName(nameInput.value);
        const pick = hooks.getPick();
        client.joinRoom(r.code, name, pick.car, pick.livery);
      });
    }
  }

  const foot = el('div', 'mp-foot', parent);
  const backBtn = el('button', 'mp-btn ghost', foot, 'Back to Menu');
  backBtn.type = 'button';
  backBtn.addEventListener('click', hooks.onBack);
}

function buildLobby(parent: HTMLElement, hooks: MultiplayerHooks, room: RoomSnapshot): void {
  const { client, data } = hooks;
  const isHost = client.isHost;
  const me = client.myPlayer;

  // Code + invite bar
  const codeBar = el('div', 'mp-code-bar', parent);
  const codeBox = el('div', '', codeBar);
  el('span', 'mp-label-sm', codeBox, 'ROOM CODE');
  el('div', 'mp-big-code', codeBox, room.code);
  const inviteBtn = el('button', 'mp-btn small', codeBar, 'Copy Invite Link');
  inviteBtn.type = 'button';
  inviteBtn.addEventListener('click', () => {
    const url = `${location.origin}${location.pathname}?mp=${room.code}`;
    void navigator.clipboard?.writeText(url).then(() => {
      inviteBtn.textContent = 'Copied!';
      setTimeout(() => (inviteBtn.textContent = 'Copy Invite Link'), 1800);
    }).catch(() => {
      inviteBtn.textContent = `?mp=${room.code}`;
    });
  });

  // Player roster
  const rosterHead = el('div', 'mp-section-head', parent);
  el('span', '', rosterHead, `DRIVERS (${room.players.length}/${MAX_PLAYERS_PER_ROOM})`);
  el('span', 'mp-muted', rosterHead, room.status === 'racing' ? 'Race in progress' : 'Waiting in lobby');

  const roster = el('div', 'mp-roster', parent);
  for (const pl of room.players) {
    const isMe = pl.id === client.session.playerId;
    const isP_Host = pl.id === room.hostId;
    const row = el('div', `mp-player-row${isMe ? ' me' : ''}${!pl.connected ? ' off' : ''}`, roster);
    const left = el('div', 'mp-player-left', row);
    const swatch = el('span', 'mp-color-bar', left);
    swatch.style.background = pl.color;
    const text = el('div', '', left);
    const nm = el('div', 'mp-player-name', text);
    nm.textContent = pl.name;
    if (isP_Host) el('span', 'mp-tag-inline', nm, 'HOST');
    if (isMe) el('span', 'mp-tag-inline self', nm, 'YOU');
    el('div', 'mp-player-car', text, `${carLabel(data, pl.car)}${!pl.connected ? ' · reconnecting' : ''}`);
    const right = el('div', 'mp-player-right', row);
    if (pl.pingMs > 0) el('span', 'mp-ping', right, `${pl.pingMs} ms`);
    const rdy = el('span', `mp-ready${pl.ready || isP_Host ? ' yes' : ''}`, right, isP_Host ? 'Host' : pl.ready ? 'Ready' : 'Not ready');
    rdy.setAttribute('aria-label', rdy.textContent || '');
  }

  // Host stage config (editable for host, read-only summary for guests)
  const cfgHead = el('div', 'mp-section-head', parent);
  el('span', '', cfgHead, 'STAGE SETTINGS');
  if (!isHost) el('span', 'mp-muted', cfgHead, 'Controlled by host');

  const cfgGrid = el('div', 'mp-cfg-grid', parent);
  const addSelect = (lbl: string, options: { value: string; label: string }[], value: string, onChange: (v: string) => void) => {
    const f = el('div', 'mp-field compact', cfgGrid);
    el('label', 'mp-label-sm', f, lbl);
    if (isHost) {
      const sel = el('select', 'mp-select', f);
      for (const o of options) {
        const opt = el('option', '', sel, o.label);
        opt.value = o.value;
        if (o.value === value) opt.selected = true;
      }
      sel.addEventListener('change', () => onChange(sel.value));
    } else {
      const match = options.find((o) => o.value === value);
      el('div', 'mp-static-val', f, match?.label ?? value);
    }
  };

  addSelect(
    'Stage',
    data.menu.stages.map((s) => ({ value: s.id, label: `${s.name} (${s.location})` })),
    room.config.stage,
    (stage) => {
      client.updateConfig({ stage });
      hooks.previewStage(stage, room.config.condition, room.config.weather);
    },
  );
  addSelect(
    'Direction',
    [{ value: 'fwd', label: 'Forward' }, { value: 'rev', label: 'Reverse' }],
    room.config.reverse ? 'rev' : 'fwd',
    (v) => client.updateConfig({ reverse: v === 'rev' }),
  );
  addSelect(
    'Time',
    VALID_CONDITIONS.map((c) => ({ value: c, label: c[0].toUpperCase() + c.slice(1) })),
    room.config.condition,
    (condition) => {
      client.updateConfig({ condition });
      hooks.previewStage(room.config.stage, condition, room.config.weather);
    },
  );
  addSelect(
    'Weather',
    VALID_WEATHERS.map((w) => ({ value: w, label: w[0].toUpperCase() + w.slice(1) })),
    room.config.weather,
    (weather) => {
      client.updateConfig({ weather });
      hooks.previewStage(room.config.stage, room.config.condition, weather);
    },
  );
  addSelect(
    'Damage',
    [{ value: 'on', label: 'On' }, { value: 'off', label: 'Off' }],
    room.config.damage ? 'on' : 'off',
    (v) => client.updateConfig({ damage: v === 'on' }),
  );

  // Your car & livery selector
  const carHead = el('div', 'mp-section-head', parent);
  el('span', '', carHead, 'YOUR CAR');
  const carGrid = el('div', 'mp-cfg-grid two', parent);
  const myCarId = me?.car ?? hooks.getPick().car;
  const myCarInfo = data.cars.find((c) => c.id === myCarId) ?? data.cars[0];
  const myLivery = Math.min(me?.livery ?? hooks.getPick().livery, Math.max(0, (myCarInfo?.liveries.length ?? 1) - 1));

  const carField = el('div', 'mp-field compact', carGrid);
  el('label', 'mp-label-sm', carField, 'Vehicle');
  const carSel = el('select', 'mp-select', carField);
  for (const id of CAR_IDS) {
    const info = data.cars.find((c) => c.id === id);
    const opt = el('option', '', carSel, info?.name ?? id);
    opt.value = id;
    if (id === myCarId) opt.selected = true;
  }
  carSel.addEventListener('change', () => {
    hooks.setCar(carSel.value, 0);
    client.updatePlayer({ car: carSel.value, livery: 0 });
  });

  const livField = el('div', 'mp-field compact', carGrid);
  el('label', 'mp-label-sm', livField, 'Livery');
  const livSel = el('select', 'mp-select', livField);
  (myCarInfo?.liveries ?? []).forEach((lv, i) => {
    const opt = el('option', '', livSel, lv.name);
    opt.value = String(i);
    if (i === myLivery) opt.selected = true;
  });
  livSel.addEventListener('change', () => {
    const idx = Number(livSel.value) || 0;
    hooks.setCar(myCarId, idx);
    client.updatePlayer({ livery: idx });
  });

  // Bottom action buttons
  const foot = el('div', 'mp-foot split', parent);
  const leaveBtn = el('button', 'mp-btn ghost', foot, 'Leave Room');
  leaveBtn.type = 'button';
  leaveBtn.addEventListener('click', () => {
    client.leaveRoom();
    hooks.onRebuild();
  });

  if (isHost) {
    const startBtn = el('button', 'mp-btn primary', foot, room.status === 'racing' ? 'Restart Race' : 'Start Race');
    startBtn.type = 'button';
    startBtn.addEventListener('click', () => client.startRace());
  } else {
    const readyBtn = el('button', `mp-btn ${me?.ready ? 'success' : 'primary'}`, foot, me?.ready ? 'Ready ✓' : 'Set Ready');
    readyBtn.type = 'button';
    readyBtn.addEventListener('click', () => client.updatePlayer({ ready: !me?.ready }));
  }
}
