import type * as THREE from 'three/webgpu';

/**
 * Writes texels of four half floats or bytes into a part of a texture that is on the GPU already. three can only copy from
 * another texture, which it would first send whole: 400 kB and a submit of its own for the few cells under a wheel, in every frame.
 */
export function textureWriter<T extends Uint16Array | Uint8Array>(renderer: THREE.Renderer, texture: THREE.Texture): (texels: T, x: number, y: number, wide: number, high: number) => void {
  const backend = renderer.backend as unknown as {
    device?: { queue: { writeTexture(to: object, data: T, layout: object, size: number[]): void } };
    gl?: WebGL2RenderingContext; state?: { bindTexture(type: number, t: unknown): void; unbindTexture(): void };
    get(t: THREE.Texture): { texture?: unknown; textureGPU?: unknown };
  };
  renderer.initTexture(texture);
  const { device, gl, state } = backend, { texture: inGpu, textureGPU } = backend.get(texture);
  if (device) return (texels, x, y, wide, high) => device.queue.writeTexture({ texture: inGpu, origin: [x, y] }, texels.subarray(0, 4 * wide * high) as T, { bytesPerRow: 4 * texels.BYTES_PER_ELEMENT * wide }, [wide, high]);
  return (texels, x, y, wide, high) => {
    state!.bindTexture(gl!.TEXTURE_2D, textureGPU);
    gl!.pixelStorei(gl!.UNPACK_FLIP_Y_WEBGL, false);
    gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl!.pixelStorei(gl!.UNPACK_ALIGNMENT, 4);
    gl!.texSubImage2D(gl!.TEXTURE_2D, 0, x, y, wide, high, gl!.RGBA, texels.BYTES_PER_ELEMENT === 2 ? gl!.HALF_FLOAT : gl!.UNSIGNED_BYTE, texels.subarray(0, 4 * wide * high));
    state!.unbindTexture();
  };
}
