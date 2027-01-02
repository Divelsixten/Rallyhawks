// Daytime-only Look for the Rallyhawks Playground, preserving 6a081df's dynamic lens FX telemetry.
import * as THREE from 'three/webgpu';
import { resolveCondition, whiteBalance, type Condition, type ConditionsJson } from './conditions';
import { fogU, heightFog } from './fog';
import { Post, postU, SEAM_TEST, type DofConfig } from './post';
import { CAR_LAYER, SunShadows } from './shadows';
import { modest, QUALITY, type Quality } from './quality';
import { U, TINTED } from './uniforms';
import { weather } from '../world/weather';
import { airU } from './airLight';
import { AirLight } from './weatherLight';
import { interpTo, type LensTelemetry } from '../camera/chaseCamera';

const EXPOSURE_SCALE = 0.94;
const SKY_SCALE = 1.35;

export interface LookOptions {
  quality: string;
  scale?: number;
  upscale?: 'browser' | 'fsr';
  post: boolean;
  condition?: string;
  override?: Partial<Quality>;
  dof: Omit<DofConfig, 'clear' | 'scale'> & { scale?: number };
}

export class Look {
  sun!: THREE.DirectionalLight;
  readonly sky = new THREE.HemisphereLight();
  post!: Post;
  quality!: Quality;
  qualityName = '';
  onQuality?: (q: Quality, name: string) => void;
  readonly uniforms = { U, postU, fogU };
  readonly calib = { exposure: EXPOSURE_SCALE, sky: SKY_SCALE };
  cond!: Condition;
  private shadows!: SunShadows;
  private fogHeight: number | null = null;
  private tmp = new THREE.Vector3();
  private fogOff = false;
  private basePixelRatio = 1;
  private vertexFog = heightFog();
  private readonly air = new AirLight();

  constructor(private renderer: THREE.WebGPURenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera,
    private json: ConditionsJson, private opts: LookOptions) {
    scene.add(this.sky);
    camera.layers.enable(CAR_LAYER);
    this.fogOff = !!new URLSearchParams(location.search).get('lookoff')?.includes('fog');
    this.basePixelRatio = renderer.getPixelRatio();
    this.setQuality(opts.quality, opts.scale ?? 1);
    this.setPost(opts.post);
  }

  private placeFog(): void {
    const want = this.fogOff || (this.quality.postFog && this.post.enabled) ? null : this.vertexFog;
    if (this.scene.fogNode !== want) this.scene.fogNode = want;
    fogU.inScene.value = want ? 1 : 0;
  }

  get scale(): number {
    return this.quality.scale;
  }

  /** FSR costs a little on every pixel of the screen. The low tiers have it at any scale, because building it in the race would stop the game; the others, whose scale seldom moves, only if they start below 1. */
  private wantsFsr(name: string, scale: number): boolean {
    return this.opts.upscale === 'fsr' && (modest(name) || (!this.post && scale < 1));
  }

  /** Another number of pixels per pixel of the page. Takes hold with the next change of quality. */
  set pixels(ratio: number) { this.basePixelRatio = ratio; this.qualityName = ''; }

  setQuality(name: string, scale = 1): void {
    if (this.quality && name === this.qualityName && (this.post.upscales || !this.wantsFsr(name, scale))) {
      this.quality.scale = scale;
      if (this.post.upscales) this.post.setScale(scale);
      else this.renderer.setPixelRatio(this.basePixelRatio * scale);
      return;
    }
    this.qualityName = QUALITY[name] ? name : 'high';
    const q = (this.quality = { ...QUALITY[this.qualityName], ...this.opts.override, scale });
    const old = this.sun;
    if (old) {
      this.scene.remove(old, old.target);
      this.shadows.dispose();
      old.dispose();
    }
    const sun = (this.sun = new THREE.DirectionalLight());
    sun.castShadow = q.cascades > 0;
    this.shadows = new SunShadows(sun, q.cascades, q.shadowMap, q.shadowFar);
    sun.shadow.shadowNode = this.shadows;
    this.scene.add(sun, sun.target);
    const postOn = this.post?.enabled ?? true;
    this.post?.dispose();
    const fsr = this.wantsFsr(this.qualityName, scale);
    const ratio = this.basePixelRatio * (fsr ? 1 : q.scale);
    if (Math.abs(this.renderer.getPixelRatio() - ratio) > 1e-6) this.renderer.setPixelRatio(ratio);
    this.post = new Post(this.renderer, this.scene, this.camera, { ...q, scale: fsr ? q.scale : 1, upscale: fsr, postFog: q.postFog && !this.fogOff });
    this.post.enabled = postOn;
    this.placeFog();
    if (this.cond) this.setCondition(this.cond.name);
    this.onQuality?.(q, this.qualityName);
  }

  setPost(on: boolean): void {
    this.post.enabled = on;
    this.placeFog();
    this.renderer.toneMapping = on ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  }

  setCondition(name = 'afternoon'): void {
    this.air.reset();
    const c = (this.cond = resolveCondition(this.json, name));
    this.sun.color.copy(c.sun.color);
    this.sun.intensity = c.sun.intensity;
    const sc = c.fog.inscatter, lum = 0.2126 * sc.r + 0.7152 * sc.g + 0.0722 * sc.b;
    this.sky.color.copy(c.sky.color).multiply(sc.clone().multiplyScalar(1 / Math.max(lum, 1e-4)));
    this.sky.groundColor.copy(c.sky.lower).multiply(c.sky.color);
    this.sky.intensity = c.sky.intensity * this.calib.sky;

    U.nightGlow.value = 0;
    U.wind.value = c.mpc.wind;
    U.skyColor.value.copy(c.mpc.skyColor);
    U.wet.value = 0;
    U.snow.value = 0;
    for (const k of TINTED) {
      const t = c.mpc.tints[k] ?? [1, 1, 1, 1];
      U.tint[k].value.set(t[0], t[1], t[2], t[3]);
    }

    const f = c.fog;
    fogU.density.value = f.density;
    fogU.falloff.value = f.falloff;
    fogU.start.value = f.start;
    fogU.minTransmittance.value = 1 - f.maxOpacity;
    fogU.color.value.copy(f.inscatter);
    fogU.dirColor.value.copy(f.dirInscatter);
    fogU.dirExponent.value = f.dirExponent;
    fogU.dirStart.value = f.dirStart;
    fogU.toSun.value.copy(c.sun.dir).negate();
    this.scene.background = SEAM_TEST ? new THREE.Color(1, 0, 1) : f.inscatter.clone();

    const p = c.post;
    postU.exposure.value = Math.pow(2, p.exposureBias) * this.calib.exposure;
    postU.toneCurve.value = p.toneCurve;
    postU.aoIntensity.value = p.aoIntensity;
    postU.whiteBalance.value.copy(whiteBalance(p.whiteTemp));
    postU.tint.value.copy(p.tint);
    postU.saturation.value.copy(p.saturation);
    postU.contrast.value = p.contrast;
    postU.gainShadows.value.copy(p.gainShadows);
    postU.offsetShadows.value.copy(p.offsetShadows);
    postU.vignette.value = p.vignette;
    postU.grain.value = p.grain;
    this.post.setBloom(p.bloom, p.bloomThreshold);
  }

  update(dt: number, carPos: THREE.Vector3, width: number, height: number, lens?: LensTelemetry): void {
    const cam = this.camera;
    U.carPos.value.copy(carPos).y += 0.4;
    U.camPos.value.copy(cam.position);
    const target = carPos.y + this.cond.fog.heightOffset;
    this.fogHeight = this.fogHeight === null ? target : interpTo(this.fogHeight, target, dt, this.cond.fog.followSpeed);
    fogU.height.value = this.fogHeight;
    this.air.update(dt, this.cond, weather.air, weather.flash, this.sun, this.sky, this.calib, () => this.setCondition(this.cond.name));
    this.under(dt);
    const sunny = airU.sun.value;
    this.shadows.off = sunny < .01;
    this.sun.target.position.copy(carPos);
    this.sun.position.copy(carPos).addScaledVector(this.cond.sun.dir, -200);
    this.shadows.place(cam, carPos, this.cond.sun.dir);
    // the sun on the screen; its shafts fade out as it leaves the view
    const ahead = this.tmp.copy(this.cond.sun.dir).negate().dot(cam.getWorldDirection(new THREE.Vector3()));
    const sunAt = this.tmp.copy(this.cond.sun.dir).multiplyScalar(-1000).add(cam.position).project(cam);
    if (ahead > .05) postU.sunAt.value.set(sunAt.x * .5 + .5, this.sunRow(sunAt.y));
    postU.shafts.value = (.4 + .55 * this.shade) * sunny * THREE.MathUtils.smoothstep(ahead, .3, .85);
    if (lens) {
      postU.motionBlur.value = lens.motionBlur;
      postU.chroma.value = lens.chroma;
      postU.lensDirt.value = lens.lensDirt;
      postU.lensDirtTint.value.setRGB(lens.dirtR, lens.dirtG, lens.dirtB);
      postU.carScreenPos.value.set(lens.carScreenX, lens.carScreenY);
    } else {
      postU.motionBlur.value = 0;
      postU.chroma.value = 0;
      postU.lensDirt.value = 0;
    }
    const viewDepth = this.tmp.copy(carPos).setY(carPos.y + 0.6).sub(cam.position).dot(cam.getWorldDirection(new THREE.Vector3()));
    const gameplayScale = lens?.inside ? 0 : lens?.isChase ? 0.14 : 0.45;
    this.post.update(width, height, viewDepth, {
      ...this.opts.dof,
      clear: true,
      scale: (this.opts.dof.scale ?? 1) * gameplayScale,
    });
  }

  /** 0..1: how deep in the forest the car is. */
  deep = 0;
  private shade = 0;

  /** Under a closed canopy little sky gets down, mist hangs between the trunks, and only the sun's own beams are bright. */
  private under(dt: number): void {
    const was = this.shade, k = this.shade = was + (this.deep - was) * (1 - Math.exp(-dt * 1.1)), { cond: c, calib } = this, f = c.fog;
    if (Math.max(was, this.deep) < .002) { this.shade = 0; if (!was) return; }
    // a clear evening leaves these alone once they are set; the weather writes them anew each time
    if (airU.grey.value === 0 && airU.shut.value === 0) {
      fogU.density.value = f.density;
      fogU.start.value = f.start;
      fogU.color.value.copy(f.inscatter);
      fogU.dirColor.value.copy(f.dirInscatter);
      fogU.dirStart.value = f.dirStart;
      this.sky.intensity = c.sky.intensity * calib.sky;
      postU.saturation.value.copy(c.post.saturation);
    }
    const mix = THREE.MathUtils.lerp;
    fogU.density.value *= mix(1, 4.2, k);
    fogU.start.value = mix(fogU.start.value, 9, k);
    fogU.dirStart.value = mix(f.dirStart, 5, k);
    fogU.color.value.multiplyScalar(mix(1, .8, k));
    fogU.dirColor.value.multiplyScalar(mix(1, 1.5, k));
    this.sky.intensity *= mix(1, .62, k);
    postU.saturation.value.multiplyScalar(mix(1, .86, k));
  }

  freezeShadows = (on: boolean): void => this.shadows.freeze(on);

  /** Screen rows count from the top. */
  private sunRow(ndcY: number): number {
    return .5 - ndcY * .5;
  }

  render(): void {
    this.post.render();
  }
}
