// The same air mass moves the instanced plants and the colour on distant slopes.
import * as THREE from 'three/webgpu';
import { cameraPosition, dot, float, length, max, mix, positionWorld, saturate, sin, smoothstep, texture, time, vec2, vec3, vec4 } from 'three/tsl';
import { uniform } from '../look/shared';
import { buildCoverMap } from './relief';
import { U } from '../look/uniforms';
import { fogU } from '../look/fog';
import { buildCrumbMap } from './crumbs';
import { troddenAt } from './trodden';
import { needles as needlePhoto } from './woodsArt';
import { keepOutside } from '../look/carSpace';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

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
/** Which way the car was last moving (x, z, length 1). */
export const carGoing = uniform(new THREE.Vector2(1,0));

/** Soil and dead stems under the grass. */
export function meadowBase(dry: N) {
  return mix(vec3(.05,.078,.028),vec3(.115,.118,.046),dry);
}

/**
 * What grows where, 0..1 each and together 1: x short grey-green tussocks with bare soil between them on dry knolls,
 * y tall ripe feather grass, z lush green hollows, w reed on wet ground. `field` is the detail map at 97 m, `y` the height above the lake.
 */
export function covers(dry: N, field: V4, y: N): V4 {
  const v = dry.add(field.r.sub(.5).mul(.8)), knoll = smoothstep(.64,.82,v), dryish = smoothstep(.36,.54,v);
  const land = smoothstep(.6,1.9,y.add(field.g.sub(.5).mul(3.5))).max(smoothstep(.46,.56,field.r));
  return vec4(knoll.mul(land),dryish.sub(knoll).max(0).mul(land),float(1).sub(dryish).mul(land),float(1).sub(land)) as V4;
}

/** One value for each kind of cover, blended. */
export const perCover = (c: V4, knoll: number, gold: number, lush: number, reed: number): N => dot(c,vec4(knoll,gold,lush,reed)) as N;

/** Leaves in early summer. */
export function coverTone(c: V4): V3 {
  return vec3(.2,.212,.125).mul(c.x).add(vec3(.3,.25,.1).mul(c.y)).add(vec3(.15,.2,.05).mul(c.z)).add(vec3(.158,.19,.06).mul(c.w)) as V3;
}

/** 0..1 each: patches of blue fescue, brome in ear, fresh couch grass. `s` is the detail map at 43 m, `own` a plant's own offset. */
export function grassPatches(s: V4, dry: N, own: N | number): V3 {
  const at = (v: N) => smoothstep(.5,.68,v.add(own));
  return vec3(at(s.r), at(s.g).mul(smoothstep(.25,.6,dry)), at(float(1).sub(s.r)).mul(float(1).sub(dry.mul(.45)))) as V3;
}

/** What those patches do to the colour of the leaves. */
export function grassTint(patches: V3): V3 {
  const blue = mix(vec3(1),vec3(.76,.98,1.5),patches.x.mul(.85)), rust = mix(vec3(1),vec3(1.16,.9,.86),patches.y.mul(.9)), fresh = mix(vec3(1),vec3(.68,.98,.72),patches.z.mul(.85));
  return blue.mul(rust).mul(fresh) as V3;
}

/** Under the trees: needles and leaves (`print`, a photograph), moss where it stays damp. `spots`, `wide`: noise over some 7 and 30 m. */
export function woodFloor(moss: N, print: V3, grain: N, spots: V4, wide: V4): V3 {
  const grey = dot(print,vec3(.3,.59,.11));
  const damp = smoothstep(.46,.64,wide.g.mul(.55).add(spots.r.mul(.45))), pale = smoothstep(.5,.66,spots.g.mul(.6).add(wide.r.mul(.4))), fallen = smoothstep(.56,.7,spots.b);
  // old grey-brown needles, black humus in the hollows, dry straw-coloured ones, and here and there fresh red ones
  let floor = mix(vec3(grey),print,.55).mul(vec3(.56,.5,.45)) as unknown as V3;
  floor = mix(floor,vec3(grey).mul(vec3(.62,.5,.33)).add(vec3(.02,.014,.004)),pale.mul(.75)) as unknown as V3;
  floor = mix(floor,print.mul(vec3(.66,.5,.44)),fallen.mul(.8)) as unknown as V3;
  floor = mix(floor,vec3(grey).mul(vec3(.27,.215,.165)),damp.mul(.8)) as unknown as V3;
  return mix(floor,vec3(.085,.105,.032).mul(grey.mul(3.4).add(grain.mul(.7)).add(.25)),saturate(moss.mul(.45).add(damp.mul(.3)))) as V3;
}

/** Plumes: pale gold on the feather grass (Stipa), the bright strokes of the steppe, and brown gold on the reed. */
export const plumeTone = (c: V4): V3 => mix(vec3(.285,.215,.082),vec3(.30,.195,.08),c.w) as V3;

/** Share of the stems that carry plumes, 0..1; hardly any among the poppies. */
export function featherCover(c: V4, poppy: N) {
  return perCover(c,.12,.78,.02,.75).mul(float(1).sub(poppy.mul(.9)));
}

/** Bare earth between the tussocks. */
const EARTH = vec3(.165,.128,.084);

/** The closed canopy seen from far away. The far tufts and the bare terrain beyond them share it. */
export function canopyTone(c: V4, feather: N, gust: N) {
  return mix(mix(coverTone(c).mul(.76),EARTH,c.x.mul(.22)),plumeTone(c).mul(.78),feather.mul(.34)).mul(gust.mul(.46).add(.72));
}

/** Where poppies stand, 0..1: the baked drifts, broken up by clearings (`patch` = detail.g at 61 m). */
export function poppyCover(mask: N, patch: N) {
  return smoothstep(.36,.9,mask).mul(smoothstep(.36,.58,patch).mul(.8).add(.08));
}

/** Reach of the grass layers relative to full quality: nearer in, the ground takes over earlier. */
export const plantReach = uniform(1);

/** Soft contact shade under the car, 0..1, on any ground. */
export function carShade(p: V2): N {
  const delta = p.sub(U.carPos.xz);
  const along = dot(delta,carAxis).abs().sub(1.1).max(0);
  const across = delta.x.mul(carAxis.y).sub(delta.y.mul(carAxis.x)).abs().sub(.37).max(0);
  const shade = float(1).sub(smoothstep(.3,1.04,length(vec2(along.mul(.72),across))));
  const nearGround = float(1).sub(smoothstep(.83,2.45,U.carPos.y.sub(positionWorld.y)));
  return shade.mul(nearGround).mul(.72);
}

/**
 * What lies between the plants close by: dark crumbly earth, a felt of last year's straw, moss and a few stones, with the
 * light from the side. `litter` is its colour from further away. Where wheels went it is flattened, and torn open where they spun.
 */
function litterNearby(litter: V3, p: V2, eye: N, kinds: V4, under: N, dirt: V4): V3 {
  const crumbs = buildCrumbMap(), turned = vec2(p.x.mul(.819).sub(p.y.mul(.574)),p.x.mul(.574).add(p.y.mul(.819))) as unknown as V2;
  const crisp = float(1).sub(smoothstep(8,26,eye));
  const at = p.div(1.9) as unknown as V2, fine = texture(crumbs,at) as unknown as V4, broad = texture(crumbs,turned.div(4.7)) as unknown as V4;
  // the side of a crumb that faces the sun is lit, the other one lies in its shade
  const sun = fogU.toSun.xz.div(max(length(fogU.toSun.xz),.001)), lit = fine.r.sub((texture(crumbs,at.add(sun.mul(.0035))) as unknown as V4).r).mul(3.2).clamp(-.55,.8);
  const relief = fine.r.mul(.6).add(broad.r.mul(.4)), run = troddenAt(p), flat = saturate(run.r.mul(1.6)), torn = smoothstep(.08,.7,run.a.add(fine.r.sub(.3).mul(.3)));
  const humus = mix(vec3(.055,.041,.026),vec3(.15,.11,.066),relief.mul(1.3).add(dirt.r.sub(.5).mul(.4)).clamp(0,1));
  const felt = smoothstep(.3,.62,dirt.g.mul(.55).add(broad.b.mul(.35)).add(kinds.y.mul(.2)).add(kinds.x.mul(-.12)).add(flat.mul(.2)).add(fine.r.mul(.25)));
  const straws = max(smoothstep(.18,.5,fine.a),smoothstep(.2,.55,broad.a).mul(.85)).mul(float(1).sub(torn));
  const straw = mix(coverTone(kinds).mul(.75),plumeTone(kinds).mul(1.25),saturate(fine.a.mul(.6).add(fine.b.mul(.5))));
  const grit = smoothstep(.2,.4,fine.g).mul(.6), stone = mix(vec3(.1,.09,.075),vec3(.29,.25,.2),fine.g);
  let near = mix(humus,litter.mul(relief.mul(1.5).add(.55)),felt.mul(.75).mul(float(1).sub(torn))) as unknown as V3;
  near = mix(near,stone,grit.mul(float(1).sub(felt.mul(.7)))) as unknown as V3;
  near = mix(near,mix(straw,vec3(.3,.18,.09),under.mul(.8)),straws.mul(.8)) as unknown as V3;
  return mix(mix(litter,humus,torn),mix(near,mix(litter,humus,torn.mul(.8)),under.mul(.85)).mul(lit.add(1)),crisp) as V3;
}

/** What a piece of ground can do without. `far`: nobody comes nearer than `AFAR`, so nothing shows between the plants. `open`: no tree stands there. */
export interface Less { far?: boolean; open?: boolean }
/** From here on (m) the ground is only canopy, at full reach of the plants. */
export const AFAR = 95;

/** Colour of the plain ground: gravel road, shoulders, litter and the canopy seen from afar. `earth`: here the road is forest earth, no gravel lies beside it. */
export function terrainTone(maskTex: THREE.DataTexture, slopeTex: THREE.DataTexture, detail: THREE.DataTexture, size: number, earth: N = float(0) as unknown as N, { far: afar = false, open = false }: Less = {}) {
  const p = vec2(positionWorld.x,positionWorld.z);
  const n = maskTex.image.width;
  const m = texture(maskTex,p.div(size).mul((n-1)/n).add(.5));
  const wood = texture(slopeTex,p.div(size).mul((n-1)/n).add(.5)).a;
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
  // all of it ends under the living soil, which knows where the road is forest earth
  const verge = float(1).sub(smoothstep(5.3,6.5,edge)).mul(float(1).sub(smoothstep(6.3,6.8,m.g.sub(.5).mul(32).abs())));
  const rut = (d: N, w: number) => float(1).sub(smoothstep(.03,w,d.abs()));
  const tyre = dist.sub(.76).add(broken.mul(.38));
  const worn = rut(tyre,.53).mul(.12).add(rut(tyre,.18).mul(.068))
    .add(rut(tyre.add(1.50).abs().sub(3.28),.67).mul(.094))
    .add(rut(dist.sub(3.96),.5).mul(.073));
  const dust = mix(vec3(.215,.165,.115),vec3(.40,.325,.235),dirt.r.mul(.54).add(stone.r.mul(.21)).add(.12));
  const grit = stone.b.sub(.5).mul(.13).add(stone.a.sub(.5).mul(.19)).add(dirt.b.sub(.5).mul(.13));
  const chips = smoothstep(.685,.836,stone.b.add(stone.a.sub(.5).mul(.115)));
  const wear = worn.mul(dirt.g.mul(1.35).add(.52)).mul(2);
  const gravel = dust.mul(float(1).sub(wear).add(grit).sub(chips.mul(.25)))
    .add(vec3(.084,.065,.044).mul(smoothstep(.76,.925,stone.a)));
  const shoulder = mix(vec3(.17,.125,.072),gravel,stone.g.mul(.8)).mul(float(1).sub(chips.mul(.31)));

  // Under the grass lies shaded litter. Where the plants thin out with distance, the ground
  // takes over the colour of their canopy, with the same drifts and the same gusts.
  const gust = breeze(p,drift.g);
  const dry = saturate(m.b.add(drift.g.sub(.5).mul(.4)));
  const light = smoothstep(-.8,.95,gust.add(strand.r.sub(.5).mul(.7)));
  const eye = length(p.sub(vec2(cameraPosition.x,cameraPosition.z)));
  const far = smoothstep(10,36,eye);
  // Sample the atlas in metres with a small distortion to hide repetition.
  // Only the canopy far away sways: the ground at the driver's feet must lie still.
  const coverUV = p.sub(vec2(.31,.2).mul(gust).mul(smoothstep(26,95,eye))).add(drift.rg.mul(4.6)).div(20.36);
  const cover = texture(buildCoverMap(),coverUV);
  const glints = cover.r.sub(.5).mul(.62).add(dirt.b.sub(.5).mul(.26)).add(strand.g.sub(.5).mul(.3));
  const tint = grassTint(grassPatches(texture(detail,p.div(43)) as unknown as V4,dry as unknown as N,0));
  const moss = smoothstep(.42,.62,dirt.r.mul(.6).add(dirt.g.mul(.4)));
  // two prints of the same picture take turns, so that it does not repeat
  const print = open ? vec3(0) as unknown as V3 : mix((texture(needlePhoto,p.div(1.5)) as unknown as V4).rgb,(texture(needlePhoto,vec2(p.x.mul(.819).sub(p.y.mul(.574)),p.x.mul(.574).add(p.y.mul(.819))).div(2.3)) as unknown as V4).rgb,smoothstep(.42,.58,dirt.b)) as unknown as V3;
  const needles = open ? print : woodFloor(moss as unknown as N,print,stone.b as unknown as N,texture(detail,p.div(37)) as unknown as V4,texture(detail,p.div(151)) as unknown as V4);
  const under = open ? float(0) : smoothstep(.25,.75,wood.add(dirt.g.sub(.5).mul(.6)));
  const kinds = covers(dry as unknown as N,texture(detail,p.div(97)) as unknown as V4,positionWorld.y as unknown as N);
  const bald = EARTH.mul(stone.b.mul(.5).add(stone.a.mul(.5)).add(dirt.r.mul(.3)).add(.3)), bare = kinds.x.mul(smoothstep(.3,.6,stone.g.mul(.5).add(dirt.g.mul(.5))).mul(.4).add(.3));
  const shaded = coverTone(kinds).mul(.42).add(plumeTone(kinds).mul(.12));
  const turf = mix(mix(meadowBase(dry),shaded,.75).mul(tint).mul(glints.mul(.5).add(.8)),bald,bare.mul(.5)), litter = open ? turf : mix(turf,needles,under);
  // seen from afar the ground is the canopy; between the plants close by it is what lies in their shade, in the same colours
  const leaves = canopyTone(kinds,featherCover(kinds,m.a as unknown as N) as unknown as N,light as unknown as N).mul(tint).mul(glints.add(1));
  const canopy = open ? leaves : mix(leaves,mix(needles,vec3(.07,.092,.03).mul(glints.add(1)),.55),under.mul(.75));
  const grass = afar ? canopy : mix(litterNearby(litter as unknown as V3,p,eye as unknown as N,kinds,under as unknown as N,dirt as unknown as V4),canopy,smoothstep(26,AFAR,eye.div(plantReach)));
  const patch = poppyCover(m.a.add(strand.g.sub(.5).mul(.2)),texture(detail,p.div(61)).g);
  const haze = smoothstep(.22,.76,stone.g.mul(.45).add(strand.g.mul(.25)).add(drift.g.mul(.3)));
  const petals = cover.g.mul(1.18).add(dirt.b.sub(.51).mul(.61)).mul(far);
  const flowers = patch.mul(saturate(petals.add(haze.mul(.1))));
  const reds = mix(vec3(.27,.014,.025),vec3(.47,.03,.035),light);
  const meadow = mix(grass,reds,flowers);
  const gravelled = m.r.mul(float(1).sub(earth));
  return mix(mix(meadow,shoulder,verge.mul(gravelled)),gravel,lane.mul(smoothstep(.08,.5,gravelled)));
}

/** `slopeTex` a: woods, b: metres inside the living soil, which replaces the terrain there. */
export function terrainMaterial(maskTex: THREE.DataTexture, slopeTex: THREE.DataTexture, detail: THREE.DataTexture, size: number, less: Less = {}) {
  const mat = new THREE.MeshLambertNodeMaterial();
  mat.name = `terrain${less.far ? ' far' : ''}${less.open ? ' open' : ''}`;
  mat.colorNode = terrainTone(maskTex,slopeTex,detail,size,undefined,less).mul(float(1).sub(carShade(vec2(positionWorld.x,positionWorld.z))));
  const at = positionWorld.xz.div(size).add(.5).mul(slopeTex.image.width - 1).add(.5).div(slopeTex.image.width);
  mat.maskNode = texture(slopeTex, at).b.lessThan(1.1 / 8);
  keepOutside(mat);
  return mat;
}
