// A race against others: their cars in my world, mine in theirs, the common start and who is where. What is said and how
// it travels is session.ts and peer.ts.
import type RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three/webgpu';
import { farVoice, makeVoice } from '../audio/madeEngine';
import type { AudioSystem, Loop } from '../audio/system';
import type { CarData } from '../data';
import type { CircuitClock } from '../game/circuit';
import { fmtTime } from '../hud/playgroundHud';
import { loadCarTuning } from '../sim/tuning';
import { centreOf, hullOf, inertiaOf, type Vehicle } from '../sim/vehicle';
import type { Road } from '../sim/road';
import type { Soils } from '../world/soil';
import { Ruts, shareWorld, type Things } from './common';
import { OtherCar } from './otherCar';
import type { Room } from './peer';
import { groundOnly, Rival } from './rival';
import { stateOf } from './state';
import { RATE, type CarState, type Knock, type Player } from './wire';

/** Places on the grid: metres behind the first one, and metres to the side. */
const GRID = [[0, -1.9], [5, 1.9], [11, -1.9], [16, 1.9]] as const;
/** A name is shown between these distances (m). */
const TAG = [3, 260], ENGINE = 'A_Engine_Pip_4000', AT = 4000;
const LOST = 'Verbindung zum Raum verloren. Du fährst allein weiter.';
const SIGNS: Record<string, string> = { wait: 'Warte auf die anderen …', go: 'LOS!' };

/** Where number `id` stands at the start: behind one another, left and right in turns. */
export function gridPlace(road: Road, s0: number, id: number): { position: THREE.Vector3; yawDeg: number } {
  const [back, side] = GRID[Math.min(Math.max(id, 0), GRID.length - 1)], pose = road.pose(((s0 - back) % road.length + road.length) % road.length, 1, side, .35);
  return { position: pose.position, yawDeg: pose.yawDeg };
}

/** The order on the road: whole laps first, then the way on this one. */
export const ranking = <T extends { lap: number; s: number }>(all: readonly T[]): T[] => [...all].sort((a, b) => b.lap - a.lap || b.s - a.s);

interface Foe { player: Player; rival: Rival; ruts: Ruts; look: OtherCar | null; tag: HTMLDivElement; voice: { loop: Loop; pan: StereoPannerNode | null } | null; gone: boolean }

export interface FieldParts {
  room: Room; rapier: typeof RAPIER; world: RAPIER.World; vehicle: Vehicle; scene: THREE.Scene;
  cars: Record<string, CarData>; tuning: Record<string, unknown>; road: Road; ground: (x: number, z: number) => number;
  soils: Soils; things: Things;
}

export class Field {
  /** The race has been started. */
  off = false;
  private readonly foes = new Map<number, Foe>();
  private readonly panel = document.createElement('div');
  private readonly table = document.createElement('ol');
  private readonly sign = document.createElement('div');
  private readonly note = document.createElement('div');
  private audio: AudioSystem | null = null;
  private jumps = 0;
  private sinceSent = 0;
  private sinceTable = 1;
  private shownCount = '';
  private clock: CircuitClock | null = null;
  private lights = false;
  private along = 0;
  private readonly p = new THREE.Vector3();

  constructor(private readonly o: FieldParts) {
    const { session } = o.room;
    groundOnly(o.world);
    this.panel.id = 'mp-hud';
    this.sign.className = 'mp-sign';
    this.note.className = 'mp-note';
    this.table.className = 'mp-table';
    this.sign.setAttribute('role', 'status');
    this.panel.append(this.table, this.sign, this.note);
    document.body.append(this.panel);
    session.onState = (c) => this.hear(c);
    session.onKnock = (id, k) => this.foes.get(id)?.look?.knock(k);
    // what it got while I was loading is among them
    session.onMarks = (id, list) => { const look = this.foes.get(id)?.look; look?.repair(); for (const k of list) look?.knock(k); };
    session.onWhole = (id) => this.foes.get(id)?.look?.repair();
    shareWorld(session, o.things);
    session.onRoom = () => void this.meet();
    session.onEnd = () => {
      for (const id of [...this.foes.keys()]) this.drop(id);
      this.table.replaceChildren(); // nobody is left to be ahead of
      this.say(LOST);
    };
    // a hidden tab draws nothing, and its car stands: the others are told once a second
    setInterval(() => { if (document.hidden && this.clock) this.send(true); }, 1000);
    if (session.over) this.say(LOST);
  }

  get held(): boolean { const { session } = this.o.room; return !this.off && !session.over; }
  get id(): number { return Math.max(0, this.o.room.session.me); }

  /** Bring in whoever has come, take out whoever has gone. Done when all models are there. */
  async meet(): Promise<void> {
    const { session } = this.o.room, here = new Set(session.players.map((p) => p.id));
    for (const id of [...this.foes.keys()]) if (!here.has(id)) { const { name } = this.foes.get(id)!.player; this.drop(id); this.say(`${name} hat das Rennen verlassen.`); }
    await Promise.all(session.players.filter((p) => p.id !== session.me && !this.foes.has(p.id)).map((p) => this.add(p)));
  }

  private async add(player: Player): Promise<void> {
    const { o } = this, id = Object.hasOwn(o.cars, player.car) ? player.car : Object.keys(o.cars)[0], car = o.cars[id], t = loadCarTuning(o.tuning, car as unknown as Record<string, unknown>, id);
    const tag = document.createElement('div');
    tag.className = 'mp-tag';
    tag.textContent = player.name;
    tag.hidden = true;
    this.panel.append(tag);
    const wheels = (['fl', 'fr', 'rl', 'rr'] as const).map((k) => { const [x, z] = car.wheel_pos_cm[k]; return [x / 100, 0, z / 100] as const; });
    const foe: Foe = { player, tag, ruts: new Ruts(o.soils, o.ground, player.id, wheels, t.wheelRadius), look: null, voice: null, gone: false, rival: new Rival(o.rapier, o.world, o.vehicle, hullOf(o.rapier, t, car.wheel_pos_cm), t.massKg, centreOf(t), inertiaOf(t)) };
    this.foes.set(player.id, foe);
    const look = await OtherCar.load(car).catch((e) => (console.warn('other car', e), null));
    if (!look) return;
    if (foe.gone) { look.dispose(); return; }
    foe.look = look;
    look.root.visible = false;
    o.scene.add(look.root);
  }

  private drop(id: number): void {
    const foe = this.foes.get(id);
    if (!foe) return;
    this.foes.delete(id);
    foe.gone = true;
    foe.rival.remove();
    foe.look?.dispose();
    foe.tag.remove();
    foe.voice?.loop.dispose();
  }

  private hear(c: CarState): void { this.foes.get(c.id)?.rival.hear(c); }

  /** Everything is built and drawn: I am ready to go. */
  ready(clock: CircuitClock): void { this.clock = clock; this.o.room.session.loaded(); this.send(); }

  sound(sys: AudioSystem): void {
    this.audio = sys;
    void sys.loadAll([ENGINE, 'A_Countdown_Beep', 'A_Countdown_Go']);
  }

  /** My car was put somewhere else. */
  jumped(): void { this.jumps = (this.jumps + 1) & 255; this.sinceSent = 1; }
  knock(k: Knock): void { this.o.room.session.knock(k); }
  whole(): void { this.o.room.session.whole(); }

  /** Before each step of the world. */
  step(dt: number): void {
    const now = this.o.room.session.now();
    for (const { rival: r, ruts } of this.foes.values()) {
      r.step(dt, now);
      if (r.state) ruts.step(dt, r.state, r.body.translation(), r.body.rotation(), r.age < 1);
    }
  }

  private send(still = false): void {
    const { session } = this.o.room, { clock } = this;
    if (!clock) return;
    const state = stateOf(this.o.vehicle, { id: this.id, time: session.now(), jump: this.jumps, lights: this.lights, lap: clock.lap, s: this.along, best: clock.best ?? 0 });
    if (still) Object.assign(state, { vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0, omega: [0, 0, 0, 0], throttle: 0 });
    session.state(state);
    this.sinceSent = 0;
  }

  /** Once per picture. `along`: my way on this lap (m). */
  update(dt: number, camera: THREE.PerspectiveCamera, along: number, lights: boolean, dark: number): void {
    const { session } = this.o.room;
    this.along = along;
    this.lights = lights;
    camera.updateMatrixWorld(); // the names must not lag a picture behind
    this.sinceSent += dt;
    if (this.sinceSent >= 1 / RATE) this.send();
    this.count();
    for (const f of this.foes.values()) {
      const { rival: r } = f;
      if (!r.state) continue;
      r.show(dt);
      f.look?.update(r.state, r.position, r.quaternion, r.wheels, camera.position, this.o.ground, dark, dt);
      this.name(f, camera);
      this.hum(f, dt);
    }
    if ((this.sinceTable += dt) > .5 && !session.over) { this.sinceTable = 0; this.rank(); }
  }

  /** The seconds before the start, on the host's clock. */
  private count(): void {
    const { session } = this.o.room;
    if (this.off && !this.shownCount) return;
    const left = session.startsAt === null ? Infinity : session.startsAt - session.now(), sign = session.over || left < -1.2 ? '' : left === Infinity ? 'wait' : left > 0 ? String(Math.ceil(left)) : 'go';
    if (!this.off && (left <= 0 || session.over)) this.off = true;
    if (sign === this.shownCount) return;
    this.shownCount = sign;
    this.sign.textContent = SIGNS[sign] ?? (Number(sign) > 3 ? 'Bereit machen' : sign);
    this.sign.classList.toggle('is-big', sign === 'go' || Number(sign) <= 3 && sign !== '');
    if (sign === 'go' || Number(sign) >= 1 && Number(sign) <= 3) this.audio?.play(sign === 'go' ? 'A_Countdown_Go' : 'A_Countdown_Beep', 'ui', 1);
  }

  private name(f: Foe, camera: THREE.PerspectiveCamera): void {
    const { p } = this, far = p.copy(f.rival.position).distanceTo(camera.position);
    p.y += 1.75;
    p.project(camera);
    const seen = f.look?.root.visible && far > TAG[0] && far < TAG[1] && p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05;
    if (f.tag.hidden === !!seen) f.tag.hidden = !seen;
    if (!seen) return;
    f.tag.style.transform = `translate(${((p.x + 1) / 2 * innerWidth).toFixed(1)}px, ${((1 - p.y) / 2 * innerHeight).toFixed(1)}px) translate(-50%, -100%)`;
    f.tag.style.opacity = String(Math.min(1, (TAG[1] - far) / 80) * (f.rival.age > 2 ? .35 : 1));
  }

  /** Its engine, from where it is. */
  private hum(f: Foe, dt: number): void {
    const sys = this.audio, c = f.rival.state, far = farVoice(f.player.car);
    if (!sys?.running || !c) return;
    if (!f.voice) {
      const pan = sys.ctx.createStereoPanner ? sys.ctx.createStereoPanner() : null;
      pan?.connect(sys.groups.engine);
      if (far) makeVoice(sys, f.player.car, true);
      f.voice = { pan, loop: sys.loop(far?.name ?? ENGINE, 'engine', pan ? { out: pan } : {}) };
    }
    const at = sys.spatial(f.rival.position, sys.mix.attenuation.world);
    f.voice.pan?.pan.setTargetAtTime(at.pan, sys.ctx.currentTime, .05);
    f.voice.loop.set(at.gain * (.35 + .45 * c.throttle) * (f.rival.age > 1.5 ? 0 : 1), Math.max(900, c.rpm) / (far?.rpm ?? AT), dt);
  }

  private rank(): void {
    const { session } = this.o.room, { clock } = this;
    if (!clock) return;
    const rows = ranking(session.players.map((p) => {
      const c = this.foes.get(p.id)?.rival.state, own = p.id === session.me;
      return { name: p.name, own, loaded: p.loaded, lap: own ? clock.lap : c?.lap ?? 0, s: own ? this.along : c?.s ?? 0, best: own ? clock.best ?? 0 : c?.best ?? 0 };
    }));
    this.table.replaceChildren(...rows.map((r) => {
      const li = document.createElement('li'), name = document.createElement('span'), info = document.createElement('span');
      li.classList.toggle('is-own', r.own);
      name.textContent = r.name;
      info.textContent = !r.loaded ? 'lädt …' : r.best ? `Runde ${r.lap} · ${fmtTime(r.best)}` : `Runde ${Math.max(1, r.lap)}`;
      li.append(name, info);
      return li;
    }));
  }

  private say(what: string): void {
    this.note.textContent = what;
    setTimeout(() => { if (this.note.textContent === what) this.note.textContent = ''; }, 6000);
  }
}
