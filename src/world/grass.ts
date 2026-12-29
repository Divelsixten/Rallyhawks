// Kazakh steppe grass in three nested layers around the camera:
//   near  dense clumps of curved blades and feather-grass stems with split plumes
//   mid   sparser clumps of broader blades, one plume per stem
//   far   wide tufts that keep the hills shaggy until the terrain's own canopy colour takes over
// The near layer only adds density to the mid one, so nothing pops when it ends. All layers and the
// terrain share one wind (meadow.ts), one drift map for the plumes and one palette.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, cos, dot, float, length, max, mix, normalize, positionGeometry, pow, saturate,
  sign, sin, smoothstep, step, texture, vec2, vec3,
} from 'three/tsl';
import { fogU } from '../look/fog';
import type { PlantQuality } from '../look/quality';
import { PLUME, canopyTone, featherCover, grassPatches, grassTint, plantReach, strawTone } from './meadow';
import {
  Field, GroundIndex, TileLayer, acrossView, bent, carContact, cellRandom, growth, groundHeight, gustAt, maskAt, plantLean,
  rangeFade, slopeLight, upNormal, woodAt, worldCell, type Ground, type N, type V2, type V3, type V4,
} from './vegetation';

type Rng = () => number;

/** One stem as a strip: pairs of points at relative heights `at`, half-width `wide` each, closed by a tip. */
interface Stem {
  at: number[];
  wide: number[];
  /** 0 = leaf, 1 = plume, per pair and for the tip. */
  plume: number[];
  height: number;
  lean: number;
  /** Distance from the clump's centre (m), and direction. */
  out: number;
  angle: number;
  tone: number;
  /** Only stands where the feather cover exceeds this. Leaves: -1, always. Ears: -3..-2, where the ears' cover exceeds gate + 3. */
  gate: number;
}

const leaf = (r: Rng, height: number, wide: number, knees: number[], spread: number): Stem => ({
  at: [0, ...knees],
  wide: [wide, ...knees.map((k) => wide * (1 - k * .55))],
  plume: new Array(knees.length + 2).fill(0),
  height: height * (.62 + r() * .5),
  lean: .14 + r() * .46,
  out: spread * Math.sqrt(r()),
  angle: r() * Math.PI * 2,
  tone: .8 + r() * .38,
  gate: -1,
});

/** A thin stalk carrying a plume of `barbs` slender spindles that fan out downwind. */
function feather(r: Rng, height: number, stalk: number, wide: number, barbs: number, spread: number): Stem[] {
  const base = { out: spread * Math.sqrt(r()), angle: r() * Math.PI * 2, gate: r(), tone: .86 + r() * .26 };
  const h = height * (.8 + r() * .38), lean = .06 + r() * .16;
  const stems: Stem[] = [];
  if (stalk > 0) stems.push({ ...base, at: [0], wide: [stalk], plume: [0, .55], height: h * .8, lean });
  for (let b = 0; b < barbs; b++) {
    const k = barbs > 1 ? b / (barbs - 1) - .5 : 0;
    stems.push({
      ...base, at: [.56 + Math.abs(k) * .1, .8 + k * .07], wide: [wide * .22, wide], plume: [.5, 1, 1],
      height: h * (1 + k * .16), lean: lean + k * .3 + .07, tone: base.tone * (1 + k * .16),
    });
  }
  return stems;
}

/** A bare straw with a nodding ear, like brome or wild rye. */
function ear(r: Rng, height: number, stalk: number, wide: number, spread: number): Stem[] {
  const base = { out: spread * Math.sqrt(r()), angle: r() * Math.PI * 2, gate: r() - 3, tone: .8 + r() * .4, height: height * (.8 + r() * .4), lean: .12 + r() * .3 };
  const head: Stem = { ...base, at: [.72, .84], wide: [wide * .3, wide], plume: [.6, .8, .7] };
  return stalk > 0 ? [{ ...base, at: [0], wide: [stalk], plume: [0, .4], height: base.height * .82 }, head] : [head];
}

/** A patch of cells × cells clumps, each different; the shader turns and scales every clump once more. */
function patchGeometry(cells: number, clump: (r: Rng) => Stem[], seed: number): THREE.BufferGeometry {
  let state = seed;
  const r: Rng = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const position: number[] = [], stem: number[] = [], look: number[] = [], index: number[] = [];
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) for (const s of clump(r)) {
    const base = position.length / 3, n = s.at.length;
    const point = (t: number, side: number, plume: number) => {
      position.push(x, t, z);
      stem.push(s.angle, s.out, s.height, side);
      look.push(plume, s.tone, s.lean, s.gate);
    };
    for (let i = 0; i < n; i++) {
      point(s.at[i], -s.wide[i], s.plume[i]);
      point(s.at[i], s.wide[i], s.plume[i]);
      if (i) index.push(base + 2 * i - 2, base + 2 * i - 1, base + 2 * i, base + 2 * i - 1, base + 2 * i + 1, base + 2 * i);
    }
    point(1, 0, s.plume[n]);
    index.push(base + 2 * n - 2, base + 2 * n - 1, base + 2 * n);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); // cell x, relative height, cell z
  geo.setAttribute('aStem', new THREE.Float32BufferAttribute(stem, 4)); // angle, distance out, height, half-width
  geo.setAttribute('aLook', new THREE.Float32BufferAttribute(look, 4)); // plume, tone, lean, gate
  geo.setIndex(index);
  return geo;
}

interface Range {
  spacing: number;
  /** Grows in between these distances from the camera (m). */
  from: [number, number] | null;
  /** Shrinks away between these. */
  to: [number, number];
  /** 0 = blades keep their own facing, 1 = always broadside to the camera. */
  facing: number;
  /** Distance (m) at which the blades are twice as wide, to stay above a pixel. */
  widen: number;
  /** Width factor: sparser plants are broader, so the cover stays closed. */
  broad: number;
  /** How much of the far canopy colour the leaves take. */
  merge: number;
}

function grassMaterial(g: Ground, o: Range): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide });
  const stem = attribute('aStem', 'vec4') as unknown as V4;
  const look = attribute('aLook', 'vec4') as unknown as V4;
  const local = positionGeometry as unknown as V3; // positionLocal turns into the placed vertex before the colour is computed
  const t = local.y as unknown as N;
  const plume = look.x as unknown as N;

  const cell = worldCell(local.xz as unknown as V2);
  const rnd = cellRandom(cell).toVar();
  const centre = cell.add(.5).add(rnd.xy.sub(.5).mul(.92)).mul(o.spacing).toVar() as unknown as V2;
  const turn = stem.x.add(rnd.z.mul(Math.PI * 2));
  const dir = vec2(cos(turn), sin(turn)).toVar() as unknown as V2;
  const root = centre.add(dir.mul(stem.y)).toVar() as unknown as V2;

  const mask = maskAt(g, centre).toVar() as unknown as V4;
  const drift = texture(g.detail, centre.div(226)).level(float(0)).toVar() as unknown as V4;
  const dry = saturate(mask.b.add(drift.g.sub(.5).mul(.4)).add(rnd.x.sub(.5).mul(.24))) as unknown as N;
  const cover = featherCover(drift.r as unknown as N, mask.a as unknown as N, mask.b as unknown as N);

  const patches = grassPatches(texture(g.detail, centre.div(43)).level(float(0)) as unknown as V4, dry, rnd.y.sub(.5).mul(.3) as unknown as N).toVar() as unknown as V3;
  // under the trees only thin tufts find light
  const wood = woodAt(g, centre).toVar() as unknown as N;

  const ground = groundHeight(g, root).toVar() as unknown as N;
  const eye = vec3(root.x, ground, root.y).toVar() as unknown as V3;
  const distance = length(centre.sub(vec2(cameraPosition.x, cameraPosition.z))).toVar() as unknown as N;
  const seed = rnd.y as unknown as N;
  // short ragged tufts creep onto the shoulder, full height comes a couple of metres further out
  const edge = growth(centre, mask, 5.35, 8.4, rnd.z.sub(.5).mul(.9) as unknown as N);
  let size = smoothstep(0, .16, edge).mul(edge.mul(.72).add(.28)).mul(rangeFade(distance, o.to[0], o.to[1], seed));
  if (o.from) size = size.mul(float(1).sub(rangeFade(distance, o.from[0], o.from[1], seed)));
  size = size.mul(float(1).sub(smoothstep(.0, .12, wood.mul(.86).sub(rnd.x))));
  // never a blade across the lens
  size = size.mul(smoothstep(.9, 2.6, distance));
  // greener hollows grow taller, poppies stand clear of the leaves
  const vigour = rnd.x.mul(.42).add(.78).mul(float(1.1).sub(dry.mul(.16))).mul(float(1).sub(mask.a.mul(.2)))
    .mul(patches.x.mul(-.38).add(patches.y.mul(.16)).add(patches.z.mul(.24)).add(1)).mul(wood.mul(-.35).add(1));
  const ears = smoothstep(.42, .7, drift.g.add(patches.y.mul(.3))).mul(.8).add(.06);
  const stands = mix(step(look.w, cover), step(look.w.add(3), ears), step(look.w, -1.5)).mul(step(wood, .6).max(step(look.w, -.5).mul(step(-1.5, look.w))));
  const height = stem.z.mul(size).mul(vigour).mul(stands).toVar() as unknown as N;

  const gust = gustAt(centre, rnd.y.mul(2.2) as unknown as N).toVar() as unknown as N;
  const contact = carContact(root, ground).toVar() as unknown as V3;
  const lean = dir.mul(look.z).add(plantLean(gust, contact, plume.mul(.42).add(.9) as unknown as N)).toVar() as unknown as V2;

  const view = acrossView(eye).toVar() as unknown as V2;
  const own = vec2(dir.y.negate(), dir.x);
  const flank = normalize(mix(own.mul(sign(dot(own, view)).add(.001)), view, o.facing));
  const half = stem.w.mul(o.broad).mul(smoothstep(0, .3, size)).mul(stands).mul(distance.div(o.widen).add(1));
  const spine = bent(lean, t, height, contact.y as unknown as N);
  mat.positionNode = vec3(root.x, ground.sub(.04), root.y).add(spine).add(vec3(flank.x.mul(half), 0, flank.y.mul(half)));

  mat.normalNode = upNormal;
  const light = slopeLight(g, centre, lean.mul(t).mul(.16).add(dir.mul(.05)) as unknown as V2);

  // Light only reaches down so far between the stems. Looking into the sun, tips and plumes glow.
  const shade = smoothstep(-.05, .95, t).mul(.78).add(.22);
  const depth = mix(shade, float(1), max(float(1).sub(edge).mul(.45), o.merge * .62));
  const tint = grassTint(patches);
  const leafTone = strawTone(dry).mul(tint).mul(look.y).mul(rnd.z.mul(.26).add(.87)).mul(gust.mul(t).mul(.62).add(.8));
  const body = mix(leafTone, canopyTone(dry, cover, gust).mul(tint).mul(1.08).mul(look.y), o.merge).mul(depth);
  const silk = mix(PLUME, mix(vec3(.36, .2, .095), vec3(.3, .115, .075), patches.y), step(look.w, -1.5)).mul(look.y).mul(gust.mul(.55).add(.72));
  const into = pow(saturate(dot(normalize(eye.sub(cameraPosition)), fogU.toSun)), 3).mul(max(t.sub(.25), 0));
  const glow = vec3(.62, .46, .22).mul(into).mul(plume.mul(.6).add(.75)).add(1);
  mat.colorNode = mix(body, silk, plume).mul(glow).mul(light).toVarying('v_grassCol');
  return mat;
}

export class GrassField extends Field {
  private readonly index: GroundIndex;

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
      geometry: patchGeometry(cells, clump, seed), material: grassMaterial(this.g, range), grows, ground: this.index,
    });
    const s = q.spacing, far = q.reach;
    plantReach.value = far;
    const at = (a: number, b: number): [number, number] => [a * far, b * far];
    return [
      layer('grass-near', 14, { spacing: .27 * s, from: null, to: at(15, 36), facing: .45, widen: 30, broad: s, merge: 0 }, (r) => [
        leaf(r, .76, .0085, [.45, .76], .1), leaf(r, .7, .008, [.55], .15), leaf(r, .64, .009, [.55], .17),
        leaf(r, .56, .0095, [.5], .19), leaf(r, .42, .011, [], .2), leaf(r, .36, .012, [], .2),
        ...feather(r, 1, .003, .0085, 3, .14), ...ear(r, .95, .0028, .011, .16),
      ], 7),
      layer('grass-mid', 16, { spacing: .46 * s, from: null, to: at(58, 112), facing: .75, widen: 28, broad: s, merge: .3 }, (r) => [
        leaf(r, .76, .017, [], .14), leaf(r, .7, .02, [], .22), leaf(r, .62, .021, [], .26), leaf(r, .52, .022, [], .28),
        ...feather(r, 1, .004, .013, 1, .24), ...ear(r, .95, .004, .016, .24),
      ], 11),
      layer('grass-far', 14, { spacing: 1.15 * s, from: at(48, 96), to: at(180, 320), facing: 1, widen: 150, broad: s, merge: 1 }, (r) => [
        leaf(r, .74, .15, [], .35), leaf(r, .66, .17, [], .5), leaf(r, .6, .15, [], .62), leaf(r, .7, .12, [], .66),
        { ...leaf(r, .95, .055, [], .5), plume: [.25, .7], gate: r() },
      ], 13),
    ];
  }
}
