// Multiplayer: what travels, who is in the room, and two cars that meet although each lives in another browser.
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { centreOf, hullOf, inertiaOf, noInput, Vehicle } from '../src/sim/vehicle';
import { fromCar } from '../src/game/damage';
import { groundOnly, Rival } from '../src/net/rival';
import { COUNTDOWN, Session, type Link } from '../src/net/session';
import { cleanCode, codeComplete, newCode } from '../src/net/peer';
import { packState, readWord, unpackState, type CarState, type Knock } from '../src/net/wire';
import { stateOf } from '../src/net/state';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));
const some = (o: Partial<CarState> = {}): CarState => ({ id: 1, time: 1.7e9 + .125, x: 12.5, y: 3, z: -900.25, qx: 0, qy: .6, qz: 0, qw: .8, vx: 30, vy: -1, vz: 4, wx: 0, wy: 1.5, wz: 0, steer: -.4, omega: [90, 91, 92, 93], rpm: 6000, throttle: 1, brake: false, lights: true, handbrake: true, gear: 3, reverse: false, jump: 3, lap: 2, s: 4000, best: 210.5, ...o });

describe('what travels', () => {
  it('a state survives the way', () => {
    const c = unpackState(packState(some()))!;
    expect(c.time).toBe(1.7e9 + .125);
    expect(c.x).toBeCloseTo(12.5); expect(c.z).toBeCloseTo(-900.25); expect(c.qy).toBeCloseTo(.6, 3); expect(c.vx).toBeCloseTo(30, 2);
    expect(c.omega[3]).toBeCloseTo(93, 1); expect(c.steer).toBeCloseTo(-.4, 3); expect(c.best).toBeCloseTo(210.5, 3);
    expect([c.brake, c.lights, c.reverse, c.jump, c.lap]).toEqual([false, true, false, 3, 2]);
  });
  it('nonsense is thrown away', () => {
    expect(unpackState(new ArrayBuffer(10))).toBeNull();
    expect(unpackState(packState(some({ x: NaN })))).toBeNull();
    expect(unpackState(packState(some({ qx: 0, qy: 0, qz: 0, qw: 0 })))).toBeNull();
    expect(readWord('{')).toBeNull();
    expect(readWord('null')).toBeNull();
    expect(readWord('{"t":"format"}')).toBeNull();
    expect(readWord(JSON.stringify({ t: 'hello', v: 1, name: '<img src=x onerror=alert(1)>', car: 'vaz2108', livery: -5 }))).toEqual({ t: 'hello', v: 1, name: 'img src=x onerro', car: 'vaz2108', livery: 0 });
    expect(readWord(JSON.stringify({ t: 'knock', id: 99, knock: { at: [1e9, 0, 0], dir: [0, 0, 5], depth: 40, wide: 9 } }))).toMatchObject({ id: 3, knock: { at: [3, 0, 0], dir: [0, 0, 1], depth: .5, wide: 1.5, scrape: 0 } });
  });
  it('a code can be read out', () => {
    for (let i = 0; i < 50; i++) { const c = newCode(); expect(c).toMatch(/^[A-HJ-NP-Z2-9]{5}$/); expect(cleanCode(` ${c.toLowerCase()} `)).toBe(c); expect(codeComplete(c)).toBe(true); }
    expect(codeComplete('AB')).toBe(false);
  });
});

/** Two ends of a wire that delivers at once. */
function wire(): [Link, Link] {
  const end = (): Link => ({ send: () => {}, close: () => {}, onData: null, onClose: null }), a = end(), b = end();
  let open = true;
  for (const [x, y] of [[a, b], [b, a]]) {
    x.send = (d) => { if (open) y.onData?.(d instanceof ArrayBuffer ? d.slice(0) : d); };
    x.close = () => { if (open) { open = false; a.onClose?.(); b.onClose?.(); } };
  }
  return [a, b];
}

describe('the room', () => {
  const clock = { t: 1000 };
  const room = (guests: number) => {
    const host = new Session(true, { name: 'Mia', car: 'vaz2108', livery: 0 }, 'rain', () => clock.t);
    const all = Array.from({ length: guests }, () => {
      const s = new Session(false, { name: 'Gast', car: 'vaz2108', livery: 0 }, 'clear', () => clock.t + 500), [a, b] = wire();
      host.admit(a);
      s.join(b);
      return s;
    });
    return { host, all };
  };
  it('lets three guests in, gives each a name of their own, and no fourth', () => {
    const { host, all } = room(3);
    expect(host.players.map((p) => p.name)).toEqual(['Mia', 'Gast', 'Gast 2', 'Gast 3']);
    expect(all.map((s) => s.me)).toEqual([1, 2, 3]);
    expect(all[2].players).toEqual(host.players);
    expect(all[0].weather).toBe('rain');
    const late = new Session(false, { name: 'x', car: 'vaz2108', livery: 0 }, 'clear', () => clock.t), [a, b] = wire();
    let why = '';
    late.onEnd = (w) => { why = w; };
    host.admit(a);
    late.join(b);
    expect(why).toBe('full');
  });
  it('a guest who greets before the host listens is let in all the same', () => {
    const { host } = room(0), s = new Session(false, { name: 'Ben', car: 'vaz2108', livery: 0 }, 'clear', () => clock.t), [a, b] = wire();
    s.join(b);
    expect(s.me).toBe(-1);
    host.admit(a);
    s.tick();
    expect(s.me).toBe(1);
    s.tick();
    expect(host.players.map((p) => p.name)).toEqual(['Mia', 'Ben']);
  });
  it('another car can be taken in the lobby, but not in the race', () => {
    const { host, all: [a, b] } = room(2);
    a.setCar('fulvia', 0);
    host.setCar('fulvia', 1);
    expect(b.players.map((p) => p.car)).toEqual(['fulvia', 'fulvia', 'vaz2108']);
    host.launch();
    b.setCar('fulvia', 0);
    expect(host.players[2].car).toBe('vaz2108');
  });
  it('starts for all at once, when the last one is ready', () => {
    const { host, all } = room(2);
    let launched = 0;
    for (const s of [host, ...all]) s.onLaunch = () => launched++;
    host.launch();
    expect(launched).toBe(3);
    host.loaded();
    all[0].loaded();
    expect(host.startsAt).toBeNull();
    all[1].loaded();
    for (const s of [host, ...all]) { expect(s.startsAt).toBe(clock.t + COUNTDOWN); expect(s.now()).toBeCloseTo(clock.t, 3); }
  });
  it('passes on states under the right number', () => {
    const { host, all } = room(2), heard: string[] = [];
    host.onState = (c) => heard.push(`host ${c.id}`);
    all[0].onState = (c) => heard.push(`0 ${c.id}`);
    all[1].onState = (c) => heard.push(`1 ${c.id}`);
    all[0].state(some({ id: 7 }));
    expect(heard.sort()).toEqual(['1 1', 'host 1']);
    heard.length = 0;
    host.state(some());
    expect(heard.sort()).toEqual(['0 0', '1 0']);
  });
  it('notices who leaves and who falls silent', () => {
    const { host, all } = room(2);
    let why = '';
    all[1].onEnd = (w) => { why = w; };
    all[0].leave();
    expect(host.players.map((p) => p.id)).toEqual([0, 2]);
    for (let i = 0; i < 13; i++) { clock.t++; host.tick(); }
    expect(host.players.map((p) => p.id)).toEqual([0]);
    expect(why).toBe('lost');
  });
  it('tells the dents of every car to whoever comes later, once and to nobody else', () => {
    const { host, all: [a, b] } = room(2), heard: string[] = [], dent = { at: [1.8, .5, 0], dir: [-1, 0, 0], depth: .2, wide: .5, scrape: 0 } as Knock;
    for (const [name, s] of [['host', host], ['a', a], ['b', b]] as const) s.onMarks = (id, list) => heard.push(`${name} ${id}: ${list.map((k) => k.depth)}`);
    host.launch();
    host.loaded(); a.loaded();
    a.knock({ ...dent, depth: .1 });
    a.whole();
    a.knock(dent);
    host.knock({ ...dent, depth: .3 });
    expect(heard).toEqual([]);
    b.loaded();
    expect(heard.sort()).toEqual(['b 0: 0.3', 'b 1: 0.2']);
    host.setWeather('clear');
    expect(heard).toHaveLength(2);
  });
  it('waits for a slow computer that builds the stage in silence, and no longer once it drives', () => {
    const { host, all: [a, b] } = room(2), wait = (s: number) => { for (let i = 0; i < s; i++) { clock.t++; host.tick(); b.tick(); } };
    b.onLaunch = () => b.loaded();
    host.launch();
    host.loaded();
    wait(40);
    expect(host.players.map((p) => p.id)).toEqual([0, 1, 2]);
    a.loaded();
    expect(host.startsAt).toBe(clock.t + COUNTDOWN);
    wait(13);
    expect(host.players.map((p) => p.id)).toEqual([0, 2]);
  });
  it('whose own page stood still throws nobody out and does not leave', () => {
    const { host, all: [a] } = room(1);
    let why = '';
    a.onEnd = (w) => { why = w; };
    clock.t += 30;
    host.tick();
    a.tick();
    expect(host.players).toHaveLength(2);
    expect(why).toBe('');
  });
});

describe('two cars in two browsers', () => {
  let r: Awaited<ReturnType<typeof initPhysics>>;
  beforeAll(async () => { r = await initPhysics(); });
  const LATE = .06;

  function side(at: Vector3, yaw: number) {
    const world = createWorld(r), data = json('cars/vaz2108'), t = loadCarTuning(json('cars_tuning'), data, 'vaz2108');
    world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0));
    groundOnly(world);
    const v = new Vehicle(r, world, t, () => 'gravel', data.wheel_pos_cm);
    v.arcade = createArcade(v);
    const sim = new Simulation(world, v), rival = new Rival(r, world, v, hullOf(r, t, data.wheel_pos_cm), t.massKg, centreOf(t), inertiaOf(t)), hits: { kmh: number; by: string; dir: Vector3 }[] = [];
    sim.onDeflect = (e) => { const h = fromCar(v, e.speedKmh, e.normal, v.touching(e.normal), e.pos); hits.push({ kmh: h.kmh, by: h.by, dir: h.dir }); };
    world.step();
    v.teleport(at, yaw);
    sim.snap();
    return { v, sim, rival, hits, post: [] as CarState[] };
  }
  /** Both worlds side by side; what one car does reaches the other world after LATE. */
  function meet(a: ReturnType<typeof side>, b: ReturnType<typeof side>, seconds: number, gas = 0) {
    for (let n = 0; n * PHYSICS_DT < seconds; n++) {
      const now = 100 + n * PHYSICS_DT;
      for (const [me, other] of [[a, b], [b, a]]) {
        if (n % 6 === 0) me.post.push(stateOf(me.v, { id: 0, time: now, jump: 0, lights: false, lap: 1, s: 0, best: 0 }));
        while (me.post.length && me.post[0].time + LATE <= now) other.rival.hear(unpackState(packState(me.post.shift()!))!);
      }
      for (const me of [a, b]) { me.rival.step(PHYSICS_DT, now); me.sim.advance(PHYSICS_DT, { ...noInput(), throttle: me === a ? gas : 0 }); }
    }
  }

  it('the other car drives where its driver says, a little ahead of the news', () => {
    const a = side(new Vector3(0, .02, 0), 0), b = side(new Vector3(0, .02, 20), 0);
    meet(a, b, 1);
    b.v.launch(20);
    meet(a, b, 2);
    const p = a.rival.body.translation();
    expect(Math.hypot(p.x - b.v.position.x, p.z - b.v.position.z)).toBeLessThan(.5);
    expect(Math.abs(p.y - b.v.position.y)).toBeLessThan(.1);
  });

  it('a car that runs into the back of a standing one shares its speed with it, in both worlds', () => {
    const a = side(new Vector3(-25, .02, 0), 0), b = side(new Vector3(0, .02, 0), 0);
    meet(a, b, .6);
    a.v.launch(16);
    meet(a, b, 2);
    expect(b.v.velocity.x + b.v.position.x).toBeGreaterThan(3);
    expect(a.v.velocity.x).toBeLessThan(11);
    // no one has driven through the other
    expect(b.v.position.x - a.v.position.x).toBeGreaterThan(3.3);
    for (const s of [a, b]) { expect(s.hits.length).toBeGreaterThan(0); expect(s.hits.every((h) => h.by === 'car')).toBe(true); }
    const worst = (s: typeof a) => s.hits.reduce((m, h) => h.kmh > m.kmh ? h : m);
    // it dents the nose of the one and the tail of the other
    expect(worst(a).dir.x).toBeLessThan(-.7);
    expect(worst(b).dir.x).toBeGreaterThan(.7);
    expect(worst(a).kmh).toBeGreaterThan(15);
    expect(worst(a).kmh).toBeLessThan(90);
    expect(Math.abs(a.v.position.y)).toBeLessThan(.5);
    expect(b.v.up.y).toBeGreaterThan(.9);
  });

  it('a push from the side moves the other car aside and turns nobody over', () => {
    const a = side(new Vector3(0, .02, -12), 90), b = side(new Vector3(0, .02, 0), 0);
    meet(a, b, .6);
    a.v.launch(12);
    meet(a, b, 2);
    expect(b.v.position.z).toBeGreaterThan(.5);
    expect(a.v.up.y).toBeGreaterThan(.8);
    expect(b.v.up.y).toBeGreaterThan(.8);
  });

  it('one who is put onto another car lets it out before they can collide', () => {
    const a = side(new Vector3(0, .02, 0), 0), b = side(new Vector3(.5, .02, .3), 0);
    meet(a, b, 1);
    expect(Math.hypot(a.v.position.x, a.v.position.z)).toBeLessThan(.3);
    expect(a.hits).toHaveLength(0);
    a.v.launch(8);
    meet(a, b, 1.5, 1);
    expect(a.v.position.x).toBeGreaterThan(7);
    expect(a.rival.collider.isSensor()).toBe(false);
  });
});
