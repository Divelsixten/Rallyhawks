import { readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { paneAt } from '../src/car/glazing';
import { piecesWithin } from '../src/car/panels';
import { setShape, SHAPE, SHAPES } from '../src/car/shape';
import { aimAt, SWITCHES } from '../src/car/switches';
import { BLADES, polar, spot } from '../src/car/wipers';
import { Damage } from '../src/game/damage';
import { Hinges, PANEL_NAMES } from '../src/game/hinges';
import { createArcade } from '../src/sim/arcade';
import { createWorld, initPhysics, PHYSICS_DT } from '../src/sim/physics';
import { Simulation } from '../src/sim/simulation';
import { loadCarTuning } from '../src/sim/tuning';
import { noInput, Vehicle, type DriverInput } from '../src/sim/vehicle';

const json = (f: string) => JSON.parse(readFileSync(`public/data/${f}.json`, 'utf8'));

interface Part { p: Float32Array; index: Uint32Array }
/** The triangles of the finished model, in the car's own coordinates, by the name of their material. */
async function parts(id: string): Promise<Map<string, Part>> {
  await MeshoptDecoder.ready;
  const file = readFileSync(`public/assets/cars/${id}.glb`), long = file.readUInt32LE(12), g = JSON.parse(file.subarray(20, 20 + long).toString()), bin = file.subarray(28 + long);
  const view = (i: number): Uint8Array => {
    const b = g.bufferViews[i], x = b.extensions?.EXT_meshopt_compression;
    if (!x) return Uint8Array.from(bin.subarray(b.byteOffset ?? 0, (b.byteOffset ?? 0) + b.byteLength));
    const out = new Uint8Array(x.count * x.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, x.count, x.byteStride, Uint8Array.from(bin.subarray(x.byteOffset ?? 0, (x.byteOffset ?? 0) + x.byteLength)), x.mode, x.filter);
    return out;
  };
  const found = new Map<string, Part>();
  for (const n of g.nodes) {
    if (!/^body/.test(n.name ?? '') || n.mesh === undefined) continue;
    const part = g.meshes[n.mesh].primitives[0], a = g.accessors[part.attributes.POSITION], i = g.accessors[part.indices], raw = view(a.bufferView), step = g.bufferViews[a.bufferView].byteStride ?? 6;
    const from = new DataView(raw.buffer), p = new Float32Array(a.count * 3), s = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0], q = new Quaternion(...(n.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]), v = new Vector3();
    for (let k = 0; k < a.count; k++) v.set(...[0, 1, 2].map((c) => Math.max(from.getInt16((a.byteOffset ?? 0) + k * step + 2 * c, true) / 32767, -1) * s[c]) as [number, number, number]).applyQuaternion(q).add(new Vector3(...t as [number, number, number])).toArray(p, 3 * k);
    const ids = view(i.bufferView), at = i.byteOffset ?? 0;
    found.set(g.materials[part.material].name, { p, index: Uint32Array.from(i.componentType === 5123 ? new Uint16Array(ids.buffer, at, i.count) : new Uint32Array(ids.buffer, at, i.count)) });
  }
  return found;
}

describe('the Lancia', () => {
  let model: Map<string, Part>, r: Awaited<ReturnType<typeof initPhysics>>;
  beforeAll(async () => { setShape('fulvia'); [model, r] = await Promise.all([parts('fulvia'), initPhysics()]); });
  afterAll(() => setShape('vaz2108'));
  const middles = (slot: string): Vector3[] => {
    const { p, index } = model.get(slot)!, all: Vector3[] = [];
    for (let t = 0; t < index.length; t += 3) all.push(new Vector3().fromArray(p, 3 * index[t]).add(new Vector3().fromArray(p, 3 * index[t + 1])).add(new Vector3().fromArray(p, 3 * index[t + 2])).divideScalar(3));
    return all;
  };

  it('has every window where the shape says', () => {
    const seen = new Map<string, number>();
    for (const m of middles('glass')) {
      const pane = paneAt(m.x, m.y, m.z), b = SHAPE.panes[pane];
      seen.set(pane, (seen.get(pane) ?? 0) + 1);
      for (const [v, lo, hi] of [[m.x, b[0], b[3]], [m.y, b[1], b[4]], [m.z, b[2], b[5]]]) { expect(v, `${pane} ${m.toArray()}`).toBeGreaterThan(lo - .03); expect(v, `${pane} ${m.toArray()}`).toBeLessThan(hi + .03); }
    }
    for (const pane of Object.keys(SHAPE.panes)) expect(seen.get(pane) ?? 0, pane).toBeGreaterThan(50);
  });

  it('wipes the glass and nothing beside it', () => {
    const screen = middles('glass').filter((m) => paneAt(m.x, m.y, m.z) === 'windscreen'), up = new Vector3(...SHAPE.screen.up), low = new Vector3(...SHAPE.screen.low), flat = screen.map((m) => { const d = m.clone().sub(low); return [d.z, d.dot(up), d.dot(new Vector3(up.y, -up.x, 0))]; });
    for (const f of flat) expect(Math.abs(f[2])).toBeLessThan(SHAPE.screen.deep);
    for (const b of BLADES) for (let s = 0; s <= b.swing; s += b.swing / 8) for (const far of [b.from, (b.from + b.to) / 2, b.to]) {
      const { u, v } = spot(b, s, far);
      expect(Math.min(...flat.map(([x, y]) => Math.hypot(x - u, y - v))), `${u.toFixed(2)} ${v.toFixed(2)}`).toBeLessThan(.06);
    }
    // the driver looks through what is wiped
    const { u, v } = SHAPE.sight;
    expect(BLADES.some((b) => { const a = polar(b, u, v); return a.swing > 0 && a.swing < b.swing && a.far > b.from && a.far < b.to; })).toBe(true);
  });

  it('finds the lamps', () => {
    const near = (p: readonly number[], slot: RegExp) => Math.min(...[...model.keys()].filter((k) => slot.test(k)).flatMap((k) => middles(k).map((m) => m.distanceTo(new Vector3(...p as [number, number, number])))));
    for (const [lamp, at] of Object.entries(SHAPE.lamps)) {
      expect(near(at, /outer_glass/), lamp).toBeLessThan(.05);
      expect(SHAPE.lampAt(...at)).toBe(lamp);
    }
    for (const [, x, y, z] of SHAPE.extra) expect(near([x, y, z], /chrome|outer|badges|carcass_2108R/)).toBeLessThan(.05);
  });

  it('has its switches within reach of the eye', () => {
    const eye = new Vector3(-.14, 1.06, -.343);
    for (const s of SWITCHES) expect(aimAt(eye, new Vector3(...s.at).sub(eye).normalize())?.id).toBe(s.id);
  });

  it('has its dials, lamps and display where the board has room for them', () => {
    const all = middles('salon_3'), { dials, signals, signalStep, display } = SHAPE;
    const close = (at: readonly number[], r: number) => all.filter((m) => m.distanceTo(new Vector3(...at as [number, number, number])) < r).length;
    for (const d of dials) {
      // a ring all round its face, and nothing that stands in front of it
      const ring = all.map((m) => m.clone().sub(new Vector3(...d.at))).filter((v) => v.length() > d.r - .002 && v.length() < d.r + .009);
      for (const way of [[0, 1], [0, -1], [1, 0], [-1, 0]]) expect(ring.some((v) => v.z * way[0] + v.y * way[1] > d.r * .9), `${d.name} ${way}`).toBe(true);
      const out = new Vector3(-Math.cos(SHAPE.dialLean), Math.sin(SHAPE.dialLean), 0);
      expect(all.some((m) => { const v = m.clone().sub(new Vector3(...d.at)), far = v.dot(out); return far > .001 && far < .02 && v.addScaledVector(out, -far).length() < d.r * .9; }), d.name).toBe(false);
    }
    for (let i = 0; i < 9; i++) expect(close([signals[0], signals[1], signals[2] + i * signalStep], .009), `lamp ${i}`).toBeGreaterThan(20);
    expect(close(display, .03)).toBeGreaterThan(10);
  });

  it('can take its doors, bonnet and boot lid off the body', () => {
    const { p, index } = model.get('carcass_2108R')!, got = (n: (typeof PANEL_NAMES)[number]) => piecesWithin(index, p, SHAPE.panels[n].box).reduce((a, b) => a + b, 0);
    expect(got('doorLeft')).toBeGreaterThan(900);
    expect(got('doorRight')).toBeGreaterThan(900);
    expect(got('bonnet')).toBeGreaterThan(3000);
    expect(got('hatch')).toBeGreaterThan(1000);
  });

  it('opens by the same rules', () => {
    const hinges = new Hinges(() => {});
    expect(PANEL_NAMES.map((n) => hinges.all[n].loose)).toEqual([false, false, false, false]);
    hinges.hit({ side: 'left', kmh: 60, at: new Vector3(0, .6, -.78) });
    expect(hinges.all.doorLeft.loose).toBe(true);
    for (const shape of Object.values(SHAPES)) for (const n of PANEL_NAMES) expect(Math.hypot(...shape.hinges[n].face)).toBeCloseTo(1, 6);
  });

  it('breaks the lamp it is hit on', () => {
    const d = new Damage(() => .5);
    for (let i = 0; i < 2; i++) { d.step(1); d.take({ kmh: 60, along: 0, at: new Vector3(1.97, .5, -.55), dir: new Vector3(-1, 0, 0), wide: .4, by: 'wall', pos: new Vector3() }); }
    expect(d.lamps.frontLeft).toBe(false);
    expect(d.lamps.rearLeft && d.lamps.rearRight).toBe(true);
  });

  function car() {
    const world = createWorld(r), data = json('cars/fulvia');
    world.createCollider(r.ColliderDesc.cuboid(3000, 1, 3000).setTranslation(0, -1, 0));
    const v = new Vehicle(r, world, loadCarTuning(json('cars_tuning'), data, 'fulvia'), () => 'gravel', data.wheel_pos_cm);
    v.arcade = createArcade(v);
    const sim = new Simulation(world, v);
    world.step();
    v.teleport(new Vector3(0, .02, 0), 0);
    sim.snap();
    return { v, run: (s: number, input: Partial<DriverInput>, each = () => {}) => { for (let t = 0; t < s; t += PHYSICS_DT) { sim.advance(PHYSICS_DT, { ...noInput(), digitalSteer: true, ...input }); each(); } } };
  }

  it('drives like a light rally car with front wheel drive', () => {
    const { v, run } = car();
    let t = 0, hundred = 0;
    run(.5, {});
    run(22, { throttle: 1 }, () => { t += PHYSICS_DT; if (!hundred && v.speedKmh > 100) hundred = t; });
    expect(hundred).toBeGreaterThan(5);
    expect(hundred).toBeLessThan(12);
    expect(v.speedKmh).toBeGreaterThan(130);
    expect(v.speedKmh).toBeLessThan(180);
    run(3.5, { brake: 1 });
    expect(v.speedKmh).toBeLessThan(75);
    // a bend at speed turns it, and does not turn it over
    run(2, { throttle: .6, steer: .6 });
    expect(v.up.y).toBeGreaterThan(.9);
    expect(Math.abs(v.speedKmh)).toBeGreaterThan(20);
  });
});
