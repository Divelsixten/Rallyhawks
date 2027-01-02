// The broker only introduces the players. What happens to it later must not touch a room that stands.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (x?: unknown) => void;
const made = vi.hoisted(() => ({ answers: true, peers: [] as { destroyed: boolean; disconnected: boolean; again: number; emit(name: string, x?: unknown): void }[] }));
vi.mock('peerjs', () => ({
  Peer: class {
    destroyed = false;
    disconnected = false;
    again = 0;
    private readonly heard: [string, Listener, boolean][] = [];
    constructor() { made.peers.push(this); if (made.answers) setTimeout(() => this.emit('open')); }
    on(n: string, f: Listener) { this.heard.push([n, f, false]); return this; }
    once(n: string, f: Listener) { this.heard.push([n, f, true]); return this; }
    off(n: string, f: Listener) { const i = this.heard.findIndex((h) => h[0] === n && h[1] === f); if (i >= 0) this.heard.splice(i, 1); return this; }
    emit(n: string, x?: unknown) {
      const now = this.heard.filter((h) => h[0] === n);
      if (n === 'error' && !now.length) throw new Error('nobody hears the error');
      for (const h of now) { if (h[2]) this.heard.splice(this.heard.indexOf(h), 1); h[1](x); }
    }
    reconnect() { this.again++; }
    destroy() { this.destroyed = true; }
  },
}));
const { openRoom } = await import('../src/net/peer');

describe('the broker', () => {
  beforeEach(() => { made.peers.length = 0; made.answers = true; });

  it('may be lost without ending the room, and is looked for again', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const opening = openRoom({ name: 'Mia', car: 'vaz2108', livery: 0 }, 'clear');
      await vi.waitFor(() => expect(made.peers.length).toBe(1));
      await vi.advanceTimersByTimeAsync(10);
      const room = await opening, [peer] = made.peers;
      peer.emit('error', { type: 'network' });
      peer.disconnected = true;
      peer.emit('disconnected');
      await vi.advanceTimersByTimeAsync(3500);
      expect([peer.destroyed, room.session.over, peer.again]).toEqual([false, false, 1]);
      room.leave();
      expect(peer.destroyed).toBe(true);
    } finally { vi.useRealTimers(); warn.mockRestore(); }
  });

  it('ends the attempt if it cannot be reached at all', async () => {
    made.answers = false;
    const opening = openRoom({ name: 'Mia', car: 'vaz2108', livery: 0 }, 'clear').catch((e) => e);
    await vi.waitFor(() => expect(made.peers.length).toBe(1));
    made.peers[0].emit('error', { type: 'network' });
    expect((await opening).why).toBe('broker');
    expect(made.peers[0].destroyed).toBe(true);
  });
});
