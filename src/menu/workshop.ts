// Neutral 3D rally team workshop scene and 360° Garage orbit camera.
import * as THREE from 'three/webgpu';
import { loadCarModel, type CarModel } from '../car/carModel';
import type { CarData } from '../data';
import { lampU } from '../look/lamps';
import { CAR_LAYER } from '../look/shadows';
import { U } from '../look/uniforms';

export type MenuView = 'main' | 'single' | 'multi' | 'garage' | 'settings' | 'credits';

interface CameraPreset {
  yaw: number;
  pitch: number;
  dist: number;
  target: [number, number, number];
}

const VIEW_PRESETS: Record<MenuView, CameraPreset> = {
  main:     { yaw: -0.64, pitch: 0.17, dist: 5.45, target: [0.15, 0.72, -0.15] },
  garage:   { yaw: -0.56, pitch: 0.21, dist: 4.55, target: [0.05, 0.68, 0.0] },
  single:   { yaw: -0.82, pitch: 0.18, dist: 5.35, target: [0.65, 0.72, -0.35] },
  multi:    { yaw: -0.78, pitch: 0.19, dist: 5.4,  target: [0.6,  0.72, -0.3] },
  settings: { yaw: -0.44, pitch: 0.16, dist: 5.3,  target: [0.55, 0.7,  0.25] },
  credits:  { yaw: -0.38, pitch: 0.22, dist: 5.6,  target: [0.45, 0.75, 0.2] },
};

export const ORBIT_MIN_PITCH = 0.08;
export const ORBIT_MAX_PITCH = 0.85;
export const ORBIT_MIN_DIST = 2.9;
export const ORBIT_MAX_DIST = 5.8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Pure damped orbit state (testable without WebGPU). */
export class WorkshopOrbit {
  mode: MenuView = 'main';
  yaw: number;
  pitch: number;
  dist: number;
  targetYaw: number;
  targetPitch: number;
  targetDist: number;
  readonly target: [number, number, number];
  readonly goalTarget: [number, number, number];
  private clock = 0;

  constructor(initial: MenuView = 'main') {
    const p = VIEW_PRESETS[initial];
    this.mode = initial;
    this.yaw = this.targetYaw = p.yaw;
    this.pitch = this.targetPitch = p.pitch;
    this.dist = this.targetDist = p.dist;
    this.target = [...p.target];
    this.goalTarget = [...p.target];
  }

  setMode(next: MenuView): void {
    this.mode = next;
    const p = VIEW_PRESETS[next];
    this.targetYaw = p.yaw;
    this.targetPitch = p.pitch;
    this.targetDist = p.dist;
    this.goalTarget[0] = p.target[0];
    this.goalTarget[1] = p.target[1];
    this.goalTarget[2] = p.target[2];
  }

  /** Rotate freely 360° in yaw and clamp pitch safely above floor and below ceiling. */
  drag(dx: number, dy: number): void {
    if (this.mode !== 'garage') return;
    this.targetYaw += dx * 0.0065;
    this.targetPitch = clamp(this.targetPitch + dy * 0.0045, ORBIT_MIN_PITCH, ORBIT_MAX_PITCH);
  }

  zoom(deltaY: number): void {
    if (this.mode !== 'garage') return;
    this.targetDist = clamp(this.targetDist + deltaY * 0.0024, ORBIT_MIN_DIST, ORBIT_MAX_DIST);
  }

  resetGarage(): void {
    const p = VIEW_PRESETS.garage;
    this.targetYaw = p.yaw;
    this.targetPitch = p.pitch;
    this.targetDist = p.dist;
  }

  step(dt: number, reducedMotion = false): { pos: [number, number, number]; look: [number, number, number] } {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.clock += safeDt;
    const drift = !reducedMotion && this.mode !== 'garage' ? Math.sin(this.clock * 0.24) * 0.11 : 0;
    const driftPitch = !reducedMotion && this.mode !== 'garage' ? Math.sin(this.clock * 0.17) * 0.014 : 0;
    const k = reducedMotion ? 1 : 1 - Math.exp(-safeDt * 6.5);

    const aimYaw = this.targetYaw + drift;
    const aimPitch = clamp(this.targetPitch + driftPitch, ORBIT_MIN_PITCH, ORBIT_MAX_PITCH);
    this.yaw += (aimYaw - this.yaw) * k;
    this.pitch += (aimPitch - this.pitch) * k;
    this.dist += (this.targetDist - this.dist) * k;
    for (let i = 0; i < 3; i++) this.target[i] += (this.goalTarget[i] - this.target[i]) * k;

    const cp = Math.cos(this.pitch);
    return {
      pos: [
        this.target[0] + this.dist * cp * Math.cos(this.yaw),
        this.target[1] + this.dist * Math.sin(this.pitch),
        this.target[2] + this.dist * cp * Math.sin(this.yaw),
      ],
      look: [this.target[0], this.target[1], this.target[2]],
    };
  }
}

export interface WorkshopLightsState {
  lights: boolean;
  spots: boolean;
  hazard: boolean;
  dimmed: boolean;
  hasSwitches: boolean;
}

function makeConcreteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#56595d';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle trowelled concrete mottle
  let s = 1337;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 1600; i++) {
    const x = rnd() * 512, y = rnd() * 512, r = 6 + rnd() * 28;
    const v = 76 + Math.floor(rnd() * 26);
    ctx.fillStyle = `rgba(${v},${v + 1},${v + 2},0.08)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Expansion joints
  ctx.strokeStyle = 'rgba(22,24,26,0.34)';
  ctx.lineWidth = 2;
  for (const p of [128, 256, 384]) {
    ctx.beginPath(); ctx.moveTo(p, 0); ctx.lineTo(p, 512); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, p); ctx.lineTo(512, p); ctx.stroke();
  }
  // Subtle rubber scuffs
  ctx.strokeStyle = 'rgba(28,28,30,0.12)';
  ctx.lineWidth = 10;
  ctx.beginPath(); ctx.moveTo(90, 215); ctx.lineTo(420, 218); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(90, 300); ctx.lineTo(420, 297); ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(3, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 24, 128, 128, 124);
  g.addColorStop(0, 'rgba(8,9,10,0.72)');
  g.addColorStop(0.65, 'rgba(8,9,10,0.42)');
  g.addColorStop(1, 'rgba(8,9,10,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

/** Enclosed neutral 3D team workshop rendered directly on the shared WebGPURenderer. */
export class WorkshopScene {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly orbit = new WorkshopOrbit('main');

  private readonly disposables: Array<{ dispose(): void }> = [];
  private readonly carCache = new Map<string, Promise<CarModel>>();
  private readonly carHolder = new THREE.Group();
  private currentModel: CarModel | null = null;
  private currentCarId = '';
  private loadToken = 0;

  private readonly hemi: THREE.HemisphereLight;
  private readonly keyLight: THREE.DirectionalLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly pendantLight: THREE.PointLight;
  private readonly skylightMat: THREE.MeshStandardMaterial;
  private readonly lampBulbMat: THREE.MeshStandardMaterial;
  private readonly headSpotL: THREE.SpotLight;
  private readonly headSpotR: THREE.SpotLight;

  private dimmed = false;
  private lightsOn = false;
  private spotsOn = false;
  private hazardOn = false;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private disposed = false;

  private readonly onResizeBound: () => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: () => void;
  private readonly onWheelBound: (e: WheelEvent) => void;

  constructor(private readonly renderer: THREE.WebGPURenderer) {
    this.camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.15, 60);
    // CRITICAL: carModel.ts puts car meshes on CAR_LAYER so the stage can give them their own shadow map.
    this.camera.layers.enable(CAR_LAYER);

    this.scene.background = new THREE.Color(0x1b1e21);
    this.scene.fog = new THREE.Fog(0x1b1e21, 11, 28);
    this.scene.add(this.carHolder);

    // Neutral overcast workshop lighting
    this.hemi = new THREE.HemisphereLight(0xd9e1ea, 0x3b3d3e, 0.95);
    this.scene.add(this.hemi);

    this.keyLight = new THREE.DirectionalLight(0xf6f3eb, 2.25);
    this.keyLight.position.set(3.2, 6.4, -2.6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 1;
    this.keyLight.shadow.camera.far = 16;
    this.keyLight.shadow.camera.left = -4.2;
    this.keyLight.shadow.camera.right = 4.2;
    this.keyLight.shadow.camera.top = 4.2;
    this.keyLight.shadow.camera.bottom = -4.2;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.camera.layers.enable(CAR_LAYER);
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0xbcd0e6, 0.72);
    this.rimLight.position.set(-5.2, 3.8, 3.5);
    this.scene.add(this.rimLight);

    this.pendantLight = new THREE.PointLight(0xfff1dc, 4.5, 13, 1.8);
    this.pendantLight.position.set(0.2, 4.15, 0);
    this.scene.add(this.pendantLight);

    // Live headlight / spot floor cones (toggled from Garage)
    this.headSpotL = new THREE.SpotLight(0xfff0d4, 0, 14, 0.52, 0.65, 1.4);
    this.headSpotL.position.set(1.9, 0.66, -0.62);
    this.headSpotL.target.position.set(7.6, 0.1, -0.8);
    this.headSpotR = new THREE.SpotLight(0xfff0d4, 0, 14, 0.52, 0.65, 1.4);
    this.headSpotR.position.set(1.9, 0.66, 0.62);
    this.headSpotR.target.position.set(7.6, 0.1, 0.8);
    this.scene.add(this.headSpotL, this.headSpotL.target, this.headSpotR, this.headSpotR.target);

    const { skylightMat, lampBulbMat } = this.buildHall();
    this.skylightMat = skylightMat;
    this.lampBulbMat = lampBulbMat;

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;

    this.onResizeBound = () => {
      renderer.setSize(innerWidth, innerHeight);
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
    };
    this.onPointerDownBound = (e: PointerEvent) => {
      if (this.orbit.mode !== 'garage' || e.button !== 0) return;
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      renderer.domElement.setPointerCapture(e.pointerId);
      document.body.classList.add('garage-dragging');
    };
    this.onPointerMoveBound = (e: PointerEvent) => {
      if (!this.dragging) return;
      this.orbit.drag(e.clientX - this.lastX, e.clientY - this.lastY);
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    };
    this.onPointerUpBound = () => {
      if (!this.dragging) return;
      this.dragging = false;
      document.body.classList.remove('garage-dragging');
    };
    this.onWheelBound = (e: WheelEvent) => {
      if (this.orbit.mode !== 'garage') return;
      e.preventDefault();
      this.orbit.zoom(e.deltaY);
    };

    addEventListener('resize', this.onResizeBound);
    renderer.domElement.addEventListener('pointerdown', this.onPointerDownBound);
    addEventListener('pointermove', this.onPointerMoveBound);
    addEventListener('pointerup', this.onPointerUpBound);
    addEventListener('pointercancel', this.onPointerUpBound);
    renderer.domElement.addEventListener('wheel', this.onWheelBound, { passive: false });
  }

  private track<T extends { dispose(): void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  private buildHall(): { skylightMat: THREE.MeshStandardMaterial; lampBulbMat: THREE.MeshStandardMaterial } {
    const concreteTex = this.track(makeConcreteTexture());
    const floorMat = this.track(new THREE.MeshStandardMaterial({ map: concreteTex, roughness: 0.86, metalness: 0.04 }));
    const wallMat = this.track(new THREE.MeshStandardMaterial({ color: 0x3b3e42, roughness: 0.92, metalness: 0.04 }));
    const ceilingMat = this.track(new THREE.MeshStandardMaterial({ color: 0x222528, roughness: 0.95 }));
    const steelMat = this.track(new THREE.MeshStandardMaterial({ color: 0x26292d, roughness: 0.52, metalness: 0.65 }));
    const shutterMat = this.track(new THREE.MeshStandardMaterial({ color: 0x31353a, roughness: 0.58, metalness: 0.45 }));
    const lineMat = this.track(new THREE.MeshStandardMaterial({ color: 0x9b968a, roughness: 0.9 }));
    const rubberMat = this.track(new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.92 }));
    const redMetalMat = this.track(new THREE.MeshStandardMaterial({ color: 0x8f2c22, roughness: 0.48, metalness: 0.35 }));
    const skylightMat = this.track(new THREE.MeshStandardMaterial({
      color: 0xdce4ee, emissive: 0xcbd8e6, emissiveIntensity: 1.05, roughness: 0.3,
    }));
    const lampBulbMat = this.track(new THREE.MeshStandardMaterial({
      color: 0xfff3de, emissive: 0xffebd0, emissiveIntensity: 2.0, roughness: 0.2,
    }));

    const addBox = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, shadow = false) => {
      const mesh = new THREE.Mesh(this.track(new THREE.BoxGeometry(w, h, d)), mat);
      mesh.position.set(x, y, z);
      mesh.receiveShadow = true;
      mesh.castShadow = shadow;
      this.scene.add(mesh);
      return mesh;
    };

    // Concrete floor
    const floor = new THREE.Mesh(this.track(new THREE.PlaneGeometry(16.4, 14.4)), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0.7, 0, 0);
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Subtle grounded contact shadow beneath the car
    const shadowTex = this.track(makeContactShadowTexture());
    const contactMat = this.track(new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }));
    const contact = new THREE.Mesh(this.track(new THREE.PlaneGeometry(4.9, 2.55)), contactMat);
    contact.rotation.x = -Math.PI / 2;
    contact.position.set(0, 0.005, 0);
    this.scene.add(contact);

    // Subtle service-bay floor border lines
    addBox(5.2, 0.004, 0.05, lineMat, 0, 0.003, -1.65);
    addBox(5.2, 0.004, 0.05, lineMat, 0, 0.003, 1.65);

    // Enclosed concrete hall walls (15.4m × 13.6m, height 5.5m)
    const H = 5.5;
    addBox(0.3, H, 14.0, wallMat, -6.9, H / 2, 0);
    addBox(0.3, H, 14.0, wallMat, 8.3, H / 2, 0);
    addBox(15.6, H, 0.3, wallMat, 0.7, H / 2, -6.8);
    addBox(15.6, H, 0.3, wallMat, 0.7, H / 2, 6.8);
    // Ceiling deck
    addBox(15.8, 0.25, 14.2, ceilingMat, 0.7, H, 0);

    // Structural steel columns & roof trusses
    for (const x of [-5.2, -1.6, 2.0, 5.6]) {
      addBox(0.24, H, 0.24, steelMat, x, H / 2, -6.58);
      addBox(0.24, H, 0.24, steelMat, x, H / 2, 6.58);
      addBox(0.22, 0.28, 13.4, steelMat, x, H - 0.26, 0);
    }

    // Back & front ribbed industrial roll-up garage shutters
    for (const wallX of [-6.7, 8.1]) {
      const sign = wallX < 0 ? 1 : -1;
      addBox(0.14, 3.35, 4.6, shutterMat, wallX, 1.68, 0);
      for (let i = 0; i < 8; i++) {
        addBox(0.05, 0.04, 4.55, steelMat, wallX + sign * 0.08, 0.32 + i * 0.4, 0);
      }
      addBox(0.24, 0.24, 4.85, steelMat, wallX + sign * 0.06, 3.45, 0);
    }

    // Frosted upper clerestory skylights on both side walls + back wall
    for (const x of [-3.4, 0.2, 3.8]) {
      addBox(2.6, 0.72, 0.08, skylightMat, x, 4.35, 6.62);
      addBox(2.6, 0.72, 0.08, skylightMat, x, 4.35, -6.62);
    }
    addBox(0.08, 0.65, 4.4, skylightMat, -6.72, 4.4, 0);

    // Two industrial hanging pendant lamps above the car
    const shadeGeo = this.track(new THREE.ConeGeometry(0.42, 0.26, 16, 1, true));
    const bulbGeo = this.track(new THREE.SphereGeometry(0.11, 12, 8));
    for (const x of [-1.25, 1.35]) {
      addBox(0.03, 1.05, 0.03, steelMat, x, 4.82, 0);
      const shade = new THREE.Mesh(shadeGeo, steelMat);
      shade.position.set(x, 4.24, 0);
      this.scene.add(shade);
      const bulb = new THREE.Mesh(bulbGeo, lampBulbMat);
      bulb.position.set(x, 4.14, 0);
      this.scene.add(bulb);
    }

    // Quiet authentic team props in the back-right corner (well outside camera orbit)
    const tyreGeo = this.track(new THREE.TorusGeometry(0.28, 0.115, 10, 22));
    for (let i = 0; i < 3; i++) {
      const tyre = new THREE.Mesh(tyreGeo, rubberMat);
      tyre.rotation.x = Math.PI / 2;
      tyre.position.set(-4.95, 0.115 + i * 0.23, 3.85);
      tyre.castShadow = true;
      tyre.receiveShadow = true;
      this.scene.add(tyre);
    }
    // Low red-oxide tool cabinet & steel workbench along the far wall
    addBox(1.15, 0.92, 0.56, redMetalMat, -4.65, 0.46, 5.65, true);
    addBox(1.18, 0.04, 0.58, steelMat, -4.65, 0.94, 5.65);
    addBox(2.3, 0.07, 0.72, steelMat, -1.9, 0.88, 6.18);
    addBox(0.07, 0.88, 0.68, steelMat, -2.95, 0.44, 6.18);
    addBox(0.07, 0.88, 0.68, steelMat, -0.85, 0.44, 6.18);

    return { skylightMat, lampBulbMat };
  }

  setMode(mode: MenuView): void {
    this.orbit.setMode(mode);
    document.body.classList.toggle('in-garage', mode === 'garage');
    if (mode !== 'garage') {
      this.dragging = false;
      document.body.classList.remove('garage-dragging');
    }
  }

  async setCar(car: CarData, liveryIndex = 0): Promise<void> {
    const token = ++this.loadToken;
    let pending = this.carCache.get(car.id);
    if (!pending) {
      pending = loadCarModel(car);
      this.carCache.set(car.id, pending);
    }
    const model = await pending;
    if (this.disposed || token !== this.loadToken) return;

    if (this.currentModel && this.currentModel !== model) {
      this.carHolder.remove(this.currentModel.root);
    }
    this.currentModel = model;
    this.currentCarId = car.id;

    if (car.liveries.length > 0) {
      const idx = ((liveryIndex % car.liveries.length) + car.liveries.length) % car.liveries.length;
      model.setLivery(car.liveries[idx]);
    }
    model.setInside(false);
    model.lean(0, 0);
    model.root.position.set(0, 0, 0);
    model.root.rotation.set(0, 0, 0);
    model.root.updateMatrixWorld(true);

    // Seat all four tyres flush on the concrete floor (y = 0)
    const wheelWorld = new THREE.Vector3();
    model.wheels.fl.getWorldPosition(wheelWorld);
    const groundOffset = wheelWorld.y - model.wheelRadius;
    if (Number.isFinite(groundOffset)) model.root.position.y = -groundOffset;

    if (model.switches) {
      model.switches.board.auto = false;
      model.switches.board.on.lights = this.lightsOn;
      model.switches.board.on.spots = this.spotsOn;
      model.switches.board.on.hazard = this.hazardOn;
    }

    if (!this.carHolder.children.includes(model.root)) {
      this.carHolder.add(model.root);
    }
    this.syncLightVisuals();
  }

  setLivery(car: CarData, liveryIndex: number): void {
    if (!this.currentModel || this.currentCarId !== car.id || car.liveries.length === 0) return;
    const idx = ((liveryIndex % car.liveries.length) + car.liveries.length) % car.liveries.length;
    this.currentModel.setLivery(car.liveries[idx]);
  }

  setDimmed(on: boolean): void {
    this.dimmed = on;
    this.syncLightVisuals();
  }

  toggleLamp(which: 'lights' | 'spots' | 'hazard'): WorkshopLightsState {
    if (which === 'lights') this.lightsOn = !this.lightsOn;
    if (which === 'spots') this.spotsOn = !this.spotsOn;
    if (which === 'hazard') this.hazardOn = !this.hazardOn;
    const b = this.currentModel?.switches?.board;
    if (b) {
      b.auto = false;
      b.on.lights = this.lightsOn;
      b.on.spots = this.spotsOn;
      b.on.hazard = this.hazardOn;
    }
    this.syncLightVisuals();
    return this.getLightsState();
  }

  getLightsState(): WorkshopLightsState {
    return {
      lights: this.lightsOn,
      spots: this.spotsOn,
      hazard: this.hazardOn,
      dimmed: this.dimmed,
      hasSwitches: Boolean(this.currentModel?.switches),
    };
  }

  private syncLightVisuals(): void {
    const dim = this.dimmed;
    this.hemi.intensity = dim ? 0.24 : 0.95;
    this.keyLight.intensity = dim ? 0.55 : 2.25;
    this.rimLight.intensity = dim ? 0.34 : 0.72;
    this.pendantLight.intensity = dim ? 1.35 : 4.5;
    this.skylightMat.emissiveIntensity = dim ? 0.14 : 1.05;
    this.lampBulbMat.emissiveIntensity = dim ? 0.45 : 2.0;

    const beamPower = (this.lightsOn ? 9 : 0) + (this.spotsOn ? 11 : 0);
    this.headSpotL.intensity = beamPower;
    this.headSpotR.intensity = beamPower;
    // Also light up Swift's procedural LightFront / LightRear slots when lights are on
    U.nightGlow.value = !this.currentModel?.switches && (this.lightsOn || this.spotsOn) ? 0.85 : 0;
  }

  render(dt: number): void {
    if (this.disposed) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const { pos, look } = this.orbit.step(dt, reduced);
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camera.lookAt(look[0], look[1], look[2]);

    if (this.currentModel?.switches) {
      this.currentModel.switches.step(dt, {
        brake: false,
        reverse: false,
        handbrake: true,
        dark: this.dimmed ? 0.92 : 0.35,
      });
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    removeEventListener('resize', this.onResizeBound);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDownBound);
    removeEventListener('pointermove', this.onPointerMoveBound);
    removeEventListener('pointerup', this.onPointerUpBound);
    removeEventListener('pointercancel', this.onPointerUpBound);
    this.renderer.domElement.removeEventListener('wheel', this.onWheelBound);
    document.body.classList.remove('in-garage', 'garage-dragging');

    // Reset shared shader uniforms and renderer exposure cleanly before the stage Look initializes
    this.renderer.toneMappingExposure = 1;
    U.nightGlow.value = 0;
    lampU.dark.value = 0;
    lampU.dash.value = 0;
    lampU.cabin.value = 0;
    lampU.lit.value = 0;
    lampU.beam.value.set(0, 0, 0);

    for (const d of this.disposables) d.dispose();
    this.scene.clear();
  }
}
