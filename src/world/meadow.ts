// The same air mass moves the instanced plants and the colour on distant slopes.
import * as THREE from 'three/webgpu';
import { dot, float, uniform, length, mix, positionWorld, saturate, sin, smoothstep, texture, time, vec2, vec3 } from 'three/tsl';
import { buildCoverMap } from './relief';
import { U } from '../look/uniforms';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;

export function breeze(xz: V2, phase: N): N {
  const t = time.mul(U.wind);
  const wake = sin(dot(xz,vec2(-.043,.052)).add(t.mul(.23))).mul(1.6);
  const eddy = sin(dot(xz,vec2(.051,.028)).sub(t.mul(.71)).sub(wake.mul(.66)));
  const swell = sin(dot(xz,vec2(.096,.061)).sub(t.mul(1.58)).add(wake).add(eddy.mul(1.07)));
  const ripple = sin(dot(xz,vec2(.294,.109)).sub(t.mul(3.61)).add(wake).add(phase.mul(.86)));
  return swell.mul(.55).add(ripple.mul(.27)).add(eddy.mul(.25));
}

// Project the soft contact shade onto the terrain itself so it follows crests,
// including on devices with coarse shadow maps. Release it while airborne.
export const carAxis = uniform(new THREE.Vector2(1,0));

export function meadowBase(dry: N) {
  return mix(vec3(.071,.115,.053),vec3(.35,.222,.071),dry);
}

export function petalCover(mask: N) {
  return smoothstep(.42,.84,mask);
}

export function terrainMaterial(maskTex: THREE.DataTexture, detail: THREE.DataTexture, size: number) {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 });
  const p = vec2(positionWorld.x,positionWorld.z);
  const n = maskTex.image.width;
  const m = texture(maskTex,p.div(size).mul((n-1)/n).add(.5));
  // The gravel grain is filtered independently of the ruts. Only narrow bands on
  // the signed road distance field receive the track marks, even in the hairpins.
  const stone = texture(detail,p.div(12.7));
  const dirt = texture(detail,p.div(37.3));
  const drift = texture(detail,p.div(226));
  const strand = texture(detail,vec2(p.x.mul(.024).add(p.y.mul(.016)),p.y.mul(.106).sub(p.x.mul(.064))));
  const wander = dirt.r.sub(.5).mul(.42).add(stone.r.sub(.5).mul(.12));
  const offset = m.g.sub(.5).mul(32).add(wander);
  const dist = offset.abs();
  const broken = stone.g.sub(.5).mul(.86).add(stone.b.sub(.5).mul(.28));
  const edge = dist.add(broken).add(dirt.g.sub(.5).mul(.78));
  const lane = float(1).sub(smoothstep(5.01,5.95,edge));
  const verge = float(1).sub(smoothstep(5.45,7.34,edge));
  const rut = (d: N, w: number) => float(1).sub(smoothstep(.03,w,d.abs()));
  const tyre = dist.sub(.76).add(broken.mul(.38));
  const worn = rut(tyre,.53).mul(.12).add(rut(tyre,.18).mul(.068))
    .add(rut(tyre.add(1.50).abs().sub(3.28),.67).mul(.094))
    .add(rut(dist.sub(3.96),.5).mul(.073));
  const dust = mix(vec3(.221,.133,.073),vec3(.395,.267,.154),dirt.r.mul(.54).add(stone.r.mul(.21)).add(.12));
  const grit = stone.b.sub(.5).mul(.13).add(stone.a.sub(.5).mul(.19)).add(dirt.b.sub(.5).mul(.13));
  const chips = smoothstep(.685,.836,stone.b.add(stone.a.sub(.5).mul(.115)));
  const wear = worn.mul(dirt.g.mul(1.35).add(.52));
  const gravel = dust.mul(float(1).sub(wear).add(grit).sub(chips.mul(.25)))
    .add(vec3(.084,.065,.044).mul(smoothstep(.76,.925,stone.a)));
  const shoulder = mix(vec3(.157,.093,.045),gravel,stone.g.mul(.8)).mul(float(1).sub(chips.mul(.31)));

  // The corrugated understorey carries the same sweeping highlights as the individual leaves.
  const gust = breeze(p,drift.g);
  const dry = saturate(m.b.add(drift.g.sub(.5).mul(.4)));
  const base = meadowBase(dry);
  const light = smoothstep(-.68,.93,gust.add(strand.r.sub(.5).mul(.76)));
  // As individual stems taper, their wind-swept footprints still catch light.
  // Sample the atlas in metres with a small distortion to hide repetition.
  const far = smoothstep(10,36,length(p.sub(U.carPos.xz)));
  const coverUV = p.sub(vec2(.31,.2).mul(gust)).add(drift.rg.mul(4.6)).div(20.36);
  const cover = texture(buildCoverMap(),coverUV);
  const glints = cover.r.sub(.5).mul(.8).add(dirt.b.sub(.5).mul(.26));
  const grass = base.mul(float(.85).add(strand.g.mul(.32)).add(drift.g.sub(.5).mul(.34))
    .add(glints).add(light.mul(.3)))
    .add(vec3(.076,.065,.022).mul(light));
  const patch = petalCover(m.a.add(strand.g.sub(.5).mul(.32)));
  const haze = smoothstep(.22,.76,stone.g.mul(.45).add(strand.g.mul(.25)).add(drift.g.mul(.3)));
  const petals = cover.g.mul(1.18).add(dirt.b.sub(.51).mul(.61)).mul(far);
  const flowers = patch.mul(saturate(petals.add(haze.mul(.24))));
  const reds = mix(vec3(.27,.014,.025),vec3(.47,.03,.035),light);
  const meadow = mix(grass,reds,flowers);
  const floor = mix(mix(meadow,shoulder,verge.mul(m.r)),gravel,lane.mul(smoothstep(.08,.5,m.r)));
  const delta = p.sub(U.carPos.xz);
  const along = dot(delta,carAxis).abs().sub(1.1).max(0);
  const across = delta.x.mul(carAxis.y).sub(delta.y.mul(carAxis.x)).abs().sub(.37).max(0);
  const shade = float(1).sub(smoothstep(.3,1.04,length(vec2(along.mul(.72),across))));
  const nearGround = float(1).sub(smoothstep(.83,2.45,U.carPos.y.sub(positionWorld.y)));
  mat.colorNode = floor.mul(float(1).sub(shade.mul(nearGround).mul(.72)));
  return mat;
}
