// The reservoir: one flat sheet at WATER_Y. Colour comes from the depth of the baked lake bed,
// a soft sky reflection and wind ripples; matte enough to sit beside the gravel and the grass.
import * as THREE from 'three/webgpu';
import {
  cameraPosition, dot, float, length, max, mix, normalize, positionWorld, pow, reflect, saturate, smoothstep, texture, time,
  vec2, vec3,
} from 'three/tsl';
import { fogU } from '../look/fog';
import { U } from '../look/uniforms';
import { breeze } from './meadow';
import { HALF_WORLD, WATER_Y } from './terrain';
import { groundHeight, type Ground, type N, type V2, type V3 } from './vegetation';

export function buildLake(g: Ground, radius: number): THREE.Mesh {
  const mat = new THREE.MeshBasicNodeMaterial();
  const p = vec2(positionWorld.x, positionWorld.z);
  const inside = smoothstep(HALF_WORLD, HALF_WORLD - 6, max(p.x.abs(), p.y.abs()));
  const depth = mix(float(6), float(WATER_Y).sub(groundHeight(g, p as unknown as V2)), inside);

  const far = length(p.sub(vec2(cameraPosition.x, cameraPosition.z)));
  const t = time.mul(U.wind);
  const a = texture(g.detail, p.div(31).sub(vec2(t.mul(.021), t.mul(.013))));
  const b = texture(g.detail, vec2(p.x.mul(.6).sub(p.y.mul(.8)), p.x.mul(.8).add(p.y.mul(.6))).div(17).sub(vec2(t.mul(.026), 0)));
  const slope = vec2(a.g.add(b.r).sub(1), a.r.add(b.g).sub(1)).mul(float(.34).div(far.mul(.012).add(1)));
  const normal = normalize(vec3(slope.x, 1, slope.y));
  const view = normalize(positionWorld.sub(cameraPosition));
  const bounce = reflect(view, normal) as unknown as V3;

  const up = max(bounce.y, 0);
  const sky = mix(vec3(.60, .55, .46), vec3(.17, .31, .42), smoothstep(.01, .34, up));
  const facing = saturate(dot(view.negate(), normal));
  const mirror = pow(float(1).sub(facing), 4).mul(.72).add(.05);
  const gust = smoothstep(-.8, .95, breeze(p as unknown as V2, a.r as unknown as N));
  const water = mix(vec3(.15, .165, .105), vec3(.022, .062, .072), smoothstep(.05, 2.6, depth)).mul(gust.mul(.22).add(.88));
  const glint = pow(saturate(dot(bounce, fogU.toSun)), 90).mul(.55);
  // a thin broken line of foam where the lake runs out on the gravel
  const lap = depth.add(a.g.sub(.5).mul(.3)).add(t.mul(.7).sin().mul(.03));
  const foam = float(1).sub(smoothstep(.02, .13, lap)).mul(.34).mul(inside);
  mat.colorNode = mix(mix(water, sky, mirror).add(vec3(1, .74, .42).mul(glint)), vec3(.52, .5, .44), foam);

  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 96).rotateX(-Math.PI / 2), mat);
  mesh.name = 'lake';
  mesh.position.y = WATER_Y;
  return mesh;
}
