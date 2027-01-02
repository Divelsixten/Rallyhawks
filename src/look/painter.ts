// Who paints the pictures of paintings.ts: a worker if it was asked in time, else this thread when a texture needs one.
import type * as THREE from 'three/webgpu';
import { PAINT, type Painting } from './paintings';

const done = new Map<Painting, Uint8Array>(), open = new Map<Painting, THREE.DataTexture[]>();
let all: Promise<void> | null = null, working = false;

const put = (tex: THREE.DataTexture, bytes: Uint8Array): void => {
  tex.image.data = bytes as THREE.DataTexture['image']['data'];
  tex.needsUpdate = true;
};
const paint = (name: Painting): Uint8Array => {
  let bytes = done.get(name);
  if (!bytes) done.set(name, bytes = PAINT[name]());
  return bytes;
};
const give = (name: Painting): void => {
  for (const tex of open.get(name) ?? []) put(tex, paint(name));
  open.delete(name);
};

/** Has all of them painted in the background. Until `painted`, textures may still be without theirs. */
export function prepaint(): void {
  if (all || typeof Worker === 'undefined') return;
  const names = Object.keys(PAINT) as Painting[], worker = new Worker(new URL('./painterWorker.ts', import.meta.url), { type: 'module' });
  working = true;
  all = new Promise<void>((ready) => {
    const end = () => { working = false; worker.terminate(); for (const name of [...open.keys()]) give(name); ready(); };
    worker.onmessage = ({ data: [name, bytes] }: MessageEvent<[Painting, Uint8Array]>) => {
      if (!done.has(name)) done.set(name, bytes);
      give(name);
      if (names.every((n) => done.has(n))) end();
    };
    worker.onerror = end; // no workers here: slower, but the same
    worker.postMessage(names);
  });
}

/** All textures have their picture. */
export const painted = (): Promise<void> => all ?? Promise.resolve();

/** `tex` gets this picture: now, or as soon as the worker has it. */
export function fill(tex: THREE.DataTexture, name: Painting): void {
  if (!working || done.has(name)) put(tex, paint(name));
  else open.set(name, [...open.get(name) ?? [], tex]);
}
