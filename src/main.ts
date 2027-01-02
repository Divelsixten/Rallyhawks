// Rallyhawks — a rally circuit in the Kazakh Altai: real terrain, wind-swept steppe grass,
// a lake, a village, and lenient crest-jumping physics.
import './style.css';
import * as THREE from 'three/webgpu';
import { get, load, loadCar, prefetch, publicUrl, type CameraData, type CarData } from './data';
import { BodyLean } from './car/bodyLean';
import { loadCarModel } from './car/carModel';
import { Instruments } from './car/instruments';
import { Driver } from './car/driver';
import { Passenger } from './car/passenger';
import { ChaseCamera, type CarState } from './camera/chaseCamera';
import { clearOfHouses } from './camera/walls';
import { Controls } from './input/controls';
import { MouseLook } from './input/mouseLook';
import { FrameHud } from './hud/frameHud';
import { PauseMenu } from './hud/pauseMenu';
import { PlaygroundHud } from './hud/playgroundHud';
import { pause } from './game/pause';
import { Recorder } from './hud/recorder';
import { createWorld, initPhysics } from './sim/physics';
import { loadCarTuning } from './sim/tuning';
import { noInput, Vehicle } from './sim/vehicle';
import { stop, stopped } from './hud/notice';
import { LONGEST_FRAME, Simulation } from './sim/simulation';
import { createArcade } from './sim/arcade';
import { Look } from './look/look';
import type { ConditionsJson } from './look/conditions';
import { lampU } from './look/lamps';
import { postU } from './look/post';
import { modest, pixelRatio, QUALITY } from './look/quality';
import { AUTO_DEFAULTS, AutoQuality, discrete, initialRung, remember, remembered } from './look/autoQuality';
import { Fx } from './fx/fx';
import type { FxJson } from './fx/config';
import { Rain } from './fx/rain';
import { RainOnCar } from './car/rainOnCar';
import { CarEvents, mainSurface } from './game/carEvents';
import { events as fxEvents } from './game/events';
import { Damage, fromCar, type Hit } from './game/damage';
import { createRenderer, dofOptions, gpuName, lookOverrides, type DofJson } from './boot';
import { attachCircuit } from './game/circuit';
import { GroundFeel } from './game/groundFeel';
import { Glance } from './look/glance';
import { Mirror } from './look/mirror';
import { steady } from './look/steady';
import { Horses } from './world/horses';
import { buildAhead } from './look/ahead';
import { showEverything } from './look/warm';
import { soak, spareMirrors } from './look/wetLook';
import { stirredBy } from './look/wetLight';
import { puddleAt } from './world/puddles';
import type { Paddle } from './world/ripples';
import { SURFACE_ROUGHNESS } from './camera/cameraRig';
import { painted, prepaint } from './look/painter';
import { lay } from './world/baking';
import { buildPlayground, WATER_Y, type DemMeta, type SteppeDem } from './world/playground';
import type { CourseData } from './world/course';
import { Dirt, dirtU } from './car/dirt';
import { rainU } from './car/rainGlass';
import { SwitchControls } from './car/switches';
import { showFilm, Wipers } from './car/wipers';
import { Tyres } from './car/tyres';
import { WheelDamage } from './game/wheelDamage';
import { carAxis, carGoing } from './world/meadow';
import { Forest } from './world/forest';
import { RearMirrors } from './car/rearMirrors';
import { SHAPE } from './car/shape';
import { loadSight, Slim } from './car/slim';
import { gaze } from './car/gaze';
import { HerbField } from './world/herbs';
import { GrassField } from './world/grass';
import { PoppyField } from './world/poppies';
import { loadPuffs } from './fx/materials';
import { loadStones } from './world/stones';
import { loadMountains } from './world/mountains';
import { loadFoliage } from './world/foliage';
import { loadBirches } from './world/trees';
import { loadWoodFloor } from './world/woodsArt';
import { loadSky } from './world/sky';
import { chooseWeather, firstWeather, WEATHER_NAMES, weather } from './world/weather';
import { Clouds } from './world/clouds';
import { Lightning } from './world/lightning';
import { gloom } from './look/weatherLight';
import { startPlaygroundAudio, type AudioHandle } from './audio';
import { BootScreen } from './menu/bootScreen';
import { MainMenu } from './menu/mainMenu';
import { AVAILABLE_CARS, buildCarSummary, buildRouteSvg, isCarId, loadPrefs, readOdoMeters, savePrefs, STAGES, type CarId, type LaunchConfig, type QualityPref, type RouteSvgData } from './menu/prefs';
import { WorkshopScene } from './menu/workshop';
import { Field, gridPlace } from './net/field';
import { buildPacenotes, PacenoteCaller } from './game/pacenotes';

const params = new URLSearchParams(location.search);
/** Longest wait behind the boot screen for auto quality to settle (ms). */
const CURTAIN_MS = 14000;

async function loadUint16(path: string): Promise<Uint16Array> {
  const r = await get(publicUrl(path));
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return new Uint16Array(await r.arrayBuffer());
}

/** What the stage needs besides the car: fetched while the player is in the menu, or else side by side while it is built. */
const STAGE = ['data/altai-dem.bin', 'data/altai-horizon.bin', 'assets/village.glb', 'assets/cabin.webp', 'assets/driver.glb', 'assets/passenger.glb', 'assets/an2.glb', 'data/horses.bin',
  ...['stonesRelief', 'hills', 'grass', 'twigs', 'stones', 'mountains', 'bark', 'sky', 'dust'].map((f) => `assets/${f}.webp`), 'assets/hills.bin'];
const fetchStage = () => { for (const f of STAGE) prefetch(f); };

async function main() {
  const boot = new BootScreen();
  if (params.get('hud') === '0') document.body.classList.add('no-hud');
  const initialWeather = firstWeather(params);
  weather.set(initialWeather, true);
  const prefs = loadPrefs();
  const asked = params.get('car');
  if (isCarId(asked)) prefs.carId = asked;

  const qParam = params.get('quality');
  boot.setProgress(0.15, 'Zündung · Grafik-Engine wird gestartet…', 0.38);
  const { renderer, backend } = await createRenderer(params, !(qParam && QUALITY[qParam]));
  const lost = renderer.onDeviceLost;
  renderer.onDeviceLost = (info) => {
    lost.call(renderer, info);
    stop('graphics', `${info.api}: ${info.message}`);
  };
  boot.setProgress(0.42, 'Zündung · Fahrzeugdaten werden geladen…', 0.62);
  const [tuningJson, altaiCourse, ...carList] = await Promise.all([
    load<Record<string, unknown>>('cars_tuning.json'),
    load<CourseData>('altai-course.json'),
    ...AVAILABLE_CARS.map((id) => loadCar(id)),
  ]);
  const carMap = Object.fromEntries(AVAILABLE_CARS.map((id, i) => [id, carList[i]])) as Record<CarId, CarData>;
  const routeSvg = buildRouteSvg(altaiCourse.points);

  const directPlay = params.has('play') || params.has('debug') || params.has('damage') || params.get('hud') === '0';
  if (directPlay) {
    await runStage(renderer, backend, { stageId: 'altai', weather: initialWeather, prefs }, tuningJson, carMap, boot, routeSvg);
    return;
  }

  document.body.classList.add('in-menu');
  boot.setProgress(0.66, 'Zündung · 3D-Werkstatt wird aufgebaut…', 0.94);
  const workshop = new WorkshopScene(renderer), ownCard = discrete(gpuName(renderer));
  const show = (q: QualityPref) => workshop.setQuality(q === 'auto' ? null : q, pixelRatio(q === 'auto' ? null : q, ownCard));
  show(prefs.quality);
  const summaries = AVAILABLE_CARS.map((id) => buildCarSummary(id, carMap[id], tuningJson));
  await Promise.all([workshop.setCar(carMap[prefs.carId], prefs.liveryIndex), workshop.furnish().catch((e) => console.warn('garage', e))]);
  workshop.orbit.snapToIntro();
  workshop.render(0);
  boot.setProgress(1, 'Bereit', 1);

  let menuRaf = 0;
  let lastMenuNow = performance.now();
  const menuTick = (now: number) => {
    const dt = Math.min(Math.max(0, now - lastMenuNow) / 1000, 0.05);
    lastMenuNow = now;
    workshop.render(dt);
    menuRaf = requestAnimationFrame(menuTick);
  };
  menuRaf = requestAnimationFrame(menuTick);

  const launch = await new Promise<LaunchConfig>((resolve) => {
    const menu = new MainMenu(document.body, summaries, prefs, initialWeather, readOdoMeters(), routeSvg, {
      onViewChange: (v) => workshop.setMode(v),
      onSelectCar: async (id, liv) => {
        await workshop.setCar(carMap[id], liv).catch((e) => console.warn('car', e));
        menu.refresh();
      },
      onSelectLivery: (id, liv) => workshop.setLivery(carMap[id], liv),
      onToggleLamp: (which) => workshop.toggleLamp(which),
      onToggleDim: () => {
        const cur = workshop.getLightsState();
        workshop.setDimmed(!cur.dimmed);
        return workshop.getLightsState();
      },
      onQuality: show,
      onResetOrbit: () => workshop.orbit.resetGarage(),
      getLightsState: () => workshop.getLightsState(),
      onLaunch: (cfg) => {
        cancelAnimationFrame(menuRaf);
        menu.dispose();
        resolve(cfg);
      },
    }, params.get('room'));
    boot.hide(false);
    // Hold frontal VAZ-2108 headlight Match-Cut still for 3 seconds before gliding to the main angle
    setTimeout(() => workshop.orbit.releaseIntro(), 3000);
    // Warm browser HTTP cache for the Altai stage while the player browses the workshop
    fetchStage();
  });

  workshop.dispose();
  document.body.classList.remove('in-menu');
  await runStage(renderer, backend, launch, tuningJson, carMap, boot, routeSvg);
}

async function runStage(
  renderer: THREE.WebGPURenderer,
  backend: 'webgpu' | 'webgl2',
  cfg: LaunchConfig,
  tuningJson: Record<string, unknown>,
  cars: Record<CarId, CarData>,
  boot: BootScreen,
  routeSvg: RouteSvgData,
) {
  const carId = cfg.prefs.carId, car = cars[carId], { room } = cfg;
  fetchStage();
  const stage = STAGES.find((s) => s.id === cfg.stageId) ?? STAGES[0];
  boot.showDossier({
    stage,
    carName: car.name,
    weatherName: WEATHER_NAMES[cfg.weather],
    route: routeSvg,
  });
  weather.set(cfg.weather, true);
  let showDebug = params.has('debug');
  document.body.classList.toggle('no-debug', !showDebug);

  const qParam = params.get('quality');
  /** For checks: this tier and this scale, whatever the computer makes of it. */
  const pinnedQuality = qParam && QUALITY[qParam] ? qParam : null;

  prepaint();
  // the car is the longest part and waits for nobody
  const carModel = loadCarModel(car);
  carModel.catch(() => {}); // it is asked for its result further down
  const [camCfg, rapier, conditions, fxCfg, demMeta, valleyDem, horizonDem, courseData] = await Promise.all([
    load<CameraData & { dof: DofJson }>('camera.json'),
    initPhysics(),
    load<ConditionsJson>('conditions.json'),
    load<FxJson>('fx.json'),
    load<DemMeta>('altai-dem.json'),
    loadUint16('data/altai-dem.bin'),
    loadUint16('data/altai-horizon.bin'),
    load<CourseData>('altai-course.json'),
  ]);
  boot.setProgress(0.42, 'Fahrzeug & Landschaft werden aufgebaut…', 0.72);

  const dem: SteppeDem = { meta: demMeta, valley: valleyDem, horizon: horizonDem, course: courseData };
  const scene = new THREE.Scene();
  const world = createWorld(rapier);
  const playground = buildPlayground(dem, rapier, world, await lay(dem));
  scene.add(playground.group);
  playground.expect(playground.spawn().position);
  const herdOften = params.get('horses'), horses = new Horses(playground, rapier, world, herdOften ? Number(herdOften) : undefined);
  scene.add(horses.group);

  // a village without its parked cars, a sky without clouds or painted twigs is no reason not to drive
  const [model, passenger, driver] = await Promise.all([carModel,
    Passenger.load(playground.course.points).catch((e) => (console.warn('passenger', e), null)), Driver.load().catch((e) => (console.warn('driver', e), null)),
    playground.village.furnish().catch((e) => console.warn('village models', e)), playground.airfield.furnish().catch((e) => console.warn('aeroplane', e)), playground.understorey.furnish().catch((e) => console.warn('woods', e)), loadWoodFloor().catch((e) => console.warn('wood floor', e)), loadSky().catch((e) => console.warn('sky', e)), loadBirches().catch((e) => console.warn('birches', e)), loadFoliage().catch((e) => console.warn('twigs', e)), loadPuffs().catch((e) => console.warn('dust', e)), loadStones().catch((e) => console.warn('stones', e)), loadMountains().catch((e) => console.warn('mountains', e)), horses.load().catch((e) => console.warn('horses', e))]);
  boot.setProgress(0.76, 'Vegetation, Wetter & Shader werden vorbereitet…', 0.9);
  if (car.liveries.length > 0) {
    model.setLivery(car.liveries[cfg.prefs.liveryIndex % car.liveries.length]);
  }
  scene.add(model.root);
  dirtU.open.value = 1;
  const lean = new BodyLean(), dirt = new Dirt(), wipers = new Wipers();
  if (model.seat) for (const who of [passenger, driver]) if (who) model.board(who.root);
  const instruments = model.seat ? new Instruments() : null;
  if (instruments) model.board(instruments.root);
  const tuning = loadCarTuning(tuningJson, car as unknown as Record<string, unknown>, carId);
  const vehicle = new Vehicle(rapier, world, tuning, playground.surfaceAt, car.wheel_pos_cm);
  vehicle.soil = playground.soils;
  vehicle.transmission = cfg.prefs.transmission;
  vehicle.setTractionAssist(cfg.prefs.tractionAssist);
  const arcade = createArcade(vehicle);
  const tyres = new Tyres(tuning.massKg * 9.81 / 4), wheelDamage = new WheelDamage((['fl', 'fr', 'rl', 'rr'] as const).map((k) => { const [x, z, y] = car.wheel_pos_cm[k]; return { x: x / 100, y: y / 100, z: z / 100 }; }));
  vehicle.arcade = arcade;
  const sim = new Simulation(world, vehicle);
  const field = room ? new Field({ room, rapier, world, vehicle, scene, cars, tuning: tuningJson, road: playground.road, ground: playground.heightAt, soils: playground.soils, things: playground.things }) : null;
  if (room) {
    weather.set(room.session.weather, true);
    room.session.onWeather = (kind) => weather.set(kind);
  }
  await field?.meet();

  let lastDeflectSpark = 0;
  sim.onDeflect = (e) => {
    const now = performance.now();
    if (now - lastDeflectSpark < 110) return;
    lastDeflectSpark = now;
    const hit = fromCar(vehicle, e.speedKmh, e.normal, vehicle.touching(e.normal), e.pos);
    fxEvents.emit('impact', { speed: hit.by === 'car' ? e.speedKmh : Math.max(20, e.speedKmh), hard: e.speedKmh >= 32, pos: e.pos, normal: e.normal, hit, by: hit.by });
  };

  const damage = new Damage(), { dents, glazing, panels, engine } = model;
  if (params.has('damage')) damage.level = Math.min(1, Math.max(0, Number(params.get('damage')) || 0));
  const beat = (h: Hit): boolean => {
    const mark = dents && damage.take(h);
    if (!mark) return false;
    // a hit on an open door goes where that spot is when the door is shut
    panels?.settle(mark.at, mark.dir);
    const at = dents.skin(mark.at, mark.dir);
    if (mark.depth > 0) dents.hit(at, mark.dir, mark.depth, mark.wide);
    dents.scrape(at, mark.dir, mark.scrape, mark.wide + .15, .3 + Math.min(mark.along / 90, 1), mark.by === 'wood' ? 1 : 0);
    field?.knock({ at: at.toArray(), dir: mark.dir.toArray(), depth: mark.depth, wide: mark.wide, scrape: mark.scrape });
    if (mark.by === 'earth' && mark.depth > 0) dirt.body.mud = Math.min(1, dirt.body.mud + mark.depth);
    return true;
  };
  fxEvents.on('impact', (e) => { if (e.hit) { carEvents.tell(e.speed); beat(e.hit); } });
  // fences and stones scratch without denting
  const from = new THREE.Vector3();
  fxEvents.on('breakable', (e) => {
    if (e.other) return;
    from.copy(vehicle.position).sub(e.pos).setY(0).normalize();
    beat(fromCar(vehicle, 3 + 5 * e.volume, from, { points: [e.pos], by: e.sound === 'stone' || e.sound === 'iron' ? e.sound : 'wood' }, e.pos));
  });
  fxEvents.on('glass', (e) => e.gone ? glazing?.lose(e.pane) : glazing?.hit(e.pane, e.at, e.force));
  fxEvents.on('lamp', (e) => glazing?.breakLamp(e.lamp, e.at, e.force));
  if (panels && dents) {
    panels.ground = playground.heightAt;
    panels.meet(rapier, world);
    panels.dented = (at, dir, depth, wide) => {
      dents.hit(at, dir, depth, wide);
      dents.scrape(at, dir, .5, wide + .1, .35);
    };
  }
  // a door takes its window along
  fxEvents.on('panel', ({ panel, what }) => { if (what === 'tear' && (panel === 'doorLeft' || panel === 'doorRight')) damage.glass[panel] = 'gone'; });
  const repair = () => {
    damage.repair();
    dents?.repair();
    glazing?.reset();
    dirt.rust = 0;
    windows?.clear();
    field?.whole();
  };

  const chase = new ChaseCamera(camCfg, innerWidth / innerHeight);
  chase.groundAt = playground.heightAt;
  chase.clear = clearOfHouses(rapier, world);
  chase.seat = model.seat;
  if (cfg.prefs.cameraPreset === 1 && model.seat) {
    chase.setPreset(1);
    model.setInside(chase.inside);
  }
  weather.onFlash = (far) => fxEvents.emit('lightning', { far });
  fxEvents.on('landing', (e) => { chase.triggerLanding(e.strength); passenger?.jolt(e.strength); driver?.jolt(e.strength); model.cables?.jolt(e.strength); });
  fxEvents.on('impact', (e) => { if (e.again) return; chase.triggerImpact(Math.min(e.speed / 60, 1.5)); passenger?.jolt(Math.min(e.speed / 60, 1)); driver?.jolt(Math.min(e.speed / 60, 1)); model.cables?.jolt(Math.min(e.speed / 60, 1.2)); });

  fxEvents.on('thump', (e) => { if (!e.from) chase.triggerImpact(.15 + .3 * e.strength); });
  fxEvents.on('breakable', (e) => { if (e.sound === 'stone' && !e.other) chase.triggerImpact(.2); });

  fxEvents.on('puddle', (e) => { if (e.wheel < 2 && e.strength > .2) chase.triggerImpact(.55 * e.strength); });
  const standing = (x: number, z: number): number => puddleAt(x, z);

  // its sounds are fetched and made while the rest is built; it is silent until the boot screen goes
  const sounds = startPlaygroundAudio(vehicle, car.sounds_like ?? carId, chase.camera, params, () => chase.inside).catch(() => null);

  const carEvents = new CarEvents();
  const { clock, recover, restart } = attachCircuit(sim, arcade, playground, () => {
    chase.snap();
    wheelDamage.snap();
    carEvents.snap();
    panels?.snap();
    field?.jumped();
  }, field ? gridPlace(playground.road, playground.road.project(playground.spawn().position).s, field.id) : undefined);
  const feel = new GroundFeel(), watch = sim.onStep;
  sim.onStep = (dt) => {
    watch?.(dt);
    feel.step(vehicle.wheels, vehicle.speedKmh, dt);
  };

  const gpu = gpuName(renderer);
  const chosenTier = (): string | null => pinnedQuality ?? (cfg.prefs.quality === 'auto' ? null : cfg.prefs.quality);
  const ratio = () => pixelRatio(chosenTier(), discrete(gpu));
  renderer.setPixelRatio(ratio());
  /** Chosen by hand the tier stays, but on a slow computer its picture gets coarser here too. */
  const screen = () => `${gpu}|${innerWidth}x${innerHeight}@${ratio()}`;
  const judge = () => {
    const a = new AutoQuality(initialRung(gpu, innerWidth * innerHeight * ratio() ** 2), AUTO_DEFAULTS, chosenTier(), QUALITY[chosenTier() ?? '']?.least), was = chosenTier() ? null : remembered(screen());
    return was ? a.resume(was) : a;
  };
  let auto = pinnedQuality ? null : judge();
  /** The tier is still being looked for, behind the boot screen. */
  const searching = !!auto && !auto.playing;
  const startTier = pinnedQuality ?? auto!.current.tier;
  const startScale = params.has('scale') ? Math.min(Math.max(Number(params.get('scale')) || 1, 0.25), 1) : (auto ? auto.current.scale : 1);

  const look = new Look(renderer, scene, chase.camera, conditions, {
    quality: startTier,
    scale: startScale,
    post: params.has('post') ? params.get('post') !== '0' : cfg.prefs.post,
    override: lookOverrides(params),
    // FSR keeps edges that the browser's own enlarging blurs
    upscale: params.get('upscale') === 'browser' ? 'browser' : 'fsr',
    dof: dofOptions(camCfg.dof, params),
  });
  look.setCondition('afternoon');

  const forest = new Forest(playground.trees, look.quality.plants, playground.felling);
  const plants = [new GrassField(playground, look.quality.plants), new PoppyField(playground, look.quality.plants), new HerbField(playground, look.quality.plants), forest, playground.reeds, playground.deadwood, playground.understorey, playground.village, playground.airfield];
  scene.add(...plants.map((p) => p.group));
  steady(playground.group, ...plants.map((p) => p.group));
  for (const p of plants) soak(p.group);

  const fx = new Fx(scene, fxCfg, { ...(car as unknown as { exhaust_pos_cm?: number[][]; wheel_width_cm: number; length_cm: number }), id: carId }, playground.detail, { enabled: params.get('fx') !== '0', dampAt: playground.woodsAt });
  fx.setQuality(look.qualityName);
  const rain = new Rain(playground.heightAt), glance = new Glance(renderer), windows = model.rain ? new RainOnCar(model.rain, glazing, panels) : null;
  fx.group.add(rain.group);
  rain.setQuality(look.qualityName);
  windows?.setQuality(look.qualityName);
  horses.setQuality(look.quality.plants);
  horses.onHoof = fx.hoof;
  carEvents.onHit = beat;
  carEvents.waterAt = playground.waterAt;

  const clouds = new Clouds(renderer, look.qualityName), lightning = new Lightning(playground.heightAt);
  scene.add(lightning.mesh);
  fxEvents.on('lightning', (e) => lightning.strike(e.far, chase.camera));

  // low plants and flying drops are too small to miss in the mirror
  const { heightAt } = playground, mirror = new Mirror(renderer, scene, WATER_Y, (x, z) => heightAt(x, z) < WATER_Y - .05, [...playground.dry, playground.reeds.models, fx.group, ...plants.slice(0, 3).map((p) => p.group)]);
  mirror.scale = look.quality.mirror;
  // the car's own mirrors. What grows is only laid out where the camera looks; of the trees there are pictures behind it
  const { seat } = model, behind = seat && SHAPE.mirrors ? new RearMirrors({ root: model.root, board: (o) => model.board(o), seat }, SHAPE.mirrors, [...plants.slice(0, 3).map((p) => p.group), playground.reeds.models, forest.models]) : null;
  if (behind) {
    behind.quality = look.quality.behind;
    // those outside sit on the wings and are pushed in with them
    for (const g of behind.glasses) if (g.of.name !== 'inside') dents?.add(g.mesh, model.root, false, 1, true);
    fxEvents.on('impact', ({ hit }) => { if (hit) for (const g of behind.hit(hit.at, hit.kmh)) fxEvents.emit('mirror', { at: g.middle, pos: g.mesh.localToWorld(g.middle.clone()) }); });
    fxEvents.on('repair', () => behind.repair());
  }

  // from here on nothing is added to the car, and it has not been drawn yet
  const slim = new Slim(model.root, { errors: [.002], dressed: /^(salon_\d|things|tubes|carcass_inner)$/, sight: panels ? loadSight(carId) : undefined, closed: () => !dents?.list.length && !panels?.opened });
  if (dents) dents.changed = (at) => slim.changed(at);

  playground.setQuality(look.quality.plants);
  // these were built before the tier was known
  for (const p of [playground.reeds, playground.deadwood, playground.understorey, playground.village, playground.airfield]) p.setQuality(look.quality.plants);
  look.onQuality = (q, name) => {
    playground.setQuality(q.plants);
    for (const p of plants) p.setQuality(q.plants);
    horses.setQuality(q.plants);
    fx.setQuality(name);
    clouds.setQuality(name);
    rain.setQuality(name);
    windows?.setQuality(name);
    mirror.scale = q.mirror;
    if (behind) behind.quality = q.behind;
  };

  const camState: CarState = {
    position: sim.renderPos,
    forward: new THREE.Vector3(1, 0, 0),
    velocity: vehicle.velocity,
    ground: feel,
    accel: { ahead: 0, right: 0 },
    neck: driver?.eyes,
  };
  const gazing = { yaw: 0, pitch: 0 };

  await painted();
  // Warm shaders once before hiding the boot screen
  camState.forward.set(1, 0, 0).applyQuaternion(sim.renderRot);
  carAxis.value.set(camState.forward.x,camState.forward.z).normalize();
  chase.update(0, camState);
  // first the road is laid, then it gets its stones and plants: all of their looks have to be built here too
  for (let i = 0; i < 4; i++) playground.update(chase.camera);
  for (const p of plants) p.update(chase.camera);
  look.update(0, sim.renderPos, innerWidth, innerHeight, chase.lens);
  fx.warmup();
  clouds.warm();
  glazing?.rehearse();
  dents?.rehearse();
  spareMirrors(scene);
  stirredBy(playground.ripples);
  const hideAgain = searching ? null : showEverything(scene); // auto quality has not chosen yet: see `lift`
  const paint = () => {
    look.render();
    mirror.render(chase.camera, 1, look.freezeShadows, true);
    behind?.render(renderer, scene, chase.camera, true, look.freezeShadows, true);
    glance.draw(look.post.scenePicture, true, true);
  };
  await buildAhead(renderer, paint);
  paint();
  hideAgain?.();

  const controls = new Controls();
  const mouse = new MouseLook().attach(renderer.domElement);
  const { switches } = model, hands = switches ? new SwitchControls(switches, document.body, (id) => id === 'wipers' ? wipers.mode : null) : null;
  wipers.on = { turn: (up, dry) => fxEvents.emit('wiper', { wet: 1 - dry, turn: up ? 'up' : 'down' }), washer: (on) => { if (on) fxEvents.emit('washer', {}); } };
  if (switches) {
    const { board } = switches;
    board.act = { wipers: () => wipers.next(), washer: (on) => wipers.wash(on) };
    board.events = { switch: (_id, on) => fxEvents.emit('switch', { on }), tick: (on) => fxEvents.emit('relay', { on }), horn: (on) => fxEvents.emit('horn', { on }) };
    if (glazing) board.glass = (l) => glazing.lamp(l);
    fxEvents.on('damage', (e) => { if (e.depth > .03) board.damaged = true; });
    fxEvents.on('repair', () => { board.repair(); wipers.repair(); });
  }
  fxEvents.on('glass', (e) => { if (e.gone && e.pane === 'windscreen') wipers.bare = true; });
  fxEvents.on('repair', () => { wipers.bare = false; });
  camState.free = mouse;
  const pgHud = new PlaygroundHud(document.body);
  fxEvents.on('landing', (e) => pgHud.jolt(e.strength));
  fxEvents.on('impact', (e) => { if (!e.again) pgHud.jolt(Math.min(e.speed / 70, 1.1)); });
  const debugHud = new FrameHud(document.body, backend);
  const recorder = new Recorder(document.body, () => ({ backend, gpu, tier: look.qualityName, scale: look.scale, width: innerWidth, height: innerHeight, pixelRatio: renderer.getPixelRatio(), car: carId }));
  let curtain = true;
  let audioHandle: AudioHandle | null = null;
  const hush = () => audioHandle?.sys.setPaused(curtain || (pause.on && !field));
  let coDriverOn = cfg.prefs.coDriver;
  const pacenotes = new PacenoteCaller(buildPacenotes(playground.course, courseData), playground.course.length);
  void sounds.then((h) => {
    audioHandle = h;
    if (h) {
      h.sys.volumes.muted = cfg.prefs.muted;
      h.sys.volumes.master = cfg.prefs.masterVolume;
      h.sys.applyVolumes(false, false);
      h.pacenotes.enabled = coDriverOn;
      hush();
      field?.sound(h.sys);
    }
  }).catch(() => {});

  let roadHint = 0;
  let stageDistM = 0;
  /** What is chosen in the pause menu holds for the next time too. */
  const keepPrefs = (some: Partial<typeof cfg.prefs>) => savePrefs(Object.assign(cfg.prefs, some));
  const pauseMenu = new PauseMenu(document.body, {
    onResume: () => pause.set(false),
    onRestart: () => {
      repair();
      restart();
      pacenotes.reset();
      audioHandle?.pacenotes.clear();
      roadHint = 0;
      stageDistM = 0;
    },
    onRepair: () => repair(),
    onWeather: (kind) => {
      if (room && !room.session.over) {
        if (!room.session.hosting) return; // in a room the weather is the host's
        room.session.setWeather(kind);
      }
      chooseWeather(kind);
    },
    onToggleMute: () => {
      if (!audioHandle) return true;
      audioHandle.sys.volumes.muted = !audioHandle.sys.volumes.muted;
      audioHandle.sys.applyVolumes(false, false);
      keepPrefs({ muted: audioHandle.sys.volumes.muted });
      return audioHandle.sys.volumes.muted;
    },
    onQuality: pinnedQuality ? undefined : (q) => {
      if (q === cfg.prefs.quality) return;
      cfg.prefs.quality = q;
      savePrefs(cfg.prefs);
      auto = judge();
      auto.play();
      look.pixels = ratio();
      look.setQuality(auto.current.tier, auto.current.scale);
      rebuilt = stale = true;
    },
    onToggleCoDriver: () => {
      coDriverOn = !coDriverOn;
      keepPrefs({ coDriver: coDriverOn });
      if (audioHandle) {
        audioHandle.pacenotes.enabled = coDriverOn;
        if (!coDriverOn) audioHandle.pacenotes.clear();
      }
      return coDriverOn;
    },
    onCycleCamera: () => {
      chase.cycle();
      chase.snap();
      model.setInside(chase.inside);
      stale = true;
      keepPrefs({ cameraPreset: chase.inside ? 1 : 0 });
      return chase.presetName;
    },
    onToggleAssist: () => {
      vehicle.setTractionAssist(!vehicle.tractionAssist);
      keepPrefs({ tractionAssist: vehicle.tractionAssist });
      return vehicle.tractionAssist;
    },
    onMainMenu: () => {
      // shortcut: full navigation cleanly releases Rapier/WebGPU/audio without bespoke teardown; upgrade when instant multi-stage swaps are added
      location.assign(location.pathname);
    },
  });

  if (room) room.session.onWeather = (kind) => { weather.set(kind); pauseMenu.setWeather(kind); };
  let windAt = 0;
  pause.attach(window);
  pause.watch((on) => {
    hush();
    if (on) audioHandle?.pacenotes.clear();
    if (on && document.pointerLockElement) document.exitPointerLock();
    if (on) mouse.on = false;
    hands?.update(0, chase.camera, model.root, false); // no click may reach the switch last looked at
    // three's own clock runs on: the wind goes on where it stopped
    const clockOf = (renderer as unknown as { _nodes?: { nodeFrame?: { time: number } } })._nodes?.nodeFrame;
    if (field) { /* the others drive on, and so does the world */ } else if (clockOf && on) windAt = clockOf.time;
    else if (clockOf) clockOf.time = windAt;
    if (!on) return pauseMenu.close();
    pauseMenu.show({
      carName: car.name,
      stageName: 'Altai Steppe',
      stageDistM,
      stageLenM: playground.road.length,
      lapTimeS: clock.elapsed,
      sectorDelta: clock.sectorDelta,
      muted: audioHandle?.sys.volumes.muted ?? false,
      cameraName: chase.presetName,
      assistOn: vehicle.tractionAssist,
      weather: weather.kind,
      weatherFixed: !!room && !room.session.over && !room.session.hosting,
      coDriverOn,
      quality: cfg.prefs.quality,
    });
  });

  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code === 'KeyO') look.setPost(!look.post.enabled);
    if (e.code === 'F3') {
      e.preventDefault();
      showDebug = !showDebug;
      document.body.classList.toggle('no-debug', !showDebug);
    }
  });

  /** While paused: the picture on the screen is gone or has the wrong size. */
  let stale = false;
  const onResize = () => {
    renderer.setSize(innerWidth, innerHeight);
    chase.camera.aspect = innerWidth / innerHeight;
    chase.camera.updateProjectionMatrix();
    stale = true;
  };
  addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', () => { stale = true; });

  // the boot screen stays until auto quality has found its tier: a change of tier builds shaders and stops the picture
  if (searching) boot.setProgress(0.92, 'Grafikqualität wird abgestimmt…', 0.98);
  const lift = () => {
    curtain = false;
    hush();
    auto?.play();
    boot.setProgress(1, 'Startlinie bereit', 1);
    boot.hide(true);
    field?.ready(clock);
  };
  if (!searching) lift();

  /** GPU time of a recent frame (ms), 0 = the browser doesn't tell. */
  let gpuMs = 0;
  let reading = false, sinceRead = 0;
  // asking makes the browser wait for the graphics process, so not every frame
  const readGpu = () => {
    if (reading || ++sinceRead < 10) return;
    reading = true;
    sinceRead = 0;
    void renderer.resolveTimestampsAsync('render').then((ms) => { gpuMs = ms || 0; }).catch(() => {}).finally(() => { reading = false; });
  };
  let rebuilt = false;
  let final = false; // the last frame behind the boot screen
  /** Behind the boot screen shaders are asked for all at once, and nothing is drawn until they are built. */
  let building = false, asked = false;

  let last = performance.now();
  const curtainEnd = last + CURTAIN_MS;
  const frame = (now: number) => {
    // the first frame may carry a time from before the loading ended: counted backwards, the car would stand still that long
    const frameMs = Math.max(0, now - last), dt = Math.min(frameMs / 1000, LONGEST_FRAME);
    last = now;
    if (building) return;

    recorder.begin(now);
    const workStart = performance.now();
    const polled = controls.poll();
    // nobody drives what they cannot see yet
    const waiting = curtain || !!field && (field.held || pause.on), input = waiting ? { ...noInput(), handbrake: true } : polled.input;
    if (curtain) polled.actions.clear();
    const { actions } = polled;
    if (actions.has('pause')) pause.toggle();
    // in a race with others the world goes on behind the pause menu
    if (field && (pause.on || field.held)) actions.clear();
    if (pause.on && !field) {
      recorder.skip();
      if (stale) {
        chase.update(0, camState);
        look.update(0, sim.renderPos, innerWidth, innerHeight, chase.lens);
        if (rebuilt) {
          // another quality: build all of it now, while nobody drives
          fx.warmup();
          const hideAgain = showEverything(scene);
          mirror.render(chase.camera, 0, look.freezeShadows, true);
          behind?.render(renderer, scene, chase.camera, chase.inside, look.freezeShadows, true);
          look.render();
          glance.draw(look.post.scenePicture, true, true);
          hideAgain();
          rebuilt = false;
        }
        look.render();
      }
      stale = false;
      return;
    }
    if (actions.has('camera')) {
      chase.cycle();
      model.setInside(chase.inside);
    }
    if (actions.has('recover')) recover();
    if (actions.has('repair')) repair();
    if (actions.has('assist')) vehicle.setTractionAssist(!vehicle.tractionAssist);
    if (vehicle.transmission === 'manual') {
      if (actions.has('shiftUp')) vehicle.shiftUp();
      if (actions.has('shiftDown')) vehicle.shiftDown();
    }

    weather.step(dt);
    vehicle.rain(weather.wet, weather.puddles > 0 ? standing : null);
    sim.advance(dt, input, (stepDt, inp) => {
      playground.collide(vehicle, stepDt);
      field?.step(stepDt);
      carEvents.step(vehicle, stepDt);
      panels?.step(vehicle, stepDt);
      wheelDamage.step(vehicle, stepDt);
      damage.step(stepDt, vehicle);
      return inp;
    });

    recorder.done('physics');

    model.root.position.copy(sim.renderPos);
    model.root.quaternion.copy(sim.renderRot);
    tyres.step(dt, vehicle.wheels, sim.renderRot);
    vehicle.damageSteerPull = damage.pull + .03 * wheelDamage.pull;
    vehicle.damageTorqueScale = damage.power - .03 * wheelDamage.drag;
    model.pose(dt, vehicle.wheelAngleDeg * (Math.PI / 180), vehicle.wheels, vehicle.torqueSteer + vehicle.rutSteer + .25 * wheelDamage.tremble(vehicle.wheels, vehicle.speedKmh), tyres, wheelDamage.bent);
    // sideways the body feels the bend itself, speed times turning
    const held = vehicle.wheelsInContact / 4, sideways = vehicle.forwardSpeed * vehicle.yawRateDeg * (Math.PI / 180) + vehicle.accelLat;
    lean.step(dt, vehicle.accelFwd * held, sideways * held, vehicle.gear);
    model.lean(lean.roll, lean.pitch);
    panels?.update(dt, chase.camera.position);
    engine?.update(vehicle.rpm, vehicle.shiftTimer > 0 ? 0 : vehicle.input.throttle, dt);
    camState.accel!.ahead = vehicle.accelFwd * held;
    camState.accel!.right = sideways * held;
    passenger?.update(dt, vehicle.accelFwd * held, sideways * held, chase.inside && mouse.yaw > .6 && mouse.yaw < 1.9);
    if (driver) {
      const { s, lateral, halfWidth } = playground.road.project(sim.renderPos, roadHint), back = vehicle.gear < 0; // backwards the two pedals have changed places
      gaze(playground.road, sim.renderPos, camState.forward, vehicle.velocity, s, Math.max(0, Math.abs(lateral) - halfWidth), gazing);
      driver.update(dt, { wheel: model.wheelTurn, ahead: vehicle.accelFwd * held, right: sideways * held, throttle: back ? vehicle.input.brake : vehicle.input.throttle, brake: back ? vehicle.input.throttle : vehicle.input.brake, gear: vehicle.gear, handbrake: vehicle.input.handbrake, inside: chase.inside, look: gazing });
      model.levers?.move(driver.moves);
    }
    model.cables?.update(dt, vehicle.accelFwd * held, sideways * held, (vehicle.wheels[0].compression + vehicle.wheels[1].compression) * .5, vehicle.speedKmh, vehicle.rpm, held, chase.inside);
    passenger?.tablet.update(dt, sim.renderPos.x, sim.renderPos.z);
    instruments?.update(dt, { kmh: vehicle.speedKmh, rpm: vehicle.rpm, load: vehicle.input.throttle, gear: vehicle.gear, lap: clock.elapsed }, chase.inside);
    dirt.step(vehicle, dt, playground.woodsAt);
    if (model.wipers) {
      wipers.rain = weather.air.rain * (.85 + vehicle.speedKmh / 300);
      wipers.step(dt, dirt.glass, dirt.arrival, dirt.dry);
      model.wipers.pose(wipers.swing);
      showFilm(wipers);
      model.jets?.show(panels?.hinges.all.bonnet.torn ? 0 : wipers.jet, dt); // the nozzles are on the bonnet
    }
    windows?.update(dt, vehicle, sim.renderRot, wipers.swing, chase.inside);
    if (switches) {
      const { board } = switches;
      board.wiping = wipers.pace !== 'off' || wipers.moving;
      board.spraying = wipers.jet > 0;
      // backwards the two pedals have changed places; the handbrake lights nothing, as in reality
      switches.step(dt, { brake: vehicle.gear < 0 ? vehicle.input.throttle > .05 && vehicle.forwardSpeed < -.3 : vehicle.input.brake > .05, reverse: vehicle.gear < 0, handbrake: vehicle.input.handbrake, dark: Math.max(look.cond.mpc.nightGlow, gloom(weather.air), .75 * Math.min(1, Math.max(0, playground.woodsAt(sim.renderPos.x, sim.renderPos.z) * 1.6 - .5))) });
      hands?.update(dt, chase.camera, model.root, chase.inside && mouse.on);
    }
    if (dents?.busy) {
      dents.step(Math.max(5, dt * 200)); // where frames are long, a fixed time would take a second
      // broken lamps are cut again from the bent metal
      if (!dents.busy) glazing?.settle();
    }
    glazing?.step();
    model.root.updateMatrixWorld(true);
    // with the body, which is lifted and leans: a box that stays down would cut a hole into the road
    model.toBody(postU.toCar.value);
    recorder.done('car');

    let maxSlip = 0;
    for (let i = 0; i < vehicle.wheels.length; i++) {
      const w = vehicle.wheels[i];
      if (!w.inContact) continue;
      const ws = Math.hypot(w.latSlipCms, w.longSlipCms) / 650;
      if (ws > maxSlip) maxSlip = ws;
    }
    camState.forward.set(1, 0, 0).applyQuaternion(sim.renderRot);
    camState.rpmNorm = vehicle.t.maxRpm > 0 ? vehicle.rpm / vehicle.t.maxRpm : 0;
    camState.slip = Math.min(maxSlip, 1.5);
    camState.surface = mainSurface(vehicle);
    // on living soil the wheels themselves shake the camera
    camState.roughness = SURFACE_ROUGHNESS[camState.surface] * (1 - .85 * feel.share);
    camState.inWater = playground.waterAt(vehicle.position) !== null;
    camState.wheelsInContact = vehicle.wheelsInContact;
    camState.throttle = vehicle.input.throttle;
    camState.tug = vehicle.torqueSteer + vehicle.rutSteer;
    camState.brake = vehicle.input.brake;
    camState.yawRateDeg = vehicle.yawRateDeg;
    camState.bodySlipDeg = vehicle.bodySlipDeg;

    carAxis.value.set(camState.forward.x,camState.forward.z).normalize();
    if (Math.hypot(vehicle.velocity.x, vehicle.velocity.z) > .5) carGoing.value.set(vehicle.velocity.x, vehicle.velocity.z).normalize();
    const { trodden } = playground;
    for (const [i, w] of vehicle.wheels.entries()) if (w.inContact) trodden.wheel(i, w.contactPoint.x, w.contactPoint.z, w.longSlipCms / 100); else trodden.lift(i);
    if (vehicle.wheelsInContact) trodden.floor(0, sim.renderPos.x, sim.renderPos.z); else trodden.lift(-1);
    trodden.step(dt, sim.renderPos.x, sim.renderPos.z);
    mouse.update(dt);
    chase.update(dt, camState);
    playground.update(chase.camera);
    playground.upload(renderer);
    for (const p of plants) p.update(chase.camera);
    horses.update(dt, chase.camera, { x: sim.renderPos.x, z: sim.renderPos.z, s: playground.road.project(sim.renderPos).s, speed: vehicle.forwardSpeed });
    look.deep = playground.groveAt(sim.renderPos.x, sim.renderPos.z);
    slim.update(renderer, chase.camera);
    look.update(dt, sim.renderPos, innerWidth, innerHeight, chase.lens);
    fx.update(dt, vehicle, sim.renderPos, sim.renderRot, { sun: look.sun, sky: look.sky, cond: look.cond, eye: chase.camera.position });

    field?.update(dt, chase.camera, stageDistM, !!switches?.board.on.lights, Math.min(1, Math.max(0, look.cond.mpc.nightGlow, gloom(weather.air))));
    rain.update(dt, weather.air, chase.camera.position, sim.renderPos, camState.forward);

    const paddles = vehicle.wheels.flatMap((w, i): Paddle[] => !w.inContact || w.surface !== 'water' ? [] : [{
      x: w.contactPoint.x, z: w.contactPoint.z, vx: vehicle.velocity.x, vz: vehicle.velocity.z,
      deep: Math.min(1, Math.max(0, (WATER_Y - w.contactPoint.y) / .2)), slip: Math.hypot(w.latSlipCms, w.longSlipCms) / 100, out: i % 2 ? 1 : -1,
    }]);
    if (!modest(look.qualityName)) for (const [i, w] of vehicle.wheels.entries()) {
      const deep = w.inContact && w.surface !== 'water' ? puddleAt(w.contactPoint.x, w.contactPoint.z) : 0;
      if (deep > .004) paddles.push({ x: w.contactPoint.x, z: w.contactPoint.z, vx: vehicle.velocity.x, vz: vehicle.velocity.z, deep: Math.min(.3, deep * 5), slip: 0, out: i % 2 ? 1 : -1 });
    }
    playground.ripples.update(dt, sim.renderPos.x, sim.renderPos.z, paddles);

    recorder.done('world');
    const renderStart = performance.now();
    lightning.update(dt);
    clouds.update(dt);
    if (curtain && (rebuilt || final) && !asked) {
      asked = building = true;
      const back = final ? (fx.warmup(), showEverything(scene)) : null;
      void buildAhead(renderer, paint).finally(() => { building = false; });
      back?.();
      return;
    }
    asked = false;
    // build every shader of the chosen tier now, not in the race when a thing first comes into view
    const built = rebuilt || final, hideAgain = final || (rebuilt && !curtain) ? (fx.warmup(), showEverything(scene)) : null;
    mirror.render(chase.camera, dt, look.freezeShadows, rebuilt || final);
    behind?.render(renderer, scene, chase.camera, chase.inside, look.freezeShadows, !!built);
    rebuilt = false;
    recorder.done('mirror');
    look.render();
    glance.draw(look.post.scenePicture, rainU.on.value > 0, built);
    hideAgain?.();
    recorder.done('picture');
    const renderMs = performance.now() - renderStart;

    if (auto) {
      readGpu();
      const tier = look.qualityName, next = auto.frame(frameMs, gpuMs);
      if (next) look.setQuality(next.tier, next.scale);
      if (look.qualityName !== tier) {
        // build the new tier's effects and mirror with the next frame, not when they are first seen
        fx.warmup();
        rebuilt = true;
      }
      if (final) {
        final = false;
        // what the time limit cut short is no finding
        if (auto.settled) remember(screen(), auto.found);
        lift();
      } else final = curtain && !rebuilt && (auto.settled || now > curtainEnd);
    }

    const proj = playground.road.project(sim.renderPos, roadHint);
    roadHint = proj.index;
    // the car starts a little before the line, where the last lap would end
    stageDistM = clock.elapsed < 10 && proj.s > playground.road.length * .9 ? 0 : proj.s;
    if (!curtain && audioHandle) {
      for (const note of pacenotes.step(stageDistM, vehicle.forwardSpeed)) {
        audioHandle.pacenotes.say(note.tokens);
      }
    }
    const board = switches?.board;
    const pedals = { brake: vehicle.input.brake > .05, reverse: vehicle.gear < 0, handbrake: vehicle.input.handbrake };
    pgHud.update({
      dt,
      speedKmh: vehicle.speedKmh,
      rpm: vehicle.rpm,
      maxRpm: vehicle.t.maxRpm,
      gear: vehicle.gear,
      waterC: instruments?.water ?? 88,
      stageDistM,
      stageLenM: playground.road.length,
      lapTimeS: clock.elapsed,
      sectorDelta: clock.sectorDelta,
      sectorDeltaAge: clock.sectorDeltaAge,
      telltales: {
        turnLeft: board ? board.signal('left', pedals) : false,
        turnRight: board ? board.signal('right', pedals) : false,
        handbrake: vehicle.input.handbrake,
        lowBeam: board ? board.on.lights : false,
        highBeam: board ? board.on.spots : false,
        hazard: board ? board.on.hazard && board.blink : false,
      },
      dark: look.cond.name === 'night' ? 1 : Math.min(1, Math.max(0, look.cond.mpc.nightGlow)),
      dash: lampU.dash.value,
    });
    if (showDebug) {
      debugHud.extra = `${carId} · ${look.qualityName} · ${chase.presetName} · lap ${clock.lap} · sim ${sim.lastStepMs.toFixed(1)} ms · draw ${renderMs.toFixed(1)} ms · ${renderer.info.render.drawCalls} calls · ${(renderer.info.render.triangles / 1000).toFixed(0)}k tris`
        + ` · code ${(performance.now() - workStart).toFixed(0)} ms · GPU ${gpuMs ? `${gpuMs.toFixed(0)} ms` : '?'} · scale ${look.scale} · ${gpu}`;
      debugHud.frame(now, innerWidth, innerHeight);
    }
    if (recorder.on) {
      const { x, y, z } = sim.renderPos, { render, memory } = renderer.info;
      recorder.facts({ x, y, z, kmh: vehicle.speedKmh, gpu: gpuMs, calls: render.drawCalls, ktris: render.triangles / 1000, programs: memory.programs, textures: memory.textures, scale: look.scale });
    }
    recorder.done('rest');
  };
  let failed = 0;
  const tick = (now: number) => {
    // one bad frame is skipped; when they all are, the game says so instead of standing still
    try {
      frame(now);
      failed = 0;
    } catch (e) {
      console.error(e);
      if (++failed >= 5) stop('broken', e);
    }
    if (stopped()) { audioHandle?.sys.setPaused(true); return; }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

main().catch((err) => {
  console.error(err);
  document.getElementById('boot')?.remove();
  stop('gpu' in navigator || document.createElement('canvas').getContext('webgl2') ? 'load' : 'unable', err);
});
