// How two browsers find each other. The page has no server of its own: PeerJS' public one (or that of `?broker=host:port`)
// only introduces them under the room's code; after that they talk directly (WebRTC), and everybody in a room can see the
// others' network address. Loaded only when somebody opens or joins a room.
import type { DataConnection, Peer as PeerType, PeerOptions } from 'peerjs';
import type { WeatherKind } from '../world/weather';
import { Session, type Link, type Me } from './session';

/** No letters that are mistaken for others. */
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', LONG = 5, PREFIX = 'rallyhawks-v1-';
/** Longest wait for an answer (ms). */
const WAIT = 15000;

export type Trouble = 'broker' | 'nobody' | 'blocked' | 'stale';
export class NetError extends Error {
  constructor(readonly why: Trouble) { super(why); }
}

export const cleanCode = (s: string): string => [...s.toUpperCase()].filter((c) => LETTERS.includes(c)).join('').slice(0, LONG);
export const codeComplete = (s: string): boolean => cleanCode(s).length === LONG;
export function newCode(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return [...random(LONG)].map((b) => LETTERS[b % LETTERS.length]).join('');
}

function options(): PeerOptions {
  const own = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('broker');
  if (!own) return { debug: 0 };
  const [host, port] = own.split(':');
  return { host, port: Number(port) || 443, path: '/', secure: !port, debug: 0 };
}

async function open(id?: string): Promise<PeerType> {
  // after a deploy the file that an open page asks for is gone
  const { Peer } = await import('peerjs').catch(() => { throw new NetError('stale'); });
  const peer = id ? new Peer(id, options()) : new Peer(options());
  return new Promise((done, fail) => {
    const late = setTimeout(() => { peer.destroy(); fail(new NetError('broker')); }, WAIT);
    const failed = (e: { type: string }) => { clearTimeout(late); peer.destroy(); fail(e.type === 'unavailable-id' ? e : new NetError(e.type === 'browser-incompatible' ? 'blocked' : 'broker')); };
    peer.on('error', failed);
    peer.once('open', () => {
      clearTimeout(late);
      // from here on the cars talk directly: that the broker is lost must not end the room
      peer.off('error', failed);
      peer.on('error', (e) => console.warn('broker', e.type));
      done(peer);
    });
  });
}

/** One link of two channels: words must all arrive and in order, states only if they are quick. */
class PeerLink implements Link {
  onData: ((data: unknown) => void) | null = null;
  onClose: (() => void) | null = null;
  private closed = false;
  constructor(private readonly words: DataConnection, private readonly states: DataConnection) {
    for (const c of [words, states]) {
      c.on('data', (d) => this.onData?.(ArrayBuffer.isView(d) ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d));
      c.on('close', () => this.gone());
      c.on('error', () => this.gone());
    }
  }
  send(data: string | ArrayBuffer): void {
    if (this.closed) return;
    const c = typeof data === 'string' ? this.words : this.states;
    // a state that would have to queue is old by the time it leaves
    if (!c.open || (c === this.states && (c.dataChannel?.bufferedAmount ?? 0) > 2048)) return;
    void c.send(data);
  }
  close(): void {
    this.closed = true;
    this.words.close();
    this.states.close();
  }
  private gone(): void {
    if (this.closed) return;
    this.close();
    this.onClose?.();
  }
}

export interface Room { code: string; session: Session; leave(): void }

export async function openRoom(me: Me, weather: WeatherKind): Promise<Room> {
  for (let tries = 0; ; tries++) {
    const code = newCode();
    let peer: PeerType;
    try { peer = await open(PREFIX + code); } catch (e) {
      if (e instanceof NetError || tries > 3) throw e instanceof NetError ? e : new NetError('broker');
      continue; // the code is taken
    }
    const session = new Session(true, me, weather).keep(), half = new Map<string, DataConnection>();
    peer.on('connection', (c) => c.on('open', () => {
      // the two channels of one guest arrive one after the other
      const other = half.get(c.peer);
      if (!other || other.label === c.label) { half.set(c.peer, c); return; }
      half.delete(c.peer);
      session.admit(c.label === 'words' ? new PeerLink(c, other) : new PeerLink(other, c));
    }));
    // without the broker nobody new finds the room, but those who are in it stay
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => { if (!peer.destroyed && peer.disconnected && !session.over) peer.reconnect(); }, 3000); });
    return { code, session, leave: () => { session.leave(); peer.destroy(); } };
  }
}

export async function joinRoom(code: string, me: Me): Promise<Room> {
  const peer = await open(), id = PREFIX + cleanCode(code);
  const channel = (label: string, reliable: boolean) => new Promise<DataConnection>((done, fail) => {
    const c = peer.connect(id, { label, reliable, serialization: 'raw' });
    c.once('open', () => done(c));
    c.once('error', () => fail(new NetError('blocked')));
  });
  const session = new Session(false, me, 'clear');
  try {
    const link = await new Promise<Link>((done, fail) => {
      const late = setTimeout(() => fail(new NetError('blocked')), WAIT);
      peer.on('error', (e) => { clearTimeout(late); fail(new NetError(e.type === 'peer-unavailable' ? 'nobody' : 'blocked')); });
      Promise.all([channel('words', true), channel('states', false)]).then(([a, b]) => { clearTimeout(late); done(new PeerLink(a, b)); }, fail);
    });
    session.keep().join(link);
  } catch (e) {
    peer.destroy();
    throw e;
  }
  return { code: cleanCode(code), session, leave: () => { session.leave(); peer.destroy(); } };
}
