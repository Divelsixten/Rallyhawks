// Bakes the ground beside the page. In: the survey and the course. Out: the grids.
import { bake } from './bake';

self.onmessage = ({ data: [dem, course] }: MessageEvent<Parameters<typeof bake>>) => {
  const baked = bake(dem, course), arrays = Object.values(baked).filter((v) => ArrayBuffer.isView(v)) as ArrayBufferView[];
  (self as unknown as Worker).postMessage(baked, arrays.map((a) => a.buffer) as Transferable[]);
};
