// What the car's lamps light up. The light on the road is added to the finished picture (post.ts), where the place of
// every pixel is known anyway: no light source, so no material gets dearer, and by day the branch is not taken at all.
import * as THREE from 'three/webgpu';
import { dot, exp, float, Fn, If, max, mix, pow, saturate, smoothstep, vec3, vec4 } from 'three/tsl';
import type { N, V3, V4 } from '../world/vegetation';
import { lampGlassU } from '../car/lampGlass';
import { onShape } from '../car/shape';
import { toCar } from './carSpace';
import { uniform } from './shared';

export const lampU = {
  /** How dark it is round the car: 0 in the sun .. 1 at night. */
  dark: uniform(0),
  /** The dashboard's own lighting, 0..1. */
  dash: uniform(0),
  /** The lamp under the cabin's roof, 0..1. */
  cabin: uniform(0),
  /** What the left and right headlight and the driving lamps throw on the road, 0..1 each. */
  beam: uniform(new THREE.Vector3()),
  /** Where they are (car coordinates). */
  from: [0, 1, 2].map(() => uniform(new THREE.Vector3())),
  /** Whether any of them does. */
  lit: uniform(0),
};

onShape((c) => c.beams.forEach((b, i) => lampU.from[i].value.set(...b)));

/**
 * One lamp's share at `p` (car coordinates): a wide flat fan, cut off at the lamp's own height. Cracked glass (`glass`:
 * x glow, which the caller has counted already, y scatter, z seed) strews it: wider, weaker, over the edge, and in patches and streaks.
 */
function fan(p: V3, at: V3, aside: number, wide: number, reach: number, glass: V4): N {
  const loose = glass.y as unknown as N, seed = glass.z.mul(40) as unknown as N;
  const d = p.sub(at).toVar() as unknown as V3, ahead = d.x.max(.05).toVar() as unknown as N;
  const side = d.z.div(ahead).sub(aside).div(loose.mul(.9).add(1).mul(wide)) as unknown as N, high = d.y.div(ahead) as unknown as N;
  const far = ahead.div(reach) as unknown as N, near = smoothstep(.2, 2.6, d.x);
  // the brightest spot lies low and far out, above it there is only what strays
  const up = smoothstep(-.012, loose.mul(.22).add(.03), high).oneMinus().mul(.93).add(.07).mul(exp(high.add(.05).mul(high.add(.05)).mul(-28)));
  const rays = side.mul(9).add(seed).sin().mul(side.mul(21).add(seed.mul(1.7)).sin()), spots = side.mul(5).sub(seed).sin().mul(high.mul(70).add(seed.mul(2.3)).sin());
  const broken = mix(float(1), rays.mul(.75).add(spots.mul(.6)).add(.8).max(.06).mul(.8), loose.min(1));
  return exp(side.mul(side).negate()).mul(broken).mul(up).mul(near).div(far.mul(far).mul(3).add(1)).mul(saturate(float(1.9).sub(far))) as unknown as N;
}

/** The picture with the lamps' light on it. `world`: the place of this pixel. */
export const lampLight = (hdr: V3, world: V3): V3 => Fn(() => {
  const out = vec3(hdr).toVar();
  If((lampU.lit as unknown as N).greaterThan(0), () => {
    const p = (toCar.mul(vec4(world, 1)) as unknown as V4).xyz.toVar() as unknown as V3, b = lampU.beam as unknown as V3, [l, r, both] = lampU.from as unknown as [V3, V3, V3];
    If(p.x.greaterThan(1.9).and(p.x.lessThan(90)), () => {
      const much = fan(p, l, -.03, .42, 26, lampGlassU.left as unknown as V4).mul(b.x).add(fan(p, r, .05, .42, 26, lampGlassU.right as unknown as V4).mul(b.y)).add(fan(p, both, 0, .2, 46, lampGlassU.extra as unknown as V4).mul(b.z).mul(1.5));
      // what the picture shows is colour times the light there; where that is strong already, the lamps add little
      const bright = max(dot(out, vec3(.2126, .7152, .0722)), 1e-4), own = mix(out, vec3(bright), .45).div(pow(bright, .55)) as unknown as V3;
      out.addAssign(own.mul(vec3(1, .9, .72)).mul(much).mul(1.7).mul(lampU.dark as unknown as N).div(bright.mul(5).add(1)));
    });
  });
  return out;
})() as unknown as V3;

/**
 * What a reflector at `world` throws back to whoever sits behind the lamps, whatever the light around it: it returns the
 * light to where it came from. Strong in the dark, a mere glint by day.
 */
export const thrownBack = (world: V3, normal: V3): N => {
  const p = (toCar.mul(vec4(world, 1)) as unknown as V4).xyz.toVar() as unknown as V3, b = lampU.beam as unknown as V3, ahead = p.x.sub(1.6).max(.5).toVar() as unknown as N;
  const aside = p.z.div(ahead), high = p.y.sub(.7).div(ahead), fanned = (wide: number) => exp(aside.div(wide).mul(aside.div(wide)).add(high.mul(high).mul(18)).negate()) as unknown as N;
  const faces = smoothstep(.08, .45, (toCar.mul(vec4(normal, 0)) as unknown as V4).x.negate()) as unknown as N, far = ahead.div(38) as unknown as N;
  const much = fanned(.85).mul(b.x.add(b.y)).mul(.5).add(fanned(.38).mul(b.z)).mul(faces).mul(smoothstep(1.6, 4, p.x)).div(far.mul(far).add(1)).mul(mix(float(.25), float(5), lampU.dark as unknown as N)) as unknown as N;
  return much.div(much.mul(.3).add(1)) as unknown as N; // bright, but not white
};
