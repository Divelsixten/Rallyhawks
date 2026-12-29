// A stretch of worked-in rally road: ruts, thrown-up banks, ditches and leaning bends, far finer than
// the 2 m terrain grid. One ribbon mesh lies over the lowered terrain and is both what you see and
// what the wheels touch.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Course, Station } from './course';
import { blend, ease, noise, sat } from './relief';

/** Metres of ribbon beyond the road edge, and how much of that covers lowered terrain. */
const VERGE = 4.4, COVER = 1.2;
/** The terrain under the ribbon makes room for ruts and ditches (m). */
export const SINK = .55;
const ROW = .5; // m along the road
const FADE = 28; // m to grow out of the plain road at both ends
const CHUNK_ROWS = 100;

/** Depths and heights in metres. The one place to tune how the road feels. */
export const SHAPE = {
  rut: .15,
  /** Half-width of a rut's flanks: wider is easier to climb out of. */
  rutWidth: .27,
  secondRut: .06,
  lip: .06,
  outerBank: .3,
  ditch: .2,
  /** Cross-slope towards the inside per 1/m of curvature, and its limit. */
  lean: 2.2,
  leanMax: .075,
  bumps: .035,
};
const WHEEL = .66; // m, half the car's track

interface Row extends Station {
  /** Smoothed curvature (1/m), 0..1 share of the shape, and distance into the stretch (m). */
  bend: number;
  grown: number;
  /** 0..1 depth of the ruts: cars land behind a crest and flatten them. */
  deep: number;
  d: number;
}

const bell = (d: number, width: number) => Math.exp(-((d / width) ** 2));

/** Height above the plain road, `l` metres right of the centreline. */
export function trackShape(r: Row, l: number): { lift: number; wear: number } {
  const S = SHAPE, inside = Math.sign(r.bend), sharp = sat(Math.abs(r.bend) * 26);
  // The worn line cuts the bends; an older one wanders beside it.
  const line = inside * sharp * (r.half - 1.7) * .62 + (noise(r.s / 31, 3) - .5) * .7;
  const old = line - inside * sharp * 1.1 + (noise(r.s / 19, 9) - .5) * 2.4;
  const pair = (at: number, width: number) => bell(l - at - WHEEL, width) + bell(l - at + WHEEL, width);
  const lips = (at: number) => bell(l - at - WHEEL - .5, .24) + bell(l - at + WHEEL + .5, .24) + bell(l - at, .3) * .8;
  const deep = (.72 + noise(r.s / 8, 17) * .56) * r.deep;
  const rut = pair(line, S.rutWidth) * deep, second = pair(old, .24) * noise(r.s / 13, 23) * r.deep;

  const out = Math.abs(l) - r.half, side = Math.sign(l) || 1;
  const outer = side === -inside ? sharp : 0;
  let lift = -S.rut * rut - S.secondRut * second + S.lip * r.deep * lips(line) * (.6 + noise(l * 1.7 + 40, r.s / 1.3) * .8);
  // Loose gravel piles up outside the bends, a shallow ditch runs along the rest.
  lift += S.outerBank * outer * bell(out - .1, .75) * (.75 + noise(r.s / 3, 31) * .5);
  lift -= S.ditch * (1 - outer) * bell(out - .85, .5);
  // Bends lean inwards; the odd one leans the wrong way.
  const slope = Math.max(-S.leanMax, Math.min(S.leanMax, r.bend * S.lean)) * (noise(r.s / 75, 47) > .3 ? 1 : -.45);
  lift -= slope * Math.max(-r.half, Math.min(r.half, l)) * (1 - ease(sat(out / 3)));
  lift += ((noise(r.s / 1.9, l * .9 + 60) - .5) * .8 + (noise(r.s / 5.5, l / 3 + 80) - .5) * 1.6) * S.bumps * (1 - sat(out / 3.5));

  const edge = 1 - ease(sat((out - 2.4) / (VERGE - 2.8)));
  return { lift: lift * edge * r.grown, wear: sat(rut + second * .5) * r.grown };
}

function rowsOf(course: Course, [from, to]: [number, number]): Row[] {
  const { loop, length, crests } = course, n = loop.length, spacing = length / n;
  const at = (i: number) => loop[(i % n + n) % n];
  const bends = loop.map((_, i) => [-2, -1, 0, 1, 2].reduce((sum, k) => sum + at(i + k).curvature * (3 - Math.abs(k)), 0) / 9);
  const count = Math.round((to - from) / ROW), rows: Row[] = [];
  for (let j = 0; j <= count; j++) {
    const s = from + j * ROW, u = s / spacing, i = Math.floor(u), t = u - i;
    const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    // a smooth curve through the stations, with its derivative
    const p = (k: 'x' | 'z') => .5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3);
    const v = (k: 'x' | 'z') => .5 * (c[k] - a[k] + 2 * (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t + 3 * (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t);
    const vx = v('x'), vz = v('z'), l = Math.hypot(vx, vz);
    const bend = blend(bends[(i % n + n) % n], bends[((i + 1) % n + n) % n], t);
    // full depth again 25 m before and 70 m after a crest
    const flat = Math.max(0, ...crests.map(c => ease(sat((s - c + 25) / 15)) * ease(sat((c + 70 - s) / 25))));
    rows.push({
      deep: 1 - .75 * flat,
      x: p('x'), y: 0, z: p('z'), tx: vx / l, tz: vz / l, s, half: blend(b.half, c.half, t), curvature: bend, bend,
      grown: ease(sat(Math.min(s - from, to - s) / FADE)), d: s - from,
    });
  }
  return rows;
}

/** Offsets across the ribbon relative to the road edge at ±1: fine on the road, coarser on the verge. */
const FINE = 36, SIDE = 9;
function across(half: number, i: number): number {
  const k = i - SIDE;
  if (k >= 0 && k <= FINE) return (k / FINE * 2 - 1) * (half + .3);
  const out = k < 0 ? -k : k - FINE;
  return (k < 0 ? -1 : 1) * (half + .3 + (VERGE - .3) * out / SIDE);
}

export class RallyTrack {
  readonly group = new THREE.Group();
  readonly rows: Row[];
  private readonly verts: Float32Array;
  private readonly cols = FINE + 1 + 2 * SIDE;

  /** `ground` is the plain road before the terrain below the ribbon was lowered. */
  constructor(course: Course, readonly range: [number, number], ground: (x: number, z: number) => number) {
    this.group.name = 'rally-track';
    this.rows = rowsOf(course, range);
    this.verts = new Float32Array(this.rows.length * this.cols * 3);
    this.rows.forEach((r, j) => {
      for (let i = 0; i < this.cols; i++) {
        const l = across(r.half, i), x = r.x - r.tz * l, z = r.z + r.tx * l;
        // the outermost vertices and both ends dive under the terrain, so no edge shows
        const rim = i === 0 || i === this.cols - 1 || j === 0 || j === this.rows.length - 1 ? .12 : 0;
        this.verts.set([x, ground(x, z) + trackShape(r, l).lift - rim + (rim ? 0 : .012), z], 3 * (i + j * this.cols));
      }
    });
  }

  /** How far the terrain at this distance from the centreline is lowered. */
  static sink(s: number, dist: number, half: number, [from, to]: [number, number]): number {
    return s > from + 5 && s < to - 5 && dist < half + COVER ? SINK : 0;
  }

  private quads(first: number, last: number, base = 0): number[] {
    const index: number[] = [], n = this.cols;
    for (let j = first; j < last; j++) for (let i = 0; i < n - 1; i++) {
      const k = i + (j - base) * n;
      index.push(k, k + 1, k + n, k + 1, k + n + 1, k + n);
    }
    return index;
  }

  /**
   * The ribbon, plus a sensor copy a hair below and beside it. A wheel's ray that runs exactly along
   * a triangle edge can slip through the first; the second catches it and never touches the body.
   */
  colliders(rapier: typeof RAPIER): RAPIER.ColliderDesc[] {
    const index = new Uint32Array(this.quads(0, this.rows.length - 1));
    return [
      rapier.ColliderDesc.trimesh(this.verts, index, rapier.TriMeshFlags.FIX_INTERNAL_EDGES),
      rapier.ColliderDesc.trimesh(this.verts, index).setTranslation(.037, -.012, .053).setSensor(true),
    ];
  }

  /** Chunks along the road, so the ones out of view cost nothing. */
  build(material: THREE.Material): THREE.Group {
    const { rows, cols, verts } = this, whole = new THREE.BufferGeometry();
    whole.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    whole.setIndex(this.quads(0, rows.length - 1));
    whole.computeVertexNormals();
    const normals = whole.getAttribute('normal').array as Float32Array;
    const wear = new Float32Array(rows.length * cols);
    rows.forEach((r, j) => { for (let i = 0; i < cols; i++) wear[i + j * cols] = trackShape(r, across(r.half, i)).wear; });
    for (let first = 0; first < rows.length - 1; first += CHUNK_ROWS) {
      const last = Math.min(first + CHUNK_ROWS, rows.length - 1), a = first * cols, b = (last + 1) * cols;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(verts.slice(3 * a, 3 * b), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(normals.slice(3 * a, 3 * b), 3));
      geo.setAttribute('aWear', new THREE.BufferAttribute(wear.slice(a, b), 1));
      geo.setIndex(this.quads(first, last, first));
      const mesh = new THREE.Mesh(geo, material);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
    return this.group;
  }
}
