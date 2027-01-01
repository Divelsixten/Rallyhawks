// Makes the sounds of makers.ts beside the game, so that no frame waits for them.
import { MAKERS } from './makers';

export interface Order { id: number; set: string; kind: string; rate: number }
const self = globalThis as unknown as { onmessage: (e: MessageEvent<Order>) => void; postMessage(m: { id: number; data: Float32Array<ArrayBuffer> }, move: ArrayBuffer[]): void };
self.onmessage = ({ data: { id, set, kind, rate } }) => {
  const make = (MAKERS as unknown as Record<string, Record<string, readonly [number, number, (rate: number, r: () => number) => Float32Array<ArrayBuffer>]>>)[set][kind][2], data = make(rate, Math.random);
  self.postMessage({ id, data }, [data.buffer]);
};
