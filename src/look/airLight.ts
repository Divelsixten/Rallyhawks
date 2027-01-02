// What the weather's light does to everything that is not lit by the game's lights: things with painted light (far
// hills, mountains, the lake), the glow of the sun in grass, dust and haze, the ground below the car. The numbers
// come from weatherLight.ts; in clear weather all of it changes nothing.
import * as THREE from 'three/webgpu';
import { dot, exp, Fn, If, max, mix, smoothstep, vec3, vec4 } from 'three/tsl';
import { toCar } from './carSpace';
import { uniform } from './shared';

type N = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

export const airU = {
  /** What is left of the direct sun, 1 = clear evening, 0 = none. For everything that glints or glows without asking the lights. */
  sun: uniform(1),
  /** 0 = things painted for golden light stay as they are, 1 = they take the light of the clouds. */
  grey: uniform(0),
  /** That light, as a share of the evening's. */
  tone: uniform(new THREE.Color(1, 1, 1)),
  /** How much of the far ranges is gone in haze, and how much of their tops in cloud. */
  veil: uniform(0), cap: uniform(0),
  /** How far up the haze closes the sky: falls off with this times the height of the ray. 1 in `shut` = no sky at all. */
  rise: uniform(15), shut: uniform(0),
  /** Colour of a cloud where the sun gets to it, and where only the sky does. */
  cloudSun: uniform(new THREE.Color(0, 0, 0)), cloudSky: uniform(new THREE.Color(0, 0, 0)),
  /** How grey the sky behind the clouds is: higher clouds. */
  high: uniform(0),
  /** Brightness of a flash of lightning, for the sky. */
  flash: uniform(0),
};

/** A colour painted for the golden evening (far hills, mountains, the lake), in the light of this weather. */
export const inWeather = (golden: V3): V3 => {
  const grey = airU.grey as unknown as N, lum = dot(golden, vec3(.3, .6, .1));
  // gold goes: half of a colour's own hue stays, its yellow does not
  return mix(golden, mix(vec3(lum), golden.mul(vec3(.88, .98, 1.3)), .5).mul(airU.tone as unknown as V3), grey) as unknown as V3;
};

/** How much still shows of a far range, `up` degrees above the horizon: haze takes its foot, cloud its tops. */
export const standsOut = (up: N): N => (airU.veil as unknown as N).oneMinus().mul((airU.cap as unknown as N).mul(smoothstep(1.5, 6.5, up)).oneMinus()) as unknown as N;

/**
 * Without a sun nothing throws a shadow, and a car would float over the road: the light that it keeps from the ground
 * below is taken off here, in the finished picture, from what lies under and close beside it.
 */
export const shadeUnderCar = (hdr: V3, world: V3): V3 => Fn(() => {
  const out = vec3(hdr).toVar();
  If((airU.grey as unknown as N).greaterThan(.01), () => {
    const p = (toCar.mul(vec4(world, 1)) as unknown as THREE.Node<'vec4'>).xyz.toVar(), off = max(p.abs().sub(vec3(1.75, 0, .66)), 0).toVar();
    const d = off.x.mul(off.x).add(off.z.mul(off.z));
    out.mulAssign(exp(d.mul(-5.5)).mul(smoothstep(.26, .02, p.y)).mul(smoothstep(-.9, -.4, p.y)).mul(airU.grey).mul(.72).oneMinus());
  });
  return out;
})() as unknown as V3;
