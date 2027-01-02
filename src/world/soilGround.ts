// The visible soil. Near the camera a ribbon of tiles over the height map, fine where it is close; everywhere else a
// plain ribbon in the same colours.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { plantReach } from './meadow';
import type { Soil } from './soil';
import type { Tile } from './soilMaker';
import { CELL, HALF, NL, ROWS } from './soilTrack';
import { farMaterial, INNER, shownU, soilMaterial, type Plain, type Shown } from './soilLook';
import type { Boulders } from './boulders';
import { hidden } from './sight';
import { RoadFloor } from './roadFloor';

const LEVELS = [2, 5, 25]; // cells per quad along; across as fine as that allows
const RANGES = [16, 42], PLAIN = [-Infinity, 24]; // m from the camera, and on the low tier (never the finest)
const PLAIN_REACH = 75; // m: on the low tier the plain ribbon takes over from here, each tile of the ring is a draw
const FADE = [85, 170], PLAIN_FADE = [36, 70]; // m from the camera: the soil turns into the plain ribbon's look before that starts
const AHEAD = 14, FORGET = 100; // m: when a finer level is built before it is needed, and when it is dropped
const BEHIND = 18; // tiles of the ring kept behind the camera; the rest lies ahead
const NEAR = 260, AWAY = 330; // m: a road further away needs no height map, and a side road gives its own back from here on
const GROUP = 40; // tiles per plain mesh
const CLOSE = 150; // m: parts of the plain ribbon as near as this are always drawn
const ROUGH = 300; // m: and from here on with a third of the triangles

interface Chunk { x: number; y: number; z: number; levels: (THREE.Mesh | null)[] }
type Height = (x: number, z: number) => number;

export class SoilGround {
  readonly group = new THREE.Group();
  private readonly chunks = new Map<number, Chunk>();
  private readonly floor: RoadFloor;
  private readonly material: THREE.Material[];
  /** The triangles of a tile by level, those of the inner road first, and how many corners those are. */
  private readonly index: { list: THREE.BufferAttribute; inner: number }[] = [];
  private readonly shown: Shown = shownU();
  private ranges = RANGES;
  /** The plain ribbon in parts, with places along it, and which part is looked at next. */
  private readonly plain: { mesh: THREE.Mesh; /** For far away. */ rough: THREE.Mesh; spots: THREE.Vector3[] }[] = [];
  private next = 0;
  private readonly looked = new THREE.Vector3(Infinity, 0, 0);

  constructor(private readonly soil: Soil, private readonly base: Height, plain: Plain, detail: THREE.DataTexture, boulders: Boulders) {
    this.group.name = 'living-soil';
    this.material = soilMaterial(soil, detail, plain, this.shown);
    const far = farMaterial(soil, detail, plain, this.shown), { track } = soil;
    for (let t = 0; t < track.tiles; t += GROUP) {
      const tiles = Array.from({ length: Math.min(GROUP, track.tiles - t) }, (_, i) => t + i).filter((i) => !track.bare(i)), ribbons = (step: number, wide: number) => tiles.map((i) => ribbon(soil, base, i, step, wide, undefined, track.slabs && (i + 1) * ROWS * track.step > track.slabs.from && i * ROWS * track.step < track.slabs.to ? .06 : 0));
      const [mesh, rough] = [ribbons(25, 20), ribbons(ROWS, 40)].map((parts) => {
        const geo = mergeGeometries(parts), { list, inner } = sorted(geo);
        geo.setIndex(list);
        const m = this.dressed(geo, far, inner);
        m.receiveShadow = true;
        this.group.add(m);
        return m;
      });
      rough.visible = false;
      const spots: THREE.Vector3[] = [];
      for (let i = t; i < Math.min(t + GROUP, track.tiles); i += 4) for (const l of [-HALF, HALF]) { const [x, z] = track.world((i + .5) * ROWS * track.step, l); spots.push(new THREE.Vector3(x, base(x, z) + .5, z)); }
      this.plain.push({ mesh, rough, spots });
    }
    // Nothing wears the near look until somebody is there. A hidden piece has it, so that its shaders are built while loading (showEverything).
    const first = this.plain[0]?.mesh.geometry, sample = new THREE.BufferGeometry();
    if (first) {
      for (const [name, a] of Object.entries(first.attributes)) sample.setAttribute(name, a);
      sample.setIndex(first.index);
      const mesh = this.dressed(sample, this.material, 3);
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.group.add(mesh);
    }
    this.floor = new RoadFloor(soil, base, boulders);
    this.group.add(this.floor.group);
    soil.onTile.push((tile, replaced) => this.swap(tile, replaced));
  }

  /** `plain`: fewer triangles (the low tier). */
  setPlain(plain: boolean): void {
    this.ranges = plain ? PLAIN : RANGES;
    this.shown.fade.value.fromArray(plain ? PLAIN_FADE : FADE);
    this.floor.setPlain(plain);
  }

  private swap(tile: Tile | null, replaced: number): void {
    for (const mesh of this.chunks.get(replaced)?.levels ?? []) if (mesh) this.drop(mesh);
    this.chunks.delete(replaced);
    if (!tile) return;
    const { track } = this.soil, [x, z] = track.world((tile.tile + .5) * ROWS * track.step, 0);
    this.chunks.set(tile.tile, { x, y: this.base(x, z), z, levels: LEVELS.map(() => null) });
  }

  /** Of the plain ribbon only what no hill hides is drawn. Looks at so many parts. */
  private cull(eye: THREE.Vector3, many: number): void {
    if (this.looked.distanceToSquared(eye) > 2500) many = this.plain.length; // it was put somewhere else
    this.looked.copy(eye);
    for (let i = 0; i < Math.min(many, this.plain.length); i++) {
      const { mesh, rough, spots } = this.plain[this.next = (this.next + 1) % this.plain.length];
      const near = Math.sqrt(spots.reduce((d, p) => Math.min(d, p.distanceToSquared(eye)), Infinity)), seen = near < CLOSE || spots.some((p) => !hidden(this.base, eye, p.x, p.y, p.z));
      mesh.visible = seen && near < ROUGH;
      rough.visible = seen && near >= ROUGH;
    }
  }

  private drop(mesh: THREE.Mesh): void {
    mesh.geometry.setIndex(null); // shared with the other tiles
    mesh.geometry.dispose();
    this.group.remove(mesh);
  }

  /** A ribbon of which the first `inner` corners get by with the first, cheaper one of two materials. On the square the middle of a road runs out into the common ground too. */
  private dressed(geo: THREE.BufferGeometry, [lean, full]: THREE.Material[], inner: number): THREE.Mesh {
    if (!inner || this.soil.track.fade > 1) return new THREE.Mesh(geo, full);
    geo.addGroup(0, inner, 0);
    if (inner < geo.index!.count) geo.addGroup(inner, geo.index!.count - inner, 1);
    return new THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>(geo, [lean, full]) as unknown as THREE.Mesh;
  }

  private build(tile: number, c: Chunk, level: number): THREE.Mesh {
    const step = LEVELS[level], geo = ribbon(this.soil, this.base, tile, step, Math.min(step, 10), this.index[level]?.list), { list, inner } = this.index[level] ??= sorted(geo, true);
    geo.setIndex(list);
    const mesh = c.levels[level] = this.dressed(geo, this.material, dry(geo) ? inner : 0);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  /** While the rest of the world is loading: has the first tiles made in the background for who will stand at `at`. */
  expect(at: THREE.Vector3): void {
    const { soil } = this, { track } = soil, { tile: here, dist } = track.closest(at.x, at.z), first = track.closed ? here - BEHIND : 0;
    if (dist < NEAR) soil.follow(first, first + track.ring - 1, here + 2, 0);
  }

  /** Bring in the tiles around the camera and choose their levels, building at most one finer level per frame ahead of time. */
  update(eye: THREE.Vector3): void {
    const { soil } = this, { track } = soil, { tile: here, dist } = track.closest(eye.x, eye.z);
    let spare = 1; // one costly thing per frame
    let from = here, to = here; // the unbroken run of tiles around the camera
    if (dist > AWAY) soil.rest();
    if (dist < NEAR || (!track.closed && soil.driven)) {
      const first = track.closed ? here - BEHIND : 0, last = first + track.ring - 1;
      // many at first, then no more than the frame can bear. At a low frame rate the car covers more ground per frame:
      // what it is about to reach must not be missing, or the physics has to wait for it.
      const late = !soil.has(track.tile(here + 10));
      if (soil.follow(first, last, here + 4, track.closed && this.chunks.size < track.ring ? 5 : late ? 3 : 1)) spare = 0;
      if (dist < NEAR && soil.has(here)) {
        while (from > first && soil.has(track.tile(from - 1))) from--;
        to = here + 1;
        while (to <= last && soil.has(track.tile(to))) to++;
      }
    }
    const long = ROWS * track.step;
    if (this.ranges === PLAIN) {
      const most = Math.ceil(PLAIN_REACH / long);
      from = Math.max(from, here - most);
      to = Math.min(to, here + most + 1);
    }
    this.shown.middle.value = (from + to) / 2 * long;
    this.shown.half.value = (to - from) / 2 * long;
    for (const [tile, c] of this.chunks) {
      const visible = !track.bare(tile) && (track.closed ? ((tile - from) % track.tiles + track.tiles) % track.tiles : tile - from) < to - from && tile - from >= (track.closed ? -Infinity : 0);
      const d = Math.sqrt((c.x - eye.x) ** 2 + (c.y - eye.y) ** 2 + (c.z - eye.z) ** 2), level = d < this.ranges[0] ? 0 : d < this.ranges[1] ? 1 : 2;
      if (visible && !c.levels[level]) this.build(tile, c, level);
      for (let i = 0; i < this.ranges.length; i++) {
        const range = this.ranges[i], mesh = c.levels[i];
        if (!mesh && spare && visible && d < range + AHEAD) {
          this.build(tile, c, i);
          spare--;
        } else if (mesh && d > FORGET) {
          this.drop(mesh);
          c.levels[i] = null;
        }
      }
      for (let i = 0; i < c.levels.length; i++) { const m = c.levels[i]; if (m) m.visible = visible && i === level; }
    }
    this.floor.update(eye, plantReach.value as number, spare);
    this.cull(eye, 3);
  }
}

/** Whether no river runs over this. */
function dry(geo: THREE.BufferGeometry): boolean {
  const spot = geo.attributes.aSpot;
  for (let i = 0; i < spot.count; i++) if (spot.getW(i) < 0) return false;
  return true;
}

/** The triangles of a ribbon with those first where neither the plain ground nor a river bed can show. `any`: the river is somebody else's business. */
export function sorted(geo: THREE.BufferGeometry, any = false): { list: THREE.BufferAttribute; inner: number } {
  const { aWay: way, aSpot: spot } = geo.attributes, from = geo.index!.array, inner: number[] = [], rest: number[] = [];
  for (let t = 0; t < from.length; t += 3) {
    let inside = true;
    for (let k = t; k < t + 3; k++) if (Math.abs(way.getY(from[k])) > INNER || (!any && spot.getW(from[k]) < 0)) inside = false;
    (inside ? inner : rest).push(from[t], from[t + 1], from[t + 2]);
  }
  return { list: new THREE.BufferAttribute((from as Uint16Array).slice(), 1).copyArray([...inner, ...rest]), inner: inner.length };
}

/** One tile of plain road surface; the vertex shader adds the soil. Skirts close the seams between levels. */
export function ribbon({ track, puddles }: Soil, base: Height, tile: number, step: number, wide: number, index?: THREE.BufferAttribute, sunk = 0): THREE.BufferGeometry {
  const nl = Math.round(NL / wide), ns = ROWS / step | 0, rows = ns + (ROWS % step ? 2 : 1);
  const n = nl + 1, count = n * (rows + 2), first = tile * ROWS, slot = tile % track.ring * ROWS, all = track.ring * ROWS;
  const position = new Float32Array(3 * count), up = new Float32Array(3 * count), along = new Float32Array(3 * count), spot = new Float32Array(4 * count), way = new Float32Array(3 * count), uv = new Float32Array(2 * count);
  // the slope of the plain road changes slowly: every half metre is enough
  const SLOPE = .5, lots = Math.round(2 * HALF / SLOPE) + 1, slopes = new Float32Array(2 * lots);
  let k = 0;
  const add = (j: number, low: number, rim: number) => {
    const row = Math.min(j * step, ROWS), s = (first + row) * track.step, f = track.frame(s), e = .5, earth = track.earth(s) - track.wet(s);
    for (let q = 0; q < lots; q++) {
      const l = q * SLOPE - HALF, x = f.x - f.tz * l, z = f.z + f.tx * l;
      slopes[2 * q] = (base(x + e, z) - base(x - e, z)) / (2 * e);
      slopes[2 * q + 1] = (base(x, z + e) - base(x, z - e)) / (2 * e);
    }
    for (let i = 0; i <= nl; i++, k++) {
      const l = i * wide * CELL - HALF, x = f.x - f.tz * l, z = f.z + f.tx * l, edge = track.rim(s, l);
      // plain assignments: this runs while driving, and an array for every vertex would be thrown away again
      const k2 = 2 * k, k3 = 3 * k, k4 = 4 * k;
      position[k3] = x; position[k3 + 1] = base(x, z); position[k3 + 2] = z;
      uv[k2] = (l + HALF) / (2 * HALF); uv[k2 + 1] = (slot + row) / all;
      const q = Math.min((l + HALF) / SLOPE, lots - 1.001), a = Math.floor(q), t = q - a;
      const dx = slopes[2 * a] * (1 - t) + slopes[2 * a + 2] * t, dz = slopes[2 * a + 1] * (1 - t) + slopes[2 * a + 3] * t, m = Math.sqrt(dx * dx + 1 + dz * dz);
      up[k3] = -dx / m; up[k3 + 1] = 1 / m; up[k3 + 2] = -dz / m;
      along[k3] = f.tx; along[k3 + 1] = puddles.at(s, l); along[k3 + 2] = f.tz;
      // where a fork goes on into its own map the soil keeps its look up to the rim
      spot[k4] = i === 0 || i === nl ? rim : low; spot[k4 + 1] = Math.min(Math.abs(l), 5.5 + 2 * Math.max(0, edge)); spot[k4 + 2] = track.margin(s, l); spot[k4 + 3] = earth;
      way[k3] = s; way[k3 + 1] = l; way[k3 + 2] = track.verge(s, l);
    }
  };
  // the rim dives under the terrain
  for (let j = 0; j < rows; j++) add(j, sunk, .1);
  add(0, .12, .12);
  add(rows - 1, .12, .12);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(up, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('aAlong', new THREE.BufferAttribute(along, 3));
  geo.setAttribute('aSpot', new THREE.BufferAttribute(spot, 4));
  geo.setAttribute('aWay', new THREE.BufferAttribute(way, 3));
  if (!index) {
    const list: number[] = [];
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < nl; i++) {
      const v = i + j * n;
      list.push(v, v + 1, v + n, v + 1, v + n + 1, v + n);
    }
    for (const [row, skirt] of [[0, rows], [rows - 1, rows + 1]]) for (let i = 0; i < nl; i++) {
      const a = i + row * n, b = a + 1, c = i + skirt * n, d = c + 1;
      if (row) list.push(a, b, c, b, d, c);
      else list.push(a, c, b, b, c, d);
    }
    index = new THREE.Uint16BufferAttribute(list, 1);
  }
  geo.setIndex(index);
  geo.computeBoundingSphere();
  return geo;
}
