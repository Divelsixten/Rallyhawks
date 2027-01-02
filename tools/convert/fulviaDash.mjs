// After fulvia.mjs, once: the cockpit of the Lancia as it left the factory, and a whole roll cage.
// The mahogany board with its big instruments, the black leather round it, the wooden steering wheel, oval pedals, pleated
// seats; and for the rallies the feet, door bars, harness bar, plates and padding of the cage.
// SHARP=<path of sharp> [DARK=1: without working out the light] node tools/convert/fulviaDash.mjs fulvia.glb public/assets/cars/fulvia.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Matrix4, Vector3 } from 'three';
import { lightCabin, CABIN } from './cabinLight.mjs';
import { add, bar, block, both, cross, flat, LACQUER, LEATHER, mesh, mul, NAMES, PAINT, pictures, PLASTIC, quad, ray, RIM, SEAT, sheet, sign, sub, turned, unit, WOOD, WRINKLE } from './fulviaCabin.mjs';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot();
if (root.getExtras().cockpit) throw new Error('this cockpit is finished already');
await doc.transform(dequantize({ pattern: /^((?!JOINTS_|_LIGHT).)*$/ }));

// ---------------------------------------------------------------- what is there, in the car's own coordinates
const SKIN = /^(carcass_2108R|carcass_2)$/, groups = new Map(), nodes = [];
for (const node of root.listNodes()) {
  const material = node.getMesh()?.listPrimitives()[0].getMaterial(), group = node.getName().split('.')[0];
  if (!material || !(CABIN.test(material.getName()) || SKIN.test(material.getName())) || /^(wheel|hub)/.test(group)) continue;
  const p = node.getMesh().listPrimitives()[0], m = new Matrix4().fromArray(node.getWorldMatrix()), turn = new Matrix4().extractRotation(m), v = new Vector3(), g = { position: [], normal: [], uv: [[]], index: [...p.getIndices().getArray()], kind: [] };
  const P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), U = p.getAttribute('TEXCOORD_0'), L = p.getAttribute('_LIGHT');
  for (let i = 0; i < P.getCount(); i++) {
    g.position.push(v.fromArray(P.getElement(i, [])).applyMatrix4(m).toArray());
    g.normal.push(v.fromArray(N.getElement(i, [])).applyMatrix4(turn).normalize().toArray());
    const [s, t] = U.getElement(i, []);
    g.uv[0].push([s > 1 ? s - 1 / 16 : s, t]); // (there was one tone too many: the last lay beside the picture)
    g.kind.push(L ? Math.round(L.getElement(i, [])[3] * 15) : 0);
  }
  if (!groups.has(group)) groups.set(group, new Map());
  groups.get(group).set(material, g);
  if (CABIN.test(material.getName())) nodes.push({ node, material, g, group });
}
const slot = (name, group = 'body') => nodes.find((n) => n.group === group && n.material.getName() === name).g;
const toneOf = ([u, v]) => v < WOOD / 1024 ? 'wood' : v > .3125 ? 'sign' : NAMES[Math.floor(u * 16)];
/** Takes whole pieces away: `gone` is told the tone, the lowest and highest corner and the number of triangles. */
function strip(g, gone) {
  const up = g.position.map((_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, seen = new Map(), box = new Map(), tones = g.uv[0].map(toneOf);
  g.position.forEach((p, i) => { const k = p.map((v) => Math.round(v * 3000)).join() + tones[i]; if (seen.has(k)) up[top(i)] = top(seen.get(k)); else seen.set(k, i); });
  for (let t = 0; t < g.index.length; t += 3) for (const k of [1, 2]) up[top(g.index[t + k])] = top(g.index[t]);
  for (let t = 0; t < g.index.length; t++) {
    const i = g.index[t], r = top(i), b = box.get(r) ?? box.set(r, { tone: tones[i], low: [9, 9, 9], high: [-9, -9, -9], n: 0 }).get(r), p = g.position[i];
    b.n += 1 / 3;
    for (const k of [0, 1, 2]) { b.low[k] = Math.min(b.low[k], p[k]); b.high[k] = Math.max(b.high[k], p[k]); }
  }
  const away = new Set([...box].filter(([, b]) => gone(b.tone, b.low, b.high, b.n)).map(([r]) => r)), taken = [];
  const left = [];
  for (let t = 0; t < g.index.length; t += 3) if (away.has(top(g.index[t]))) taken.push([0, 1, 2].map((k) => g.position[g.index[t + k]])); else left.push(g.index[t], g.index[t + 1], g.index[t + 2]);
  g.index = left;
  return taken;
}
const trisOf = (g, tone) => { const out = []; for (let t = 0; t < g.index.length; t += 3) if (toneOf(g.uv[0][g.index[t]]) === tone) out.push([0, 1, 2].map((k) => g.position[g.index[t + k]])); return out; };
const put = (name, list, tone, kind, crease, group) => {
  const g = slot(name, group), n = mesh(list, tone, kind, crease), base = g.position.length;
  g.position.push(...n.position); g.normal.push(...n.normal); g.uv[0].push(...n.uv[0]); g.kind.push(...n.kind);
  for (const i of n.index) g.index.push(i + base);
};

const trim = slot('salon_1'), seats = slot('salon_2');
const shell = strip(trim, (tone, low, high) => tone === 'vinyl' && high[2] - low[2] > 1.2 && low[0] > .3);
strip(trim, (tone, low, high) => high[2] - low[2] > 1.1 && low[0] > .37 && low[1] > .77 && high[1] < .9); // the old board and its edges
strip(trim, (tone, low, high) => low[0] > .57 && high[0] < .71 && low[1] > .28 && high[1] < .45 && high[2] < -.22 && low[2] > -.49); // the pads of the pedals
slot('salon_3').index = [];
slot('salon_3', 'steering_wheel').index = [];
strip(seats, (tone) => tone === 'cord');
// what was blue plastic and brown cord is black leather
for (const g of [trim, seats]) g.uv[0].forEach((uv, i) => { const t = toneOf(uv); if (t === 'vinyl' || t === 'cord') g.kind[i] = LEATHER; });

const mix = (a, b, t) => a + (b - a) * t, ease = (t) => { const k = Math.min(Math.max(t, 0), 1); return k * k * (3 - 2 * k); };
/** A smooth line through points, n pieces between two. */
const smooth = (pts, n = 6) => { const at = (i) => pts[Math.min(Math.max(i, 0), pts.length - 1)], out = []; for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < n; k++) { const t = k / n, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]; out.push(b.map((_, q) => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3))); } out.push(at(pts.length - 1)); return out; };
/** A tube along a line, its ends closed by half a ball. */
const tube = (line, r, round = 12) => {
  const rings = [], n = line.length;
  let y = [0, 0, 0];
  line.forEach((p, i) => {
    const d = unit(sub(line[Math.min(i + 1, n - 1)], line[Math.max(i - 1, 0)]));
    if (!i) y = unit(cross(d, Math.abs(d[1]) < .9 ? [0, 1, 0] : [1, 0, 0]));
    const z = unit(cross(d, y)); y = cross(z, d);
    const ring = (far, k) => rings.push(Array.from({ length: round + 1 }, (_, j) => { const a = j / round * 2 * Math.PI; return add(add(p, mul(d, far)), add(mul(y, r * k * Math.cos(a)), mul(z, r * k * Math.sin(a)))); }));
    if (!i) for (const a of [1, .66, .33]) ring(-r * Math.sin(a * Math.PI / 2), Math.cos(a * Math.PI / 2));
    ring(0, 1);
    if (i === n - 1) for (const a of [.33, .66, 1]) ring(r * Math.sin(a * Math.PI / 2), Math.cos(a * Math.PI / 2));
  });
  return sheet((i, j) => rings[Math.round(i * (rings.length - 1))][Math.round(j * round)], rings.length - 1, round).filter(([a, b, c]) => Math.hypot(...cross(sub(b, a), sub(c, a))) > 1e-11);
};

// ---------------------------------------------------------------- the board: flat behind the instruments, leaning back
const LEAN = .36, OUT = [-Math.cos(LEAN), Math.sin(LEAN), 0], UP = [Math.sin(LEAN), Math.cos(LEAN), 0], END = .603;
/** Flat where the instruments and the switches are, bent between them and towards the doors. */
const deep = (z) => mix(.429, .4375, ease((z + .15) / .03)) - .014 * ease((z - .25) / .36) - .014 * ease((-z - .54) / .07);
const on = (y, z, far = 0) => add([deep(z) + Math.tan(LEAN) * (y - .84), y, z], mul(OUT, far));
const high = (z) => .897 - .04 * ease((Math.abs(z) - .535) / (END - .535)), low = (z) => mix(.77, .806, ease((z + .155) / .1)) + .02 * ease((-z - .545) / .058);
/** From left (i 0) to right, from the upper edge (j 0) to the lower one; `inside`: that far within its outline. */
const board = (i, j, inside, far) => {
  const z = (END - inside) * Math.sin((i - .5) * Math.PI), past = Math.max(0, Math.abs(z) - END + .024 + inside) / .024, a = high(z) - inside, b = low(z) + inside, half = (a - b) / 2, cut = Math.min(half, .024) * (1 - Math.sqrt(Math.max(0, 1 - past * past)));
  return on(mix(a - cut, b + cut, j), z, far);
};
const grain = ([, y, z]) => [.5 + z / 1.24, (10 + (WOOD - 20) * (.9 - y) / .135) / 1024, 1];
const COLS = 110, rim = (inside, far) => [...Array.from({ length: COLS + 1 }, (_, i) => board(i / COLS, 0, inside, far)), ...Array.from({ length: COLS + 1 }, (_, i) => board(1 - i / COLS, 1, inside, far))];
const edges = [[0, -.012], [0, .001], [.0009, .0031], [.0028, .004]].map(([inside, far]) => rim(inside, far));
put('salon_1', [
  ...sheet((i, j) => board(i, j, .0028, .004), COLS, 10),
  ...edges.slice(1).flatMap((b, k) => b.flatMap((p, i) => { const n = (i + 1) % b.length, a = edges[k]; return quad(a[i], a[n], b[n], p); })),
].filter(([a, b, c]) => Math.hypot(...cross(sub(b, a), sub(c, a))) > 1e-10), grain, LACQUER, 1);

// ---------------------------------------------------------------- black leather: the hood above, the roll below
const inFront = ([a, b, c]) => { const x = (a[0] + b[0] + c[0]) / 3, y = (a[1] + b[1] + c[1]) / 3, z = Math.abs(a[2] + b[2] + c[2]) / 3; return x < .485 && y > .768 && y < .945 && z < .575; };
const kept = shell.filter((t) => !inFront(t)), above = (x, z) => { const d = ray(shell, [x, 1.2, z], [0, -1, 0]); return d < .5 ? 1.2 - d : NaN; };
put('salon_1', kept, 'vinyl', LEATHER, .8);
const WIDE = .606, across = (i) => (i * 2 - 1) * WIDE;
const hood = Array.from({ length: 81 }, (_, i) => {
  const z = across(i / 80), h = high(z), x = on(h, z)[0];
  let y = above(.505, z); if (!(y > h + .02)) y = Math.max(h + .032, above(.47, z) || 0);
  const line = [[.515, y - .004], [.49, y + .004], [x - .012, h + .05], [x - .034, h + .043], [x - .042, h + .028], [x - .036, h + .0145], [x - .02, h + .0095], [x + .004, h + .0045], [x + .016, h - .004]];
  return smooth(line.map(([a, b]) => [a, b, z]), 3);
});
put('salon_1', sheet((i, j) => hood[Math.round(i * 80)][Math.round(j * (hood[0].length - 1))], 80, hood[0].length - 1), 'vinyl', LEATHER, 1.2);
// a seam along the hood, as the saddler left it
for (const k of [5, 7]) put('salon_1', tube(hood.filter((_, i) => i % 2 === 0).map((l) => add(l[k], [-.0004, .0006, 0])), .0011, 5), 'black', LEATHER);
const roll = Array.from({ length: 81 }, (_, i) => {
  const z = across(i / 80), l = low(z) + .024 * ease((Math.abs(z) - .575) / .03), p = on(l, z);
  return smooth([[p[0] + .012, l + .004, z], [p[0] - .005, l - .0015, z], [p[0] - .013, l - .008, z], [p[0] - .014, l - .019, z], [p[0] - .004, l - .03, z], [p[0] + .025, l - .037, z]], 3);
});
put('salon_1', sheet((i, j) => roll[Math.round(i * 80)][Math.round(j * (roll[0].length - 1))], 80, roll[0].length - 1), 'vinyl', LEATHER, 1.2);

// ---------------------------------------------------------------- instruments
const game = { dials: [], switches: {} }, r4 = (v) => +v.toFixed(4), FACE = .0045;
const DIALS = [['speed', -.477, .833, .0505], ['revs', -.209, .833, .0505], ['fuel', -.392, .8665, .0205], ['water', -.343, .8665, .0205], ['oil', -.294, .8665, .0205], ['oilTemp', .2065, .851, .0255]];
for (const [name, z, y, r] of DIALS) {
  const at = on(y, z, name === 'oilTemp' ? .0078 : FACE), k = r > .04 ? 1 : .62;
  // (that of the oil's heat stands on the black panel) a black funnel down to the face, a bright ring round it, a dark foot
  put('salon_3', turned(at, OUT, [[.0005, r - .001], [.0085 * k, r + .0012 * k], [.0095 * k, r + .002 * k]], 56), 'dark', PLASTIC, .5);
  put('salon_3', turned(at, OUT, [[.0095 * k, r + .002 * k], [.0108 * k, r + .0026 * k], [.0112 * k, r + .0038 * k], [.0102 * k, r + .0052 * k], [.007 * k, r + .0059 * k], [-.004, r + .006 * k]], 56), 'steel', PLASTIC, 1);
  put('salon_3', turned(at, OUT, [[-.0001, r + .0005], [-.0001, 0]], 40), 'dark', PLASTIC);
  put('salon_3', turned(at, OUT, [[-.0005, r + .006 * k], [-.0005, r + .0078 * k], [-.004, r + .0086 * k]], 48), 'black', PLASTIC);
  game.dials.push([name, at.map(r4), r]);
}
// the lamps between the big ones
const plate = (y, z, high, wide, far, thick, r, tone, kind) => put('salon_3', block(on(y, z, far), [thick, high, wide], r, -LEAN, 2), tone, kind, .6);
const LAMPS = { y: .8345, z: -.409, step: .0165 };
plate(LAMPS.y, LAMPS.z + 4 * LAMPS.step, .0165, .149, .0035, .005, .0022, 'dark', PLASTIC);
for (let i = 0; i < 9; i++) put('salon_3', turned(on(LAMPS.y, LAMPS.z + i * LAMPS.step, .006), OUT, [[-.001, .0064], [.0012, .0062], [.0014, .0052], [0, .0046]], 18), 'steel', PLASTIC);
game.signals = [on(LAMPS.y, LAMPS.z, .0066).map(r4), LAMPS.step];

// the black panel let into the wood
const PANEL = [-.121, .245], MID = .851;
plate(MID, (PANEL[0] + PANEL[1]) / 2, .0725, PANEL[1] - PANEL[0], .0035, .0055, .0026, 'steel', PLASTIC);
plate(MID, (PANEL[0] + PANEL[1]) / 2, .0695, PANEL[1] - PANEL[0] - .003, .0042, .0056, .0024, 'black', WRINKLE);
const SWITCH = [['lights', -.1, .0165, .0098], ['spots', -.0725, .0165, .0098], ['cabin', -.045, .0165, .0098], ['wipers', -.0105, .0125, .0125], ['washer', .0225, .0125, .0125], ['hazard', .0585, .0145, .0145]];
for (const [name, z, tall, wide] of SWITCH) {
  const at = on(MID, z, .0115), [u, v, s] = sign(name), face = (p, n) => { const d = sub(p, at); return Math.abs(n[0] * OUT[0] + n[1] * OUT[1]) > .8 ? [u + s * (.5 + d[2] / tall * .46), v + s * (.5 - (d[0] * UP[0] + d[1] * UP[1]) / tall * .46), 1] : flat('black'); };
  if (wide === tall) {
    put('salon_3', turned(on(MID, z, .0065), OUT, [[0, tall + .0036], [.0022, tall + .003], [.0024, tall + .0012], [.0005, tall + .0008]], 30), 'steel', PLASTIC, .8);
    put('salon_3', turned(on(MID, z, .0062), OUT, [[0, tall], [.0085, tall], [.0102, tall - .0016], [.0107, 0]], 30), face, PLASTIC, .5);
  } else {
    plate(MID, z, tall * 2 + .0075, wide * 2 + .0062, .0068, .004, .0017, 'steel', PLASTIC);
    plate(MID, z, tall * 2 + .0045, wide * 2 + .0032, .0074, .004, .0014, 'dark', PLASTIC);
    put('salon_3', block(at, [.0115, tall * 2, wide * 2], .0024, -LEAN, 2), face, PLASTIC, .5);
    // the ivory tip one pushes
    put('salon_3', block(on(MID + tall * .74, z, .0165), [.003, .0055, wide * 1.55], .0013, -LEAN, 2), 'ivory', PLASTIC, .6);
  }
  game.switches[name] = { at: on(MID, z, .0115).map(r4), size: [r4(tall * Math.cos(LEAN) + .0055 * Math.sin(LEAN)), wide] };
}
// gear and time
const SHOW = .1245;
plate(MID, SHOW, .037, .09, .007, .007, .0025, 'steel', PLASTIC);
plate(MID, SHOW, .0345, .0875, .0078, .007, .0022, 'dark', PLASTIC);
game.display = on(MID, SHOW, .0118).map(r4);

// "Fulvia", bent from one bright wire
const PEN = [
  [[3.2, 10.4], [1.2, 9.6], [1.8, 11.2], [5, 11.3], [9, 11], [11, 12]], [[6.4, 11.1], [5.3, 7], [4, 2.4], [2.2, .2], [.4, .8]], [[3, 6.2], [6, 6], [8, 6.8]],
  [[8.2, 4.6], [7.4, 1.6], [8.2, .1], [10, 1], [11.6, 4.6], [10.9, 1.4], [11.7, .1], [13, 1.2], [15.4, 7], [16.4, 11], [15.2, 11.6], [14.2, 7], [13.9, 1.6], [14.9, .1], [16.4, 1.2], [17.8, 4.6], [17.4, 1.2], [18.2, .1], [20, 1.8], [20.9, 4.5], [22.4, 4], [23.4, 4.5], [22.7, 1.6], [23.3, .1], [24.8, 1.2], [27.2, 4.3], [26, 4.7], [24.9, 2.4], [25.5, .2], [27.2, 1.4], [28.4, 4.4], [27.8, 1.2], [28.6, .1], [31, 1.6]], [[23.9, 7.2], [24.1, 7.5]],
];
for (const line of PEN) put('salon_3', tube(smooth(line.map(([a, b]) => on(.835 + b * .0032, .302 + a * .0056, .0062)), 5), .00125, 6), 'steel', PLASTIC, 1);

// ---------------------------------------------------------------- below the board
const front = (y, z) => -.3 + ray(shell, [-.3, y, z], [1, 0, 0]);
// the middle: leather with the lock, the grille, a knob and the ashtray
const C = [.404, .688, 0], tilt = .12, mid = (y, z, far) => [C[0] + Math.sin(tilt) * (y - C[1]) - far, y, z], plug = (p, line, tone, kind = PLASTIC, crease = .7) => put('salon_3', turned(p, [-1, .12, 0], line, 26), tone, kind, crease);
put('salon_1', block(add(C, [.014, 0, 0]), [.05, .142, .268], .012, -tilt, 4), 'vinyl', LEATHER, .9);
plug(mid(.735, -.095, .0105), [[0, .0165], [.004, .0165], [.006, .014], [.006, .0105], [.003, .0095], [.003, 0]], 'steel');
put('salon_3', block(mid(.735, -.095, .021), [.018, .011, .0022], .0009), 'steel', PLASTIC);
put('salon_3', block(mid(.735, -.095, .036), [.017, .02, .005], .002, 0, 2), 'black', PLASTIC);
{ const at = mid(.718, .012, .012), [u, v, s] = sign('heat'); // the grille
  put('salon_3', block(at, [.006, .058, .128], .0025, -tilt, 2), 'steel', PLASTIC);
  put('salon_3', block(add(at, [-.0008, 0, 0]), [.0062, .0545, .1245], .002, -tilt, 2), (p, n) => n[0] < -.7 ? [u + s * (.5 + (p[2] - at[2]) * 7.7), v + s * (.5 - (p[1] - at[1]) * 17.5), 1] : flat('black'), PLASTIC);
  for (let k = 0; k < 7; k++) put('salon_3', block(add(at, [-.0045 + (k - 3) * .00093, (k - 3) * .0077, 0]), [.0026, .0024, .118], .0009, .5), 'black', PLASTIC); }
plug(mid(.735, .108, .0105), [[0, .012], [.003, .011], [.004, .006], [.012, .006], [.014, .0115], [.024, .012], [.027, .0095], [.0275, 0]], 'steel');
put('salon_3', block(mid(.648, 0, .012), [.01, .034, .098], .0045, -tilt, 3), 'steel', PLASTIC, .8);
put('salon_3', block(mid(.66, 0, .019), [.007, .006, .034], .0025, -tilt, 2), 'steel', PLASTIC, .8);
plug(mid(.65, -.095, .0105), [[0, .01], [.003, .0095], [.004, .005], [.011, .005], [.013, .0095], [.02, .0095], [.022, 0]], 'black');
plug(mid(.65, .108, .0105), [[0, .01], [.003, .0095], [.004, .005], [.011, .005], [.013, .0095], [.02, .0095], [.022, 0]], 'black');
// the glove box and the handle above it
{ const at = [.428, .7, .372], lie = .22;
  put('salon_1', block(at, [.06, .092, .386], .012, lie, 4), 'vinyl', LEATHER, .9);
  put('salon_1', block(add(at, [-.0045, 0, 0]), [.06, .074, .362], .009, lie, 4), 'vinyl', LEATHER, .9);
  put('salon_3', block([.3885, .7235, .372], [.008, .016, .046], .003, lie, 3), 'steel', PLASTIC, .8);
  put('salon_3', turned([.3855, .7235, .372], [-1, .2, 0], [[0, .0055], [.003, .005], [.0035, 0]], 16), 'dark', PLASTIC);
  const grip = smooth([[.428, .783, .232], [.394, .785, .24], [.376, .786, .268], [.371, .786, .372], [.376, .786, .476], [.394, .785, .504], [.428, .783, .512]], 6);
  put('salon_1', tube(grip, .0105, 14), 'vinyl', LEATHER, 1.2);
  for (const z of [.236, .508]) put('salon_3', turned([.404, .7845, z], [-1, .05, 0], [[-.006, .0165], [.002, .016], [.004, .0125]], 20), 'steel', PLASTIC); }
// round vents at both ends
for (const side of [-1, 1]) {
  const at = [.406, .893, side * .573], way = unit([-1, .18, -side * .22]);
  put('salon_3', turned(at, way, [[-.02, .027], [.004, .0265], [.0065, .0245], [.006, .0215], [-.004, .0205]], 30), 'steel', PLASTIC, .8);
  put('salon_3', turned(at, way, [[-.0035, .021], [-.0035, 0]], 24), 'dark', PLASTIC);
  for (let k = -2; k <= 2; k++) put('salon_3', block(add(at, [-.0005 + k * .0013, k * .0074, 0]), [.009, .0018, 2 * Math.sqrt(.0195 ** 2 - (k * .0074) ** 2)], .0007, .35), 'black', PLASTIC);
  put('salon_3', turned(at, way, [[.001, .0045], [.005, .004], [.006, 0]], 14), 'steel', PLASTIC);
}

// ---------------------------------------------------------------- steering wheel and column (src/car/shape.ts knows where it is)
const WHEEL = { at: [.2715, .8249, -.343], tilt: .319, rim: .166, thick: .0138 }, axis = [Math.cos(WHEEL.tilt), -Math.sin(WHEEL.tilt), 0], rise = [Math.sin(WHEEL.tilt), Math.cos(WHEEL.tilt), 0];
/** far: along the column, away from the driver; a: angle, 0 = right, a quarter turn = up. */
const wheel = (far, r, a) => add(WHEEL.at, add(mul(axis, far), add(mul(rise, r * Math.sin(a)), [0, 0, r * Math.cos(a)])));
const steer = (list, tone, kind, crease) => put('salon_3', list, tone, kind, crease, 'steering_wheel'), TAU = 2 * Math.PI;
{ // the rim: two lengths of wood, the grain along it, hollows for the fingers on the far side
  const ROUND = 96, TUBE = 16, hold = (i, j) => { const a = i * TAU, b = j * TAU, back = Math.max(0, Math.cos(b)), t = WHEEL.thick * (1 - .09 * back * (.5 + .5 * Math.cos(a * 36))); return wheel(t * Math.cos(b), WHEEL.rim + t * Math.sin(b), a); };
  const where = (p) => { const d = sub(p, WHEEL.at), y = d[0] * rise[0] + d[1] * rise[1], a = Math.atan2(y, d[2]), b = Math.atan2(Math.hypot(y, d[2]) - WHEEL.rim, d[0] * axis[0] + d[1] * axis[1]); return [.02 + .96 * Math.abs(a) / Math.PI, (RIM[0] + 4 + (RIM[1] - RIM[0] - 8) * Math.abs(b) / Math.PI) / 1024, 1]; };
  steer(sheet((i, j) => hold(i, j), ROUND, TUBE), where, LACQUER, 1.3);
  // a thin bright ring let into the inside
  steer(sheet((i, j) => { const a = i * TAU, b = j * TAU; return wheel(.0016 * Math.cos(b), WHEEL.rim - WHEEL.thick - .0002 + .0016 * Math.sin(b), a); }, ROUND, 6), 'alu', PLASTIC, 1.3);
}
const SPOKES = [Math.PI + .2, -.2], HUB = .03;
for (const a of SPOKES) {
  const c = Math.cos(a), s = Math.sin(a), at = (r, w, far) => { const y = s * r + c * w, z = c * r - s * w; return add(WHEEL.at, add(mul(axis, far), add(mul(rise, y), [0, 0, z]))); };
  const half = (t) => .0155 + .0055 * (2 * t - 1) ** 2 + .006 * ease((t - .88) / .12), far = (t) => HUB * (1 - ease(t * .96)) + .002, THICK = .0021, line = [[-1, .6], [-.95, 1], [.95, 1], [1, .6], [1, -.6], [.95, -1], [-.95, -1], [-1, -.6]];
  const profile = (i, j) => { const t = i, [w, d] = line[Math.round(j * 8) % 8], r = mix(.02, WHEEL.rim - .006, t); return at(r, w * half(t), far(t) + d * -THICK); };
  steer(sheet(profile, 18, 8), 'alu', PLASTIC, .5);
  for (const t of [.9]) for (const w of [-.55, .55]) steer(turned(at(mix(.02, WHEEL.rim - .006, t), w * half(t), far(t) - THICK), mul(axis, -1), [[0, .0032], [.0012, .0028], [.0016, 0]], 10), 'steel', PLASTIC);
}
const hubAt = (far) => add(WHEEL.at, mul(axis, far)), toward = mul(axis, -1);
steer(turned(hubAt(HUB), toward, [[-.02, .034], [.002, .047], [.0045, .047], [.006, .0455]], 48), 'steel', PLASTIC, .6);
steer(turned(hubAt(HUB), toward, [[.005, .0455], [.011, .0435], [.0185, .037], [.023, .0285], [.0245, .0225]], 48), 'black', PLASTIC, 1);
steer(turned(hubAt(HUB), toward, [[.0235, .0232], [.0262, .0228], [.0268, .0212], [.0258, .0202]], 40), 'steel', PLASTIC, .8);
{ const at = hubAt(HUB - .0258), [u, v, s] = sign('badge'); steer(turned(at, toward, [[0, .0205], [.0012, .014], [.0018, 0]], 36), (p) => { const d = sub(p, at); return [u + s * (.5 + d[2] * 23.5), v + s * (.5 - (d[0] * rise[0] + d[1] * rise[1]) * 23.5), 1]; }, LACQUER, 1); }
// column: shroud, tube, stalks
put('salon_3', turned(hubAt(.052), axis, [[0, 0], [0, .03], [.004, .0335], [.05, .0345], [.1, .037], [.135, .039]], 32), 'black', LEATHER, .8);
put('salon_3', turned(hubAt(.0995), axis, [[0, .0385], [.0015, .0385], [.0025, .037]], 32), 'steel', PLASTIC);
for (const [side, up] of [[-1, .012], [1, .012], [-1, -.02]]) {
  const foot = add(hubAt(.075), [0, up * .5, side * .025]), tip = add(hubAt(.058), [0, up, side * .128]);
  put('salon_3', tube([foot, add(mul(add(foot, tip), .5), [.004, 0, 0]), tip], .0032, 8), 'steel', PLASTIC);
  put('salon_3', turned(add(tip, [0, 0, -side * .004]), [0, .1, side], [[0, .0035], [.003, .0055], [.02, .0068], [.026, .0058], [.028, 0]], 16), 'black', PLASTIC, .9);
}

// ---------------------------------------------------------------- pedals: oval pads of ribbed rubber in a bright frame
const pad = (at, lean, tall, wide) => {
  const out = [-Math.cos(lean), Math.sin(lean), 0], up = [Math.sin(lean), Math.cos(lean), 0], disc = (far, k, j) => add(at, add(mul(out, far), add(mul(up, tall * k * Math.sin(j * TAU)), [0, 0, wide * k * Math.cos(j * TAU)]))), ring = (line, n = 28) => sheet((i, j) => disc(...line[Math.round(i * (line.length - 1))], j), line.length - 1, n).filter(([a, b, c]) => Math.hypot(...cross(sub(b, a), sub(c, a))) > 1e-10);
  put('salon_1', ring([[-.006, 0], [-.006, .96], [-.003, 1], [.002, 1], [.0035, .97], [.0035, .9]]), 'alu', PLASTIC, .8);
  put('salon_1', ring([[.001, .9], [.0045, .89], [.0055, .84], [.0055, 0]]), 'rubber', PLASTIC, .8);
  for (let k = -3; k <= 3; k++) { const h = k * .25 * .95, w = wide * .8 * Math.sqrt(Math.max(.05, 1 - h * h / .8)); put('salon_1', block(add(at, add(mul(out, .0062), mul(up, h * tall))), [.0045, .0036, 2 * w], .0014, -lean), 'rubber', PLASTIC); }
};
for (const z of [-.445, -.35]) pad([.598, .405, z], .5, .034, .038);
{ const at = [.64, .362, -.262], lie = .62, up = [Math.sin(lie), Math.cos(lie), 0];
  put('salon_1', block(at, [.012, .182, .052], .005, -lie, 3), 'rubber', PLASTIC, .8);
  put('salon_1', block(add(at, [.004, -.003, 0]), [.012, .186, .056], .005, -lie, 2), 'alu', PLASTIC, .8);
  for (let k = -3; k <= 3; k++) put('salon_1', block(add(add(at, mul([-Math.cos(lie), Math.sin(lie), 0], .0065)), [up[0] * 0, 0, k * .0066]), [.003, .168, .0032], .001, -lie), 'rubber', PLASTIC); }

// ---------------------------------------------------------------- pleated leather in the seats and round the panels of the doors
const MIDDLE = .343, back = trisOf(seats, 'seat').filter((t) => t[0][2] > 0), nose = (y, z) => .2 - ray(back, [.2, y, z], [-1, 0, 0]), HALF = .138, PLEATS = 9;
const lift = (j, i, e) => { const edge = Math.min(ease(i / e), ease((1 - i) / e)) * Math.min(ease(j * PLEATS / .6), ease((1 - j) * PLEATS / .6)); return -.006 + edge * (.0085 + .0055 * Math.abs(Math.sin(j * PLEATS * Math.PI)) ** .6); };
// (the cushion is open in the middle; its shape as in fulviaCabin.mjs)
const cushion = (x, z) => { const a = Math.max(0, Math.abs(z - MIDDLE) / .232 - .6) / .4; return .43 + .024 * (x + .215) + .04 * Math.sin(a * Math.PI * .82) ** 1.5; };
for (const list of [
  sheet((i, j) => { const y = .475 + .385 * i, z = MIDDLE + HALF * (1 - 2 * j); return [nose(y, z) + lift(j, i, .07), y, z]; }, 22, PLEATS * 7),
  sheet((i, j) => { const x = .235 - .43 * i, z = MIDDLE + HALF * (1 - 2 * j); return [x, cushion(x, z) + lift(j, i, .07), z]; }, 18, PLEATS * 7),
]) { if (list.flat(2).some((v) => !Number.isFinite(v))) throw new Error('a pleat beside the seat'); put('salon_2', both(list), 'cord', LEATHER, 1.1); }
const card = trisOf(trim, 'vinyl').filter((t) => t[0][2] > .45 && t[0][2] < .66 && Math.abs(t[0][0]) < .56), wall = (x, y) => ray(card, [x, y, .2], [0, 0, 1]) + .2;
for (const x of [.445, -.465]) put('salon_1', both(tube([.548, .6, .646, .695, .744].map((y) => [x, y, .548 > wall(x, y) ? wall(x, y) - .004 : .552]), .0035, 6)), 'steel', PLASTIC);

// ---------------------------------------------------------------- the rest of the cage
const R = .0185, cage = (list, crease = 1) => put('tubes', both(list), 'cage', PAINT, crease), joint = (p, d, r = R) => cage(turned(p, d, [[-.006, r - .002], [-.003, r + .0026], [.003, r + .0026], [.006, r - .002]], 16));
// front legs go on down to the floor
cage(tube(smooth([[.49, .88, .566], [.522, .82, .562], [.54, .7, .55], [.548, .5, .543], [.55, .275, .54]], 4), R, 14));
// the door bars, over the sides of the seats and under the arms
cage(tube([[-.528, .575, .552], [-.3, .541, .541], [.1, .486, .539], [.547, .42, .541]], .0165, 14));
joint([-.515, .573, .551], [-1, .15, 0], .0165); joint([.53, .4225, .541], [1, -.15, 0], .0165);
// the bar the shoulder belts run over, and one across behind the dashboard
put('tubes', tube([[-.578, .854, -.555], [-.578, .854, 0], [-.578, .854, .555]], .0165, 14), 'cage', PAINT, 1);
joint([-.578, .854, .54], [0, 0, 1], .0165);
for (const [x, z] of [[.55, .536], [-.48, .556]]) { // feet: a plate with four bolts
  cage(block([x, .268, z - .012], [.1, .006, .078], .002), .5);
  joint([x, .276, z], [0, 1, 0]);
  for (const a of [-1, 1]) for (const b of [-1, 1]) put('tubes', both(turned([x + a * .038, .271, z - .012 + b * .029], [0, 1, 0], [[0, .0085], [.0015, .0085], [.0016, .0062], [.006, .0062], [.0062, 0]], 6)), 'steel', PAINT, .4);
}
// plates in the corners under the roof, drilled to save weight
const corner = (a, b, c) => { // a: the corner, b and c: how far it reaches along the two tubes
  const n = mul(unit(cross(b, c)), .0015), HOLE = .3, O = mul(add(b, c), .3), pts = (far) => { const out = []; for (let k = 0; k < 24; k++) { const t = k / 24 * 3, [p, q] = t < 1 ? [[0, 0, 0], b] : t < 2 ? [b, c] : [c, [0, 0, 0]]; out.push(add(add(a, far), add(mul(p, 1 - t % 1), mul(q, t % 1)))); } return out; };
  const hole = (far) => pts(far).map((p) => { const m = add(add(a, far), O), d = sub(p, m); return add(m, mul(unit(d), Math.hypot(...b) * HOLE * .72)); });
  const [p0, p1, h0, h1] = [pts(n), pts(mul(n, -1)), hole(n), hole(mul(n, -1))];
  cage(p0.flatMap((p, i) => { const j = (i + 1) % 24; return [...quad(p, p0[j], h0[j], h0[i]), ...quad(p1[j], p1[i], h1[i], h1[j]), ...quad(p0[j], p, p1[i], p1[j]), ...quad(h0[i], h0[j], h1[j], h1[i])]; }), .5);
};
corner([-.585, 1.212, .5], [.1, .012, -.006], [.008, -.1, .018]);
corner([-.6, 1.205, .478], [0, .006, -.1], [.02, -.1, .016]);
corner([.0, 1.222, .478], [-.1, .004, .006], [.002, .012, -.1]);
for (const [p, d] of [[[-.57, 1.222, .493], [1, .1, -.05]], [[-.02, 1.23, .485], [1, 0, 0]], [[.0, 1.235, .44], [0, 0, 1]], [[-.66, 1.185, .497], [1, .7, 0]]]) joint(p, d);
// foam where heads come near, held by ties (not on the front pillars: it would hide the road)
const foam = (line, r) => { const l = smooth(line, 5); put('tubes', both(tube(l, r, 14)), 'rubber', PLASTIC, 1); for (const k of [.14, .5, .86]) { const i = Math.round(k * (l.length - 1)), d = sub(l[Math.min(i + 1, l.length - 1)], l[Math.max(i - 1, 0)]); put('tubes', both(turned(l[i], d, [[-.003, r], [-.002, r + .0014], [.002, r + .0014], [.003, r]], 14)), 'black', PLASTIC); } };
foam([[-.46, 1.222, .49], [-.3, 1.229, .489], [-.13, 1.23, .488]], .0275);

// ---------------------------------------------------------------- pictures, light, and back into the file
const [colour, shine] = await pictures(sharp);
for (const t of root.listTextures()) { if (t.getName() === 'cabin') t.setImage(colour); if (t.getName() === 'cabin-gloss') t.setImage(shine); }
for (const { g, node } of nodes) { // corners nobody uses any more only cost time
  const used = new Map(), index = g.index.map((i) => { if (!used.has(i)) used.set(i, used.size); return used.get(i); }), keep = (list) => [...used.keys()].map((i) => list[i]);
  [g.position, g.normal, g.uv[0], g.kind, g.index] = [keep(g.position), keep(g.normal), keep(g.uv[0]), keep(g.kind), index];
  if (g.position.flat().some((v) => !Number.isFinite(v))) throw new Error(`${node.getName()}: a corner nowhere`);
}
if (!process.env.DARK) await lightCabin(groups);
const buffer = root.listBuffers()[0];
for (const { node, g } of nodes) {
  node.setMatrix(new Matrix4().toArray());
  const p = node.getMesh().listPrimitives()[0], home = new Matrix4().fromArray(node.getWorldMatrix()).invert(), turn = new Matrix4().extractRotation(home), v = new Vector3();
  const set = (name, type, array) => p.setAttribute(name, doc.createAccessor().setType(type).setArray(array).setNormalized(array instanceof Uint8Array).setBuffer(buffer));
  set('POSITION', 'VEC3', Float32Array.from(g.position.flatMap((q) => v.fromArray(q).applyMatrix4(home).toArray())));
  set('NORMAL', 'VEC3', Float32Array.from(g.normal.flatMap((q) => v.fromArray(q).applyMatrix4(turn).normalize().toArray())));
  set('TEXCOORD_0', 'VEC2', Float32Array.from(g.uv[0].flat()));
  set('_LIGHT', 'VEC4', Uint8Array.from(g.light ? g.light.flat() : g.kind.flatMap((k) => [.7, .8, 0, k / 15]), (q) => Math.round(q * 255)));
  p.setIndices(doc.createAccessor().setType('SCALAR').setArray(Uint32Array.from(g.index)).setBuffer(buffer));
  console.log(node.getName(), g.index.length / 3, 'triangles');
}
root.setExtras({ ...root.getExtras(), cockpit: true });
await doc.transform(prune({ keepAttributes: true, keepLeaves: true }), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 16 }));
await io.write(to, doc);
console.log('for src/car/shape.ts:', JSON.stringify(game));
