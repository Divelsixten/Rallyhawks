// What stands far from every road is solid too, but only while the car is close: thousands of trees and rocks that nobody
// drives into would cost the physics time in every step.
import type RAPIER from '@dimforge/rapier3d-compat';
import type { Vehicle } from '../sim/vehicle';
import type { Tree } from './forest';
import type { Stone } from './stones';
import { TREES } from './trees';

const CELL = 16, NEAR = 36, FAR = 52, AGAIN = 6;

interface Item { x: number; z: number; make: () => RAPIER.Collider; drop?: () => void; now: RAPIER.Collider | null }

/** Corners of a rough ball: a stone's solid shape, stretched to its size. */
const CORNERS: [number, number, number][] = [];
for (const y of [-.82, -.3, .3, .82]) for (let i = 0; i < 6; i++) {
  const a = (i + (y > 0 ? .5 : 0)) * Math.PI / 3, r = Math.sqrt(1 - y * y);
  CORNERS.push([Math.cos(a) * r, y, Math.sin(a) * r]);
}
/** Cracks and broken faces lie inside the ball that the size of a stone describes. */
const FILLS = .82;

export function rock(rapier: typeof RAPIER, { x, y, z, size: [a, b, c], turn }: Pick<Stone, 'x' | 'y' | 'z' | 'size' | 'turn'>): RAPIER.ColliderDesc {
  const hull = rapier.ColliderDesc.convexHull(new Float32Array(CORNERS.flatMap(([p, q, r]) => [p * a * FILLS, q * b * FILLS, r * c * FILLS])));
  return (hull ?? rapier.ColliderDesc.ball(Math.min(a, b, c) * .72)).setTranslation(x, y, z).setRotation(turn);
}

export class Nearby {
  private readonly cells = new Map<number, Item[]>();
  private readonly live = new Set<Item>();
  private x = Infinity;
  private z = 0;

  constructor(private readonly rapier: typeof RAPIER, private readonly world: RAPIER.World) {}

  private key(x: number, z: number): number { return Math.floor(x / CELL) + 512 + 4096 * (Math.floor(z / CELL) + 512); }

  add(x: number, z: number, desc: () => RAPIER.ColliderDesc, made?: (c: RAPIER.Collider) => void, drop?: () => void): void {
    const item: Item = { x, z, drop, now: null, make: () => { const c = this.world.createCollider(desc()); made?.(c); return c; } }, k = this.key(x, z), list = this.cells.get(k);
    if (list) list.push(item); else this.cells.set(k, [item]);
  }

  tree(t: Tree): void {
    this.add(t.x, t.z, () => this.rapier.ColliderDesc.cylinder(2, Math.max(.1, TREES[t.variant].trunk * t.scale)).setTranslation(t.x, t.y + 1.92, t.z), (c) => {
      t.solid = c;
      if (t.fall) c.setEnabled(false);
    }, () => { t.solid = undefined; });
  }

  stone(s: Stone): void { this.add(s.x, s.z, () => rock(this.rapier, s)); }

  /** Before the physics step. */
  update(car: Pick<Vehicle, 'position'>): void {
    const { x, z } = car.position;
    if (!Number.isFinite(x + z) || (x - this.x) ** 2 + (z - this.z) ** 2 < AGAIN * AGAIN) return;
    this.x = x;
    this.z = z;
    for (const it of this.live) if ((it.x - x) ** 2 + (it.z - z) ** 2 > FAR * FAR) {
      this.world.removeCollider(it.now!, false);
      it.now = null;
      it.drop?.();
      this.live.delete(it);
    }
    for (let u = x - NEAR; u < x + NEAR + CELL; u += CELL) for (let v = z - NEAR; v < z + NEAR + CELL; v += CELL) for (const it of this.cells.get(this.key(u, v)) ?? []) {
      if (it.now || (it.x - x) ** 2 + (it.z - z) ** 2 > NEAR * NEAR) continue;
      it.now = it.make();
      this.live.add(it);
    }
  }

  get count(): number { return this.live.size; }
}
