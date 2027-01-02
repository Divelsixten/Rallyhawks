// How the soil looks: colour, crumbs and light from the living height map (soil.ts).
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cameraViewMatrix, dot, exp, float, fract, length, max, mix, normalize, positionGeometry, positionWorld,
  saturate, sin, smoothstep, specularColor, specularColorBlended, specularF90, texture, time, uv, varying, vec2, vec3, vec4,} from 'three/tsl';
import { uniform } from '../look/shared';
import { fogU } from '../look/fog';
import { carShade } from './meadow';
import { buildCrumbMap } from './crumbs';
import type { Soil } from './soil';
import { CELL, NL, ROWS } from './soilTrack';
import { keepOutside } from '../look/carSpace';
import { loweredU, mirroring, steepness, wetTone } from '../look/wetLook';
import { weatherU } from './weather';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;
type V4 = THREE.Node<'vec4'>;

/** Soil height (m) at map coordinates, for vertices. */
export const soilAt = (soil: Soil, at: V2): V4 => texture(soil.texture, at).level(float(0)) as unknown as V4;

/**
 * The run of the road that the height map shows: its middle and half its length (m along the road). `fade`: between which
 * distances from the eye (m) it turns into the plain road; it must have done so where the run ends, or the change shows.
 */
export const shownU = () => ({ middle: uniform(0), half: uniform(0), fade: uniform(new THREE.Vector2(85, 170)) });
/** The plain ground that the soil runs out into, for so much forest earth in the road (0..1). */
export type Plain = (earth: N) => V3;
export type Shown = ReturnType<typeof shownU>;

/** This near to the middle of the road (m) the soil hides the plain ground, however ragged its rim. */
export const INNER = 5.4;

/** Each twice: for the `INNER` road on dry land, where neither the plain ground nor a river bed can show (half the texture reads), and for the rest. */
const both = (soil: Soil, detail: THREE.DataTexture, plain: Plain, shown: Shown, beyond: boolean) => [null, plain].map((p) => ground(soil, detail, p, shown, beyond));
/** Soil near the camera, drawn from the height map. */
export const soilMaterial = (soil: Soil, detail: THREE.DataTexture, plain: Plain, shown: Shown) => both(soil, detail, plain, shown, false);
/** The road beyond: the same earth in its usual state, without the map. Steps aside where `shown` is. */
export const farMaterial = (soil: Soil, detail: THREE.DataTexture, plain: Plain, shown: Shown) => both(soil, detail, plain, shown, true);

/** Only damp earth shines. Dry ground has no sheen at all: against the low sun it would lie over everything as a pale veil. */
class Earth extends THREE.MeshStandardNodeMaterial {
  wet: N = float(0) as unknown as N;
  setupSpecular(): void {
    const f0 = this.wet.mul(.04);
    (specularColor as unknown as V3).assign(vec3(f0));
    (specularColorBlended as unknown as V3).assign(vec3(f0));
    (specularF90 as unknown as N).assign(this.wet);
  }
}

function ground(soil: Soil, detail: THREE.DataTexture, plain: Plain | null, shown: Shown, beyond: boolean): THREE.MeshStandardNodeMaterial {
  const mat = new Earth({ metalness: 0 });
  const at = uv() as unknown as V2, map = soil.texture, { track } = soil;
  const step = vec2(1 / NL, 1 / (track.ring * ROWS)); // not read off the texture: a side road's is a single dot until somebody is near
  // skirts hang below the ground to hide the seams between levels of detail
  const spot = attribute('aSpot', 'vec4') as unknown as V4, drop = spot.x; // drop, metres from the centreline, metres from the other road's map, forest floor
  const way = attribute('aWay', 'vec3') as unknown as V3, earth = saturate(spot.w) as unknown as N, bed = saturate(spot.w.negate()) as unknown as N; // metres along, across, outside the driven width
  // the surface of a puddle is the mesh itself, lifted to the level of the water: truly flat, and what lies below is hidden
  const run = attribute('aAlong', 'vec3') as unknown as V3, sheet = run.y.sub(loweredU()) as unknown as N;
  mat.positionNode = (positionGeometry as unknown as V3).add(vec3(0, (beyond ? max(sheet, 0) : max(soilAt(soil, at).r, sheet)).sub(drop), 0));

  const p = vec2(positionWorld.x, positionWorld.z) as unknown as V2;
  const eye = length(positionWorld.sub(cameraPosition)) as unknown as N;
  const macro = texture(detail, p.div(9.3)).toVar() as unknown as V4, wide = texture(detail, p.div(31)) as unknown as V4;

  // what the ground is usually like, as the map has it on average: torn up where the cars drive, more so in the two
  // wheel tracks, loose beside that and grown over towards the edge
  const outside = way.z.add(macro.g.sub(.5).mul(2.2)), sway = wide.r.sub(.5).mul(1.6), across = way.y.add(sway).abs();
  const driven = smoothstep(3.5, 1.3, across) as unknown as N, lane = smoothstep(.75, .1, across.sub(.95).abs()) as unknown as N;
  const usual = vec4(driven.mul(-.03).add(lane.mul(-.012)).add(.022), driven.mul(mix(float(.36), float(.42), earth)).add(lane.mul(.07)), driven.mul(.12).add(.2), smoothstep(-1.6, .9, outside)).toVar() as unknown as V4;
  // in a bend the end of the run can be closer to the eye than it is along the road
  const off = way.x.sub(shown.middle), apart = (track.closed ? fract(off.div(track.length).add(.5)).sub(.5).mul(track.length) : off).abs();
  const keep = (beyond ? float(0) : float(1).sub(smoothstep(shown.fade.x, shown.fade.y, eye)).mul(smoothstep(0, 25, shown.half.sub(apart)))) as unknown as N;
  const read = (du: number, dv: number) => beyond ? usual : texture(map, at.add(step.mul(vec2(du, dv)))) as unknown as V4;
  const state = mix(usual, read(0, 0), keep).toVar() as unknown as V4;
  const h = state.r as unknown as N, fresh = saturate(state.g) as unknown as N, pack = saturate(state.b) as unknown as N, cover = saturate(state.a) as unknown as N;
  const e = read(1, 0).r, w = read(-1, 0).r, n = read(0, 1).r, s = read(0, -1).r;
  const ring = mix(float(0), read(5, 0).r.add(read(-5, 0).r).add(read(0, 5).r).add(read(0, -5).r).mul(.25), keep);

  // water: how deep the ground lies below its surface here (m, < 0 = above it), and the wet earth round it
  const under = varying(sheet, 'v_sheet').sub(h).toVar() as unknown as N, level = smoothstep(0, .009, under).toVar() as unknown as N;
  const soaked = max(weatherU.wet as unknown as N, smoothstep(-.045, -.006, under)).toVar() as unknown as N;

  // frame of the road, and the plain ground's slope
  const T = normalize(vec3(run.x, 0, run.z)).toVar() as unknown as V3;
  const U0 = normalize(attribute('normal', 'vec3') as unknown as V3).toVar() as unknown as V3;
  const R = vec3(T.z.negate(), 0, T.x) as unknown as V3;

  const crisp = float(1).sub(smoothstep(9, 34, eye)) as unknown as N;
  const crumbs = buildCrumbMap();
  const turned = vec2(p.x.mul(.819).sub(p.y.mul(.574)), p.x.mul(.574).add(p.y.mul(.819))) as unknown as V2;
  const fine = texture(crumbs, p.div(2.56)).toVar() as unknown as V4;
  const broad = texture(crumbs, turned.div(6.1)).toVar() as unknown as V4;
  const px = 1 / 1024;

  // ---- light: the map's relief, plus crumbs below its resolution
  const loose = saturate(float(1).sub(pack).mul(.8).add(fresh.mul(.45)).add(.12)).toVar() as unknown as N;
  const bump = (q: V2, scale: number) => {
    const c = texture(crumbs, q).r;
    return vec2(texture(crumbs, q.add(vec2(px * 1.5, 0))).r.sub(c), texture(crumbs, q.add(vec2(0, px * 1.5))).r.sub(c)).mul(scale);
  };
  const g1 = bump(p.div(2.56) as unknown as V2, 2.5), g2 = bump(turned.div(6.1) as unknown as V2, 2.1);
  const grain = g1.add(vec2(g2.x.mul(.819).add(g2.y.mul(.574)), g2.y.mul(.819).sub(g2.x.mul(.574)))).mul(loose).mul(crisp).mul(mix(float(1.35), float(1), earth));
  const steep = float(1).sub(smoothstep(22, 60, eye).mul(.6)).mul(keep).mul(1 / (2 * CELL));
  const world = normalize(U0.sub(T.mul(n.sub(s).mul(steep))).sub(R.mul(e.sub(w).mul(steep))).sub(vec3(grain.x, 0, grain.y)));
  mat.normalNode = cameraViewMatrix.mul(vec4(mix(world, vec3(0, 1, 0), level), 0)).xyz;

  // The shadow maps are too coarse for ruts, so march a few steps towards the sun through the map itself.
  const sunFlat = max(length(fogU.toSun.xz), .001);
  const sunS = dot(vec2(T.x, T.z), fogU.toSun.xz).div(sunFlat), sunL = dot(vec2(R.x, R.z), fogU.toSun.xz).div(sunFlat);
  const rise = fogU.toSun.y.div(sunFlat).mul(.8);
  let blocked = float(0) as unknown as N;
  if (!beyond) for (const d of [.07, .13, .22, .36, .56]) {
    const there = texture(map, at.add(step.mul(vec2(sunL, sunS)).mul(d / CELL))).r;
    blocked = max(blocked, there.sub(h).sub(rise.mul(d)).div(.012 + d * .05)) as unknown as N;
  }
  const lit = float(1).sub(saturate(blocked).mul(.62).mul(keep));

  // ---- colour, from what the soil has been through
  const patchy = saturate(macro.r.mul(1.5).sub(.25).add(broad.b.sub(.5).mul(.35))) as unknown as N;
  const duff = mix(vec3(.115, .058, .030), vec3(.20, .118, .062), patchy);           // needle mould, reddish
  const ochre = mix(vec3(.27, .165, .085), vec3(.36, .242, .135), macro.g);          // dry, dusty edges
  const beaten = mix(vec3(.225, .158, .104), vec3(.33, .243, .165), saturate(wide.r.mul(1.3).sub(.15).add(fine.b.sub(.5).mul(.3)))); // greyish, polished
  const torn = mix(vec3(.052, .029, .017), vec3(.108, .06, .034), broad.b.mul(.6).add(macro.b.mul(.5))); // dark humus
  const dryness = smoothstep(-.02, .06, h.sub(ring).mul(1.5).add(h.mul(.5)).add(macro.g.sub(.5).mul(.12)));
  const raw = mix(duff, ochre, dryness.mul(.75).mul(float(1).sub(cover.mul(.7))));
  let tone = mix(raw, beaten, smoothstep(.42, .86, pack.add(macro.r.sub(.5).mul(.3)))) as unknown as V3;
  tone = mix(tone, torn, saturate(fresh.mul(1.25).add(macro.g.sub(.55).mul(fresh)))) as unknown as V3;
  // moss and low green where nobody drives
  const mossy = smoothstep(.45, .95, cover.add(macro.g.sub(.5).mul(.9))).mul(smoothstep(.35, .62, wide.g.add(macro.b.mul(.2))));
  tone = mix(tone, mix(vec3(.05, .066, .02), vec3(.118, .135, .042), fine.b.mul(.6).add(patchy.mul(.5))), mossy.mul(.8)) as unknown as V3;
  // hollows keep last night's damp
  const damp = smoothstep(-.035, -.13, h.add(macro.r.sub(.5).mul(.09))).mul(float(1).sub(fresh.mul(.4))).toVar() as unknown as N;
  tone = tone.mul(mix(vec3(1), vec3(.46, .43, .42), damp)) as unknown as V3;

  // ---- the same for steppe gravel: pale dust in the lanes, grey-brown chippings beside them, dead grass at the edge
  const clay = mix(vec3(.335, .245, .155), vec3(.30, .262, .215), smoothstep(.3, .7, wide.g)) as unknown as V3; // ochre here, grey there
  const swept = clay.mul(mix(float(1.12), float(1.5), saturate(wide.r.mul(1.4).sub(.2).add(fine.b.sub(.5).mul(.35))))); // polished lanes
  const heaped = mix(clay.mul(.74), vec3(.27, .255, .23), macro.g.mul(.6).add(broad.b.sub(.5).mul(.5)).add(.1)); // loose chippings
  const raked = mix(vec3(.168, .118, .076), vec3(.225, .165, .11), broad.b.mul(.6).add(macro.b.mul(.5))); // from below, a little damp
  let dry = mix(heaped, swept, smoothstep(.4, .82, pack.add(macro.r.sub(.5).mul(.35)))) as unknown as V3;
  dry = mix(dry, raked, saturate(fresh.mul(1.15).add(macro.g.sub(.55).mul(fresh)))) as unknown as V3;
  const turf = smoothstep(.42, .9, cover.add(macro.g.sub(.5).mul(.9)).add(fine.b.sub(.5).mul(.25)));
  dry = mix(dry, mix(vec3(.115, .118, .05), vec3(.21, .2, .088), fine.b.mul(.6).add(patchy.mul(.5))), turf.mul(.82)) as unknown as V3;
  dry = dry.mul(mix(float(1), float(.74), damp)) as unknown as V3;
  tone = mix(dry, tone, earth) as unknown as V3;
  // the river bed: rounded stones in olive, slate and rust with dark sand between them, a skin of algae, and light
  // that the waves above throw onto it
  if (plain) {
    const pebble = texture(crumbs, p.div(7.3)).toVar() as unknown as V4, big = texture(crumbs, turned.div(15)).toVar() as unknown as V4;
    const rounded = max(pebble.r, big.r.mul(1.1)) as unknown as N, kind = fract(pebble.g.mul(3.7).add(big.g.mul(5.3)).add(macro.g.mul(2)));
    const slate = mix(vec3(.085, .1, .095), vec3(.2, .15, .095), smoothstep(.3, .8, kind));
    let river = mix(vec3(.05, .052, .034), slate, smoothstep(.13, .34, rounded)) as unknown as V3;
    river = mix(river, vec3(.045, .075, .026), smoothstep(.45, .75, wide.g.add(macro.b.sub(.5).mul(.5))).mul(.6)) as unknown as V3;
    const q0 = p.mul(2.1).add(vec2(sin(p.y.mul(1.7).add(time.mul(1.1))), sin(p.x.mul(1.9).sub(time.mul(.9)))).mul(.7));
    const net = float(1).sub(sin(q0.x.add(sin(q0.y.mul(1.3).add(time)))).add(sin(q0.y.mul(1.1).sub(time.mul(.7)))).abs().mul(.9)).max(0).pow(3);
    river = river.mul(net.mul(1.3).mul(smoothstep(0, -.12, positionWorld.y)).add(rounded.mul(1.1)).add(.62)) as unknown as V3;
    tone = mix(tone, river, bed) as unknown as V3;
  }
  // the lake keeps the road dark a hand's breadth above its surface
  tone = tone.mul(mix(vec3(.5, .47, .43), vec3(1), smoothstep(.06, .34, positionWorld.y.add(macro.r.sub(.5).mul(.2))))) as unknown as V3;


  // crumbs, grit and needles, each its own tone
  const relief = fine.r.mul(.62).add(broad.r.mul(.38)) as unknown as N;
  tone = tone.mul(mix(float(1), relief.mul(1.75).add(.42), loose.mul(crisp).add(.1).min(1))) as unknown as V3;
  const gritHere = float(1).sub(bed).mul(smoothstep(.15, .3, fine.g)).mul(smoothstep(mix(float(.2), float(.36), earth), .62, macro.b.mul(.5).add(loose.mul(.42)).add(wide.g.mul(.2)))).mul(crisp) as unknown as N;
  const gritTone = mix(vec3(.10, .08, .065), vec3(.30, .245, .185), fine.g).mul(mix(vec3(1), vec3(1.1, .9, .72), saturate(sin(fine.g.mul(61)).mul(.5).add(.5))));
  tone = mix(tone, mix(gritTone.mul(1.25).add(.045), gritTone, earth), gritHere.mul(.7)) as unknown as V3;
  const litter = smoothstep(.2, .4, fine.a).mul(saturate(cover.mul(.8).add(loose.mul(.35)).sub(fresh.mul(.6)))).mul(crisp).mul(earth.mul(.85).add(.15)) as unknown as N;
  tone = mix(tone, mix(vec3(.16, .075, .032), vec3(.40, .235, .10), fine.a), litter.mul(.75)) as unknown as V3;

  const hollow = saturate(float(1).add(h.sub(ring).mul(9))).mul(.55).add(.5);
  tone = tone.mul(hollow).mul(lit) as unknown as V3;
  // wet earth, and brown water over it, through which the ground shows only at the shallow rim
  tone = wetTone(tone, soaked);
  const murk = mix(vec3(.112, .084, .056), vec3(.05, .038, .026), earth).mul(macro.g.mul(.3).add(.85));
  tone = mix(tone, murk, float(1).sub(exp(max(under, 0).mul(-38))).mul(level)) as unknown as V3;

  // into the plain ground at the rim
  const ragged = macro.g.sub(.5).mul(1.2);
  const own = float(1).sub(smoothstep(6, 7.7, spot.y.add(ragged)));
  const shows = spot.z.greaterThan(-.4); // elsewhere lies the map of the road this fork joins
  if (beyond) mat.maskNode = shows.and(apart.greaterThanEqual(shown.half));
  else if (!track.closed) mat.maskNode = shows;
  const shared = track.fade > 1 ? smoothstep(.2, 2.1, spot.z) as unknown as N : float(1);
  const ours = (plain ? own.mul(shared).toVar() : float(1)) as unknown as N;
  mat.colorNode = (plain ? mix(wetTone(plain(earth), soaked.mul(.85) as unknown as N), tone, ours) : tone).mul(float(1).sub(carShade(p)));
  mat.wet = damp.mul(own).mul(earth) as unknown as N;
  mat.roughnessNode = mix(float(1), float(.66), mat.wet);
  // Still water by Fresnel's law; on wet ground a broken film that shines only towards the horizon, most where it is packed hard.
  // Under trees there is little sky to shine.
  const flat = float(1).sub(steepness()).toVar() as unknown as N, glance = flat.mul(flat).toVar();
  const film = glance.mul(glance).mul(pack.mul(.2).add(.08)).mul(weatherU.wet as unknown as N);
  mat.outputNode = mirroring(mix(film.mul(ours), glance.mul(glance).mul(flat.mul(.6).add(.4)).mul(.92).add(.05), level).mul(float(1).sub(earth.mul(.35))) as unknown as N);
  mat.userData.wet = true; // it does all this itself
  keepOutside(mat);
  return mat;
}
