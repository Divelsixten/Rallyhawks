// The abandoned field strip of the crop dusters: concrete slabs with grass in their joints, some of them
// loose, a rusty shed, a hut and what is left of the windsock.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { attribute, float, fract, max, mix, normalWorld, positionGeometry, positionWorld, saturate, sin, smoothstep, texture, time, varying, vec2, vec3 } from 'three/tsl';
import type { PlantQuality } from '../look/quality';
import { house } from './houses';
import { Mesher, PAINT, PLASTER, TIN, WOOD, type Rgb } from './mesher';
import { mulberry32, noise } from './relief';
import { LONG, WIDE, type Slab } from './slabs';
import type { Track } from './soilTrack';
import { villageMaterial } from './villageLook';
import type { N, V2, V3, V4 } from './vegetation';

type Height = (x: number, z: number) => number;
export class Airfield {
  readonly group = new THREE.Group();
  readonly worn: { x: number; z: number; r: number; k: number }[] = [];

  constructor(private readonly track: Track, private readonly height: Height, detail: THREE.DataTexture, private readonly rapier: typeof RAPIER, private readonly world: RAPIER.World) {
    this.group.name = 'airfield';
    if (!track.slabs) return;
    const stone = concrete(detail), lay = (slabs: Slab[], loose: boolean) => {
      const mesh = new THREE.Mesh(this.paving(slabs), stone);
      mesh.name = loose ? 'loose-slab' : 'slabs';
      mesh.receiveShadow = true;
      mesh.castShadow = loose;
      this.group.add(mesh);
      return mesh;
    };
    lay(track.slabs.all.filter((q) => !q.loose), false);
    for (const q of track.slabs.all) if (q.loose) {
      const mesh = lay([q], true), f = track.frame(q.s), [x, z] = track.world(q.s, q.l);
      mesh.matrixAutoUpdate = false;
      this.loose.push({ slab: q, mesh, middle: new THREE.Vector3(x, height(x, z) + q.lift, z), axis: new THREE.Vector3(-f.tz, 0, f.tx), shown: q.pitch });
    }
    this.buildings(track.slabs.from, detail);
  }

  /** Every slab with its rounded rim, chipped edges and missing corners. */
  private paving(slabs: Slab[]): THREE.BufferGeometry {
    const { track, height } = this, r = mulberry32(1961), pos: number[] = [], nor: number[] = [], at: number[] = [], idx: number[] = [];
    const cuts = (half: number, n: number) => [-half, -half + .035, ...Array.from({ length: n - 1 }, (_, i) => -half + 2 * half * (i + 1) / n), half - .035, half], us = cuts(LONG / 2 - .012, 10), vs = cuts(WIDE / 2 - .012, 4);
    const tint = r;
    for (const q of slabs) {
      const first = pos.length / 3, nu = us.length, nv = vs.length, [cu, cv] = [q.corner < 2 ? 1 : -1, q.corner % 2 === 0 ? 1 : -1], shade = tint();
      const point = (u0: number, v0: number, down: number, out: number) => {
        let u = u0, v = v0, cut = 9;
        const eu = LONG / 2 - Math.abs(u), ev = WIDE / 2 - Math.abs(v);
        // bitten edges
        const bite = (t: number) => .006 + .05 * Math.max(0, noise(t / .23 + q.seed * 9, q.seed) - .62) / .38 + .012 * noise(t / .07, q.seed * 3);
        if (eu < .02) u -= Math.sign(u) * bite(v + 50 + Math.sign(u) * 9); else if (ev < .02) v -= Math.sign(v) * bite(u + 90 + Math.sign(v) * 9);
        if (q.corner >= 0) {
          const a = LONG / 2 - u * cu, b = WIDE / 2 - v * cv, ragged = q.off + (noise((a - b) / .16 + q.seed, 7) - .5) * .13, over = ragged - a - b;
          cut = Math.max(0, -over);
          if (over > 0) { u -= cu * over / 2; v -= cv * over / 2; }
        }
        const s = q.s + u, l = q.l + v, [x, z] = track.world(s, l), edge = Math.min(LONG / 2 - Math.abs(u), WIDE / 2 - Math.abs(v), cut);
        const f = track.frame(s), e = .5, gx = (height(x + e, z) - height(x - e, z)) / (2 * e) + q.pitch * f.tx - q.roll * f.tz, gz = (height(x, z + e) - height(x, z - e)) / (2 * e) + q.pitch * f.tz + q.roll * f.tx;
        pos.push(x, height(x, z) + q.lift + u * q.pitch + v * q.roll - down - (edge < .03 ? .011 : 0), z);
        const du = eu < .02 ? Math.sign(u0) * out : 0, dv = ev < .02 ? Math.sign(v0) * out : 0;
        nor.push(-gx + du * f.tx - dv * f.tz, out > 1 ? .15 : 1, -gz + du * f.tz + dv * f.tx);
        at.push(u + (eu < .02 ? Math.sign(u0) * down : 0), v + (ev < .02 ? Math.sign(v0) * down : 0), q.seed + shade * .001, edge);
      };
      for (const u of us) for (const v of vs) point(u, v, 0, .45);
      for (let i = 0; i < nu - 1; i++) for (let j = 0; j < nv - 1; j++) { const k = first + i * nv + j; idx.push(k, k + 1, k + nv, k + 1, k + nv + 1, k + nv); }
      // the rim, down into the earth
      const ring: [number, number][] = [...us.map((u): [number, number] => [u, vs[0]]), ...vs.slice(1).map((v): [number, number] => [us[nu - 1], v]), ...us.slice(0, -1).reverse().map((u): [number, number] => [u, vs[nv - 1]]), ...vs.slice(0, -1).reverse().map((v): [number, number] => [us[0], v])];
      const base = pos.length / 3;
      for (const [u, v] of ring) { point(u, v, 0, 3); point(u, v, q.loose ? .2 : .14, 3); }
      for (let i = 0; i < ring.length - 1; i++) { const k = base + 2 * i; idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aSlab', new THREE.Float32BufferAttribute(at, 4));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  }

  private buildings(from: number, detail: THREE.DataTexture): void {
    const { track, height, rapier, world } = this, m = new Mesher(mulberry32(77)), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    /** Something `out` metres right of the strip's middle; its +z side looks at the strip, turned by `aside`. */
    const stand = (s: number, out: number, aside: number, w: number, d: number, build: (deep: number) => void): { x: number; y: number; z: number; low: number; yaw: number } => {
      const f = track.frame(s), [x, z] = track.world(s, out), yaw = Math.atan2(f.tz * Math.sign(out), -f.tx * Math.sign(out)) + aside, C = Math.cos(yaw), S = Math.sin(yaw);
      const h = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => height(x + i * w / 2 * C + j * d / 2 * S, z - i * w / 2 * S + j * d / 2 * C))), low = Math.min(...h), high = Math.max(...h), y = low + (high - low) * .6;
      m.ground = y;
      m.at(x, y, z, yaw, () => build(y - low + .4));
      return { x, y, z, low, yaw };
    };
    const solid = (o: { x: number; y: number; z: number; yaw: number }, dx: number, dz: number, a: number, b: number, c: number) => {
      const C = Math.cos(o.yaw), S = Math.sin(o.yaw);
      world.createCollider(rapier.ColliderDesc.cuboid(a / 2, b / 2 + .5, c / 2).setTranslation(o.x + dx * C + dz * S, o.y + b / 2 - .5, o.z - dx * S + dz * C).setRotation(turn.setFromAxisAngle(up, o.yaw)));
    };
    const W = 12.5, D = 10, H = 3.7, shed = stand(from + 118, 23, -.12, W, D, (deep) => hangar(m, W, D, H, deep));
    solid(shed, 0, -D / 2, W, H + 1.6, .3);
    for (const side of [-1, 1]) { solid(shed, side * W / 2, 0, .3, H, D); solid(shed, side * (W / 2 - 1), D / 2, 2, H, .3); }
    const hut = stand(from + 92, 18.5, .1, 5.6, 4.2, (deep) => { house(m, { w: 5.6, d: 4.2, h: 2.35, wall: 'board', roof: 'tin', tint: [.36, .43, .42], trim: [.55, .54, .5], front: 'long', porch: 'back', deep, fine: true }); });
    solid(hut, 0, 0, 5.9, 3.4, 4.5);
    const mast = stand(from + 24, -11.5, 0, .5, .5, () => {
      m.box(0, .1, 0, .7, .5, .7, PLASTER, [.5, .49, .46]);
      m.at(0, 0, 0, 0, () => m.log(0, 6.4, 0, 0, .055, PAINT, [.55, .54, .5], 8), 0, Math.PI / 2 + .035);
    });
    solid(mast, 0, 0, .3, 6, .3);
    for (const [o, a, z, r, k] of [[shed, 0, 8, 7, .95], [shed, 0, 1, 7, 1], [shed, -4, 13, 6, .7], [hut, 0, 3.5, 4, .8], [mast, 0, 0, 1.6, .7]] as const) this.worn.push({ x: o.x + a * Math.cos(o.yaw) + z * Math.sin(o.yaw), z: o.z - a * Math.sin(o.yaw) + z * Math.cos(o.yaw), r, k });

    const [near, far] = m.build(), lod = this.lod, wood = villageMaterial(detail);
    for (const [i, g] of [near, far].entries()) {
      const mesh = new THREE.Mesh(g, wood);
      mesh.name = 'airfield-buildings';
      mesh.castShadow = mesh.receiveShadow = true;
      this.group.add(mesh);
      lod.push(mesh);
      mesh.visible = i === 1;
    }
    const sock = new THREE.Mesh(windsock(), cloth(detail));
    sock.name = 'windsock';
    sock.position.set(mast.x, mast.y + 6.25, mast.z);
    sock.rotation.y = -.57; // the way the smoke drifts
    sock.castShadow = true;
    this.group.add(sock);
    this.middle.set(shed.x, shed.y, shed.z);
  }

  private readonly loose: { slab: Slab; mesh: THREE.Mesh; middle: THREE.Vector3; axis: THREE.Vector3; shown: number }[] = [];
  private readonly turn = new THREE.Matrix4();
  private readonly lod: THREE.Mesh[] = [];
  private readonly middle = new THREE.Vector3();
  private reach = 90;
  setQuality(q: PlantQuality): void { this.reach = 90 * q.reach; }
  update({ position }: THREE.Camera): void {
    for (const q of this.loose) if (q.shown !== q.slab.pitch) {
      q.shown = q.slab.pitch;
      const { x, y, z } = q.middle;
      q.mesh.matrix.makeTranslation(x, y, z).multiply(this.turn.makeRotationAxis(q.axis, q.shown - q.slab.loose!.rest)).multiply(this.turn.makeTranslation(-x, -y, -z));
      q.mesh.matrixWorldNeedsUpdate = true;
    }
    if (this.lod.length) this.lod[1].visible = !(this.lod[0].visible = this.middle.distanceTo(position) < this.reach);
  }
}

// ---------------------------------------------------------------- shapes

/** A shed of corrugated sheets on a timber frame. Open towards +z, one leaf of its gate hangs askew, some sheets are gone. */
function hangar(m: Mesher, w: number, d: number, h: number, deep: number): void {
  const r = m.r, rise = 1.75, metal = (): Rgb => { const k = .34 + r() * .2; return [k * (1 + r() * .25), k, k * .95]; }, beam: Rgb = [.42, .4, .38], dark: Rgb = [.16, .13, .11];
  /** A wall of upright sheets on +z of the frame; `top` gives its height along x. */
  const wall = (long: number, top: (x: number) => number, lost: number, skip = (_x: number) => false) => {
    const n = Math.round(long / .95), a = long / n;
    for (let i = 0; i < n; i++) {
      const x0 = -long / 2 + i * a, x = x0 + a / 2, bend = (r() - .5) * .03, c = metal(), y = Math.min(top(x0), top(x0 + a));
      if (skip(x)) continue;
      const gone = r() < lost;
      m.either(() => {
        
        for (const face of [0, Math.PI]) m.at(x, 0, face ? -.012 : .012, face, () => m.sheet(-a / 2 - .03, a / 2 + .03, -y - (top(x) - y) * .5, deep, 0, 0, .15, .013, 4, TIN, face ? dark : c), Math.PI / 2, 0);
        if (gone) m.box(x, y * .5, .03, a * .9, y * .35, .02, WOOD, beam, 'x'); // patched with a board
      }, () => m.box(x, (y - deep) / 2, bend, a, y + deep, .03, TIN, c, 'y'));
    }
  };
  const gable = (x: number) => h + rise * (1 - Math.abs(x) / (w / 2));
  m.at(0, 0, -d / 2, Math.PI, () => wall(w, gable, .12));
  for (const side of [-1, 1]) m.at(side * w / 2, 0, 0, side * Math.PI / 2, () => wall(d, () => h, .12));
  // the front: a sheet or two at each side and the gable above the gate
  m.at(0, 0, d / 2, 0, () => {
    wall(w, gable, 0, (x) => Math.abs(x) < w / 2 - 1.9);
    const n = 9, a = (w - 3.8) / n;
    for (let i = 0; i < n; i++) { const x = -w / 2 + 1.9 + (i + .5) * a, y0 = h - .25, y1 = gable(x); if (i !== 6) for (const face of [0, 1]) m.box(x, (y0 + y1) / 2, face ? -.03 : .01, a - .01, y1 - y0, .02, TIN, face ? dark : metal(), 'y'); }
    m.box(0, h - .3, -.02, w - .2, .22, .2, WOOD, beam);
    for (const x of [-w / 2 + 1.95, w / 2 - 1.95]) m.box(x, h / 2 - .2, -.02, .2, h + .4, .2, WOOD, beam, 'y');
    const leaf = (long: number) => {
      for (let i = 0; i < 4; i++) m.box((i + .5) * long / 4, h / 2 - .2, .03, long / 4 - .012, h - .55, .025, TIN, metal(), 'y');
      for (const y of [.5, h - .9]) m.box(long / 2, y, -.02, long, .13, .06, WOOD, beam);
      m.at(long / 2, h / 2 - .2, -.02, 0, () => m.box(0, 0, 0, Math.hypot(long, h - 1.4), .12, .05, WOOD, beam), 0, Math.atan2(h - 1.4, long));
    };
    m.at(-w / 2 + 1.95, 0, .12, -1.9, () => leaf(3.6), 0, -.035); // wide open
    m.at(w / 2 - 1.95, .02, .16, Math.PI + 2.2, () => leaf(3.6), 0, .07);
  });
  // the frame inside
  for (const z of [-d / 2 + .3, -d / 6, d / 6, d / 2 - .3]) {
    for (const side of [-1, 1]) {
      m.box(side * (w / 2 - .15), h / 2 - .2, z, .17, h + .4, .17, WOOD, beam, 'y');
      m.at(side * w / 4, h + rise / 2 - .12, z, 0, () => m.box(0, 0, 0, Math.hypot(w / 2, rise), .16, .1, WOOD, beam), 0, -side * Math.atan2(rise, w / 2));
    }
    m.box(0, h - .1, z, w - .3, .16, .1, WOOD, beam);
  }
  // the roof, with a hole where a storm has had its way
  const run = Math.hypot(w / 2, rise) + .4, slope = Math.atan2(rise, w / 2), n = Math.round((d + .8) / 1.05), a = (d + .8) / n;
  for (const side of [-1, 1]) m.at(0, h + rise + .02, 0, side * Math.PI / 2, () => {
    for (let i = 0; i < n; i++) for (const [z0, z1] of [[0, run * .52], [run * .5, run]]) {
      if (r() < .07) continue;
      const x = -(d + .8) / 2 + (i + .5) * a, c = metal(), lifted = r() < .12 ? .05 : 0;
      m.at(0, 0, 0, 0, () => {
        m.either(() => m.sheet(x - a / 2 - .04, x + a / 2 + .04, z0, z1, z0 ? 0 : .02, (z0 ? 0 : .02) + lifted, .17, .016, 4, TIN, c), () => m.box(x, 0, (z0 + z1) / 2, a, .03, z1 - z0, TIN, c, 'z', 'b'));
        m.box(x, -.04, (z0 + z1) / 2, a, .015, z1 - z0, TIN, dark, 'z', 't');
      }, slope);
    }
  });
  // left behind
  m.at(w / 2 - 1.6, 0, -d / 2 + 1.6, .3, () => { for (let i = 0; i < 4; i++) m.box((r() - .5) * .3, .1 + i * .09, (r() - .5) * .2, 2.6, .05, .22, WOOD, beam); });
}

/** A sleeve along +x, half empty, its end in rags. aWind: share of its length, ragged. */
function windsock(): THREE.BufferGeometry {
  const n = 18, sides = 12, pos: number[] = [], wind: number[] = [], idx: number[] = [];
  for (let i = 0; i <= n; i++) for (let k = 0; k <= sides; k++) {
    const t = i / n, a = k / sides * 6.2832, q = .27 * (1 - .48 * t), rag = i === n ? noise(k * 1.7, 3) * .45 : 0;
    pos.push(.12 + t * 2.3 - rag, Math.cos(a) * q * (1 - .35 * t) - t * t * .75 - t * .25, Math.sin(a) * q);
    wind.push(t);
    if (i < n && k < sides && !(i > n - 5 && k % 5 === 2)) { const v = i * (sides + 1) + k; idx.push(v, v + 1, v + sides + 1, v + 1, v + sides + 2, v + sides + 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWind', new THREE.Float32BufferAttribute(wind, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------- materials

const lambert = (tone: unknown) => { const mat = new THREE.MeshLambertNodeMaterial(); mat.colorNode = tone as V3; return mat; };

function concrete(detail: THREE.DataTexture): THREE.Material {
  const a = varying(attribute('aSlab', 'vec4')) as unknown as V4, w = positionWorld, u = a.x as unknown as N, v = a.y as unknown as N, seed = a.z as unknown as N, rim = a.w as unknown as N;
  const tex = (p: unknown, size: number) => texture(detail, (p as V2).div(size)) as unknown as V4;
  const own = vec2(u.add(seed.mul(7.3)), v.add(seed.mul(3.1))), wide = tex(w.xz, 13), patch = tex(own, 3.7), fine = tex(own, .8), grit = tex(own, .47);
  const pale = fract(sin(seed.mul(91.7)).mul(43.7));
  // weathered cement skin; where it has worn off, the pebbles in it show
  let tone = mix(vec3(.2, .188, .162), vec3(.4, .378, .325), patch.g.mul(.6).add(pale.mul(.8)).sub(.2)) as unknown as V3;
  tone = tone.mul(fine.g.mul(.4).add(.8)) as unknown as V3;
  const worn = smoothstep(.5, .66, patch.r.mul(.7).add(fine.r.mul(.35)));
  tone = mix(tone, mix(vec3(.21, .19, .16), vec3(.42, .39, .33), smoothstep(.25, .75, grit.g)), worn.mul(.34)) as unknown as V3;
  // cracks: thin lines where a slow noise passes its middle, and one across most slabs
  const bent = patch.b.sub(.5).mul(.9), line = (x: unknown, wide_: number) => smoothstep(wide_, wide_ * .3, (x as N).abs());
  const vein = line(tex(own, 6.1).r.sub(.5).add(fine.b.sub(.5).mul(.035)), .0055).mul(smoothstep(.42, .55, wide.g)), across = line(u.sub(pale.sub(.5).mul(3.4)).add(bent).add(fine.g.sub(.5).mul(.09)), .014).mul(smoothstep(.3, .34, fract(pale.mul(7.7))));
  const crack = max(vein, across);
  // algae and earth gather in cracks and along the joints
  const near = smoothstep(.2, .0, rim.add(fine.g.sub(.5).mul(.16))), moss = saturate(near.mul(.75).add(smoothstep(.5, .68, wide.r.mul(.5).add(patch.g.mul(.5))).mul(.55)));
  tone = mix(tone, mix(vec3(.13, .125, .075), vec3(.24, .225, .15), fine.r), moss.mul(.8)) as unknown as V3;
  const dust = smoothstep(.4, .62, wide.b.mul(.5).add(patch.r.mul(.3)).add(fine.b.mul(.25)));
  tone = mix(tone, vec3(.34, .262, .172), dust.mul(.68)) as unknown as V3;
  // oil and rubber
  tone = tone.mul(float(1).sub(smoothstep(.66, .74, tex(own, 2.3).b).mul(.4))) as unknown as V3;
  tone = mix(tone, vec3(.06, .052, .04), crack.mul(.82)) as unknown as V3;
  return lambert(tone.mul(mix(float(.42), float(1), smoothstep(-.1, .75, normalWorld.y))));
}

function cloth(detail: THREE.DataTexture): THREE.Material {
  const t = attribute('aWind', 'float') as unknown as N, p = positionGeometry as unknown as V3, wave = sin(time.mul(2.6).sub(t.mul(5))).mul(t), slow = sin(time.mul(.7)).mul(.5).add(.5);
  const share = varying(t) as unknown as N, mat = lambert(mix(mix(vec3(.55, .16, .08), vec3(.62, .58, .5), smoothstep(.48, .52, fract(share.mul(2.5)))), vec3(.3, .26, .2), texture(detail, vec2(share.mul(2.3), positionWorld.y)).g.mul(.6)));
  mat.positionNode = p.add(vec3(0, wave.mul(.1).add(t.mul(t).mul(slow).mul(.4)), wave.mul(.16).add(sin(time.mul(4.1).sub(t.mul(9))).mul(t).mul(.05)))) as unknown as V3;
  mat.side = THREE.DoubleSide;
  return mat;
}
