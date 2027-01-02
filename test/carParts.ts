import { readFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Quaternion, Vector3 } from 'three';

export interface Part { p: Float32Array; index: Uint32Array }
/** The triangles of the finished model, in the car's own coordinates, by the name of their material. */
export async function parts(id: string): Promise<Map<string, Part>> {
  await MeshoptDecoder.ready;
  const file = readFileSync(`public/assets/cars/${id}.glb`), long = file.readUInt32LE(12), g = JSON.parse(file.subarray(20, 20 + long).toString()), bin = file.subarray(28 + long);
  const view = (i: number): Uint8Array => {
    const b = g.bufferViews[i], x = b.extensions?.EXT_meshopt_compression;
    if (!x) return Uint8Array.from(bin.subarray(b.byteOffset ?? 0, (b.byteOffset ?? 0) + b.byteLength));
    const out = new Uint8Array(x.count * x.byteStride);
    MeshoptDecoder.decodeGltfBuffer(out, x.count, x.byteStride, Uint8Array.from(bin.subarray(x.byteOffset ?? 0, (x.byteOffset ?? 0) + x.byteLength)), x.mode, x.filter);
    return out;
  };
  const found = new Map<string, Part>();
  for (const n of g.nodes) {
    if (!/^body/.test(n.name ?? '') || n.mesh === undefined) continue;
    const part = g.meshes[n.mesh].primitives[0], a = g.accessors[part.attributes.POSITION], i = g.accessors[part.indices], raw = view(a.bufferView), step = g.bufferViews[a.bufferView].byteStride ?? 6;
    const from = new DataView(raw.buffer), p = new Float32Array(a.count * 3), s = n.scale ?? [1, 1, 1], t = n.translation ?? [0, 0, 0], q = new Quaternion(...(n.rotation ?? [0, 0, 0, 1]) as [number, number, number, number]), v = new Vector3();
    for (let k = 0; k < a.count; k++) v.set(...[0, 1, 2].map((c) => Math.max(from.getInt16((a.byteOffset ?? 0) + k * step + 2 * c, true) / 32767, -1) * s[c]) as [number, number, number]).applyQuaternion(q).add(new Vector3(...t as [number, number, number])).toArray(p, 3 * k);
    const ids = view(i.bufferView), at = i.byteOffset ?? 0;
    found.set(g.materials[part.material].name, { p, index: Uint32Array.from(i.componentType === 5123 ? new Uint16Array(ids.buffer, at, i.count) : new Uint32Array(ids.buffer, at, i.count)) });
  }
  return found;
}

/** The middle of every triangle. */
export function middlesOf({ p, index }: Part): Vector3[] {
  const all: Vector3[] = [];
  for (let t = 0; t < index.length; t += 3) all.push(new Vector3().fromArray(p, 3 * index[t]).add(new Vector3().fromArray(p, 3 * index[t + 1])).add(new Vector3().fromArray(p, 3 * index[t + 2])).divideScalar(3));
  return all;
}
