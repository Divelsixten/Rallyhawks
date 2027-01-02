import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { Matrix4, Quaternion, Vector3, type Mesh, type Object3D, type SkinnedMesh } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { bend, Driver, type Driving } from '../src/car/driver';
import { gaze } from '../src/car/gaze';
import type { Road } from '../src/sim/road';
import { Hands, REACH } from '../src/car/grips';
import { SteeringWheel, STEERING_RATIO } from '../src/car/steeringWheel';
import { setShape, SHAPE } from '../src/car/shape';

const load = async (path: string): Promise<Object3D> => {
  const file = readFileSync(path);
  vi.stubGlobal('self', globalThis);
  vi.spyOn(console, 'error').mockImplementation(() => {}); // no pictures without a browser
  return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, '')).scene;
};

it('bends a limb in the middle, and lengthens one that is too short', () => {
  const from = new Vector3(0, 0, 0), to = new Vector3(0, 0, .5), joint = new Vector3();
  expect(bend(from, to, .3, .3, new Vector3(0, -1, 0), joint)).toBe(1);
  expect(joint.distanceTo(from)).toBeCloseTo(.3, 5);
  expect(joint.distanceTo(to)).toBeCloseTo(.3, 5);
  expect(joint.y).toBeLessThan(-.1);
  expect(bend(from, to.set(0, 0, .66), .3, .3, new Vector3(0, -1, 0), joint)).toBeCloseTo(1.1, 2);
});

const calm: Driving = { wheel: 0, ahead: 0, right: 0, throttle: 0, brake: 0, gear: 1, handbrake: false, inside: false, look: { yaw: 0, pitch: 0 } };
/** The same accidents every time. */
const dice = () => { let seed = 7; return () => (seed = seed * 16807 % 2147483647) / 2147483647; };
const run = (d: Driver, seconds: number, o: Partial<Driving> | ((t: number) => Partial<Driving>) = {}, each?: (t: number) => void) => {
  for (let i = 0; i < Math.round(seconds * 60); i++) { d.update(1 / 60, { ...calm, ...(typeof o === 'function' ? o(i / 60) : o) }); each?.(i / 60); }
};
const place = (o: Object3D) => new Vector3().setFromMatrixPosition(o.matrixWorld);

it('keeps both hands on the wheel wherever it is turned, and without the helmet before the eyes', async () => {
  const d = new Driver(await load('public/assets/driver.glb'));
  for (const wheel of [-4.5, -1.4, -.5, 0, .7, 1.4, 4.5]) {
    run(d, 1.2, { wheel, ahead: -8, right: 6, throttle: 1, inside: true });
    expect(d.slip).toHaveLength(2);
    for (const far of d.slip) expect(far).toBeLessThan(.002);
  }
  expect(d.root.getObjectByName('helmet')!.visible).toBe(false);
  run(d, .02);
  expect(d.root.getObjectByName('helmet')!.visible).toBe(true);
});

it('closes his hands round the rim of either car, the thumbs lying on it', async () => {
  const p = new Vector3(), flat = new Matrix4();
  try {
    for (const id of ['vaz2108', 'fulvia'] as const) {
      setShape(id);
      const d = new Driver(await load('public/assets/driver.glb')), { at, tilt, rim, thick } = SHAPE.wheel, suit = d.root.children[0].getObjectByName('driver') as SkinnedMesh;
      d.hands.left.angle = d.hands.right.angle = 0;
      d.update(0, calm);
      d.root.updateMatrixWorld(true);
      flat.makeRotationZ(tilt).setPosition(...at).invert().multiply(suit.matrixWorld);
      const { position, skinIndex, skinWeight } = suit.geometry.attributes;
      for (const side of [1, -1]) {
        const hand = suit.skeleton.bones.findIndex((b) => b.name === `Hand${side > 0 ? 'L' : 'R'}`);
        let top = -9, far = 9, inner = 0, outer = 0;
        for (let i = 0; i < position.count; i++) {
          if (skinIndex.getX(i) !== hand || skinWeight.getX(i) < .99) continue;
          suit.getVertexPosition(i, p).applyMatrix4(flat);
          const out = Math.hypot(p.y, p.z), up = Math.atan2(p.y, -side * p.z), d2 = Math.hypot(out - rim, p.x);
          expect(d2, id).toBeGreaterThan(thick - .001);
          if (out < rim - thick) inner++; else if (out > rim + thick) outer++;
          if (up > top) { top = up; far = d2; }
        }
        expect(inner, 'fingers inside the ring').toBeGreaterThan(100);
        expect(outer, 'the palm outside').toBeGreaterThan(100);
        // the highest point is the thumb's tip, well above the fist and on the rim
        expect(top).toBeGreaterThan(.72);
        expect(far).toBeLessThan(thick + .02);
      }
    }
  } finally { setShape('vaz2108'); }
});

it('keeps his wrists nearly straight, also with a hand up on the wheel', async () => {
  const at = (o: Object3D) => new Vector3().setFromMatrixPosition(o.matrixWorld);
  const found: Record<string, number> = {};
  try {
    for (const id of ['vaz2108', 'fulvia'] as const) {
      setShape(id);
      const figure = await load('public/assets/driver.glb'), q = new Quaternion(), last = [0, 0];
      let most = 0;
      figure.updateMatrixWorld(true);
      // which way the back of each hand runs, as its bone sees it
      const hands = ['L', 'R'].map((s) => new Vector3(0, -.98, .2).normalize().applyQuaternion(figure.getObjectByName('Hand' + s)!.getWorldQuaternion(q).invert())), d = new Driver(figure);
      // both hands all the way they are willing to go on the rim
      for (let up = REACH.down; up <= REACH.up; up += .05) {
        d.hands.left.up = d.hands.right.up = up;
        d.update(0, calm);
        d.root.updateMatrixWorld(true);
        ['L', 'R'].forEach((s, i) => {
          const [elbow, wrist] = ['ForeArm', 'Hand'].map((n) => d.root.getObjectByName(n + s)!), bent = at(wrist).sub(at(elbow)).angleTo(hands[i].clone().applyQuaternion(wrist.getWorldQuaternion(q)));
          most = Math.max(most, bent);
          // the left elbow does not go through the door
          if (s === 'L') expect(at(elbow).z, id).toBeGreaterThan(SHAPE.hips[2] - SHAPE.build.room - .005);
          // and no hand jumps
          if (up > REACH.down) expect(Math.abs(bent - last[i])).toBeLessThan(.12);
          last[i] = bent;
        });
      }
      found[id] = +most.toFixed(3);
    }
    expect(found.vaz2108).toBeLessThan(.45);
    expect(found.fulvia).toBeLessThan(.8);
  } finally { setShape('vaz2108'); }
});

it('sits with his helmet below the roof of either car, however he is thrown about', async () => {
  const BIN = .01, at = (x: number, z: number) => `${Math.round(x / BIN)},${Math.round(z / BIN)}`, v = new Vector3(), corner = [new Vector3(), new Vector3(), new Vector3()], m = new Matrix4();
  try {
    for (const id of ['vaz2108', 'fulvia']) {
      setShape(id);
      const car = await load(`public/assets/cars/${id}.glb`), roof = new Map<string, number>(), d = new Driver(await load('public/assets/driver.glb'));
      car.updateMatrixWorld(true);
      // the lowest metal or cloth above each square centimetre round his head
      car.traverse((o) => {
        const { geometry: g, material } = o as Mesh;
        if (!g || !/^(carcass_2108R|salon_1)$/.test((material as { name: string }).name)) return;
        const p = g.attributes.position, index = g.index!;
        for (let t = 0; t < index.count; t += 3) {
          corner.forEach((c, k) => c.fromBufferAttribute(p, index.getX(t + k)).applyMatrix4(o.matrixWorld));
          const [a, b, c] = corner;
          if ((a.y + b.y + c.y) / 3 < 1.12 || Math.abs((a.z + b.z + c.z) / 3 + .34) > .35 || Math.abs((a.x + b.x + c.x) / 3) > .5) continue;
          const n = Math.ceil(a.distanceTo(b) / .007) + 1, q = Math.ceil(a.distanceTo(c) / .007) + 1;
          for (let i = 0; i <= n; i++) for (let j = 0; i / n + j / q <= 1; j++) {
            v.copy(a).multiplyScalar(1 - i / n - j / q).addScaledVector(b, i / n).addScaledVector(c, j / q);
            roof.set(at(v.x, v.z), Math.min(roof.get(at(v.x, v.z)) ?? 9, v.y));
          }
        }
      });
      for (const [ahead, right] of [[0, 0], [-9, 0], [5, 0], [0, 8], [0, -8]]) {
        run(d, 1, { ahead, right });
        for (const far of d.slip) expect(far, id).toBeLessThan(.002);
        d.root.updateMatrixWorld(true);
        let room = 9, over = 0;
        d.root.getObjectByName('helmet')!.traverse((o) => {
          const p = (o as Mesh).geometry?.attributes.position;
          if (p) for (let i = 0; i < p.count; i++) {
            (o as Mesh).getVertexPosition(i, v).applyMatrix4(m.copy(o.matrixWorld));
            const y = v.y > 1.08 ? roof.get(at(v.x, v.z)) : undefined;
            if (y !== undefined) { over++; room = Math.min(room, y - v.y); }
          }
        });
        expect(over, id).toBeGreaterThan(200);
        expect(room, `${id} ${ahead} ${right}`).toBeGreaterThan(.015);
      }
    }
  } finally { setShape('vaz2108'); }
});

it('steers one hand after the other, far round too, and comes back to rest', async () => {
  const d = new Driver(await load('public/assets/driver.glb'), dice()), { left, right } = d.hands;
  let none = 0, grips = 0, was = [1, 1];
  const hand = ['HandL', 'HandR'].map((n) => d.root.getObjectByName(n)!), last = hand.map(() => new Vector3());
  let fastest = 0;
  run(d, 1);
  d.root.updateMatrixWorld(true);
  hand.forEach((h, i) => last[i].copy(place(h)));
  // to the lock in a second, held, and back
  run(d, 6, (t) => ({ wheel: 4.5 * Math.min(1, t) * (t > 3 ? Math.max(0, 1 - (t - 3)) : 1) }), () => {
    if (!left.holds && !right.holds) none++;
    [left.way, right.way].forEach((w, i) => { if (w < was[i]) grips++; was[i] = w; });
    d.root.updateMatrixWorld(true);
    hand.forEach((h, i) => { fastest = Math.max(fastest, place(h).distanceTo(last[i]) * 60); last[i].copy(place(h)); });
  });
  expect(none).toBe(0);
  expect(grips).toBeGreaterThan(3);
  expect(fastest).toBeLessThan(5); // m/s: nobody's hand jumps
  run(d, 4);
  expect(left.up).toBeGreaterThan(right.up);
  expect(Math.abs(left.up - left.home)).toBeLessThan(.15);
  expect(Math.abs(right.up - right.home)).toBeLessThan(.15);
});

it('turns the wheel no faster than arms can, without a jerk and without overshooting, however fast the keys are', () => {
  const w = new SteeringWheel(), hands = new Hands(dice()), dt = 1 / 60, lock = .66;
  let was = 0, speed = 0, jerk = 0, fastest = 0, most = 0, grips = 0, none = 0;
  const way = [1, 1], far: number[] = [];
  for (let i = 0; i < 360; i++) {
    const steer = i < 90 ? lock : i < 180 ? -lock : 0; // from one frame to the next
    const turn = w.step(dt, steer), v = (turn - was) / dt;
    fastest = Math.max(fastest, Math.abs(v));
    jerk = Math.max(jerk, Math.abs(v - speed));
    most = Math.max(most, Math.abs(turn));
    was = turn;
    speed = v;
    hands.step(dt, turn, 1, false);
    [hands.left, hands.right].forEach((g, k) => { if (g.way < way[k]) grips++; way[k] = g.way; });
    if (!hands.left.holds && !hands.right.holds) none++;
    if (i === 50 || i === 359) far.push(turn);
  }
  expect(far[0]).toBeCloseTo(lock * STEERING_RATIO, 1); // there in well under a second
  expect(far[1]).toBeCloseTo(0, 2);
  expect(most).toBeLessThan(lock * STEERING_RATIO + .01);
  expect(fastest).toBeLessThan(13.1);
  expect(jerk).toBeLessThan(1.6);
  expect(none).toBe(0);
  expect(grips).toBeLessThan(13);
  const held = w.turn;
  expect(w.step(0, 1)).toBe(held); // the game is paused
});

it('shifts and pulls the handbrake with his right hand on the lever, while the left one steers', async () => {
  try {
    for (const id of ['vaz2108', 'fulvia'] as const) {
      setShape(id);
      const d = new Driver(await load('public/assets/driver.glb'), dice()), { controls } = SHAPE, grip = d.root.getObjectByName('GripR')!;
      const near = (p: readonly [number, number, number]) => { d.root.updateMatrixWorld(true); return place(grip).distanceTo(new Vector3(...p)); };
      run(d, 1);
      let nearest = 9, pulled = 0;
      run(d, .6, { gear: 2 }, () => { nearest = Math.min(nearest, near(controls.gear.grip)); pulled = Math.max(pulled, d.moves.gear); });
      expect(nearest, id).toBeLessThan(.03);
      expect(pulled).toBeGreaterThan(.1);
      run(d, 1, { gear: 2 });
      expect(d.hands.right.holds).toBe(true);
      run(d, 1, { gear: 2, handbrake: true }, () => expect(d.hands.left.holds).toBe(true));
      expect(d.moves.handbrake).toBeCloseTo(controls.handbrake.throw, 5);
      // it goes with the lever, which comes up by a few centimetres
      expect(near(controls.handbrake.grip), id).toBeLessThan(.07);
      run(d, 1, { gear: 2 });
      expect(d.hands.right.holds).toBe(true);
      expect(d.moves.handbrake).toBe(0);
    }
  } finally { setShape('vaz2108'); }
});

it('has his feet on the pedals, with the heels on the floor', async () => {
  try {
    for (const id of ['vaz2108', 'fulvia'] as const) {
      setShape(id);
      const d = new Driver(await load('public/assets/driver.glb'), dice()), { controls } = SHAPE, suit = d.root.children[0].getObjectByName('driver') as SkinnedMesh, { skinIndex, skinWeight } = suit.geometry.attributes, p = new Vector3();
      const sole = (side: 'L' | 'R', pad: readonly [number, number, number]) => {
        const foot = suit.skeleton.bones.findIndex((b) => b.name === 'Foot' + side);
        d.root.updateMatrixWorld(true);
        let low = 9, near = 9;
        for (let i = 0; i < skinIndex.count; i++) {
          if (skinIndex.getX(i) !== foot || skinWeight.getX(i) < .9) continue;
          suit.getVertexPosition(i, p).applyMatrix4(suit.matrixWorld);
          low = Math.min(low, p.y);
          near = Math.min(near, p.distanceTo(new Vector3(...pad)));
        }
        return { low: low - controls.floor, near };
      };
      for (const [o, side, pad] of [[{ throttle: .5 }, 'R', controls.gas.pad], [{ brake: 1 }, 'R', controls.brake.pad], [{}, 'L', controls.rest]] as const) {
        run(d, 1, o);
        const s = sole(side, pad);
        expect(s.near, `${id} ${side}`).toBeLessThan(.05);
        expect(Math.abs(s.low), `${id} ${side}`).toBeLessThan(.05);
      }
    }
  } finally { setShape('vaz2108'); }
});

it('is thrown outwards, braces himself, and turns his head before the wheel turns', async () => {
  const d = new Driver(await load('public/assets/driver.glb'), dice());
  run(d, 1);
  let most = 0;
  run(d, .5, { right: 8 }, () => { most = Math.min(most, d.eyes.z); });
  expect(most).toBeLessThan(-.015);
  run(d, 1.5, { right: 8 });
  expect(d.eyes.z).toBeGreaterThan(most * .7);
  for (const k of ['x', 'y', 'z'] as const) expect(Math.abs(d.eyes[k])).toBeLessThan(.12);
  // braking, he goes forward, and his head goes along
  let ahead = 0;
  run(d, 1);
  run(d, .5, { ahead: -8 }, () => { ahead = Math.max(ahead, d.eyes.x); });
  expect(ahead).toBeGreaterThan(.015);
  run(d, 1);
  run(d, .5, { look: { yaw: .5, pitch: 0 } });
  expect(d.eyes.yaw).toBeGreaterThan(.3);
});

it('looks into the bend before he is there, either way round the lap, and where he slides off the road', () => {
  // straight on for 50 m, then a bend to the right (+z) of 40 m radius
  const road = { pose: (s: number) => ({ position: s < 50 ? new Vector3(s, 0, 0) : new Vector3(50 + 40 * Math.sin((s - 50) / 40), 0, 40 - 40 * Math.cos((s - 50) / 40)), yawDeg: 0 }) } as unknown as Road;
  const look = (s: number, forward: Vector3, velocity: Vector3, off = 0) => gaze(road, road.pose(s, 1).position, forward, velocity, s, off, { yaw: 0, pitch: 0 }).yaw, ahead = new Vector3(1, 0, 0), fast = new Vector3(25, 0, 0);
  expect(look(10, ahead, fast)).toBeCloseTo(0, 2);
  expect(look(45, ahead, fast)).toBeGreaterThan(.1);
  expect(look(45, ahead, new Vector3())).toBe(0);
  expect(look(40, ahead.clone().negate(), fast.clone().negate())).toBeCloseTo(0, 2);
  expect(look(10, ahead, new Vector3(15, 0, 9), 20)).toBeCloseTo(Math.atan2(9, 15), 2);
});

it('wears rounder sleeves in your own car, closed at the shoulder when his trunk is left out', async () => {
  const other = new Driver(await load('public/assets/driver.glb'), Math.random, false);
  const d = new Driver(await load('public/assets/driver.glb')), suit = (o: Driver) => (o as unknown as { suit: SkinnedMesh }).suit.geometry, g = suit(d), drawn = (o: Driver) => suit(o).index!.count / 3;
  expect(drawn(other)).toBe(20000);
  expect(drawn(d)).toBeGreaterThan(40000);
  expect(drawn(d)).toBeLessThan(60000);
  const at = g.attributes.position, weight = g.attributes.skinWeight;
  for (let i = 0; i < at.count; i++) {
    expect(Number.isFinite(at.getX(i) + at.getY(i) + at.getZ(i))).toBe(true);
    expect(Math.abs(weight.getX(i) + weight.getY(i) + weight.getZ(i) + weight.getW(i) - 1)).toBeLessThan(.02);
  }
  // edges with nothing on their other side, by the height they are at
  const open = (g = suit(d)) => {
    const at = g.attributes.position, edges = new Map<string, [number, number]>(), index = g.index!, key = (i: number) => [at.getX(i), at.getY(i), at.getZ(i)].map((x) => Math.round(x * 1e5)).join();
    for (let t = 0; t < g.drawRange.count; t += 3) for (let k = 0; k < 3; k++) {
      const a = index.getX(t + k), b = index.getX(t + (k + 1) % 3), e = [key(a), key(b)].sort().join('|');
      edges.set(e, [(edges.get(e)?.[0] ?? 0) + 1, Math.abs(at.getX(a))]);
    }
    return [...edges.values()].filter(([n]) => n === 1).length;
  };
  // no more of them than in the plain model, each in three pieces at most: nothing came apart at the picture's seams
  const plain = open(suit(other));
  expect(open()).toBeLessThanOrEqual(3 * plain);
  run(d, .1, { inside: true });
  const inside = open();
  (d as unknown as { collar: { hide(name: string, on: boolean): void } }).collar.hide('lid', true);
  expect(inside).toBeLessThan(open());
});
