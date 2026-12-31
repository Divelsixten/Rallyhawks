// The reservoir: one flat sheet at WATER_Y. Colour comes from the depth of the baked lake bed,
// a soft sky reflection and wind ripples; matte enough to sit beside the gravel and the grass, clear where it is shallow.
import * as THREE from 'three/webgpu';
import {
  cameraPosition, dot, float, length, max, mix, normalize, positionWorld, pow, reflect, saturate, smoothstep, texture, time,
  uniform, vec2, vec3,
} from 'three/tsl';
import { fogPixel, fogU } from '../look/fog';
import { U } from '../look/uniforms';
import { breeze, carAxis } from './meadow';
import { HALF_WORLD, WATER_Y } from './terrain';
import { groundHeight, type Ground, type N, type V2, type V3 } from './vegetation';
import { skyAt } from './sky';

/** How fast the car ploughs through the water: 0 = standing or ashore, 1 = 80 km/h. */
export const wading = uniform(0);

export function buildLake(g: Ground, radius: number): THREE.Mesh {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, fog: false });
  const p = vec2(positionWorld.x, positionWorld.z);
  const inside = smoothstep(HALF_WORLD, HALF_WORLD - 6, max(p.x.abs(), p.y.abs()));
  const depth = mix(float(6), float(WATER_Y).sub(groundHeight(g, p as unknown as V2)), inside);

  const far = length(p.sub(vec2(cameraPosition.x, cameraPosition.z)));
  const t = time.mul(U.wind);
  const a = texture(g.detail, p.div(31).sub(vec2(t.mul(.021), t.mul(.013))));
  const b = texture(g.detail, vec2(p.x.mul(.6).sub(p.y.mul(.8)), p.x.mul(.8).add(p.y.mul(.6))).div(17).sub(vec2(t.mul(.026), 0)));
  // small waves close by, running with the wind: the slope of two crossing textures
  const swell = (q: V2) => texture(g.detail, vec2(q.x.mul(.84).add(q.y.mul(.54)).div(5.5), q.y.mul(.84).sub(q.x.mul(.54)).div(11)).sub(vec2(t.mul(.075), 0))).g
    .add(texture(g.detail, vec2(q.x.mul(.98).sub(q.y.mul(.2)).div(3.4), q.y.mul(.98).add(q.x.mul(.2)).div(6.2)).sub(vec2(t.mul(.13), 0))).g.mul(.6));
  const here = swell(p as unknown as V2), near = float(1).div(far.mul(.035).add(1));
  const wave = vec2(here.sub(swell(p.add(vec2(.09, 0)) as unknown as V2)), here.sub(swell(p.add(vec2(0, .09)) as unknown as V2))).mul(near).mul(2);
  const c = texture(g.detail, p.div(4.1).sub(vec2(t.mul(.16), t.mul(.05))));
  const slope = vec2(a.g.add(b.r).sub(1), a.r.add(b.g).sub(1)).mul(float(.34).div(far.mul(.012).add(1))).add(wave);
  const normal = normalize(vec3(slope.x, 1, slope.y));
  const view = normalize(positionWorld.sub(cameraPosition));
  const bounce = reflect(view, normal) as unknown as V3;

  const up = max(bounce.y, 0);
  const sky = mix(vec3(.42, .42, .38), skyAt(normalize(vec3(bounce.x, up, bounce.z)) as unknown as V3).mul(.62), smoothstep(0, .2, up));
  const facing = saturate(dot(view.negate(), normal));
  const mirror = pow(float(1).sub(facing), 4).mul(.72).add(.05);
  const gust = smoothstep(-.8, .95, breeze(p as unknown as V2, a.r as unknown as N));
  const water = mix(vec3(.026, .062, .05), vec3(.016, .05, .062), smoothstep(.1, 1.8, depth)).mul(gust.mul(.22).add(.88));
  const glint = pow(saturate(dot(bounce, fogU.toSun)), 90).mul(.55);
  // a thin broken line of foam where the lake runs out on the gravel
  const lap = depth.add(a.g.sub(.5).mul(.3)).add(t.mul(.7).sin().mul(.03));
  const foam = float(1).sub(smoothstep(.02, .13, lap)).mul(.34).mul(inside);
  mat.colorNode = mix(mix(water, sky, mirror).add(vec3(1, .74, .42).mul(glint)), vec3(.52, .5, .44), foam);
  // the side of a wave that leans to the sun is lit, the other one dark: a few centimetres of water still move and shine
  const lean = dot(wave, normalize(fogU.toSun.xz)).mul(2.6).clamp(-.5, .9);
  mat.colorNode = (mat.colorNode as V3).mul(lean.add(1));

  // the car pushes a bow wave and drags a widening, foaming wake behind it
  const off = p.sub(U.carPos.xz), ahead = dot(off, carAxis), beside = off.x.mul(carAxis.y).sub(off.y.mul(carAxis.x)).abs();
  const churn = c.g.mul(.8).add(c.r.mul(.7)).sub(.4), behind = float(2).sub(ahead).max(0);
  const arm = smoothstep(.55, 0, beside.sub(behind.mul(.24).add(.75)).abs()).mul(smoothstep(2.9, 1.7, ahead));
  const bow = smoothstep(.7, 0, length(vec2(beside.mul(.75), ahead.sub(1.9))).sub(.7).abs()).mul(smoothstep(1, 1.9, ahead));
  const boil = smoothstep(behind.mul(.2).add(1.05), .2, beside).mul(smoothstep(-1.2, -2.2, ahead)).mul(.75);
  const wake = saturate(max(max(arm, bow), boil).mul(smoothstep(11, 2, behind)).mul(churn.mul(1.7).add(.25))).mul(wading.mul(1.6).min(1)).mul(smoothstep(0, .1, depth));
  mat.colorNode = mix(mat.colorNode as V3, vec3(.6, .63, .6), wake.mul(.85));

  // the bed shows through where it is shallow and seen from above
  mat.opacityNode = max(max(smoothstep(-.02, .95, depth).mul(.62).add(smoothstep(0, .12, depth).mul(.34)), mirror.mul(1.3)), foam.mul(2)).max(wake).min(1);

  // the sheet is one huge disc: fog worked out at its corners would lie over the nearest water as a grey veil
  const clear = mat.colorNode as V3;
  mat.colorNode = mix(clear, fogPixel(clear, positionWorld as unknown as V3, cameraPosition as unknown as V3), fogU.inScene);

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2), mat);
  mesh.name = 'lake';
  mesh.renderOrder = -1; // before dust and spray
  mesh.position.y = WATER_Y;
  return mesh;
}
