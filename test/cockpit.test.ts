import { describe, expect, it } from 'vitest';
import { Object3D, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { MouseLook } from '../src/input/mouseLook';
import { Engine, Needle } from '../src/car/instruments';
import { Habits } from '../src/car/passenger';
import { Cockpit, Head, type HeadInput } from '../src/camera/cockpit';

const still: HeadInput = { ahead: 0, right: 0, speedKmh: 80, drift: 0, yawRateDeg: 0, rig: { rigOffsetY: 0, pitchRad: 0, yawRad: 0, rollRad: 0 } };
const after = (seconds: number, i: Partial<HeadInput>, head = new Head()) => { for (let t = 0; t < seconds; t += 1 / 60) head.step(1 / 60, { ...still, ...i }); return head; };

describe('the driver’s head', () => {
  it('dives under braking and is pressed outwards in a bend, by centimetres', () => {
    const brake = after(1, { ahead: -9 }), bend = after(1, { right: 8 });
    expect(brake.x).toBeGreaterThan(.02);
    expect(brake.x).toBeLessThan(.09);
    expect(brake.pitch).toBeLessThan(0);
    expect(bend.z).toBeLessThan(-.02);
    expect(bend.z).toBeGreaterThan(-.09);
  });

  it('looks where the car goes, but never over the shoulder, and rests when parked', () => {
    expect(after(1, { drift: 20 }).yaw).toBeGreaterThan(.1);
    expect(after(1, { drift: -90, yawRateDeg: -90 }).yaw).toBeGreaterThan(-.5);
    expect(after(1, { drift: 40, speedKmh: 5 }).yaw).toBeCloseTo(0, 5);
    expect(after(2, {}, after(1, { ahead: -9, right: 8, drift: 20 })).yaw).toBeCloseTo(0, 2);
  });

  it('looks ahead over the bonnet from the seat, whichever way the car stands', () => {
    const seat = new Object3D(), camera = new PerspectiveCamera(), dir = new Vector3();
    seat.position.set(3, 1, 2);
    seat.quaternion.copy(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 1.1));
    new Cockpit().place(1 / 60, camera, seat, still);
    expect(camera.position.distanceTo(seat.position)).toBeLessThan(.01);
    camera.getWorldDirection(dir);
    expect(dir.dot(new Vector3(1, 0, 0).applyQuaternion(seat.quaternion))).toBeGreaterThan(.99);
    expect(dir.y).toBeLessThan(0);
    // a drift to the right turns the eyes to the car's right (+z)
    const cockpit = new Cockpit();
    for (let i = 0; i < 60; i++) cockpit.place(1 / 60, camera, seat, { ...still, drift: 25 });
    expect(camera.getWorldDirection(dir).dot(new Vector3(0, 0, 1).applyQuaternion(seat.quaternion))).toBeGreaterThan(.1);
  });
});

describe('the co-driver', () => {
  it('looks across now and then, blinks briefly, and mostly watches the road', () => {
    let seed = 1;
    const he = new Habits(() => (seed = seed * 16807 % 2147483647) / 2147483647);
    let across = 0, shut = 0, looks = 0, was = 0;
    for (let i = 0; i < 3600; i++) {
      he.step(1 / 60);
      if (he.look > .5) across++;
      if (he.look > .5 && was <= .5) looks++;
      if (he.open < .5) shut++;
      was = he.look;
    }
    expect(looks).toBeGreaterThan(3);
    expect(across / 3600).toBeLessThan(.35);
    expect(shut).toBeGreaterThan(20);
    expect(shut / 3600).toBeLessThan(.08);
  });
});

describe('looking round with the mouse', () => {
  it('steers the camera only while switched on, holds the view, and swings home when switched off', () => {
    const mouse = new MouseLook(), wait = () => { for (let i = 0; i < 90; i++) mouse.update(1 / 60); };
    mouse.move(100, 0);
    expect(mouse.yaw).toBe(0);
    mouse.on = true;
    for (let i = 0; i < 40; i++) mouse.move(10, 0);
    wait();
    expect(mouse.yaw).toBeGreaterThan(.8);
    expect(after(1 / 60, { free: mouse }).yaw).toBeGreaterThan(.8);
    for (let i = 0; i < 999; i++) mouse.move(50, 50);
    expect(mouse.yaw).toBeLessThan(2.7);
    expect(mouse.pitch).toBeGreaterThan(-.9);
    mouse.on = false;
    wait();
    expect(mouse.yaw).toBeLessThan(.01);
  });
});

describe('the instruments', () => {
  it('needles swing past a little and settle, whatever the frame rate', () => {
    for (const dt of [1 / 30, 1 / 144]) {
      const n = new Needle(420, 27);
      let top = 0;
      for (let t = 0; t < 1.5; t += dt) top = Math.max(top, n.step(dt, 1));
      expect(top).toBeGreaterThan(1.005);
      expect(top).toBeLessThan(1.2);
      expect(n.value).toBeCloseTo(1, 2);
    }
  });
  it('the engine warms up and stays healthy, and its oil pressure follows the revs', () => {
    const e = new Engine(), run = (s: number, rpm: number, load: number) => { for (let t = 0; t < s; t += .1) e.step(.1, { kmh: 80, rpm, load, gear: 3, lap: 0 }); return e.oil; };
    const idle = run(5, 900, 0), fast = run(5, 5500, 1);
    expect(fast).toBeGreaterThan(idle + 2);
    run(600, 7000, 1);
    expect(e.water).toBeGreaterThan(80);
    expect(e.water).toBeLessThan(105);
    expect(e.oil).toBeLessThan(8);
  });
});
