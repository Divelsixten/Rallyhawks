import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { Cutout } from '../src/car/cutout';
import { EngineBay } from '../src/car/engineBay';
import { Panels, piecesWithin, type Carrier } from '../src/car/panels';
import { events } from '../src/game/events';
import { Hinges, PANEL_NAMES, Tumble, type Motion, type PanelDoes } from '../src/game/hinges';
import { createWorld, initPhysics } from '../src/sim/physics';

const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const motion = (o: Partial<Motion> = {}): Motion => ({ force: v(0, -9.81), spin: v(), air: v(), ...o });
const told: [string, PanelDoes, number][] = [];
const hinges = () => { told.length = 0; return new Hinges((h, d, s) => told.push([h.name, d, s])); };
const crash = (side: 'front' | 'rear' | 'left' | 'right', kmh: number) => ({ side, kmh, at: { front: v(1.95, .6), rear: v(-1.9, .6), left: v(-.1, .7, -.9), right: v(-.1, .7, .9) }[side] });
const run = (h: Hinges, seconds: number, m: Motion, each = () => {}) => { for (let t = 0; t < seconds; t += 1 / 120) { h.step(1 / 120, m); each(); } };

describe('hinges', () => {
  it('stay shut on a whole car, whatever it does', () => {
    const h = hinges();
    h.hit(crash('right', 14));
    run(h, 2, motion({ force: v(20, 30, -40), air: v(-50) }));
    expect(h.busy).toBe(false);
    for (const n of PANEL_NAMES) expect(h.all[n].angle).toBe(0);
    expect(told).toEqual([]);
  });

  it('open where the car was hit', () => {
    for (const [side, name] of [['right', 'doorRight'], ['left', 'doorLeft'], ['rear', 'hatch'], ['front', 'bonnet']] as const) {
      const h = hinges();
      h.hit(crash(side, side === 'left' || side === 'right' ? 60 : 42));
      expect(PANEL_NAMES.filter((n) => h.all[n].loose), side).toEqual([name]);
      expect(told.map(([n, d]) => [n, d])).toEqual([[name, 'open']]);
    }
    // a door stands more than the rest: scrapes never open it, and a hit far from it only a very hard one
    const firm = hinges();
    for (let i = 0; i < 40; i++) firm.hit(crash('right', 22));
    firm.hit(crash('right', 42));
    firm.hit(crash('front', 70));
    expect(firm.all.doorRight.loose || firm.all.doorLeft.loose).toBe(false);
    // several smaller hits wear a lock out as well
    const worn = hinges();
    for (let i = 0; i < 3; i++) worn.hit(crash('rear', 17));
    expect(worn.all.hatch.loose).toBe(true);
  });

  it('let the doors swing out in bends and fall shut in the wind', () => {
    const h = hinges();
    h.hit(crash('right', 60));
    h.hit(crash('left', 60));
    run(h, 3, motion({ air: v(-25) }));
    expect(h.all.doorRight.angle).toBeLessThan(.3);
    // a left-hand bend throws everything to the right
    run(h, .5, motion({ force: v(0, -9.81, 9), air: v(-12) }));
    expect(h.all.doorRight.angle).toBeGreaterThan(.3);
    expect(h.all.doorLeft.angle).toBeLessThan(.05);
    // and braking hard throws them open to the front
    const b = hinges();
    b.hit(crash('right', 60));
    run(b, .6, motion({ force: v(9, -9.81) }));
    expect(b.all.doorRight.angle).toBeGreaterThan(.2);
  });

  it('float the hatch up in a jump and slam it at touch-down, with a small rebound', () => {
    const h = hinges(), { hatch } = h.all;
    h.hit(crash('rear', 42));
    run(h, 2, motion({ air: v(-25) }));
    expect(hatch.angle).toBeLessThan(.02);
    told.length = 0;
    run(h, .9, motion({ force: v(), air: v(-20) }));
    const top = hatch.angle;
    expect(top).toBeGreaterThan(.35);
    let again = 0;
    run(h, .15, motion({ force: v(0, -45), air: v(-20) }));
    run(h, 1.5, motion({ air: v(-20) }), () => { if (told.length) again = Math.max(again, hatch.angle); });
    expect(told[0].slice(0, 2)).toEqual(['hatch', 'slam']);
    expect(told[0][2]).toBeGreaterThan(.3);
    expect(again).toBeGreaterThan(.01);
    expect(again).toBeLessThan(top * .5);
    expect(hatch.angle).toBeLessThan(.02);
  });

  it('let the bonnet rattle on its catch until the wind has worn that out, and then it is gone at once', () => {
    const h = hinges(), { bonnet } = h.all, rough = (i: number) => motion({ force: v(0, -9.81 + 25 * Math.sin(i / 7)), air: v(-16) });
    h.hit(crash('front', 45));
    let most = 0, moved = 0, last = 0;
    for (let i = 0; i < 2400; i++) {
      h.step(1 / 120, rough(i));
      most = Math.max(most, bonnet.angle);
      moved += Math.abs(bonnet.angle - last);
      last = bonnet.angle;
    }
    expect(moved).toBeGreaterThan(.3);
    expect(Math.sin(most) * .8).toBeLessThan(.07);
    expect(bonnet.torn).toBe(false);
    let time = 0, up = 0;
    for (; time < 30 && !bonnet.torn; time += 1 / 120) {
      h.step(1 / 120, motion({ air: v(-33) }));
      if (bonnet.angle > .1) up += 1 / 120;
    }
    expect(bonnet.torn).toBe(true);
    expect(time).toBeGreaterThan(3);
    expect(up).toBeLessThan(.2);
    // a very hard hit needs no wind
    const hard = hinges();
    hard.hit(crash('front', 80));
    run(hard, .4, motion({ air: v(-12) }));
    expect(hard.all.bonnet.torn).toBe(true);
    // standing at the wall it only jumps up, and falls shut again
    const wall = hinges();
    wall.hit(crash('front', 80));
    let high = 0;
    run(wall, 2, motion(), () => { high = Math.max(high, wall.all.bonnet.angle); });
    expect(high).toBeGreaterThan(.3);
    expect(wall.all.bonnet.torn).toBe(false);
    expect(wall.all.bonnet.angle).toBeLessThan(.02);
  });

  it('are stable at any step, and stay within their stops', () => {
    for (const dt of [1 / 240, 1 / 30, .1, 2]) {
      const h = hinges();
      for (const s of ['front', 'rear', 'left', 'right'] as const) h.hit(crash(s, 120));
      for (let i = 0; i < 300; i++) {
        h.step(dt, motion({ force: v(300 * Math.sin(i), 400 * Math.cos(i * 1.7), 300 * Math.sin(i * 2.3)), spin: v(9, 9, -9), air: v(-80, 20, 40) }));
        for (const n of PANEL_NAMES) {
          const p = h.all[n];
          expect(Number.isFinite(p.angle + p.speed)).toBe(true);
          expect(p.angle).toBeGreaterThanOrEqual(p.rest - 1e-9);
          expect(p.angle).toBeLessThanOrEqual(p.stop + 1e-9);
        }
      }
    }
  });

  it('bend at a touch, tear off at a blow, and come back when repaired; the hatch holds', () => {
    const h = hinges(), { doorLeft: d, doorRight: e, hatch } = h.all, stop = d.stop;
    for (const s of ['left', 'right', 'rear'] as const) h.hit(crash(s, 60));
    for (let i = 0; i < 30; i++) d.caught(5, 5);
    d.caught(15, 6);
    expect(d.torn).toBe(false);
    expect(d.stop).toBeGreaterThan(stop + .1);
    expect(d.rest).toBeGreaterThan(0);
    for (let i = 0; i < 3 && !d.torn; i++) d.caught(15, 6);
    expect(d.torn).toBe(true); // hard blows add up, the small ones only bend it
    e.caught(25, -20);
    expect(e.torn).toBe(true);
    for (let i = 0; i < 9; i++) hatch.caught(30, 30);
    expect(hatch.torn).toBe(false);
    h.repair();
    expect(PANEL_NAMES.every((n) => !h.all[n].loose && !h.all[n].torn && !h.all[n].angle && !h.all[n].bent)).toBe(true);
    expect(d.stop).toBe(stop);
  });
});

describe('a torn-off panel', () => {
  it('flies, tumbles and comes to rest lying on the slope', () => {
    const ground = (x: number) => x * .1;
    for (const [half, drag] of [[v(.64, .52, .07), .018], [v(.4, .03, .67), .05]] as const) for (const speed of [4, 14, 26]) {
      const t = new Tumble(half, v(0, 1.2), new THREE.Quaternion().setFromEuler(new THREE.Euler(.2, 1, 0)), v(speed, 4, 3), v(1, -5, 2), ground, drag);
      for (let time = 0; time < 14 && !t.asleep; time += 1 / 60) {
        t.step(1 / 60);
        expect(t.p.y).toBeGreaterThan(ground(t.p.x) - .1);
        expect(t.p.y).toBeLessThan(ground(t.p.x) + 5);
      }
      expect(t.asleep, `${speed} m/s`).toBe(true);
      const flat = (half.y < half.z ? v(0, 1) : v(0, 0, 1)).applyQuaternion(t.q);
      expect(Math.abs(flat.y)).toBeGreaterThan(.9);
      expect(t.p.x).toBeGreaterThan(.5);
      expect(t.p.x).toBeLessThan(speed * 2.2);
    }
  });
});

/** Two triangles a plate, loose from everything else. */
function plates(boxes: number[][]): THREE.BufferGeometry {
  const pos: number[] = [], index: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const n = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z1, x1, y1, z1, x0, y0, z0, x1, y1, z1, x0, y1, z0);
    index.push(n, n + 1, n + 2, n + 3, n + 4, n + 5);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map(() => 0), 3));
  g.setIndex(index);
  return g;
}
const DOOR = [-.5, .3, .8, .7, 1.2, .8], SKIN = [-1.8, .2, .85, 1.6, 1.3, .85], HATCH = [-1.8, .8, -.5, -1.2, 1.3, .5], BONNET = [.92, .9, -.6, 1.7, .8, .6];

describe('panels', () => {
  let r: Awaited<ReturnType<typeof initPhysics>>;
  beforeAll(async () => { r = await initPhysics(); });

  const build = () => {
    const root = new THREE.Group(), body = new THREE.Group(), scene = new THREE.Scene(), mesh = (g: THREE.BufferGeometry, name: string) => {
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ name }));
      m.name = name;
      m.castShadow = true;
      m.layers.set(1);
      // like the parts of the real car: scaled, and not in the middle
      m.scale.setScalar(2);
      m.position.set(.1, .2, 0);
      g.applyMatrix4(new THREE.Matrix4().compose(m.position, m.quaternion, m.scale).invert());
      body.add(m);
      return m;
    };
    const skin = mesh(plates([DOOR, SKIN, HATCH, DOOR.map((q, i) => i % 3 === 2 ? -q : q), BONNET]), 'carcass_2108R'), glass = mesh(plates([[-.4, .9, .7, .5, 1.25, .7], [-1.7, .9, -.5, -1.2, 1.25, .5]]), 'glass');
    const inside = mesh(plates([[-.19, .91, .71, .27, .94, .71], [.2, .7, .65, .3, .85, .65], [0, .3, .2, .3, .8, .2]]), 'salon_2'), engine = mesh(plates([[1.38, .41, -.1, 1.6, .76, .3], [1.5, .6, .45, 1.6, .7, .56]]), 'engine');
    Cutout.of(glass.geometry).mark('pane:doorRight', (_a, _b, _c, t) => t < 2).mark('pane:rear', (_a, _b, _c, t) => t >= 2);
    root.add(body);
    scene.add(root);
    return { root, body, skin, glass, inside, engine, panels: new Panels(root, body, [glass], null) };
  };
  type Car = ReturnType<typeof build>;
  const shown = (m: THREE.Mesh) => m.geometry.drawRange.count / 3;
  const own = (q: Panels, n: 'doorRight' | 'hatch') => q.panels[n].copies.reduce((sum, c) => sum + (c.mesh.visible ? c.mesh.geometry.index!.count / 3 : 0), 0);
  const whole = [10, 4, 6], counts = (c: Car) => [c.skin, c.glass, c.inside].map(shown);
  const hit = (side: 'front' | 'rear' | 'left' | 'right', kmh: number) => events.emit('damage', { ...crash(side, kmh), depth: .1, scrape: 0, pos: v(), dir: v(0, 0, -1) });
  /** A car without weight on a straight way, and what the panels do meanwhile. */
  const drive = ({ panels: q, root }: Car, speed: number, seconds: number, each: (car: Carrier) => boolean | void, tree?: THREE.Vector3) => {
    const world = createWorld(r), rigid = world.createRigidBody(r.RigidBodyDesc.dynamic().setGravityScale(0));
    world.createCollider(r.ColliderDesc.cuboid(1.9, .5, .85).setTranslation(0, .7, 0), rigid);
    if (tree) world.createCollider(r.ColliderDesc.cylinder(2, .2).setTranslation(tree.x, tree.y, tree.z));
    world.createCollider(r.ColliderDesc.heightfield(2, 2, new Float32Array(9).fill(.3), { x: 99, y: 1, z: 99 }));
    q.meet(r, world);
    const car: Carrier = { position: v(), quaternion: new THREE.Quaternion(), velocity: v(speed), body: rigid };
    rigid.setLinvel({ x: speed, y: 0, z: 0 }, true);
    for (let i = 0; i < seconds * 120; i++) {
      q.step(car, 1 / 120);
      world.step();
      const p = rigid.translation(), l = rigid.linvel();
      car.position.set(p.x, p.y, p.z);
      car.velocity.set(l.x, l.y, l.z);
      root.position.copy(car.position);
      root.updateMatrixWorld(true);
      q.update(1 / 120, car.position);
      if (each(car)) break;
    }
    return car;
  };

  it('takes whole pieces only', () => {
    const g = plates([DOOR, SKIN]), ours = piecesWithin(Uint32Array.from(g.index!.array), g.attributes.position.array as Float32Array, [-.535, .27, .5, .765, 1.325, 1]);
    expect([...ours]).toEqual([1, 1, 0, 0]);
  });

  it('cost nothing while shut, lose no triangle when open, and share the corners', () => {
    const car = build(), { panels: q, body } = car;
    expect(counts(car)).toEqual(whole);
    expect(body.children.filter((c) => c.name.startsWith('panel-')).every((c) => !c.visible)).toBe(true);
    hit('right', 60);
    expect(q.panels.doorRight.group.visible).toBe(true);
    expect([...counts(car), own(q, 'doorRight')]).toEqual([8, 2, 2, 8]);
    for (const c of q.panels.doorRight.copies) expect(c.mesh.geometry.attributes.position).toBe(c.from.geometry.attributes.position);
    // shut, it stands exactly where it was
    q.panels.doorRight.group.updateWorldMatrix(true, true);
    const c = q.panels.doorRight.copies[0];
    c.from.updateWorldMatrix(true, false);
    c.mesh.matrixWorld.elements.forEach((e, i) => expect(e).toBeCloseTo(c.from.matrixWorld.elements[i], 6));
    // the pane goes, and the frame of the sliding window with it
    events.emit('glass', { pane: 'doorRight', gone: true, force: 1, pos: v(), at: v() });
    expect(own(q, 'doorRight')).toBe(4);
    events.emit('repair', {});
    expect(counts(car)).toEqual(whole);
    expect(q.panels.doorRight.copies.every((k) => k.mesh.visible)).toBe(true);
    expect(q.panels.doorRight.group.visible).toBe(false);
    q.dispose();
  });

  it('know where a hit on an open panel lies when it is shut', () => {
    const { panels: q } = build(), door = q.hinges.all.doorRight, at = v(-.2, .7, .8), dir = v(0, 0, -1);
    expect(q.settle(at.clone(), dir)).toBe(false);
    hit('right', 60);
    door.angle = 1;
    const turn = new THREE.Quaternion().setFromAxisAngle(door.spec.axis, 1), spot = at.clone().sub(door.spec.pivot).applyQuaternion(turn).add(door.spec.pivot), push = dir.clone().applyQuaternion(turn);
    expect(spot.z).toBeGreaterThan(1.2);
    expect(q.settle(spot, push)).toBe(true);
    expect(spot.distanceTo(at)).toBeLessThan(1e-6);
    expect(push.distanceTo(dir)).toBeLessThan(1e-6);
    expect(q.settle(v(1.9, .6), dir)).toBe(false);
    q.dispose();
  });

  it('lose an open door to a tree at speed, and the car hardly feels it', () => {
    const c = build(), { panels: q, root, body } = c, door = q.hinges.all.doorRight;
    hit('right', 60);
    let slowest = 28, dents = 0;
    q.dented = (at, dir, depth) => { dents++; expect(at.z).toBeCloseTo(.8); expect(dir.z).toBe(-1); expect(depth).toBeGreaterThan(.05); };
    const car = drive(c, 28, 1, ({ velocity }) => { door.angle = 1; slowest = Math.min(slowest, velocity.x); return door.torn; }, v(12, 1.5, 1.45));
    expect(door.torn).toBe(true);
    expect(dents).toBeGreaterThan(0);
    expect(car.position.x).toBeGreaterThan(9);
    expect(slowest).toBeGreaterThan(27);
    expect(q.panels.doorRight.group.parent).toBe(root.parent);
    for (let i = 0; i < 700; i++) q.update(1 / 60, v());
    expect(q.lost[0].body.asleep).toBe(true);
    events.emit('repair', {});
    expect(q.panels.doorRight.group.parent).toBe(body);
    expect(q.panels.doorRight.copies.every((k) => k.mesh.layers.mask === k.from.layers.mask)).toBe(true);
    expect(q.lost).toEqual([]);
    q.dispose();
  });

  it('throw the bonnet clear over the roof, out of sight within a moment', () => {
    for (const speed of [12, 20, 30, 42]) {
      const c = build(), { panels: q } = c, { bonnet } = q.hinges.all;
      hit('front', 80);
      let blocked = 0, lowest = 9;
      drive(c, speed, 1.5, ({ position }) => {
        if (bonnet.angle > .1 && !bonnet.torn) blocked += 1 / 120;
        if (!bonnet.torn) return;
        const { p, q: turn, half } = q.lost[0].body;
        for (let k = 0; k < 8; k++) {
          const at = v(k & 1 ? half.x : -half.x, k & 2 ? half.y : -half.y, k & 4 ? half.z : -half.z).applyQuaternion(turn).add(p).sub(position);
          // over the windscreen and the roof
          const top = at.x < -1.2 || at.x > .85 ? 0 : at.x < .25 ? 1.37 : 1.37 - (at.x - .25) * .7;
          if (top) lowest = Math.min(lowest, at.y - top);
          if (k === 0 && at.x > 0 && at.y < 2.3) blocked += 1 / 120;
        }
      });
      expect(bonnet.torn, `${speed} m/s`).toBe(true);
      expect(lowest, `${speed} m/s`).toBeGreaterThan(0);
      if (speed >= 20) expect(blocked, `${speed} m/s`).toBeLessThan(.45);
      q.dispose();
    }
  });

  it('show the engine at work once the bonnet is off', () => {
    const { root, body, engine, panels: q } = build(), bay = new EngineBay(root, body, () => q.panels.bonnet.open), group = body.children.find((o) => o.name === 'engine-bay')!;
    bay.update(3000, 1, 1 / 60);
    expect([group.visible, shown(engine)]).toEqual([false, 4]);
    hit('front', 50);
    for (let i = 0; i < 90; i++) bay.update(3000, 1, 1 / 60);
    expect([group.visible, shown(engine)]).toEqual([true, 2]); // the tank beside it stays where it is
    let most = 0;
    for (let i = 0; i < 60; i++) { bay.update(3000, 1, 1 / 60); most = Math.max(most, Math.abs(group.rotation.z)); }
    expect(most).toBeGreaterThan(.02);
    expect(most).toBeLessThan(.05);
    const wheel = group.children.find((o) => o.name === 'pulley')!, was = wheel.rotation.z;
    bay.update(3000, 1, 1 / 60);
    expect(wheel.rotation.z).not.toBe(was);
    events.emit('repair', {});
    bay.update(900, 0, 1 / 60);
    expect([group.visible, shown(engine)]).toEqual([false, 4]);
    q.dispose();
  });
});
