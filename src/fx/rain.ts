// Falling rain: streaks in two boxes that go with the camera, the near one with single drops, the far one a veil. Where
// each drop is follows from its number and how far the rain has fallen, so the processor only moves the clock. A drop is
// drawn as long as it falls while the eye (a shutter) is open, seen from the moving camera: at speed the rain comes
// from ahead. None inside the car. And small splashes on the ground close by, a few new ones each frame.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, cross, dot, exp, float, Fn, fract, length, max, min, mix, normalize, positionGeometry, pow, saturate, screenSize, sin, smoothstep, step, uv, varying, vec3, vec4 } from 'three/tsl';
import { ON_CHANGE } from '../look/buffers';
import { toCar } from '../look/carSpace';
import { fogU } from '../look/fog';
import { lampU } from '../look/lamps';
import { uniform } from '../look/shared';
import { U } from '../look/uniforms';
import { mulberry32 } from '../world/relief';
import type { N, V2, V3, V4 } from '../world/vegetation';
import { weatherU, type Air } from '../world/weather';

/** Streaks in a cloudburst, per tier. */
const MANY: Record<string, number> = { high: 22000, medium: 16000, low: 11000, minimal: 6000 }, MOST = MANY.high;
/** Edge of the two boxes (m); the large one is a multiple of the small one, so that one clock serves both. */
const NEAR = 12, FAR = 48, SPLASHES = 140;
/** Seconds a splash lasts, and how long the eye gathers the light of a streak. */
const SPLASH = .22, SHUTTER = 1 / 42;
/** How fast drops fall (m/s): large ones in a storm faster. */
export const falls = (rain: number): number => 6 + 3 * rain;
const wrap = (x: number) => x - FAR * Math.floor(x / FAR);

const sky = (): V3 => mix(U.skyColor as unknown as V3, fogU.color as unknown as V3, .6).mul((weatherU.flash as unknown as N).mul(3).add(1)) as unknown as V3;

export class Rain {
  readonly group = new THREE.Group();
  readonly streaks: THREE.Mesh;
  readonly splashes: THREE.Mesh;
  private readonly drops = new THREE.InstancedBufferGeometry();
  private readonly rings = new THREE.InstancedBufferGeometry();
  private readonly spot: THREE.InstancedBufferAttribute;
  private readonly fallen = uniform(new THREE.Vector3());
  private readonly rush = uniform(new THREE.Vector3(0, -8, 0));
  private readonly now = uniform(0);
  private readonly way = new THREE.Vector3();
  private readonly was = new THREE.Vector3();
  private readonly eyeSpeed = new THREE.Vector3();
  private readonly random = mulberry32(81);
  private next = 0;
  private due = 0;
  private many = MOST;

  constructor(private readonly groundAt: (x: number, z: number) => number) {
    this.group.name = 'rain';
    this.streaks = new THREE.Mesh(this.drops, this.streakMaterial());
    this.splashes = new THREE.Mesh(this.rings, this.splashMaterial());
    const card = (g: THREE.InstancedBufferGeometry) => {
      g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.instanceCount = 0;
    };
    card(this.drops);
    card(this.rings);
    const r = mulberry32(19);
    this.drops.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from({ length: 4 * MOST }, r), 4));
    this.rings.setAttribute('aSpot', this.spot = new THREE.InstancedBufferAttribute(new Float32Array(4 * SPLASHES).fill(-99), 4).setUsage(ON_CHANGE) as THREE.InstancedBufferAttribute);
    for (const m of [this.streaks, this.splashes]) {
      m.frustumCulled = false;
      m.visible = false;
      // before the windows, through which it is seen
      m.renderOrder = 2;
      this.group.add(m);
    }
    this.streaks.name = 'rain-streaks';
    this.splashes.name = 'rain-splashes';
  }

  setQuality(name: string): void { this.many = MANY[name] ?? MOST; }

  private streakMaterial(): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const seed = attribute('aSeed', 'vec4') as unknown as V4, corner = positionGeometry as unknown as V3, rush = this.rush as unknown as V3, eye = cameraPosition as unknown as V3;
    const distant = step(.3, seed.w) as unknown as N, box = mix(float(NEAR), float(FAR), distant) as unknown as N;
    // its place beside the eye
    const at = fract(seed.xyz.add((this.fallen as unknown as V3).div(box))).sub(.5).mul(box).toVar() as unknown as V3, far = length(at).toVar() as unknown as N;
    const size = fract(seed.w.mul(57.3)).mul(.7).add(.65) as unknown as N, pace = length(rush).max(.1) as unknown as N, along = rush.div(pace) as unknown as V3;
    const long = pace.mul(SHUTTER).mul(size), aside = normalize(cross(along, normalize(at.add(vec3(1e-3)))).add(vec3(1e-4))) as unknown as V3;
    // never thinner than half a pixel, but paler; close to the eye it is out of focus: wide and faint
    const real = size.mul(.0011), pixel = far.mul(1.1).div(screenSize.y) as unknown as N, blur = smoothstep(2.2, .5, far).mul(.006) as unknown as N, wide = max(real.add(blur), pixel.mul(.78)) as unknown as N;
    const p = at.add(along.mul(corner.y.sub(.5).mul(long))).add(aside.mul(corner.x.mul(wide))) as unknown as V3;
    // the car is dry inside, and nothing falls through its roof
    const car = (toCar.mul(vec4(eye.add(at), 1)) as unknown as V4).xyz.toVar() as unknown as V3;
    const cabin = step(car.z.abs(), .9).mul(step(-2, car.x)).mul(step(car.x, car.y.mul(-.75).add(1.85))).mul(step(car.y, 1.42)) as unknown as N;
    const shown = cabin.oneMinus().mul(step(.28, far)) as unknown as N;
    mat.positionNode = eye.add(p.mul(shown));
    // what light there is: the sky behind it, and the car's own lamps, in whose beam each drop sparkles
    const beam = lampU.beam as unknown as V3, ahead = car.x.sub(1.9) as unknown as N, off = car.z.abs().sub(.5).max(0).div(max(ahead, .3)).mul(2.2) as unknown as N, high = car.y.sub(.66).abs().div(max(ahead, .3)).mul(5) as unknown as N;
    const lit = exp(off.mul(off).add(high.mul(high)).negate()).mul(step(0, ahead)).mul(beam.x.add(beam.y).mul(.5).add(beam.z)).mul(lampU.dark as unknown as N).div(ahead.mul(ahead).mul(.012).add(1)) as unknown as N;
    const into = pow(saturate(dot(at.div(max(far, .01)), fogU.toSun as unknown as V3)), 6).mul((weatherU.cover as unknown as N).oneMinus());
    const light = varying(sky().mul(1.08).add(vec3(1, .9, .72).mul(lit.mul(1.6))).add(vec3(1, .8, .5).mul(into.mul(2.5)))) as unknown as V3;
    const thin = min(pow(real.div(wide), .45).mul(1.4), 1), strong = varying(thin.mul(mix(float(.6), float(.95), distant)).mul(smoothstep(box.mul(.5), box.mul(.33), far)).mul(shown).mul(pow(fract(seed.w.mul(311.7)), 1.3).mul(.85).add(.35)).mul(lit.mul(1.5).add(1))) as unknown as N;
    const q = uv() as unknown as V2, x = q.x.mul(2).sub(1);
    mat.colorNode = light;
    mat.opacityNode = strong.mul(x.mul(x).oneMinus()).mul(smoothstep(0, .25, q.y)).mul(smoothstep(1, .7, q.y)).min(.8);
    return mat;
  }

  private splashMaterial(): THREE.MeshBasicNodeMaterial {
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide });
    const spot = attribute('aSpot', 'vec4') as unknown as V4, corner = positionGeometry as unknown as V3, age = (this.now as unknown as N).sub(spot.w).div(SPLASH) as unknown as N, alive = step(0, age).mul(step(age, 1)) as unknown as N;
    const seed = fract(spot.w.mul(91.7).add(spot.x.mul(13.3))) as unknown as N, size = seed.mul(.024).add(.016).mul(age.mul(.7).add(.5)).mul(alive) as unknown as N;
    const to = (cameraPosition as unknown as V3).sub(spot.xyz) as unknown as V3, side = normalize(vec3(to.z.negate(), 0, to.x).add(vec3(1e-4, 0, 0))) as unknown as V3;
    mat.positionNode = spot.xyz.add(side.mul(corner.x.mul(size))).add(vec3(0, 1, 0).mul(corner.y.mul(size).mul(1.5)));
    const q = uv() as unknown as V2, a = varying(age) as unknown as N, s = varying(seed) as unknown as N;
    mat.colorNode = sky().mul(1.1);
    mat.opacityNode = Fn(() => {
      // a crown: fine drops on a fan that opens and falls back
      const x = q.x.mul(2).sub(1), y = q.y, rise = float(1).sub(x.mul(x)).mul(a.mul(3.1).sin().mul(.75).add(.2)), rim = smoothstep(.28, 0, y.sub(rise).abs()), grain = sin(x.mul(19).add(s.mul(50))).mul(sin(y.mul(23).add(s.mul(90)).add(x.mul(7)))).mul(.5).add(.5);
      const foot = smoothstep(.16, 0, y).mul(float(1).sub(x.mul(x)));
      return rim.mul(grain.mul(.9).add(.1)).add(foot.mul(.5)).mul(a.oneMinus()).mul(.5);
    })() as unknown as N;
    return mat;
  }

  /** `eye`: the camera; `car`: where the splashes lie about. */
  update(dt: number, air: Air, eye: THREE.Vector3, car: THREE.Vector3, ahead: THREE.Vector3): void {
    const on = air.rain > .004, { way, was, eyeSpeed } = this;
    this.streaks.visible = this.splashes.visible = on;
    const step = way.copy(eye).sub(was);
    was.copy(eye);
    if (!on) { eyeSpeed.set(0, 0, 0); return; }
    // a new view is not a fast flight
    if (dt > 0) eyeSpeed.lerp(step.length() > 4 ? step.set(0, 0, 0) : step.divideScalar(dt), 1 - Math.exp(-12 * dt));
    way.set(1.5, 0, .9).multiplyScalar(air.wind).setY(-falls(air.rain));
    const now = this.now.value = (this.now.value + dt) % 1000, f = this.fallen.value;
    this.fall.addScaledVector(way, dt);
    this.fall.set(wrap(this.fall.x), wrap(this.fall.y), wrap(this.fall.z));
    f.set(wrap(this.fall.x - eye.x), wrap(this.fall.y - eye.y), wrap(this.fall.z - eye.z));
    this.rush.value.copy(way).sub(eyeSpeed);
    this.drops.instanceCount = Math.round(this.many * (.12 + .88 * air.rain));

    this.due = Math.min(this.due + dt * air.rain * SPLASHES / SPLASH * (this.many / MOST), 24);
    const a = this.spot.array as Float32Array, { random } = this;
    if (this.due < 1) return;
    for (; this.due >= 1; this.due--, this.next = (this.next + 1) % SPLASHES) {
      const r = .8 + 10 * random() ** .8, t = (random() - .5) * 4.4, x = car.x + ahead.x * (1 + r * Math.cos(t)) - ahead.z * r * Math.sin(t), z = car.z + ahead.z * (1 + r * Math.cos(t)) + ahead.x * r * Math.sin(t);
      a.set([x, this.groundAt(x, z) + .005, z, now - .03 * random()], 4 * this.next);
    }
    this.rings.instanceCount = SPLASHES;
    this.spot.needsUpdate = true;
  }
  private readonly fall = new THREE.Vector3();
}
