// After falcon.mjs, once: turns the plain Falcon into the safari car of the pictures. New wheels with chunky tyres, angular
// flares, a front with X lamps, grille, winch and bull bar, a loaded roof rack, the rear with its spare wheels, sharp
// stripes, and a cockpit with instruments, switches, belts and leather. The blower on the bonnet stays as it is.
// SHARP=<path of sharp> [DARK=1: without working out the light] node tools/convert/falconDetail.mjs falcon.glb public/assets/cars/falcon.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dequantize, meshopt, prune, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { Matrix4, ShapeUtils, Vector2, Vector3 } from 'three';
import { lightCabin } from './cabinLight.mjs';
import { add, bar, block, both, CARPET, cross, dot, FELT, flat, LEATHER, mesh, mul, PAINT, pictures, PLASTIC, quad, ray, SEAT, sheet, sign, smooth, sub, tube, turned, unit, WRINKLE } from './fulviaCabin.mjs';
const sharp = createRequire(join(process.cwd(), 'x.js'))(process.env.SHARP ?? 'sharp');

const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot();
if (root.getExtras().detailed) throw new Error('this car is finished already');
await doc.transform(dequantize({ pattern: /^((?!JOINTS_|_LIGHT).)*$/ }));

// ---------------------------------------------------------------- what is there, in the car's own coordinates
const groups = new Map(), places = new Map(); // group → material → { tris, normals, uv, kind }
for (const node of root.listNodes()) {
  const p = node.getMesh()?.listPrimitives()[0];
  if (!p) { places.set(node.getName(), node); continue; }
  const material = p.getMaterial(), group = node.getName().split('.')[0], m = new Matrix4().fromArray(node.getWorldMatrix()), turn = new Matrix4().extractRotation(m), v = new Vector3();
  const g = { position: [], normal: [], uv: [[]], index: [...p.getIndices().getArray()], kind: [] }, P = p.getAttribute('POSITION'), N = p.getAttribute('NORMAL'), U = p.getAttribute('TEXCOORD_0');
  for (let i = 0; i < P.getCount(); i++) { g.position.push(v.fromArray(P.getElement(i, [])).applyMatrix4(m).toArray()); g.normal.push(v.fromArray(N.getElement(i, [])).applyMatrix4(turn).normalize().toArray()); g.uv[0].push(U.getElement(i, [])); g.kind.push(0); }
  if (!groups.has(group)) groups.set(group, new Map());
  groups.get(group).set(material, g);
  node.dispose();
}
const materials = new Map(root.listMaterials().map((m) => [m.getName(), m]));
const empty = () => ({ position: [], normal: [], uv: [[]], index: [], kind: [] });
const slot = (name, group = 'body') => { const m = materials.get(name); if (!m) throw new Error(name); if (!groups.has(group)) groups.set(group, new Map()); const all = groups.get(group); if (!all.has(m)) all.set(m, empty()); return all.get(m); };
const corner3 = (g, t) => [0, 1, 2].map((k) => g.position[g.index[t + k]]);
const trisOf = (g) => { const out = []; for (let t = 0; t < g.index.length; t += 3) out.push(corner3(g, t)); return out; };

/** The pieces of a mesh: for each triangle its piece, and for each piece its box. */
function piecesOf(g) {
  const up = g.position.map((_, i) => i), top = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, seen = new Map(), box = new Map(), of = [];
  g.position.forEach((p, i) => { const k = p.map((v) => Math.round(v * 1500)).join(); if (seen.has(k)) up[top(i)] = top(seen.get(k)); else seen.set(k, i); });
  for (let t = 0; t < g.index.length; t += 3) for (const k of [1, 2]) up[top(g.index[t + k])] = top(g.index[t]);
  for (let t = 0; t < g.index.length; t += 3) {
    const r = top(g.index[t]), b = box.get(r) ?? box.set(r, { low: [9, 9, 9], high: [-9, -9, -9], n: 0 }).get(r);
    b.n++; of.push(b);
    for (const p of corner3(g, t)) for (const k of [0, 1, 2]) { b.low[k] = Math.min(b.low[k], p[k]); b.high[k] = Math.max(b.high[k], p[k]); }
  }
  return of;
}
/** Takes whole pieces out of a mesh and returns them as a mesh of their own. */
function strip(g, gone) {
  const of = piecesOf(g), left = [], taken = { ...g, index: [] };
  for (let t = 0; t < g.index.length; t += 3) (gone(of[t / 3]) ? taken.index : left).push(g.index[t], g.index[t + 1], g.index[t + 2]);
  g.index = left;
  return taken;
}
const append = (g, n) => { const base = g.position.length; g.position = g.position.concat(n.position); g.normal = g.normal.concat(n.normal); g.uv[0] = g.uv[0].concat(n.uv[0]); g.kind = g.kind.concat(n.kind); g.index = g.index.concat(n.index.map((i) => i + base)); };
/** While this is set, parts outside go with the spare wheels: the game splits every long triangle of `outer` so that it can bend, which tubes and luggage need not. */
let stiff = false;
const put = (name, list, tone, kind = PLASTIC, crease = .7, group = 'body') => append(slot(stiff && name === 'outer' ? 'wheels' : name, group), mesh(list, tone, kind, crease));
/** Gives each triangle a place in the picture and a kind, told by its middle, its normal and its piece. */
function paint(g, tell) {
  const of = piecesOf(g), out = empty(), seen = new Map();
  for (let t = 0; t < g.index.length; t += 3) {
    const c = corner3(g, t), n = unit(cross(sub(c[1], c[0]), sub(c[2], c[0]))), [spot, kind = PLASTIC] = tell(mul(add(add(c[0], c[1]), c[2]), 1 / 3), n, of[t / 3], g.uv[0][g.index[t]]), name = spot.join() + kind;
    for (let k = 0; k < 3; k++) {
      const i = g.index[t + k], key = i + name, p = g.position[i];
      if (!seen.has(key)) { seen.set(key, out.position.length); out.position.push(p); out.normal.push(g.normal[i]); out.uv[0].push([spot[0] + .006 * Math.sin(p[0] * 9 + p[2] * 7), spot[1] + .006 * Math.sin(p[1] * 9 - p[2] * 5)]); out.kind.push(kind); }
      out.index.push(seen.get(key));
    }
  }
  Object.assign(g, out);
}
/** Cuts all triangles that pass `where` along the plane f = 0 (linear), so that a colour can change there exactly. */
function slice(g, f, where) {
  const index = [], made = new Map(), mixAt = (i, j) => {
    const key = i < j ? `${i},${j}` : `${j},${i}`;
    if (!made.has(key)) { const a = f(g.position[i]), k = a / (a - f(g.position[j])), lerp = (u, v) => u.map((x, q) => x + (v[q] - x) * k); made.set(key, g.position.length); g.position.push(lerp(g.position[i], g.position[j])); g.normal.push(unit(lerp(g.normal[i], g.normal[j]))); g.uv[0].push(lerp(g.uv[0][i], g.uv[0][j])); g.kind.push(g.kind[i]); }
    return made.get(key);
  };
  for (let t = 0; t < g.index.length; t += 3) {
    const c = [g.index[t], g.index[t + 1], g.index[t + 2]], d = c.map((i) => f(g.position[i])), odd = d.findIndex((v, k) => (v > 0) !== (d[(k + 1) % 3] > 0) && (v > 0) !== (d[(k + 2) % 3] > 0));
    if (odd < 0 || Math.min(...d.map(Math.abs)) < 1e-6 || !where(mul(add(add(g.position[c[0]], g.position[c[1]]), g.position[c[2]]), 1 / 3))) { index.push(...c); continue; }
    const [a, b, e] = [c[odd], c[(odd + 1) % 3], c[(odd + 2) % 3]], p = mixAt(a, b), q = mixAt(a, e);
    index.push(a, p, q, p, b, e, p, e, q);
  }
  g.index = index;
}

// ---------------------------------------------------------------- one picture for all parts outside: tones, and a few signs
const SIDE = 1024, TILE = 64, TONES = {
  black: ['#0b0c0d', .22, .1], satin: ['#2a2c2e', .5, .15], rubber: ['#1d1c1b', .95, 0], tread: ['#242220', 1, 0], rim: ['#2c2824', .45, .35], lip: ['#57492f', .5, .7], steel: ['#b4b6b8', .28, 1], silver: ['#aaa69f', .5, .25],
  red: ['#a5160f', .45, 0], canvas: ['#6d5435', .95, 0], tarp: ['#1e1f20', .85, 0], yellow: ['#d9a516', .5, 0], hole: ['#040404', .95, 0], white: ['#ffffff', .4, 0], under: ['#121212', .75, .2], amber: ['#6b430a', .4, 0], rope: ['#8d8a84', .7, .4],
}, NAMES = Object.keys(TONES);
const T = (n) => { const i = NAMES.indexOf(n); if (i < 0) throw new Error(n); return [(i + .5) * TILE / SIDE, TILE / 2 / SIDE]; }, tone = (n) => () => T(n);
/** Signs: left, top, width, height in the picture. */
const SIGNS = { banner: [0, 80, 1024, 88], tyre: [0, 176, 1024, 76], winch: [0, 260, 224, 96], plate: [232, 260, 288, 96], can: [528, 260, 96, 96], gt: [632, 260, 128, 96] };
const on = (name, u, v) => { const [x, y, w, h] = SIGNS[name]; return [(x + 2 + (w - 4) * u) / SIDE, (y + 2 + (h - 4) * v) / SIDE, 1]; };
async function parts() {
  const tiles = (k) => NAMES.map((n, i) => { const [c, r, m] = TONES[n]; return `<rect x="${i * TILE}" width="${TILE}" height="${TILE + 8}" fill="${k ? `rgb(255,${Math.round(r * 255)},${Math.round(m * 255)})` : c}"/>`; }).join('');
  const box = (n, fill) => { const [x, y, w, h] = SIGNS[n]; return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`; };
  const text = (n, s, size, fill, [dx, dy] = [0, 0], more = '') => { const [x, y, w, h] = SIGNS[n]; return `<text x="${x + w / 2 + dx}" y="${y + h / 2 + size * .36 + dy}" text-anchor="middle" font-family="DejaVu Sans, Arial, sans-serif" font-weight="800" font-size="${size}" fill="${fill}" ${more}>${s}</text>`; };
  const art = `${box('banner', '#08090a')}<path d="M196 92h66l-22 20h26l-52 46 12-34h-34z" fill="#c4161c"/>${text('banner', 'RALLYHAWKS', 62, '#e9e7e1', [70, 0], 'font-style="italic" letter-spacing="5"')}
    ${box('tyre', TONES.rubber[0])}${text('tyre', 'ALL-TERRAIN', 50, '#d8d3c6', [-256, 0], 'letter-spacing="2"')}${text('tyre', 'RALLYHAWKS', 50, '#d8d3c6', [256, 0], 'letter-spacing="2"')}
    ${box('winch', '#a5160f')}${text('winch', 'RALLY', 54, '#f2eee6')}${box('plate', '#d8b23c')}<rect x="237" y="265" width="278" height="86" rx="8" fill="none" stroke="#141414" stroke-width="5"/>${text('plate', 'XB · 351', 52, '#141414')}
    ${box('can', '#a5160f')}<path d="M540 272l72 72M612 272l-72 72" stroke="#6f0d08" stroke-width="9"/><rect x="537" y="269" width="78" height="78" rx="8" fill="none" stroke="#6f0d08" stroke-width="6"/>${box('gt', '#0b0c0d')}${text('gt', 'GT', 74, '#d7d9da', [0, 0], 'font-style="italic"')}`;
  const svg = (s) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${SIDE}" height="${SIDE}">${s}</svg>`)).flatten().webp({ quality: 92, effort: 6, smartSubsample: true }).toBuffer();
  return [await svg(`<rect width="1024" height="1024" fill="#222"/>${tiles(0)}${art}`), await svg(`<rect width="1024" height="1024" fill="rgb(255,140,0)"/>${tiles(1)}`)];
}

const mix = (a, b, t) => a + (b - a) * t, ease = (t) => { const k = Math.min(Math.max(t, 0), 1); return k * k * (3 - 2 * k); }, TAU = Math.PI * 2;
const mirrored = (list) => list.map(([a, b, c]) => [a, c, b].map(([x, y, z]) => [x, y, -z]));
const moved = (list, by) => list.map((t) => t.map((p) => add(p, by)));
/** A flat plate: an outline of points, drawn out by `by`; holes are not possible. */
const plate = (outline, by) => { const o = outline.map((p) => add(p, by)), n = outline.length, out = []; for (let i = 1; i < n - 1; i++) out.push([outline[0], outline[i], outline[i + 1]], [o[0], o[i + 1], o[i]]); for (let i = 0; i < n; i++) { const j = (i + 1) % n; out.push(...quad(outline[j], outline[i], o[i], o[j])); } return out; };
const sq = (x, n = 1) => Math.sign(x) * Math.abs(x) ** n;

// ---------------------------------------------------------------- what goes
const skin = slot('carcass_2108R'), chrome = slot('chrome'), outer = slot('outer'), glass = trisOf(slot('glass')), skinTris = trisOf(skin);
strip(outer, (b) => b.low[0] > 2 || b.low[1] > 1.5 || (b.n > 200 && b.high[0] - b.low[0] > 1 && b.high[1] - b.low[1] > .5) || b.high[0] < -2.3);
// what used to be black plastic round the windscreen and on the doors shines
append(chrome, strip(outer, (b) => (b.low[0] > .15 && b.high[0] < .6 && b.low[1] > 1.1) || (b.low[0] > -.46 && b.high[0] < -.27 && b.low[1] > .95 && b.high[1] < 1.06)));
strip(chrome, (b) => b.low[0] > 1.985 || (b.high[1] < .6 && b.low[0] > 1.1));
slot('outer_glass_FRONT').index = []; slot('outer_glass_REAR').index = []; slot('wheels').index = [];
for (const k of ['fl', 'fr', 'rl', 'rr']) slot('wheels', `wheel_${k}`).index = [];
paint(outer, (c, n, b) => [T(b.low[0] > 1 ? 'black' : 'satin')]);
const pins = (b) => b.low[0] > 1.88 && b.high[0] < 2 && b.low[1] > .96 && b.high[1] < 1.05 && b.high[0] - b.low[0] < .09 && b.n < 400;
for (const g of [chrome, outer, skin]) strip(g, pins);
strip(outer, (b) => b.low[0] > .5 && b.high[0] < .86 && b.low[1] > 1.02 && b.high[1] < 1.2); // the old wipers
// the bumper at the tail
append(chrome, strip(skin, (b) => b.high[0] < -2.28 && b.low[1] < .66 && b.high[2] - b.low[2] > 1.6));

// ---------------------------------------------------------------- paint: gold, black where the pictures have it, with sharp edges
const SILL = .64, HUBS = [1.377, -1.377], HUB = .3954, old = materials.get('carcass_2108R').getBaseColorTexture(), px = await sharp(old.getImage()).removeAlpha().raw().toBuffer({ resolveWithObject: true });
const dark = ([u, v]) => { const { width: w, height: h } = px.info, i = 3 * (Math.min(h - 1, Math.max(0, Math.floor(v * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(u * w)))); return px.data[i] < 70; };
// the black panel on the bonnet runs to a point from the scoops on, a fine line goes along with it
const SCOOP = 1.74, WIDE = (x) => x < SCOOP ? .405 : .405 - (x - SCOOP) * .5, isTop = (p) => p[0] > .6 && p[1] > .93 && Math.abs(p[2]) < .6;
slice(skin, (p) => p[0] - SCOOP, isTop);
for (const extra of [0, .011, .021]) for (const s of [-1, 1]) { slice(skin, (p) => s * p[2] - .405 - extra, (p) => isTop(p) && p[0] < SCOOP); slice(skin, (p) => s * p[2] - .405 - extra + (p[0] - SCOOP) * .5, (p) => isTop(p) && p[0] > SCOOP); }
slice(skin, (p) => p[1] - SILL, (p) => Math.abs(p[2]) > .55);
paint(skin, (c, n, b, uv) => {
  const side = Math.abs(c[2]), hub = HUBS.map((x) => Math.hypot(c[0] - x, (c[1] - HUB) * .96)), GOLD = [.25, .5], BLACK = [.75, .5];
  if (b.n < 800 && b.low[1] > .6 && b.high[1] < .83 && b.high[0] < -.6 && b.low[0] > -.95) return [BLACK]; // the slats behind the door
  if (isTop(c) && n[1] ** 2 > .09) { const over = side - WIDE(c[0]); return [over < 0 || (over > .011 && over < .021) ? BLACK : GOLD]; }
  if (isTop(c) && dark(uv)) return [BLACK];
  if (Math.min(...hub) < .6 && (side < .872 || Math.min(...hub) < .535)) return [BLACK]; // inside the wheel arches
  if (side > .55) return [c[1] < SILL ? BLACK : GOLD];
  return [c[1] < SILL || (c[0] < -1 && dark(uv)) ? BLACK : GOLD];
});

// ---------------------------------------------------------------- the sides
const sideRows = new Map(), flank = skinTris.filter((t) => t[0][2] > .5);
/** Where the skin is at the side. */
const side = (x, y) => { const k = `${x.toFixed(3)},${y.toFixed(3)}`; if (!sideRows.has(k)) sideRows.set(k, 1.5 - ray(flank, [x, y, 1.5], [0, 0, -1])); return sideRows.get(k); };
const sideAt = (x, y) => { let z = side(x, y); for (const dy of [.04, .08, .12, .17, .24]) { if (Number.isFinite(z) && z > .7) break; z = side(x, y + dy); } return Number.isFinite(z) && z > .7 ? z : .93; };
const over = (x, y, by = .014) => Math.max(...[-by, 0, by].flatMap((a) => [-by, 0, by].map((b) => sideAt(x + a, y + b))));
// flares: broad and angular, bolted on over the arches
for (const [hub, lowFront, lowBack] of [[1.377, .585, .47], [-1.377, .47, .6]]) {
  // x and y from the hub: the edge towards the wheel, and the one on the skin
  const edge = (k, a, b) => smooth([[...a[0]], ...a, [...a[a.length - 1]]].slice(1, -1), 1).map((p) => p), inner = [[.545, lowFront - HUB], [.525, .1], [.465, .26], [.27, .475], [0, .49], [-.27, .475], [-.465, .26], [-.525, .1], [-.545, lowBack - HUB]], outerEdge = [[.665, lowFront - HUB], [.645, .13], [.59, .32], [.345, .585], [0, .6], [-.345, .585], [-.59, .32], [-.645, .13], [-.665, lowBack - HUB]];
  const fine = (line) => line.slice(1).flatMap((b, i) => { const a = line[i]; return [0, 1, 2, 3].map((k) => [mix(a[0], b[0], k / 4), mix(a[1], b[1], k / 4)]); }).concat([line[line.length - 1]]), I = fine(inner), O = fine(outerEdge), END = (i) => Math.min(i, O.length - 1 - i) / 6;
  const rings = I.map((a, i) => { const o = O[i], at = (t, z) => [hub + mix(o[0], a[0], t), HUB + mix(o[1], a[1], t), z], foot = Math.min(sideAt(hub + o[0], HUB + o[1]), .985), LIP = mix(foot + .022, 1.035, ease(.15 + .85 * END(i))); return [at(-.02, foot - .02), at(0, foot + .006), at(.05, foot + .013), at(.36, mix(foot, LIP, .84)), at(.46, mix(foot, LIP, .94)), at(.9, LIP), at(.985, LIP - .003), at(1, LIP - .012), at(1.01, .93), at(1.06, .8)]; });
  const sheetOf = sheet((i, j) => rings[Math.round(i * (rings.length - 1))][Math.round(j * 9)], rings.length - 1, 9), ends = [0, rings.length - 1].flatMap((e) => rings[e].slice(1, -2).map((p, k) => [rings[e][0], p, rings[e][k + 2]]));
  put('outer', both([...sheetOf, ...ends]), tone('satin'), PLASTIC, .45);
  for (let i = 2; i < rings.length - 2; i += 3) { const p = rings[i][3], q = mul(add(rings[i][1], rings[i][3]), .5), out = unit([0, .25, 1]); put('outer', both(turned(mul(add(add(p, q), rings[i][2]), 1 / 3), out, [[-.004, .009], [.004, .0085], [.0055, .006], [.0055, 0]], 8)), tone('black'), PLASTIC, .6); }
}
stiff = true;
// steps: a tube under the doors on three arms
put('outer', both(tube(smooth([[.66, .455, .8], [.6, .425, .9], [.4, .42, .935], [-.4, .42, .935], [-.58, .425, .9], [-.64, .455, .8]], 5), .024, 12)), tone('satin'), PLASTIC, 1);
for (const x of [.42, 0, -.4]) put('outer', both(bar([[x, .47, .74], [x, .42, .93]], .014, 8)), tone('satin'));
stiff = false;
// "GT 351", outlined, standing tall before the arch
{ const H = .15, W = .043, GAP = .009, L = { G: [[1, .78], [1, .86], [.78, 1], [.22, 1], [0, .86], [0, .14], [.22, 0], [.78, 0], [1, .14], [1, .5], [.5, .5], [.5, .39], [.66, .39], [.66, .15], [.34, .15], [.34, .85], [.66, .85], [.66, .78]],
    T: [[0, 1], [1, 1], [1, .87], [.68, .87], [.68, 0], [.32, 0], [.32, .87], [0, .87]], 1: [[.25, 0], [.25, 1], [.62, 1], [.62, 0]],
    3: [[0, .74], [0, .86], [.22, 1], [.78, 1], [1, .86], [1, .58], [.84, .5], [1, .42], [1, .14], [.78, 0], [.22, 0], [0, .14], [0, .26], [.34, .26], [.34, .15], [.66, .15], [.66, .44], [.3, .44], [.3, .56], [.66, .56], [.66, .85], [.34, .85], [.34, .74]],
    5: [[1, 1], [0, 1], [0, .44], [.66, .44], [.66, .15], [.34, .15], [.34, .26], [0, .26], [0, .14], [.22, 0], [.78, 0], [1, .14], [1, .45], [.8, .58], [.34, .58], [.34, .87], [1, .87]] };
  for (const s of [1, -1]) 'GT351'.split('').forEach((c, i) => {
    const start = .386 + i * (W + GAP), at = (u, v) => { const k = start + u * W, x = s > 0 ? k : 1.023 - k, y = .668 + v * H; return [x, y, s * (over(x, y) + .004)]; }, line = L[c], t = .0032;
    const strokes = line.flatMap(([u, v], k) => { const [a, b] = [[u, v], line[(k + 1) % line.length]], d = [(b[0] - a[0]) * W, (b[1] - a[1]) * H], l = Math.hypot(...d), e = [d[0] / l * t, d[1] / l * t], n = [-e[1], e[0]], p = (q, x, y) => at(q[0] + (e[0] * x + n[0] * y) / W, q[1] + (e[1] * x + n[1] * y) / H); return quad(p(a, -1, -1), p(b, 1, -1), p(b, 1, 1), p(a, -1, 1)); });
    // filled a little darker than the paint, so that they can be read from afar as well
    put('outer', ShapeUtils.triangulateShape(line.map((p) => new Vector2(...p)), []).map((f) => { const q = f.map((n) => at(...line[n])), up = cross(sub(q[1], q[0]), sub(q[2], q[0]))[2] * s > 0; return (up ? q : [q[0], q[2], q[1]]).map((p) => add(p, [0, 0, -s * .001])); }), tone('amber'));
    put('outer', strokes, tone('black'));
  }); }

// ---------------------------------------------------------------- the front
const nose = (z) => 2.176 - .0595 * z * z, LAMP = .846;
put('outer', sheet((i, j) => { const z = (i * 2 - 1) * .845; return [nose(z) - .1, mix(.97 - .03 * (z / .85) ** 2, .7, j), z]; }, 20, 2), tone('black'));
// a black frame right round the opening
for (const [y, h] of [[.963, .02], [.732, .026]]) put('outer', sheet((i, j) => { const z = (i * 2 - 1) * .835, a = j * TAU; return [nose(z) - .045 + .05 * sq(Math.cos(a), .4), y - (y > .9 ? .036 * (z / .85) ** 2 : 0) + h / 2 * sq(Math.sin(a), .4), z]; }, 20, 12), tone('black'), PLASTIC, .9);
// the two halves: a bright line round each, slats behind, the middle post
put('outer', block([nose(0) - .045, .847, 0], [.1, .22, .05], .006, 0, 2), tone('black'));
for (const s of [-1, 1]) {
  const a = s * .05, b = s * .395, at = (z, y, x = .036) => [nose(z) - x, y, z], ring = [at(a, .925), at(b, .925), at(b, .77), at(a, .77), at(a, .925)];
  put('chrome', bar(ring, .0032, 6), tone('steel'));
  for (let k = 1; k < 13; k++) put('outer', block(at(mix(a, b, k / 13), .847, .075), [.045, .2, .0045], .001), tone('satin'));
  for (const y of [.886, .847, .808]) put('outer', sheet((i, j) => { const z = mix(a, b, i), t = j * TAU; return at(z, y + .0035 * Math.sin(t), .062 + .012 * Math.cos(t)); }, 8, 6), tone('satin'), PLASTIC, .8);
  put('outer', block(at(s * .405, .847, .05), [.09, .21, .012], .003), tone('black'));
}
{ const z = .27, x = nose(z) - .03; put('outer', block([x, .795, z], [.006, .034, .05], .002), (p, n) => n[0] > .8 ? on('gt', .5 - (p[2] - z) / .05, .5 - (p[1] - .795) / .034) : T('black')); }
// lamps: a bright ring, a black bowl with two lenses one above the other, and the glowing X before them
for (const [z, r] of [[.69, .0835], [.49, .069]]) for (const s of [-1, 1]) {
  const at = [nose(z) - .012, LAMP, s * z], X = [1, 0, 0], k = r / .0835, spot = (y, w, x = 0) => add(at, [x, y * k, w * k]);
  put('chrome', turned(at, X, [[-.05, r * 1.0], [.004, r], [.011, r * .97], [.012, r * .93], [.008, r * .89], [-.004, r * .88]], 44), tone('steel'), PLASTIC, .8);
  put('outer', turned(at, X, [[-.004, r * .885], [-.03, r * .8], [-.05, r * .5], [-.052, 0]], 36), tone('black'), PLASTIC, .8);
  for (const y of [-.036, .036]) { put('chrome', turned(spot(y, 0, -.03), X, [[-.01, .0285 * k], [.008, .0285 * k], [.01, .026 * k], [.004, .0245 * k]], 24), tone('steel')); put('outer', turned(spot(y, 0, -.03), X, [[.003, .0245 * k], [.011, .018 * k], [.0145, .009 * k], [.0155, 0]], 20), tone('black'), PLASTIC, 1); }
  // the X: four arms that grow broader outwards, and a short bar at each side
  const arm = (a, b) => { const d = unit(sub(b, a)), n = cross([1, 0, 0], d), p = (q, w) => add(q, mul(n, w * k)); return plate([p(a, -.0042), p(b, -.0075), p(b, .0075), p(a, .0042)], [.006, 0, 0]); };
  for (const a of [-1, 1]) for (const b of [-1, 1]) put('outer_glass_FRONT', arm(spot(a * .004, b * .003, -.006), spot(a * .0615, b * .036, -.004)), tone('white'));
  for (const a of [-1, 1]) put('outer_glass_FRONT', plate([spot(-.017, a * .034 - .0065), spot(-.017, a * .034 + .0065), spot(.017, a * .034 + .0065), spot(.017, a * .034 - .0065)], [.006, 0, 0]), tone('white'));
  put('outer', bar([spot(-.064, -.039, -.006), spot(.064, .039, -.006)], .0015, 4), tone('black'));
}
// bumper: one deep bright bow round both corners
{ const path = smooth([[1.9, 0, .955], [2.0, 0, .952], [2.1, 0, .93], [2.175, 0, .87], [nose(.7) + .065, 0, .7], [nose(.45) + .068, 0, .45], [nose(0) + .07, 0, 0], [nose(.45) + .068, 0, -.45], [nose(.7) + .065, 0, -.7], [2.175, 0, -.87], [2.1, 0, -.93], [2.0, 0, -.952], [1.9, 0, -.955]], 5);
  const profile = smooth([[-.055, .722], [-.02, .731], [-.002, .722], [.004, .7], [-.002, .672], [-.018, .648], [-.03, .628], [-.055, .622]], 3);
  const rings = path.map((p, i) => { const d = unit(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)])), out = [-d[2], 0, d[0]]; return profile.map(([f, y]) => { const rise = .012 * ease((Math.abs(p[2]) - .5) / .4); return [p[0] + out[0] * f, y + rise, p[2] + out[2] * f]; }); });
  put('chrome', sheet((i, j) => rings[Math.round(i * (rings.length - 1))][Math.round(j * (profile.length - 1))], rings.length - 1, profile.length - 1), tone('steel'), PLASTIC, 1.2);
  for (const z of [.56, .84]) put('chrome', both(turned([z > .8 ? 2.196 : nose(z) + .068, .692, z], [1, 0, z > .8 ? .5 : 0], [[-.004, .011], [.003, .0105], [.006, .007], [.007, 0]], 16)), tone('steel'), PLASTIC, .9); }
// below it: a dark apron, the turn signals, and the silver plate with its six slots
put('outer', sheet((i, j) => { const z = (i * 2 - 1) * .86; return [nose(z) + mix(.02, -.06, j) - .08 * ease((Math.abs(z) - .7) / .16), mix(.64, .5, j), z]; }, 20, 3), tone('black'), PLASTIC, .9);
for (const s of [-1, 1]) {
  const at = (z, y, f) => [nose(z) + .045 - .07 * ease((z - .66) / .2) + f, y, s * z], lens = (z0, z1, f) => sheet((i, j) => { const z = mix(z0, z1, i), a = j * TAU; return at(z, .588 + .024 * sq(Math.sin(a), .5), f + .014 * sq(Math.cos(a), .5)); }, 6, 16).concat([z0, z1].flatMap((z) => Array.from({ length: 16 }, (_, j) => { const p = (k) => at(z, .588 + .024 * sq(Math.sin(k / 16 * TAU), .5), f + .014 * sq(Math.cos(k / 16 * TAU), .5)); return [at(z, .588, f), p(j), p(j + 1)]; })));
  put('outer_glass_REAR', lens(.6, .715, .006), () => [.5, .5]);
  put('outer_glass_REAR', lens(.718, .81, .006), () => [.83, .5]);
  put('chrome', sheet((i, j) => { const z = mix(.59, .82, i), a = j * TAU; return at(z, .588 + .031 * sq(Math.sin(a), .5), -.006 + .014 * sq(Math.cos(a), .5)); }, 8, 16), tone('steel'), PLASTIC, .8);
}
{ const P = (u, v) => { const half = mix(.735, .5, v), z = u * half, bend = .1 * ease((Math.abs(z) - .34) / .42); return [2.262 - .15 * v - bend, mix(.552, .392, v), z]; };
  const face = sheet((i, j) => P(i * 2 - 1, j), 24, 4);
  put('outer', [...face, ...moved(face, [-.005, -.003, 0]).map(([a, b, c]) => [a, c, b])], tone('silver'), PLASTIC, .5);
  for (const [v0, v1] of [[0, 0], [1, 1]]) put('outer', bar(Array.from({ length: 13 }, (_, i) => P(i / 6 - 1, v0)), .005, 6), tone('silver'));
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) { const z = .2 + k * .095, half = (v) => mix(.735, .5, v), q = (v, w) => add(P((z + w - .035 * (v - .5)) / half(v), v), [.0025, .0012, 0]); const slot1 = [q(.25, -.0085), q(.25, .0085), q(.72, .0085), q(.72, -.0085)]; put('outer', s > 0 ? quad(...slot1) : mirrored(quad(...slot1)), tone('hole')); }
  for (const u of [-.93, -.5, 0, .5, .93]) put('chrome', turned(P(u, .1), [.75, .45, 0], [[0, .008], [.004, .0075], [.005, 0]], 8), tone('steel'));
  put('outer', sheet((i, j) => [mix(2.1, 1.62, j), mix(.395, .345, ease(j)), (i * 2 - 1) * mix(.5, .42, j)], 8, 4), tone('under'), PLASTIC); }
stiff = true;
// winch: drum with its rope between two dark housings, the red cap over it, rollers and hook before it
{ const W = [2.215, .625, 0];
  put('outer', block([2.2, .61, 0], [.16, .15, .46], .02, 0, 3), tone('black'), PLASTIC, .9);
  put('outer', block([2.285, .655, 0], [.05, .012, .48], .004, 0, 2), tone('black'));
  for (const s of [-1, 1]) { put('outer', turned([2.262, .625, s * .085], [0, 0, s], [[0, .0], [0, .052], [.006, .056], [.1, .056], [.108, .05], [.108, 0]], 24), tone('black'), PLASTIC, .7); for (let k = 0; k < 5; k++) put('outer', turned([2.262, .625, s * (.1 + k * .018)], [0, 0, s], [[0, .0575], [.007, .0575]], 24), tone('satin'), PLASTIC, .5); }
  for (let k = 0; k < 13; k++) put('outer', turned([2.262, .625, -.078 + k * .012], [0, 0, 1], [[0, .03], [.003, .0345], [.0085, .0345], [.0115, .03]], 16), tone('rope'), PLASTIC, .9);
  const cap = [2.262, .718, 0]; put('outer', block(cap, [.1, .066, .17], .014, 0, 3), tone('black'), PLASTIC, .9);
  put('outer', block([2.3135, .719, 0], [.006, .046, .118], .003, .12, 2), (p, n) => n[0] > .7 ? on('winch', .5 - p[2] / .118, .5 - (p[1] - .719) / .046) : T('red'));
  const fair = 2.332; put('chrome', block([fair - .012, .598, 0], [.008, .098, .21], .003), tone('silver'));
  for (const y of [.572, .622]) put('chrome', turned([fair, y, -.078], [0, 0, 1], [[0, 0], [0, .0115], [.156, .0115], [.156, 0]], 14), tone('steel'));
  for (const s of [-1, 1]) put('chrome', turned([fair + .004, .552, s * .088], [0, 1, 0], [[0, 0], [0, .0115], [.092, .0115], [.092, 0]], 14), tone('steel'));
  put('chrome', tube(smooth([[fair + .012, .598, 0], [fair + .03, .585, 0], [fair + .045, .562, .004], [fair + .038, .54, .008], [fair + .02, .546, .004], [fair + .02, .56, 0]], 4), .0065, 8), tone('steel'), PLASTIC, 1);
  put('outer', block([fair + .01, .59, 0], [.03, .014, .03], .004), tone('red'));
  // the hoop over it, and the boxes with the work lamps
  put('outer', tube(smooth([[2.24, .66, .345], [2.265, .735, .345], [2.275, .81, .325], [2.28, .842, .27], [2.283, .846, .18], [2.285, .847, 0], [2.283, .846, -.18], [2.28, .842, -.27], [2.275, .81, -.325], [2.265, .735, -.345], [2.24, .66, -.345]], 6), .0175, 14), tone('satin'), PLASTIC, 1);
  for (const s of [-1, 1]) { const z = s * .37; put('outer', block([2.215, .628, z], [.13, .135, .235], .012, .06, 3), tone('black'), PLASTIC, .8); put('outer', block([2.279, .628, z], [.014, .108, .204], .005, .06, 2), tone('satin'));
    for (let r = 0; r < 3; r++) for (let c = 0; c < 8; c++) put('outer_glass_FRONT', block([2.286 - (r - 1) * .0015, .628 + (r - 1) * .031, z + (c - 3.5) * .0232], [.004, .0235, .0195], .0015, .06), tone('white')); } }

stiff = false;
// ---------------------------------------------------------------- windscreen: a banner along its upper edge, two wipers
const LOW = [.715, 1.135, 0], UPG = unit([-.41, .31, 0]), OUTG = [UPG[1], -UPG[0], 0], screen = glass.filter((t) => t.every((p) => p[0] > .2));
const onGlass = (u, v, h = 0) => { const p = add(add(LOW, mul(UPG, v)), [0, 0, u]), d = ray(screen, add(p, mul(OUTG, .5)), mul(OUTG, -1)); return Number.isFinite(d) ? add(p, mul(OUTG, .5 - d + h)) : null; };
{ const A = .418, B = .507, half = (v) => mix(.66, .6, (v - A) / (B - A)), N = 30, cell = (i, j) => { const v = mix(B, A, j), z = (i * 2 - 1) * half(v); let u = z; for (let k = 0; k < 30; k++) { const p = onGlass(u, v, .0025); if (p) return p; u *= .99; } throw new Error('banner'); };
  const g = { position: [], normal: [], uv: [[]], index: [], kind: [] };
  for (let i = 0; i <= N; i++) for (let j = 0; j <= 3; j++) { g.position.push(cell(i / N, j / 3)); g.normal.push(OUTG); g.uv[0].push(on('banner', 1 - i / N, j / 3).slice(0, 2)); g.kind.push(0); if (i && j) { const a = i * 4 + j; g.index.push(a - 5, a - 4, a, a - 5, a, a - 1); } }
  append(outer, g);
  append(outer, { position: g.position.map((p) => add(p, mul(OUTG, -.0015))), normal: g.normal.map((n) => mul(n, -1)), uv: [g.uv[0].map(() => T('black'))], index: g.index.map((_, i) => g.index[i - i % 3 + 2 - i % 3]), kind: g.kind }); }
const BLADES = [{ u: -.5, v: .035, from: .1, to: .46, off: .045, lie: 2 * Math.PI / 180 }, { u: .08, v: .035, from: .1, to: .46, off: .045, lie: 2 * Math.PI / 180 }];
for (const b of BLADES) {
  const at = (far, h, aside = 0) => { const a = b.lie + Math.asin(Math.min(1, b.off / far)), u = b.u + far * Math.cos(a), v = b.v + far * Math.sin(a) + aside; return onGlass(u, v, h) ?? add(add(LOW, mul(UPG, v)), add([0, 0, u], mul(OUTG, h))); };
  const axle = onGlass(b.u, b.v, .0) ?? add(add(LOW, mul(UPG, b.v)), [0, 0, b.u]), mid = (b.from + b.to) / 2, N = 8, rub = Array.from({ length: N + 1 }, (_, i) => at(mix(b.from, b.to, i / N), .006));
  put('outer', bar(rub, .004, 5), tone('rubber'));
  put('outer', bar(Array.from({ length: N + 1 }, (_, i) => at(mix(b.from + .01, b.to - .01, i / N), .014 + .008 * Math.sin(i / N * Math.PI))), .0032, 6), tone('steel'));
  put('outer', bar([add(axle, mul(OUTG, .012)), add(mul(add(axle, at(mid, .02)), .5), mul(OUTG, .018)), at(mid, .024)], .0048, 7), tone('steel'));
  put('outer', turned(add(axle, mul(OUTG, -.004)), OUTG, [[0, .016], [.014, .015], [.022, .011], [.024, 0]], 16), tone('steel'), PLASTIC, .9);
}
// glass in the mirrors on the doors
for (const s of [-1, 1]) put('chrome', turned([.3385, 1.171, s * .91], [-1, 0, 0], [[0, 1], [.0012, .99], [.0014, 0]], 40).map((t) => t.map((p) => [p[0], 1.171 + (p[1] - 1.171) * .033, s * (.91 + (Math.abs(p[2]) - .91) * .044)])), tone('steel'));
// bonnet locks
for (const s of [-1, 1]) { const x = 1.93, z = s * .55, y = 2 - ray(skinTris.filter((t) => t[0][1] > .9), [x, 2, z], [0, -1, 0]); put('chrome', turned([x, y - .002, z], [.07, 1, 0], [[0, .029], [.004, .0285], [.007, .024], [.0075, .012], [.011, .01], [.012, 0]], 26), tone('steel'), PLASTIC, .8); }

// some windows faced inwards, and glass seen from behind is black
{ const g = slot('glass'), away = (p) => sub(p, [-.2, .9, 0]); g.normal = g.normal.map((n, i) => dot(n, away(g.position[i])) < 0 ? mul(n, -1) : n);
  for (let t = 0; t < g.index.length; t += 3) { const c = corner3(g, t); if (dot(cross(sub(c[1], c[0]), sub(c[2], c[0])), away(c[0])) < 0) [g.index[t + 1], g.index[t + 2]] = [g.index[t + 2], g.index[t + 1]]; } }

// ---------------------------------------------------------------- wheels
const R = .3954;
/** One wheel, its axle along z, its outside towards +z. `plain`: a spare one, without letters and with less inside. */
function wheel(plain) {
  const out = []; // [list, tone, crease]
  const spin = (line, n = 60) => turned([0, 0, 0], [0, 0, 1], line, n);
  out.push([spin([[-.118, .236], [-.137, .262], [-.147, .305], [-.145, .342], [-.134, .366], [-.112, .3765], [0, .379], [.112, .3765], [.134, .366], [.145, .342], [.147, .305], [.137, .262], [.118, .236]], plain ? 44 : 60), tone('rubber'), .9]);
  for (const r of [.272, .333]) out.push([spin([[.1405, r - .005], [.1475, r - .002], [.1475, r + .002], [.1405, r + .005]], plain ? 36 : 60), tone('rubber'), .9]);
  // tread: interlocking lumps in five rows, the outer ones reach down the shoulders
  const lump = (pts, base, top) => { const P = (a, z, r) => [r * Math.sin(a), r * Math.cos(a), z], t = pts.map(([a, z]) => P(a, z, top(z))), b = pts.map(([a, z]) => { const m = pts.reduce((s, q) => [s[0] + q[0] / pts.length, s[1] + q[1] / pts.length], [0, 0]); return P(a + (a - m[0]) * .09, z + (z - m[1]) * .09, base(z)); }), o = []; for (let i = 1; i < t.length - 1; i++) o.push([t[0], t[i + 1], t[i]]); t.forEach((p, i) => { const j = (i + 1) % t.length; o.push(...quad(p, t[j], b[j], b[i])); }); return o; };
  const COUNT = 32, S = TAU / COUNT, crown = (z) => R - .0035 * (z / .13) ** 2, floor = (z) => .374 - .01 * Math.max(0, Math.abs(z) - .11) / .03, tread = [];
  for (let k = 0; k < COUNT; k++) {
    const a = k * S, w = k % 2 ? 1 : .86;
    tread.push(...lump([[a + .06 * S, -.024], [a + .5 * S, -.03], [a + .84 * S, -.012], [a + .9 * S, .021], [a + .46 * S, .029], [a + .14 * S, .011]], floor, crown));
    for (const s of [-1, 1]) {
      const at = a + (s > 0 ? .42 : .08) * S, row = [[at + .05 * S, .037], [at + .42 * S, .031], [at + .88 * S, .046], [at + .82 * S, .073], [at + .5 * S, .067], [at + .12 * S, .08]].map(([x, z]) => [x, s * z]);
      tread.push(...lump(s > 0 ? row : row.reverse(), floor, crown));
      const b = at + .5 * S, edge = [[b + .04 * S, .083], [b + .44 * S, .077], [b + .8 * S, .084], [b + .82 * S, .128 * (.94 + .06 * w)], [b + .08 * S, .128 * (.94 + .06 * w)]].map(([x, z]) => [x, s * z]);
      tread.push(...lump(s > 0 ? edge : edge.reverse(), floor, crown));
      // down the shoulder
      const P = (x, z, r) => [r * Math.sin(x), r * Math.cos(x), s * z], low = k % 2 ? .345 : .357, q = [P(b + .1 * S, .128, R - .004), P(b + .8 * S, .128, R - .004), P(b + .74 * S, .15, low), P(b + .16 * S, .15, low)], i = [P(b + .1 * S, .12, .366), P(b + .8 * S, .12, .366), P(b + .78 * S, .143, low - .002), P(b + .12 * S, .143, low - .002)];
      const faces = [...quad(q[0], q[1], q[2], q[3]), ...quad(q[1], i[1], i[2], q[2]), ...quad(i[0], q[0], q[3], i[3]), ...quad(q[3], q[2], i[2], i[3])];
      tread.push(...(s > 0 ? faces.map(([x, y, z]) => [x, z, y]) : faces));
    }
  }
  out.push([tread, tone('tread'), .4]);
  if (!plain) for (const [mid, half, u0, u1] of [[0, .62, 0, .5], [Math.PI, .58, .5, 1]]) out.push([sheet((i, j) => { const a = mid + (i - .5) * 2 * half, r = mix(.329, .2775, j), z = .1479 + .0009 * Math.sin(j * Math.PI); return [r * Math.sin(a), r * Math.cos(a), z]; }, 26, 2), (p) => { const r = Math.hypot(p[0], p[1]); let a = Math.atan2(p[0], p[1]) - mid; if (a < -Math.PI) a += TAU; if (a > Math.PI) a -= TAU; return on('tyre', mix(u0, u1, .5 + a / half / 2), (.329 - r) / .0515); }, 1]);
  // rim: a broad ring with its bolts, a deep black barrel, eight double spokes
  out.push([spin([[.116, .242], [.131, .241], [.1335, .236], [.1335, .209], [.13, .204], [.118, .203]], 56), tone('lip'), .5]);
  out.push([spin([[.12, .2045], [.06, .2], [-.03, .192], [-.11, .205], [-.125, .24]], 44), tone('rim'), .6]);
  for (let k = 0; k < (plain ? 12 : 24); k++) { const a = (k + .5) / (plain ? 12 : 24) * TAU; out.push([turned([.2225 * Math.sin(a), .2225 * Math.cos(a), .133], [0, 0, 1], [[0, .0062], [.0045, .006], [.0052, 0]], 6), tone('steel'), .5]); }
  for (let k = 0; k < 8; k++) for (const s of [-1, 1]) {
    const a = k / 8 * TAU, put3 = (r, w, z) => { const t = [s * w, r]; return [t[0] * Math.cos(a) + t[1] * Math.sin(a), -t[0] * Math.sin(a) + t[1] * Math.cos(a), z]; };
    const section = (r, near, far, z) => [put3(r, near, z - .004), put3(r, near + .004, z), put3(r, far - .004, z), put3(r, far, z - .004), put3(r, far, z - .03), put3(r, near, z - .03)], rows = [section(.066, .001, .023, .078), section(.095, .006, .0275, .088), section(.15, .0135, .039, .097), section(.2, .017, .056, .103)];
    out.push([sheet((i, j) => rows[Math.round(i * 3)][Math.round(j * 6) % 6], 3, 6), tone('rim'), .5]);
  }
  out.push([spin([[.06, .078], [.078, .076], [.083, .07], [.083, .047], [.09, .044], [.108, .042], [.111, .037], [.111, 0]], 36), tone('rim'), .5]);
  out.push([spin([[.1112, .029], [.1125, .028], [.1125, 0]], 30), tone('lip'), .5]);
  for (let k = 0; k < 6; k++) { const a = k / 6 * TAU; out.push([turned([.0605 * Math.sin(a), .0605 * Math.cos(a), .082], [0, 0, 1], [[0, .0088], [.016, .0082], [.0195, .005], [.0195, 0]], 6), tone('steel'), .5]); }
  if (!plain) { // the brake behind it
    out.push([spin([[-.012, .07], [-.012, .165], [.012, .165], [.012, .07]], 44), tone('steel'), .5]);
    out.push([spin([[-.03, .0], [.06, .0], [.06, .055], [-.03, .07]], 20), tone('under'), .5]);
  }
  return out;
}
const WHEEL = wheel(false), SPARE = wheel(true), flip = (list) => list.map((t) => t.map(([x, y, z]) => [-x, y, -z]));
for (const [key, x, z] of [['fl', 1.377, -.84], ['fr', 1.377, .84], ['rl', -1.377, -.84], ['rr', -1.377, .84]]) {
  const home = [x, HUB, z];
  for (const [list, t, crease] of WHEEL) { const m = mesh(list, t, PLASTIC, crease); if (z < 0) { m.position = m.position.map(([a, b, c]) => [-a, b, -c]); m.normal = m.normal.map(([a, b, c]) => [-a, b, -c]); } m.position = m.position.map((p) => add(p, home)); append(slot('wheels', `wheel_${key}`), m); }
  // the caliper stays with the hub
  const s = Math.sign(z); append(slot('suspention', `hub_${key}`), mesh(moved(Array.from({ length: 7 }, (_, i) => i).slice(1).flatMap((i) => block([-.135 * Math.cos((i - 3.5) * .16), .135 * Math.sin((i - 3.5) * .16), 0], [.062, .024, .062], .006, -(i - 3.5) * .16)), [x, HUB, z + s * .0]), tone('red'), PLASTIC, .7));
}

stiff = true;
// ---------------------------------------------------------------- the rear: two spare wheels in a frame, lamps, tubes
const SPARES = [[-1.63, 1.085, .205], [-1.63, 1.085, -.205]];
for (const at of SPARES) {
  for (const [list, t, crease] of SPARE) put('wheels', moved(at[2] > 0 ? list : flip(list), at), t, PLASTIC, crease);
  // a strap over each
  const line = Array.from({ length: 17 }, (_, i) => { const a = mix(-2.0, 2.0, i / 16), r = R + .004; return [at[0] + r * Math.sin(a), at[1] + r * Math.cos(a), at[2]]; });
  put('outer', line.slice(1).flatMap((b, i) => { const a = line[i], w = [0, 0, .024], o = unit(sub(a, at)).map((v) => v * .004); return [...quad(add(sub(a, w), o), add(add(a, w), o), add(add(b, w), o), add(sub(b, w), o))]; }), tone('black'), PLASTIC, .9);
}
put('outer', block([-2.03, 1.1, 0], [.05, .05, .045], .006), tone('steel'));
put('outer', block([-2.03, .99, 0], [.006, .2, .034], .002), tone('black'));
const pipe = (pts, r = .021, n = 5) => put('outer', tube(smooth(pts, n), r, 12), tone('satin'), PLASTIC, 1);
// frame round the spares: two rails from the roof to the tail, bars between them
for (const s of [-1, 1]) { pipe([[-1.12, 1.455, s * .47], [-1.3, 1.44, s * .47], [-1.75, 1.27, s * .5], [-2.2, 1.06, s * .54], [-2.24, .98, s * .54]]); pipe([[-1.24, 1.44, s * .47], [-1.27, 1.2, s * .5], [-1.3, .92, s * .52]]); pipe([[-1.75, 1.27, s * .5], [-1.5, 1.1, s * .51], [-1.3, .96, s * .52]], .016); }
pipe([[-1.24, 1.445, -.47], [-1.24, 1.445, 0], [-1.24, 1.445, .47]]); pipe([[-2.16, 1.08, -.53], [-2.16, 1.08, 0], [-2.16, 1.08, .53]]);
// two cans of their own and a tool box on the floor behind the cab
put('outer', block([-1.42, 1.0, .0], [.2, .17, .3], .012, 0, 2), tone('satin'), PLASTIC, .8);
// tail lamps: three red bars in a bright frame
const tail = () => -2.428;
for (const s of [-1, 1]) {
  const m = (list) => s > 0 ? list : mirrored(list), frame = (z0, z1, y0, y1, r) => m(tube([...smooth([[tail(z0) - .012, y0, z0], [tail(z1) - .012, y0, z1]], 4), ...smooth([[tail(z1) - .012, y1, z1], [tail(z0) - .012, y1, z0]], 4), [tail(z0) - .012, y0, z0]], r, 8));
  put('outer', m(sheet((i, j) => { const z = mix(.49, .815, i); return [tail(z) - .006, mix(.955, .83, j), z]; }, 8, 1)), tone('hole'));
  put('chrome', frame(.49, .815, .83, .955, .0085), tone('steel'), PLASTIC, .9);
  for (let k = 0; k < 3; k++) { const y = .857 + k * .0355; put('outer_glass_REAR', m(sheet((i, j) => { const z = mix(.503, .802, i), a = j * TAU; return [tail(z) - .012 + .012 * sq(Math.cos(a), .6), y + .0145 * sq(Math.sin(a), .6), z]; }, 8, 12)), () => [.16, .5], PLASTIC, .8); }
  // tips of the exhaust, square with round corners
  const tip = (x, k, y = .588) => (a) => [x, y + .032 * k * sq(Math.sin(a), .55), .43 + (.062 + .01 * Math.sin(a) * -1) * k * sq(Math.cos(a), .55)], rings = [tip(-2.1, .8), tip(-2.33, 1), tip(-2.342, 1.02), tip(-2.344, .9), tip(-2.25, .84)];
  put('chrome', m(sheet((i, j) => rings[Math.round(i * 4)](j * TAU), 4, 24)), tone('steel'), PLASTIC, .8);
  put('outer', m(sheet((i, j) => { const p = tip(-2.25, .85 * i)(j * TAU); return p; }, 1, 24)), tone('hole'));
}
// the tubes before the tail, the number, a plate under it all
for (const s of [-1, 1]) { pipe([[-2.36, .63, s * .5], [-2.47, .69, s * .485], [-2.535, .78, s * .47], [-2.54, .93, s * .465], [-2.525, 1.02, s * .44]], .02); pipe([[-2.535, .79, s * .2], [-2.54, .9, s * .2], [-2.535, 1.03, s * .2]], .016); pipe([[-2.4, .95, s * .47], [-2.54, .95, s * .465]], .016, 2); }
pipe([[-2.525, 1.02, -.44], [-2.535, 1.04, -.38], [-2.545, 1.045, 0], [-2.535, 1.04, .38], [-2.525, 1.02, .44]], .02, 8); pipe([[-2.535, .785, -.47], [-2.55, .785, 0], [-2.535, .785, .47]], .02, 6);
put('outer', block([-2.475, .69, 0], [.01, .105, .31], .004), (p, n) => n[0] < -.7 ? on('plate', .5 + p[2] / .31, .5 - (p[1] - .69) / .105) : T('black'));
put('chrome', bar([[-2.48, .636, -.17], [-2.48, .636, .17]], .007, 8), tone('steel'));
put('outer', block([-2.22, .52, 0], [.012, .11, .92], .004, .35), tone('under')); for (const z of [-.4, -.14, .14, .4]) put('outer', turned([-2.235, .525, z], [-1, 0, 0], [[0, .009], [.006, .008], [.007, 0]], 8), tone('steel'));
put('outer', block([-2.41, .9, 0], [.008, .05, .09], .003), (p, n) => n[0] < -.7 ? on('gt', .5 + p[2] / .09, .5 - (p[1] - .9) / .05) : T('black'));

// ---------------------------------------------------------------- the roof: a rack, the tent in its bag, three cans, a jack, two lamps
const roof = (x, z) => 2 - ray(skinTris.filter((t) => t[0][1] > 1.3), [x, 2, z], [0, -1, 0]);
{ const A = [-.95, .17], B = .55, loop = (y, r, grow = 0) => { const [a, b, z] = [A[0] - grow, A[1] + grow, B + grow], c = .07; put('outer', tube([[a + c, y, -z], [b - c, y, -z], [b - .02, y, -z + .02], [b, y, -z + c], [b, y, z - c], [b - .02, y, z - .02], [b - c, y, z], [a + c, y, z], [a + .02, y, z - .02], [a, y, z - c], [a, y, -z + c], [a + .02, y, -z + .02], [a + c, y, -z]], r, 9), tone('satin'), PLASTIC, .9); };
  loop(1.555, .0135); loop(1.635, .0135, .012);
  for (let k = 0; k < 9; k++) { const x = mix(A[0] + .06, A[1] - .06, k / 8); put('outer', block([x, 1.556, 0], [.03, .012, B * 2], .004), tone('satin')); }
  for (const x of [-.86, -.5, -.14, .1]) for (const s of [-1, 1]) put('outer', block([x, 1.597, s * (B + .008)], [.05, .09, .01], .003), tone('satin'));
  for (const z of [-.36, 0, .36]) for (const x of A) put('outer', block([x + Math.sign(x + .4) * .006, 1.597, z], [.01, .09, .05], .003), tone('satin'));
  // feet to the gutters
  for (const x of [-.78, -.4, 0]) for (const s of [-1, 1]) { const z = .625, y = roof(x, z); put('outer', plate([[x - .03, 1.55, s * .53], [x + .03, 1.55, s * .53], [x + .03, 1.53, s * .58], [x + .03, (Number.isFinite(y) ? y : 1.44) + .004, s * z], [x - .03, (Number.isFinite(y) ? y : 1.44) + .004, s * z], [x - .03, 1.53, s * .58]], [0, .006, 0]), tone('satin')); }
  // the bag: soft, with folds, half of it under a tarpaulin
  const bag = (x0, x1, y0, y1, z0, z1, soft, seed) => sheet((i, j) => { const a = j * TAU, x = mix(x0, x1, i), end = 1 - .1 * Math.max(0, Math.abs(i * 2 - 1) - .8) / .2, c = sq(Math.cos(a), .34), s = sq(Math.sin(a), .34), fold = soft * (Math.sin(x * 47 + a * 3 + seed) + .7 * Math.sin(x * 23 - a * 5 + seed * 2) + .5 * Math.sin(a * 9 + x * 11)); return [x, (y0 + y1) / 2 + (y1 - y0) / 2 * s * end + fold * Math.max(0, s), (z0 + z1) / 2 + ((z1 - z0) / 2 * end + fold) * c]; }, 26, 36);
  const caps = (x, y0, y1, z0, z1, dir) => block([x, (y0 + y1) / 2, (z0 + z1) / 2], [.03, (y1 - y0) * .9, (z1 - z0) * .9], .012, 0, 2);
  const [za, zb] = [-.19, .5];
  put('outer', [...bag(-.42, .06, 1.565, 1.725, za, zb, .0022, 1), ...caps(.055, 1.565, 1.725, za, zb), ...caps(-.415, 1.565, 1.725, za, zb)], tone('tarp'), PLASTIC, .8);
  put('outer', [...bag(-.9, -.4, 1.565, 1.755, za - .01, zb + .01, .005, 3), ...caps(-.895, 1.565, 1.755, za, zb), ...caps(-.405, 1.565, 1.75, za, zb)], tone('canvas'), PLASTIC, .9);
  for (const x of [-.76, -.56, -.28, -.06]) { const top = x < -.4 ? 1.766 : 1.733; put('outer', [[za - .018, 1.58], [za - .018, top - .03], [za + .02, top], [zb - .02, top], [zb + .018, top - .03], [zb + .018, 1.58]].map(([z, y]) => [x, y, z]).reduce((o, p, i, l) => i ? [...o, ...quad(add(l[i - 1], [-.017, 0, 0]), add(l[i - 1], [.017, 0, 0]), add(p, [.017, 0, 0]), add(p, [-.017, 0, 0]))] : o, []), tone('black')); put('outer', block([x, top + .002, (za + zb) / 2 + .12], [.04, .01, .05], .003), tone('steel')); }
  // cans
  for (let k = 0; k < 3; k++) { const z = -.285 - k * .088, at = [-.66, 1.695, z]; put('outer', block(at, [.33, .255, .078], .018, 0, 3), (p, n) => Math.abs(n[2]) > .9 ? on('can', .5 + (p[0] - at[0]) / .31, .5 - (p[1] - at[1]) / .24) : T('red'), PLASTIC, .8); for (const dz of [-.02, 0, .02]) put('outer', bar([[-.72, 1.82, z + dz], [-.71, 1.842, z + dz], [-.61, 1.842, z + dz], [-.6, 1.82, z + dz]], .0055, 6), tone('red')); put('outer', turned([-.53, 1.815, z], [.35, 1, 0], [[0, .019], [.022, .019], [.026, .015], [.026, 0]], 14), tone('yellow')); }
  put('outer', block([-.66, 1.7, -.373], [.03, .262, .272], .004), tone('black'));
  // the jack along the left rail
  put('outer', block([-.36, 1.665, -.592], [1.02, .034, .014], .003), tone('satin')); for (let k = 0; k < 22; k++) put('outer', turned([-.82 + k * .043, 1.665, -.5995], [0, 0, -1], [[0, .0062], [.0006, 0]], 8), tone('hole'));
  put('outer', block([-.02, 1.66, -.605], [.1, .085, .05], .01, 0, 2), tone('red')); put('outer', block([.13, 1.64, -.6], [.014, .12, .1], .004), tone('satin')); put('outer', bar([[-.05, 1.69, -.625], [-.62, 1.695, -.625]], .012, 10), tone('red'));
  // lamps
  for (const s of [-1, 1]) { const at = [.2, 1.625, s * .42]; put('outer', block(at, [.05, .085, .105], .008, .05, 2), tone('black')); put('outer', bar([[.19, 1.585, s * .42], [.17, 1.56, s * .42]], .008, 6), tone('satin')); for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) put('outer_glass_FRONT', block(add(at, [.0265, (r - 1) * .0235, (c - 1.5) * .0225]), [.004, .019, .0185], .0015), tone('white')); } }

// (the lamps' own glass is dark while they are off, the X and the work lamps are to be white by day as well)
{ const lit = slot('outer_glass_FRONT'); append(outer, { ...structuredClone({ position: lit.position.map((p) => [p[0] - .0012, p[1], p[2]]), normal: lit.normal, index: lit.index, kind: lit.kind }), uv: [lit.position.map(() => T('white'))] }); }

stiff = false;
// ---------------------------------------------------------------- the cockpit
const floorY = .78, tub = slot('salon_1'), dash = slot('salon_3'), seats = slot('salon_2'), cage = slot('tubes'), steer = slot('salon_3', 'steering_wheel');
paint(tub, (c, n, b) => b.n > 10000 ? (c[1] < floorY && Math.abs(c[2]) < .76 ? [flat('carpet'), CARPET] : [flat('vinyl'), LEATHER]) : b.n < 700 && b.high[0] - b.low[0] < .42 && b.low[1] > .6 ? [flat(b.high[1] > .95 && b.n > 400 ? 'steel' : 'black'), PLASTIC] : [flat('black'), LEATHER]);
// the small round clocks and what stood round them make room for real ones
const around = (b) => b.low[0] > .32 && b.high[0] < .47 && b.low[1] > .93 && b.high[1] < 1.16 && b.low[2] > -.6 && b.high[2] < .12 && b.n < 600;
strip(dash, around);
paint(dash, (c, n, b) => {
  const mid = mul(add(b.low, b.high), .5);
  if (b.n > 3000) return [flat('vinyl'), LEATHER];
  if (mid[0] > .55 && b.high[1] < .7) return [flat(b.high[0] - b.low[0] < .08 ? 'alu' : 'black'), PLASTIC];
  if (Math.abs(mid[2]) < .05 && mid[0] > .2 && mid[0] < .4) return [flat(b.low[1] > .895 || b.low[1] < .76 ? 'black' : 'steel'), PLASTIC];
  return [flat('black'), PLASTIC];
});
paint(steer, (c, n, b) => b.n > 4000 ? [flat('black'), LEATHER] : b.n > 2000 || b.n === 490 ? [flat('alu'), PLASTIC] : b.n > 850 ? [flat('black'), PLASTIC] : b.n > 700 ? [flat('steel'), PLASTIC] : [flat('black'), PLASTIC]);
paint(seats, (c, n, b) => [flat(b.n > 1500 && b.n < 2200 ? 'cord' : 'seat'), LEATHER]);
paint(cage, () => [flat('dark'), PAINT]);
// belts
const backs = trisOf(seats), front = (y, z) => .25 - ray(backs, [.25, y, z], [-1, 0, 0]), MIDDLE = .43;
const strap = (pts, wide) => pts.slice(1).flatMap((b, i) => { const a = pts[i], w = [0, 0, wide / 2], n = mul(unit(cross(sub(b, a), [0, 0, 1])), .003), q = (p, s, k) => add(add(p, mul(w, s)), mul(n, k)); return [...quad(q(a, -1, 1), q(a, 1, 1), q(b, 1, 1), q(b, -1, 1)), ...quad(q(a, -1, 0), q(b, -1, 0), q(b, 1, 0), q(a, 1, 0)), ...quad(q(a, 1, 0), q(b, 1, 0), q(b, 1, 1), q(a, 1, 1)), ...quad(q(a, -1, 0), q(a, -1, 1), q(b, -1, 1), q(b, -1, 0))]; });
const seatMid = (() => { const b = piecesOf(seats).find((q) => q.n > 4000 && q.low[2] > 0) ?? { low: [0, 0, .19], high: [0, 0, .67] }; return (b.low[2] + b.high[2]) / 2; })();
for (const z of [-.075, .075]) { const pts = [1.1, 1.0, .92, .84, .77].map((y, i) => { const w = seatMid + z * (1 - .16 * i), x = front(y, w); return [(x > -.6 && x < .1 ? x : -.3) + .01, y, w]; }); put('salon_2', both(strap([[pts[0][0] - .07, 1.14, pts[0][2]], ...pts], .048)), 'belt', SEAT, .9); }
put('salon_2', both(turned([front(.77, seatMid) + .012, .765, seatMid], [1, .3, 0], [[-.006, .03], [.006, .03], [.009, .026], [.009, 0]], 20)), 'alu', PLASTIC);
// lining under the roof
const roofIn = (x, z) => 1.2 + ray(skinTris.filter((t) => t[0][1] > 1.3), [x, 1.2, z], [0, 1, 0]);
put('salon_1', sheet((i, j) => { const x = mix(.18, -1.05, i), z = (j * 2 - 1) * .6, y = roofIn(x, z); return [x, (Number.isFinite(y) && y > 1.38 ? y : 1.44) - .012, z]; }, 12, 14), 'black', FELT, 1);

const LEAN = .2, game = { dials: [], switches: {} }, r4 = (v) => +v.toFixed(4);
const OUT = [-Math.cos(LEAN), Math.sin(LEAN), 0], UP = [Math.sin(LEAN), Math.cos(LEAN), 0];
/** A point on the board before the driver, or on the panel in the middle. */
const board = (y, z, far = 0) => add([.372 + Math.tan(LEAN) * (y - 1.055), y, z], mul(OUT, far)), desk = (y, z, far = 0) => add([.328 + Math.tan(LEAN) * (y - 1.055), y, z], mul(OUT, far));
const slab = (where, y, z, high, wide, far, thick, r, t, kind = PLASTIC) => put('salon_3', block(where(y, z, far - thick / 2), [thick, high, wide], r, -LEAN, 2), t, kind, .6);
slab(board, 1.055, -.415, .192, .32, 0, .06, .008, 'black', WRINKLE);
slab(board, 1.055, -.415, .18, .308, .0015, .006, .002, 'alu'); slab(board, 1.055, -.415, .176, .304, .0022, .006, .002, 'black', WRINKLE);
put('salon_3', block([.462, 1.03, -.28], [.012, .19, .72], .004), 'black'); // closes what the old clocks left open
// its hood
{ const rings = Array.from({ length: 25 }, (_, i) => { const z = mix(-.6, -.23, i / 24), dip = .02 * Math.abs(i / 12 - 1) ** 6; return smooth([[.52, 1.158, z], [.44, 1.178 - dip, z], [.37, 1.182 - dip, z], [.325, 1.176 - dip, z], [.315, 1.164 - dip, z], [.325, 1.154 - dip, z], [.4, 1.146 - dip, z]], 3); }); put('salon_3', sheet((i, j) => rings[Math.round(i * 24)][Math.round(j * 18)], 24, 18), 'vinyl', LEATHER, 1.2); for (const e of [0, 24]) put('salon_3', rings[e].slice(2).map((p, k) => [rings[e][0], rings[e][k + 1], p]), 'vinyl', LEATHER); }
const DIALS = [['speed', board, -.485, 1.03, .052], ['revs', board, -.345, 1.03, .052], ['fuel', board, -.47, 1.1165, .0195], ['water', board, -.415, 1.1165, .0195], ['oil', board, -.36, 1.1165, .0195], ['oilTemp', desk, .065, 1.022, .027]];
for (const [name, where, z, y, r] of DIALS) {
  const at = where(y, z, .0055), k = r > .04 ? 1 : .62;
  put('salon_3', turned(at, OUT, [[.0005, r - .001], [.0075 * k, r + .0008 * k], [.0085 * k, r + .0018 * k]], 52), 'dark', PLASTIC, .5);
  put('salon_3', turned(at, OUT, [[.0085 * k, r + .0018 * k], [.0098 * k, r + .0026 * k], [.0095 * k, r + .0042 * k], [.006 * k, r + .0052 * k], [-.005, r + .0054 * k]], 52), 'steel', PLASTIC, 1);
  put('salon_3', turned(at, OUT, [[-.0001, r + .0005], [-.0001, 0]], 36), 'dark', PLASTIC);
  game.dials.push([name, at.map(r4), r]);
}
// the panel in the middle: lamps, gear and time, switches, the oil's heat
slab(desk, 1.055, -.062, .15, .352, 0, .07, .01, 'black', WRINKLE); slab(desk, 1.055, -.062, .138, .34, .0015, .006, .002, 'alu'); slab(desk, 1.055, -.062, .134, .336, .0022, .006, .002, 'black', WRINKLE);
for (const y of [.997, 1.113]) for (const z of [-.22, .096]) put('salon_3', turned(desk(y, z, .002), OUT, [[0, .0045], [.0016, .004], [.002, 0]], 12), 'steel', PLASTIC);
const LAMPS = { y: 1.094, z: -.205, step: .0205 };
slab(desk, LAMPS.y, LAMPS.z + 4 * LAMPS.step, .022, .188, .0045, .005, .002, 'dark');
for (let i = 0; i < 9; i++) put('salon_3', turned(desk(LAMPS.y, LAMPS.z + i * LAMPS.step, .0045), OUT, [[0, .0078], [.0014, .0076], [.0016, .0062], [.0002, .0056]], 18), 'steel', PLASTIC);
game.signals = [desk(LAMPS.y, LAMPS.z, .0052).map(r4), LAMPS.step];
slab(desk, 1.088, .0555, .034, .087, .005, .007, .0025, 'steel'); slab(desk, 1.088, .0555, .0315, .0845, .0058, .007, .0022, 'dark');
game.display = desk(1.088, .0555, .0062).map(r4);
for (const [name, z, tall, wide] of [['lights', -.203, .0175, .0105], ['spots', -.171, .0175, .0105], ['cabin', -.139, .0175, .0105], ['wipers', -.1, .0135, .0135], ['washer', -.061, .0135, .0135], ['hazard', -.018, .016, .016]]) {
  const y = 1.022, at = desk(y, z, .0095), [u, v, s] = sign(name), face = (p, n) => { const d = sub(p, at); return Math.abs(dot(n, OUT)) > .8 ? [u + s * (.5 + d[2] / tall * .46), v + s * (.5 - dot(d, UP) / tall * .46), 1] : flat('black'); };
  if (wide === tall) { put('salon_3', turned(desk(y, z, .002), OUT, [[0, tall + .0038], [.0035, tall + .003], [.0037, tall + .0012], [.0005, tall + .0008]], 28), 'steel', PLASTIC, .8); put('salon_3', turned(desk(y, z, .002), OUT, [[0, tall], [.0112, tall], [.0126, tall - .0016], [.013, 0]], 28), face, PLASTIC, .5); }
  else { slab(desk, y, z, tall * 2 + .0075, wide * 2 + .0062, .0045, .004, .0017, 'steel'); put('salon_3', block(at, [.0115, tall * 2, wide * 2], .0024, -LEAN, 2), face, PLASTIC, .5); put('salon_3', block(desk(y + tall * .74, z, .0145), [.003, .0055, wide * 1.55], .0013, -LEAN, 2), name === 'lights' ? 'ivory' : 'red', PLASTIC, .6); }
  game.switches[name] = { at: at.map(r4), size: [r4(tall * Math.cos(LEAN) + .0055 * Math.sin(LEAN)), wide] };
}
// shelf before the co-driver: handle, a strip of metal
put('salon_3', tube(smooth([[.4, 1.06, .24], [.362, 1.062, .25], [.348, 1.062, .28], [.345, 1.062, .44], [.348, 1.062, .6], [.362, 1.062, .63], [.4, 1.06, .64]], 5), .011, 12), 'black', LEATHER, 1.2);
for (const z of [.245, .635]) put('salon_3', turned([.384, 1.061, z], [-1, 0, 0], [[-.01, .017], [.002, .0165], [.004, .013]], 18), 'steel', PLASTIC);
// handbrake between the seats, a fire extinguisher before the co-driver
put('salon_3', bar([[-.16, .69, 0], [-.05, .722, 0], [.06, .79, 0]], .009, 10), 'steel', PLASTIC); put('salon_3', bar([[.0, .753, 0], [.075, .8, 0]], .0155, 12), 'black', LEATHER); put('salon_3', turned([.075, .8, 0], [.85, .52, 0], [[0, .0075], [.014, .0075], [.016, 0]], 12), 'red', PLASTIC);
put('salon_1', turned([.42, .525, .3], [0, 0, 1], [[0, 0], [0, .034], [.008, .05], [.28, .05], [.3, .034], [.312, .016], [.335, .016], [.335, 0]], 22), 'red', PLASTIC, .8); for (const z of [.36, .53]) put('salon_1', turned([.42, .525, z], [0, 0, 1], [[0, .0515], [.02, .0515]], 22), 'steel', PLASTIC);
// plates under the feet
put('salon_1', block([.64, .535, -.4], [.012, .2, .36], .003, -.62), 'alu', PLASTIC); put('salon_1', block([.62, .55, .45], [.012, .24, .4], .003, -.7), 'alu', PLASTIC);

// ---------------------------------------------------------------- pictures
const picture = (name, image) => doc.createTexture(name).setImage(image).setMimeType('image/webp'), plain = async (w, h, rects) => picture('plain', await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${rects}</svg>`)).flatten().webp({ lossless: true }).toBuffer());
const [colour, shine] = await parts(), partsMap = picture('parts', colour), partsGloss = picture('parts-gloss', shine), [cab, cabShine] = await pictures(sharp), cabin = picture('cabin', cab), cabinGloss = picture('cabin-gloss', cabShine);
paint(slot('suspention'), () => [T('under')]);
for (const n of ['outer', 'wheels', 'suspention']) materials.get(n).setBaseColorTexture(partsMap).setMetallicRoughnessTexture(partsGloss).setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(1).setMetallicFactor(1);
for (const n of ['salon_1', 'salon_2', 'salon_3', 'tubes']) materials.get(n).setBaseColorTexture(cabin).setMetallicRoughnessTexture(cabinGloss).setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(1).setMetallicFactor(1);
materials.get('carcass_2108R').setBaseColorTexture(await plain(64, 32, '<rect width="32" height="32" fill="#c07c12"/><rect x="32" width="32" height="32" fill="#0c0d0f"/>')).setRoughnessFactor(.24).setMetallicFactor(.15);
// (only what has a picture gets the game's own shine and dirt)
chrome.uv[0] = chrome.uv[0].map(([u]) => [Math.abs(u - T('silver')[0]) < .02 ? .75 : .25, .5]);
materials.get('chrome').setBaseColorTexture(await plain(64, 32, '<rect width="32" height="32" fill="#e8eaec"/><rect x="32" width="32" height="32" fill="#8f8d89"/>')).setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(.14).setMetallicFactor(.95);
materials.get('outer_glass_REAR').setBaseColorTexture(await plain(96, 32, '<rect width="32" height="32" fill="#a8150c"/><rect x="32" width="32" height="32" fill="#d9660c"/><rect x="64" width="32" height="32" fill="#d8d8d4"/>')).setBaseColorFactor([1, 1, 1, .95]);

// ---------------------------------------------------------------- light, and back into the file
for (const mats of groups.values()) for (const [m, g] of mats) { // corners nobody uses any more only cost time
  const used = new Map(), index = g.index.map((i) => { if (!used.has(i)) used.set(i, used.size); return used.get(i); }), keep = (list) => [...used.keys()].map((i) => list[i]);
  [g.position, g.normal, g.uv[0], g.kind, g.index] = [keep(g.position), keep(g.normal), keep(g.uv[0]), keep(g.kind), index];
  const bad = g.position.findIndex((p) => p.some((v) => !Number.isFinite(v))); if (bad >= 0) throw new Error(`${m.getName()}: a corner nowhere`);
}
if (!process.env.DARK) await lightCabin(groups);
const buffer = root.listBuffers()[0], count = [];
for (const [group, mats] of groups) for (const [material, g] of mats) {
  if (!g.index.length) continue;
  const parent = places.get(group), home = new Matrix4().fromArray(parent.getWorldMatrix()).invert(), turn = new Matrix4().extractRotation(home), v = new Vector3(), name = `${group}.${material.getName()}`;
  const make = (type, array) => doc.createAccessor().setType(type).setArray(array).setNormalized(array instanceof Uint8Array).setBuffer(buffer), inside = /^(salon_\d|tubes)$/.test(material.getName());
  const p = doc.createPrimitive().setMaterial(material).setIndices(make('SCALAR', Uint32Array.from(g.index))).setAttribute('TEXCOORD_0', make('VEC2', Float32Array.from(g.uv[0].flatMap((q) => [Math.min(1, Math.max(0, q[0])), Math.min(1, Math.max(0, q[1]))]))))
    .setAttribute('POSITION', make('VEC3', Float32Array.from(g.position.flatMap((q) => v.fromArray(q).applyMatrix4(home).toArray()))))
    .setAttribute('NORMAL', make('VEC3', Float32Array.from(g.normal.flatMap((q) => v.fromArray(q).applyMatrix4(turn).normalize().toArray()))));
  if (inside) p.setAttribute('_LIGHT', make('VEC4', Uint8Array.from(g.light ? g.light.flat() : g.kind.flatMap((k) => [.7, .8, 0, k / 15]), (q) => Math.round(q * 255))));
  parent.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
  count.push([g.index.length / 3, name]);
}
root.setExtras({ ...root.getExtras(), detailed: true });
await doc.transform(prune({ keepAttributes: true, keepLeaves: true }), weld(), meshopt({ encoder: MeshoptEncoder, level: 'medium', quantizePosition: 16, quantizeNormal: 10, quantizeTexcoord: 16 }));
await io.write(to, doc);
console.log(count.sort((a, b) => b[0] - a[0]).map((c) => c.join(' ')).join('\n'), '\ntriangles', count.reduce((s, c) => s + c[0], 0));
console.log('for src/car/shape.ts:', JSON.stringify(game));
