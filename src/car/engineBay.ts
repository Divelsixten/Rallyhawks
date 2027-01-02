// The engine, once the bonnet no longer hides it: it rocks on its mounts when the driver steps on it or changes gear, and
// shakes with its firing. The model has no belt drive of its own at the open end of the block, so one is added there.
// While the bonnet is shut the engine is part of the body's mesh and nothing here runs.
import * as THREE from 'three/webgpu';
import { attribute } from 'three/tsl';
import { Cutout } from './cutout';
import { piecesWithin } from './panels';
import { onShape } from './shape';

/** The pieces that hang on the mounts (the car's coordinates, m); the brake fluid between them is screwed to the bulkhead. */
let BLOCK: number[], FLUID: number[];
/** It turns about the crankshaft, which lies across the car. */
const MOUNT = new THREE.Vector3();
/** Most it leans under full power (rad), the springs of its mounts (rad/s) and their damping. */
const LEAN = .026, STIFF = 34, DAMP = .22;
/** The belt drive: middle ahead and up, radius, and turns per turn of the crank. */
let WHEELS: [number, number, number, number][], PLANE = 0, WIDE = 0;
onShape(({ engine: { from, to, scale } }) => {
  const at = (v: number, k: number) => (v - from[k % 3]) * scale + to[k % 3];
  BLOCK = [1.02, .28, -.45, 1.63, .9, .42].map(at);
  FLUID = [1.05, .6, -.37, 1.24, .83, -.15].map(at);
  MOUNT.fromArray([1.45, .46, 0].map(at));
  WHEELS = ([[1.5, .455, .062, 1], [1.487, .665, .05, 1.24], [1.606, .585, .031, 2]] as const).map(([x, y, r, turns]) => [at(x, 0), at(y, 1), r * scale, turns]);
  PLANE = at(.368, 2);
  WIDE = .018 * scale;
});

export class EngineBay {
  private readonly group = new THREE.Group();
  private readonly cutout: Cutout | null = null;
  private readonly from: THREE.Mesh | null = null;
  private readonly block: THREE.Mesh | null = null;
  private readonly wheels: THREE.Mesh[] = [];
  private on = false;
  private lean = 0;
  private speed = 0;
  private time = 0;

  /** `open`: is the bonnet off or up? Build it like Panels, with the car at rest. */
  constructor(root: THREE.Object3D, body: THREE.Object3D, private readonly open: () => boolean) {
    const from = (body.children as THREE.Mesh[]).find((m) => m.isMesh && (m.material as THREE.Material).name === 'engine');
    this.group.name = 'engine-bay';
    this.group.visible = false;
    this.group.position.copy(MOUNT);
    body.add(this.group);
    if (!from) return;
    root.updateMatrixWorld(true);
    const m = root.matrixWorld.clone().invert().multiply(from.matrixWorld), p = from.geometry.attributes.position, at = new Float32Array(p.count * 3), v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(m).toArray(at, 3 * i);
    const cutout = Cutout.of(from.geometry), ours = piecesWithin(cutout.whole, at, BLOCK), not = piecesWithin(cutout.whole, at, FLUID);
    cutout.mark('engine', (_a, _b, _c, t) => !!ours[t] && !not[t]);
    const g = new THREE.BufferGeometry();
    for (const [k, a] of Object.entries(from.geometry.attributes)) g.setAttribute(k, a);
    g.setIndex(new THREE.BufferAttribute(cutout.take('engine'), 1));
    g.boundingSphere = from.geometry.boundingSphere?.clone() ?? null;
    const mesh = new THREE.Mesh(g, from.material);
    mesh.name = 'engine-block';
    mesh.castShadow = from.castShadow;
    mesh.receiveShadow = from.receiveShadow;
    mesh.layers.mask = from.layers.mask;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.makeTranslation(-MOUNT.x, -MOUNT.y, -MOUNT.z).multiply(m);
    this.group.add(mesh, ...this.drive());
    this.cutout = cutout;
    this.from = from;
    this.block = mesh;
  }

  /** Three wheels and the belt round them, in one plane beside the block. */
  private drive(): THREE.Mesh[] {
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: .5, metalness: .55, side: THREE.DoubleSide });
    mat.name = 'belt-drive';
    mat.colorNode = attribute('color', 'vec3');
    const out: THREE.Mesh[] = [], make = (g: THREE.BufferGeometry, name: string) => {
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = name;
      mesh.receiveShadow = true;
      out.push(mesh);
      return mesh;
    };
    for (const [x, y, r] of WHEELS) {
      const mesh = make(wheel(r), 'pulley');
      mesh.position.set(x - MOUNT.x, y - MOUNT.y, PLANE - MOUNT.z);
      this.wheels.push(mesh);
    }
    make(belt(), 'belt');
    return out;
  }

  /** Once per frame. `load` 0..1: how hard it pulls; 0 while the clutch is open. */
  update(rpm: number, load: number, dt: number): void {
    const open = this.open() && !!this.block;
    if (open !== this.on) {
      this.on = this.group.visible = open;
      this.cutout?.hide('engine', open);
      if (open) for (const [k, a] of Object.entries(this.from!.geometry.attributes)) this.block!.geometry.setAttribute(k, a);
      this.lean = this.speed = 0;
    }
    if (!open || !(dt > 0)) return;
    dt = Math.min(dt, .05);
    this.time = (this.time + dt) % 1000;
    // a weight on soft springs: it overshoots when the pull comes or goes
    for (let i = 0; i < 4; i++) {
      this.speed += (STIFF * STIFF * (LEAN * Math.min(Math.max(load, 0), 1) - this.lean) - 2 * DAMP * STIFF * this.speed) * dt / 4;
      this.lean += this.speed * dt / 4;
    }
    // coarse at idle, a fine tremble higher up
    const t = this.time, rough = 1 / (1 + (Math.max(rpm, 300) / 1900) ** 2), shake = .0045 * rough + .0011, { group: g } = this;
    g.rotation.z = this.lean + shake * (Math.sin(t * 69) + .6 * Math.sin(t * 107 + 1));
    g.position.set(MOUNT.x + .25 * shake * Math.sin(t * 83), MOUNT.y + .35 * shake * Math.sin(t * 97 + 2), MOUNT.z);
    // true speed would stand still or run backwards from picture to picture
    const crank = Math.max(0, rpm) * Math.PI / 30;
    this.wheels.forEach((w, i) => { const s = crank * WHEELS[i][3]; w.rotation.z = (w.rotation.z - 42 * (1 - Math.exp(-s / 160)) * dt) % (2 * Math.PI); });
  }
}

type Rgb = readonly [number, number, number];
const STEEL: Rgb = [.34, .34, .35], DARK: Rgb = [.05, .05, .052], RUBBER: Rgb = [.022, .022, .023];

function build(add: (quad: (a: number[], b: number[], c: number[], d: number[], n: number[][], tone: Rgb) => void) => void): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], index: number[] = [];
  add((a, b, c, d, n, tone) => {
    const k = pos.length / 3;
    pos.push(...a, ...b, ...c, ...d);
    for (let i = 0; i < 4; i++) { nor.push(...n[i % n.length]); col.push(...tone); }
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  });
  const g = new THREE.BufferGeometry();
  for (const [k, l] of [['position', pos], ['normal', nor], ['color', col]] as const) g.setAttribute(k, new THREE.Float32BufferAttribute(l, 3));
  g.setIndex(index);
  return g;
}

/** A pressed steel wheel: rim, hub, and three windows through which one sees it turn. */
function wheel(r: number): THREE.BufferGeometry {
  const N = 24, w = WIDE / 2;
  return build((quad) => {
    for (let i = 0; i < N; i++) {
      const a = i / N * 2 * Math.PI, b = (i + 1) / N * 2 * Math.PI, at = (q: number, t: number, z: number) => [Math.cos(t) * q, Math.sin(t) * q, z], out = (t: number, s = 1) => [Math.cos(t) * s, Math.sin(t) * s, 0], face = [[0, 0, 1]];
      quad(at(r, a, -w), at(r, b, -w), at(r, b, w), at(r, a, w), [out(a), out(b), out(b), out(a)], STEEL);
      quad(at(r, a, w), at(r, b, w), at(r * .84, b, w), at(r * .84, a, w), face, STEEL);
      quad(at(r * .84, a, w), at(r * .84, b, w), at(r * .84, b, -w * .2), at(r * .84, a, -w * .2), [out(a, -1), out(b, -1), out(b, -1), out(a, -1)], STEEL);
      quad(at(r * .84, a, -w * .2), at(r * .84, b, -w * .2), at(r * .34, b, -w * .2), at(r * .34, a, -w * .2), face, i % 8 < 5 ? DARK : STEEL);
      quad(at(r * .34, a, -w * .2), at(r * .34, b, -w * .2), at(r * .3, b, w * 1.3), at(r * .3, a, w * 1.3), [out(a), out(b), out(b), out(a)], STEEL);
      quad(at(r * .3, a, w * 1.3), at(r * .3, b, w * 1.3), [0, 0, w * 1.3], [0, 0, w * 1.3], face, STEEL);
    }
    // the shaft it sits on reaches into the block
    for (let i = 0; i < 8; i++) { const a = i / 8 * 2 * Math.PI, b = (i + 1) / 8 * 2 * Math.PI, q = r * .3, e = (t: number, z: number) => [Math.cos(t) * q, Math.sin(t) * q, z]; quad(e(a, -.06), e(b, -.06), e(b, 0), e(a, 0), [[Math.cos(a), Math.sin(a), 0], [Math.cos(b), Math.sin(b), 0], [Math.cos(b), Math.sin(b), 0], [Math.cos(a), Math.sin(a), 0]], DARK); }
  });
}

/** The belt: the line stretched round all three wheels. */
function belt(): THREE.BufferGeometry {
  const points: [number, number][] = WHEELS.flatMap(([x, y, r]) => Array.from({ length: 32 }, (_, i): [number, number] => [x + (r + .001) * Math.cos(i / 16 * Math.PI), y + (r + .001) * Math.sin(i / 16 * Math.PI)])).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: [number, number][]) => { const h: [number, number][] = []; for (const p of list) { while (h.length > 1) { const [a, b] = h.slice(-2); if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break; h.pop(); } h.push(p); } h.pop(); return h; };
  const line = [...half(points), ...half([...points].reverse())], w = WIDE * .36, thick = .006;
  return build((quad) => line.forEach((p, i) => {
    const q = line[(i + 1) % line.length], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1, n = [dy / l, -dx / l, 0];
    const at = ([x, y]: [number, number], up: number, z: number) => [x + n[0] * up - MOUNT.x, y + n[1] * up - MOUNT.y, PLANE + z - MOUNT.z];
    quad(at(p, thick, -w), at(q, thick, -w), at(q, thick, w), at(p, thick, w), [n], RUBBER);
    quad(at(p, thick, w), at(q, thick, w), at(q, 0, w), at(p, 0, w), [[0, 0, 1]], RUBBER);
    quad(at(p, 0, -w), at(q, 0, -w), at(q, thick, -w), at(p, thick, -w), [[0, 0, -1]], RUBBER);
  }));
}
