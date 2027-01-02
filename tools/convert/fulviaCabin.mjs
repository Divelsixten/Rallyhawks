// The inside of the Lancia. The model has a dashboard, the backs of the seats, a roll cage, a roof and a steering wheel, all
// of them black and without a picture. Everything else is built here: wooden fascia with the rims of the instruments and
// the switches, seats, belts, pedals, gear lever, handbrake, door cards, floor, boot, and the pictures they all share.
// Dashboard, instruments, steering wheel and pads of the pedals are only a first sketch: fulviaDash.mjs replaces them.
// Under the bonnet goes the engine of the VAZ, a little smaller. Coordinates as in the game: x ahead, y up, z right, m.
export const PLASTIC = 0, SEAT = 1, CARPET = 2, FELT = 3, VELVET = 4, WRINKLE = 5, PAINT = 8, LACQUER = 9, LEATHER = 10;

/** The pixels to one step of these numbers; a second strip of wood, for the rim of the steering wheel, lies below the signs. */
const SIDE = 1024, FINE = 2, TILE = 64, SIGNS = 320, SIGN = 128;
export const WOOD = 224, RIM = [456, 520];
/** One picture for the whole cabin: plain colours in a row, the wood above, the signs of the switches below. [colour, roughness, metal] */
const TONES = {
  vinyl: ['#252322', .8, 0], black: ['#1b1a1a', .7, 0], carpet: ['#33302c', 1, 0], felt: ['#8f8878', 1, 0], seat: ['#211f1e', .85, 0], cord: ['#1e1c1c', .95, 0],
  steel: ['#b9babb', .25, 1], alu: ['#a2a4a6', .4, 1], cage: ['#84888c', .45, 0], silver: ['#8b98a3', .1, 0], belt: ['#a31c16', .8, 0], rubber: ['#1c1c1c', .95, 0], ivory: ['#e3dcc6', .5, 0], red: ['#b02018', .5, 0], dark: ['#0d0d0e', .9, 0], bay: ['#16263c', .6, 0],
};
export const NAMES = Object.keys(TONES);
export const flat = (tone) => { const i = NAMES.indexOf(tone); if (i < 0) throw new Error(tone); return [(i + .5) * TILE / SIDE, (WOOD + 8 + TILE / 2) / SIDE]; };
/** The order of the signs, each on a black key. */
export const KEYS = ['lights', 'spots', 'washer', 'wipers', 'hazard', 'cabin', 'badge', 'heat'];
const ART = {
  lights: '<path d="M62 40a24 24 0 0 1 0 48z" fill="#d8d4c6"/><path d="M52 44 30 50M52 58 28 60M52 70 28 72M52 84 30 82" stroke="#d8d4c6" stroke-width="5"/>',
  spots: '<path d="M64 38a26 26 0 0 1 0 52z" fill="none" stroke="#d8d4c6" stroke-width="5"/><path d="M54 44H28M54 58H26M54 72H26M54 86H28" stroke="#d8d4c6" stroke-width="5"/>',
  washer: '<path d="M30 92q34-16 68 0M64 82V58M64 58q-4-16-22-16M64 58q4-16 22-16" fill="none" stroke="#d8d4c6" stroke-width="5"/>',
  wipers: '<path d="M26 54q38-28 76 0L82 86q-18-10-36 0z" fill="none" stroke="#d8d4c6" stroke-width="5"/><path d="M64 88 46 48" stroke="#d8d4c6" stroke-width="6"/>',
  hazard: '<path d="M64 32 98 92H30z" fill="none" stroke="#e03a22" stroke-width="7"/><path d="M64 54 80 82H48z" fill="none" stroke="#e03a22" stroke-width="4"/>',
  cabin: '<circle cx="64" cy="60" r="14" fill="#d8d4c6"/><path d="M64 30v10M64 80v10M34 60h10M84 60h10M43 39l7 7M78 74l7 7M85 39l-7 7M50 74l-7 7" stroke="#d8d4c6" stroke-width="5"/>',
  badge: '<rect width="128" height="128" fill="#d9d4bd"/><circle cx="64" cy="64" r="57" fill="none" stroke="#8d8768" stroke-width="3"/><circle cx="64" cy="64" r="46" fill="none" stroke="#a9a380" stroke-width="7" stroke-dasharray="3 3"/><path d="M64 12v104M12 64h104" stroke="#b9b394" stroke-width="3"/><path d="M20 47h88v34H20z" fill="#17459a"/><text x="64" y="70.5" font-family="Liberation Serif, serif" font-weight="700" font-size="19" text-anchor="middle" fill="#e9e6d6">LANCIA</text>',
  heat: '<path d="M0 0h128v128H0z" fill="#1b1a1a"/>' + Array.from({ length: 45 }, (_, i) => `<rect x="${9 + i % 5 * 23}" y="${5 + Math.floor(i / 5) * 13.4}" width="17" height="9" rx="1.5" fill="#050505" stroke="#3b3a38" stroke-width="1.2"/>`).join(''),
};
export const sign = (key) => { const i = KEYS.indexOf(key); return [i * SIGN / SIDE, SIGNS / SIDE, SIGN / SIDE]; };

export async function pictures(sharp) {
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), P = SIDE * FINE, colour = Buffer.alloc(P * P * 3, 40), shine = Buffer.alloc(P * P * 3);
  for (let i = 0; i < P * P; i++) shine.set([255, 190, 0], 3 * i);
  // mahogany: calm straight grain with a slow shimmer across it, and short fine pores
  const rnd = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
  const noise = (x, y) => { const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, s = f * f * (3 - 2 * f), t = g * g * (3 - 2 * g); return (rnd(i, j) * (1 - s) + rnd(i + 1, j) * s) * (1 - t) + (rnd(i, j + 1) * (1 - s) + rnd(i + 1, j + 1) * s) * t; };
  for (const [from, to] of [[0, WOOD], RIM]) for (let y = from * FINE; y < to * FINE; y++) for (let x = 0; x < P; x++) {
    const u = x / FINE, v = y / FINE + noise(x / FINE * .007, y / FINE * .02) * 7, band = noise(u * .006 + 3, v * .16) * .6 + noise(u * .011, v * .5 + 40) * .4, ribbon = noise(u * .012 + v * .03, v * .02 + 9), fibre = noise(u * .09, v * 1.9);
    const pore = Math.max(0, noise(u * .13 + 7, v * 2) - .7) * 3.1, light = .74 + .34 * (band - .3) + .16 * ribbon + .14 * (fibre - .5) - pore * .38, k = 3 * (y * P + x);
    colour.set([146, 65 + 8 * (ribbon - .5), 29].map((c) => Math.max(0, Math.min(255, c * light))), k);
    shine.set([255, 60 + 40 * pore, 0], k);
  }
  NAMES.forEach((n, i) => { const [c, r, m] = TONES[n], rgb = hex(c); for (let y = WOOD * FINE; y < (WOOD + 8 + TILE + 8) * FINE; y++) for (let x = i * TILE * FINE; x < (i + 1) * TILE * FINE; x++) { const k = 3 * (y * P + x); colour.set(rgb, k); shine.set([255, r * 255, m * 255], k); } });
  const keys = KEYS.map((k, i) => `<g transform="translate(${i * SIGN} ${SIGNS})"><rect width="128" height="128" fill="#1d1d1e"/>${ART[k]}</g>`).join('');
  const raw = { raw: { width: P, height: P, channels: 3 } };
  return [
    await sharp(colour, raw).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${P}" height="${P}" viewBox="0 0 ${SIDE} ${SIDE}">${keys}</svg>`) }]).webp({ quality: 92, effort: 6, smartSubsample: true }).toBuffer(),
    await sharp(shine, raw).resize(SIDE, SIDE).webp({ quality: 88, effort: 6 }).toBuffer(),
  ];
}

// ---------------------------------------------------------------- shapes: lists of triangles, each three points
export const add = (a, b) => a.map((v, i) => v + b[i]), sub = (a, b) => a.map((v, i) => v - b[i]), mul = (a, k) => a.map((v) => v * k), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
export const quad = (a, b, c, d) => [[a, b, c], [a, c, d]];
/** A sheet over the unit square. */
export const sheet = (f, m, n) => { const out = []; for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) out.push(...quad(f(i / m, j / n), f((i + 1) / m, j / n), f((i + 1) / m, (j + 1) / n), f(i / m, (j + 1) / n))); return out; };
/** Turned about the line from `at` along `axis`: pairs of (how far along, radius). */
export const turned = (at, axis, line, round = 20) => {
  const x = unit(axis), y = unit(cross(x, Math.abs(x[1]) < .9 ? [0, 1, 0] : [1, 0, 0])), z = cross(x, y);
  return sheet((i, j) => { const [far, r] = line[Math.round(i * (line.length - 1))], a = j * 2 * Math.PI; return add(at, add(mul(x, far), add(mul(y, r * Math.cos(a)), mul(z, r * Math.sin(a))))); }, line.length - 1, round).filter(([a, b, c]) => Math.hypot(...cross(sub(b, a), sub(c, a))) > 1e-10);
};
/** A round bar along a line of points. */
export const bar = (points, r, round = 10) => points.slice(1).flatMap((b, i) => turned(points[i], sub(b, points[i]), [[0, 0], [0, r], [Math.hypot(...sub(b, points[i])), r], [Math.hypot(...sub(b, points[i])), 0]], round));
/** A smooth line through points, n pieces between two. */
export const smooth = (pts, n = 6) => { const at = (i) => pts[Math.min(Math.max(i, 0), pts.length - 1)], out = []; for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < n; k++) { const t = k / n, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]; out.push(b.map((_, q) => .5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3))); } out.push(at(pts.length - 1)); return out; };
/** A tube along a line, its ends closed by half a ball. */
export const tube = (line, r, round = 12) => {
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
/** A box with round edges, seen in a frame: `at` its middle, `lean` turns it about z. */
export function block(at, size, r = .004, lean = 0, fine = 1) {
  const h = size.map((v) => v / 2), c = Math.cos(lean), s = Math.sin(lean), out = [], n = fine * 2 + 1;
  const place = (p) => { const q = p.map((v, i) => Math.max(-(h[i] - r), Math.min(h[i] - r, v))), d = unit(sub(p, q)), w = Math.hypot(...sub(p, q)) ? add(q, mul(d, r)) : p; return add(at, [w[0] * c - w[1] * s, w[0] * s + w[1] * c, w[2]]); };
  const steps = (k) => { const e = Array.from({ length: fine + 1 }, (_, i) => r * (1 - Math.cos(i / fine * Math.PI / 2))); return [...e.map((v) => v - h[k]), ...e.reverse().map((v) => h[k] - v)]; };
  for (const k of [0, 1, 2]) for (const side of [-1, 1]) {
    const a = (k + 1) % 3, b = (k + 2) % 3, A = steps(a), B = steps(b), at = (i, j) => { const p = [0, 0, 0]; p[k] = side * h[k]; p[a] = A[i]; p[b] = B[j]; return place(p); };
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const f = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)]; out.push(...quad(...(side > 0 ? f : f.reverse()))); }
  }
  return out;
}
/** A band of cloth along points, `wide` across z. */
const strap = (points, wide, thick = .003) => points.slice(1).flatMap((b, i) => { const a = points[i], n = mul(unit(cross(sub(b, a), [0, 0, 1])), thick), w = [0, 0, wide / 2], c = (p, s, t) => add(add(p, mul(w, s)), mul(n, t)); return [...quad(c(a, -1, 1), c(a, 1, 1), c(b, 1, 1), c(b, -1, 1)), ...quad(c(a, -1, 0), c(b, -1, 0), c(b, 1, 0), c(a, 1, 0)), ...quad(c(a, 1, 0), c(b, 1, 0), c(b, 1, 1), c(a, 1, 1)), ...quad(c(a, -1, 0), c(a, -1, 1), c(b, -1, 1), c(b, -1, 0))]; });
export const both = (list) => [...list, ...list.map(([a, b, c]) => [a, c, b].map(([x, y, z]) => [x, y, -z]))];
const shifted = (list, by) => list.map((t) => t.map((p) => add(p, by)));
export const facesOf = (g) => { const out = []; for (let t = 0; t < g.index.length; t += 3) out.push([0, 1, 2].map((k) => g.position[g.index[t + k]])); return out; };
/** What of it lies on the side of the plane x = `at` that `sign` points to. */
const cut = (list, at, sign) => list.flatMap((tri) => {
  const out = [], d = tri.map((p) => (p[0] - at) * sign);
  for (let i = 0; i < 3; i++) { const j = (i + 1) % 3; if (d[i] >= 0) out.push(tri[i]); if (d[i] * d[j] < 0) out.push(add(tri[i], mul(sub(tri[j], tri[i]), d[i] / (d[i] - d[j])))); }
  return out.length < 3 ? [] : out.slice(2).map((p, i) => [out[0], out[i + 1], p]);
});

/** Triangles with normals that are smooth up to `crease` (rad) and a picture: a tone, or a function of the point and its triangle's normal and middle. */
export function mesh(list, tone, kind, crease = .7) {
  const g = { position: [], normal: [], uv: [[]], index: [], kind: [] }, key = (p) => p.map((v) => Math.round(v * 2e4)).join(), at = new Map(), limit = Math.cos(crease);
  const faces = list.map((t) => { const n = cross(sub(t[1], t[0]), sub(t[2], t[0])); return { t, n, u: unit(n) }; });
  for (const f of faces) for (const p of f.t) { const k = key(p); if (!at.has(k)) at.set(k, []); at.get(k).push(f); }
  const seen = new Map();
  for (const f of faces) for (const p of f.t) {
    let n = [0, 0, 0];
    for (const o of at.get(key(p))) if (dot(o.u, f.u) > limit) n = add(n, o.n);
    n = unit(n);
    // (a patch rather than a point of the tone: a mesh whose corners all share one would lose it when it is packed)
    const spot = typeof tone === 'string' ? flat(tone) : tone(p, f.u, mul(add(add(f.t[0], f.t[1]), f.t[2]), 1 / 3)), uv = spot.length > 2 ? spot : [spot[0] + .012 * Math.sin(p[0] * 9 + p[2] * 7), spot[1] + .012 * Math.sin(p[1] * 9 - p[2] * 5)], k = key(p) + n.map((v) => Math.round(v * 60)).join() + uv.map((v) => Math.round(v * 4000)).join();
    if (!seen.has(k)) { seen.set(k, g.position.length); g.position.push(p); g.normal.push(n); g.uv[0].push(uv.slice(0, 2)); g.kind.push(kind); }
    g.index.push(seen.get(k));
  }
  return g;
}
/** Pieces that were drawn inside out are turned (they enclose a negative volume). */
function outward(list) {
  const up = list.map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, at = new Map(), volume = new Map(), from = list[0][0];
  list.forEach((t, i) => t.forEach((p) => { const k = p.map((v) => Math.round(v * 5e3)).join(); if (at.has(k)) up[root(i)] = root(at.get(k)); else at.set(k, i); }));
  list.forEach((t, i) => { const [a, b, c] = t.map((p) => sub(p, from)), r = root(i); volume.set(r, (volume.get(r) ?? 0) + dot(a, cross(b, c))); });
  return list.map((t, i) => volume.get(root(i)) < 0 ? [t[0], t[2], t[1]] : t);
}
/** Nearest hit of a ray with the triangles. */
export function ray(list, o, d) {
  let best = Infinity;
  for (const [a, b, c] of list) {
    const e = sub(b, a), f = sub(c, a), p = cross(d, f), det = dot(e, p);
    if (Math.abs(det) < 1e-12) continue;
    const s = sub(o, a), u = dot(s, p) / det, q = cross(s, e), v = dot(d, q) / det, w = dot(f, q) / det;
    if (u >= 0 && v >= 0 && u + v <= 1 && w > 0 && w < best) best = w;
  }
  return best;
}

/** What the game has to know as well (src/car/shape.ts): dials [name, z, y, radius], keys [name, z, y, half height, half width, kind]. */
const LEAN = .36;
const DIALS = [['speed', -.3955, .839, .0445], ['revs', -.2955, .839, .0445], ['water', -.4745, .836, .0255], ['oil', -.2165, .836, .0255]];
const SWITCH = [['lights', -.158, .806, .0135, .0095], ['spots', -.128, .806, .0135, .0095], ['wipers', -.092, .806, .0125, .0125], ['washer', -.056, .806, .0125, .0125], ['hazard', -.012, .806, .015, .015], ['cabin', .032, .806, .0135, .0095]];
const MIDDLE = .343;

export async function furnish({ doc, cabin, into, append, sharp, io, other }) {
  const [colour, shine] = await pictures(sharp), base = doc.createTexture('cabin').setImage(colour).setMimeType('image/webp'), gloss = doc.createTexture('cabin-gloss').setImage(shine).setMimeType('image/webp'), made = new Map();
  const slot = (name) => { if (!made.has(name)) made.set(name, doc.createMaterial(name).setBaseColorTexture(base).setMetallicRoughnessTexture(gloss).setMetallicFactor(1).setRoughnessFactor(1).setDoubleSided(true)); return made.get(name); };
  const put = (name, list, tone, kind, crease, group = 'body') => append(into(group, slot(name)), mesh(list, tone, kind, crease));
  const of = (...names) => names.flatMap((n) => facesOf(cabin.get(n)));

  // the steering wheel: where it is, how it leans
  const wheel = of('INTER.003'), points = wheel.flat(), span = (f) => { const v = points.map(f); return [Math.min(...v), Math.max(...v)]; };
  let lean = 0, thin = Infinity;
  for (let a = 0; a < Math.PI / 2; a += .002) { const [low, high] = span((p) => p[0] * Math.cos(a) - p[1] * Math.sin(a)); if (high - low < thin) [thin, lean] = [high - low, a]; }
  const axis = [Math.cos(lean), -Math.sin(lean), 0], rise = [Math.sin(lean), Math.cos(lean), 0], mean = (d) => { const [a, b] = span((p) => dot(p, d)); return (a + b) / 2; };
  const middle = add(add(mul(axis, mean(axis)), mul(rise, mean(rise))), [0, 0, mean([0, 0, 1])]), radius = (span((p) => p[2])[1] - span((p) => p[2])[0]) / 2;
  const rimmed = (t) => t.every((p) => { const d = sub(p, middle), a = dot(d, axis); return Math.hypot(...sub(d, mul(axis, a))) > radius - .027; });
  put('salon_3', wheel.filter(rimmed), 'black', VELVET, .9, 'steering_wheel');
  put('salon_3', wheel.filter((t) => !rimmed(t)), 'alu', PLASTIC, .9, 'steering_wheel');
  put('salon_3', turned(add(middle, mul(axis, -.052)), axis, [[0, 0], [0, .0205], [.0015, .0225], [.006, .0225]], 24), (p) => { const [u, v, s] = sign('badge'), d = sub(p, middle); return [u + s * (.5 + d[2] * 20), v + s * (.5 - (d[1] * axis[0] + d[0] * -axis[1]) * 20), 1]; }, PLASTIC, .5, 'steering_wheel');

  // dashboard: the model's own shape, a wooden fascia laid onto it, padded lip above
  const dash = of('INTER.001'), face = (y, z) => -.3 + ray(dash, [-.3, y, z], [1, 0, 0]);
  put('salon_1', dash, 'vinyl', PLASTIC, .6);
  const wood = (y, z, out = .003) => [face(y, z) - out * Math.cos(LEAN), y + out * Math.sin(LEAN), z], LOW = .782, HIGH = .884, END = .607;
  const grain = ([, y, z]) => [.5 + z / 1.24, (8 + (WOOD - 16) * (HIGH - y) / (HIGH - LOW)) / SIDE, 1];
  // from door to door; its upper edge comes down at both ends, where the dashboard bends away towards the pillars
  const fascia = (i, j, out) => {
    const z = END * Math.sin((i - .5) * Math.PI), ease = Math.min(Math.max((Math.abs(z) - .515) / (END - .515), 0), 1), top = HIGH - .042 * ease * ease * (3 - 2 * ease);
    const round = Math.max(0, Math.abs(z) - END + .014) / .014, cut = .012 * (1 - Math.sqrt(Math.max(0, 1 - round * round)));
    return wood(top - cut + (LOW - top + 2 * cut) * j, z, out);
  };
  put('salon_1', sheet((i, j) => fascia(i, j, .0045), 44, 8), grain, PLASTIC, .9);
  const edge = (out) => [...Array.from({ length: 45 }, (_, i) => fascia(i / 44, 0, out)), ...Array.from({ length: 8 }, (_, j) => fascia(1, (j + 1) / 8, out)), ...Array.from({ length: 44 }, (_, i) => fascia(1 - (i + 1) / 44, 1, out)), ...Array.from({ length: 8 }, (_, j) => fascia(0, 1 - (j + 1) / 8, out))];
  const inner = edge(.0045), outer = edge(-.002);
  put('salon_1', inner.slice(1).flatMap((p, i) => quad(inner[i], p, outer[i + 1], outer[i])), 'black', PLASTIC);
  put('salon_1', bar(inner.filter((_, i) => i % 2 === 0), .0016, 5), 'steel', PLASTIC);

  const out = [-Math.cos(LEAN), Math.sin(LEAN), 0], spot = (y, z, far) => { const p = wood(y, z, .0045); return add(p, mul(out, far)); };
  const game = { dials: [], switches: [] };
  for (const [name, z, y, r] of DIALS) {
    const at = spot(y, z, .002);
    put('salon_3', turned(at, out, [[-.006, r], [.004, r], [.0062, r + .0016], [.0062, r + .004], [.003, r + .0062], [-.006, r + .0062]], 40), 'steel', PLASTIC, .6);
    put('salon_3', turned(at, out, [[-.0012, r + .001], [-.0012, 0]], 40), 'dark', WRINKLE);
    game.dials.push([name, at.map((v) => +v.toFixed(4)), r]);
  }
  for (const [name, z, y, high, wide] of SWITCH) {
    const at = spot(y, z, .004), [u, v, s] = sign(name), up = [Math.sin(LEAN), Math.cos(LEAN), 0];
    put('salon_3', block(spot(y, z, -.001), [.005, high * 2 + .009, wide * 2 + .009], .002, -LEAN), 'dark', PLASTIC);
    put('salon_3', block(at, [.011, high * 2, wide * 2], .0022, -LEAN), (p, n) => { const d = sub(p, at); return dot(n, out) > .8 ? [u + s * (.5 + d[2] / high * .5), v + s * (.5 - dot(d, up) / high * .5), 1] : flat('black'); }, PLASTIC);
    game.switches.push([name, at.map((q) => +q.toFixed(4)), +(high * Math.cos(LEAN) + .0055 * Math.sin(LEAN)).toFixed(4), wide]);
  }
  // the strip for the warning lamps, the box with gear and time, and a grab rail for the co-driver
  const strip = (y, z0, z1, high, far) => block(spot(y, (z0 + z1) / 2, far), [.004, high, z1 - z0], .0015, -LEAN);
  put('salon_3', strip(.858, -.165, .03, .018, 0), 'dark', WRINKLE);
  for (let i = 0; i < 9; i++) put('salon_3', turned(spot(.858, -.1525 + i * .0212, .002), out, [[0, .0062], [.0015, .0062], [.0015, .0046], [0, .004]], 14), 'steel', PLASTIC);
  game.signals = spot(.858, -.1525, .0035).map((q) => +q.toFixed(4));
  const box = spot(.836, .1, .012);
  put('salon_3', block(box, [.024, .038, .096], .004, -LEAN), 'black', WRINKLE);
  game.display = add(box, mul(out, .0126)).map((q) => +q.toFixed(4));
  const rail = [[.84, .24], [.84, .5]].map(([y, z]) => [spot(y, z, 0), spot(y, z, .03)]);
  put('salon_3', bar([rail[0][0], rail[0][1], spot(.84, .33, .034), spot(.84, .41, .034), rail[1][1], rail[1][0]], .007, 10), 'black', PLASTIC);
  for (const [foot] of rail) put('salon_3', turned(foot, out, [[0, .013], [.004, .012], [.004, 0]], 14), 'steel', PLASTIC);
  // heater on the middle console
  const console_ = (y, z, far = .003) => [-.3 + ray(dash, [-.3, y, z], [1, 0, 0]) - far, y, z];
  for (const y of [.7, .675, .65]) {
    const p = console_(y, 0), [u, v, s] = sign('heat');
    put('salon_3', block(p, [.003, .012, .13], .001, -.3), (q, n) => n[0] < -.7 ? [u + s * (.5 + q[2] * 7), v + s * (.5 - (q[1] - y) * 30), 1] : flat('black'), PLASTIC);
    put('salon_3', block(add(p, [-.008, 0, (y - .675) * 1.4]), [.014, .012, .007], .002), 'ivory', PLASTIC);
  }
  for (const z of [-.055, 0, .055]) { const p = console_(.6, z, .002); put('salon_3', turned(p, [-1, .28, 0], [[0, .021], [.004, .021], [.005, .0185], [.001, .0175], [.001, 0]], 20), (q, n, c) => flat(Math.hypot(c[1] - p[1], c[2] - p[2]) > .0165 ? 'steel' : 'dark'), PLASTIC); }

  // steering column
  put('salon_3', of('INTER.005'), 'black', PLASTIC);
  put('salon_1', bar([add(middle, mul(axis, .07)), add(middle, mul(axis, .42))], .021, 14), 'black', PLASTIC);
  for (const side of [-1, 1]) { const root = add(middle, mul(axis, .07)), tip = add(add(middle, mul(axis, .045)), [0, .015, side * .135]); put('salon_3', bar([add(root, [0, 0, side * .02]), tip], .0035, 8), 'steel', PLASTIC); put('salon_3', bar([tip, add(tip, [0, .004, side * .025])], .0058, 10), 'black', PLASTIC); }

  // floor, tunnel, footwells and the step up to the back seat; all carpet
  const FLOOR = .262, TOE = .6, STEP = -.5, WIDE = .566, TUNNEL = .105;
  const along = [[STEP, FLOOR], [TOE, FLOOR], [.79, .46], [.83, .845]];
  put('salon_1', along.slice(1).flatMap(([x1, y1], i) => { const [x0, y0] = along[i]; return quad([x0, y0, -WIDE - .03], [x0, y0, WIDE + .03], [x1, y1, WIDE + .03], [x1, y1, -WIDE - .03]); }), 'carpet', CARPET);
  const hump = (x, a) => { const t = Math.max(-1, Math.min(1, a * 1.25)); return [x, FLOOR - .01 + .15 * Math.pow(1 - Math.abs(t) ** 3.2, .45), a * 1.1 * TUNNEL]; };
  put('salon_1', sheet((i, j) => hump(.78 - i * 1.3, 1 - 2 * j), 12, 18), 'carpet', CARPET);
  put('salon_1', [...quad([STEP, .395, -.6], [STEP, .395, .6], [STEP, FLOOR, .6], [STEP, FLOOR, -.6]), ...quad([STEP, .395, .6], [STEP, .395, -.6], [-1, .41, -.6], [-1, .41, .6])], 'carpet', CARPET);
  put('salon_1', both(quad([.55, FLOOR, .57], [.55, .86, .59], [.84, .86, .585], [.84, FLOOR, .565])), 'vinyl', PLASTIC);
  for (const side of [-1, 1]) put('salon_1', block([.33, FLOOR + .004, side * .335], [.46, .008, .36], .003), 'rubber', PLASTIC);
  // the plate under his heels, and a rest for the co-driver's feet
  put('salon_1', block([.69, .365, MIDDLE], [.012, .2, .36], .003, -.75), 'alu', PLASTIC);
  for (let i = 0; i < 4; i++) put('salon_1', block(add([.672, .357, MIDDLE], mul([.73, .68, 0], (i - 1.5) * .045)), [.01, .006, .34], .002, -.75), 'rubber', PLASTIC);

  // pedals hang from the bulkhead
  for (const [z, x, y, high, wide] of [[-.445, .6, .405, .06, .062], [-.35, .6, .405, .06, .062]]) {
    put('salon_1', bar([[.74, .66, z], [.69, .53, z], [x + .016, y, z]], .0085, 8), 'black', PLASTIC);
    put('salon_1', block([x, y, z], [.013, high, wide], .003, -.5), 'alu', PLASTIC);
    for (let i = -1; i < 2; i++) put('salon_1', block(add([x - .007, y + .004, z], mul([.48, .88, 0], i * .018)), [.006, .008, wide - .012], .002, -.5), 'rubber', PLASTIC);
  }
  put('salon_1', block([.64, .362, -.262], [.012, .17, .05], .004, -.62), 'alu', PLASTIC);
  put('salon_1', block([.655, .36, -.525], [.014, .15, .055], .004, -.7), 'rubber', PLASTIC);

  // gear lever with its gaiter, and the handbrake
  const knob = [.085, .705, -.012], shaft = [[.2, .4, 0], [.165, .5, -.002], [.11, .62, -.008], knob];
  put('salon_1', bar(shaft, .0065, 10), 'steel', PLASTIC);
  put('salon_1', turned(add(knob, [0, -.012, 0]), [-.25, 1, 0], [[0, .006], [.006, .016], [.018, .0235], [.03, .0215], [.039, .012], [.042, 0]], 18), 'black', PLASTIC, .9);
  put('salon_1', turned([.2, .395, 0], [-.3, 1, 0], [[0, .07], [.01, .068], [.02, .05], [.032, .05], [.042, .036], [.055, .036], [.066, .022], [.085, .018], [.1, .008]], 18), 'rubber', PLASTIC, .6);
  put('salon_1', bar([[-.3, .42, 0], [-.16, .455, 0], [-.02, .535, 0]], .0085, 10), 'steel', PLASTIC);
  put('salon_1', bar([[-.085, .498, 0], [.005, .55, 0]], .0155, 12), 'black', PLASTIC);
  put('salon_1', turned([.005, .55, 0], [.86, .5, 0], [[0, .0075], [.014, .0075], [.016, 0]], 12), 'red', PLASTIC);
  put('salon_1', block([-.25, .412, 0], [.16, .03, .07], .008), 'rubber', PLASTIC);

  // seats: the model's backs, and cushions with raised sides; the middle is corduroy
  const back = of('INTER.002'), front = (y, z) => .2 - ray(back, [.2, y, z], [-1, 0, 0]);
  put('salon_2', back, 'seat', SEAT, .9);
  const cushion = (i, j) => { const x = .285 - i * .5, a = 2 * j - 1, side = Math.max(0, Math.abs(a) - .6) / .4, nose = Math.max(0, .12 - i) / .12; return [x, .43 + .012 * (1 - i) - .05 * nose * nose + .04 * Math.sin(side * Math.PI * .82) ** 1.5 - .045 * side ** 5, MIDDLE + a * .232]; };
  const pad = sheet((i, j) => cushion(i, 1 - j), 16, 22), rim = (p) => [p[0], .29, p[2]], skirt = [...Array.from({ length: 16 }, (_, i) => [cushion((i + 1) / 16, 0), cushion(i / 16, 0)]), ...Array.from({ length: 16 }, (_, i) => [cushion(i / 16, 1), cushion((i + 1) / 16, 1)]), ...Array.from({ length: 22 }, (_, j) => [cushion(0, j / 22), cushion(0, (j + 1) / 22)])];
  const centre = (t) => t.every((p) => Math.abs(p[2] - MIDDLE) < .142 && p[0] < .22);
  put('salon_2', both([...pad.filter((t) => !centre(t)), ...skirt.flatMap(([a, b]) => quad(a, rim(a), rim(b), b))]), 'seat', SEAT, .9);
  const cords = (a, b, n, at) => Array.from({ length: n }, (_, k) => sheet((i, j) => { const z = a + (b - a) * (k + j) / n, lift = .0055 * Math.sin(j * Math.PI) ** .7 + .0012; return at(i, z, lift); }, 9, 4)).flat();
  put('salon_2', both(cords(MIDDLE + .14, MIDDLE - .14, 9, (i, z, lift) => { const p = cushion(.13 + i * .82, (z - MIDDLE) / .464 + .5); return [p[0], p[1] + lift, p[2]]; })), 'cord', SEAT, 1);
  put('salon_2', both(cords(MIDDLE + .14, MIDDLE - .14, 9, (i, z, lift) => { const y = .475 + i * .4; return [front(y, z) + lift, y, z]; })), 'cord', SEAT, 1);
  for (const side of [-1, 1]) for (const z of [.13, .55]) put('salon_1', block([.02, .278, side * z], [.56, .018, .022], .003), 'steel', PLASTIC);
  // belts: over the shoulders and across the lap, red
  const buckle = [-.11, .5];
  for (const z of [-.07, .07]) put('salon_2', both(strap([.93, .88, .8, .7, .6, .52].map((y) => { const t = (.93 - y) / .41; return [front(Math.min(y, .9), MIDDLE + z * (1 - .55 * t)) + .009, y, MIDDLE + z * (1 - .6 * t)]; }).concat([[buckle[0], buckle[1], MIDDLE + z * .3]]), .046)), 'belt', SEAT, .9);
  for (const z of [-.07, .07]) put('salon_2', both(strap([[front(.9, MIDDLE + z) + .009, .93, MIDDLE + z], [-.36, .955, MIDDLE + z], [-.43, .93, MIDDLE + z], [-.66, .84, MIDDLE + z]], .046)), 'belt', SEAT, .9);
  for (const s of [-1, 1]) put('salon_2', both(sheet((i, j) => { const z = MIDDLE + s * (.02 + .21 * i), y = .492 + .012 * Math.sin(i * 3) - .04 * i * i, x = -.115 - .07 * i * i; return [x + (j - .5) * .044, y + (j - .5) * .012, z]; }, 8, 1)), 'belt', SEAT, .9);
  put('salon_2', both(turned([buckle[0], buckle[1] + .004, MIDDLE], [.3, 1, 0], [[-.006, .03], [.006, .03], [.009, .026], [.009, 0]], 20)), 'alu', PLASTIC);
  // the small seat behind
  put('salon_2', of('INTER.006'), 'seat', SEAT, .9);
  for (const side of [-1, 1]) put('salon_2', block([-.68, .435, side * .275], [.34, .1, .53], .035, .05, 3), 'seat', SEAT, .9);

  // the sides: the door's part is a piece of its own, so that it goes with the door
  const DOOR = [-.522, .494], GAP = .004, card = of('INTER.007'), sill = of('INTER.011', 'INTER.013');
  for (const [list, tone] of [[card, 'vinyl'], [sill, 'black']]) {
    put('salon_1', [...cut(list, DOOR[0] - GAP, -1), ...cut(list, DOOR[1] + GAP, 1)], tone, PLASTIC);
    put('salon_1', cut(cut(list, DOOR[0], 1), DOOR[1], -1), tone, PLASTIC);
  }
  put('salon_1', of('INTER.012').filter((_, i) => i % 3 === 0 || true), 'steel', PLASTIC, .9);
  const flank = facesOf(cabin.get('INTER.007')).filter((t) => t[0][2] > 0), wall = (x, y) => ray(flank, [x, y, 0], [0, 0, 1]);
  // ribbed panel with a bright line, armrest, crank, handle, pocket
  const panel = [];
  for (let k = 0; k < 7; k++) panel.push(...sheet((i, j) => { const x = .44 - .9 * i, y = .555 + .026 * (k + j); return [x, y, wall(x, y) - .002 - .007 * Math.sin(j * Math.PI) ** .7]; }, 8, 4));
  put('salon_1', both(panel), 'cord', PLASTIC, 1);
  for (const y of [.548, .744]) put('salon_1', both(bar(Array.from({ length: 7 }, (_, i) => { const x = .445 - .91 * i / 6; return [x, y, wall(x, y) - .003]; }), .0035, 6)), 'steel', PLASTIC);
  put('salon_1', both(block([-.16, .6, .532], [.3, .045, .062], .018, .06, 3)), 'vinyl', PLASTIC, .9);
  const hub = [.19, .6, wall(.19, .6)];
  put('salon_1', both(turned(hub, [0, 0, -1], [[0, .02], [.02, .018], [.026, .012], [.026, 0]], 18)), 'steel', PLASTIC);
  put('salon_1', both(bar([add(hub, [0, 0, -.022]), add(hub, [-.05, -.055, -.028]), add(hub, [-.075, -.085, -.03])], .0055, 8)), 'steel', PLASTIC);
  put('salon_1', both(turned(add(hub, [-.075, -.085, -.028]), [0, 0, -1], [[0, .006], [.004, .011], [.022, .01], [.026, 0]], 14)), 'black', PLASTIC);
  const latch = [.3, .69, wall(.3, .69)];
  put('salon_1', both(turned(latch, [0, 0, -1], [[0, .024], [.005, .022], [.008, .012], [.014, .01], [.014, 0]], 18)), 'steel', PLASTIC);
  put('salon_1', both(bar([add(latch, [0, 0, -.012]), add(latch, [-.085, -.004, -.018])], .0055, 8)), 'steel', PLASTIC);
  const pocket = (i, j) => { const x = .42 - .62 * i, y = .31 + .13 * j; return [x, y, wall(x, y) - .012 - .03 * Math.sin(Math.PI * Math.min(1, Math.max(0, i))) ** .4 * (.5 + .5 * j)]; };
  put('salon_1', both(sheet(pocket, 12, 3)), 'vinyl', PLASTIC);

  // roof, shelf, mirror, cage
  const lining = of('INTER.008'), above = (t) => (t[0][1] + t[1][1] + t[2][1]) / 3 > 1.17;
  put('salon_1', lining.filter(above), 'felt', FELT, .8);
  put('salon_1', lining.filter((t) => !above(t)), 'vinyl', PLASTIC, .8);
  put('salon_1', of('INTER.009'), 'vinyl', PLASTIC);
  put('salon_1', of('INTER.010'), (p, n, c) => flat(n[0] < -.9 && c[1] < 1.207 && c[1] > 1.145 && Math.abs(c[2]) < .118 ? 'silver' : 'black'), PAINT);
  put('tubes', outward(of('INTER')), 'cage', PAINT, .9);
  // a fire extinguisher before the co-driver's seat, a helmet net there is none of
  put('salon_1', turned([.33, .318, .17], [0, 0, 1], [[0, 0], [0, .03], [.008, .044], [.27, .044], [.29, .03], [.3, .014], [.325, .014], [.325, 0]], 20), (p, n, c) => flat(c[2] > .465 ? 'black' : 'red'), PLASTIC);
  for (const z of [.235, .41]) put('salon_1', turned([.33, .318, z], [0, 0, 1], [[0, .0455], [.02, .0455]], 20), 'steel', PLASTIC);

  // the walls round engine and boot, with the floor between them left out; a spare wheel lies in the boot
  const low = facesOf(cabin.get('INTER.004')).filter((t) => t.every((p) => p[0] > .8) || t.every((p) => p[0] < -.95)).filter(([a, b, c]) => a[1] + b[1] + c[1] < 1.5 || Math.abs(unit(cross(sub(b, a), sub(c, a)))[1]) < .5);
  put('carcass_inner', low, 'bay', PAINT);
  put('salon_1', turned([-1.5, .5, .02], [.08, 1, 0], [[0, .12], [.01, .19], [0, .2], [.02, .285], [.06, .3], [.12, .3], [.155, .28], [.15, .2], [.135, .185], [.12, .12], [.125, 0]], 30), (p, n, c) => flat(Math.hypot(c[0] + 1.5, c[2] - .02) < .2 ? 'alu' : 'rubber'), PLASTIC, .6);

  // the engine: the other car's, smaller
  const from = await io.read(other), MOVE = { scale: .85, from: [.94, .29, 0], to: [.9, .215, 0] };
  const engine = from.getRoot().listNodes().find((n) => n.getName() === 'body.engine'), m = engine.getWorldMatrix(), prim = engine.getMesh().listPrimitives()[0], old = prim.getMaterial();
  const g = { position: [], normal: [], uv: [[]], index: [...prim.getIndices().getArray()] }, at = prim.getAttribute('POSITION'), no = prim.getAttribute('NORMAL'), uv = prim.getAttribute('TEXCOORD_0');
  for (let i = 0; i < at.getCount(); i++) {
    const p = at.getElement(i, []), n = no.getElement(i, []), go = (v, w) => [0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k] * w);
    g.position.push(add(MOVE.to, mul(sub(go(p, 1), MOVE.from), MOVE.scale)));
    g.normal.push(unit(go(n, 0)));
    g.uv[0].push(uv.getElement(i, []));
  }
  const copy = (t) => t && doc.createTexture(t.getName()).setImage(t.getImage()).setMimeType(t.getMimeType());
  const iron = doc.createMaterial('engine').setBaseColorTexture(copy(old.getBaseColorTexture())).setNormalTexture(copy(old.getNormalTexture())).setMetallicRoughnessTexture(copy(old.getMetallicRoughnessTexture())).setMetallicFactor(old.getMetallicFactor()).setRoughnessFactor(old.getRoughnessFactor()).setDoubleSided(true);
  append(into('body', iron), g);
  console.log('for src/car/shape.ts:', JSON.stringify(game));
  return { ring: { middle, lean, radius } };
}
