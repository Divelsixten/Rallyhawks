// Paints beside the page. In: names. Out: each picture as it is done.
import { PAINT, type Painting } from './paintings';

self.onmessage = ({ data }: MessageEvent<Painting[]>) => {
  for (const name of data) {
    const bytes = PAINT[name]();
    (self as unknown as Worker).postMessage([name, bytes], [bytes.buffer]);
  }
};
