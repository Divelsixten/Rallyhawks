// What puddles and wet ground mirror, added to the finished picture (post.ts): there every pixel's place is known, and
// only the pixels that do mirror pay for it. Their materials say how much in the alpha channel (see `mirroring`). Each
// of them looks for its reflection in the picture itself; what is not in there is the sky, with the dark car before it.
import * as THREE from 'three/webgpu';
import {
  Break, Fn, If, Loop, dot, exp, float, fract, hash, int, length, max, min, mix, normalize, perspectiveDepthToViewZ, pow, reflect, saturate,
  select, sin, smoothstep, texture, time, uv, vec2, vec3, vec4,
} from 'three/tsl';
import { Ripples, TANK_CELL } from '../world/ripples';
import { skyAt } from '../world/sky';
import { weatherU } from '../world/weather';
import { toCar } from './carSpace';
import { fogPixel, fogU } from './fog';
import { postU } from './post';
import { uniform } from './shared';
import { tailU } from './wetLook';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;
interface Picture { sample(at: unknown): { level(l: unknown): V4; r: N } }

/** The waves the wheels make (ripples.ts): in the lake, and in the puddles they roll through. */
const tank = texture(new THREE.DataTexture(new Uint8Array(4), 1, 1)), tankAt = uniform(new THREE.Vector2(1e6, 0));
export function stirredBy(ripples: Ripples): void {
  tank.value = ripples.map;
  tankAt.value = ripples.centre.value;
}

/** Slope of still water under falling drops and a little wind at `p`; `far` (m) from the eye it gets calmer. */
const waves = Fn(([p, far]: [V2, N]) => {
  const t = time as unknown as N, out = vec2(0).toVar();
  const breeze = (weatherU.wind as unknown as N).mul(.006).mul(float(1).sub(smoothstep(10, 45, far)));
  const q = p.add(vec2(sin(p.y.mul(3.1).add(t)), sin(p.x.mul(2.7).sub(t.mul(1.3)))).mul(.16)).toVar();
  out.addAssign(vec2(sin(q.x.mul(17).add(q.y.mul(7)).sub(t.mul(5))).add(sin(q.x.mul(9).sub(q.y.mul(23)).sub(t.mul(6.3)))), sin(q.y.mul(15).sub(q.x.mul(8)).add(t.mul(4.1))).add(sin(q.y.mul(11).add(q.x.mul(21)).add(t.mul(5.2))))).mul(breeze));
  const rain = weatherU.rain as unknown as N;
  If(rain.greaterThan(.01).and(far.lessThan(30)), () => {
    // every drop makes one ring that runs out and dies; each square of the ground gets its next drop somewhere else
    for (const [size, shift] of [[.21, 0], [.27, 17.3], [.34, 41.7]] as const) {
      const c = p.div(size).add(shift).toVar(), cell = c.floor().toVar(), seed = hash(cell.x.mul(157.31).add(cell.y.mul(311.7)).add(shift)).toVar();
      const clock = t.mul(1.35).add(seed.mul(7)).toVar(), turn = clock.floor(), age = fract(clock).toVar(), lot = hash(turn.mul(13.7).add(seed.mul(953))).toVar();
      const mid = vec2(fract(lot.mul(7.13)), fract(lot.mul(31.7))).mul(.4).add(.3), d = c.sub(cell).sub(mid).mul(size).toVar(), r = length(d).max(1e-4).toVar();
      const ring = r.sub(age.mul(size * .34)).toVar(), high = exp(ring.mul(ring).mul(-9000)).mul(sin(ring.mul(330))).mul(float(1).sub(age)).mul(select(lot.lessThan(rain.mul(.25).add(.25)), 1, 0));
      out.addAssign(d.div(r).mul(high).mul(.6));
    }
    // from afar the rings are finer than a pixel: the sheet stays a mirror instead of turning into noise that looks like gravel
    out.mulAssign(float(1).sub(smoothstep(2.5, 11, far).mul(.88)));
  });
  const off = p.sub(tankAt).abs().toVar(), edge = Ripples.span / 2;
  If(max(off.x, off.y).lessThan(edge - .4), () => {
    const at = (x: number, z: number) => tank.sample(p.add(vec2(x, z)).div(Ripples.span)).level(float(0)).r, own = at(0, 0).toVar();
    out.addAssign(vec2(own.sub(at(TANK_CELL, 0)), own.sub(at(0, TANK_CELL))).div(TANK_CELL).clamp(-.5, .5).mul(smoothstep(edge - .4, edge - 1.8, max(off.x, off.y))));
  });
  return out;
});

/** The sky in a mirror, closed at the horizon by the haze, with the sun in it. */
const above = (ray: V3, free: N): V3 => {
  const spot = saturate(dot(ray, fogU.toSun)), sun = float(1).sub(weatherU.cover as unknown as N).mul(free);
  const light = pow(spot, 60).mul(.5).add(smoothstep(.9972, .9997, spot).mul(14)).mul(sun);
  return mix(skyAt(ray), fogU.color, exp(ray.y.mul(-13) as unknown as N).mul(.85)).add(vec3(1, .78, .45).mul(light)) as unknown as V3;
};

/** The sky without the car: how much of the car a ray from `at` meets, and the light of its tail lamps. */
const carAgainst = (at: V3, ray: V3, lamps: boolean): { dark: N; red: N } => {
  const p = (toCar.mul(vec4(at, 1)) as unknown as V4).xyz.toVar(), d = (toCar.mul(vec4(ray, 0)) as unknown as V4).xyz.toVar();
  const through = (mid: readonly number[], half: readonly number[]) => {
    const inv = vec3(1).div(d.add(1e-5)), a = vec3(...mid as [number, number, number]).sub(vec3(...half as [number, number, number])).sub(p).mul(inv), b = vec3(...mid as [number, number, number]).add(vec3(...half as [number, number, number])).sub(p).mul(inv);
    const lo = min(a, b), hi = max(a, b);
    return smoothstep(0, .35, min(hi.x, min(hi.y, hi.z)).sub(max(lo.x, max(lo.y, lo.z)).max(0)));
  };
  const dark = max(through([0, .58, 0], [1.95, .36, .8]), through([-.35, 1.05, 0], [1, .3, .6])) as unknown as N;
  let red = float(0) as unknown as N;
  if (lamps) for (const side of [-.62, .62]) { const to = vec3(-1.95, .62, side).sub(p), off = to.sub(d.mul(dot(to, d).max(0))); red = red.add(exp(dot(off, off).mul(-60))) as unknown as N; }
  return { dark, red: red.mul(smoothstep(-1.9, -2.3, p.x)).mul(tailU) as unknown as N };
};

/** `hdr` with the reflections on it. `world`: the place of this pixel. `steps` of the search in the picture; `foggy`: fog already lies on `hdr`. */
export const wetLight = (hdr: V3, colour: unknown, depth: unknown, world: V3, steps: number, foggy: boolean): V3 => Fn(() => {
  const picture = colour as Picture, deep = depth as Picture, here = uv() as unknown as V2, out = vec3(hdr).toVar();
  const away = (at: V2) => perspectiveDepthToViewZ(deep.sample(at).r, postU.near, postU.far).negate() as unknown as N;
  If(max(weatherU.wet as unknown as N, weatherU.puddles as unknown as N).greaterThan(0), () => {
    const share = saturate(float(1).sub(picture.sample(here).level(0).a)).toVar() as unknown as N;
    If(share.greaterThan(.004), () => {
      const place = world.toVar() as unknown as V3, eye = place.sub(postU.camPos).toVar() as unknown as V3, far = length(eye).toVar() as unknown as N;
      const slope = (waves as unknown as (p: V2, f: N) => V2)(vec2(place.x, place.z) as unknown as V2, far);
      const ray = reflect(eye.div(far), normalize(vec3(slope.x, 1, slope.y))).toVar() as unknown as V3;
      ray.y.assign(max(ray.y, .012));
      ray.assign(normalize(ray));
      const found = float(0).toVar(), seen = vec3(0).toVar();
      if (steps) If(share.greaterThan(.05), () => {
        // steps that grow: short ones for the wheel in the puddle, long ones for the trees behind it
        const start = far.mul(.012).add(.06), grow = Math.pow(55 / .1, 1 / steps), last = float(0).toVar(), t = float(start).toVar(), at = vec2(0).toVar(), ahead = float(0).toVar();
        const project = (s: N) => {
          const c = postU.toScreen.mul(vec4(place.add(ray.mul(s)), 1)).toVar() as unknown as V4;
          at.assign(c.xy.div(c.w).mul(vec2(.5, -.5)).add(.5));
          ahead.assign(c.w);
        };
        Loop({ start: int(0), end: int(steps), type: 'int', condition: '<' }, () => {
          project(t as unknown as N);
          If(ahead.lessThan(.2).or(at.x.lessThan(0)).or(at.x.greaterThan(1)).or(at.y.lessThan(0)).or(at.y.greaterThan(1)), () => { Break(); });
          const behind = ahead.sub(away(at as unknown as V2)).toVar();
          If(behind.greaterThan(.01).and(behind.lessThan(t.sub(last).mul(1.1).add(.25))), () => {
            // in here somewhere: halve the last step a few times
            const a = last.toVar(), b = t.toVar();
            for (let k = 0; k < 4; k++) {
              const m = a.add(b).mul(.5).toVar();
              project(m as unknown as N);
              const inside = ahead.greaterThan(away(at as unknown as V2)).toVar();
              b.assign(select(inside, m, b));
              a.assign(select(inside, a, m));
            }
            project(b as unknown as N);
            const rim = min(min(at.x, at.x.oneMinus()).mul(12), min(at.y, at.y.oneMinus()).mul(9));
            found.assign(saturate(rim).mul(float(1).sub(smoothstep(postU.skyDepth.sub(1e-6), postU.skyDepth, deep.sample(at).r))));
            seen.assign(picture.sample(at).level(0).rgb);
            Break();
          });
          last.assign(t);
          t.assign(t.mul(grow));
        });
      });
      const car = carAgainst(place, ray, steps < 8), sky = above(ray, float(1).sub(found) as unknown as N);
      const mirrored = mix(mix(sky, sky.mul(.06), car.dark).add(vec3(1.6, .09, .03).mul(car.red)), seen, found).toVar() as unknown as V3;
      out.addAssign((foggy ? fogPixel(mirrored, place, postU.camPos as unknown as V3) : mirrored).mul(share));
    });
  });
  return out;
})() as unknown as V3;
