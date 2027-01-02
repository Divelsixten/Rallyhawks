// node --import tsx tools/convert/horse.ts model.glb public/data/horses.bin
// Makes the light horse of the steppe out of the Akhal-Teke stallion by animalanimator.com (see CREDITS.md): three levels
// of detail whose coat is four values per vertex instead of textures, a mane and a tail of single locks, and the
// skeleton's movements as a table of matrices, one row per frame, which the vertex shader reads (src/world/horses.ts).
import { NodeIO, type Accessor, type Node } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { writeFileSync } from 'node:fs';
import sharp from 'sharp';
import * as THREE from 'three';
import { mulberry32 } from '../../src/world/numbers';

const [, , from, to] = process.argv;
const TRIANGLES = [7000, 2200, 520];
await MeshoptSimplifier.ready;
const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(from), root = doc.getRoot();

// ---------------------------------------------------------------- the skeleton

const made = new Map<Node, THREE.Object3D>();
const copy = (n: Node): THREE.Object3D => {
  const o = new THREE.Object3D();
  o.name = n.getName();
  o.position.fromArray(n.getTranslation());
  o.quaternion.fromArray(n.getRotation());
  o.scale.fromArray(n.getScale());
  made.set(n, o);
  for (const c of n.listChildren()) o.add(copy(c));
  return o;
};
const scene = new THREE.Object3D();
for (const n of root.listScenes()[0].listChildren()) scene.add(copy(n));
scene.updateMatrixWorld(true);
const skin = root.listSkins()[0], joints = skin.listJoints(), inverse = skin.getInverseBindMatrices()!.getArray()!;
const short = (n: string) => n.replace(/^DEF-/, '').replace(/_\d+$/, '');
const names = joints.map((j) => short(j.getName()));
const bone = (name: string) => made.get(joints[names.indexOf(name)])!;
// the face moves as one; only the jaw chews
const FACE = /lip|nostril|lid|eye|brow|cheek|chin|larynx|tongue|muzzle|root/i;
const parentOf = (i: number) => joints.findIndex((j) => j.listChildren().includes(joints[i]));
const keeps = names.map((n) => !FACE.test(n)), kept = names.map((_, i) => i).filter((i) => keeps[i]);
const slot = names.map((_, i) => { let k = i; while (k >= 0 && !keeps[k]) k = parentOf(k); return Math.max(0, kept.indexOf(k)); });

// ---------------------------------------------------------------- the body: welded, with its colours in the vertices

interface Vertex { p: number[]; n: number[]; c: number[]; j: number[]; w: number[] }
const vertices: Vertex[] = [], faces: number[] = [], byPlace = new Map<string, number>(), counts: number[] = [];
const picture = async (image: Uint8Array) => { const { data, info } = await sharp(image).blur(1.5).removeAlpha().raw().toBuffer({ resolveWithObject: true }); return { data, w: info.width, h: info.height }; };
const meshes = root.listNodes().filter((n) => n.getMesh() && n.getSkin()).map((n) => n.getMesh()!);
const linear = (v: number) => (v / 255) ** 2.2;
const skins = meshes.flatMap((m) => m.listPrimitives()).filter((p) => /Baked/.test(p.getMaterial()!.getName()));
const coat = await picture(skins[0].getMaterial()!.getBaseColorTexture()!.getImage()!);
for (const prim of skins) {
  const get = (k: string) => prim.getAttribute(k) as Accessor, P = get('POSITION'), N = get('NORMAL'), T = get('TEXCOORD_0'), J = get('JOINTS_0'), W = get('WEIGHTS_0');
  const own = Array.from({ length: P.getCount() }, (_, i) => {
    const p = P.getElement(i, []), n = N.getElement(i, []) as number[], [u, v] = T.getElement(i, [0, 0]), key = p.map((x) => Math.round(x * 2e4)).join();
    const at = 3 * (Math.min(coat.w - 1, Math.max(0, Math.floor(u * coat.w))) + coat.w * Math.min(coat.h - 1, Math.max(0, Math.floor(v * coat.h))));
    const c = [0, 1, 2].map((k) => linear(coat.data[at + k]));
    let k = byPlace.get(key);
    if (k === undefined) {
      byPlace.set(key, k = vertices.length);
      vertices.push({ p, n: [0, 0, 0], c: [0, 0, 0], j: J.getElement(i, []), w: W.getElement(i, []) });
      counts.push(0);
    }
    for (let q = 0; q < 3; q++) { vertices[k].n[q] += n[q]; vertices[k].c[q] += c[q]; }
    counts[k]++;
    return k;
  });
  const I = prim.getIndices()!;
  for (let t = 0; t < I.getCount(); t += 3) {
    const [a, b, c] = [own[I.getScalar(t)], own[I.getScalar(t + 1)], own[I.getScalar(t + 2)]];
    if (a !== b && b !== c && a !== c) faces.push(a, b, c);
  }
}
const sat = (v: number) => Math.min(1, Math.max(0, v)), smooth = (a: number, b: number, v: number) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };
vertices.forEach((v, i) => { v.c = v.c.map((x) => x / counts[i]); const l = Math.hypot(...v.n) || 1; v.n = v.n.map((x) => x / l); });
// a light hand over the colours: the scan's specks are smaller than a vertex
const near: Set<number>[] = vertices.map(() => new Set());
for (let t = 0; t < faces.length; t += 3) for (let q = 0; q < 3; q++) { near[faces[t + q]].add(faces[t + (q + 1) % 3]); near[faces[t + (q + 1) % 3]].add(faces[t + q]); }
for (let pass = 0; pass < 3; pass++) { const old = vertices.map((v) => v.c); vertices.forEach((v, i) => { const all = [...near[i]]; v.c = v.c.map((x, q) => (x + all.reduce((s, k) => s + old[k][q], 0)) / (1 + all.length)); }); }
/** Brightness of the plain coat there, how far it belongs to the dark points, how far to the white socks, what it is made of (0 coat, .5 hair, 1 eye). */
const BROWN = .1;
const coatOf = ([r, g, b]: number[]): number[] => {
  const light = r * .35 + g * .5 + b * .15, grey = 1 - (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(r, g, b, 1e-4);
  const white = smooth(.2, .36, light) * smooth(.15, .5, grey), dark = 1 - smooth(.022, .07, light);
  return [sat(light / BROWN / 2 * (1 - white) + white * .5), dark * (1 - white), white, 0];
};

// ---------------------------------------------------------------- hair

const r = mulberry32(1881);
interface Shape { v: Vertex[]; f: number[] }
const nearest = (p: number[]) => { let best = Infinity, k = 0; vertices.forEach((v, i) => { const d = (v.p[0] - p[0]) ** 2 + (v.p[1] - p[1]) ** 2 + (v.p[2] - p[2]) ** 2; if (d < best) { best = d; k = i; } }); return vertices[k]; };
/** A flat, tapering lock along points. */
function lock(out: Shape, points: THREE.Vector3[], side: THREE.Vector3, wide: number, skinOf: (i: number) => Vertex, tone: number): void {
  const first = out.v.length, n = points.length;
  points.forEach((p, i) => {
    const t = i / (n - 1), half = wide * (i === n - 1 ? .08 : (1 - t * .55)) / 2, s = skinOf(i), along = new THREE.Vector3().subVectors(points[Math.min(n - 1, i + 1)], points[Math.max(0, i - 1)]).normalize();
    const face = new THREE.Vector3().crossVectors(along, side).normalize();
    for (const q of [-1, 1]) {
      const at = p.clone().addScaledVector(side, q * half), normal = face.clone().addScaledVector(side, q * .55).normalize();
      out.v.push({ p: at.toArray(), n: normal.toArray(), c: [sat(tone * (.8 + .3 * t)), 1, 0, .5], j: s.j, w: s.w });
    }
    if (i) { const a = first + 2 * i - 2; out.f.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  });
}
const crest: THREE.Vector3[] = [];
for (let z = .48; z <= 1.1; z += .02) {
  let top = -1, best: Vertex | null = null;
  for (const v of vertices) if (Math.abs(v.p[0]) < .035 && Math.abs(v.p[2] - z) < .02 && v.p[1] > top) { top = v.p[1]; best = v; }
  if (best) crest.push(new THREE.Vector3(0, top, z));
}
function mane(locks: number, steps: number, wide: number): Shape {
  const out: Shape = { v: [], f: [] };
  for (let i = 0; i < locks; i++) {
    const t = Math.pow(i / (locks - 1), .95), q = t * (crest.length - 1), a = crest[Math.floor(q)], b = crest[Math.min(crest.length - 1, Math.ceil(q))], base = a.clone().lerp(b, q % 1);
    const side = r() < .86 ? 1 : -1, long = (.15 + .2 * Math.sin(Math.PI * Math.min(1, t * .8 + .15))) * (.75 + .5 * r()), drift = (r() - .65) * .12;
    const points = Array.from({ length: steps + 1 }, (_, k) => { const u = k / steps, out = Math.sin(Math.min(1, u * 1.7) * Math.PI / 2); return new THREE.Vector3(side * (.012 + .085 * out + .02 * r() * u), base.y + .03 * Math.sin(Math.PI * Math.min(1, u * 2.2)) - long * u * u * .55 - long * .45 * u, base.z + drift * u + long * .05 * u); });
    const s = nearest(base.toArray());
    lock(out, points, new THREE.Vector3(0, .25, 1).normalize(), wide * (.8 + .5 * r()), () => s, .35 + .5 * r());
  }
  return out;
}
const TAIL = ['tail_01', 'tail_02', 'tail_03', 'tail_04', 'tail_05', 'tail_06', 'tail_07', 'tail_hair_01', 'tail_hair_02', 'tail_hair_03', 'tail_hair_04'];
const bindPlace = (name: string) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().fromArray(inverse, 16 * names.indexOf(name)).invert());
const dock = TAIL.map(bindPlace);
console.log('tail', dock.map((p) => p.toArray().map((v) => +v.toFixed(2)).join(' ')).join(' | '), 'crest', crest.length);
function tail(locks: number, steps: number, wide: number): Shape {
  const out: Shape = { v: [], f: [] }, line = new THREE.CatmullRomCurve3([...dock, dock[dock.length - 1].clone().multiplyScalar(2).sub(dock[dock.length - 2])]);
  for (let i = 0; i < locks; i++) {
    const start = .1 + .45 * r() ** 1.3, end = Math.min(1, start + .45 + .35 * r()), turn = r() * Math.PI * 2, away = .02 + .035 * r();
    const points = Array.from({ length: steps + 1 }, (_, k) => { const u = k / steps, t = start + (end - start) * u, p = line.getPoint(t); return p.add(new THREE.Vector3(Math.cos(turn), Math.sin(turn) * .8, 0).multiplyScalar(.014 + away * Math.sin(Math.PI * Math.min(.8, u * .9)))); });
    const s = new THREE.Vector3(-Math.sin(turn), Math.cos(turn) * .5, 0).normalize();
    lock(out, points, s, wide * (.8 + .5 * r()), (k) => { const q = (start + (end - start) * k / steps) * (TAIL.length), a = Math.min(TAIL.length - 1, Math.floor(q)), b = Math.min(TAIL.length - 1, a + 1); return { p: [], n: [], c: [], j: [names.indexOf(TAIL[a]), names.indexOf(TAIL[b]), 0, 0], w: [1 - q % 1, q % 1, 0, 0] }; }, .3 + .55 * r());
  }
  return out;
}
const eyes = (): Shape => {
  const out: Shape = { v: [], f: [] };
  for (const name of ['eye.L', 'eye.R']) {
    const c = bindPlace(name), ball = new THREE.IcosahedronGeometry(.031, 1), p = ball.getAttribute('position'), first = out.v.length, head = names.indexOf('head');
    for (let i = 0; i < p.count; i++) { const q = new THREE.Vector3().fromBufferAttribute(p, i); out.v.push({ p: q.clone().add(c).toArray(), n: q.normalize().toArray(), c: [.1, 1, 0, 1], j: [head, 0, 0, 0], w: [1, 0, 0, 0] }); out.f.push(first + i); }
  }
  return out;
};

// ---------------------------------------------------------------- levels of detail

const positions = Float32Array.from(vertices.flatMap((v) => v.p)), attributes = Float32Array.from(vertices.flatMap((v) => [...v.n, ...coatOf(v.c).slice(0, 3)]));
const levels = TRIANGLES.map((count, level) => {
  const [index, error] = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(faces), positions, 3, attributes, 6, [.25, .25, .25, .25, .35, .35], null, count * 3, 1, ['Prune'] as never);
  const hair = [[mane(64, 4, .05), tail(40, 6, .035)], [mane(26, 3, .09), tail(14, 4, .07)], [mane(9, 2, .2), tail(5, 3, .13)]][level], parts = level ? hair : [...hair, eyes()];
  const all: Vertex[] = [], f: number[] = [], to = new Map<number, number>();
  for (const i of index) { let k = to.get(i); if (k === undefined) { to.set(i, k = all.length); all.push({ ...vertices[i], c: coatOf(vertices[i].c) }); } f.push(k); }
  for (const part of parts) { const first = all.length; all.push(...part.v); f.push(...part.f.map((i) => i + first)); }
  console.log('level', level, 'triangles', f.length / 3, 'vertices', all.length, 'error', error.toFixed(4));
  return { all, f };
});

// ---------------------------------------------------------------- the movements

const mixer = new THREE.AnimationMixer(scene);
const clips = Object.fromEntries(root.listAnimations().map((a) => [a.getName(), new THREE.AnimationClip(a.getName(), -1, a.listChannels().filter((c) => c.getTargetPath() !== 'weights' && made.has(c.getTargetNode()!)).map((c) => {
  const s = c.getSampler()!, o = made.get(c.getTargetNode()!)!, path = c.getTargetPath(), Kind = path === 'rotation' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
  return new Kind(`${o.uuid}.${path === 'rotation' ? 'quaternion' : path === 'translation' ? 'position' : 'scale'}`, Array.from(s.getInput()!.getArray()!), Array.from(s.getOutput()!.getArray()!));
}))]));
const pose = (name: string, t: number) => { mixer.stopAllAction(); mixer.clipAction(clips[name]).play(); mixer.setTime(t); scene.updateMatrixWorld(true); };
/** Turn a bone about the horse's own sideways axis (rad, + = nose down). */
const pitch = (o: THREE.Object3D, by: number) => {
  const parent = new THREE.Quaternion(), x = new THREE.Vector3(1, 0, 0);
  o.parent!.getWorldQuaternion(parent);
  x.applyQuaternion(parent.invert());
  o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(x, by));
  o.updateMatrixWorld(true);
};
const place = (name: string) => new THREE.Vector3().setFromMatrixPosition(bone(name).matrixWorld);
const NECK = ['neck_01', 'neck_02', 'neck_03', 'neck_04', 'neck_05'], SHARE = [.3, .24, .18, .14, .14];
const bend = (by: number, head: number) => { NECK.forEach((n, i) => pitch(bone(n), by * SHARE[i])); pitch(bone('head'), head); };
/** The period of a walk cycle (s), and how fast the ground passes under the hooves (m/s). */
function gait(name: string, guess: number): { time: number; speed: number } {
  const time = clips[name].duration / Math.round(clips[name].duration / guess), HOOVES = ['fore_hoof.L', 'fore_hoof.R', 'hind_hoof.L', 'hind_hoof.R'], tracks = HOOVES.map(() => [] as THREE.Vector3[]), n = 60;
  for (let i = 0; i <= n; i++) { pose(name, i / n * time); HOOVES.forEach((h, k) => tracks[k].push(place(h))); }
  const ends = tracks.map((t) => t[0].distanceTo(t[n]).toFixed(3)), speeds: number[] = [];
  for (const t of tracks) { const low = Math.min(...t.map((p) => p.y)); for (let i = 0; i < n; i++) if (t[i].y < low + .025 && t[i + 1].y < low + .025) speeds.push((t[i].z - t[i + 1].z) * n / time); }
  speeds.sort((a, b) => a - b);
  console.log(name, 'cycle', time.toFixed(3), 'closes to', ends.join(' '), 'ground speed', speeds[speeds.length >> 1].toFixed(2));
  return { time, speed: speeds[speeds.length >> 1] };
}
const trot = gait('Trot', +(process.env.TROT ?? .733)), gallop = gait('Run_Gallop', .5);
/** The model rests with its mouth ajar. */
const SHUT = -.11;
const rows: number[] = [], table: Record<string, { first: number; frames: number; time: number; speed: number }> = {};
const take = (name: string, frames: number, time: number, speed: number, at: (t: number) => void) => {
  table[name] = { first: rows.length / (kept.length * 12), frames, time, speed };
  for (let i = 0; i < frames; i++) {
    at(i / frames * time);
    pitch(bone('jaw'), SHUT);
    for (const k of kept) { const m = new THREE.Matrix4().multiplyMatrices(made.get(joints[k])!.matrixWorld, new THREE.Matrix4().fromArray(inverse, 16 * k)).elements; rows.push(m[0], m[4], m[8], m[12], m[1], m[5], m[9], m[13], m[2], m[6], m[10], m[14]); }
  }
};
const CHEW = clips.Chewing.duration;
// grazing: the neck goes down until the lips are in the grass, and wanders a little while the jaw works
pose('Chewing', 0);
const LOW = [.55, .3, .1, .05, 0];
const reach = (by: number, turn = 0) => {
  pitch(bone('spine_03'), .12);
  for (const s of ['scapula.L', 'scapula.R']) pitch(bone(s), -.12);
  NECK.forEach((n, i) => pitch(bone(n), by * LOW[i]));
  pitch(bone('head'), -by * .62 + turn);
};
let lo = 0, hi = 2;
for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; pose('Chewing', 0); reach(m); if (place('lip_lower.C').y > .1) lo = m; else hi = m; }
console.log('graze bend', lo.toFixed(2), 'lips at', place('lip_lower.C').toArray().map((v) => v.toFixed(2)).join(' '));
const graze = lo;
take('graze', 72, CHEW, 0, (t) => { pose('Chewing', t); const u = t / CHEW * Math.PI * 2, by = graze - .05 + .05 * Math.sin(u * 2 + 1) + .03 * Math.sin(u * 5); reach(by, .05 * Math.sin(u * 3)); });
take('stand', 72, CHEW, 0, (t) => { pose('Chewing', t); bend(-.42, .3); });
take('trot', 24, trot.time, trot.speed, (t) => pose('Trot', t));
take('gallop', 24, gallop.time, gallop.speed, (t) => { pose('Run_Gallop', t); });

// ---------------------------------------------------------------- the file: a length, a JSON head, then the arrays one after the other

const parts: Uint8Array[] = [];
let size = 0;
const put = (a: ArrayBufferView) => { const at = size, b = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), pad = (4 - b.length % 4) % 4; parts.push(b, new Uint8Array(pad)); size += b.length + pad; return at; };
const half = Uint16Array.from(rows, THREE.DataUtils.toHalfFloat), UNIT = 3; // metres that a position's 1 stands for
const head = {
  bones: kept.length, clips: table, rows: rows.length / (kept.length * 12), poses: put(half), unit: UNIT,
  levels: levels.map(({ all, f }) => ({
    count: all.length, indices: f.length,
    index: put(Uint16Array.from(f)),
    position: put(Int16Array.from(all.flatMap((v) => [...v.p.map((x) => Math.round(x / UNIT * 32767)), 0]))),
    normal: put(Int8Array.from(all.flatMap((v) => [...v.n.map((x) => Math.round(x * 127)), 0]))),
    coat: put(Uint8Array.from(all.flatMap((v) => v.c.map((x) => Math.round(sat(x) * 255))))),
    joints: put(Uint8Array.from(all.flatMap((v) => v.j.map((k) => slot[k])))),
    weights: put(Uint8Array.from(all.flatMap((v) => { const s = v.w.reduce((a, b) => a + b, 0), w = v.w.map((x) => Math.round(x / s * 255)); w[0] += 255 - w.reduce((a, b) => a + b, 0); return w; }))),
  })),
};
const text = new TextEncoder().encode(JSON.stringify(head)), lead = new Uint8Array(4 + Math.ceil(text.length / 4) * 4).fill(32);
new DataView(lead.buffer).setUint32(0, lead.length - 4, true);
lead.set(text, 4);
writeFileSync(to, Buffer.concat([lead, ...parts]));
console.log('bones', kept.length, 'rows', head.rows, 'bytes', lead.length + size, JSON.stringify(table));
