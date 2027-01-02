// Clouds as real volumes. They are far too dear for every pixel of every frame, so they are worked out into a picture of
// the whole sky, a few small squares of it per frame, and the sky shows the last two pictures, one fading into the other
// while the next is being made. Between pictures the wind moves them on. A picture keeps no colours but how much light
// of the sun and of the sky each cloud sends down and how much lets through, so dusk, gaps in the clouds and lightning
// change it at once. With a clear sky nothing of this runs.
import * as THREE from 'three/webgpu';
import { dot, exp, float, Fn, fract, If, Loop, max, mix, normalize, pow, saturate, smoothstep, texture, texture3D, uv, vec3, vec4 } from 'three/tsl';
import { airU } from '../look/airLight';
import { fogU } from '../look/fog';
import { uniform } from '../look/shared';
import { weather, type WeatherKind } from './weather';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

/** What the clouds are made of in each weather: how shut, how high their bellies hang and how thick they are (m), how dense, how much of an even layer there is between them. */
interface CloudKind { cover: number; base: number; thick: number; dense: number; layer: number }
const CLOUDS: Record<WeatherKind, CloudKind> = {
  clear: { cover: .5, base: 1400, thick: 700, dense: 1, layer: 0 },
  cloudy: { cover: .66, base: 1350, thick: 800, dense: 1, layer: 0 },
  fog: { cover: .8, base: 700, thick: 600, dense: 1, layer: .5 },
  rain: { cover: .8, base: 800, thick: 1000, dense: 1, layer: .42 },
  storm: { cover: .88, base: 850, thick: 1700, dense: 1.2, layer: .4 },
};

/** Edge of the block of noise, which repeats in all directions. */
const SIZE = 48;
/** Metres that one block covers, for the clouds themselves and for their ragged edges; radius of the earth (m), smaller than life, so that the clouds of the horizon stay large enough to draw. */
const BLOCK = 5600, CRUMBS = 1500, EARTH = 7e5;

/** Two kinds of cloud stuff: soft billows (red) and finer lumps (green), 0..255, repeating at all faces. */
export function cloudNoise(size = SIZE, seed = 7): Uint8Array<ArrayBuffer> {
  let s = seed;
  const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const count = size ** 3, billow = new Float32Array(count), soft = new Float32Array(count), fine = new Float32Array(count);
  // distance to the nearest of one point per cell: lumps like cauliflower
  const lumps = (cells: number, much: number, out: Float32Array) => {
    const p = Float32Array.from({ length: cells ** 3 * 3 }, r), step = cells / size;
    for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const fx = x * step, fy = y * step, fz = z * step, cx = Math.floor(fx), cy = Math.floor(fy), cz = Math.floor(fz);
      let near = 1;
      for (let c = cz - 1; c <= cz + 1; c++) for (let b = cy - 1; b <= cy + 1; b++) for (let a = cx - 1; a <= cx + 1; a++) {
        const k = 3 * (((c + cells) % cells * cells + (b + cells) % cells) * cells + (a + cells) % cells), dx = a + p[k] - fx, dy = b + p[k + 1] - fy, dz = c + p[k + 2] - fz;
        near = Math.min(near, dx * dx + dy * dy + dz * dz);
      }
      out[i] += much * (1 - Math.sqrt(near));
    }
  };
  // plain smooth noise, in three sizes
  const waves = (cells: number, much: number) => {
    const p = Float32Array.from({ length: cells ** 3 }, r), step = cells / size, bend = (t: number) => t * t * (3 - 2 * t);
    for (let z = 0, i = 0; z < size; z++) for (let y = 0; y < size; y++) for (let x = 0; x < size; x++, i++) {
      const fx = x * step, fy = y * step, fz = z * step, cx = Math.floor(fx), cy = Math.floor(fy), cz = Math.floor(fz), u = bend(fx - cx), v = bend(fy - cy), w = bend(fz - cz);
      const at = (a: number, b: number, c: number) => p[((cz + c) % cells * cells + (cy + b) % cells) * cells + (cx + a) % cells];
      const row = (b: number, c: number) => at(0, b, c) * (1 - u) + at(1, b, c) * u, sheet = (c: number) => row(0, c) * (1 - v) + row(1, c) * v;
      soft[i] += much * (sheet(0) * (1 - w) + sheet(1) * w);
    }
  };
  waves(4, .55); waves(8, .3); waves(16, .15);
  lumps(4, .6, billow); lumps(8, .4, billow);
  lumps(8, .6, fine); lumps(16, .4, fine);
  const out = new Uint8Array(count * 2), spread = (a: Float32Array) => { let lo = Infinity, hi = -Infinity; for (const v of a) { lo = Math.min(lo, v); hi = Math.max(hi, v); } return (v: number) => (v - lo) / (hi - lo); };
  for (let i = 0; i < count; i++) billow[i] = soft[i] * .55 + billow[i] * .45;
  const a = spread(billow), b = spread(fine);
  for (let i = 0; i < count; i++) { out[2 * i] = 255 * a(billow[i]); out[2 * i + 1] = 255 * b(fine[i]); }
  return out;
}

function noiseTexture(): THREE.Data3DTexture {
  const t = new THREE.Data3DTexture(cloudNoise(), SIZE, SIZE, SIZE);
  t.format = THREE.RGFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** What the picture being made shows; it stays the same until the picture is done. */
const make = {
  cover: uniform(0), base: uniform(1000), thick: uniform(1000), dense: uniform(1), layer: uniform(0),
  /** How far the wind has carried the clouds (m), and how far they have changed by themselves. */
  drift: uniform(new THREE.Vector2()), age: uniform(0), turn: uniform(0),
};
const KEYS = ['cover', 'base', 'thick', 'dense', 'layer'] as const;

/** Where a direction lies in the picture: the horizon is a circle, the zenith its middle. */
const placeOf = (ray: V3): V2 => ray.xz.div(ray.length().add(ray.y)).mul(.496).add(.5) as unknown as V2;

/** One texel: a march through the layer. `steps` through it, `lit` towards the sun from each of them. */
function march(noise: THREE.Data3DTexture, steps: number, lit: number): V4 {
  const block = texture3D(noise), at = (p: V3) => (block.sample(p) as unknown as { level(l: N): V4 }).level(float(0) as unknown as N);
  const shape = (p: V3, h: N, fine: boolean): N => {
    const q = vec3(p.x.add(make.drift.x), p.y.add(make.age), p.z.add(make.drift.y)) as unknown as V3;
    // large fields with more and with fewer clouds, turned against the block, so that it is not seen to repeat
    const field = at(vec3(q.x.mul(.8).add(q.z.mul(.6)).div(BLOCK * 3.7), .37, q.z.mul(.8).sub(q.x.mul(.6)).div(BLOCK * 3.7)) as unknown as V3).r;
    const body = at(q.div(vec3(BLOCK, BLOCK * .62, BLOCK)) as unknown as V3).r;
    // flat below, round above
    const form = smoothstep(0, .16, h).mul(smoothstep(1, .35, h));
    const open = (make.cover as unknown as N).add(field.sub(.5).mul(.5)).oneMinus();
    const d = body.mul(form.mul(.55).add(.45)).sub(open).div(.3).clamp(0, 1).mul(form) as unknown as N;
    const full = max(d, (make.layer as unknown as N).mul(smoothstep(.22, .74, body).mul(1.1).add(.16)).mul(smoothstep(0, .3, h))) as unknown as N;
    if (!fine) return full;
    const crumb = at(q.div(CRUMBS) as unknown as V3).g.oneMinus();
    return saturate(full.sub(crumb.mul(.42).mul(full.oneMinus()))) as unknown as N;
  };
  return Fn(() => {
    const p = uv().sub(.5).div(.496) as unknown as V2, r2 = dot(p, p).toVar(), out = vec4(0, 0, 1, 1).toVar();
    If(r2.lessThan(1.03), () => {
      const ray = vec3(p.x.mul(2), r2.oneMinus().max(0), p.y.mul(2)).div(r2.add(1)).toVar() as unknown as V3, sun = fogU.toSun as unknown as V3;
      const reach = (h: N) => ray.y.mul(ray.y).mul(EARTH * EARTH).add(h.mul(2 * EARTH)).sqrt().sub(ray.y.mul(EARTH));
      const base = make.base as unknown as N, thick = make.thick as unknown as N;
      const from = reach(base as unknown as N).toVar(), span = reach(base.add(thick) as unknown as N).sub(from).toVar();
      // each texel starts a little further on than its neighbour, by chance and not in a pattern, and differently in the next picture
      const seat = fract(vec3(uv().xyx).mul(vec3(103.1, 103, 97.3))).toVar() as unknown as V3, mash = seat.add(dot(seat, seat.yzx.add(33.33))).toVar() as unknown as V3;
      const start = fract(mash.x.add(mash.y).mul(mash.z).add(make.turn)).toVar();
      // short steps where the ray comes in, as little is seen of what lies deep in a cloud
      const upTo = (i: N) => { const k = i.div(steps).min(1); return k.mul(k.mul(.7).add(.3)).mul(span); };
      const through = float(1).toVar(), gold = float(0).toVar(), grey = float(0).toVar();
      const facing = dot(ray, sun), lobe = (g: number) => float(1 - g * g).div(pow(float(1 + g * g).sub(facing.mul(2 * g)), 1.5));
      const phase = lobe(.62).mul(.5).add(lobe(-.2).mul(.4)).add(.15).toVar();
      // steps of the same number of metres through the light, whatever the slant
      const DIM = .0052, toSun = normalize(vec3(sun.x, sun.y.add(.12), sun.z));
      Loop({ start: 0, end: steps, type: 'int', condition: '<' } as unknown as number, ({ i }: { i: unknown }) => {
        If(through.greaterThan(.02), () => {
          const n = float(i as N).toVar() as unknown as N, step1 = upTo(n.add(1) as unknown as N).sub(upTo(n)).toVar(), t = from.add(upTo(n.add(start) as unknown as N)), far = ray.mul(t).toVar() as unknown as V3;
          // height over a round earth
          const up = far.y.add(far.x.mul(far.x).add(far.z.mul(far.z)).div(2 * EARTH)), h = up.sub(base).div(thick).clamp(0, 1).toVar() as unknown as N;
          const spot = vec3(far.x, up, far.z).toVar() as unknown as V3, d = shape(spot, h, true).mul(make.dense).toVar() as unknown as N;
          If(d.greaterThan(.004), () => {
            let depth = float(0) as unknown as N, last = 0;
            for (let k = 0; k < lit; k++) {
              const go = 70 * 2.1 ** k, mid = (last + go) / 2;
              const q = spot.add(toSun.mul(mid)) as unknown as V3;
              depth = depth.add(shape(q, q.y.sub(base).div(thick).clamp(0, 1) as unknown as N, false).mul(go - last)) as unknown as N;
              last = go;
            }
            const tau = depth.mul(DIM * .9).mul(make.dense).toVar();
            // light that has bounced about inside goes further than the straight ray; thin edges scatter little back
            const direct = max(exp(tau.negate()), exp(tau.mul(-.22)).mul(.55)).mul(exp(d.mul(-7)).mul(.6).oneMinus());
            const above = spot.add(vec3(0, thick.mul(h.oneMinus()).mul(.4), 0)) as unknown as V3;
            const over = d.mul(.5).add(shape(above, h.add(h.oneMinus().mul(.4)) as unknown as N, false).mul(make.dense)).mul(thick.mul(h.oneMinus())).mul(DIM * .48);
            const soft = exp(over.negate()).mul(.86).add(.14);
            const hold = exp(d.mul(step1).mul(-DIM)).toVar(), share = through.mul(hold.oneMinus()).toVar();
            gold.addAssign(share.mul(direct).mul(phase));
            grey.addAssign(share.mul(soft));
            through.mulAssign(hold);
          });
        });
      });
      out.assign(vec4(gold.mul(.5).min(1).sqrt(), grey.min(1).sqrt(), through, 1));
    });
    return out;
  })() as unknown as V4;
}

const empty = () => { const t = new THREE.DataTexture(new Uint8Array([0, 0, 255, 255]), 1, 1); t.needsUpdate = true; return t; };
/** The older picture and the newer one, where the wind has taken them since they were made (per metre of height), and how much of the newer one shows. */
const older = texture(empty()), newer = texture(empty()), olderOff = uniform(new THREE.Vector2()), newerOff = uniform(new THREE.Vector2()), fade = uniform(0);
/** Towards the lightning. */
export const flashAt = uniform(new THREE.Vector3(1, .2, 0));
/** 0 = no clouds of ours in the sky. */
export const cloudShare = uniform(0);

/** The clouds in this direction: x light of the sun, y light of the sky, z how much of the sky behind them shows. */
function cloudsAt(ray: V3): V3 {
  const r = vec3(ray.x, ray.y.max(0), ray.z), see = (t: typeof older, off: V2) => (t.sample(placeOf(r.add(vec3(off.x, 0, off.y).mul(r.y)) as unknown as V3)) as unknown as { level(l: N): V4 }).level(float(0) as unknown as N).xyz;
  const s = mix(see(older, olderOff as unknown as V2), see(newer, newerOff as unknown as V2), fade) as unknown as V3;
  return vec3(s.x.mul(s.x).mul(2), s.y.mul(s.y), s.z) as unknown as V3;
}

/** `clear` (the photographed sky in this direction) with the clouds of the weather before it. */
export const underClouds = (ray: V3, clear: V3): V3 => Fn(() => {
  const out = vec3(clear).toVar();
  If((cloudShare as unknown as N).greaterThan(0), () => {
    const c = cloudsAt(ray).toVar() as unknown as V3, lum = dot(out, vec3(.3, .6, .1));
    const lit = (airU.cloudSun as unknown as V3).mul(c.x).add((airU.cloudSky as unknown as V3).mul(c.y));
    // lightning lights them from within, where it is, and thick ones less than thin ones
    const near = pow(saturate(dot(ray, flashAt).mul(.5).add(.5)), 7).mul(3.2).add(.15);
    const glow = vec3(.78, .84, 1).mul(airU.flash).mul(near).mul(c.y.mul(1.1).add(.12)).mul(c.z.oneMinus());
    const behind = mix(out, mix(vec3(lum).mul(vec3(.86, .97, 1.1)), airU.cloudSky as unknown as V3, (airU.high as unknown as N).mul(.9)), airU.high);
    out.assign(mix(out, behind.mul(c.z).add(lit).add(glow), cloudShare));
  });
  return out;
})() as unknown as V3;

/** Edge of the picture, of one square of it (pixels), steps through the clouds and towards the sun. */
const TIERS: Record<string, [number, number, number, number]> = { minimal: [384, 64, 20, 2], low: [512, 64, 28, 3], medium: [768, 64, 34, 4], high: [1024, 96, 40, 5] };
/** Wind aloft (m/s) at the usual breeze, its direction, and how many squares a frame draws while there is nothing to show yet. */
const ALOFT = 9, WAY = new THREE.Vector2(.83, -.56), HURRY = 4;

interface Picture { target: THREE.RenderTarget; drift: THREE.Vector2; base: number }

export class Clouds {
  private readonly noise = noiseTexture();
  private readonly quad = new THREE.QuadMesh(new THREE.NodeMaterial());
  private pictures: Picture[] = [];
  private tier: [number, number, number, number];
  /** Square of the picture that comes next, or -1: a new picture starts. */
  private next = -1;
  /** Finished pictures since the sky was last clear. */
  private done = 0;
  private kind: WeatherKind | null = null;
  private readonly drift = new THREE.Vector2();
  private age = 0;

  constructor(private readonly renderer: THREE.WebGPURenderer, tier: string) { this.tier = TIERS[tier] ?? TIERS.high; this.build(); }

  private build(): void {
    const [size, , steps, lit] = this.tier, mat = new THREE.NodeMaterial();
    mat.fragmentNode = march(this.noise, steps, lit);
    mat.depthTest = mat.depthWrite = false;
    mat.blending = THREE.NoBlending;
    (this.quad.material as THREE.Material).dispose();
    this.quad.material = mat;
    for (const p of this.pictures) p.target.dispose();
    this.pictures = [0, 1, 2].map(() => ({ target: new THREE.RenderTarget(size, size, { depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }), drift: new THREE.Vector2(), base: 1 }));
    this.forget();
  }

  private forget(): void {
    this.next = -1;
    this.done = 0;
    this.kind = null;
    cloudShare.value = fade.value = 0;
    older.value = newer.value = this.pictures[0].target.texture;
  }

  /** Another tier of quality. The caller warms it up again behind its curtain. */
  setQuality(tier: string): void {
    const t = TIERS[tier] ?? TIERS.high;
    if (t === this.tier) return;
    this.tier = t;
    this.build();
    this.warm();
  }

  /** Builds the shader, and in a game that starts under clouds the first picture. */
  warm(): void {
    if (weather.air.cover > 0) { this.start(); while (this.next >= 0) this.draw(1 << 20); cloudShare.value = 1; this.show(); } else {
      for (const p of this.pictures) this.paint(p.target, 0, 0, 1);
    }
  }

  private start(): void {
    const kind = this.kind = weather.kind === 'clear' ? this.kind ?? 'cloudy' : weather.kind, p = this.pictures[2];
    for (const k of KEYS) make[k].value = CLOUDS[kind][k];
    make.drift.value.copy(this.drift);
    make.age.value = this.age;
    make.turn.value = (make.turn.value + .618) % 1;
    p.drift.copy(this.drift);
    p.base = CLOUDS[kind].base + CLOUDS[kind].thick * .25;
    this.next = 0;
  }

  private paint(target: THREE.RenderTarget, x: number, y: number, size: number): void {
    const { renderer, quad } = this, old = renderer.getRenderTarget(), clear = renderer.autoClear, cut = renderer.getScissorTest();
    target.scissor.set(x, y, size, size);
    renderer.setScissorTest(true); // three asks the screen, not the target, whether to cut
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(old);
    renderer.autoClear = clear;
    renderer.setScissorTest(cut);
  }

  /** The next square, `tile` pixels wide; the last one puts the new picture up. */
  private draw(tile = this.tier[1]): void {
    const size = this.tier[0], across = Math.ceil(size / tile), i = this.next++;
    this.paint(this.pictures[2].target, i % across * tile, Math.floor(i / across) * tile, tile);
    if (this.next < across * across) { if (this.done) fade.value = this.next / across ** 2; return; }
    const [a, b, c] = this.pictures;
    this.pictures = [b, c, a];
    this.next = -1;
    this.done++;
    older.value = this.pictures[this.done > 1 ? 0 : 1].target.texture;
    newer.value = c.target.texture;
    if (this.done === 1) this.pictures[0].drift.copy(c.drift), this.pictures[0].base = c.base;
    fade.value = 0;
  }

  private show(): void {
    const [a, b] = this.pictures;
    for (const [off, p] of [[olderOff, a], [newerOff, b]] as const) off.value.copy(this.drift).sub(p.drift).divideScalar(p.base);
  }

  /** Once per frame, before the picture of the world. */
  update(dt: number): void {
    const { air, kind } = weather;
    if (air.cover <= 0 && kind === 'clear') { if (this.done || this.next >= 0) this.forget(); return; }
    this.drift.addScaledVector(WAY, dt * ALOFT * air.wind);
    this.age += dt * 1.6;
    // nothing there yet, or another weather: what is being made is out of date, so make haste
    for (let n = !this.done || (kind !== 'clear' && this.kind !== kind) ? HURRY : 1; n > 0; n--) {
      if (this.next < 0) this.start();
      this.draw();
      if (this.next < 0) break;
    }
    if (this.done) cloudShare.value = Math.min(cloudShare.value + dt / 2, 1);
    cloudShare.value = Math.min(cloudShare.value, smooth(air.cover / .45));
    this.show();
  }
}
const smooth = (t: number): number => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
