// A room of up to four players. One of them is the host: all others are linked to the host alone, who passes on what each
// has to say. Everybody works out their own car and tells the others where it is. How the links are made is peer.ts.
import { AT_ONCE, cleanName, shortBroken, shortKnock, MOST_MARKS, MOST_PLAYERS, packState, PROTOCOL, readWord, STATE_BYTES, unpackState, type CarState, type Knock, type Player, type Word } from './wire';
import type { Broken } from '../world/broken';
import type { WeatherKind } from '../world/weather';

/** A connection to one other browser. Text and bytes arrive at `onData`. */
export interface Link {
  send(data: string | ArrayBuffer): void;
  close(): void;
  onData: ((data: unknown) => void) | null;
  onClose: (() => void) | null;
}

export interface Me { name: string; car: string; livery: number }

/** Without a word for this long a player is gone (s). Hidden tabs still speak once a second. */
const SILENCE = 12;
/** The start waits this long for whoever is still loading (s), and then counts down. Who builds the stage may be silent
 * as long: on a slow computer that stops everything else. */
const PATIENCE = 75;
/** My own page stood still if it looks after the links later than this (s): what the others said meanwhile is still to be read. */
const SLEPT = 3;
/** More than this cannot lie about. */
const MOST_BROKEN = 4000;
export const COUNTDOWN = 4;

interface Guest { link: Link; player: Player | null; heard: number }

const marks = (id: number, to: number, list: Knock[]): string => JSON.stringify({ t: 'marks', id, to, list: list.map(shortKnock) });
const broke = (id: number, list: Broken[]): string => JSON.stringify({ t: 'broke', id, list: list.map(shortBroken) });

export class Session {
  /** My number; 0 is the host. -1 = the host has not answered yet. */
  me = -1;
  players: Player[] = [];
  racing = false;
  /** When the start is, on the host's clock (s). */
  startsAt: number | null = null;
  over = false;
  onRoom: (() => void) | null = null;
  onLaunch: (() => void) | null = null;
  onState: ((c: CarState) => void) | null = null;
  onKnock: ((id: number, k: Knock) => void) | null = null;
  onWhole: ((id: number) => void) | null = null;
  /** A car that was there before me: all its dents. */
  onMarks: ((id: number, list: Knock[]) => void) | null = null;
  /** The dents of my car, and who has heard of them. */
  private marks: Knock[] = [];
  private readonly knowing = new Set<number>();
  onBroke: ((b: Broken) => void) | null = null;
  /** All that lies about, for whoever comes later or is still loading. */
  readonly broken = new Map<string, Broken>();
  onWeather: ((w: WeatherKind) => void) | null = null;
  /** The room is gone, or never let me in. */
  onEnd: ((why: 'full' | 'version' | 'lost') => void) | null = null;

  private readonly guests = new Set<Guest>();
  private host: Link | null = null;
  private heard: number;
  /** Host's clock minus mine (s), from the quickest answer so far. */
  private ahead = 0;
  private quickest = Infinity;
  private launched: number | null = null;
  private looked: number;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(readonly hosting: boolean, private readonly mine: Me, public weather: WeatherKind, private readonly clock: () => number = () => (performance.timeOrigin + performance.now()) / 1000) {
    this.heard = this.looked = clock();
    this.mine = { ...mine, name: cleanName(mine.name) };
    if (hosting) {
      this.me = 0;
      this.players = [{ id: 0, ...this.mine, loaded: false }];
    }
  }

  /** The host's clock (s). */
  now(): number { return this.clock() + this.ahead; }

  /** How long a word takes to the host and back (s). */
  get delay(): number { return Number.isFinite(this.quickest) ? this.quickest : 0; }

  /** Keep the links alive and notice who is gone. Works in a hidden tab too. */
  keep(every = 1000): this {
    this.timer = setInterval(() => this.tick(), every);
    return this;
  }

  tick(): void {
    const now = this.clock(), slept = now - this.looked > SLEPT, most = (p?: Player | null) => this.racing && p && !p.loaded ? PATIENCE : SILENCE;
    this.looked = now;
    if (slept) { this.heard = now; for (const g of this.guests) g.heard = now; }
    if (this.hosting) {
      for (const g of [...this.guests]) if (now - g.heard > most(g.player)) { g.link.close(); this.drop(g); }
      if (this.launched !== null && this.startsAt === null && (this.players.every((p) => p.loaded) || now - this.launched > PATIENCE && this.players[0].loaded)) {
        this.startsAt = now + COUNTDOWN;
        this.tell({ t: 'go', at: this.startsAt });
      }
      return;
    }
    if (now - this.heard > most(this.players.find((p) => p.id === 0))) return this.end('lost');
    if (this.me < 0) this.greet(); // the host may not have been listening yet
    this.host?.send(JSON.stringify({ t: 'ping', at: now } satisfies Word));
  }

  // ---- host ----

  /** Somebody knocks at the door. */
  admit(link: Link): void {
    const guest: Guest = { link, player: null, heard: this.clock() };
    this.guests.add(guest);
    link.onClose = () => this.drop(guest);
    link.onData = (data) => this.fromGuest(guest, data);
  }

  private fromGuest(guest: Guest, data: unknown): void {
    guest.heard = this.clock();
    if (data instanceof ArrayBuffer) {
      if (!guest.player || data.byteLength !== STATE_BYTES) return;
      // whatever it says: it speaks for its own car only
      new DataView(data).setUint8(0, guest.player.id);
      const state = unpackState(data);
      if (!state) return;
      for (const g of this.guests) if (g !== guest && g.player) g.link.send(data);
      this.onState?.(state);
      return;
    }
    const w = readWord(data), say = (o: Word) => guest.link.send(JSON.stringify(o));
    if (!w) return;
    if (w.t === 'ping') return say({ t: 'pong', at: w.at, host: this.clock() });
    if (w.t === 'hello') {
      if (guest.player) return;
      const taken = this.players.map((p) => p.id), id = [1, 2, 3].find((i) => i < MOST_PLAYERS && !taken.includes(i));
      if (w.v !== PROTOCOL || id === undefined) {
        say({ t: 'no', why: w.v !== PROTOCOL ? 'version' : 'full' });
        this.guests.delete(guest);
        guest.link.onClose = null;
        setTimeout(() => guest.link.close(), 500);
        return;
      }
      let name = w.name;
      for (let n = 2; this.players.some((p) => p.name === name); n++) name = `${w.name.slice(0, 14)} ${n}`;
      guest.player = { id, name, car: w.car, livery: w.livery, loaded: false };
      this.players = [...this.players, guest.player].sort((a, b) => a.id - b.id);
      say({ t: 'welcome', you: id });
      this.announce();
      if (this.racing) say({ t: 'launch' });
      const all = [...this.broken.values()];
      for (let i = 0; i < all.length; i += AT_ONCE) guest.link.send(broke(0, all.slice(i, i + AT_ONCE)));
      if (this.startsAt !== null) say({ t: 'go', at: this.startsAt });
      return;
    }
    if (!guest.player) return;
    if (w.t === 'car' && !this.racing) { Object.assign(guest.player, { car: w.car, livery: w.livery }); this.announce(); }
    if (w.t === 'loaded') { guest.player.loaded = true; this.announce(); this.tick(); }
    if (w.t === 'knock') this.passOn(guest, { ...w, id: guest.player.id });
    if (w.t === 'broke') { this.tell(broke(guest.player.id, w.list), guest); this.note(w.list); }
    if (w.t === 'whole') this.passOn(guest, { ...w, id: guest.player.id });
    if (w.t === 'marks') this.deliver(marks(guest.player.id, w.to, w.list), guest.player.id, w.to, w.list);
  }

  /** The dents of `id` for `to` alone. */
  private deliver(line: string, id: number, to: number, list: Knock[]): void {
    if (to === 0) this.onMarks?.(id, list);
    for (const g of this.guests) if (g.player?.id === to) g.link.send(line);
  }

  /** Whoever is ready only now has missed what happened to my car. */
  private inform(): void {
    for (const id of this.knowing) if (!this.players.some((p) => p.id === id && p.loaded)) this.knowing.delete(id);
    for (const p of this.players) {
      if (!p.loaded || p.id === this.me || this.knowing.has(p.id)) continue;
      this.knowing.add(p.id);
      if (!this.marks.length || this.me < 0) continue;
      const line = marks(this.me, p.id, this.marks);
      if (this.host) this.host.send(line);
      else this.deliver(line, this.me, p.id, this.marks);
    }
  }

  private passOn(from: Guest, w: Word & { id: number }): void {
    this.tell(w, from);
    if (w.t === 'knock') this.onKnock?.(w.id, w.knock);
    if (w.t === 'whole') this.onWhole?.(w.id);
  }

  private drop(guest: Guest): void {
    if (!this.guests.delete(guest) || !guest.player) return;
    this.players = this.players.filter((p) => p !== guest.player);
    this.announce();
    this.tick();
  }

  private tell(w: Word | string, but?: Guest): void {
    const line = typeof w === 'string' ? w : JSON.stringify(w);
    for (const g of this.guests) if (g !== but && g.player) g.link.send(line);
  }

  private announce(): void {
    this.tell({ t: 'room', players: this.players, weather: this.weather, racing: this.racing });
    this.inform();
    this.onRoom?.();
  }

  setWeather(w: WeatherKind): void {
    if (!this.hosting || w === this.weather) return;
    this.weather = w;
    this.announce();
  }

  /** I have taken another car in the garage. */
  setCar(car: string, livery: number): void {
    if (this.racing || (car === this.mine.car && livery === this.mine.livery)) return;
    Object.assign(this.mine, { car, livery });
    if (!this.hosting) { this.say({ t: 'car', car, livery }); return; }
    Object.assign(this.players[0], { car, livery });
    this.announce();
  }

  /** The host sends everybody to the stage. */
  launch(): void {
    if (!this.hosting || this.racing) return;
    this.racing = true;
    this.launched = this.clock();
    this.announce();
    this.tell({ t: 'launch' });
    this.onLaunch?.();
  }

  // ---- guest ----

  join(host: Link): void {
    this.host = host;
    host.onClose = () => this.end('lost');
    host.onData = (data) => this.fromHost(data);
    this.tick();
  }

  private greet(): void { this.host?.send(JSON.stringify({ t: 'hello', v: PROTOCOL, ...this.mine } satisfies Word)); }

  private fromHost(data: unknown): void {
    const now = this.clock();
    this.heard = now;
    if (data instanceof ArrayBuffer) {
      const state = unpackState(data);
      if (state && state.id !== this.me) this.onState?.(state);
      return;
    }
    const w = readWord(data);
    switch (w?.t) {
      case 'no': return this.end(w.why);
      case 'welcome': this.me = w.you; return;
      case 'pong': {
        const trip = now - w.at;
        // old answers count less and less, so that a slow start or a drifting clock does not stay for ever
        this.quickest += .0005;
        if (trip >= 0 && trip < this.quickest) { this.quickest = trip; this.ahead = w.host + trip / 2 - now; }
        return;
      }
      case 'room':
        this.players = w.players;
        this.racing = w.racing;
        if (w.weather !== this.weather) { this.weather = w.weather; this.onWeather?.(w.weather); }
        this.inform();
        this.onRoom?.();
        return;
      case 'launch': this.onLaunch?.(); return;
      case 'go': this.startsAt = w.at; return;
      case 'knock': if (w.id !== this.me) this.onKnock?.(w.id, w.knock); return;
      case 'broke': this.note(w.list); return;
      case 'marks': if (w.to === this.me && w.id !== this.me) this.onMarks?.(w.id, w.list); return;
      case 'whole': if (w.id !== this.me) this.onWhole?.(w.id); return;
    }
  }

  // ---- everybody ----

  /** My stage is ready. */
  loaded(): void {
    if (!this.hosting) { this.say({ t: 'loaded' }); return; }
    this.players[0].loaded = true;
    this.announce();
    this.tick();
  }

  state(c: CarState): void {
    const bytes = packState({ ...c, id: Math.max(0, this.me) });
    if (this.host) this.host.send(bytes);
    else for (const g of this.guests) if (g.player) g.link.send(bytes);
  }

  knock(knock: Knock): void {
    this.marks = [...this.marks, knock].slice(-MOST_MARKS);
    this.say({ t: 'knock', id: Math.max(0, this.me), knock });
  }
  /** My car has knocked this over. */
  broke(b: Broken): void {
    const line = broke(Math.max(0, this.me), [b]);
    this.keepBroken(b);
    if (this.host) this.host.send(line);
    else this.tell(line);
  }

  private keepBroken(b: Broken): void {
    const k = `${b.what[0]}${Math.round(b.x * 10)},${Math.round(b.z * 10)}`;
    if (this.broken.size < MOST_BROKEN || this.broken.has(k)) this.broken.set(k, b);
  }

  private note(list: Broken[]): void { for (const b of list) { this.keepBroken(b); this.onBroke?.(b); } }

  whole(): void {
    this.marks = [];
    this.say({ t: 'whole', id: Math.max(0, this.me) });
  }

  private say(w: Word): void {
    if (this.host) this.host.send(JSON.stringify(w));
    else this.tell(w);
  }

  private end(why: 'full' | 'version' | 'lost'): void {
    if (this.over) return;
    this.leave();
    this.onEnd?.(why);
  }

  leave(): void {
    this.over = true;
    if (this.timer) clearInterval(this.timer);
    for (const g of this.guests) { g.link.onClose = null; g.link.close(); }
    this.guests.clear();
    if (this.host) { this.host.onClose = null; this.host.close(); this.host = null; }
    this.players = this.players.filter((p) => p.id === this.me);
  }
}

