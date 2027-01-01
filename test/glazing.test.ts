import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { CrackPicture, Glazing, inSight, paneAt } from '../src/car/glazing';
import { LampGlass, pieces } from '../src/car/lampGlass';
import { CarFx } from '../src/fx/carFx';
import { Rng, type FxJson } from '../src/fx/config';
import type { Pool, Spawn } from '../src/fx/pool';
import type { SkidMarks } from '../src/fx/skids';
import type { Vehicle } from '../src/sim/vehicle';

type P = [number, number, number];
/** The VAZ's windows as plain quads. */
const WINDOWS: Record<string, P[]> = {
  windscreen: [[.82, .94, -.66], [.82, .94, .66], [.27, 1.33, .5], [.27, 1.33, -.5]],
  rear: [[-1.77, .89, -.58], [-1.77, .89, .58], [-1.2, 1.3, .44], [-1.2, 1.3, -.44]],
  doorLeft: [[-.42, .86, -.75], [.53, .86, -.75], [.06, 1.27, -.57], [-.42, 1.27, -.57]],
  doorRight: [[-.42, .86, .75], [.53, .86, .75], [.06, 1.27, .57], [-.42, 1.27, .57]],
  quarterLeft: [[-1.5, .86, -.69], [-.6, .86, -.73], [-.6, 1.24, -.57], [-1.18, 1.24, -.55]],
  quarterRight: [[-1.5, .86, .69], [-.6, .86, .73], [-.6, 1.24, .57], [-1.18, 1.24, .55]],
};
const mesh = (quads: P[][], name = '') => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(quads.flat(2), 3));
  g.setIndex(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => 4 * i + k)));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
  m.material.name = name;
  return m;
};
const lamp = (x: number) => mesh([-.55, .55].flatMap((z) => Array.from({ length: 64 }, (_, i): P[] => {
  const y = .58 + .02 * (i >> 3), s = z - .12 + .03 * (i & 7);
  return [[x, y, s], [x, y, s + .03], [x, y + .02, s + .03], [x, y + .02, s]];
})), 'outer_glass');
const drawn = (m: THREE.Mesh) => m.geometry.drawRange.count / 3;
const build = () => {
  const glass = mesh(Object.values(WINDOWS)), overlay = mesh(Object.values(WINDOWS)), lamps = [lamp(1.8), lamp(-1.84)];
  // one sticker on the left quarter window, one on the door's metal
  const decal = mesh([[[-1, 1, -.657], [-.9, 1, -.657], [-.9, 1.05, -.635], [-1, 1.05, -.635]], [[-.1, .6, -.8], [.1, .6, -.8], [.1, .7, -.8], [-.1, .7, -.8]]]);
  return { glass, overlay, lamps, decal, glazing: new Glazing(glass, [overlay], lamps, [decal]) };
};
const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

describe('broken glass', () => {
  it('knows every window by its place', () => {
    for (const [name, quad] of Object.entries(WINDOWS)) {
      const mid = quad.reduce((s, p) => s.add(at(...p)), at(0, 0, 0)).divideScalar(4);
      for (const p of quad) expect(paneAt(...mid.clone().lerp(at(...p), .9).toArray()), name).toBe(name);
    }
  });

  it('loses the sun strip with the windscreen, but not the seal', () => {
    const strip: P[] = [[.34, 1.283, -.5], [.34, 1.283, .5], [.28, 1.325, .5], [.28, 1.325, -.5]];
    for (const [name, left] of [['stickers', 0], ['outer', 2]] as const) {
      const m = mesh([strip], name), glazing = new Glazing(mesh(Object.values(WINDOWS)), [], [], [m]);
      glazing.lose('windscreen');
      expect(drawn(m), name).toBe(left);
    }
  });

  it('loses one window with what sticks to it, and no other', () => {
    const { glass, overlay, decal, glazing } = build();
    expect(glazing.cracks.visible).toBe(false);
    glazing.lose('quarterLeft');
    expect(drawn(glass)).toBe(10);
    expect(drawn(overlay)).toBe(10);
    expect(drawn(decal)).toBe(2);
    const teeth = drawn(glazing.cracks);
    expect(teeth).toBeGreaterThan(20);
    expect(glazing.cracks.visible).toBe(true);
    glazing.lose('rear');
    expect(drawn(glass)).toBe(8);
    expect(drawn(glazing.cracks)).toBeGreaterThan(teeth);
    // the windscreen takes its cracks along and leaves splinters round the edge only
    glazing.hit('windscreen', at(.6, 1.1, .3), 1);
    glazing.step();
    const webbed = drawn(glazing.cracks), before = drawn(overlay);
    glazing.lose('windscreen');
    expect([drawn(glass), drawn(overlay)]).toEqual([6, before - 2]);
    expect(drawn(glazing.cracks)).toBeGreaterThan(webbed);
    const p = glazing.cracks.geometry.getAttribute('position'), index = glazing.cracks.geometry.index!, rim = new THREE.Box3(at(.4, .98, -.35), at(.7, 1.28, .35)), v = new THREE.Vector3();
    for (let i = 0; i < 3 * drawn(glazing.cracks); i++) expect(rim.containsPoint(v.fromBufferAttribute(p, index.getX(i)))).toBe(false);
    glazing.hit('windscreen', at(.6, 1.1, .3), 1); // nothing left to crack
    glazing.step();
    expect(glazing.webs).toHaveLength(1);
    glazing.reset();
    expect([drawn(glass), drawn(overlay), drawn(decal)]).toEqual([12, 12, 4]);
    expect(glazing.cracks.visible).toBe(false);
  });

  const area = (m: THREE.Mesh) => {
    const p = m.geometry.getAttribute('position'), t = new THREE.Triangle(), { count } = m.geometry.drawRange;
    let a = 0;
    for (let i = 0; i < count; i += 3) { t.setFromAttributeAndIndices(p as THREE.BufferAttribute, i, i + 1, i + 2); a += t.getArea(); }
    return a;
  };

  it('breaks every lamp on its own, from cracks to a few shards, without adding glass', () => {
    const { lamps: [front, rear], glazing } = build(), whole = drawn(front), [shards] = glazing.shards.children as THREE.Mesh[], full = .24 * .16;
    expect(glazing.lamp('frontRight')).toEqual({ stage: 'whole', glow: 1, scatter: 0, seed: 0 });
    expect(shards.visible).toBe(false);
    const from = at(1.9, .7, .6);
    expect(glazing.breakLamp('frontRight', from, .2)).toBe('cracked');
    glazing.settle();
    expect(drawn(front)).toBe(whole / 2);
    expect(drawn(rear)).toBe(whole);
    expect(area(shards)).toBeCloseTo(full, 3);
    const { glow } = glazing.lamp('frontRight');
    expect(glazing.breakLamp('frontRight', from, .5)).toBe('holed');
    glazing.settle();
    const holed = area(shards);
    expect(holed).toBeLessThan(full * .97);
    expect(holed).toBeGreaterThan(full * .4);
    expect(glazing.lamp('frontRight').glow).toBeLessThan(glow);
    expect(glazing.breakLamp('frontRight', from, 1)).toBe('dead');
    glazing.settle();
    expect(area(shards)).toBeLessThan(full * .6);
    expect(glazing.lamp('frontRight').glow).toBe(0);
    expect(glazing.lamp('frontLeft').stage).toBe('whole');
    glazing.reset();
    expect([drawn(front), shards.visible, glazing.lamp('frontRight').glow]).toEqual([whole, false, 1]);
  });

  it('finds the extra lamps among other parts, and shows their mirrors only once there is a hole', () => {
    const disc = (x: number, y: number, z: number, r: number): P[] => [[x, y - r, z - r], [x, y - r, z + r], [x, y + r, z + r], [x, y + r, z - r]];
    const mixed = mesh([disc(2.07, .58, -.195, .04), disc(2.07, .39, .295, .04), disc(1.5, .5, 0, .3)], 'lights'), lamps = new LampGlass([mixed], new THREE.MeshBasicMaterial()), mirrors = lamps.group.getObjectByName('lamp-bowls')!;
    expect(lamps.hit('extraLeftTop', at(2.07, .6, -.2), .2)).toBe('cracked');
    lamps.settle();
    expect([drawn(mixed), mirrors.visible]).toEqual([4, false]);
    lamps.hit('extraLeftTop', at(2.07, .6, -.2), .6);
    lamps.settle();
    expect(mirrors.visible).toBe(true);
    expect(lamps.state('extraRightLow').stage).toBe('whole');
  });

  it('sends a mended lamp to the graphics card even if the next one breaks first, and cuts one lamp a frame', () => {
    const { lamps: [front], glazing } = build(), from = (z: number) => at(1.9, .6, z), edges = glazing.shards.getObjectByName('lamp-cracks') as THREE.Mesh, pos = edges.geometry.getAttribute('position') as THREE.BufferAttribute;
    glazing.breakLamp('frontLeft', from(-.55), .5);
    glazing.step();
    const [sent] = pos.updateRanges;
    expect(pos.array.subarray(sent.start, sent.start + sent.count).some((v) => v !== 0)).toBe(true);
    pos.clearUpdateRanges(); // as the renderer does after sending
    glazing.reset();
    glazing.breakLamp('frontRight', from(.55), .5);
    glazing.step();
    expect(pos.updateRanges.some((r) => r.start === sent.start)).toBe(true);
    expect(pos.array.subarray(sent.start, sent.start + sent.count).every((v) => v === 0)).toBe(true);
    glazing.reset();
    const whole = drawn(front);
    glazing.breakLamp('frontLeft', from(-.55), 1);
    glazing.breakLamp('frontRight', from(.55), 1);
    glazing.step();
    const one = drawn(front);
    glazing.step();
    expect(whole - one).toBeGreaterThan(0);
    expect(one - drawn(front)).toBeGreaterThan(0);
  });

  it('breaks no two lamps alike', () => {
    const box = new THREE.Box3(at(1.8, .58, -.1), at(1.8, .74, .1)), cut = (seed: number) => JSON.stringify(pieces({ at: at(1.8, .66, 0), harm: .6, seed }, box).map((p) => p.corners));
    expect(cut(1)).not.toBe(cut(2));
    expect(cut(1)).toBe(cut(1));
  });

  it('lets the cracks grow with every hit, also in the same place', () => {
    const { glazing } = build(), { picture } = glazing, amount = () => { let n = 0; for (let i = 2; i < picture.px.length; i += 4) n += picture.px[i] > 40 ? 1 : 0; return n; };
    let last = 0;
    for (const force of [.1, .4, .8]) {
      glazing.hit('windscreen', at(.6, 1.1, .3), force);
      glazing.step();
      expect(amount()).toBeGreaterThan(last * 1.3);
      last = amount();
    }
    expect(glazing.webs).toHaveLength(1);
    glazing.hit('doorLeft', at(0, 1, -.7), 1); // tempered: whole or gone
    expect(glazing.webs).toHaveLength(1);
    for (let i = 0; i < 20; i++) { glazing.hit('windscreen', at(.6, .95 + .018 * i, Math.sin(i * 7) * .6), 1); glazing.step(); }
    expect(glazing.webs.length).toBeLessThanOrEqual(5);
    glazing.reset();
    expect(amount()).toBe(0);
  });

  it('never takes the road from the driver', () => {
    const { glazing } = build(), { picture } = glazing, mean = (inside: boolean) => {
      let line = 0, milk = 0, n = 0;
      for (let u = -.64; u < .1; u += .002) for (let v = .08; v < .42; v += .002) if (inside === inSight(u, v) > .1) { const p = picture.at(u, v); line += p.line; milk += p.milk; n++; }
      return { line: line / n, milk: milk / n };
    };
    for (let k = 0; k < 4; k++) for (const [y, z] of [[1.09, -.35], [1.05, -.6], [1.15, -.1], [1, -.3], [1.09, .1], [1.2, -.35]]) { glazing.hit('windscreen', at(.6, y, z), 1); glazing.step(); }
    for (const w of glazing.webs) expect(inSight(w.u, w.v)).toBe(0);
    const road = mean(true), around = mean(false);
    expect(road.line).toBeLessThan(.06);
    expect(road.milk).toBeLessThan(.01);
    expect(around.line).toBeGreaterThan(road.line * 2);
  });

  it('draws inside its picture wherever the web sits', () => {
    const p = new CrackPicture();
    for (const u of [-.7, 0, .7]) for (const v of [0, .7]) p.draw({ u, v, force: 1.5, seed: 9 });
    expect(p.px).toHaveLength(1536 * 768 * 4);
  });

  it('throws crumbs outwards and lets them come to rest on the ground', () => {
    const out: Spawn[] = [], pool = { emit: (s: Spawn) => out.push(s) } as unknown as Pool;
    const fx = new CarFx({} as FxJson, { dust: pool, chip: pool, spark: pool }, {} as SkidMarks, new Rng(3), .2);
    const veh = { position: at(0, 5, 0), velocity: at(20, 0, 0), forward: at(1, 0, 0), right: at(0, 0, 1), wheels: [{ inContact: true, contactPoint: at(1, 4.9, 0) }] } as unknown as Vehicle;
    fx.crumbs(veh, at(0, 6, -.7), at(0, 1, -.7), 60, .3);
    expect(out).toHaveLength(60);
    const mean = (f: (s: Spawn) => number) => out.reduce((n, s) => n + f(s), 0) / 60;
    expect(mean((s) => s.vz)).toBeLessThan(-.8);
    expect(mean((s) => s.vx)).toBeGreaterThan(12);
    for (const s of out) { expect(s.floorY).toBeCloseTo(4.908, 3); expect(s.size0).toBeLessThan(.02); }
  });
});
