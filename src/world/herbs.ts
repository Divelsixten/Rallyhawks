// The herbs between the grasses. On the steppe: yarrow, yellow bedstraw, meadow sage, globe thistles and wormwood.
// Under the trees: ferns, fireweed, cow parsley and bilberry. Same ground, wind and car contact as the grass.
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, dot, float, fract, length, mix, normalize, positionGeometry, pow, saturate, smoothstep, step, texture, uv, varying, vec2, vec3,
} from 'three/tsl';
import { airU } from '../look/airLight';
import { fogU } from '../look/fog';
import type { PlantQuality } from '../look/quality';
import { TILE, foliageAtlas, pictureTexture, tileUV } from './foliage';
import { mulberry32 } from './relief';
import {
  Field, GroundIndex, TileLayer, belowLens, bent, carContact, cellRandom, growth, groundHeight, gustAt, maskAt, plantLean, rangeFade,
  groundNormal, litLikeGround, rotated, woodAt, worldCell, type Ground, type N, type V2, type V3, type V4,
} from './vegetation';
import { keepOutside } from '../look/carSpace';

type Rng = () => number;
type Colour = [number, number, number];

/** Collects one plant around the origin. Points carry a colour; textured cards also a place in the foliage atlas. */
class Sprout {
  position: number[] = [];
  colour: number[] = [];
  uv: number[] = [];
  index: number[] = [];

  constructor(readonly r: Rng, readonly close: boolean) {}

  point(x: number, y: number, z: number, [a, b, c]: Colour, at: [number, number] = [-1, 0]): number {
    this.position.push(x, y, z);
    this.colour.push(a, b, c);
    this.uv.push(...at);
    return this.position.length / 3 - 1;
  }

  stalk(x: number, z: number, height: number, w: number, c: Colour, from: [number, number] = [0, 0], low = 0) {
    const a = this.r() * 3.14, u = Math.cos(a) * w, v = Math.sin(a) * w, k = this.point(from[0] - u, low, from[1] - v, c);
    this.point(from[0] + u, low, from[1] + v, c);
    this.point(x, height, z, c);
    this.index.push(k, k + 1, k + 2);
  }

  /** A pointed leaf that rises and tips over. */
  blade(x: number, y: number, z: number, yaw: number, long: number, wide: number, rise: number, c: Colour) {
    const u = Math.cos(yaw), v = Math.sin(yaw), pale = c.map((q) => q * 1.35) as Colour, dark = c.map((q) => q * .55) as Colour;
    const a = this.point(x, y, z, dark), m = [u * long * .5, rise * .7, v * long * .5];
    this.point(x + m[0] - v * wide, y + m[1], z + m[2] + u * wide, c);
    this.point(x + m[0] + v * wide, y + m[1], z + m[2] - u * wide, c);
    this.point(x + u * long, y + rise * .55, z + v * long, pale);
    this.index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }

  /** A deeply cut leaf with a point on every lobe, like a thistle's. */
  thorny(yaw: number, long: number, rise: number, c: Colour) {
    this.blade(0, 0, 0, yaw, long, .014, rise, c);
    if (this.close) for (const f of [.28, .48, .68]) for (const side of [-1, 1]) {
      const y = rise * 1.4 * f * (1.28 - f * .7);
      this.blade(Math.cos(yaw) * long * f, y, Math.sin(yaw) * long * f, yaw + side * (.95 + this.r() * .3), long * (.42 - f * .28), .011, .03 - this.r() * .03, c);
    }
  }

  /** A flat or domed head with a ragged rim. */
  head(x: number, y: number, z: number, radius: number, dome: number, c: Colour) {
    const rim = this.close ? 5 : 3, k = this.point(x, y + dome, z, c.map((q) => Math.min(1, q * 1.12)) as Colour), turn = this.r() * 6;
    for (let i = 0; i < rim; i++) {
      const a = turn + i / rim * 6.283, q = radius * (.72 + this.r() * .5);
      this.point(x + Math.cos(a) * q, y + (this.r() - .5) * radius * .4, z + Math.sin(a) * q, c.map((v) => v * (.72 + this.r() * .3)) as Colour);
      this.index.push(k, k + 1 + i, k + 1 + (i + 1) % rim);
    }
  }

  /** A fern frond out of the foliage atlas, in `steps` pieces along an arch. */
  frond(yaw: number, long: number, wide: number, rise: number, tile: number, c: Colour, y = 0) {
    const u = Math.cos(yaw), v = Math.sin(yaw), steps = this.close ? 2 : 1;
    let last = -1;
    for (let i = 0; i <= steps; i++) {
      const f = i / steps, x = long * f * (1 - f * .15), h = y + rise * (this.close ? Math.sin(f * 2.4) * 1.1 : f * .75), shade = .45 + .7 * f, tint = c.map((q) => q * shade) as Colour;
      const row = [-1, 0, 1].map((q) => this.point(u * x - v * wide * q, h - Math.abs(q) * wide * .3, v * x + u * wide * q, tint, tileUV(tile, .015 + .965 * f, .5 + q * .47)));
      if (last >= 0) for (const k of [0, 1]) this.index.push(last + k, row[k], last + k + 1, last + k + 1, row[k], row[k + 1]);
      last = row[0];
    }
  }
}

const GREEN: Colour = [.1, .145, .045], SILVER: Colour = [.235, .26, .175];

/** Several stems of one herb, `n` close up and fewer far away. */
const tuft = (s: Sprout, n: number, spread: number, each: (x: number, z: number, i: number) => void) => {
  for (let i = 0; i < (s.close ? n : Math.ceil(n * .4)); i++) { const a = s.r() * 6.283, d = spread * Math.sqrt(s.r()); each(Math.cos(a) * d, Math.sin(a) * d, i); }
};
const foot = (s: Sprout, n: number, long: number, wide: number, rise: number, c: Colour) => {
  for (let i = 0; i < (s.close ? n : n / 4); i++) s.blade(0, 0, 0, i * 2.4 + s.r(), long * (.7 + s.r() * .6), wide, rise * (.6 + s.r() * .8), c);
};

const spike = (petal: Colour, tip: Colour, height: number) => (s: Sprout) => {
  foot(s, 5, .24, .035, .16, GREEN);
  tuft(s, 4, .2, (x, z) => {
    const h = height * (.7 + s.r() * .45), rows = s.close ? 9 : 1;
    s.stalk(x, z, h, .006, GREEN);
    for (let i = 0; i < rows; i++) {
      const f = i / rows, c = petal.map((q, k) => q + (tip[k] - q) * f) as Colour, w = h * (.027 - .018 * f) * (s.close ? 1 : .95);
      s.head(x * (.75 + f * .25), h * (.55 + .43 * f), z * (.75 + f * .25), w, h * (s.close ? .035 : .42), c);
    }
  });
};
const umbels = (petal: Colour, height: number, size: number, leaf: Colour) => (s: Sprout) => {
  foot(s, 5, height * .42, .03, height * .28, leaf);
  tuft(s, 3, .22, (x, z) => {
    const h = height * (.65 + s.r() * .5);
    s.stalk(x, z, h, .006, leaf);
    // many small heads in a loose dome
    for (let i = 0; i < (s.close ? 7 : 2); i++) { const a = i * 2.4 + x * 40, d = size * .75 * Math.sqrt(i); s.head(x + Math.cos(a) * d, h - d * (.25 + s.r() * .4), z + Math.sin(a) * d, size * (s.close ? .48 : 1.3), size * .2, petal); }
  });
};

interface Herb { wood: boolean; weight: number; grow: (s: Sprout) => void }
const HERBS: Herb[] = [
  { wood: false, weight: 3, grow: umbels([.56, .53, .45], .5, .05, GREEN) }, // yarrow
  { wood: false, weight: 7, grow: umbels([.56, .39, .035], .55, .055, [.13, .16, .05]) }, // yellow bedstraw
  { wood: false, weight: 3, grow: spike([.13, .085, .27], [.2, .14, .33], .6) }, // meadow sage
  { wood: false, weight: 1.5, grow: (s) => { // globe thistle
    for (let i = 0; i < (s.close ? 7 : 2); i++) s.thorny(i * 2.4 + s.r(), .2 + s.r() * .16, .1 + s.r() * .16, [.14, .17, .1]);
    tuft(s, 3, .18, (x, z) => { const h = .6 + s.r() * .4; s.stalk(x, z, h, .008, SILVER); s.head(x, h, z, .038, .034, [.17, .2, .36]); if (s.close) s.head(x, h, z, .038, -.034, [.1, .13, .24]); });
  } },
  { wood: false, weight: 5, grow: (s) => { // wormwood: a low silver cushion
    for (let i = 0; i < (s.close ? 26 : 5); i++) s.blade(0, .02, 0, i * 2.4, .1 + s.r() * .22, .011 * (s.close ? 1 : 4), .14 + s.r() * .32, [.15, .17, .115]);
  } },
  { wood: true, weight: 5, grow: (s) => { // fern
    const n = s.close ? 8 : 4, size = .7 + s.r() * .45, c: Colour = s.r() < .05 ? [.27, .19, .06] : [.105, .16, .05];
    for (let i = 0; i < n; i++) s.frond(i / n * 6.283 + s.r() * .4, size * (.8 + s.r() * .35), size * (s.close ? .2 : .23), size * (.4 + s.r() * .25), TILE.larch, c);
  } },
  { wood: true, weight: .35, grow: spike([.33, .1, .18], [.36, .17, .2], .95) }, // fireweed
  { wood: true, weight: .9, grow: umbels([.42, .42, .35], .8, .06, [.1, .15, .045]) }, // cow parsley
];

const CELLS = 11;

/** Which herb a cell can grow is fixed in the patch; the shader decides whether it stands. */
function patchGeometry(close: boolean, wood: boolean): THREE.BufferGeometry {
  const position: number[] = [], colour: number[] = [], uvs: number[] = [], cell: number[] = [], index: number[] = [], pickFrom = mulberry32(908);
  for (let z = 0; z < CELLS; z++) for (let x = 0; x < CELLS; x++) {
    const list = HERBS.filter((h) => h.wood === wood);
    let left = pickFrom() * list.reduce((a, h) => a + h.weight, 0);
    const herb = list.find((h) => (left -= h.weight) < 0) ?? list[0], s = new Sprout(mulberry32(1000 + x * 57 + z * 131 + (wood ? 7 : 0)), close), base = position.length / 3;
    herb.grow(s);
    position.push(...s.position);
    colour.push(...s.colour);
    uvs.push(...s.uv);
    for (let i = 0; i < s.position.length / 3; i++) cell.push(x, z, wood ? 1 : 0, wood ? 0 : HERBS.indexOf(herb) * .37);
    index.push(...s.index.map((i) => i + base));
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3)); // offset from the root
  geo.setAttribute('aColour', new THREE.Float32BufferAttribute(colour, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); // x < 0: no picture
  geo.setAttribute('aCell', new THREE.Float32BufferAttribute(cell, 4)); // cell x, cell z, 1 = grows in the woods, where its kind has its drifts
  geo.setIndex(index);
  return geo;
}

function herbMaterial(g: Ground, atlas: THREE.DataTexture, spacing: number, from: [number, number] | null, to: [number, number]): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }); // no sheen: against the low sun it lies over the blades as one flat veil
  const own = attribute('aCell', 'vec4') as unknown as V4, tint = attribute('aColour', 'vec3') as unknown as V3, local = positionGeometry as unknown as V3;
  const cell = worldCell(own.xy as unknown as V2), rnd = cellRandom(cell.add(own.z.mul(77)).add(1290) as unknown as V2).toVar();
  const centre = cell.add(.5).add(rnd.xy.sub(.5).mul(.95)).mul(spacing).toVar() as unknown as V2;
  const mask = maskAt(g, centre).toVar() as unknown as V4, wood = woodAt(g, centre).toVar() as unknown as N;
  const distance = length(centre.sub(vec2(cameraPosition.x, cameraPosition.z))).toVar() as unknown as N;

  // every kind has drifts of its own with clearings between them; the woods grow theirs in groups too
  const patch = texture(g.detail, centre.div(own.z.mul(-24).add(53)).add(own.z.mul(.37)).add(own.w)).level(float(0)) as unknown as V4;
  const dense = mix(smoothstep(.5, .6, patch.g).mul(.94).add(.03).mul(step(wood, .3)), smoothstep(.4, .6, patch.g).mul(.72).add(.06).mul(smoothstep(.15, .6, wood)), own.z);
  let size = step(fract(rnd.z.mul(5.7).add(rnd.x)), dense).mul(growth(centre, mask, 5.8, 7.4, rnd.x.sub(.5) as unknown as N)).mul(rangeFade(distance, to[0], to[1], rnd.y as unknown as N));
  if (from) size = size.mul(float(1).sub(rangeFade(distance, from[0], from[1], rnd.y as unknown as N)));
  const ground = groundHeight(g, centre).toVar() as unknown as N;
  size = size.mul(rnd.y.mul(.6).add(.75)).min(belowLens(distance, ground).mul(1.2));

  const turned = rotated(local.xz as unknown as V2, rnd.z.mul(6.283) as unknown as N).mul(size);
  const root = centre.add(turned.mul(.4)) as unknown as V2, gust = gustAt(root, rnd.y.mul(2.2) as unknown as N).toVar() as unknown as N;
  const contact = carContact(centre, ground).toVar() as unknown as V3, lean = plantLean(gust, contact, .62).toVar() as unknown as V2;
  const height = local.y.mul(size), t = saturate(local.y.div(.75)) as unknown as N;
  const bow = bent(lean, t, height.div(t.max(.02)) as unknown as N, contact.y as unknown as N);
  mat.positionNode = vec3(centre.x.add(turned.x), ground.sub(.02), centre.y.add(turned.y)).add(bow);
  const at = uv(), drawn = varying(step(0, at.x));
  const picture = texture(atlas, at);
  mat.maskNode = picture.a.greaterThan(.5).or(drawn.lessThan(.5));
  mat.normalNode = litLikeGround(groundNormal(g, centre), turned.mul(.3).add(lean.mul(.2)) as unknown as V2);
  const into = pow(saturate(dot(normalize(vec3(centre.x, ground, centre.y).sub(cameraPosition)), fogU.toSun)), 3).mul(t).mul(airU.sun);
  const shade = smoothstep(-.1, .3, local.y).mul(.6).add(.4);
  const lit = tint.mul(rnd.x.mul(.4).add(.8)).mul(shade).mul(into.mul(.7).add(1)).mul(gust.mul(.2).add(.9));
  mat.colorNode = varying(lit).mul(mix(float(1), picture.r.mul(1.5).add(.45), drawn));
  keepOutside(mat);
  return mat;
}

export class HerbField extends Field {
  private readonly index: GroundIndex;
  private readonly atlas = pictureTexture(foliageAtlas());
  private readonly shapes = [false, true].map((wood) => [patchGeometry(true, wood), patchGeometry(false, wood)]);

  constructor(private readonly g: Ground, quality: PlantQuality) {
    super();
    this.index = new GroundIndex(g);
    this.group.name = 'herbs';
    this.setQuality(quality);
  }

  protected build(q: PlantQuality): TileLayer[] {
    const spacing = .78 * Math.sqrt(q.spacing), near: [number, number] = [16 * q.reach, 26 * q.reach], away: [number, number] = [50 * q.reach, 85 * q.reach];
    const layer = (name: string, wood: boolean, shape: THREE.BufferGeometry, from: [number, number] | null, to: [number, number]) => new TileLayer({
      name, cells: CELLS, spacing, inner: from?.[0] ?? 0, outer: to[1], ground: this.index, geometry: shape,
      grows: (x, z) => this.index.mask(x, z, 0) < .97 && (wood ? this.index.wood(x, z) > .15 : this.index.wood(x, z) < .3), material: herbMaterial(this.g, this.atlas, spacing, from, to),
    });
    return [false, true].flatMap((wood, k) => [
      layer(wood ? 'ferns-near' : 'herbs-near', wood, this.shapes[k][0], null, near),
      layer(wood ? 'ferns-far' : 'herbs-far', wood, this.shapes[k][1], near, away),
    ]);
  }
}
