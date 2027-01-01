import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { CarFx } from '../src/fx/carFx';
import { Rng, type FxJson } from '../src/fx/config';
import { Pool, chipGeometry, quadGeometry, scrapGeometry, type Spawn } from '../src/fx/pool';
import { SkidMarks } from '../src/fx/skids';
import type { Vehicle } from '../src/sim/vehicle';

const cfg = JSON.parse(readFileSync('public/data/fx.json', 'utf8')) as FxJson, mat = new THREE.MeshBasicNodeMaterial();

/** One second of driving at this speed: everything that the wheels threw. */
function second(o: { kmh?: number; wet?: number; deep?: number; surface?: string; slide?: number }) {
  const wheel = (x: number, z: number) => ({ inContact: true, surface: o.surface ?? 'gravel', contactPoint: new THREE.Vector3(x, 0, z), normal: new THREE.Vector3(0, 1, 0), latSlipCms: o.slide ?? 0, longSlipCms: 0, soilEarth: -1, deep: o.deep ?? 0 });
  const v = {
    position: new THREE.Vector3(), velocity: new THREE.Vector3((o.kmh ?? 90) / 3.6, 0, 0), forward: new THREE.Vector3(1, 0, 0), right: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0),
    wheels: [wheel(1.2, -.7), wheel(1.2, .7), wheel(-1.2, -.7), wheel(-1.2, .7)], wheelsInContact: 4, speedKmh: o.kmh ?? 90, wet: o.wet ?? 0,
  } as unknown as Vehicle;
  const pool = (name: string, size: number, g: THREE.BufferGeometry) => new Pool(name, size, g, mat, new Rng(5)), seen = { dust: [] as Spawn[], spray: [] as Spawn[], chip: [] as Spawn[] };
  const pools = { dust: pool('dust', 3072, quadGeometry()), chip: pool('chip', 1536, chipGeometry()), spark: pool('spark', 384, chipGeometry()), spray: pool('spray', 1024, quadGeometry()), scrap: pool('scrap', 768, scrapGeometry()) };
  for (const k of ['dust', 'spray', 'chip'] as const) { const emit = pools[k].emit.bind(pools[k]); pools[k].emit = (s) => { seen[k].push({ ...s }); emit(s); }; }
  const skids = new SkidMarks(256, mat, .025), fx = new CarFx(cfg, pools, skids, new Rng(8), .19);
  for (let i = 0; i < 60; i++) { for (const w of v.wheels) w.contactPoint.x += .2; fx.update(v, 1 / 60, i / 60, false); }
  return { ...seen, skids: skids.placed, fx, v };
}
const thick = (list: Spawn[]) => list.reduce((sum, s) => sum + (s.opacity ?? 1), 0);

describe('wheels in the rain', () => {
  it('turn the dust into a haze of water that grows with speed', () => {
    const dry = second({}), slow = second({ wet: 1, kmh: 40 }), fast = second({ wet: 1, kmh: 120 }), mud = second({ wet: 1, kmh: 120, surface: 'grass' });
    expect(dry.spray.length).toBe(0);
    const blue = (s: Spawn) => s.b / s.r;
    expect(Math.min(...fast.dust.map(blue))).toBeGreaterThan(Math.max(...dry.dust.map(blue)));
    expect(thick(fast.dust)).toBeGreaterThan(thick(slow.dust) * 3);
    expect(thick(mud.dust)).toBeLessThan(thick(fast.dust) * .3);
  });

  it('throw more mud when they slide, and hardly mark wet concrete', () => {
    expect(second({ wet: 1, slide: 700 }).chip.length).toBeGreaterThan(second({ slide: 700 }).chip.length * 2);
    expect(second({ slide: 400, surface: 'tarmac' }).skids).toBeGreaterThan(20);
    expect(second({ slide: 400, surface: 'tarmac', wet: 1 }).skids).toBe(0);
  });

  it('throw the water of a puddle out to both sides, brown off soil, clear off concrete', () => {
    const on = second({ wet: .8, deep: .05 }), few = second({ wet: .8, deep: .01 }), slab = second({ wet: .8, deep: .05, surface: 'tarmac' });
    const sheets = on.spray.filter((s) => Math.abs(s.vz) > 1.5), left = sheets.filter((s) => s.vz < 0).length / sheets.length;
    expect(on.spray.length).toBeGreaterThan(200);
    expect(on.spray.length).toBeLessThan(900); // the pool holds them all
    expect(on.spray.length).toBeGreaterThan(few.spray.length * 1.5);
    expect(left).toBeGreaterThan(.4);
    expect(left).toBeLessThan(.6);
    const brown = (list: Spawn[]) => list.reduce((sum, s) => sum + s.r - s.b, 0) / list.length;
    expect(brown(on.spray)).toBeGreaterThan(brown(slab.spray) * 2);
    const { fx, v, spray, chip } = on, drops = spray.length, lumps = chip.length;
    fx.burst(v, 0, .05, .8);
    expect(spray.length - drops).toBeGreaterThan(10);
    expect(chip.length).toBeGreaterThan(lumps);
  });
});
