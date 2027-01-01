// Many copies of one shape, for things that come in many groups. Three writes and compiles a shader of its own for every
// InstancedMesh, even with the same material: hundreds of fence parts each stopped the game when they came into view.
// Here the matrices are plain attributes of the geometry, so that all groups with one material share one shader.
import * as THREE from 'three/webgpu';
import { Fn, attribute, mat4, normalLocal, positionLocal, transformNormal } from 'three/tsl';

const ROWS = ['aCopy0', 'aCopy1', 'aCopy2', 'aCopy3'];

/** The material of `Copies`. */
export function forCopies<M extends THREE.NodeMaterial>(mat: M): M {
  mat.positionNode = Fn(() => {
    const m = mat4(...(ROWS.map((n) => attribute(n, 'vec4')) as unknown as [THREE.Node<'vec4'>, THREE.Node<'vec4'>, THREE.Node<'vec4'>, THREE.Node<'vec4'>]));
    normalLocal.assign(transformNormal(normalLocal, m as never) as never);
    return m.mul(positionLocal).xyz;
  })() as never;
  return mat;
}

export class Copies extends THREE.Mesh<THREE.InstancedBufferGeometry, THREE.Material> {
  readonly matrices: THREE.InstancedInterleavedBuffer;
  /** Around all copies, for culling. */
  boundingSphere: THREE.Sphere | null = null;

  /** `own`: further attributes, one value for each copy. */
  constructor(shape: THREE.BufferGeometry, material: THREE.Material, most: number, own: Record<string, THREE.InstancedBufferAttribute> = {}) {
    const g = new THREE.InstancedBufferGeometry().setIndex(shape.index) as THREE.InstancedBufferGeometry;
    for (const name in shape.attributes) g.setAttribute(name, shape.attributes[name]);
    for (const name in own) g.setAttribute(name, own[name]);
    const matrices = new THREE.InstancedInterleavedBuffer(new Float32Array(most * 16), 16, 1);
    ROWS.forEach((name, i) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(matrices, 4, i * 4)));
    g.instanceCount = 0;
    super(g, material);
    this.matrices = matrices;
  }

  get shown(): number { return this.geometry.instanceCount; }
  set shown(n: number) { this.geometry.instanceCount = n; }

  place(i: number, m: THREE.Matrix4): void {
    m.toArray(this.matrices.array as Float32Array, i * 16);
    this.matrices.needsUpdate = true;
  }

  getMatrixAt(i: number, m: THREE.Matrix4): THREE.Matrix4 { return m.fromArray(this.matrices.array, i * 16); }

  computeBoundingSphere(): void {
    const { geometry: g } = this, one = new THREE.Sphere(), m = new THREE.Matrix4(), all = this.boundingSphere = new THREE.Sphere().makeEmpty();
    if (!g.boundingSphere) g.computeBoundingSphere();
    for (let i = 0; i < this.shown; i++) all.union(one.copy(g.boundingSphere!).applyMatrix4(m.fromArray(this.matrices.array, i * 16)));
  }
}
