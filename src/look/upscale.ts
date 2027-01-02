// FSR 1 enlarges a picture in two steps: it finds the edges (12 reads per pixel), then it sharpens. At full size there is
// nothing to enlarge, and the first step hands the picture on as it is (one read); only the sharpening stays. Building a
// chain without it would stop the game whenever the scale changes.
import type * as THREE from 'three/webgpu';
import { Fn, If, int, ivec2, textureLoad, textureSize, uv, vec4 } from 'three/tsl';
import type FSR1Node from 'three/examples/jsm/tsl/display/FSR1Node.js';

interface Inner {
  textureNode: { value: THREE.Texture };
  _easuMaterial: THREE.NodeMaterial | null;
  setup(builder: THREE.NodeBuilder): THREE.Node;
}

/** `whole`: 1 = the picture already has the size of the screen. */
export function passOver(up: FSR1Node, whole: THREE.Node<'float'>): FSR1Node {
  const inner = up as unknown as Inner, setup = inner.setup;
  inner.setup = function (builder) {
    const out = setup.call(this, builder), material = this._easuMaterial, enlarge = material?.fragmentNode as THREE.Node<'vec4'> | null | undefined;
    if (material && enlarge) {
      const picture = this.textureNode.value;
      material.fragmentNode = Fn(() => {
        const colour = vec4(0).toVar();
        If(whole.greaterThan(.5), () => {
          const at = uv().mul(textureSize(textureLoad(picture)) as unknown as THREE.Node<'vec2'>);
          colour.assign(textureLoad(picture, ivec2(int(at.x), int(at.y))));
        }).Else(() => { colour.assign(enlarge); });
        return colour;
      })();
      material.needsUpdate = true;
    }
    return out;
  };
  return up;
}
