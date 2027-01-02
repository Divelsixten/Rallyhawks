// The garage behind the main menu (tools/convert/garage.mjs makes the model) and its 360° orbit camera.
import * as THREE from 'three/webgpu';
import { loadCarModel, type CarModel } from '../car/carModel';
import { setShape } from '../car/shape';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { loadGlb, type CarData } from '../data';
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

const INTRO_PRESET: CameraPreset = { yaw: 0, pitch: 0.08, dist: 4.5, target: [0.3, 0.62, 0] };

const VIEW_PRESETS: Record<MenuView, CameraPreset> = {
  main:     { yaw: -0.46, pitch: 0.14, dist: 4.75, target: [0.22, 0.68, -0.08] },
  garage:   { yaw: -0.56, pitch: 0.21, dist: 4.55, target: [0.05, 0.68, 0.0] },
  single:   { yaw: -0.82, pitch: 0.18, dist: 5.0, target: [0.65, 0.72, -0.35] },
  multi:    { yaw: -0.78, pitch: 0.19, dist: 5.0,  target: [0.6,  0.72, -0.3] },
  settings: { yaw: -0.44, pitch: 0.16, dist: 4.8,  target: [0.55, 0.7,  0.25] },
  credits:  { yaw: -0.38, pitch: 0.22, dist: 4.9,  target: [0.45, 0.75, 0.2] },
};

export const ORBIT_MIN_PITCH = 0.08;
export const ORBIT_MAX_PITCH = 0.62;
export const ORBIT_MIN_DIST = 2.9;
export const ORBIT_MAX_DIST = 4.9;
/** The lamps hang just above this height (m). */
const CEILING = 2.05;

/** Where the lamps of the hall hang over the middle line: x, height (m). */
const LAMPS = [[-6.1, 2.4], [-3.9, 2.3], [-1.9, 2.25], [.7, 2.2], [4.4, 2.45], [6.2, 2.45], [8, 2.45]];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** How bright everything is with the lamps on. */
const LIGHT = { hemi: .3, key: 120, rim: .3, lamps: 7, cool: 26, glow: 9, room: 1 };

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
  private introHold = false;
  private introGlide = 0;

  constructor(initial: MenuView = 'main') {
    const p = VIEW_PRESETS[initial];
    this.mode = initial;
    this.yaw = this.targetYaw = p.yaw;
    this.pitch = this.targetPitch = p.pitch;
    this.dist = this.targetDist = p.dist;
    this.target = [...p.target];
    this.goalTarget = [...p.target];
  }

  /** Lock straight onto the VAZ-2108 front lamp cluster for the boot Match-Cut. */
  snapToIntro(): void {
    this.introHold = true;
    this.introGlide = 0;
    this.yaw = this.targetYaw = INTRO_PRESET.yaw;
    this.pitch = this.targetPitch = INTRO_PRESET.pitch;
    this.dist = this.targetDist = INTRO_PRESET.dist;
    this.target[0] = this.goalTarget[0] = INTRO_PRESET.target[0];
    this.target[1] = this.goalTarget[1] = INTRO_PRESET.target[1];
    this.target[2] = this.goalTarget[2] = INTRO_PRESET.target[2];
  }

  /** Release the frontal Match-Cut and glide smoothly to the current menu angle. */
  releaseIntro(): void {
    if (!this.introHold) return;
    this.introHold = false;
    this.introGlide = 1.6;
    this.setMode(this.mode);
  }

  setMode(next: MenuView): void {
    this.mode = next;
    this.introHold = false;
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
    if (this.introGlide > 0) this.introGlide = Math.max(0, this.introGlide - safeDt);
    const drift = !reducedMotion && !this.introHold && this.mode !== 'garage' ? Math.sin(this.clock * 0.24) * 0.11 : 0;
    const driftPitch = !reducedMotion && !this.introHold && this.mode !== 'garage' ? Math.sin(this.clock * 0.17) * 0.014 : 0;
    const speed = this.introGlide > 0 ? 2.4 : 6.5;
    const k = reducedMotion ? 1 : 1 - Math.exp(-safeDt * speed);

    const aimYaw = this.targetYaw + drift;
    const aimPitch = clamp(this.targetPitch + driftPitch, ORBIT_MIN_PITCH, ORBIT_MAX_PITCH);
    this.yaw += (aimYaw - this.yaw) * k;
    this.pitch += (aimPitch - this.pitch) * k;
    this.dist += (this.targetDist - this.dist) * k;
    for (let i = 0; i < 3; i++) this.target[i] += (this.goalTarget[i] - this.target[i]) * k;

    // far back the camera stays lower, under the lamps
    const pitch = Math.min(this.pitch, Math.asin(Math.min(1, (CEILING - this.target[1]) / this.dist))), cp = Math.cos(pitch);
    return {
      pos: [
        this.target[0] + this.dist * cp * Math.cos(this.yaw),
        this.target[1] + this.dist * Math.sin(pitch),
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

function makeContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  // the body's soft shade, darkest in the middle, and a small dark patch under each tyre
  const blob = (x: number, y: number, rx: number, ry: number, dark: number) => {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(5,6,7,${dark})`);
    g.addColorStop(.72, `rgba(5,6,7,${dark * .85})`);
    g.addColorStop(1, 'rgba(5,6,7,0)');
    ctx.setTransform(rx, 0, 0, ry, x, y);
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  };
  blob(128, 128, 116, 106, .88);
  for (const x of [69, 187]) for (const y of [70, 186]) blob(x, y, 24, 20, .8);
  return new THREE.CanvasTexture(c);
}

/** The garage at night, rendered directly on the shared WebGPURenderer. */
/** Free what a model holds on the graphics card. Pictures shared with the race's car are simply sent anew. */
function release(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.geometry) return;
    mesh.geometry.dispose();
    for (const m of [mesh.material].flat()) {
      for (const v of Object.values(m)) {
        if ((v as THREE.Texture | null)?.isTexture && !(v as THREE.Texture).isRenderTargetTexture) (v as THREE.Texture).dispose();
        else if ((v as THREE.Node | null)?.isNode) (v as THREE.Node).traverse((n) => {
          const t = (n as THREE.TextureNode).isTextureNode ? (n as THREE.TextureNode).value : null;
          if (t && !t.isRenderTargetTexture && !(t as THREE.DepthTexture).isDepthTexture) t.dispose();
        });
      }
      m.dispose();
    }
  });
}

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
  private readonly keyLight: THREE.SpotLight;
  private readonly rimLight: THREE.DirectionalLight;
  private readonly lampLights: THREE.PointLight[];
  private readonly coolLight: THREE.PointLight;
  private readonly bulbMat: THREE.MeshStandardMaterial;
  private readonly headSpotL: THREE.SpotLight;
  private readonly headSpotR: THREE.SpotLight;

  private dimmed = false;
  private lightsOn = true;
  private spotsOn = true;
  private hazardOn = false;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private disposed = false;

  /** Share of the pixels it draws on a slow computer, and the frames it is judged by. */
  private share = 1;
  private ratio = 1;
  private spent = 0;
  private frames = -60;

  private readonly onResizeBound: () => void;
  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: () => void;
  private readonly onWheelBound: (e: WheelEvent) => void;

  constructor(private readonly renderer: THREE.WebGPURenderer) {
    this.camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.15, 60);
    // CRITICAL: carModel.ts puts car meshes on CAR_LAYER so the stage can give them their own shadow map.
    this.camera.layers.enable(CAR_LAYER);

    this.scene.background = new THREE.Color(0x0b0d0f);
    this.scene.add(this.carHolder);

    // the soft light comes from the room itself (see `furnish`), a little more from above
    this.hemi = new THREE.HemisphereLight(0xdfe8f2, 0x4a4641, LIGHT.hemi);
    this.scene.add(this.hemi);

    // a pool of light round the car; the ceiling throws no shadow, so the lamp may hang above it
    this.keyLight = new THREE.SpotLight(0xffe2b8, LIGHT.key, 0, .66, .9, 2);
    this.keyLight.position.set(1.3, 7.2, -1.9);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 3;
    this.keyLight.shadow.camera.far = 12;
    this.keyLight.shadow.bias = -0.0006;
    this.keyLight.shadow.normalBias = .02;
    this.keyLight.shadow.radius = 4;
    this.keyLight.shadow.camera.layers.enable(CAR_LAYER);
    this.scene.add(this.keyLight, this.keyLight.target);

    this.rimLight = new THREE.DirectionalLight(0xbcd0e6, LIGHT.rim);
    this.rimLight.position.set(-5.2, 3.8, 3.5);
    this.scene.add(this.rimLight);

    this.bulbMat = this.track(new THREE.MeshStandardMaterial({ color: 0xfff6e8, emissive: 0xffeed6, emissiveIntensity: LIGHT.glow, roughness: 0.3 }));
    this.lampLights = this.lightLamps();
    this.coolLight = new THREE.PointLight(0x8fb8ec, LIGHT.cool, 11, 1.6);
    this.coolLight.position.set(-6.2, 2.5, 4.3); // cold daylight at the far end, by the letters
    this.scene.add(this.coolLight);

    // Live headlight / spot floor cones (toggled from Garage)
    this.headSpotL = new THREE.SpotLight(0xfff0d4, 0, 14, 0.52, 0.65, 1.4);
    this.headSpotL.position.set(1.9, 0.66, -0.62);
    this.headSpotL.target.position.set(7.6, 0.1, -0.8);
    this.headSpotR = new THREE.SpotLight(0xfff0d4, 0, 14, 0.52, 0.65, 1.4);
    this.headSpotR.position.set(1.9, 0.66, 0.62);
    this.headSpotR.target.position.set(7.6, 0.1, 0.8);
    this.scene.add(this.headSpotL, this.headSpotL.target, this.headSpotR, this.headSpotR.target);

    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;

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

  /** The quality chosen in the settings holds here too. `ratio`: pixels of the picture per pixel of the page. */
  setQuality(tier: string | null, ratio: number): void {
    const { shadow } = this.keyLight, size = tier === 'minimal' ? 256 : tier === 'low' ? 512 : 1024;
    this.ratio = ratio;
    this.share = 1;
    this.frames = -60;
    this.renderer.setPixelRatio(ratio);
    if (shadow.mapSize.x === size) return;
    shadow.mapSize.set(size, size);
    shadow.map?.dispose();
    shadow.map = null;
  }

  /** Fewer pixels where the hall would stutter. */
  private ease(dt: number): void {
    if (++this.frames <= 0) { this.spent = 0; return; }
    this.spent += dt;
    if (this.frames < 40) return;
    const slow = this.spent / this.frames > .03;
    this.frames = 0;
    this.spent = 0;
    if (!slow || this.share <= .5) return;
    this.share -= .25;
    this.renderer.setPixelRatio(this.ratio * this.share);
  }

  private track<T extends { dispose(): void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  /** The bulbs in the hall's hanging lamps; two of them light the room, the spot above the car stands in for a third. */
  private lightLamps(): THREE.PointLight[] {
    const bulb = this.track(new THREE.SphereGeometry(.045, 12, 8));
    for (const [x, y] of LAMPS) {
      const m = new THREE.Mesh(bulb, this.bulbMat);
      m.position.set(x, y - .08, 0);
      this.scene.add(m);
    }
    return [LAMPS[1], LAMPS[4]].map(([x, y]) => {
      const light = new THREE.PointLight(0xffc88a, LIGHT.lamps, 9, 1.6);
      light.position.set(x, y - .3, 0);
      this.scene.add(light);
      return light;
    });
  }

  /** Loads the room, and lets what shines in it shine on the metal and paint. Without the file the car stands in the dark. */
  async furnish(): Promise<void> {
    const gltf = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/garage.glb');
    if (this.disposed) return;
    gltf.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      this.disposables.push(mesh.geometry, mat, ...[mat.map, mat.normalMap, mat.roughnessMap, mat.aoMap].filter((x) => x !== null));
      for (const map of [mat.map, mat.normalMap]) if (map) map.anisotropy = 8;
      mesh.receiveShadow = true;
    });
    this.scene.add(gltf.scene);
    const shade = this.track(makeContactShadowTexture()), contact = new THREE.Mesh(this.track(new THREE.PlaneGeometry(5.3, 3)), this.track(new THREE.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false })));
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = .006;
    // Bake environment map at full workshop brightness, then restore current dimmed state
    this.syncLightVisuals(false);
    this.carHolder.visible = false;
    const maker = new THREE.PMREMGenerator(this.renderer), seen = maker.fromScene(this.scene, .02, .1, 30, { position: new THREE.Vector3(0, 1.1, 0) });
    maker.dispose();
    this.carHolder.visible = true;
    this.scene.environment = this.track(seen).texture;
    this.scene.add(contact);
    this.syncLightVisuals();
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
      pending.catch(() => this.carCache.delete(car.id)); // chosen again, it is loaded again
    }
    const model = await pending;
    if (this.disposed || token !== this.loadToken) return;

    if (this.currentModel && this.currentModel !== model) {
      this.carHolder.remove(this.currentModel.root);
    }
    this.currentModel = model;
    this.currentCarId = car.id;
    setShape(car.id); // it may come from the cache

    if (car.liveries.length > 0) {
      const idx = ((liveryIndex % car.liveries.length) + car.liveries.length) % car.liveries.length;
      model.setLivery(car.liveries[idx]);
    }
    model.setInside(false);
    model.lean(0, 0);
    model.root.position.set(0, 0, 0);
    model.root.rotation.set(0, 0, 0);
    model.root.updateMatrixWorld(true);

    // Seat all four tyres flush on the stage (y = 0)
    const wheelWorld = new THREE.Vector3();
    model.wheels.fl.getWorldPosition(wheelWorld);
    const groundOffset = wheelWorld.y - model.wheelRadius;
    if (Number.isFinite(groundOffset)) model.root.position.y = -groundOffset;

    if (model.switches) {
      model.switches.board.on.lights = this.lightsOn;
      model.switches.board.on.spots = this.spotsOn;
      model.switches.board.on.hazard = this.hazardOn;
      // Pre-warm lamp brightness & halo darkness so all 8 VAZ-2108 front lamps shine on frame 0
      lampU.dark.value = this.dimmed ? 0.95 : 0.35;
      model.switches.step(0.5, { brake: false, reverse: false, handbrake: true, dark: this.dimmed ? 0.95 : 0.35 });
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

  private syncLightVisuals(dim = this.dimmed): void {
    this.hemi.intensity = LIGHT.hemi * (dim ? .2 : 1);
    this.keyLight.intensity = LIGHT.key * (dim ? .08 : 1);
    this.rimLight.intensity = LIGHT.rim * (dim ? .5 : 1);
    this.coolLight.intensity = LIGHT.cool * (dim ? .12 : 1);
    for (const l of this.lampLights) l.intensity = LIGHT.lamps * (dim ? .04 : 1);
    this.bulbMat.emissiveIntensity = LIGHT.glow * (dim ? .04 : 1);
    this.scene.environmentIntensity = LIGHT.room * (dim ? .22 : 1);

    const beamPower = (this.lightsOn ? 9 : 0) + (this.spotsOn ? 11 : 0);
    this.headSpotL.intensity = beamPower;
    this.headSpotR.intensity = beamPower;
    U.nightGlow.value = !this.currentModel?.switches && (this.lightsOn || this.spotsOn) ? 0.85 : 0;
  }

  render(dt: number): void {
    if (this.disposed) return;
    if (dt > 0) this.ease(dt);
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
    // the race loads its own car; those shown here would fill hundreds of megabytes
    for (const car of this.carCache.values()) car.then((m) => release(m.root), () => {});
    this.carCache.clear();
    this.currentModel = null;
    this.carHolder.clear();
    this.scene.clear();
  }
}
