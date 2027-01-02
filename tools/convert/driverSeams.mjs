// After driverThumb.mjs, once: hides where the many pieces meet that the driver's pictures are cut into.
// - The black gaps between them are filled with the nearest pixel of a piece: from a little way off they show as fine lines.
// - The folds are bent until both sides of a seam catch the light alike (8 degrees apart as baked): the pieces show as planes.
// SHARP=<path of sharp> node tools/convert/driverSeams.mjs driver.glb public/assets/driver.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { BufferAttribute, BufferGeometry, Vector3 } from 'three';
import { createRequire } from 'node:module';
import { join } from 'node:path';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot();
if (root.getExtras().seams) throw new Error('these seams are hidden already');

/** All corners, with the frame the folds are told in (the same as in src/car/driver.ts), and the pieces of the picture. */
const meshes = root.listMeshes().flatMap((m) => m.listPrimitives()).map((p) => {
  const list = (name, n) => { const a = p.getAttribute(name), out = new Float32Array(a.getCount() * n); for (let i = 0; i < a.getCount(); i++) out.set(a.getElement(i, []), i * n); return new BufferAttribute(out, n); };
  const g = new BufferGeometry(), index = Array.from(p.getIndices().getArray());
  g.setAttribute('position', list('POSITION', 3)).setAttribute('normal', list('NORMAL', 3)).setAttribute('uv', list('TEXCOORD_0', 2)).setIndex(index).computeTangents();
  return { index, P: g.attributes.position, N: g.attributes.normal, T: g.attributes.tangent, U: g.attributes.uv };
});
const spot = (u, v) => `${Math.round(u * 32768)},${Math.round(v * 32768)}`, head = new Map();
const top = (a) => { let r = a; while (head.get(r) !== r) r = head.get(r); head.set(a, r); return r; };
for (const { index, U } of meshes) for (let t = 0; t < index.length; t += 3) {
  const s = [0, 1, 2].map((k) => spot(U.getX(index[t + k]), U.getY(index[t + k])));
  for (const a of s) if (!head.has(a)) head.set(a, a);
  head.set(top(s[1]), top(s[0])); head.set(top(s[2]), top(s[0]));
}
const number = new Map(), piece = (U, i) => { const r = top(spot(U.getX(i), U.getY(i))); return number.get(r) ?? (number.set(r, number.size + 1), number.size); };

/** Which piece each pixel belongs to, 0 = none. */
function map(w, h) {
  const of = new Int32Array(w * h);
  for (const { index, U } of meshes) for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [U.getX(index[t + k]) * w - .5, U.getY(index[t + k]) * h - .5]), area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), id = piece(U, index[t]);
    if (!area) continue;
    const range = (k, n) => [Math.max(0, Math.ceil(Math.min(a[k], b[k], c[k]))), Math.min(n - 1, Math.floor(Math.max(a[k], b[k], c[k])))], [x0, x1] = range(0, w), [y0, y1] = range(1, h);
    const side = (p, q, x, y) => ((q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])) / area;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (side(a, b, x, y) >= 0 && side(b, c, x, y) >= 0 && side(c, a, x, y) >= 0) of[y * w + x] = id;
  }
  return of;
}

/** For each pixel the nearest one that is in a piece. */
function nearest(of, w, h) {
  const source = Int32Array.from(of, (id, i) => id ? i : -1), d2 = (i, s) => (i % w - s % w) ** 2 + ((i / w | 0) - (s / w | 0)) ** 2;
  const look = (i, n) => { const s = source[i + n]; if (s >= 0 && (source[i] < 0 || d2(i, s) < d2(i, source[i]))) source[i] = s; };
  for (let k = 0; k < 2; k++) {
    for (let i = w + 1; i < w * (h - 1) - 1; i++) for (const n of [-1, -w, -w - 1, -w + 1]) look(i, n);
    for (let i = w * (h - 1) - 2; i > w; i--) for (const n of [1, w, w + 1, w - 1]) look(i, n);
  }
  return source;
}
const fill = (data, source) => { for (let i = 0; i < source.length; i++) if (source[i] >= 0 && source[i] !== i) for (let c = 0; c < 3; c++) data[3 * i + c] = data[3 * source[i] + c]; };

/** Bends the folds at the seams. */
function bendFolds(data, of, source, w, h) {
  const seams = [], REACH = 5;
  for (const { index, P, N, T, U } of meshes) {
    const at = (i) => [P.getX(i), P.getY(i), P.getZ(i)].map((x) => Math.round(x * 2e5)).join(), edges = new Map();
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = index[t + k], b = index[t + (k + 1) % 3], [p, q] = [at(a), at(b)], key = p < q ? `${p}|${q}` : `${q}|${p}`;
      (edges.get(key) ?? edges.set(key, []).get(key)).push(p < q ? [a, b] : [b, a]);
    }
    for (const e of edges.values()) {
      if (e.length !== 2 || (spot(U.getX(e[0][0]), U.getY(e[0][0])) === spot(U.getX(e[1][0]), U.getY(e[1][0])) && spot(U.getX(e[0][1]), U.getY(e[0][1])) === spot(U.getX(e[1][1]), U.getY(e[1][1])))) continue;
      const long = Math.max(...e.map(([a, b]) => Math.hypot((U.getX(a) - U.getX(b)) * w, (U.getY(a) - U.getY(b)) * h))), n = Math.max(1, Math.ceil(long));
      for (let j = 0; j < n; j++) {
        const s = (j + .5) / n, v = new Vector3(), mix = (A, a, b) => new Vector3().fromBufferAttribute(A, a).multiplyScalar(1 - s).addScaledVector(v.fromBufferAttribute(A, b), s).normalize();
        seams.push(e.map(([a, b]) => {
          const z = mix(N, a, b), x = mix(T, a, b);
          return { x, y: z.clone().cross(x).multiplyScalar(-T.getW(a)), z, u: (U.getX(a) * (1 - s) + U.getX(b) * s) * w - .5, v: (U.getY(a) * (1 - s) + U.getY(b) * s) * h - .5, id: piece(U, a) };
        }));
      }
    }
  }
  const read = (u, v) => {
    const X = Math.floor(u), Y = Math.floor(v), r = [0, 0, 0];
    for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const k = (dx ? u - X : 1 - u + X) * (dy ? v - Y : 1 - v + Y), i = 3 * (Math.min(h - 1, Math.max(0, Y + dy)) * w + Math.min(w - 1, Math.max(0, X + dx))); for (let c = 0; c < 3; c++) r[c] += k * data[i + c]; }
    return r;
  };
  const lit = (f, m) => new Vector3().addScaledVector(f.x, m[0]).addScaledVector(f.y, m[1]).addScaledVector(f.z, m[2]).normalize();
  for (let round = 0; round <= 24; round++) {
    const sum = new Float32Array(3 * w * h), share = new Float32Array(w * h), most = new Float32Array(w * h), apart = [];
    for (const pair of seams) {
      const seen = pair.map((f) => read(f.u, f.v)), n = pair.map((f, k) => lit(f, seen[k])), both = n[0].clone().add(n[1]).normalize();
      apart.push(n[0].angleTo(n[1]) * 180 / Math.PI);
      pair.forEach((f, k) => {
        const l = Math.hypot(...seen[k]), want = [both.dot(f.x) * l, both.dot(f.y) * l, Math.max(.05, both.dot(f.z)) * l], X = Math.round(f.u), Y = Math.round(f.v);
        for (let y = Math.max(0, Y - REACH); y <= Math.min(h - 1, Y + REACH); y++) for (let x = Math.max(0, X - REACH); x <= Math.min(w - 1, X + REACH); x++) {
          const i = y * w + x, d = Math.hypot(x - f.u, y - f.v) / REACH;
          if (of[i] !== f.id || d >= 1) continue;
          const near = (1 - d) ** 2, g = near ** 3;
          for (let c = 0; c < 3; c++) sum[3 * i + c] += (want[c] - seen[k][c]) * g;
          share[i] += g;
          most[i] = Math.max(most[i], near);
        }
      });
    }
    if (round % 8 === 0) { apart.sort((a, b) => a - b); console.log('round', round, 'seams apart by', apart[apart.length >> 1].toFixed(1), 'degrees, the worst tenth by', apart[Math.floor(apart.length * .9)].toFixed(1)); }
    for (let i = 0; i < w * h; i++) if (share[i]) {
      const l = [0, 1, 2].map((c) => data[3 * i + c] + sum[3 * i + c] / share[i] * most[i]), n = Math.hypot(...l) || 1;
      for (let c = 0; c < 3; c++) data[3 * i + c] = l[c] / n;
    }
    fill(data, source);
  }
}

for (const t of root.listTextures()) {
  const { data, info } = await sharp(t.getImage()).removeAlpha().raw().toBuffer({ resolveWithObject: true }), { width: w, height: h } = info, of = map(w, h), source = nearest(of, w, h), folds = /normal/.test(t.getName());
  if (folds) {
    const n = Float32Array.from(data, (x) => x / 127.5 - 1);
    fill(n, source);
    bendFolds(n, of, source, w, h);
    n.forEach((x, i) => { data[i] = Math.round(Math.min(255, Math.max(0, (x + 1) * 127.5))); });
  } else fill(data, source);
  t.setImage(new Uint8Array(await sharp(data, { raw: { width: w, height: h, channels: 3 } }).webp({ quality: folds ? 94 : 88, effort: 6, smartSubsample: folds }).toBuffer()));
}
root.setExtras({ ...root.getExtras(), seams: true });
await io.write(to, doc);
