// Buffers the game rewrites now and then.
import { StreamDrawUsage } from 'three/webgpu';

/**
 * Usage for attributes that change through `needsUpdate`. Never DynamicDrawUsage: three's WebGPURenderer uploads such
 * an attribute in full for every frame it is drawn in, changed or not (renderers/common/Attributes.js), which came to
 * over 1.5 MB per frame and can make the driver wait for a buffer that the GPU still reads.
 */
export const ON_CHANGE = StreamDrawUsage;
