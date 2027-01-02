// Kazakh steppe grass in nested layers around the camera:
//   under short dense grass that closes the ground between the others
//   blades  tufts of single curved blades, where the flat picture of a tuft would show
//   near  crossed tufts, each a photographed bundle of some hundred blades (tools/convert/grass.py)
//   mid   sparser tufts, turned to the camera
//   far   wide ones that keep the hills shaggy until the terrain's own canopy colour takes over
// What grows where (meadow.ts, `covers`) decides for every clump: tussock, feather grass, meadow or reed. All layers
// and the terrain share one wind and one palette.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cos, dot, float, fract, length, mix, normalize, positionGeometry, pow, saturate, sign, sin,
  smoothstep, step, texture, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { airU } from '../look/airLight';
import { fogU } from '../look/fog';
import type { PlantQuality } from '../look/quality';
import { TUFTS, grassAtlas, pictureTexture } from './foliage';
import { canopyTone, coverTone, covers, featherCover, grassPatches, grassTint, perCover, plantReach, plumeTone } from './meadow';
import {
  Field, GroundIndex, TileLayer, acrossView, belowLens, bent, carContact, cellRandom, groundNormal, growth, groundHeight, gustAt, litLikeGround, maskAt, plantLean,
  rangeFade, woodAt, worldCell, type Ground, type N, type V2, type V3, type V4,
} from './vegetation';
import { keepOutside } from '../look/carSpace';

type Rng = () => number;

/** One strip from the ground up: a tuft with a picture on it, or a single blade that ends in a point. */
interface Stem {
  tuft: boolean;
  /** Relative heights of the pairs of points. */
  at: number[];
  /** Half-width: of a blade in metres, of a tuft relative to its kind. */
  wide: number;
  height: number;
  lean: number;
  /** Distance from the clump's centre (m), and direction. */
  out: number;
  angle: number;
  tone: number;
}

/** `n` blades that rise from one foot and arch outwards, the outer ones lower and flatter. */
const blades = (r: Rng, n: number, spread: number): Stem[] => Array.from({ length: n }, (_, i) => {
  const outer = Math.sqrt((i + r()) / n);
  return {
    tuft: false, at: [0, .36, .74, 1], wide: .0068 + r() * .0055, height: (1.12 - outer * .5) * (.72 + r() * .5), lean: .1 + outer * (.45 + r() * .65),
    out: spread * outer, angle: i * 2.39996 + r() * .9, tone: .72 + r() * .5,
  };
});

/** `n` tufts that cross each other. */
const tufts = (r: Rng, n: number, rows: number, wide: number, spread: number): Stem[] => {
  const turn = r() * 6.283;
  return Array.from({ length: n }, (_, i) => ({
    tuft: true, at: Array.from({ length: rows + 1 }, (_, k) => k / rows), wide: wide * (.88 + r() * .24), height: .86 + r() * .28, lean: r() * .12,
    out: spread * (.5 + r() * .5), angle: turn + i / n * 6.283 + (n === 2 ? i * 1.57 : 0), tone: .9 + r() * .2,
  }));
};

/** A patch of cells × cells clumps, each different; the shader turns and scales every clump once more. */
function patchGeometry(cells: number, clump: (r: Rng) => Stem[], seed: number): THREE.BufferGeometry {
  let state = seed;
  const r: Rng = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const position: number[] = [], stem: number[] = [], look: number[] = [], index: number[] = [];
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) for (const s of clump(r)) {
    const flip = r() < .5 ? -1 : 1;
    s.at.forEach((t, i) => {
      const k = position.length / 3;
      for (const side of [-1, 1]) {
        position.push(x, t, z);
        stem.push(s.angle, s.out, s.height, side * s.wide * (s.tuft ? 1 : t < 1 ? 1 - t * t * .6 : 0));
        look.push(s.tuft ? .5 + side * flip * .5 : -1, s.tone, s.lean);
      }
      if (i) index.push(k - 2, k - 1, k, k - 1, k + 1, k);
    });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); // cell x, relative height, cell z
  geo.setAttribute('aStem', new THREE.Float32BufferAttribute(stem, 4)); // angle, distance out, height, half-width
  geo.setAttribute('aLook', new THREE.Float32BufferAttribute(look, 3)); // place across the picture (-1: a plain blade), tone, lean
  geo.setIndex(index);
  return geo;
}

interface Range {
  spacing: number;
  /** Grows in between these distances from the camera (m). */
  from: [number, number] | null;
  /** Shrinks away between these. */
  to: [number, number];
  /** 0 = tufts keep their own facing, 1 = always broadside to the camera. */
  facing: number;
  /** Width factor: sparser plants are broader, so the cover stays closed. */
  broad: number;
  /** Undergrowth: ankle-high whatever stands above it. */
  low?: boolean;
  /** How much of the far canopy colour the plants take. */
  merge: number;
}

function grassMaterial(g: Ground, atlas: THREE.DataTexture, o: Range): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }); // no sheen: against the low sun it lies over the blades as one flat veil
  const stem = attribute('aStem', 'vec4') as unknown as V4, look = attribute('aLook', 'vec3') as unknown as V3;
  const local = positionGeometry as unknown as V3; // positionLocal turns into the placed vertex before the colour is computed
  const t = local.y as unknown as N, tuft = step(0, look.x) as unknown as N;

  const cell = worldCell(local.xz as unknown as V2);
  const rnd = cellRandom(cell).toVar();
  const centre = cell.add(.5).add(rnd.xy.sub(.5).mul(.92)).mul(o.spacing).toVar() as unknown as V2;
  const eye = vec3(centre.x, 0, centre.y) as unknown as V3;
  const distance = length(centre.sub(vec2(cameraPosition.x, cameraPosition.z))).toVar() as unknown as N;
  const seed = rnd.y as unknown as N;

  // what grows here: the kinds blend by taking turns, clump by clump
  const mask = maskAt(g, centre).toVar() as unknown as V4;
  const drift = texture(g.detail, centre.div(226)).level(float(0)) as unknown as V4;
  const dry = saturate(mask.b.add(drift.g.sub(.5).mul(.4)).add(rnd.x.sub(.5).mul(.16))).toVar() as unknown as N;
  const blend = covers(dry, texture(g.detail, centre.div(97)).level(float(0)) as unknown as V4, groundHeight(g, centre)).toVar() as unknown as V4;
  const pick = fract(rnd.x.mul(7.31).add(rnd.z.mul(3.7))), a = step(blend.x, pick), b = step(blend.x.add(blend.y), pick), c = step(blend.w.oneMinus(), pick);
  const kinds = vec4(a.oneMinus(), a.sub(b).max(0), b.sub(c).max(0), c).toVar() as unknown as V4;
  const patches = grassPatches(texture(g.detail, centre.div(43)).level(float(0)) as unknown as V4, dry, rnd.y.sub(.5).mul(.3) as unknown as N).toVar() as unknown as V3;
  const wood = woodAt(g, centre).toVar() as unknown as N;

  // short ragged tufts creep onto the shoulder, full height comes a couple of metres further out
  const edge = growth(centre, mask, 5.35, 7.4, rnd.z.sub(.5).mul(.9) as unknown as N).toVar() as unknown as N;
  let size = smoothstep(0, .16, edge).mul(edge.mul(.72).add(.28)).mul(rangeFade(distance, o.to[0], o.to[1], seed));
  if (o.from) size = size.mul(float(1).sub(rangeFade(distance, o.from[0], o.from[1], seed)));
  // under the trees only thin tufts find light, on the knolls every third tussock stays small
  size = size.mul(float(1).sub(smoothstep(0, .12, wood.mul(.86).sub(rnd.x)))).mul(float(1).sub(kinds.x.mul(step(.62, fract(rnd.y.mul(5.7).add(rnd.x)))).mul(o.low ? 0 : .5)));
  size = size.toVar() as unknown as typeof size;
  // Low beside the road, so that the next bend stays in sight. The packed distance jumps halfway between two roads: a look three metres on tells such a jump from a road.
  const lateral = (dx: number, dz: number) => maskAt(g, centre.add(vec2(dx, dz)) as unknown as V2).g.sub(.5).mul(32).abs().sub(Math.abs(dx + dz));
  const open = smoothstep(8, 14, mask.g.sub(.5).mul(32).abs().max(lateral(3, 0)).max(lateral(0, 3))) as unknown as N;
  const tall = mix(perCover(kinds, .44, .62, .52, .8), perCover(kinds, .44, .98, .82, 2.1), open)
    .mul(rnd.x.mul(.36).add(.83)).mul(patches.x.mul(-.25).add(patches.z.mul(.14)).add(1)).mul(mask.a.mul(-.2).add(1)).mul(wood.mul(-.35).add(1));
  // seen from the road a bank stands upright, so what grows there has to reach further up to cover it
  const n = groundNormal(g, centre).toVar() as unknown as V3;
  const height = stem.z.mul(float(1).div(n.y).min(1.8)).mul(size).mul(o.low ? mix(float(.15), float(.24), rnd.x).mul(open.mul(.4).add(.8)) : tall).min(belowLens(distance, groundHeight(g, centre))).toVar() as unknown as N;

  const turn = stem.x.add(rnd.z.mul(Math.PI * 2)), dir = vec2(cos(turn), sin(turn)).toVar() as unknown as V2;
  const view = acrossView(eye).toVar() as unknown as V2, own = vec2(dir.y.negate(), dir.x);
  const flank = normalize(mix(own.mul(sign(dot(own, view)).add(.001)), view, o.facing));
  // A tuft's foot lies along the slope and it stands between upright and square to it: with every corner on the ground
  // and the tips straight above, a bank would drag it out into a slanted rag. Up the slope tufts are narrow for the same reason.
  const along = (v: V2): V3 => vec3(v.x, dot(n.xz, v).div(n.y).negate(), v.y) as V3;
  const side = normalize(along(flank as unknown as V2)).toVar() as unknown as V3, grow = normalize(n.mul(.5).add(vec3(0, 1, 0)));
  const up = normalize(grow.sub(side.mul(dot(grow, side)))) as unknown as V3;
  // a blade further away is drawn broader, about a pixel, or it would flicker
  const half = stem.w.mul(mix(distance.mul(.13).max(1), float(1).sub(side.y.abs().mul(.65)), tuft)).mul(mix(float(o.broad), perCover(kinds, .3, .4, .42, .62).mul(rnd.y.mul(.3).add(.85)), tuft)).mul(smoothstep(0, .3, size)).mul(mix(float(1), size.mul(.5).add(.5), tuft));
  // a tussock's tufts share one foot, the others stand apart; every corner stands on the ground itself
  const foot = centre.add(dir.mul(stem.y).mul(o.low ? 1 : kinds.x.mul(-.8).add(1))).add(side.xz.mul(half)).toVar() as unknown as V2;
  const ground = groundHeight(g, foot).toVar() as unknown as N;

  const gust = gustAt(foot, rnd.y.mul(2.2) as unknown as N).toVar() as unknown as N;
  const contact = carContact(foot, ground).toVar() as unknown as V3;
  const lean = dir.mul(look.z).add(plantLean(gust, contact, perCover(kinds, .5, .78, .75, .55))).toVar() as unknown as V2;
  const bow = bent(lean, t, height, contact.y as unknown as N).toVar() as unknown as V3;
  mat.positionNode = vec3(foot.x, ground.sub(.04), foot.y).add(up.mul(bow.y)).add(along(bow.xz as unknown as V2));
  mat.normalNode = litLikeGround(n, lean.mul(t).mul(.16).add(mix(dir.mul(look.z).mul(.55), side.xz.mul(look.x.sub(.5)).mul(.9), tuft)) as unknown as V2);

  const kind = dot(kinds, vec4(0, 1, 2, 3)), picture = texture(atlas, varying(vec2(kind.add(look.x.clamp(.012, .988)).div(TUFTS), float(1).sub(t).mul(.994).add(.003)))).bias(float(-.9)) as unknown as V4; // sharper than the distance asks for: soft levels melt into lumps
  const drawn = varying(tuft);
  mat.maskNode = picture.a.greaterThan(.5).or(drawn.lessThan(.5));

  // Light only reaches down so far between the stems. Looking into the sun, tips and plumes glow.
  const depth = mix(smoothstep(-.12, .8, t).mul(.62).add(.38), float(1), edge.oneMinus().mul(.45).max(o.merge * .5));
  const into = pow(saturate(dot(normalize(vec3(foot.x, ground, foot.y).sub(cameraPosition)), fogU.toSun)), 3).mul(t.sub(.2).max(0)).mul(airU.sun);
  // what was run over lies in the shade of what still stands
  const lit = depth.mul(look.y).mul(float(1).sub(contact.y.mul(.38))).mul(rnd.z.mul(.28).add(.86)).mul(vec3(.5, .42, .1).mul(into).add(1));
  const tint = grassTint(patches), far = canopyTone(kinds, featherCover(kinds, mask.a as unknown as N) as unknown as N, gust).mul(tint).mul(1.12);
  const green = varying(mix(coverTone(kinds).mul(tint).mul(gust.mul(t).mul(.5).add(.82)), far, o.merge).mul(lit));
  const ripe = varying(mix(plumeTone(kinds).mul(gust.mul(.5).add(.72)), far, o.merge * .7).mul(lit));
  // the blades nearby are as ripe and as shaded as the pictures that follow them, or a line would show where these take over
  const straw = varying(smoothstep(-.25, .25, mix(perCover(kinds, .42, .66, .17, .3), perCover(kinds, .73, .95, .4, .9), t.mul(t)).sub(fract(look.y.mul(41).add(rnd.x)))).mul(t.mul(.35).add(.75))) as unknown as N;
  mat.colorNode = mix(mix(green, ripe, straw), mix(green, ripe, picture.g).mul(picture.r.mul(2.6)), drawn);
  keepOutside(mat);
  return mat;
}

export class GrassField extends Field {
  private readonly index: GroundIndex;
  private readonly atlas = pictureTexture(grassAtlas());

  constructor(private readonly g: Ground, quality: PlantQuality) {
    super();
    this.index = new GroundIndex(g);
    this.group.name = 'steppe-grass';
    this.setQuality(quality);
  }

  protected build(q: PlantQuality): TileLayer[] {
    const grows = (x: number, z: number) => this.index.mask(x, z, 0) < .97;
    const layer = (name: string, cells: number, range: Range, clump: (r: Rng) => Stem[], seed: number) => new TileLayer({
      name, cells, spacing: range.spacing, inner: range.from?.[0] ?? 0, outer: range.to[1],
      geometry: patchGeometry(cells, clump, seed), material: grassMaterial(this.g, this.atlas, range), grows, ground: this.index,
    });
    const s = q.spacing, far = q.reach;
    plantReach.value = far;
    const at = (a: number, b: number): [number, number] => [a * far, b * far];
    return [
      layer('grass-under', 14, { spacing: .29 * Math.sqrt(s), from: null, to: at(16, 32), facing: .2, broad: s, merge: .35, low: true }, (r) => tufts(r, 4, 1, .6, .2), 5),
      layer('grass-blades', 12, { spacing: .3 * Math.sqrt(s), from: null, to: at(12, 23), facing: .35, broad: s, merge: 0 }, (r) => blades(r, 11, .15), 7),
      layer('grass-near', 10, { spacing: .42 * s, from: at(9, 19), to: at(24, 42), facing: .3, broad: s, merge: 0 }, (r) => tufts(r, 3, 3, .95, .17), 9),
      layer('grass-mid', 15, { spacing: .5 * s, from: at(9, 19), to: at(58, 112), facing: .6, broad: s, merge: .3 }, (r) => tufts(r, 2, 2, 1.05, .2), 11),
      layer('grass-far', 14, { spacing: 1.2 * s, from: at(48, 96), to: at(180, 320), facing: 1, broad: s, merge: .8 }, (r) => tufts(r, 1, 1, 2.4, .3), 13),
    ];
  }
}
