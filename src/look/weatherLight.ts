// The light of every weather. The clear evening of conditions.json is where it starts and, with no clouds, exactly what
// comes out. Clouds take the sun, its shafts and shadows away and turn gold to grey; rain makes it darker and the air
// thicker; fog shuts the view. Only numbers change, no shader.
import * as THREE from 'three/webgpu';
import { ease, sat } from '../world/numbers';
import type { Air } from '../world/weather';
import { airU } from './airLight';
import { whiteBalance, type Condition } from './conditions';
import { fogU } from './fog';
import { postU } from './post';
import { U } from './uniforms';

type RGB = readonly [number, number, number];

/** One kind of light: mixed by how grey, how rainy and how foggy it is. */
interface Mood { fog: RGB; sky: RGB; cloudSun: RGB; cloudSky: RGB; lower: RGB; tone: RGB; light: RGB; hemi: number; bias: number; saturation: number; contrast: number; white: number }
export const DRY: Mood = { fog: [.46, .49, .515], sky: [.38, .405, .435], cloudSun: [.95, .84, .7], cloudSky: [.6, .645, .7], lower: [.2, .2, .19], light: [.86, .94, 1.04], tone: [.8, .86, .93], hemi: 3.9, bias: .12, saturation: .94, contrast: 1.05, white: 6500 };
export const WET: Mood = { fog: [.17, .193, .216], sky: [.15, .17, .192], cloudSun: [.06, .09, .12], cloudSky: [.25, .285, .325], lower: [.1, .105, .11], light: [.84, .94, 1.06], tone: [.4, .45, .5], hemi: 2.5, bias: .26, saturation: .74, contrast: 1.08, white: 6350 };
export const MIST: Mood = { fog: [.55, .575, .595], sky: [.44, .46, .475], cloudSun: [.6, .6, .6], cloudSky: [.56, .585, .61], lower: [.24, .245, .24], light: [.92, .97, 1.02], tone: [.75, .8, .85], hemi: 4.1, bias: .14, saturation: .78, contrast: 1, white: 6450 };

const { lerp } = THREE.MathUtils;
/** Between two values that differ by factors. */
const glide = (a: number, b: number, t: number): number => a * (b / a) ** t;

/** How much of the sun comes through: `gap` 0..1 is how open the clouds stand before it just now. */
export function sunshine(air: Air, gap: number): number {
  const shut = sat(air.cover / .9), through = .34 * gap * sat((.92 - air.cover) / .12) * shut;
  return (1 - ease(shut)) * (1 - .9 * air.fog) + through * (1 - air.rain) * (1 - air.fog);
}

/** 0 in the sun .. 1 at night: when the driver would want his lights. */
export const gloom = (air: Air): number => Math.max(.62 * air.rain ** .6, .5 * air.fog) * sat(air.cover * 1.2);

/** All the numbers of one moment; the colours are written over. */
export const blankLight = () => ({
  sun: 1, grey: 0, hemi: 0, density: 0, falloff: 0, start: 0, clear: 0, bias: 0, saturation: 1, contrast: 1, white: 6500, veil: 0, cap: 0, high: 0, rise: 15, shut: 0,
  sunColor: new THREE.Color(), light: new THREE.Color(), lower: new THREE.Color(), skyColor: new THREE.Color(), fog: new THREE.Color(), tone: new THREE.Color(), cloudSun: new THREE.Color(), cloudSky: new THREE.Color(),
});
export type Light = ReturnType<typeof blankLight>;
const WHITE = new THREE.Color(1, 1, 1), VEILED = new THREE.Color(1, .9, .76);

/** The light of the evening `c` under this air, into `out`. `gap`: how open the clouds stand before the sun just now, 0..1. */
export function lightOf(c: Condition, air: Air, gap = 0, out: Light = blankLight()): Light {
  const grey = ease(sat(air.cover / .8)), rain = air.rain, mist = sat((air.fog - .35) / .65), thick = Math.max(air.fog, rain * .8), sun = sunshine(air, gap);
  const mixed = (from: number, dry: number, wet: number, misty: number) => lerp(lerp(lerp(from, dry, grey), wet, rain), misty, mist);
  const num = (from: number, k: 'hemi' | 'bias' | 'saturation' | 'contrast' | 'white') => mixed(from, DRY[k], WET[k], MIST[k]);
  const rgb = (to: THREE.Color, from: THREE.Color, k: 'fog' | 'sky' | 'cloudSun' | 'cloudSky' | 'lower' | 'light' | 'tone') => {
    const d = DRY[k], w = WET[k], m = MIST[k];
    to.setRGB(mixed(from.r, d[0], w[0], m[0]), mixed(from.g, d[1], w[1], m[1]), mixed(from.b, d[2], w[2], m[2]));
  };
  out.sun = sun;
  out.grey = grey;
  out.sunColor.copy(c.sun.color).lerp(VEILED, grey * .6);
  rgb(out.light, WHITE, 'light');
  rgb(out.lower, c.sky.lower, 'lower');
  out.hemi = num(c.sky.intensity, 'hemi');
  rgb(out.skyColor, c.mpc.skyColor, 'sky');
  out.density = c.fog.density * 15.5 ** air.fog * 1.35 ** rain;
  out.falloff = glide(c.fog.falloff, .0026, thick);
  out.start = lerp(c.fog.start, 5, thick);
  out.clear = lerp(1 - c.fog.maxOpacity, 0, sat(thick * 2.5));
  // under a thundercloud no light falls into the haze either, and it hangs higher: hills must not stand out pale before a dark sky
  const black = rain * sat((air.cover - .9) / .1);
  rgb(out.fog, c.fog.inscatter, 'fog');
  out.fog.multiplyScalar(1 - .34 * black);
  out.bias = num(c.post.exposureBias, 'bias');
  out.saturation = num(1, 'saturation');
  out.contrast = num(c.post.contrast, 'contrast');
  out.white = num(c.post.whiteTemp, 'white');
  rgb(out.tone, WHITE, 'tone');
  rgb(out.cloudSun, WHITE, 'cloudSun');
  rgb(out.cloudSky, WHITE, 'cloudSky');
  out.veil = sat(.2 * grey + .76 * sat(rain * 1.5) + 2 * mist);
  out.cap = grey * sat(.35 + rain);
  out.high = lerp(.55 * grey, 1, sat(Math.max(rain * 1.8, mist)));
  out.rise = lerp(lerp(lerp(15, 9, grey), 5, rain), 2.4, black);
  out.shut = sat(1.1 * mist + .1 * thick);
  return out;
}

/** Writes the light of this weather over the evening's; does nothing at all while the sky is clear. */
export class AirLight {
  private on = false;
  private at = 0;
  private gap = 0;
  private white = 0;
  private readonly warmth = new THREE.Color();
  private readonly light = blankLight();

  /** The light was set anew from the condition. */
  reset(): void { this.on = false; }

  update(dt: number, c: Condition, air: Air, flash: number, sun: THREE.DirectionalLight, sky: THREE.HemisphereLight, scale: { exposure: number; sky: number }, back: () => void): void {
    if (air.cover <= 0 && air.rain <= 0 && air.fog <= 0) {
      if (this.on) back(); // exactly the evening again
      this.on = false;
      airU.sun.value = 1;
      for (const k of ['grey', 'veil', 'cap', 'shut', 'flash'] as const) airU[k].value = 0;
      airU.rise.value = 15;
      airU.tone.value.setRGB(1, 1, 1);
      return;
    }
    if (!this.on) this.warmth.copy(sky.color);
    if (!this.on) this.white = 0;
    this.on = true;
    // holes in the clouds pass before the sun: slowly, and never two alike
    this.at += dt * air.wind;
    const t = this.at, wave = .5 + .28 * Math.sin(t * .11) + .2 * Math.sin(t * .193 + 2) + .14 * Math.sin(t * .31 + 4);
    this.gap += (ease(sat((wave - .35) / .5)) - this.gap) * (1 - Math.exp(-dt));
    const l = lightOf(c, air, this.gap, this.light), bolt = flash * flash;
    sun.color.copy(l.sunColor);
    sun.intensity = c.sun.intensity * l.sun;
    sky.color.copy(this.warmth).lerp(l.light, l.grey);
    sky.groundColor.copy(l.lower).multiply(c.sky.color);
    sky.intensity = l.hemi * scale.sky + 7 * bolt;
    U.skyColor.value.copy(l.skyColor).addScalar(.3 * bolt);
    fogU.density.value = l.density;
    fogU.falloff.value = l.falloff;
    fogU.start.value = l.start;
    fogU.minTransmittance.value = l.clear;
    fogU.color.value.copy(l.fog).addScalar(.22 * bolt);
    fogU.dirColor.value.copy(c.fog.dirInscatter).multiplyScalar(l.sun);
    postU.exposure.value = 2 ** l.bias * scale.exposure;
    postU.saturation.value.copy(c.post.saturation).multiplyScalar(l.saturation);
    postU.contrast.value = l.contrast;
    if (l.white !== this.white) postU.whiteBalance.value.copy(whiteBalance(this.white = l.white));
    airU.sun.value = l.sun;
    for (const k of ['grey', 'veil', 'cap', 'high', 'rise', 'shut'] as const) airU[k].value = l[k];
    airU.tone.value.copy(l.tone).addScalar(.9 * bolt);
    airU.cloudSun.value.copy(l.cloudSun);
    airU.cloudSky.value.copy(l.cloudSky);
    airU.flash.value = flash;
  }
}
