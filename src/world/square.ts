// The village square: Lenin on his pedestal in the middle, the shop beside it, and the models that stand around in the
// village (public/assets/village.glb, see CREDITS.md).
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { mix, positionWorld, texture, uv, vec2, vec3 } from 'three/tsl';
import { loadGlb } from '../data';
import { house } from './houses';
import { Mesher, PAINT, PLASTER, TIN, WOOD, type Rgb } from './mesher';

/** Length, height and width of the models (m), as tools/convert/props.mjs prints them; the length points forward. */
export const PROPS = {
  kamaz: [7.1, 3.36, 2.7], uaz: [4.36, 2.3, 1.95], niva: [3.72, 1.7, 1.7], moskvich: [4.06, 1.6, 1.57], mtz: [3.82, 2.8, 2], busstop: [4.4, 3.28, 1.79], lenin: [1.5, 2.1, 1.5],
} as const;
export type Prop = keyof typeof PROPS;
export interface Spot { prop: Prop; x: number; y: number; z: number; yaw: number; pitch: number; roll: number }

const LIME: Rgb = [.74, .72, .66], STONE: Rgb = [.5, .48, .44];
/** Metres from the ground to the foot of the bust. */
export const PEDESTAL = 3.7;

/** Steps and a tall lime-washed pedestal with a plaque and a star towards +z. */
export function pedestal(m: Mesher, deep: number): void {
  m.box(0, (.25 - deep) / 2, 0, 4.4, .25 + deep, 4.4, PLASTER, STONE);
  m.box(0, .37, 0, 3.2, .25, 3.2, PLASTER, STONE);
  // four sides that lean in a little
  const a = 1, b = .8, y0 = .48, y1 = 3.4;
  for (let k = 0; k < 4; k++) m.at(0, 0, 0, k * Math.PI / 2, () => m.quad([-a, y0, a], [a, y0, a], [b, y1, b], [-b, y1, b], [[-a, y0], [a, y0], [b, y1], [-b, y1]], PLASTER, LIME));
  m.box(0, .58, 0, 2.24, .2, 2.24, PLASTER, STONE);
  m.box(0, 3.47, 0, 1.94, .16, 1.94, PLASTER, STONE);
  m.box(0, 3.62, 0, 1.76, .16, 1.76, PLASTER, LIME);
  m.box(0, 1.75, .92, 1, .6, .05, TIN, [.3, .24, .16]);
  const star = Array.from({ length: 10 }, (_, i): [number, number] => { const t = Math.PI / 2 + i * Math.PI / 5, q = i % 2 ? .13 : .33; return [Math.cos(t) * q, 2.7 + Math.sin(t) * q]; });
  m.plate(star, .9, .06, PAINT, [.52, .08, .05]);
}

/** Strokes of the letters on the shop, on a grid 1 wide and 1 high: x0, y0, x1, y1. */
const LETTERS: Record<string, number[][]> = {
  М: [[0, 0, 0, 1], [0, 1, .5, .4], [.5, .4, 1, 1], [1, 1, 1, 0]], А: [[0, 0, .5, 1], [.5, 1, 1, 0], [.22, .38, .78, .38]], Г: [[.1, 0, .1, 1], [.1, 1, .9, 1]],
  З: [[.1, 1, .8, 1], [.8, 1, .8, .52], [.3, .52, .8, .52], [.8, .52, .8, 0], [.8, 0, .1, 0]], И: [[.05, 1, .05, 0], [.05, 0, .95, 1], [.95, 1, .95, 0]], Н: [[.1, 0, .1, 1], [.9, 0, .9, 1], [.1, .5, .9, .5]],
};

/** The shop: a lime-washed house with a painted sign, a porch roof over the steps and a bench. Street side +z. */
export function shop(m: Mesher, w: number, d: number, deep: number): void {
  const h = 2.95, blue: Rgb = [.17, .33, .4];
  house(m, { w, d, h, wall: 'plaster', roof: 'slate', tint: [.73, .68, .54], trim: blue, front: 'long', porch: 'back', deep, fine: true });
  m.at(0, 0, d / 2, 0, () => {
    // before the eaves, which would hide the upper half of it, on two irons over the porch roof
    m.box(0, h + .17, .6, 5.2, .74, .06, PAINT, blue);
    for (const x of [-2.3, 2.3]) m.box(x, h - .1, .3, .05, .05, .6, TIN, [.3, .28, .25], 'z');
    [...'МАГАЗИН'].forEach((c, i) => {
      for (const [x0, y0, x1, y1] of LETTERS[c]) {
        const a = .46, b = .54, dx = (x1 - x0) * a, dy = (y1 - y0) * b;
        m.at((i - 3) * .7 + ((x0 + x1) / 2 - .5) * a, h - .1 + (y0 + y1) / 2 * b, .64, 0, () => m.box(0, 0, 0, Math.hypot(dx, dy) + .08, .1, .03, PAINT, [.9, .87, .77]), 0, Math.atan2(dy, dx));
      }
    });
    // two steps, as wide as the porch, and its roof on thin posts
    for (let i = 0; i < 2; i++) m.box(0, .34 - i * .17 - .2, .7 + i * .35, 2.6, .4, 1.1 + i * .3, PLASTER, STONE);
    for (const x of [-1.2, 1.2]) m.box(x, 1.4, 1.2, .1, 2.3, .1, PAINT, blue, 'y');
    m.at(0, 2.68, .7, 0, () => { m.box(0, 0, 0, 2.9, .05, 1.5, TIN, [.5, .5, .5], 'z'); m.box(0, -.07, .72, 2.9, .14, .04, PAINT, blue); }, .14);
    m.box(3.6, .45, .55, 1.8, .05, .36, WOOD, [.56, .52, .48]);
    for (const x of [2.95, 4.25]) m.box(x, .1, .55, .12, .7, .3, WOOD, [.5, .5, .5], 'y');
  });
}

/** Loads the models and stands them on their spots; everything is matte and a little dusty at the foot. */
export async function loadProps(spots: Spot[], detail: THREE.DataTexture): Promise<THREE.Group> {
  const gltf = await loadGlb(new GLTFLoader().setMeshoptDecoder(MeshoptDecoder), 'assets/village.glb'), group = new THREE.Group(), o = new THREE.Object3D(), made = new Map<THREE.Material, THREE.Material>();
  group.name = 'village-props';
  gltf.scene.updateMatrixWorld(true);
  const surface = (old: THREE.MeshStandardMaterial) => {
    const have = made.get(old);
    if (have) return have;
    const mat = new THREE.MeshLambertNodeMaterial({ transparent: old.transparent, opacity: old.opacity, alphaTest: old.alphaTest, side: old.side, depthWrite: !old.transparent });
    const w = positionWorld, dust = texture(detail, vec2(w.x.add(w.y.mul(.6)), w.z.sub(w.y.mul(.5))).div(3.3)).g, base = old.map ? texture(old.map, uv()) : null, warm = old.name.startsWith('model_Material') ? [1.08, .99, .86] : [1, 1, 1], tint = vec3(old.color.r * warm[0], old.color.g * warm[1], old.color.b * warm[2]);
    const colour = (base ? base.rgb.mul(tint) : tint) as unknown as THREE.Node<'vec3'>;
    mat.colorNode = mix(colour, vec3(.36, .29, .2), dust.sub(.3).mul(.5).clamp(0, .22)) as unknown as THREE.Node<'vec3'>;
    if (base && (old.transparent || old.alphaTest)) mat.opacityNode = base.a.mul(old.opacity);
    made.set(old, mat);
    return mat;
  };
  for (const node of [...gltf.scene.children]) {
    const own = spots.filter((s) => s.prop === node.name);
    if (own.length) node.traverse((part) => {
      const mesh = part as THREE.Mesh;
      if (!mesh.isMesh) return;
      const old = mesh.material as THREE.MeshStandardMaterial, many = new THREE.InstancedMesh(mesh.geometry, surface(old), own.length);
      many.name = node.name;
      own.forEach((s, i) => {
        o.position.set(s.x, s.y, s.z);
        o.rotation.set(s.roll, s.yaw, s.pitch, 'YXZ');
        o.updateMatrix();
        many.setMatrixAt(i, o.matrix.multiply(mesh.matrixWorld));
      });
      many.castShadow = !old.transparent;
      many.receiveShadow = true;
      many.computeBoundingSphere();
      group.add(many);
    });
  }
  return group;
}
