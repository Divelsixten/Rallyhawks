// The sky: a photographed evening with real clouds (tools/convert/sky.py), turned so that its sun stands where the
// game's sun does, warmed to the light on the land and closed at the horizon by the same haze. Under clouds: clouds.ts.
import * as THREE from 'three/webgpu';
import { atan, asin, cameraPosition, dot, exp, float, max, mix, normalize, positionWorld, pow, saturate, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { uniform } from '../look/shared';
import { publicUrl } from '../data';
import { GOLD, fogU } from '../look/fog';
import { airU } from '../look/airLight';
import { underClouds } from './clouds';

type N = THREE.Node<'float'>;
type V3 = THREE.Node<'vec3'>;

const LOW = 2; // degrees below the horizon in the picture
const picture = texture(new THREE.DataTexture(new Uint8Array([90, 120, 160, 255]), 1, 1));
/** 0 until the picture is there; a plain gradient stands in for it. */
const loaded = uniform(0);

export async function loadSky(): Promise<void> {
  const map = await new THREE.TextureLoader().loadAsync(publicUrl('assets/sky.webp'));
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.generateMipmaps = false; // they would draw a seam where the picture closes behind the sun's back
  map.minFilter = THREE.LinearFilter;
  picture.value = map;
  loaded.value = 1;
}

/** Colour of the clouds and the blue behind them, without haze and sun: the photograph, and in other weathers the clouds of clouds.ts before it. */
export function skyAt(ray: V3): V3 {
  const up = max(ray.y, 0) as unknown as N, sun = fogU.toSun;
  const wash = mix(vec3(.95, .76, .51), vec3(.25, .49, .68), smoothstep(.007, .26, up)), plain = mix(wash, vec3(.075, .225, .44), smoothstep(.2, .72, up));
  const turn = atan(ray.z.mul(sun.x).sub(ray.x.mul(sun.z)), ray.x.mul(sun.x).add(ray.z.mul(sun.z))).div(Math.PI * 2).add(.5);
  const rise = asin(ray.y.clamp(-1, 1)).mul(180 / Math.PI).add(LOW).div(90 + LOW).clamp(.002, .998);
  const photo = picture.sample(vec2(turn, rise)).rgb as unknown as V3;
  // white clouds take the gold of a low sun, the violet in the blue goes
  const cloud = smoothstep(.3, 1, photo.r.div(max(photo.b, .01)));
  const warm = photo.mul(photo).mul(.5).add(photo.mul(.56)).mul(mix(vec3(.84, 1, .95), vec3(1.1, 1, .87), cloud)).mul(1.12);
  return underClouds(ray, mix(plain, warm, loaded) as V3);
}

export function buildSky(): THREE.Mesh {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const ray = normalize(positionWorld.sub(cameraPosition)) as unknown as V3, up = max(ray.y, 0), spot = saturate(dot(ray, fogU.toSun));
  // the same haze that lies over the land closes the horizon
  const haze = (fogU.color as unknown as V3).mul(float(1).sub(pow(spot, 4).mul(GOLD).mul(airU.sun))).add((fogU.dirColor as unknown as V3).mul(pow(spot, 4))), low = max(exp(up.mul((airU.rise as unknown as N).negate()) as unknown as N).mul(.92), airU.shut);
  const light = pow(spot, 7).mul(.12).add(pow(spot, 85).mul(.4)).add(pow(spot, 540).mul(.95)).mul(airU.sun);
  const gilt = mix(vec3(1), vec3(.95, .62, .27), pow(spot, 9).mul(.6).mul(airU.sun)); // golden, not white, around the sun
  // glaring in the middle and without an edge, as the eye sees it through haze
  const disk = smoothstep(.99955, .99992, spot).pow(2).mul(3.4).add(pow(spot, 2600).mul(.5)).mul(pow(airU.sun, 4));
  mat.colorNode = mix(skyAt(ray).mul(gilt), haze, low).add(vec3(1.05, .56, .15).mul(light)).add(vec3(1, .84, .46).mul(disk));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(9260, 48, 28), mat);
  sky.name = 'altai-sky';
  sky.frustumCulled = false;
  sky.renderOrder = 3;
  return sky;
}
