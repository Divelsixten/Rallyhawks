// The reservoir: one flat sheet at WATER_Y. Colour comes from the depth of the baked lake bed,
// the mirror of shore, trees and car (look/mirror.ts), wind ripples and the waves of the wheels (ripples.ts); clear where it is shallow.
import * as THREE from 'three/webgpu';
import {
  cameraPosition, dot, float, length, max, mix, normalize, positionWorld, pow, reflect, saturate, smoothstep, texture, time,
  vec2, vec3,
} from 'three/tsl';
import { airU, inWeather } from '../look/airLight';
import { fogPixel, fogU } from '../look/fog';
import { U } from '../look/uniforms';
import { mirrorAt, mirrored } from '../look/mirror';
import { breeze } from './meadow';
import { Ripples, TANK_CELL } from './ripples';
import { HALF_WORLD, WATER_Y } from './terrain';
import { groundHeight, type Ground, type N, type V2, type V3 } from './vegetation';
import { skyAt } from './sky';
import { fadeOutside } from '../look/carSpace';

export function buildLake(g: Ground, radius: number, tank: Ripples): THREE.Mesh {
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
  // the waves of the wheels, in the square around the car
  const stirred = (q: V2) => texture(tank.map, q.div(Ripples.span)).level(float(0)), own = stirred(p as unknown as V2), off = p.sub(tank.centre).abs();
  const tanked = smoothstep(Ripples.span * .5 - .4, Ripples.span * .5 - 1.8, max(off.x, off.y));
  const crest = vec2(own.r.sub(stirred(p.add(vec2(TANK_CELL, 0)) as unknown as V2).r), own.r.sub(stirred(p.add(vec2(0, TANK_CELL)) as unknown as V2).r)).div(TANK_CELL).mul(tanked).clamp(-.9, .9);
  const slope = vec2(a.g.add(b.r).sub(1), a.r.add(b.g).sub(1)).mul(float(.34).div(far.mul(.012).add(1))).add(wave).add(crest);
  const normal = normalize(vec3(slope.x, 1, slope.y));
  const view = normalize(positionWorld.sub(cameraPosition));
  const bounce = reflect(view, normal) as unknown as V3;

  const up = max(bounce.y, 0);
  const plain = mix(inWeather(vec3(.42, .42, .38) as unknown as V3), skyAt(normalize(vec3(bounce.x, up, bounce.z)) as unknown as V3).mul(.62), smoothstep(0, .2, up));
  // what stands behind the water, shaken by its waves: up and down more than sideways, and less the further away it is
  const ahead = normalize(vec2(view.x, view.z)), shake = float(.5).div(far.mul(.05).add(1));
  const seen = mirrorAt(vec2(dot(slope, vec2(ahead.y.negate(), ahead.x)).mul(-.12), dot(slope, ahead).mul(.3)).mul(shake) as unknown as V2).rgb as unknown as V3;
  const sky = mix(plain, seen, mirrored);
  const facing = saturate(dot(view.negate(), normal));
  const mirror = pow(float(1).sub(facing), 4).mul(.78).add(.06);
  const gust = smoothstep(-.8, .95, breeze(p as unknown as V2, a.r as unknown as N));
  const water = mix(vec3(.026, .062, .05), vec3(.016, .05, .062), smoothstep(.1, 1.8, depth)).mul(gust.mul(.22).add(.88));
  const glint = pow(saturate(dot(bounce, fogU.toSun)), 90).mul(.55).mul(airU.sun);
  // a thin broken line of foam where the lake runs out on the gravel
  const lap = depth.add(a.g.sub(.5).mul(.3)).add(t.mul(.7).sin().mul(.03));
  const foam = float(1).sub(smoothstep(.02, .1, lap)).mul(smoothstep(.42, .62, c.g)).mul(.3).mul(inside);
  mat.colorNode = mix(mix(inWeather(water as unknown as V3), sky, mirror).add(vec3(1, .74, .42).mul(glint)), inWeather(vec3(.52, .5, .44) as unknown as V3), foam);
  // the side of a wave that leans to the sun is lit, the other one dark: a few centimetres of water still move and shine
  const lean = dot(wave.add(crest.mul(.8)), normalize(fogU.toSun.xz)).mul(2).clamp(-.45, .7).mul((airU.sun as unknown as N).mul(.7).add(.3));
  mat.colorNode = (mat.colorNode as V3).mul(lean.add(1));

  // foam stays where the wheels churned it up and falls apart into flakes
  const grain = c.g.mul(.35).add(texture(g.detail, p.div(1.7).add(crest.mul(.05))).r.mul(.35)).add(texture(g.detail, p.yx.div(.63)).g.mul(.3)).sub(.5).mul(2.6).add(.62);
  const wake = smoothstep(grain.sub(.08), grain.add(.3), own.g.mul(tanked)).mul(smoothstep(.03, .2, own.g)).mul(smoothstep(0, .1, depth)).mul(.85);
  mat.colorNode = mix(mat.colorNode as V3, inWeather(vec3(.62, .65, .63) as unknown as V3).mul(lean.mul(.5).add(1)), wake.mul(.85));

  // the bed shows through where it is shallow and seen from above
  mat.opacityNode = max(max(smoothstep(-.02, .95, depth).mul(.62).add(smoothstep(0, .12, depth).mul(.34)), mirror.mul(1.3).add(length(crest).mul(.35))), foam.mul(2)).max(wake).min(1);

  // the sheet is one huge disc: fog worked out at its corners would lie over the nearest water as a grey veil
  const clear = mat.colorNode as V3;
  mat.colorNode = mix(clear, fogPixel(clear, positionWorld as unknown as V3, cameraPosition as unknown as V3), fogU.inScene);

  mat.opacityNode = fadeOutside(mat.opacityNode as N);

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2), mat);
  mesh.name = 'lake';
  mesh.renderOrder = -1; // before dust and spray
  mesh.position.y = WATER_Y;
  return mesh;
}
