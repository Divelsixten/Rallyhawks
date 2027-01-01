// Values that are the same for everything in the picture. A plain `uniform` belongs to the object that is drawn, so that
// one changed value (the car's place, the wind) is sent to the GPU again for every single object, hundreds of times per
// frame. In the render group it is sent once for each material.
import { renderGroup, uniform as own } from 'three/tsl';

export const uniform = ((...a: Parameters<typeof own>) => (own as (...b: unknown[]) => { setGroup(g: unknown): unknown })(...a).setGroup(renderGroup)) as unknown as typeof own;
