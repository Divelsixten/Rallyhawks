// What lies and stands under the trees of the deep forest (grove.ts): roots, stumps, a fallen trunk, mossy rocks, dry branches.
// Each is a scan in two levels of detail with the same pictures, so that the change between them does not show.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { attribute, interleavedGradientNoise, length, mix, normalMap, normalWorldGeometry, positionWorld, screenCoordinate, smoothstep, texture, uv, varying, vec2, vec3 } from 'three/tsl';
import type { PlantQuality } from '../look/quality';
import { uniform } from '../look/shared';
import { U } from '../look/uniforms';
import { keepOutside } from '../look/carSpace';
import type { PathIndex, Station } from './course';
import type { Tree } from './forest';
import { TREES } from './trees';
import type { Grove } from './grove';
import { rock } from './nearby';
import { mulberry32 } from './relief';
import { bedded } from './stones';
import { loadWoods, needles, type WoodsArt } from './woodsArt';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V4 = THREE.Node<'vec4'>;
type Height = (x: number, z: number) => number;

const KINDS = ['trunk', 'stumpA', 'stumpB', 'rootsA', 'rootsB', 'rockA', 'rockB', 'rockC', 'rockD', 'branches'] as const;
export type WoodKind = typeof KINDS[number];
export interface Lying { kind: WoodKind; x: number; y: number; z: number; turn: THREE.Quaternion; scale: number; solid: boolean }

/** How far it is drawn at all, and up to where with all its triangles (m, at full quality). */
const REACH = 95, CLOSE = 24;

/** Stations of road that the numbers below are meant for: 300 m. */
const PER = 75;

/** What lies where, the same for every player. */
export function strew(height: Height, grove: Grove, roads: PathIndex[], stretch: Station[], trees: readonly Tree[]): Lying[] {
  const r = mulberry32(7717), out: Lying[] = [], up = new THREE.Vector3(0, 1, 0);
  const gap = (x: number, z: number) => Math.min(...roads.map((q) => { const n = q.nearest(x, z); return n.dist - n.half; }));
  const near = (x: number, z: number, d: number, list: readonly { x: number; z: number }[]) => list.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < d * d);
  const inside = trees.filter((t) => grove(t.x, t.z) > .35 && TREES[t.variant].tall * t.scale > 4), tall = inside.filter((t) => TREES[t.variant].tall * t.scale > 9);
  const put = (kind: WoodKind, x: number, z: number, scale: number, sink: number, flat: number, solid: boolean) => {
    const turn = bedded(new THREE.Quaternion().setFromAxisAngle(up, r() * 6.283), flat, x, z, height);
    out.push({ kind, x, y: height(x, z) - sink * scale, z, turn, scale, solid });
  };
  // the roots of old trees, washed bare
  for (const t of tall) {
    const pick = r(), a = r() * 6.283, s = 1.15 + r() * .75, x = t.x + Math.cos(a) * .55, z = t.z + Math.sin(a) * .55;
    if (pick < .5 && gap(x, z) > 1.9) put(pick < .25 ? 'rootsA' : 'rootsB', x, z, s, .028, s, false);
  }
  const scatter = (n: number, from: number, to: number, place: (x: number, z: number, free: number, pick: number) => void) => {
    for (let i = 0; i < n * stretch.length / PER; i++) {
      const s = stretch[Math.floor(r() * stretch.length)], side = r() < .5 ? -1 : 1, far = s.half + from + r() ** 1.4 * (to - from), pick = r(), x = s.x - s.tz * far * side, z = s.z + s.tx * far * side, free = gap(x, z);
      if (free > from && grove(x, z) > .2) place(x, z, free, pick);
    }
  };
  scatter(90, 3, 34, (x, z, _f, pick) => { if (!near(x, z, 1.5, inside) && !near(x, z, 3, out.filter((o) => o.kind[0] === 's'))) put(pick < .5 ? 'stumpA' : 'stumpB', x, z, .75 + pick % .5 * .9, .05, .8, true); });
  scatter(70, 4, 30, (x, z, _f, pick) => { if (!near(x, z, 1.9, inside) && !near(x, z, 9, out.filter((o) => o.kind === 'trunk'))) put('trunk', x, z, 1.15 + pick * .7, .03, 2, true); });
  scatter(210, 1.6, 36, (x, z, free, pick) => {
    const s = .16 + pick ** 2.2 * .75;
    if (s > .34 && free < 3.4 || near(x, z, .6 + s, inside)) return;
    put((['rockA', 'rockB', 'rockC', 'rockD'] as const)[Math.floor(r() * 4)], x, z, s, .06, s, s > .34);
  });
  scatter(170, .9, 34, (x, z, _f, pick) => put('branches', x, z, .7 + pick * .8, .02, .8, false));
  return out;
}

/** The pictures of one layer of `art`, lit like the ground around them, with needles drifted over what lies flat at the foot. */
function material(art: WoodsArt, reach: N): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial(), layer = varying(attribute('aLayer', 'float')).add(.5).toInt(), foot = attribute('aFoot', 'float') as unknown as N;
  const photo = texture(art.colour, uv()).depth(layer) as unknown as V4, p = positionWorld.xz as unknown as V2;
  const drift = smoothstep(.55, .9, normalWorldGeometry.y).mul(float1(varying(foot)));
  mat.colorNode = mix(photo.rgb.mul(1.55), (texture(needles, p.div(1.5)) as unknown as V4).rgb.mul(.62), drift.mul(.8));
  mat.normalNode = normalMap(texture(art.relief, uv()).depth(layer) as never, vec2(1.25) as never);
  const d = length(positionWorld.xz.sub(vec2(U.camPos.x, U.camPos.z))) as unknown as N;
  mat.maskNode = interleavedGradientNoise(screenCoordinate.xy).greaterThanEqual(smoothstep(reach.mul(.8), reach, d)) as never;
  mat.maskShadowNode = vec3(1).x.greaterThan(0) as never;
  keepOutside(mat);
  return mat;
}
const float1 = (v: unknown): N => smoothstep(.16, .02, v as N) as N;

export class Understorey {
  readonly group = new THREE.Group();
  private readonly far = uniform(REACH);
  private readonly meshes: { items: Lying[]; level: number; mesh: THREE.InstancedMesh }[] = [];
  private readonly settled = new THREE.Vector3(Infinity, 0, 0);

  constructor(readonly items: Lying[], rapier: typeof RAPIER, world: RAPIER.World) {
    this.group.name = 'understorey';
    for (const { kind, x, y, z, turn, scale: s, solid } of items) {
      if (!solid) continue;
      if (kind === 'trunk') world.createCollider(rapier.ColliderDesc.cuboid(1.45 * s, .13 * s, .13 * s).setTranslation(x, y + .1 * s, z).setRotation(turn));
      else if (kind[0] === 's') world.createCollider(rapier.ColliderDesc.cylinder(.16 * s, .34 * s).setTranslation(x, y + .15 * s, z));
      else world.createCollider(rock(rapier, { x, y: y + .1 * s, z, size: [.85 * s, .5 * s, .8 * s], turn }));
    }
  }

  async furnish(): Promise<void> {
    const art = await loadWoods(), mat = material(art, this.far as unknown as N);
    for (const kind of KINDS) for (const level of kind === 'branches' ? [0] : [0, 1]) { // twigs are gone before they get that far
      const shape = art.shapes.get(`${kind}_${level}`), items = this.items.filter((i) => i.kind === kind);
      if (!shape || !items.length) continue;
      const { geometry: g, layer } = shape, at = g.attributes.position, n = at.count;
      g.setAttribute('aLayer', new THREE.Float32BufferAttribute(new Float32Array(n).fill(layer), 1));
      // only what was scanned together with a piece of ground around it
      g.setAttribute('aFoot', new THREE.Float32BufferAttribute(Float32Array.from({ length: n }, (_, k) => /^(stump|roots)/.test(kind) ? at.getY(k) : 1), 1));
      const mesh = new THREE.InstancedMesh(g, mat, items.length);
      mesh.name = `${kind}-${level}`;
      mesh.count = 0;
      mesh.receiveShadow = true;
      mesh.castShadow = level === 0 && kind !== 'branches';
      mesh.frustumCulled = mesh.visible = false;
      this.group.add(mesh);
      this.meshes.push({ items, level, mesh });
    }
    this.settled.x = Infinity;
  }

  setQuality(q: PlantQuality): void {
    this.far.value = REACH * q.reach;
    this.settled.x = Infinity;
  }

  /** After the camera moved. */
  update(camera: THREE.Camera): void {
    const { position: eye } = camera, reach = this.far.value, close = CLOSE * reach / REACH;
    if (Math.hypot(this.settled.x - eye.x, this.settled.z - eye.z) < 4) return;
    this.settled.copy(eye);
    for (const { items, level, mesh } of this.meshes) {
      const was = mesh.count;
      mesh.count = 0;
      for (const i of items) {
        const d = Math.hypot(i.x - eye.x, i.z - eye.z);
        if (d < reach + 4 && (d < close) === (level === 0)) mesh.setMatrixAt(mesh.count++, M.compose(AT.set(i.x, i.y, i.z), i.turn, SIZE.setScalar(i.scale)));
      }
      if (mesh.count || was) mesh.instanceMatrix.needsUpdate = true;
      mesh.visible = mesh.count > 0;
    }
  }
}
const M = new THREE.Matrix4(), AT = new THREE.Vector3(), SIZE = new THREE.Vector3();
