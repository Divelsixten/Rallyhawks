// The gear lever, the handbrake and the pedals, each cut out of the cabin as a piece of its own, so that they move when the
// driver works them. They keep sharing the corners of the mesh they come from, so dents and dirt reach them as before.
import * as THREE from 'three/webgpu';
import { Cutout } from './cutout';
import { SHAPE, type Lever } from './shape';

export const LEVERS = ['gear', 'handbrake', 'gas', 'brake', 'clutch'] as const;
export type LeverName = (typeof LEVERS)[number];
/** How far each is moved (rad about its pivot, + = its top towards the driver). */
export type Throws = Record<LeverName, number>;
export const atRest = (): Throws => ({ gear: 0, handbrake: 0, gas: 0, brake: 0, clutch: 0 });

/** Which connected piece each corner belongs to; corners in the same place count as one. */
function pieces(at: Float32Array, whole: Uint32Array): Int32Array {
  const n = at.length / 3, up = Int32Array.from({ length: n }, (_, i) => i), seen = new Map<string, number>();
  const top = (i: number) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(at[3 * i] * 2000)},${Math.round(at[3 * i + 1] * 2000)},${Math.round(at[3 * i + 2] * 2000)}`, same = seen.get(key);
    if (same === undefined) seen.set(key, i); else up[top(i)] = top(same);
  }
  for (let t = 0; t < whole.length; t += 3) { const a = top(whole[t]); up[top(whole[t + 1])] = a; up[top(whole[t + 2])] = a; }
  return up.map((_, i) => top(i));
}

export class Levers {
  readonly root = new THREE.Group();
  private readonly of = new Map<LeverName, THREE.Group>();

  /** `meshes`: the cabin, still where the car's own coordinates hold. */
  constructor(meshes: readonly THREE.Mesh[]) {
    this.root.name = 'levers';
    const p = new THREE.Vector3();
    for (const mesh of meshes) {
      const mine = LEVERS.filter((n) => SHAPE.controls[n].parts.test((mesh.material as THREE.Material).name)), g = mesh.geometry;
      if (!mine.length) continue;
      const cut = Cutout.of(g), from = g.attributes.position, at = new Float32Array(3 * from.count);
      for (let i = 0; i < from.count; i++) p.fromBufferAttribute(from, i).applyMatrix4(mesh.matrixWorld).toArray(at, 3 * i);
      const piece = pieces(at, cut.whole), box = new Map<number, THREE.Box3>();
      piece.forEach((k, i) => { let b = box.get(k); if (!b) box.set(k, (b = new THREE.Box3())); b.expandByPoint(p.fromArray(at, 3 * i)); });
      for (const name of mine) {
        const l: Lever = SHAPE.controls[name], [x0, y0, z0, x1, y1, z1] = l.box, room = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1)), its = new Set<number>();
        for (const [k, b] of box) if (room.containsPoint(b.getCenter(p)) && b.getSize(p).length() < .5) its.add(k);
        const index = cut.mark(name, (a) => its.has(piece[a])).take(name);
        if (!index.length) continue;
        cut.hide(name, true);
        const own = new THREE.BufferGeometry();
        for (const [n, a] of Object.entries(g.attributes)) own.setAttribute(n, a);
        own.setIndex(new THREE.BufferAttribute(index, 1));
        const part = new THREE.Mesh(own, mesh.material), turn = this.of.get(name) ?? new THREE.Group();
        part.name = name;
        part.matrixAutoUpdate = false;
        part.matrix.makeTranslation(-l.pivot[0], -l.pivot[1], -l.pivot[2]).multiply(mesh.matrixWorld);
        part.castShadow = mesh.castShadow;
        part.receiveShadow = mesh.receiveShadow;
        part.layers.mask = mesh.layers.mask;
        part.frustumCulled = false; // its corners are those of the whole cabin
        turn.position.set(...l.pivot);
        turn.add(part);
        this.of.set(name, turn);
        this.root.add(turn);
      }
    }
  }

  /** Those that were found in the model. */
  get found(): LeverName[] { return [...this.of.keys()]; }

  move(t: Throws): void { for (const [name, turn] of this.of) turn.rotation.z = t[name]; }
}
