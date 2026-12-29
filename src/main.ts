// Rallyhawks Playground: 1 car (swift), clear warm daytime lighting, rolling-hills rally loop,
// and dense WebGPU/TSL wind-swept grass.
import './style.css';
import * as THREE from 'three/webgpu';
import { load, loadCar, type CameraData } from './data';
import { loadCarModel } from './car/carModel';
import { ChaseCamera } from './camera/chaseCamera';
import { Controls } from './input/controls';
import { FrameHud } from './hud/frameHud';
import { PlaygroundHud } from './hud/playgroundHud';
import { createWorld, initPhysics } from './sim/physics';
import { loadCarTuning } from './sim/tuning';
import { Vehicle } from './sim/vehicle';
import { Simulation } from './sim/simulation';
import { createArcade } from './sim/arcade';
import { Look } from './look/look';
import type { ConditionsJson } from './look/conditions';
import { QUALITY } from './look/quality';
import { AUTO_DEFAULTS, AutoQuality, initialRung } from './look/autoQuality';
import { Fx } from './fx/fx';
import type { FxJson } from './fx/config';
import { CarEvents, mainSurface } from './game/carEvents';
import { createRenderer, dofOptions, gpuName, lookOverrides, type DofJson } from './boot';
import { buildPlayground } from './world/playground';
import { GrassField } from './world/grass';
import { startPlaygroundAudio } from './audio';

const CAR_ID = 'swift';
const params = new URLSearchParams(location.search);

async function main() {
  if (params.get('hud') === '0') document.body.classList.add('no-hud');
  let showDebug = params.has('debug');
  document.body.classList.toggle('no-debug', !showDebug);

  const qParam = params.get('quality');
  const pinnedQuality = qParam && QUALITY[qParam] ? qParam : null;
  const { renderer, backend } = await createRenderer(params, !pinnedQuality);

  const [camCfg, car, tuningJson, rapier, conditions, fxCfg] = await Promise.all([
    load<CameraData & { dof: DofJson }>('camera.json'),
    loadCar(CAR_ID),
    load<Record<string, unknown>>('cars_tuning.json'),
    initPhysics(),
    load<ConditionsJson>('conditions.json'),
    load<FxJson>('fx.json'),
  ]);

  const scene = new THREE.Scene();
  const world = createWorld(rapier);
  const playground = buildPlayground(rapier, world);
  scene.add(playground.group);

  const model = await loadCarModel(car);
  scene.add(model.root);
  const tuning = loadCarTuning(tuningJson, car as unknown as Record<string, unknown>, CAR_ID);
  const vehicle = new Vehicle(rapier, world, tuning, playground.surfaceAt, car.wheel_pos_cm);
  const arcade = createArcade(vehicle);
  vehicle.arcade = arcade;
  const sim = new Simulation(world, vehicle);

  const spawn = () => {
    const p = playground.spawn();
    vehicle.teleport(p.position, p.yawDeg);
    sim.snap();
  };
  spawn();

  const chase = new ChaseCamera(camCfg, innerWidth / innerHeight);
  const gpu = gpuName(renderer);
  const pixels = innerWidth * innerHeight * renderer.getPixelRatio() ** 2;
  const auto = pinnedQuality ? null : new AutoQuality(initialRung(gpu, pixels), AUTO_DEFAULTS);
  const startTier = pinnedQuality ?? auto!.current.tier;
  const startScale = params.has('scale') ? Math.min(Math.max(Number(params.get('scale')) || 1, 0.25), 1) : (auto ? auto.current.scale : 1);

  const look = new Look(renderer, scene, chase.camera, conditions, {
    quality: startTier,
    scale: startScale,
    post: params.get('post') !== '0',
    override: lookOverrides(params),
    dof: dofOptions(camCfg.dof, params),
  });
  look.setCondition('afternoon');

  const grass = new GrassField(playground.maskTex, look.quality.grassGrid);
  scene.add(grass.mesh);

  const fx = new Fx(scene, fxCfg, { ...(car as unknown as { exhaust_pos_cm?: number[][]; wheel_width_cm: number; length_cm: number }), id: CAR_ID }, { enabled: params.get('fx') !== '0' });
  fx.setQuality(look.qualityName);
  const carEvents = new CarEvents();

  look.onQuality = (q, name) => {
    grass.setDensity(q.grassGrid);
    fx.setQuality(name);
  };

  // Warm shaders once before hiding the boot screen
  const carFwd = new THREE.Vector3(1, 0, 0).applyQuaternion(sim.renderRot);
  const camDir = new THREE.Vector3();
  const toSun = new THREE.Vector3();
  chase.update(0, { position: sim.renderPos, forward: carFwd, velocity: vehicle.velocity });
  chase.camera.getWorldDirection(camDir).setY(0).normalize();
  toSun.copy(look.cond.sun.dir).negate();
  grass.update(sim.renderPos, camDir, toSun);
  look.update(0, sim.renderPos, innerWidth, innerHeight);
  fx.warmup();
  look.render();

  const controls = new Controls();
  const pgHud = new PlaygroundHud(document.body);
  const debugHud = new FrameHud(document.body, backend);
  void startPlaygroundAudio(vehicle, CAR_ID, chase.camera, params).catch(() => {});

  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyP') look.setPost(!look.post.enabled);
    if (e.code === 'F3') {
      e.preventDefault();
      showDebug = !showDebug;
      document.body.classList.toggle('no-debug', !showDebug);
    }
  });

  const onResize = () => {
    renderer.setSize(innerWidth, innerHeight);
    chase.camera.aspect = innerWidth / innerHeight;
    chase.camera.updateProjectionMatrix();
  };
  addEventListener('resize', onResize);

  // Fade out the boot curtain once the first frame is rendered
  const boot = document.getElementById('boot');
  if (boot) {
    boot.classList.add('gone');
    setTimeout(() => boot.remove(), 500);
  }

  let last = performance.now();
  const tick = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;

    const { input, actions } = controls.poll();
    if (actions.has('camera')) chase.cycle();
    if (actions.has('recover')) spawn();

    sim.advance(dt, input, (stepDt, inp) => {
      carEvents.step(vehicle, stepDt);
      return inp;
    });

    model.root.position.copy(sim.renderPos);
    model.root.quaternion.copy(sim.renderRot);
    model.pose(vehicle.wheelAngleDeg * (Math.PI / 180), vehicle.wheels);

    carFwd.set(1, 0, 0).applyQuaternion(sim.renderRot);
    chase.update(dt, { position: sim.renderPos, forward: carFwd, velocity: vehicle.velocity });
    chase.camera.getWorldDirection(camDir).setY(0).normalize();
    toSun.copy(look.cond.sun.dir).negate();
    grass.update(sim.renderPos, camDir, toSun);
    look.update(dt, sim.renderPos, innerWidth, innerHeight);
    fx.update(dt, vehicle, sim.renderPos, sim.renderRot, look);

    const renderStart = performance.now();
    look.render();
    const renderMs = performance.now() - renderStart;

    if (auto) {
      const next = auto.frame(dt * 1000, 0);
      if (next) look.setQuality(next.tier, next.scale);
    }

    pgHud.update(vehicle.speedKmh, vehicle.gear, mainSurface(vehicle));
    if (showDebug) {
      debugHud.extra = `${CAR_ID} · ${look.qualityName} · ${chase.presetName} · sim ${sim.lastStepMs.toFixed(1)} ms · draw ${renderMs.toFixed(1)} ms · ${renderer.info.render.calls} calls · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tris`;
      debugHud.frame(now, innerWidth, innerHeight);
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

main().catch((err) => {
  console.error(err);
  const boot = document.getElementById('boot');
  if (boot) boot.remove();
  const pre = document.createElement('pre');
  pre.id = 'fatal';
  pre.textContent = String(err?.stack ?? err);
  document.body.appendChild(pre);
});
