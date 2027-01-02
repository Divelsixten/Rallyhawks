// Leaves triangles out beside the game (slimmer.ts). In: a mesh. Out: its shorter lists, in the order the meshes came.
import { slimPacked, type Packing } from './slimmer';

let last: Promise<unknown> = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Packing>) => {
  last = last.then(() => slimPacked(data)).catch((e) => (console.warn('slim', e), [])).then((all) => {
    (self as unknown as Worker).postMessage(all, all.flatMap((l) => [l.index.buffer, l.marks.buffer]) as Transferable[]);
  });
};
