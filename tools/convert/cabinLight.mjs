// What the cabin's shaders cannot know by themselves, worked out once for every corner: how much daylight comes in
// through the windows, how closed in the place is, and what it is made of. car.mjs stores it as _LIGHT.
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
export const CABIN = /^(salon_\d|things|tubes|carcass_inner)$/;
/** Edges longer than this are halved, so that light can change across a panel (m). */
const FINE = .075;
/** Columns of public/assets/cabin.webp, and 8 = smooth paint. */
const PLASTIC = 0, SEAT = 1, CARPET = 2, FELT = 3, VELVET = 4, WRINKLE = 5, PAINT = 8;

/** Halves the longest edge until none is too long. Neighbours halve a shared edge at the same point, so no gaps open. */
export function refine(g) {
  const middle = new Map(), out = [], lerp = (a, b) => a.map((v, i) => (v + b[i]) / 2);
  const half = (a, b) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    if (!middle.has(key)) {
      middle.set(key, g.position.length);
      g.position.push(lerp(g.position[a], g.position[b]));
      const n = lerp(g.normal[a], g.normal[b]), l = Math.hypot(...n) || 1;
      g.normal.push(n.map((v) => v / l));
      g.uv.forEach((uv) => uv.push(lerp(uv[a], uv[b])));
      g.kind?.push(g.kind[a]);
    }
    return middle.get(key);
  };
  const stack = [];
  for (let t = 0; t < g.index.length; t += 3) stack.push(g.index.slice(t, t + 3));
  while (stack.length) {
    const tri = stack.pop(), long = [0, 1, 2].map((k) => Math.hypot(...g.position[tri[k]].map((v, i) => v - g.position[tri[(k + 1) % 3]][i])));
    const k = long.indexOf(Math.max(...long));
    if (long[k] <= FINE) { out.push(...tri); continue; }
    const a = tri[k], b = tri[(k + 1) % 3], c = tri[(k + 2) % 3], m = half(a, b);
    stack.push([a, m, c], [m, b, c]);
  }
  g.index = out;
}

/** What each piece (joined triangles) is made of, told by where it lies and how large it is; a cabin of our own says it itself (`g.kind`). */
function kinds(name, group, g) {
  if (g.kind) return g.kind;
  if (name === 'tubes' || name === 'carcass_inner') return g.position.map(() => PAINT);
  if (group === 'steering_wheel') return g.position.map(() => VELVET);
  const up = g.position.map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, seen = new Map();
  g.position.forEach((p, i) => { const k = p.map((v) => Math.round(v * 1500)).join(); if (seen.has(k)) up[root(i)] = root(seen.get(k)); else seen.set(k, i); });
  for (let t = 0; t < g.index.length; t += 3) for (const k of [1, 2]) up[root(g.index[t + k])] = root(g.index[t]);
  const pieces = new Map();
  for (let t = 0; t < g.index.length; t += 3) {
    const r = root(g.index[t]), [a, b, c] = [0, 1, 2].map((k) => g.position[g.index[t + k]]), o = pieces.get(r) ?? { area: 0, low: 9, side: 9 };
    const e = b.map((v, i) => v - a[i]), f = c.map((v, i) => v - a[i]);
    o.area += Math.hypot(e[1] * f[2] - e[2] * f[1], e[2] * f[0] - e[0] * f[2], e[0] * f[1] - e[1] * f[0]) / 2;
    for (const p of [a, b, c]) { o.low = Math.min(o.low, p[1]); o.side = Math.min(o.side, Math.abs(p[2])); }
    pieces.set(r, o);
  }
  const of = ({ area, low, side }) => name === 'salon_3' ? WRINKLE : name === 'salon_2' ? (area > 1 ? SEAT : PLASTIC)
    : name !== 'salon_1' || area < .3 ? PLASTIC : low > 1.2 ? FELT : side > .5 ? PLASTIC : CARPET;
  return g.position.map((_, i) => { const o = pieces.get(root(i)); return o ? of(o) : PLASTIC; });
}

/** Rays against triangles, sorted into boxes. */
function tracer(tris) {
  const n = tris.length / 9, order = Uint32Array.from({ length: n }, (_, i) => i), mid = Float32Array.from({ length: n * 3 }, (_, k) => { const t = Math.floor(k / 3) * 9, a = k % 3; return (tris[t + a] + tris[t + 3 + a] + tris[t + 6 + a]) / 3; });
  const box = [], node = []; // box: 6 numbers, node: [first, count] or [-1, right child]
  const build = (from, to) => {
    const me = node.length, b = [9, 9, 9, -9, -9, -9];
    for (let i = from; i < to; i++) for (let k = 0; k < 9; k++) { const v = tris[order[i] * 9 + k], a = k % 3; if (v < b[a]) b[a] = v; if (v > b[3 + a]) b[3 + a] = v; }
    box.push(...b); node.push([from, to - from]);
    if (to - from <= 4) return me;
    const a = [0, 1, 2].sort((p, q) => (b[3 + q] - b[q]) - (b[3 + p] - b[p]))[0];
    order.subarray(from, to).sort((p, q) => mid[p * 3 + a] - mid[q * 3 + a]);
    const cut = (from + to) >> 1;
    build(from, cut);
    node[me] = [-1, build(cut, to)];
    return me;
  };
  build(0, n);
  const B = Float32Array.from(box), first = Int32Array.from(node, (v) => v[0]), more = Int32Array.from(node, (v) => v[1]), stack = new Int32Array(64);
  /** Distance to the nearest hit, or Infinity. */
  return (o, d) => {
    let best = Infinity, top = 0;
    const i0 = 1 / d[0], i1 = 1 / d[1], i2 = 1 / d[2];
    stack[top++] = 0;
    while (top) {
      const k = stack[--top], b = k * 6;
      const x0 = (B[b] - o[0]) * i0, x1 = (B[b + 3] - o[0]) * i0, y0 = (B[b + 1] - o[1]) * i1, y1 = (B[b + 4] - o[1]) * i1, z0 = (B[b + 2] - o[2]) * i2, z1 = (B[b + 5] - o[2]) * i2;
      const near = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)), far = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1));
      if (far < Math.max(near, 0) || near > best) continue;
      if (first[k] < 0) { stack[top++] = more[k]; stack[top++] = k + 1; continue; }
      for (let i = first[k]; i < first[k] + more[k]; i++) {
        const t = order[i] * 9, ax = tris[t], ay = tris[t + 1], az = tris[t + 2], ex = tris[t + 3] - ax, ey = tris[t + 4] - ay, ez = tris[t + 5] - az, fx = tris[t + 6] - ax, fy = tris[t + 7] - ay, fz = tris[t + 8] - az;
        const px = d[1] * fz - d[2] * fy, py = d[2] * fx - d[0] * fz, pz = d[0] * fy - d[1] * fx, det = ex * px + ey * py + ez * pz;
        if (Math.abs(det) < 1e-12) continue;
        const sx = o[0] - ax, sy = o[1] - ay, sz = o[2] - az, u = (sx * px + sy * py + sz * pz) / det;
        if (u < 0 || u > 1) continue;
        const qx = sy * ez - sz * ey, qy = sz * ex - sx * ez, qz = sx * ey - sy * ex, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
        if (v < 0 || u + v > 1) continue;
        const s = (fx * qx + fy * qy + fz * qz) / det;
        if (s > 1e-4 && s < best) best = s;
      }
    }
    return best;
  };
}

/** For each corner (place and normal, 6 numbers): daylight and openness. */
function look(tris, corners) {
  const hit = tracer(tris), RAYS = 72, NEAR = .3, out = new Float32Array(corners.length / 3);
  // the same spread of directions everywhere, more of them straight ahead (cosine)
  const fan = Array.from({ length: RAYS }, (_, i) => { const r = Math.sqrt((i + .5) / RAYS), a = i * 2.39996; return [r * Math.cos(a), r * Math.sin(a), Math.sqrt(1 - r * r)]; });
  for (let c = 0; c < corners.length; c += 6) {
    const p = [...corners.subarray(c, c + 3)], n = [...corners.subarray(c + 3, c + 6)];
    const t = Math.abs(n[1]) < .9 ? [n[2], 0, -n[0]] : [0, -n[2], n[1]], l = Math.hypot(...t), a = t.map((v) => v / l), b = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]];
    let sky = 0, open = 0;
    for (const face of [1, -1]) { // some sheets are modelled inside out: they take the light of their other side
      const o = p.map((v, k) => v + n[k] * .006 * face);
      let s0 = 0, o0 = 0;
      for (const f of fan) {
        const d = a.map((_, k) => a[k] * f[0] + b[k] * f[1] + n[k] * f[2] * face), s = hit(o, d);
        if (s === Infinity) s0 += d[1] > 0 ? 1 : .45; // the ground outside sends back less than the sky
        o0 += Math.min(s / NEAR, 1);
      }
      if (o0 > open) [sky, open] = [s0, o0];
      if (open > RAYS * .3) break;
    }
    out.set([Math.sqrt(sky / RAYS), open / RAYS], c / 3);
  }
  return out;
}
if (!isMainThread && workerData?.cabinLight) parentPort.postMessage(look(workerData.tris, workerData.corners));

/** Adds `light` to every cabin mesh: daylight from the windows, openness of the near surroundings, 0, material. */
export async function lightCabin(groups) {
  const tris = [], cabin = [];
  for (const [group, mats] of groups) for (const [mat, g] of mats) {
    const name = mat.getName();
    if (CABIN.test(name) && !/^(wheel|hub|needles)/.test(group)) { refine(g); cabin.push([name, group, g]); }
    else if (!/^(carcass_2108R|carcass_2)$/.test(name)) continue;
    for (const i of g.index) tris.push(...g.position[i]);
  }
  // small things have many corners in one spot that all see the same; the rest is shared out among the processors
  const spots = new Map(), spot = (g, i) => g.position[i].map((v) => Math.round(v * 250)).join() + g.normal[i].map((v) => Math.round(v * 3)).join();
  for (const [, , g] of cabin) g.position.forEach((p, i) => { const k = spot(g, i); if (!spots.has(k)) spots.set(k, [...p, ...g.normal[i]]); });
  const all = [...spots.values()], parts = availableParallelism();
  const lit = await Promise.all(Array.from({ length: parts }, (_, w) => new Promise((done, fail) => {
    const mine = Float32Array.from(all.filter((_, i) => i % parts === w).flat());
    new Worker(new URL(import.meta.url), { workerData: { cabinLight: true, tris: Float32Array.from(tris), corners: mine } }).on('message', done).on('error', fail);
  })));
  [...spots.keys()].forEach((k, i) => { const w = i % parts, at = 2 * Math.floor(i / parts); spots.set(k, [lit[w][at], lit[w][at + 1]]); });
  for (const [name, group, g] of cabin) { const kind = kinds(name, group, g); g.light = g.position.map((_, i) => [...spots.get(spot(g, i)), 0, kind[i] / 15]); }
  console.log('cabin light:', all.length, 'spots against', tris.length / 9, 'triangles');
}
