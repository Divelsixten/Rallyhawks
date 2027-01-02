// What hits do to the car: the rules (game/damage.ts) and the metal (car/dents.ts), without a picture.
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Cutout } from '../src/car/cutout';
import { bend, Dents, give, refine } from '../src/car/dents';
import { Damage, dentDepth, fromCar, MOST_POWER_LOST, MOST_PULL, type Hit } from '../src/game/damage';
import { events } from '../src/game/events';
import { mulberry32 } from '../src/world/relief';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const hit = (kmh: number, at = V(1.95, .6, -.5), dir = V(-1, 0, 0), by: Hit['by'] = 'wall'): Hit => ({ kmh, along: 0, at, dir, wide: .4, by, pos: at.clone() });
const fresh = () => new Damage(mulberry32(3));
const crash = (d: Damage, h: Hit) => { d.step(1); return d.take(h); };

describe('damage', () => {
  it('never stops the car, however often it is hit', () => {
    const d = fresh(), r = mulberry32(8);
    for (let i = 0; i < 400; i++) {
      const a = r() * 6.28;
      crash(d, hit(40 + 160 * r(), V(2 * Math.cos(a), .4 + .8 * r(), .9 * Math.sin(a)), V(-Math.cos(a), 0, -Math.sin(a))));
      expect(d.power).toBeGreaterThanOrEqual(1 - MOST_POWER_LOST);
      expect(Math.abs(d.pull)).toBeLessThanOrEqual(MOST_PULL);
    }
    expect(d.power).toBeLessThan(1);
    expect(d.glass.windscreen).toBe('gone');
    expect(d.glass.doorLeft).toBe('gone');
    d.repair();
    expect(d.power).toBe(1);
    expect(d.pull).toBe(0);
    expect(Object.values(d.glass).every((g) => g === 'whole') && Object.values(d.lamps).every(Boolean)).toBe(true);
  });

  it('cracks the windscreen first and drops it after more crashes, or after a while on the road', () => {
    const car = (speed: number) => ({ position: V(5, 1, 5), quaternion: new THREE.Quaternion(), velocity: V(speed, 0, 0) }), seen: string[] = [], off = events.on('glass', (e) => { if (e.pane === 'windscreen') seen.push(e.gone ? 'gone' : 'cracked'); });
    const d = fresh();
    crash(d, hit(80));
    expect(d.glass.windscreen).toBe('cracked');
    let more = 0;
    while (d.glass.windscreen !== 'gone' && more < 20) { crash(d, hit(80)); more++; }
    expect(more).toBeGreaterThanOrEqual(2);
    expect(more).toBeLessThanOrEqual(7);
    expect(seen.filter((s) => s === 'gone')).toHaveLength(1);
    // standing still it holds, driving brings it down in a minute or three
    const e = fresh();
    for (let i = 0; i < 2; i++) crash(e, hit(80));
    for (let t = 0; t < 600; t += .1) e.step(.1, car(0));
    expect(e.glass.windscreen).toBe('cracked');
    let t = 0;
    for (; t < 600 && e.glass.windscreen === 'cracked'; t += .1) e.step(.1, car(25));
    expect(t).toBeGreaterThan(30);
    expect(t).toBeLessThan(180);
    // a mere stone chip stays one
    const f = fresh();
    crash(f, hit(56));
    for (t = 0; t < 900; t += .1) f.step(.1, car(25));
    expect(f.glass.windscreen).not.toBe('gone');
    off();
  });

  it('leaves small knocks alone and grows with the speed', () => {
    expect(crash(fresh(), hit(8))?.depth ?? 0).toBe(0);
    expect(dentDepth(30, .4)).toBeGreaterThan(.05);
    expect(dentDepth(80, .4)).toBeGreaterThan(dentDepth(30, .4) * 1.5);
    const off = fresh();
    off.level = 0;
    expect(crash(off, hit(90))).toBeNull();
  });

  it('counts a crash that arrives in pieces once', () => {
    const one = fresh(), two = fresh();
    const a = crash(one, hit(60))!.depth;
    two.step(1);
    let sum = two.take(hit(40))!.depth;
    two.step(.1);
    sum += two.take(hit(60))!.depth;
    two.step(.1);
    sum += two.take(hit(55))?.depth ?? 0;
    expect(sum).toBeCloseTo(a, 4);
  });

  it('knows its materials: earth gives way, stone takes more paint than wood', () => {
    const of = (by: Hit['by']) => crash(fresh(), hit(50, undefined, undefined, by))!;
    expect(of('earth').depth).toBeLessThan(of('wood').depth * .7);
    expect(of('stone').scrape).toBeGreaterThan(of('wood').scrape * 1.5);
    expect(of('earth').scrape).toBeLessThan(of('wood').scrape);
  });

  it('breaks the glass and the lamps near the hit, not the others', () => {
    const d = fresh(), seen: string[] = [], off = [events.on('glass', (e) => seen.push(e.pane)), events.on('lamp', (e) => seen.push(e.lamp))];
    crash(d, hit(60, V(.05, .8, -.92), V(0, 0, 1)));
    expect(d.glass.doorLeft).toBe('gone');
    expect(d.glass.doorRight).toBe('whole');
    expect(d.glass.windscreen).not.toBe('gone');
    crash(d, hit(30, V(1.95, .66, .6)));
    expect(d.lamps.frontRight).toBe(false);
    expect(d.lamps.frontLeft && d.lamps.rearLeft && d.lamps.rearRight).toBe(true);
    expect(seen).toContain('doorLeft');
    expect(seen).toContain('frontRight');
    off.forEach((f) => f());
  });

  it('pulls towards the corner that was hit', () => {
    const left = fresh(), right = fresh();
    crash(left, hit(70, V(1.95, .6, -.6)));
    crash(right, hit(70, V(1.95, .6, .6)));
    expect(left.pull).toBeLessThan(0);
    expect(right.pull).toBeCloseTo(-left.pull, 5);
  });

  it('finds the place on a car that has turned', () => {
    const q = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), Math.PI / 2), car = { position: V(10, 2, 5), quaternion: q, velocity: V(0, 0, 0) };
    const at = V(1.8, .6, .4).applyQuaternion(q).add(car.position), normal = V(-1, 0, 0).applyQuaternion(q), h = fromCar(car, 50, normal, { points: [at], by: 'wood' }, at);
    // the colliding body ends before the nose does: the dent belongs on the skin
    expect(h.at.x).toBeCloseTo(1.95, 2);
    expect(h.at.z).toBeCloseTo(.42, 2);
    expect(h.dir.x).toBeCloseTo(-1, 3);
  });
});

/** A closed box the size of the car. */
function shell() {
  const g = new THREE.BoxGeometry(3.9, .8, 1.8);
  g.translate(0, .75, 0);
  refine(g, 1, .08);
  const mesh = new THREE.Mesh(g), root = new THREE.Group();
  root.add(mesh);
  root.updateMatrixWorld(true);
  const dents = new Dents();
  dents.add(mesh, root, true, 0);
  return { dents, g, before: Float32Array.from(g.attributes.position.array) };
}
const area = (g: THREE.BufferGeometry) => {
  const p = g.attributes.position, i = g.index!, a = V(0, 0, 0), b = V(0, 0, 0), c = V(0, 0, 0);
  let sum = 0;
  for (let t = 0; t < i.count; t += 3) {
    a.fromBufferAttribute(p, i.getX(t)); b.fromBufferAttribute(p, i.getX(t + 1)); c.fromBufferAttribute(p, i.getX(t + 2));
    sum += b.sub(a).cross(c.sub(a)).length() / 2;
  }
  return sum;
};

describe('dents', () => {
  it('splits large triangles without changing the surface', () => {
    const plain = new THREE.BoxGeometry(3.9, .8, 1.8), fine = plain.clone();
    refine(fine, 1, .1);
    expect(area(fine)).toBeCloseTo(area(plain), 3);
    const p = fine.attributes.position, i = fine.index!;
    for (let t = 0; t < i.count; t++) {
      const a = i.getX(t), b = i.getX(t % 3 === 2 ? t - 2 : t + 1);
      expect(Math.hypot(p.getX(a) - p.getX(b), p.getY(a) - p.getY(b), p.getZ(a) - p.getZ(b))).toBeLessThan(.101);
    }
  });

  it('pushes the metal in near the hit only, and never further than it may go', () => {
    const { dents, g, before } = shell();
    for (let k = 0; k < 60; k++) dents.hit(V(1.95, .6, -.5), V(-1, 0, 0), .3, .4, k);
    dents.step(Infinity);
    const p = g.attributes.position.array;
    let most = 0;
    for (let i = 0; i < p.length; i += 3) {
      const far = Math.hypot(p[i] - before[i], p[i + 1] - before[i + 1], p[i + 2] - before[i + 2]);
      expect(Number.isFinite(far)).toBe(true);
      expect(far).toBeLessThanOrEqual(give(before[i], before[i + 1], before[i + 2]) + 1e-4);
      if (before[i] < 0) expect(far).toBe(0);
      most = Math.max(most, far);
    }
    expect(most).toBeGreaterThan(.15);
    expect(dents.list.length).toBeLessThan(21);
  });

  it('leaves room for wheels and people', () => {
    expect(give(0, .8, 0)).toBeLessThan(.03);
    expect(give(1.225, .5, .8)).toBeLessThan(.06);
    expect(give(1.9, .6, 0)).toBeGreaterThan(.25);
  });

  it('bends in large faces, not in ripples', () => {
    const list = [{ at: V(0, .7, -.9), dir: V(0, 0, 1), depth: .1, wide: .4, seed: 4 }];
    // along a line across the dent the metal goes in and out again, with a fold or two on the way
    let turns = 0, last = 0, was = 0;
    for (let x = -.7; x <= .7; x += .01) {
      const z = bend(list, x, .7, -.9).z, way = Math.sign(Math.round((z - was) * 2e3));
      if (way && last && way !== last) turns++;
      if (way) last = way;
      was = z;
    }
    expect(turns).toBeLessThanOrEqual(4);
  });

  it('turns the normals with the metal, and repair puts all of it back', () => {
    const { dents, g, before } = shell(), straight = Float32Array.from(g.attributes.normal.array);
    dents.hit(V(1.95, .7, 0), V(-1, 0, 0), .25, .4, 2);
    dents.scrape(V(1.95, .7, 0), V(-1, 0, 0), .8, .5, .5);
    dents.step(Infinity);
    const n = g.attributes.normal;
    let turned = 0;
    for (let i = 0; i < n.count; i++) {
      expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 3);
      if (Math.abs(n.getX(i) - straight[3 * i]) > .1) turned++;
    }
    expect(turned).toBeGreaterThan(10);
    expect(Math.max(...g.attributes.aHarm.array)).toBeGreaterThan(100);
    dents.repair();
    expect([...g.attributes.position.array]).toEqual([...before]);
    expect([...n.array]).toEqual([...straight]);
    expect(Math.max(...g.attributes.aHarm.array)).toBe(0);
  });

  it('shows all parts bent in the same frame, and dents and mends itself at the start without a trace', () => {
    const root = new THREE.Group(), dents = new Dents(), meshes = [-.6, 0, .6].map((z) => {
      const g = new THREE.BoxGeometry(3.9, .8, .6);
      g.translate(0, .75, z);
      refine(g, 1, .08);
      return new THREE.Mesh(g);
    });
    root.add(...meshes);
    root.updateMatrixWorld(true);
    for (const m of meshes) dents.add(m, root, true, 0);
    const was = meshes.map((m) => [...m.geometry.attributes.position.array]), versions = () => meshes.map((m) => (m.geometry.attributes.position as THREE.BufferAttribute).version);
    const start = versions(), changes: number[] = [];
    dents.hit(V(1.95, .7, 0), V(-1, 0, 0), .25, 1.6, 2);
    for (let frames = 0, old = start; dents.busy && frames < 500; frames++) {
      dents.step(.2);
      const now = versions();
      changes.push(now.filter((v, i) => v !== old[i]).length);
      old = now;
    }
    expect(changes.filter((n) => n)).toEqual([3]);
    dents.repair();
    dents.rehearse();
    expect(dents.list.length).toBe(0);
    meshes.forEach((m, k) => { const p = m.geometry.attributes.position.array; for (let i = 0; i < p.length; i++) if (Math.abs(p[i] - was[k][i]) > 1e-5) throw new Error(`corner ${i} of ${k} has moved`); });
  });

  it('works in small portions', () => {
    const { dents } = shell();
    dents.hit(V(1.95, .7, 0), V(-1, 0, 0), .25, .6, 2);
    let frames = 0;
    while (dents.busy && frames++ < 500) dents.step(.2);
    expect(dents.busy).toBe(false);
  });
});

describe('cutout', () => {
  it('hides and shows triangles for several reasons at once', () => {
    const g = new THREE.BoxGeometry(1, 1, 1), c = Cutout.of(g).mark('a', (_a, _b, _c, t) => t < 4).mark('b', (_a, _b, _c, t) => t >= 2 && t < 6);
    expect(Cutout.of(g)).toBe(c);
    c.hide('a', true);
    expect(g.drawRange.count).toBe(8 * 3);
    c.hide('b', true);
    expect(g.drawRange.count).toBe(6 * 3);
    c.hide('a', false);
    expect(g.drawRange.count).toBe(8 * 3);
    c.hide('b', false);
    expect([...g.index!.array]).toEqual([...c.whole]);
    expect(c.take('b').length).toBe(4 * 3);
  });
});
