// Wild steppe poppies (Papaver pavoninum) in drifts between the grass. Same ground, wind and car
// contact as the grass; beyond the last blossoms the terrain carries the red on (poppyCover).
import * as THREE from 'three/webgpu';
import {
  attribute, cameraPosition, dot, float, length, mix, normalize, positionGeometry, pow, saturate, smoothstep, texture,
  vec2, vec3,
} from 'three/tsl';
import { airU } from '../look/airLight';
import { fogU } from '../look/fog';
import type { PlantQuality } from '../look/quality';
import { poppyCover } from './meadow';
import {
  Field, GroundIndex, TileLayer, belowLens, bent, carContact, cellRandom, growth, groundHeight, gustAt, maskAt, plantLean, rangeFade,
  groundNormal, litLikeGround, rotated, worldCell, type Ground, type N, type V2, type V3, type V4,
} from './vegetation';
import { keepOutside } from '../look/carSpace';

const STEM = 0, HEART = .45, PETAL = 1;

/**
 * Patch of clusters with three flowers each. Close up a flower is a stem and a cupped, four-lobed
 * bowl around a dark heart; far away a folded diamond is enough.
 */
function patchGeometry(cells: number, close: boolean): THREE.BufferGeometry {
  const position: number[] = [], flower: number[] = [], own: number[] = [], index: number[] = [];
  let state = 23;
  const r = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  for (let z = 0; z < cells; z++) for (let x = 0; x < cells; x++) for (let f = 0; f < 3; f++) {
    const a = r() * Math.PI * 2, out = .08 + r() * .34;
    const rx = Math.cos(a) * out, rz = Math.sin(a) * out, height = .6 + r() * .34;
    const base = () => position.length / 3;
    const point = (px: number, py: number, pz: number, t: number, part: number) => {
      position.push(px, py, pz); // offset from the stem axis
      flower.push(rx, rz, height, t);
      own.push(x, z, part);
    };
    if (close) {
      const s = base(), w = .007, c = Math.cos(a) * w, d = Math.sin(a) * w;
      point(-d, 0, c, 0, STEM); point(d, 0, -c, 0, STEM); point(-d * .7, 0, c * .7, 1, STEM); point(d * .7, 0, -c * .7, 1, STEM);
      index.push(s, s + 1, s + 2, s + 1, s + 3, s + 2);
    }
    // every head nods its own way
    const tilt = .15 + r() * .5, nod = r() * Math.PI * 2, size = .062 + r() * .03;
    const head = (u: number, v: number, lift: number, part: number) => {
      const along = u * Math.cos(nod) + v * Math.sin(nod);
      point(u - along * (1 - Math.cos(tilt)) * Math.cos(nod) + lift * Math.sin(tilt) * Math.cos(nod),
        lift * Math.cos(tilt) - along * Math.sin(tilt),
        v - along * (1 - Math.cos(tilt)) * Math.sin(nod) + lift * Math.sin(tilt) * Math.sin(nod), 1, part);
    };
    const h = base();
    if (close) {
      head(0, 0, -.012, HEART);
      const rim = 8;
      for (let p = 0; p < rim; p++) {
        const lobe = p % 2 === 0, q = (p / rim) * Math.PI * 2 + a, reach = size * (lobe ? 1.12 : .84);
        head(Math.cos(q) * reach, Math.sin(q) * reach, size * (lobe ? .52 : .7), PETAL - r() * .12);
        index.push(h, h + 1 + p, h + 1 + ((p + 1) % rim));
      }
    } else {
      const k = size * 1.45;
      head(-k, 0, k * .4, PETAL); head(k, 0, k * .4, PETAL); head(0, -k, k * .55, PETAL); head(0, k, k * .55, PETAL);
      index.push(h, h + 2, h + 1, h, h + 1, h + 3);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('aFlower', new THREE.Float32BufferAttribute(flower, 4)); // root x, root z, height, height along the stem
  geo.setAttribute('aOwn', new THREE.Float32BufferAttribute(own, 3)); // cell x, cell z, part
  geo.setIndex(index);
  return geo;
}

function poppyMaterial(g: Ground, spacing: number, from: [number, number] | null, to: [number, number], widen: number): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }); // no sheen: against the low sun it lies over the blades as one flat veil
  const flower = attribute('aFlower', 'vec4') as unknown as V4;
  const own = attribute('aOwn', 'vec3') as unknown as V3;
  const local = positionGeometry as unknown as V3; // positionLocal turns into the placed vertex before the colour is computed
  const t = flower.w as unknown as N;
  const part = own.z as unknown as N;

  const cell = worldCell(own.xy as unknown as V2);
  const rnd = cellRandom(cell.add(511) as unknown as V2).toVar();
  const centre = cell.add(.5).add(rnd.xy.sub(.5).mul(.9)).mul(spacing).toVar() as unknown as V2;
  const angle = rnd.z.mul(Math.PI * 2) as unknown as N;
  const root = centre.add(rotated(flower.xy as unknown as V2, angle)).toVar() as unknown as V2;
  const mask = maskAt(g, centre).toVar() as unknown as V4;
  const distance = length(centre.sub(vec2(cameraPosition.x, cameraPosition.z))).toVar() as unknown as N;
  const seed = rnd.y as unknown as N;

  // Random thresholds feather the drifts out into single flowers.
  const dense = poppyCover(mask.a as unknown as N, texture(g.detail, centre.div(61)).level(float(0)).g as unknown as N);
  const blooms = smoothstep(rnd.z.mul(.65), rnd.z.mul(.65).add(.18), dense);
  let size = blooms.mul(growth(centre, mask, 6, 8.2, rnd.x.sub(.5) as unknown as N)).mul(rangeFade(distance, to[0], to[1], seed));
  if (from) size = size.mul(float(1).sub(rangeFade(distance, from[0], from[1], seed)));
  const ground = groundHeight(g, root).toVar() as unknown as N;
  size = size.mul(rnd.y.mul(.4).add(.8)).min(belowLens(distance, ground).mul(1.2));

  const gust = gustAt(centre, rnd.y.mul(2.2) as unknown as N).toVar() as unknown as N;
  const contact = carContact(root, ground).toVar() as unknown as V3;
  const lean = plantLean(gust, contact, .75).toVar() as unknown as V2;
  const turned = rotated(local.xz as unknown as V2, angle);
  const grown = size.mul(distance.div(widen).add(1));
  const spine = bent(lean, t, flower.z.mul(size) as unknown as N, contact.y as unknown as N);
  mat.positionNode = vec3(root.x, ground.sub(.03), root.y).add(spine).add(vec3(turned.x, local.y, turned.y).mul(grown));

  mat.normalNode = litLikeGround(groundNormal(g, centre), turned.mul(3).add(lean.mul(.2)) as unknown as V2);

  // Brick to carmine petals, darker toward the heart, translucent against the sun.
  const petal = mix(vec3(.27, .016, .02), vec3(.43, .042, .026), rnd.x);
  const head = mix(vec3(.05, .012, .014), petal, smoothstep(HEART, .9, part));
  const eye = vec3(root.x, ground, root.y);
  const into = pow(saturate(dot(normalize(eye.sub(cameraPosition)), fogU.toSun)), 3).mul(smoothstep(.5, 1, part)).mul(airU.sun);
  mat.colorNode = mix(vec3(.12, .14, .055).mul(t.mul(.7).add(.3)), head, smoothstep(.15, .35, part))
    .mul(into.mul(vec3(.7, .4, .3)).add(1)).mul(gust.mul(.2).add(.9)).toVarying('v_poppyCol');
  keepOutside(mat);
  return mat;
}

export class PoppyField extends Field {
  private readonly index: GroundIndex;

  constructor(private readonly g: Ground, quality: PlantQuality) {
    super();
    this.index = new GroundIndex(g);
    this.group.name = 'steppe-poppies';
    this.setQuality(quality);
  }

  protected build(q: PlantQuality): TileLayer[] {
    const grows = (x: number, z: number) => this.index.mask(x, z, 3) > .36 && this.index.mask(x, z, 0) < .97;
    const spacing = Math.sqrt(q.spacing), far = q.reach;
    const near: [number, number] = [24 * far, 46 * far], away: [number, number] = [95 * far, 175 * far];
    const layer = (name: string, close: boolean, from: [number, number] | null, to: [number, number], widen: number) => new TileLayer({
      name, cells: 9, spacing, inner: from?.[0] ?? 0, outer: to[1], ground: this.index, grows,
      geometry: patchGeometry(9, close), material: poppyMaterial(this.g, spacing, from, to, widen),
    });
    return [layer('poppies-near', true, null, near, 90), layer('poppies-far', false, near, away, 70)];
  }
}
