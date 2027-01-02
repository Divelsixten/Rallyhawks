// The forest: where trees stand and what kinds, and how they are drawn. Close trees are full models, the next ones
// lighter models, everything beyond is one draw call of pictures. They take turns through a fine dither, and all
// of them bend in the same gusts as the grass.
import * as THREE from 'three/webgpu';
import { ON_CHANGE } from '../look/buffers';
import type RAPIER from '@dimforge/rapier3d-compat';
import {
  atan, attribute, cameraPosition, cameraViewMatrix, cos, cross, dFdx, dFdy, dot, float, floor, fwidth, hash, interleavedGradientNoise, length, mix, mod, normalLocal, normalize, positionGeometry,
  pow, saturate, screenCoordinate, select, sin, smoothstep, step, texture, time, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { REAR_LAYER, WORLD_ONLY } from '../look/shadows';
import { outsideCar, toCar } from '../look/carSpace';
import { airU } from '../look/airLight';
import { fogU } from '../look/fog';
import type { PlantQuality } from '../look/quality';
import { U } from '../look/uniforms';
import type { PathIndex, Station } from './course';
import { barkPhoto, foliageAtlas, mipChain, pictureTexture } from './foliage';
import { WAYS, type Felling, type Solid } from './felling';
import type { Grove } from './grove';
import { mulberry32, noise, sat } from './relief';
import { HALF_WORLD } from './terrain';
import { BIRCH, LARCH, SNAG, TREES, VIEWS, frame, portraits, treeGeometry, type Detail } from './trees';
import { WIND, gustAt, type N, type V2, type V3, type V4 } from './vegetation';

type Height = (x: number, z: number) => number;

/** 0..1: trees on the mountain foot and around the forest descent. */
export function forestAt(x: number, z: number, h: number): number {
  const foot = sat((h - 58) / 10) * sat((x - 230) / 60) * sat((330 - z) / 60);
  const descent = sat((x - 520) / 50) * sat((z + 250) / 40) * sat((330 - z) / 50) * sat((h - 27) / 8);
  return sat(Math.max(foot, descent) * 1.5 + noise(x / 47, z / 47) * .9 - .75);
}

export interface Tree {
  x: number; y: number; z: number;
  yaw: number;
  scale: number;
  /** Extra height. */
  stretch: number;
  /** Brightness. */
  tone: number;
  /** Tilt of the trunk (m sideways per m up). */
  lean: number;
  variant: number;
  /** What a car runs into, if one can get there. */
  solid?: Solid;
  /** It has been run over: see packFall. */
  fall?: number;
}

/** Some birches are young, and some hang down to the ground where there is room for it. */
function birchAt(x: number, z: number, gap: number, or: number): number {
  const k = ((Math.imul(Math.round(x * 8), 73856093) ^ Math.imul(Math.round(z * 8), 19349663)) >>> 8 & 1023) / 1024;
  return k < .14 ? 11 : k < .42 && gap > 5 ? 10 : or;
}

/** The same trees for every player, with a collider wherever a car can get to. */
export function plantForest(height: Height, roads: PathIndex[], rng: () => number, rapier: typeof RAPIER, world: RAPIER.World,
  avenue: { loop: Station[]; grove: Grove; deep: Station[]; rows: [number, number, number][] }): Tree[] {
  const trees: Tree[] = [], own = mulberry32(6143);
  for (let i = 0; i < 36000; i++) {
    const x = 180 + rng() * (HALF_WORLD - 190), z = -HALF_WORLD + 10 + rng() * (HALF_WORLD + 330);
    const keep = rng(), size = rng(), yaw = rng() * Math.PI * 2, tone = .82 + rng() * .32;
    const h = height(x, z), wood = forestAt(x, z, h);
    if (keep > wood * .75) continue;
    const gap = Math.min(...roads.map((r) => { const q = r.nearest(x, z); return q.dist - q.half; }));
    if (gap < 3.2) continue;
    // birches and young trees like the light at the edges, larches stand in groups, old spruces hold the middle
    const open = sat(1.25 - wood) * .55 + sat(1 - gap / 14) * .3, group = noise(x / 38 + 9, z / 38), pick = own(), which = own();
    let variant = which < .5 ? 0 : 1;
    if (pick < .035) variant = 7;
    else if (pick < .05 + open * .42) variant = birchAt(x, z, gap, which < .5 ? 5 : 6);
    else if (pick < .2 + open * .55) variant = 2;
    else if (group > .56) variant = which < .55 ? 3 : 4;
    // the deep wood is dark: no birches, and old ragged trees between the full ones
    if (avenue.grove(x, z) > .5) variant = TREES[variant].kind === BIRCH ? 9 : variant === 1 || variant > 2 && variant < 5 ? 8 : variant;
    const o = TREES[variant];
    let scale = .68 + size * .58;
    if (o.foot < 2 && o.kind !== SNAG) scale = Math.min(scale, (gap + .5) / o.reach); // no boughs in the driver's face
    const lean = (own() - .5) * (own() < .08 ? .34 : .07);
    const tree: Tree = { x, y: h - .12, z, yaw, scale, stretch: .9 + keep * .35, tone, lean, variant };
    trees.push(tree);
    if (gap < 40) tree.solid = world.createCollider(rapier.ColliderDesc.cylinder(2, Math.max(.1, o.trunk * scale)).setTranslation(x, h + 1.8, z));
  }
  // its young trees, which fill the space between floor and crowns
  const young = mulberry32(2203), deep = avenue.deep, old = trees.filter((t) => avenue.grove(t.x, t.z) > 0);
  for (let i = 0; i < deep.length * 32; i++) {
    const s = deep[Math.floor(young() * deep.length)], out = (young() < .5 ? -1 : 1) * (s.half + 2.2 + young() ** .9 * 44), x = s.x - s.tz * out, z = s.z + s.tx * out, size = young(), lanky = young() < .4, yaw = young() * 6.283, tone = .8 + young() * .3;
    const gap = Math.min(...roads.map((r) => { const q = r.nearest(x, z); return q.dist - q.half; })), variant = lanky ? 9 : 2, o = TREES[variant];
    // low beside the road, so that the next bend stays in sight
    const scale = Math.min(lanky ? .5 + size * .9 : .16 + size ** 2 * .5, (gap + .3) / o.reach, gap * .5 / o.tall + .12), tall = o.tall * scale;
    if (gap < (Math.abs(s.curvature) > .012 ? 3.4 : 1.8) || lanky && gap < 5 || forestAt(x, z, height(x, z)) < .3 || old.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < (.5 + tall * .22) ** 2)) continue;
    const y = height(x, z), tree: Tree = { x, y: y - .05, z, yaw, scale, stretch: .9 + size * .3, tone, lean: (young() - .5) * .12, variant };
    trees.push(tree);
    old.push(tree);
    if (tall > 2.5) tree.solid = world.createCollider(rapier.ColliderDesc.cylinder(Math.min(2, tall / 2), Math.max(.05, o.trunk * scale)).setTranslation(x, y + Math.min(2, tall / 2) - .1, z));
  }
  // windbreaks: rows of birches planted along the open road
  for (const [from, to, side] of avenue.rows) avenue.loop.forEach((s, i) => {
    if (s.s < from || s.s > to || i % 2 || own() < .14) return;
    const out = side * (s.half + 5.6 + own() * .9), x = s.x - s.tz * out, z = s.z + s.tx * out, variant = birchAt(x, z, 6, own() < .65 ? 5 : 6), scale = .82 + own() * .4;
    if (roads.some((r) => { const q = r.nearest(x, z); return q.dist - q.half < 4.6; })) return;
    const y = height(x, z);
    const tree: Tree = { x, y: y - .12, z, yaw: own() * 6.283, scale, stretch: .95 + own() * .3, tone: .85 + own() * .3, lean: (own() - .5) * .08, variant };
    trees.push(tree);
    tree.solid = world.createCollider(rapier.ColliderDesc.cylinder(2, TREES[variant].trunk * scale).setTranslation(x, y + 1.8, z));
  });
  // light groves of birch, with a larch here and there, on the island and along its shore
  for (let i = 0; i < 2600; i++) {
    const x = -HALF_WORLD + 20 + own() * 520, z = 230 + own() * (HALF_WORLD - 250), pick = own(), size = own(), yaw = own() * 6.283, y = height(x, z);
    if (y < 1.1 || noise(x / 52 + 3, z / 52 + 8) < .56 + pick * .14) continue;
    const gap = Math.min(...roads.map((r) => { const q = r.nearest(x, z); return q.dist - q.half; }));
    if (gap < 4.4 || trees.some((t) => (t.x - x) ** 2 + (t.z - z) ** 2 < 9)) continue;
    const variant = pick < .1 ? 3 : birchAt(x, z, 9, pick < .6 ? 5 : 6), scale = .62 + size * .55;
    const tree: Tree = { x, y: y - .12, z, yaw, scale, stretch: .9 + own() * .3, tone: .85 + own() * .3, lean: (own() - .5) * .1, variant };
    trees.push(tree);
    if (gap < 40) tree.solid = world.createCollider(rapier.ColliderDesc.cylinder(2, Math.max(.1, TREES[variant].trunk * scale)).setTranslation(x, y + 1.8, z));
  }
  return trees;
}

/** The low sun throws the middle of a tree's shadow this far (m); its distance decides whether the shadow is drawn. */
const THROW = 25;
const FRAMES = TREES.map(frame);

/** Per tree: aAt = foot and yaw, aHow = scale, height scale, tone, lean, aKind = kind, picture, half width and height of its frame (m). */
const FLOATS = { aAt: 4, aHow: 4, aKind: 4 } as const;
type Slots = Record<keyof typeof FLOATS, THREE.InstancedBufferAttribute>;

/** Changed places as near to each other as this are sent in one go. */
const GAP = 48;

/** `trees` in an order that moves as few as possible: newcomers take the places of those who left, then the last ones do. */
export function settled<T>(before: readonly T[], trees: readonly T[]): T[] {
  const fresh = new Set(trees), next: (T | undefined)[] = before.map((t) => fresh.delete(t) ? t : undefined), news = [...fresh];
  for (let i = 0; i < trees.length; i++) if (next[i] === undefined) {
    let t = news.pop();
    while (t === undefined) t = next.pop();
    next[i] = t;
  }
  next.length = trees.length;
  return next as T[];
}

class Copies {
  readonly mesh: THREE.Mesh;
  private readonly slots: Slots;
  private readonly geometry = new THREE.InstancedBufferGeometry();
  private shown: Tree[] = [];

  constructor(name: string, shape: THREE.BufferGeometry, material: THREE.Material, room: number) {
    this.geometry.setIndex(shape.index);
    for (const [k, a] of Object.entries(shape.attributes)) this.geometry.setAttribute(k, a);
    this.slots = Object.fromEntries(Object.entries(FLOATS).map(([k, n]) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, room) * n), n).setUsage(ON_CHANGE);
      this.geometry.setAttribute(k, a);
      return [k, a];
    })) as unknown as Slots;
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.name = name;
    this.mesh.frustumCulled = false;
    this.geometry.instanceCount = 0;
    this.mesh.visible = false;
  }

  /**
   * `anew`: some of them have moved. `sorted`: in this order; else whoever is there already keeps his place. Only places
   * that changed are sent. What was not sent yet because nothing drew it stays noted.
   */
  fill(trees: readonly Tree[], anew = false, sorted = true): void {
    const { aAt, aHow, aKind } = this.slots, before = this.shown, next = sorted ? trees : settled(before, trees), ranges: [number, number][] = [];
    for (let i = 0; i < next.length; i++) {
      const t = next[i], bent = t.fall ?? t.lean;
      if (before[i] === t && !(anew && aHow.getW(i) !== Math.fround(bent))) continue;
      const f = FRAMES[t.variant], last = ranges[ranges.length - 1];
      aAt.setXYZW(i, t.x, t.y, t.z, t.yaw);
      aHow.setXYZW(i, t.scale, t.scale * t.stretch, t.tone, bent);
      aKind.setXYZW(i, TREES[t.variant].kind, t.variant, f.half, f.tall);
      if (last && i - last[1] < GAP) last[1] = i + 1; else ranges.push([i, i + 1]);
    }
    if (!ranges.length && next.length === before.length) return;
    this.shown = next.slice();
    for (const a of ranges.length ? [aAt, aHow, aKind] : []) {
      for (const [from, to] of ranges) a.addUpdateRange(from * 4, (to - from) * 4);
      if (a.updateRanges.length > 12) {
        const from = Math.min(...a.updateRanges.map((u) => u.start)), to = Math.max(...a.updateRanges.map((u) => u.start + u.count));
        a.clearUpdateRanges();
        a.addUpdateRange(from, to - from);
      }
      a.needsUpdate = true;
    }
    this.geometry.instanceCount = next.length;
    this.mesh.visible = next.length > 0;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}

const at = attribute('aAt', 'vec4') as unknown as V4, how = attribute('aHow', 'vec4') as unknown as V4, kind = attribute('aKind', 'vec4') as unknown as V4;
const own = at.x.mul(.731).add(at.z.mul(.417)).fract() as unknown as N;
const is = (k: number): N => step(.5, float(1).sub(kind.x.sub(k).abs())) as N;

/** How far the wind carries a point of the tree: the trunk bends from the root, boughs bob and twigs rustle (not in the shadows: their maps are too coarse, it would only flicker). `flex`, `phase`: see aPart. */
function blown(local: V3, gust: N, flex: N, phase: N, calm = false): V3 {
  const t = time.mul(U.wind), beat = own.mul(6.283), p = phase.mul(6.283).add(beat);
  // the trunk swings slowly around the push of the gust; slim birches give way more, dead wood hardly
  const supple = is(BIRCH).mul(.75).add(1).sub(is(SNAG).mul(.8));
  const swing = sin(t.mul(own.mul(.5).add(1.35)).add(beat)).mul(gust.mul(.2).add(.05));
  const push = WIND.mul(gust.mul(.62).add(.05).add(swing)).add(vec2(WIND.y.negate(), WIND.x).mul(sin(t.mul(1.13).add(beat.mul(1.7))).mul(.09)));
  const up = max0(local.y).div(13), bend = push.mul(up.mul(up)).mul(supple).mul(1.6);
  const bob = sin(t.mul(2.7).add(p)).mul(gust.mul(.17).add(.025)).add(sin(t.mul(4.9).add(p.mul(2.3))).mul(gust.mul(.05)));
  const shiver = gust.mul(gust).mul(.06).add(.008).mul(is(BIRCH).mul(1.2).add(1));
  const rustle = vec3(
    sin(t.mul(13).add(local.x.mul(9)).add(p)), sin(t.mul(16.7).add(local.z.mul(11)).add(p.mul(1.9))), sin(t.mul(14.9).add(local.y.mul(8)).add(p.mul(1.3))),
  ).mul(shiver);
  const drag = WIND.mul(gust.mul(.28));
  return vec3(bend.x, dot(bend, bend).mul(-.06), bend.y)
    .add(vec3(drag.x, bob.mul(calm ? .4 : 1).sub(gust.mul(.06)), drag.y).add(calm ? vec3(0) : rustle).mul(flex)) as V3;
}
const max0 = (v: unknown): N => (v as N).max(0) as N;

/** Three colours along 0..1. */
const ramp = (a: V3, b: V3, c: V3, x: N): V3 => mix(mix(a, b, smoothstep(0, .5, x)), c, smoothstep(.5, 1, x)) as V3;

/**
 * No two trees share a green: spruces run from blue over deep green to olive, larches and birches stay in the fresh
 * greens of early summer. Within a crown every bough (`bough` 0..1) drifts from its tree's hue, a few have turned, and the tips are paler.
 */
function leaves(tone: N, light: N, bough: N): V3 {
  const hue = at.x.mul(.377).add(at.z.mul(.619)).fract(), drift = bough.sub(.5);
  const h = saturate(hue.add(drift.mul(.34))) as unknown as N, turned = smoothstep(.9, .94, bough.mul(7.31).fract()) as unknown as N;
  const spruce = ramp(vec3(.062, .1, .083), vec3(.066, .108, .052), vec3(.096, .124, .05), h);
  const larch = ramp(vec3(.092, .15, .062), vec3(.125, .182, .06), vec3(.172, .205, .064), h);
  const birch = ramp(vec3(.088, .142, .046), vec3(.122, .178, .05), vec3(.168, .205, .056), h);
  const fresh = mix(mix(vec3(.13, .17, .085), vec3(.2, .26, .1), is(LARCH)), vec3(.21, .27, .085), is(BIRCH));
  const old = mix(vec3(.155, .098, .05), vec3(.235, .215, .06), is(LARCH).max(is(BIRCH)));
  const body = mix(mix(spruce, larch, is(LARCH)), birch, is(BIRCH));
  const tip = mix(mix(body, old, turned.mul(.75)), fresh, smoothstep(.55, 1, tone).mul(light).mul(.5));
  // each needle stands out against the dark between them
  return mix(body.mul(.27), tip, light).mul(tone.mul(1.55).add(.42)).mul(drift.mul(.36).add(1)) as V3;
}

/** The photographed bark at a point of the trunk, its mossy side away from the sun. */
const barkAt = (p: V2): V3 => {
  const north = at.w.add(atan(fogU.toSun.z, fogU.toSun.x).negate()).div(6.2832).add(.5).add(own.sub(.5).mul(.22));
  return texture(barkPhoto(), vec2(p.x.add(north), p.y.negate().add(own.mul(7)))).depth(kind.x.round().toInt()).rgb as unknown as V3;
};
const grey = (c: V3): N => dot(c, vec3(.3, .59, .11)) as N;

/** Leaves in front of the sun light up, needles less so. */
const SUNLIT = mix(vec3(.4, .56, .2), vec3(.85, .75, .3), is(LARCH).max(is(BIRCH)));
const glow = (eye: V3): N => pow(saturate(dot(normalize(eye.sub(cameraPosition)), fogU.toSun)), 4).mul(airU.sun) as N;
const dither = interleavedGradientNoise(screenCoordinate.xy) as unknown as N;
const range = (): N => length(at.xz.sub(U.camPos.xz)) as N;
const facing = (n: V3) => cameraViewMatrix.mul(vec4(n, 0)).xyz;

const about = (v: V3): V3 => { // turned by the tree's yaw
  const c = cos(at.w), s = sin(at.w);
  return vec3(v.x.mul(c).sub(v.z.mul(s)), v.y, v.x.mul(s).add(v.z.mul(c))) as V3;
};

/** 1 for a tree that has been run over, and its lean if it still stands. */
const felled = step(1, how.w) as N, leaning = how.w.mul(felled.oneMinus()) as N;
/** Tip a point or a direction over as far as the tree has fallen. */
function tipped(v: V3): V3 {
  const k = how.w.sub(1).max(0), way = floor(k).mul(2 * Math.PI / WAYS), angle = k.fract().mul(Math.PI).mul(felled), d = vec2(cos(way), sin(way)), c = cos(angle), s = sin(angle);
  const out = dot(v.xz, d).toVar(), on = d.mul(out.mul(c).add(v.y.mul(s)).sub(out));
  return vec3(v.x.add(on.x), v.y.mul(c).sub(out.mul(s)), v.z.add(on.y)) as unknown as V3;
}

/** Boughs give way to the car: a point that would be inside it is pushed out to an egg around the body. */
function brushed(at: V3, soft: N): V3 {
  const SIZE = vec3(2.25, .95, 1.08), p = (toCar.mul(vec4(at, 1)) as unknown as V4).xyz.sub(vec3(-.1, .72, 0)).div(SIZE).toVar(), l = p.length().max(.3);
  const out = p.mul(SIZE).mul(l.reciprocal().sub(1).max(0)).mul(soft), m = toCar; // back to the world: the matrix only turns and shifts
  const [x, y, z] = [vec4(1, 0, 0, 0), vec4(0, 1, 0, 0), vec4(0, 0, 1, 0)].map((e) => (m.mul(e) as unknown as V4).xyz);
  return at.add(vec3(dot(x, out), dot(y, out), dot(z, out))) as unknown as V3;
}

function modelMaterial(atlas: THREE.DataTexture, detail: Detail, from: [number, number] | null, to: [number, number]): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }); // no sheen: needles stay matte against the sun
  const part = attribute('aPart', 'vec4') as unknown as V4;
  const local = about((positionGeometry as unknown as V3).mul(vec3(how.x, how.y, how.x)) as V3).toVar() as unknown as V3;
  const gust = gustAt(at.xz as unknown as V2, own.mul(2) as unknown as N).toVar() as unknown as N;
  const stand = vec3(cos(at.w), 0, sin(at.w)).mul(local.y.max(0).mul(leaning));
  const placed = at.xyz.add(tipped(local.add(stand).add(blown(local, gust, part.z.mul(how.x) as unknown as N, part.w as unknown as N, detail === 2).mul(felled.mul(.85).oneMinus())) as unknown as V3)) as unknown as V3;
  const picture = texture(atlas, uv()), solid = picture.a.greaterThan(.5).or(part.x.greaterThan(.5));
  if (detail === 2) {
    mat.positionNode = vec3(0, -1e5, 0); // only ever seen by the sun
    mat.castShadowPositionNode = placed;
    // far shadows gather leaf by leaf instead of popping up
    const grain = hash(uv().mul(48).floor().dot(vec2(1, 57)).add(own.mul(977)));
    mat.maskShadowNode = solid.and(grain.greaterThan(smoothstep(to[0], to[1], length(at.xz.sub(normalize(fogU.toSun.xz).mul(THROW)).sub(U.camPos.xz)))));
    return mat;
  }
  mat.positionNode = detail ? placed : brushed(placed.toVar() as unknown as V3, step(.001, part.z) as unknown as N);
  const d = varying(range());
  let shown = solid.and(dither.greaterThanEqual(smoothstep(to[0], to[1], d)));
  if (from) shown = shown.and(dither.lessThan(smoothstep(from[0], from[1], d)));
  mat.maskNode = detail ? shown : shown.and(outsideCar());
  const p = uv() as unknown as V2, photo = barkAt(p).toVar() as unknown as V3, round = varying(tipped(about(normalLocal as unknown as V3))) as unknown as V3;
  // light catches the edges of the bark
  const E = 1 / 256, rise = (du: number, dv: number) => grey(barkAt(p.add(vec2(du, dv)) as unknown as V2)).sub(grey(photo)).mul(part.x).mul(3);
  const rough = detail ? round : round.sub(vec3(round.z.negate(), 0, round.x).mul(rise(E, 0))).sub(varying(tipped(vec3(0, 1, 0) as unknown as V3)).mul(rise(0, E)));
  mat.normalNode = facing(normalize(rough) as unknown as V3); // both sides of a twig take the light of the crown's outside
  const light = varying(part.y) as unknown as N, blow = varying(gust) as unknown as N, sun = varying(glow(at.xyz.add(local) as unknown as V3)) as unknown as N;
  const green = leaves(picture.r as unknown as N, light, varying(part.w.fract()) as unknown as N).mul(sun.mul(light).mul(SUNLIT).add(1)).mul(blow.mul(light).mul(.22).add(.92));
  // moss climbs from the ground, the foot of a birch is dark
  const low = float(1).sub(smoothstep(.05, 1.1, varying(local.y).add(grey(photo).mul(is(BIRCH).mul(-1.3).add(1.6))))) as unknown as N;
  const trunk = mix(photo, mix(vec3(.05, .065, .018).mul(grey(photo).mul(5).add(.35)), photo.mul(vec3(.2, .18, .16)), is(BIRCH)), low.mul(.85));
  const wood = mix(vec3(.075, .055, .038), trunk, step(.5, part.x));
  mat.colorNode = mix(green, wood, part.x.max(picture.g)).mul(how.z);
  return mat;
}

function pictureMaterial(strip: THREE.DataTexture, from: [number, number]): THREE.MeshLambertNodeMaterial {
  const mat = new THREE.MeshLambertNodeMaterial();
  // all trees have one all the time, and where the model stands it has no size: choosing them anew while driving would make the game stutter
  const there = step(from[0] * .98, range()).toVar(), q = positionGeometry as unknown as V3, wide = kind.z.mul(how.x).mul(felled.oneMinus()).mul(there), h = q.y.mul(kind.w).mul(how.y).mul(there);
  const toward = normalize(vec3(U.camPos.x.sub(at.x), 0, U.camPos.z.sub(at.z))), right = cross(vec3(0, 1, 0), toward);
  const gust = gustAt(at.xz as unknown as V2, own.mul(2) as unknown as N).toVar() as unknown as N;
  const local = right.mul(q.x.mul(wide)).add(vec3(0, h, 0)) as unknown as V3;
  mat.positionNode = at.xyz.add(local).add(right.mul(h.mul(leaning))).add(blown(local, gust, q.x.abs().mul(.5) as unknown as N, own));
  // the picture that shows the tree from here, as its model stood; between two of them the dots take turns
  const turns = varying(at.w.add(atan(toward.x, toward.z)).div(Math.PI).mul(VIEWS)), view = floor(turns.add(.5).add(dither.sub(.5).mul(.3))), row = mod(view, VIEWS);
  const mirrored = step(VIEWS - .5, mod(view, VIEWS * 2)), wideAt = varying(q.x) as unknown as N, highAt = varying(q.y) as unknown as N;
  const u = wideAt.mul(float(1).sub(mirrored.mul(2))).mul(.5).add(.5), v = float(1).sub(highAt);
  // a sharper picture than the distance asks for: the soft ones swallow thin trunks and turn crowns into lumps
  const SHARP = .4, step2 = (of: (n: N) => N) => vec2(of(wideAt).mul(.5 / TREES.length), of(highAt).div(VIEWS)).mul(SHARP);
  const picture = texture(strip, vec2(kind.y.add(u).div(TREES.length), row.add(v).div(VIEWS))).grad(step2((n) => dFdx(n) as unknown as N), step2((n) => dFdy(n) as unknown as N)) as unknown as V4, d = varying(range());
  // far off a trunk is thinner than a pixel and would leave its crown hanging in the air: below the crown it never gets thinner than a good one
  const pixel = fwidth(wideAt) as unknown as N, crown = picture.a.greaterThan(.5);
  const stem = wideAt.abs().lessThan(pixel.mul(.65)).and(highAt.lessThan(.32)).and(d.greaterThan(from[0]));
  mat.maskNode = crown.or(stem).and(dither.lessThan(smoothstep(from[0], from[1], d)));
  mat.normalNode = facing(normalize(right.mul(q.x).add(toward.mul(float(1).sub(q.x.mul(q.x)).max(0).sqrt().mul(.8))).add(vec3(0, .65, 0))) as unknown as V3);
  // boughs in tiers, a birch's foliage in loose clumps
  const tiers = sin(q.y.mul(47).add(q.x.sign().mul(1.3)).add(own.mul(30))), clumps = sin(q.x.mul(5.3).add(q.y.mul(9)).add(own.mul(30))).mul(sin(q.y.mul(17).sub(q.x.mul(3.1)).add(own.mul(17))));
  const shade = mix(tiers, clumps, is(BIRCH)).mul(.5).add(.5);
  const light = mix(picture.b, smoothstep(.3, .95, picture.b).mul(.85).add(.08), is(BIRCH)) as unknown as N, sun = varying(glow(at.xyz as unknown as V3)) as unknown as N;
  const green = leaves(picture.r as unknown as N, light, shade as unknown as N).mul(sun.mul(light).mul(SUNLIT).add(1)).mul(varying(gust).mul(.2).add(.92));
  const wood = varying(texture(barkPhoto(), vec2(.5)).depth(kind.x.round().toInt()).level(float(9)).rgb) as unknown as V3; // the same bark, from so far that only its colour is left
  // pale bark melts into the haze: from afar only the shade under the crown counts
  const shady = float(1).sub(smoothstep(.2, .42, highAt)).mul(smoothstep(from[0], from[1] * 2, d)).mul(.72);
  mat.colorNode = mix(green, wood.mul(float(1).sub(shady)), select(crown, picture.g, 1)).mul(how.z).mul(.86);
  return mat;
}

export class Forest {
  readonly group = new THREE.Group();
  /** The models, which are only there where the camera looks. */
  readonly models = new THREE.Group();
  private near: Copies[] = [];
  private mid: Copies[] = [];
  private shade: Copies[] = [];
  private far!: Copies;
  /** All trees nearby as pictures, for what looks back (rearMirrors.ts): the models are only there where the camera looks. */
  private back!: Copies;
  private readonly atlas = pictureTexture(foliageAtlas());
  private readonly strip = pictureTexture(mipChain(portraits(), TREES.length, VIEWS));
  private readonly shapes = TREES.map((o) => ([0, 1, 2] as const).map((d) => treeGeometry(o, d)));
  private reach = { near: 0, mid: 0, shade: 0 };
  private readonly settled = new THREE.Vector3(Infinity, 0, 0);
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();
  private readonly ball = new THREE.Sphere();
  /** Trees around the camera, chosen anew every few metres. */
  private around: Tree[] = [];
  private behind: Tree[] = [];
  /** In view by kind, as models and as coarse models. */
  private readonly nearby: Tree[][] = TREES.map(() => []);
  private readonly beyond: Tree[][] = TREES.map(() => []);
  private readonly dark: Tree[][] = TREES.map(() => []);

  private stamp = 0;

  /** `felling` tells when trees fall. */
  constructor(private readonly trees: Tree[], quality: PlantQuality, private readonly felling?: Felling) {
    this.group.name = 'forest';
    this.group.add(this.models);
    this.setQuality(quality);
  }

  setQuality(q: PlantQuality): void {
    for (const c of [...this.near, ...this.mid, ...this.shade, this.far, this.back]) if (c) { c.mesh.removeFromParent(); c.dispose(); }
    const near: [number, number] = [36 * q.reach, 52 * q.reach], mid: [number, number] = [104 * q.reach, 136 * q.reach];
    this.reach = { near: near[1], mid: mid[1], shade: 135 * (q.shade ?? Math.max(q.reach, .9)) }; // as far as the widest shadow map: a shadow must not appear inside it
    const count = TREES.map((_, v) => this.trees.filter((t) => t.variant === v).length);
    const layer = (name: string, d: Detail, material: THREE.Material) => TREES.map((_, v) => {
      const c = new Copies(name, this.shapes[v][d], material, count[v]);
      c.mesh.receiveShadow = d < 2;
      c.mesh.castShadow = d === 2;
      if (d === 2) c.mesh.layers.set(WORLD_ONLY); // the eye need not even look at them
      (d < 2 ? this.models : this.group).add(c.mesh);
      return c;
    });
    this.near = layer('trees-near', 0, modelMaterial(this.atlas, 0, null, near));
    this.mid = layer('trees-mid', 1, modelMaterial(this.atlas, 1, near, mid));
    this.shade = layer('trees-shade', 2, modelMaterial(this.atlas, 2, null, [this.reach.shade * .75, this.reach.shade]));
    const card = new THREE.PlaneGeometry(2, 1).translate(0, .5, 0);
    this.far = new Copies('trees-far', card, pictureMaterial(this.strip, mid), this.trees.length);
    this.far.mesh.receiveShadow = true; // like the models they follow
    this.group.add(this.far.mesh);
    this.back = new Copies('trees-back', card, pictureMaterial(this.strip, [0, .1]), this.trees.length);
    this.back.mesh.layers.set(REAR_LAYER);
    this.group.add(this.back.mesh);
    this.settled.x = Infinity;
  }

  /** After the camera moved. */
  update(camera: THREE.PerspectiveCamera): void {
    const eye = camera.position, SLACK = 5, { reach } = this, moved = !!this.felling && this.felling.stamp !== this.stamp;
    const from = (t: Tree) => Math.sqrt((t.x - eye.x) ** 2 + (t.z - eye.z) ** 2);
    if (moved) this.stamp = this.felling!.stamp;
    const far = !(Math.hypot(this.settled.x - eye.x, this.settled.z - eye.z) < SLACK);
    if (far) {
      this.settled.copy(eye);
      const wide = (Math.max(reach.mid, reach.shade + THROW) + SLACK) ** 2, near = this.trees.filter((t) => (t.x - eye.x) ** 2 + (t.z - eye.z) ** 2 < wide);
      const sun = fogU.toSun.value, k = THROW / Math.hypot(sun.x, sun.z), shadow = (t: Tree) => Math.hypot(t.x - sun.x * k - eye.x, t.z - sun.z * k - eye.z);
      this.around = near;
      this.behind = near.filter((t) => from(t) < reach.mid + SLACK);
      for (const list of this.dark) list.length = 0;
      for (const t of near) if (shadow(t) < (TREES[t.variant].tall * t.scale < 3 ? Math.min(45, reach.shade) : reach.shade) + SLACK) this.dark[t.variant].push(t);
    }
    if (far || moved) {
      if (moved || !this.far.mesh.visible) this.far.fill(this.trees, moved);
      this.back.fill(this.behind, moved, false);
      this.shade.forEach((c, v) => c.fill(this.dark[v], moved, false));
    }
    camera.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    const near = this.nearby, mid = this.beyond;
    for (const lists of [near, mid]) for (const list of lists) list.length = 0;
    for (const t of this.around) {
      const o = TREES[t.variant], half = o.tall * t.scale * t.stretch / 2, d = from(t);
      this.ball.center.set(t.x, t.y + half, t.z);
      this.ball.radius = half + o.reach * t.scale + 1;
      if (t.fall) { this.ball.center.y = t.y; this.ball.radius += half; }
      if (d > reach.mid || !this.frustum.intersectsSphere(this.ball)) continue;
      if (d < reach.near) near[t.variant].push(t);
      if (d > reach.near * .74) mid[t.variant].push(t);
    }
    const order = (a: Tree, b: Tree) => from(a) - from(b); // near trees hide the ones behind them before those are shaded
    // that order is renewed every few metres; in between only those who come and go are sent
    for (const [lists, copies] of [[near, this.near], [mid, this.mid]] as const) lists.forEach((list, v) => copies[v].fill(far ? list.sort(order) : list, moved, far));
  }
}
