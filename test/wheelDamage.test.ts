import { describe, expect, it } from 'vitest';
import { Object3D, Quaternion, Vector3 } from 'three';
import { Emitter, type GameEvents } from '../src/game/events';
import { BEND_FROM, MOST_BEND, MOST_WOBBLE, WheelDamage } from '../src/game/wheelDamage';
import { stand, tyreU, Tyres } from '../src/car/tyres';

const AT = [[1.225, -.7175], [1.225, .7175], [-1.222, -.7175], [-1.222, .7175]].map(([x, z]) => ({ x, y: .29, z }));
const make = () => { const events = new Emitter<GameEvents>(); return { events, d: new WheelDamage(AT, events) }; };
const total = (b: { camber: number; toe: number; wobble: number }) => (Math.hypot(b.camber, b.toe) + b.wobble) * 180 / Math.PI;
const wheel = (inContact = true, load = 2158, compression = 0) => ({ inContact, load, compression, normal: new Vector3(0, 1, 0), latSlipCms: 0, angle: 0 });
/** Fall for `seconds` at `down` m/s, then touch the ground. */
const jump = (d: WheelDamage, down: number, seconds = 1) => {
  const car = (on: boolean, v: number) => ({ velocity: new Vector3(30, v, 0), angularVelocity: new Vector3(), quaternion: new Quaternion(), wheels: [0, 1, 2, 3].map(() => wheel(on)) });
  for (let t = 0; t < seconds; t += 1 / 120) d.step(car(false, -down), 1 / 120);
  // the springs have already taken some of it when the contact is seen
  d.step(car(true, -down + .4), 1 / 120);
};

describe('bent wheels', () => {
  it('shrugs off every jump of the circuit, however often', () => {
    const { d } = make();
    for (let k = 0; k < 500; k++) jump(d, 10.5, 1.6 * (k % 2) + .25);
    expect(d.bent.every((b) => total(b) === 0)).toBe(true);
    expect(d.pull).toBe(0);
  });

  it('gives after a fall from a roof, a little more the harder it is, and the same on a short hop never', () => {
    const a = make().d, b = make().d, hop = make().d;
    jump(a, BEND_FROM + 1.5);
    jump(b, BEND_FROM + 5);
    jump(hop, 16, .1);
    expect(total(a.bent[0])).toBeGreaterThan(.3);
    expect(total(b.bent[0])).toBeGreaterThan(total(a.bent[0]));
    expect(total(hop.bent[0])).toBe(0);
    // the top is pushed in on both sides
    expect(a.bent[0].camber).toBeGreaterThan(0);
    expect(a.bent[1].camber).toBeLessThan(0);
  });

  it('bends the wheel that was hit and keeps within 4 degrees whatever happens', () => {
    const { events, d } = make(), say = (kmh: number, x: number, z: number, dx: number, dz: number) => events.emit('damage', { side: 'left', kmh, depth: .1, scrape: 0, pos: new Vector3(), at: new Vector3(x, .5, z), dir: new Vector3(dx, 0, dz) });
    say(25, 1.3, -.9, 0, 1);
    expect(total(d.bent[0])).toBe(0);
    say(70, 1.3, -.9, 0, 1);
    expect(total(d.bent[0])).toBeGreaterThan(.5);
    expect(total(d.bent[3])).toBe(0);
    for (let k = 0; k < 300; k++) {
      say(200, 2 - 4 * ((k * .37) % 1), k % 2 ? .9 : -.9, k % 3 - 1, k % 2 ? -1 : 1);
      jump(d, 30, .3);
      for (const b of d.bent) {
        expect(total(b)).toBeLessThanOrEqual(4.0001);
        expect(b.wobble).toBeLessThanOrEqual(MOST_WOBBLE);
        expect(Math.hypot(b.camber, b.toe)).toBeLessThanOrEqual(MOST_BEND + 1e-9);
        expect(Math.abs(b.back) + Math.abs(b.side)).toBeLessThan(.025);
      }
      expect(Math.abs(d.pull)).toBeLessThanOrEqual(1);
      expect(d.drag).toBeLessThanOrEqual(1);
      expect(Math.abs(d.tremble([0, 0, 0, 0].map(() => ({ angle: k })), 200))).toBeLessThanOrEqual(1);
    }
    events.emit('repair', {});
    expect(d.bent.every((b) => total(b) === 0 && b.back === 0 && b.side === 0)).toBe(true);
    expect(d.pull + d.drag).toBe(0);
  });

  it('is not hurt by being put back on the road', () => {
    const { d } = make();
    jump(d, 0, 0);
    const fall = { velocity: new Vector3(0, -40, 0), angularVelocity: new Vector3(), quaternion: new Quaternion(), wheels: [0, 1, 2, 3].map(() => wheel(false)) };
    for (let k = 0; k < 200; k++) d.step(fall, 1 / 120);
    d.snap();
    d.step({ ...fall, wheels: [0, 1, 2, 3].map(() => wheel(true)) }, 1 / 120);
    expect(d.bent.every((b) => total(b) === 0)).toBe(true);
  });

  it('pulls towards the side the front wheels are turned to', () => {
    const { d } = make();
    d.hit({ x: 1.6, y: .4, z: -.9 }, { x: 0, y: 0, z: 1 }, 100);
    expect(d.bent[0].toe).toBeGreaterThan(0);
    expect(d.pull).toBeGreaterThan(0);
  });
});

describe('soft tyres', () => {
  const level = new Quaternion(), run = (t: Tyres, seconds: number, w: ReturnType<typeof wheel>, each = () => {}) => { for (let s = 0; s < seconds; s += 1 / 60) { t.step(1 / 60, [w, w, w, w], level); each(); } };

  it('stand on a small patch, are pressed flat by a landing, and come to rest again', () => {
    const t = new Tyres(2158);
    run(t, 1, wheel());
    expect(t.squash[0]).toBeGreaterThan(.008);
    expect(t.squash[0]).toBeLessThan(.015);
    run(t, 1, wheel(false, 0));
    expect(t.squash[0]).toBeLessThan(.001);
    run(t, .12, wheel(true, 2158 * 5, .14));
    expect(t.squash[0]).toBeGreaterThan(.045);
    let least = 1, most = 0;
    run(t, 1.5, wheel(), () => { least = Math.min(least, t.squash[0]); most = Math.max(most, t.squash[0]); });
    expect(least).toBeLessThan(.008); // it swings back past its rest
    expect(least).toBeGreaterThanOrEqual(0);
    expect(most).toBeLessThanOrEqual(.055);
    expect(t.squash[0]).toBeCloseTo(.011, 3);
  });

  it('keep their flat side down while the wheel turns, steers and leans', () => {
    const t = new Tyres(2158), root = new Object3D(), hub = new Object3D(), w = new Object3D();
    hub.position.set(1.225, .29, .7175);
    root.add(hub); hub.add(w);
    run(t, 1, wheel());
    for (const angle of [0, 1, 2.5, 400]) {
      const rise = stand(1, hub, w, .29, .4, { angle, compression: .05 }, t, { camber: .04, toe: .02, wobble: .01, back: 0, side: 0 });
      root.updateMatrixWorld(true);
      const g = tyreU[1].ground.value, down = new Vector3(g.x, g.y, g.z).transformDirection(w.matrixWorld);
      expect(down.y).toBeCloseTo(-1, 5);
      expect(g.w).toBeCloseTo(.29 - t.squash[1], 5);
      // the axle stands that much lower: the patch is on the ground, .05 above its place at rest
      expect(w.getWorldPosition(new Vector3()).y - g.w).toBeCloseTo(.05, 5);
      expect(rise).toBeGreaterThan(.05 - t.squash[1]);
    }
  });
});
