// A tiny copy of the last picture, without what stands close before the eye (the cabin): what raindrops on the glass show
// (car/rainGlass.ts). They make everything so small that no more of it is needed. Drawn only while it rains.
import * as THREE from 'three/webgpu';
import { float, Fn, perspectiveDepthToViewZ, step, texture, uv, vec2, vec4 } from 'three/tsl';
import type { N, V2, V4 } from '../world/vegetation';
import { postU } from './post';

const WIDE = 160, HIGH = 90;
const target = new THREE.RenderTarget(WIDE, HIGH, { type: THREE.HalfFloatType, depthBuffer: false });
target.texture.generateMipmaps = false;
/** Colour times alpha, and alpha = share of it that is no cabin. */
export const glance = (at: V2): V4 => texture(target.texture, at.clamp(.01, .99)) as unknown as V4;
/** Nearer than this (m) is the cabin, seen from the seat. */
const CABIN = 1.05;

export class Glance {
  private readonly quad: THREE.QuadMesh;
  private of: THREE.Texture | null = null;

  constructor(private readonly renderer: THREE.WebGPURenderer) { this.quad = new THREE.QuadMesh(new THREE.NodeMaterial()); }

  /** After the picture itself. `always`: also without rain, to build the shader. */
  draw(from: THREE.RenderTarget, on: boolean, always = false): void {
    if (!on && !always) return;
    if (this.of !== from.texture) {
      // the post chain has been built anew
      this.of = from.texture;
      (this.quad.material as THREE.Material).dispose();
      const mat = new THREE.NodeMaterial(), colour = texture(from.texture), depth = texture(from.depthTexture!);
      mat.depthTest = mat.depthWrite = false;
      mat.fragmentNode = Fn(() => {
        const at = uv() as unknown as V2, sum = vec4(0).toVar();
        for (const [x, y] of [[-.33, -.3], [.3, -.36], [-.36, .33], [.33, .3]]) {
          const q = at.add(vec2(x / WIDE, y / HIGH)) as unknown as V2, far = perspectiveDepthToViewZ((depth.sample(q) as unknown as V4).r, postU.near, postU.far).negate() as unknown as N;
          sum.addAssign(vec4((colour.sample(q) as unknown as V4).rgb.min(8), 1).mul(step(float(CABIN), far)).mul(.25));
        }
        return sum;
      })();
      this.quad.material = mat;
    }
    const { renderer } = this, was = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    this.quad.render(renderer);
    renderer.setRenderTarget(was);
  }
}
