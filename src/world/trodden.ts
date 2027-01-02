// Grass that was run over. Wheels lay it flat the way they roll, the floor of the car only brushes it, and a spinning wheel
// tears it out. The map covers a square around the car and wraps round; what leaves it is kept and is there on the next lap.
import * as THREE from 'three/webgpu';
import { float, texture, vec4 } from 'three/tsl';
import { uniform } from '../look/shared';
import { textureWriter } from '../look/textureWriter';

type V2 = THREE.Node<'vec2'>;
type V4 = THREE.Node<'vec4'>;
type N = THREE.Node<'float'>;

/** Side of a cell (m), cells per side of a piece, pieces per side of the map. */
const CELL = .14, PIECE = 32, PIECES = 12, SIDE = PIECE * PIECES;
/** Seconds until flat grass has lost 1/255 of its bend: after a lap it still lies. */
const RISE = 1.2;
/** Half width of a tyre's track and of the floor between the wheels (m), and how far that brushes the grass down. */
const TYRE = .22, FLOOR = .62, BRUSHED = .3;
/** A wheel that is further away than this from where it was has been put there (m). */
const JUMP = 4;
/** Slip (m/s) from which a wheel tears grass out, and at which nothing is left. */
const TEARS = 2.5, BARE = 9;
/** Most pieces that are remembered (4 kB each). */
const MOST = 1500;

/** r pressed down 0..1, g and b which way (x, z), a torn out 0..1. */
interface Piece { texels: Uint8Array<ArrayBuffer>; i: number; j: number; aged: number }

const key = (i: number, j: number) => (i + 4096) * 8192 + j + 4096;
const mod = (a: number, n: number) => ((a % n) + n) % n;
const sat = (x: number) => Math.min(1, Math.max(0, x));

const SPAN = SIDE * CELL;
const blank = (data: Uint8Array<ArrayBuffer>) => { for (let k = 0; k < data.length; k += 4) { data[k] = data[k + 3] = 0; data[k + 1] = data[k + 2] = 128; } return data; };
const EMPTY = blank(new Uint8Array(4 * PIECE * PIECE));

const map = new THREE.DataTexture(blank(new Uint8Array(4 * SIDE * SIDE)), SIDE, SIDE, THREE.RGBAFormat);
map.wrapS = map.wrapT = THREE.RepeatWrapping;
map.magFilter = map.minFilter = THREE.LinearFilter;
map.needsUpdate = true;
/** Middle of the map in the world. */
const middle = uniform(new THREE.Vector2());

/** r: pressed down, 1 = flat; g, b: which way; a: torn out. */
export function troddenAt(xz: V2): V4 {
  const s = texture(map, xz.div(SPAN)).level(float(0)) as unknown as V4, off = xz.sub(middle).abs(), far = off.x.max(off.y);
  const here = far.lessThan(SPAN / 2 - PIECE * CELL / 2).select(1, 0) as unknown as N;
  return s.sub(vec4(0, 128 / 255, 128 / 255, 0)).mul(vec4(1, 2, 2, 1)).mul(here) as unknown as V4;
}

export class Trodden {
  /** Everything that was ever run over, by its place. */
  readonly pieces = new Map<number, Piece>();
  private readonly shown = new Int32Array(PIECES * PIECES).fill(-1);
  private readonly dirty = new Set<number>();
  private readonly last = new Map<number, { x: number; z: number }>();
  private now = 0;
  private ci = NaN;
  private cj = NaN;
  private turn = 0;

  /** `grows`: is there grass at this place? */
  constructor(private readonly grows: (x: number, z: number) => boolean) {}

  /** Once per frame: the map follows the car, and grass rises again. */
  step(dt: number, x: number, z: number): void {
    this.now += dt;
    const ci = Math.round(x / (PIECE * CELL)), cj = Math.round(z / (PIECE * CELL));
    if (ci !== this.ci || cj !== this.cj) {
      this.ci = ci;
      this.cj = cj;
      middle.value.set(ci * PIECE * CELL, cj * PIECE * CELL);
      for (let j = cj - PIECES / 2; j < cj + PIECES / 2; j++) for (let i = ci - PIECES / 2; i < ci + PIECES / 2; i++) {
        const slot = mod(i, PIECES) + mod(j, PIECES) * PIECES, k = key(i, j);
        if (this.shown[slot] === k) continue;
        // empty stays empty
        if (this.pieces.has(k) || this.pieces.has(this.shown[slot])) this.dirty.add(slot);
        this.shown[slot] = k;
      }
    }
    // a few pieces at a time
    for (let n = 0; n < 6; n++) {
      const slot = this.turn = (this.turn + 1) % this.shown.length, piece = this.pieces.get(this.shown[slot]);
      if (piece && this.age(piece)) this.dirty.add(slot);
    }
  }

  private age(p: Piece): boolean {
    const steps = Math.floor((this.now - p.aged) / RISE), { texels } = p;
    if (steps < 2) return false;
    p.aged += steps * RISE;
    for (let k = 0; k < texels.length; k += 4) if (texels[k]) texels[k] = Math.max(0, texels[k] - steps);
    return true;
  }

  /** Wheel `id` now stands here; `slip`: how much faster or slower it turns than it rolls (m/s). In the air: `lift`. */
  wheel(id: number, x: number, z: number, slip = 0): void { this.roll(id, x, z, TYRE, 1, sat((Math.abs(slip) - TEARS) / (BARE - TEARS))); }

  /** The floor of car `id`. */
  floor(id: number, x: number, z: number): void { this.roll(-1 - id, x, z, FLOOR, BRUSHED, 0); }

  lift(id: number): void { this.last.delete(id); }

  private roll(id: number, x: number, z: number, half: number, press: number, tear: number): void {
    const from = this.last.get(id), way = from ? Math.hypot(x - from.x, z - from.z) : 0;
    if (!Number.isFinite(x + z)) { this.last.delete(id); return; }
    if (from && way < .05 && !tear) return;
    if (from && way < JUMP && way > 0 && (this.grows(x, z) || this.grows(from.x, from.z))) this.press(from.x, from.z, x, z, half, press, tear * Math.min(1, .2 + way));
    if (from) { from.x = x; from.z = z; } else this.last.set(id, { x, z });
  }

  /** Lay the grass down along a way, `half` metres to both sides. */
  press(ax: number, az: number, bx: number, bz: number, half: number, press: number, tear: number): void {
    const dx = bx - ax, dz = bz - az, way = Math.hypot(dx, dz), ux = dx / way, uz = dz / way, reach = half + CELL;
    const i0 = Math.floor((Math.min(ax, bx) - reach) / CELL), i1 = Math.floor((Math.max(ax, bx) + reach) / CELL);
    const j0 = Math.floor((Math.min(az, bz) - reach) / CELL), j1 = Math.floor((Math.max(az, bz) + reach) / CELL);
    for (let pj = Math.floor(j0 / PIECE); pj <= Math.floor(j1 / PIECE); pj++) for (let pi = Math.floor(i0 / PIECE); pi <= Math.floor(i1 / PIECE); pi++) {
      let piece: Piece | undefined;
      for (let j = Math.max(j0, pj * PIECE); j <= Math.min(j1, pj * PIECE + PIECE - 1); j++) for (let i = Math.max(i0, pi * PIECE); i <= Math.min(i1, pi * PIECE + PIECE - 1); i++) {
        const x = (i + .5) * CELL - ax, z = (j + .5) * CELL - az, along = Math.min(way, Math.max(0, x * ux + z * uz)), off = Math.hypot(x - along * ux, z - along * uz);
        const share = sat((half + CELL - off) / CELL);
        if (!share) continue;
        const { texels } = piece ??= this.piece(pi, pj), k = 4 * (i - pi * PIECE + (j - pj * PIECE) * PIECE), down = press * share;
        // grass that already lies flatter keeps its way
        const turns = sat(1.3 * down - .5 * texels[k] / 255 * (1 - down));
        texels[k] = Math.max(texels[k], Math.round(255 * down));
        texels[k + 1] += Math.round((128 + 127 * ux - texels[k + 1]) * turns);
        texels[k + 2] += Math.round((128 + 127 * uz - texels[k + 2]) * turns);
        texels[k + 3] = Math.min(255, texels[k + 3] + Math.round(255 * tear * share));
      }
      if (piece) {
        const slot = mod(pi, PIECES) + mod(pj, PIECES) * PIECES;
        if (this.shown[slot] === key(pi, pj)) this.dirty.add(slot);
      }
    }
  }

  private piece(i: number, j: number): Piece {
    const k = key(i, j);
    let p = this.pieces.get(k);
    if (!p) {
      if (this.pieces.size >= MOST) for (const [old] of this.pieces) if (!this.shown.includes(old)) { this.pieces.delete(old); break; }
      this.pieces.set(k, p = { texels: EMPTY.slice(), i, j, aged: this.now });
    } else this.age(p);
    return p;
  }

  /** How flat the grass lies at a place, 0..1. */
  flat(x: number, z: number): number {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), p = this.pieces.get(key(Math.floor(i / PIECE), Math.floor(j / PIECE)));
    return p ? p.texels[4 * (mod(i, PIECE) + mod(j, PIECE) * PIECE)] / 255 : 0;
  }

  /** Send what changed. */
  upload(renderer: THREE.Renderer): void {
    if (!this.dirty.size) return;
    const write = textureWriter<Uint8Array>(renderer, map);
    for (const slot of this.dirty) write(this.pieces.get(this.shown[slot])?.texels ?? EMPTY, slot % PIECES * PIECE, Math.floor(slot / PIECES) * PIECE, PIECE, PIECE);
    this.dirty.clear();
  }
}
