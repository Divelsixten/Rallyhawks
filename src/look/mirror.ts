// The lake's mirror: the world drawn once more, seen from below the water, into a small picture that lake.ts lays over
// its waves. It only runs while there is water in front of the camera.
import * as THREE from 'three/webgpu';
import { float, screenUV, texture, vec2 } from 'three/tsl';
import { uniform } from './shared';
import { CAR_LAYER } from './shadows';

/** What only the mirror shall see sits on this layer alone. */
export const MIRROR_LAYER = 3;

const target = new THREE.RenderTarget(8, 8, { type: THREE.HalfFloatType });
/** 0 = no picture, the water shows the plain sky; 1 = the mirror. */
export const mirrored = uniform(0);
/** The picture at this pixel, shifted by `by` (screen widths and heights). */
export const mirrorAt = (by: THREE.Node<'vec2'>) => texture(target.texture, vec2(screenUV.x.oneMinus().add(by.x), screenUV.y.add(by.y)).clamp(.002, .998)).level(float(0));

/** How far water is looked for (m), and how long the mirror takes to come and go (s). */
const RINGS = [3, 9, 18, 32, 55, 90, 140], FADE = .5;

export class Mirror {
  private readonly eye = new THREE.PerspectiveCamera();
  private readonly plane = new THREE.Plane();
  private readonly look = new THREE.Vector3();
  private readonly to = new THREE.Vector3();
  private readonly q = new THREE.Vector4();
  private readonly size = new THREE.Vector2();
  /** Share of the screen's width and height. */
  scale = .5;

  /** `hidden`: what does not have to be in the picture. */
  constructor(private readonly renderer: THREE.WebGPURenderer, private readonly scene: THREE.Scene, private readonly level: number,
    private readonly wet: (x: number, z: number) => boolean, private readonly hidden: readonly THREE.Object3D[]) {
    this.eye.layers.enable(CAR_LAYER);
    this.eye.layers.enable(MIRROR_LAYER);
  }

  /** Is there water ahead? */
  sees(camera: THREE.PerspectiveCamera): boolean {
    const { x, y, z } = camera.position, look = camera.getWorldDirection(this.look), turn = Math.atan2(look.z, look.x), half = Math.atan(Math.tan(camera.fov * Math.PI / 360) * camera.aspect);
    if (y <= this.level) return false;
    for (const d of RINGS) for (let k = -3; k <= 3; k++) { const a = turn + k / 3 * half; if (this.wet(x + Math.cos(a) * d, z + Math.sin(a) * d)) return true; }
    return false;
  }

  /** Before the picture itself is drawn. `always`: draw it whatever is in view (to build its pipelines while loading). */
  render(camera: THREE.PerspectiveCamera, dt: number, frozen: (on: boolean) => void, always = false): void {
    const on = always || this.sees(camera);
    mirrored.value = Math.min(1, Math.max(0, mirrored.value + (on ? dt : -dt) / FADE));
    if (!on && !mirrored.value) return;
    const { eye, renderer, level } = this;
    renderer.getDrawingBufferSize(this.size).multiplyScalar(this.scale).round();
    if (target.width !== this.size.x || target.height !== this.size.y) target.setSize(this.size.x, this.size.y);
    camera.updateMatrixWorld();
    // the same camera, upside down below the water. The picture comes out mirrored left to right.
    camera.getWorldDirection(this.look);
    eye.position.copy(camera.position).setY(2 * level - camera.position.y);
    eye.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    eye.up.y *= -1;
    eye.lookAt(this.to.copy(eye.position).add(this.look.setY(-this.look.y)));
    eye.coordinateSystem = camera.coordinateSystem;
    eye.near = camera.near;
    eye.far = camera.far;
    eye.updateMatrixWorld();
    this.clip(camera.projectionMatrix);

    const seen = this.hidden.map((o) => o.visible), old = renderer.getRenderTarget(), clear = renderer.autoClear;
    for (const o of this.hidden) o.visible = false;
    frozen(true);
    renderer.setRenderTarget(target);
    renderer.autoClear = true;
    renderer.render(this.scene, eye);
    renderer.setRenderTarget(old);
    renderer.autoClear = clear;
    frozen(false);
    this.hidden.forEach((o, i) => { o.visible = seen[i]; });
  }

  /** The near plane becomes the surface, so that nothing below it stands in the way (Lengyel, oblique view frustum). */
  private clip(projection: THREE.Matrix4): void {
    const { eye, plane, q } = this, e = eye.projectionMatrix.copy(projection).elements;
    plane.set(this.to.set(0, 1, 0), -this.level + .01).applyMatrix4(eye.matrixWorldInverse);
    const c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    q.set((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    const gpu = eye.coordinateSystem === THREE.WebGPUCoordinateSystem;
    c.multiplyScalar((gpu ? 1 : 2) / c.dot(q));
    e[2] = c.x;
    e[6] = c.y;
    e[10] = gpu ? c.z : c.z + 1;
    e[14] = c.w;
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();
  }
}
