// The effects (handoff §10, slice 6): the original's ARallyFxManager pools and URallyCarFxComponent
// in one object. Five pools (dust 3072, puff 512, chip 1536, spark 384, flame 256: fx.json), each one
// instanced draw; skid marks in a ring of 6144 quads; exhaust pops. main.ts makes one, calls update()
// once a frame after the physics, and setQuality() when the look's tier changes.
//
//   ?fx=0     no effect drawing at all (events still fire): for measuring what the effects cost
import { modest } from '../look/quality';
import { weather } from '../world/weather';
import * as THREE from 'three/webgpu';
import type { Vehicle } from '../sim/vehicle';
import { events } from '../game/events';
import { FX_QUALITY, Rng, type FxJson, type FxQuality } from './config';
import { Pool, chipGeometry, icosphere, quadGeometry, scrapGeometry, sparkGeometry } from './pool';
import { SkidMarks } from './skids';
import { sprayMaterial } from './spray';
import { CarFx } from './carFx';
import { Exhaust } from './exhaust';
import { BODY, dustMaterial, flameMaterial, fxU, glowMaterial, skidMaterial, solidMaterial } from './materials';

export interface FxCar {
  id: string;
  exhaust_pos_cm?: number[][];
  wheel_width_cm: number;
  length_cm: number;
}

/** What the effects read from the look each frame (look.ts Look). */
export interface FxLook {
  sun: THREE.DirectionalLight;
  sky: THREE.HemisphereLight;
  cond: { name: string; headlights: unknown };
  /** Where the camera is. */
  eye: THREE.Vector3;
}

export class Fx {
  readonly group = new THREE.Group();
  readonly pools: Record<'dust' | 'puff' | 'chip' | 'spark' | 'flame', Pool>;
  /** Stalks, needles and leaves off the wheels. */
  readonly scrap: Pool;
  /** Water off the wheels. */
  readonly spray: Pool;
  readonly skids: SkidMarks;
  readonly car: CarFx;
  readonly exhaust: Exhaust;
  enabled = true;
  quality: FxQuality = FX_QUALITY.high;
  /** Game time (s): the skid marks' clock. */
  time = 0;
  private qualityName = '';
  private readonly forward = new THREE.Vector3();
  private readonly rng = new Rng(98765);
  private offs: (() => void)[] = [];
  private veh: Vehicle | null = null;
  private pose: { pos: THREE.Vector3; rot: THREE.Quaternion } | null = null;

  constructor(scene: THREE.Scene, readonly cfg: FxJson, car: FxCar, noise: THREE.Texture, opts: { enabled?: boolean; dampAt?: (x: number, z: number) => number } = {}) {
    this.group.name = 'fx';
    this.enabled = opts.enabled ?? true;
    const { rng } = this;
    const size = (k: keyof FxJson['pools'], d: number) => Math.min(Math.max(cfg.pools?.[k]?.size ?? d, 16), 8192);
    const solid = solidMaterial(false);
    const glow = glowMaterial();
    const dust = dustMaterial(noise);
    this.pools = {
      dust: new Pool('dust', size('dust', 3072), quadGeometry(), dust, rng),
      // the puff pool keeps the rain splashes (slice 8); built now so the budget is measured with it
      puff: new Pool('puff', size('puff', 512), icosphere(1, 0.12, rng, false), solid, rng),
      chip: new Pool('chip', size('chip', 1536), chipGeometry(), solidMaterial(false, true), rng),
      spark: new Pool('spark', size('spark', 384), sparkGeometry(), glow, rng),
      // flames after the dust, so that they shine through their own smoke
      flame: new Pool('flame', size('flame', 256), quadGeometry(), flameMaterial(noise), rng),
    };
    this.scrap = new Pool('scrap', 768, scrapGeometry(), solid, rng);
    this.spray = new Pool('spray', 1024, quadGeometry(), sprayMaterial(), rng);
    this.spray.mesh.renderOrder = 1;
    this.pools.chip.mesh.castShadow = !!cfg.pools?.chip?.shadow;
    // after the scene's opaque and before its other blended things (the marks go first, at -1)
    this.pools.dust.mesh.renderOrder = 1;
    this.pools.flame.mesh.renderOrder = 2;
    this.skids = new SkidMarks(Math.max(64, cfg.skid.max_segments), skidMaterial(false), cfg.skid.lift_cm / 100);
    fxU.holdS.value = cfg.skid.hold_s;
    fxU.fadeS.value = cfg.skid.fade_s;
    this.group.add(this.skids.mesh, ...Object.values(this.pools).map((p) => p.mesh), this.spray.mesh, this.scrap.mesh);
    scene.add(this.group);
    this.group.visible = this.enabled;

    this.car = new CarFx(cfg, { dust: this.pools.dust, chip: this.pools.chip, spark: this.pools.spark, spray: this.spray, scrap: this.scrap }, this.skids, rng, car.wheel_width_cm / 100);
    if (opts.dampAt) this.car.dampAt = opts.dampAt;
    this.pools.dust.wind.set(cfg.dust.wind_cms[0] / 100, 0, cfg.dust.wind_cms[1] / 100);
    this.exhaust = new Exhaust(cfg, car.id, car.exhaust_pos_cm, car.length_cm / 100, this.pools.flame, this.pools.spark, this.pools.dust, rng);
    this.exhaust.visible = this.enabled;
    this.offs.push(
      events.on('landing', (e) => {
        if (this.enabled && this.veh) this.car.landing(this.veh, e.strength, e.surface);
      }),
      events.on('splash', (e) => {
        if (this.enabled && this.veh && e.entry) this.car.plunge(this.veh, e.pos.y);
      }),
      events.on('puddle', (e) => {
        if (this.enabled && this.veh) this.car.burst(this.veh, e.wheel, e.depth, e.strength);
      }),
      events.on('backfire', (e) => {
        if (this.enabled && this.veh && this.pose) this.exhaust.external(this.veh, e.intensity, e.antilag, this.pose.pos, this.pose.rot);
      }),
      events.on('impact', (e) => {
        if (this.enabled && this.veh && !e.again) this.car.impact(this.veh, e.pos, e.normal, e.speed, e.by ?? e.hit?.by);
      }),
      events.on('glass', (e) => {
        // laminated glass holds together: only a few splinters come off it
        if (this.enabled && this.veh) this.car.crumbs(this.veh, e.pos, e.at, e.gone ? 90 : Math.round(3 + 9 * e.force), e.gone ? (e.pane === 'windscreen' ? .55 : .32) : .05);
      }),
      events.on('mirror', (e) => {
        if (this.enabled && this.veh) this.car.crumbs(this.veh, e.pos, e.at, 7, .04);
      }),
      events.on('lamp', (e) => {
        if (this.enabled && this.veh) this.car.crumbs(this.veh, e.pos, e.at, Math.round(3 + 27 * e.force), .08);
      }),
    );
  }

  dispose(): void {
    for (const off of this.offs) off();
  }

  /** The look's tier changed: fewer particles or cheaper materials where that pays (config.ts FX_QUALITY). */
  setQuality(name: string): void {
    if (name === this.qualityName) return;
    this.qualityName = name;
    const q = (this.quality = FX_QUALITY[name] ?? FX_QUALITY.high);
    this.car.spray = q.spray;
    const cheap = modest(name);
    const old = new Set([this.pools.chip.mesh.material, this.pools.puff.mesh.material, this.skids.mesh.material]);
    const solid = solidMaterial(cheap);
    this.pools.puff.mesh.material = this.scrap.mesh.material = solid;
    this.pools.chip.mesh.material = solidMaterial(cheap, true);
    this.pools.chip.mesh.castShadow = q.chipShadows && !!this.cfg.pools?.chip?.shadow;
    this.skids.mesh.material = skidMaterial(cheap);
    for (const m of old) m.dispose();
  }

  /** A horse's hoof kicks up dry steppe. */
  readonly hoof = (x: number, y: number, z: number, vx: number, vz: number, size: number): void => {
    const { rng } = this, { tint } = this.car, shade = rng.range(.85, 1.1);
    if (!this.enabled || rng.next() < .35 + 2 * weather.wet) return;
    this.pools.dust.emit({
      x: x + rng.range(-.3, .3), y: y + .08, z: z + rng.range(-.3, .3), vx: vx * .12 + rng.range(-.5, .5), vy: rng.range(.3, .9), vz: vz * .12 + rng.range(-.5, .5),
      life: rng.range(.9, 2), size0: .3 * size, size1: rng.range(1, 1.9) * size, r: .5 * shade * tint.r, g: .4 * shade * tint.g, b: .27 * shade * tint.b,
      opacity: rng.range(.1, .22), drag: 1.6, fadeIn: .06, fadeOutStart: .2,
    });
  };

  /** Once a frame, after the physics: `pos`/`rot` = the drawn car pose. */
  update(dt: number, veh: Vehicle, pos: THREE.Vector3, rot: THREE.Quaternion, look: FxLook): void {
    this.veh = veh;
    this.pose = { pos, rot };
    this.time += dt;
    fxU.now.value = this.time;
    const tint = this.cfg.condition_tint?.[look.cond.name] ?? [1, 1, 1];
    this.car.tint.setRGB(tint[0], tint[1], tint[2]);
    this.car.night = 0;
    (fxU.sun.value as THREE.Color).copy(look.sun.color).multiplyScalar(look.sun.intensity / Math.PI);
    (fxU.sky.value as THREE.Color).copy(look.sky.color).lerp(look.sky.groundColor, 0.35).multiplyScalar(look.sky.intensity / Math.PI);
    this.exhaust.update(veh, dt, pos, rot);
    if (!this.enabled) return;
    this.car.update(veh, dt, this.time, veh.input.handbrake);
    this.pools.dust.around = { at: pos, forward: this.forward.set(1, 0, 0).applyQuaternion(rot), long: BODY.long, wide: BODY.wide, high: BODY.high };
    for (const p of Object.values(this.pools)) p.update(dt, p === this.pools.dust ? look.eye : undefined);
    this.spray.update(dt, look.eye);
    this.scrap.update(dt);
    this.skids.update();
  }

  /** Make every effect draw once on the next render (pipelines built while loading, not at the first dust). */
  warmup(): void {
    if (!this.enabled) return;
    for (const p of Object.values(this.pools)) p.warm();
    this.spray.warm();
    this.scrap.warm();
    this.skids.warm();
  }

  /** Live particles per pool and skid segments placed (checks). */
  stats(): Record<string, number> {
    return {
      ...Object.fromEntries(Object.entries(this.pools).map(([k, p]) => [k, p.alive])),
      dustSpawned: this.pools.dust.spawned, chipSpawned: this.pools.chip.spawned,
      skids: this.skids.placed, pops: this.exhaust.pops, antilag: this.exhaust.antilagPops, limiterPops: this.exhaust.limiterPops,
    };
  }
}
