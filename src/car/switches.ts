// The switches on the dashboard, and the lamps they turn on. They are the model's own: pressing one moves its corners in
// the cabin's buffer, so a switch costs no draw call. All lamps in the cabin shine from one mesh, all lamps outside from
// another, and both are only drawn while something is lit.
import * as THREE from 'three/webgpu';
import { attribute, cameraProjectionMatrix, exp, float, mix, modelViewMatrix, normalize, pow, saturate, smoothstep, step, transformNormalToView, varying, vec2, vec4 } from 'three/tsl';
import type { Lamp } from '../game/events';
import type { N, V2, V3, V4 } from '../world/vegetation';
import { lampU } from '../look/lamps';
import { tailU } from '../look/wetLook';
import { loose } from './wipers';

export type SwitchId = 'lights' | 'spots' | 'wipers' | 'washer' | 'hazard' | 'cabin' | 'horn';
interface Switch {
  id: SwitchId;
  label: string;
  key: string;
  /** Middle and half size of the part that moves (car coordinates: x ahead, y up, z right, m). */
  at: [number, number, number]; size: [number, number];
  kind: 'rocker' | 'button' | 'none';
  /** Only on as long as it is pressed. */
  brief?: boolean;
}
export const SWITCHES: readonly Switch[] = [
  { id: 'lights', label: 'Headlights', key: '1', at: [.585, .798, -.2045], size: [.0135, .0085], kind: 'rocker' },
  { id: 'spots', label: 'Driving lamps', key: '2', at: [.585, .798, -.1675], size: [.0135, .0085], kind: 'rocker' },
  { id: 'wipers', label: 'Wipers', key: '3', at: [.581, .783, -.029], size: [.014, .012], kind: 'button' },
  { id: 'washer', label: 'Washer', key: '4', at: [.579, .7835, -.0715], size: [.0165, .0145], kind: 'button', brief: true },
  { id: 'hazard', label: 'Hazard lights', key: '5', at: [.58, .781, .042], size: [.021, .017], kind: 'button' },
  { id: 'cabin', label: 'Cabin light', key: '6', at: [.533, .6865, .0305], size: [.0145, .0085], kind: 'rocker' },
  { id: 'horn', label: 'Horn', key: 'H', at: [.43, .826, -.351], size: [.035, .035], kind: 'none', brief: true },
];

type Colour = readonly [number, number, number];
const GREEN: Colour = [.1, 1.6, .25], RED: Colour = [2, .07, .04], BLUE: Colour = [.12, .5, 2.4], AMBER: Colour = [1.9, .95, .08], PALE: Colour = [.55, .6, .42];
/** The row of warning lamps, from left to right. */
const SIGNALS = ['left', 'damage', 'spots', 'lights', 'wipers', 'brake', 'washer', 'right', 'cabin'] as const;
type Signal = typeof SIGNALS[number];
const SHINE: Record<Signal, Colour> = { left: GREEN, damage: RED, spots: BLUE, lights: GREEN, wipers: AMBER, brake: RED, washer: BLUE, right: GREEN, cabin: AMBER };
/** The dashboard leans back. */
const LEAN = .26;
/** Blinks per second. */
const BLINK = 1.45;

/** What the driver does with the car now. */
export interface Pedals { brake: boolean; reverse: boolean; handbrake: boolean; /** 0 in the sun .. 1 at night. */ dark?: number }
export interface SwitchEvents {
  switch?(id: SwitchId, on: boolean): void;
  /** The relay of the indicators. */
  tick?(on: boolean): void;
  horn?(on: boolean): void;
}

const WHOLE = { glow: 1, scatter: 0 };
function lampName(kind: Kind, side: -1 | 1): Lamp {
  const hand = side < 0 ? 'Left' : 'Right';
  return (kind === 'spotTop' ? `extra${hand}Top` : kind === 'spotLow' ? `extra${hand}Low` : kind === 'fog' ? `fog${hand}` : `${kind === 'head' || kind === 'turnFront' ? 'front' : 'rear'}${hand}`) as Lamp;
}

/** The logic alone: what is switched on, and which lamps that lights. */
export class Board {
  readonly on: Record<SwitchId, boolean> = { lights: false, spots: false, wipers: false, washer: false, hazard: false, cabin: false, horn: false };
  /** Indicators: -1 left, 1 right. */
  turn: -1 | 0 | 1 = 0;
  /** What is left of a lamp's light when its glass is broken (glazing.ts). */
  glass: (lamp: Lamp) => { glow: number; scatter: number } = () => WHOLE;
  damaged = false;
  events: SwitchEvents = {};
  /** Wipers and washer live elsewhere. */
  act: { wipers?: () => void; washer?: (on: boolean) => void } = {};
  /** What else is shown: the wipers are moving, water is running. */
  wiping = false;
  spraying = false;
  private clock = 0;
  blink = false;
  /** The lights go on by themselves in the dark, until the driver sees to them himself. */
  auto = true;
  private dusk = 0;

  press(id: SwitchId, down = true): void {
    const s = SWITCHES.find((q) => q.id === id)!;
    if (s.brief) {
      if (this.on[id] === down) return;
      this.on[id] = down;
    } else if (!down) return;
    else if (id === 'wipers') this.act.wipers?.();
    else this.on[id] = !this.on[id];
    if (id === 'washer') this.act.washer?.(down);
    if (id === 'horn') this.events.horn?.(down);
    else this.events.switch?.(id, down);
    if (id === 'hazard') this.clock = 0;
    if (id === 'lights') this.auto = false;
  }

  /** The same side again turns it off. */
  indicate(side: -1 | 1): void {
    this.turn = this.turn === side ? 0 : side;
    this.clock = 0;
    this.events.switch?.('hazard', !!this.turn);
  }

  /** On after a moment of darkness, off after a longer one of light: a few trees do not make them flicker. */
  private watch(dt: number, dark: number): void {
    if (!this.auto) return;
    const want = this.on.lights ? dark > .2 : dark > .4;
    this.dusk = want === this.on.lights ? 0 : this.dusk + dt;
    if (this.dusk < (want ? .8 : 3)) return;
    this.on.lights = want;
    this.dusk = 0;
  }

  step(dt: number, dark = 0): void {
    this.watch(dt, dark);
    if (!this.on.hazard && !this.turn) { this.blink = false; return; }
    const now = this.clock * BLINK % 1 < .5;
    this.clock += dt;
    if (now !== this.blink) this.events.tick?.(now);
    this.blink = now;
  }

  signal(s: Signal, p: Pedals): boolean {
    switch (s) {
      case 'left': case 'right': return this.blink && (this.on.hazard || this.turn === (s === 'left' ? -1 : 1));
      case 'damage': return this.damaged;
      case 'brake': return p.handbrake;
      case 'wipers': return this.wiping;
      case 'washer': return this.spraying;
      default: return this.on[s];
    }
  }

  /** How bright each lamp outside is, 0..1. */
  lamp(kind: Kind, side: -1 | 1, p: Pedals): number { return this.power(kind, side, p) * this.glass(lampName(kind, side)).glow; }

  private power(kind: Kind, side: -1 | 1, p: Pedals): number {
    switch (kind) {
      case 'head': return this.on.lights ? 1 : 0;
      case 'spotTop': case 'spotLow': case 'fog': return this.on.spots ? 1 : 0;
      case 'turnFront': case 'turnRear': return this.signal(side < 0 ? 'left' : 'right', p) ? 1 : 0;
      case 'tail': return p.brake ? 1 : this.on.lights ? .32 : 0;
      case 'reverse': return p.reverse ? 1 : 0;
    }
  }

  repair(): void {
    this.damaged = false;
  }
}

export type Kind = 'head' | 'spotTop' | 'spotLow' | 'fog' | 'turnFront' | 'tail' | 'turnRear' | 'reverse';
const LIGHT: Record<Kind, { shine: Colour; halo: number }> = {
  head: { shine: [3.4, 3, 2.3], halo: .46 }, spotTop: { shine: [3.6, 3.2, 2.4], halo: .26 }, spotLow: { shine: [3.6, 3.2, 2.4], halo: .26 }, fog: { shine: [3.2, 1.9, .35], halo: .2 }, turnFront: { shine: [3, 1.15, .1], halo: .2 },
  tail: { shine: [2.6, .1, .05], halo: .2 }, turnRear: { shine: [2.8, 1, .08], halo: .2 }, reverse: { shine: [2, 1.95, 1.8], halo: .16 },
};
/** Which lamp a piece of lens belongs to; the lenses of the model are separate pieces. */
export function lampOf(mesh: string, y: number, z: number): Kind | null {
  const side = Math.abs(z);
  if (/outer_glass_FRONT/.test(mesh)) return side < .6 ? 'head' : 'turnFront';
  if (/inner_glass_REAR/.test(mesh)) return side > .605 ? 'turnRear' : side > .39 && side < .526 && y < .632 ? 'reverse' : 'tail';
  return null;
}
/** The round lamps before the bumper and the yellow ones in it, and their half sizes up and across (m). */
const EXTRA: [Kind, number, number, number, number, number][] = [['spotTop', 2.076, .5815, .1935, .066, .066], ['spotLow', 2.073, .392, .2945, .066, .066], ['fog', 1.936, .365, .5105, .037, .081]];

interface Lit { kind: Kind; side: -1 | 1; from: number; to: number; now: number; strewn: number }
interface Bulb { sign: boolean; from: number; lit: () => boolean; shine: Colour; now: number; strewn: number }

export class Switches {
  readonly board = new Board();
  /** Both are placed in the car's own coordinates. */
  readonly cabin: THREE.Mesh;
  readonly outside: THREE.Mesh;
  private readonly bulbs: Bulb[] = [];
  private readonly lamps: Lit[] = [];
  private readonly parts = new Map<SwitchId, { corners: number[]; rest: Float32Array; kind: Switch['kind']; at: THREE.Vector3; now: number }>();
  private readonly flash = new Map<SwitchId, number>();
  private pedals: Pedals = { brake: false, reverse: false, handbrake: false };

  /** `panel`: the cabin's small parts (salon_3) as they are drawn; `lenses`: the lamps' glass. All stand in the car's coordinates. */
  constructor(private readonly panel: THREE.Mesh, lenses: readonly THREE.Mesh[]) {
    panel.updateWorldMatrix(true, false);
    this.find();
    this.cabin = this.glowInside();
    this.outside = this.glowOutside(lenses);
  }

  /** The corners of every part that moves. */
  private find(): void {
    const { geometry: g } = this.panel, at = g.getAttribute('position'), p = new THREE.Vector3(), { of } = loose(this.panel);
    for (const s of SWITCHES) if (s.kind !== 'none') this.parts.set(s.id, { corners: [], rest: new Float32Array(0), kind: s.kind, at: new THREE.Vector3(...s.at), now: s.kind === 'rocker' ? -1 : 0 });
    for (let i = 0; i < at.count; i++) {
      const b = of(i).box, y = (b[2] + b[3]) / 2, z = (b[4] + b[5]) / 2;
      const s = SWITCHES.find((q) => q.kind !== 'none' && Math.abs(y - q.at[1]) < .006 && Math.abs(z - q.at[2]) < .005 && Math.abs((b[3] - b[2]) / 2 - q.size[0]) < .005 && Math.abs((b[5] - b[4]) / 2 - q.size[1]) < .005);
      if (s) this.parts.get(s.id)!.corners.push(i);
    }
    for (const part of this.parts.values()) {
      const rest: number[] = [];
      for (const i of part.corners) rest.push(...p.fromBufferAttribute(at, i).applyMatrix4(this.panel.matrixWorld).toArray());
      part.rest = Float32Array.from(rest);
      part.corners.sort((a, b) => a - b);
    }
    this.back.copy(this.panel.matrixWorld).invert();
    for (const id of this.parts.keys()) this.move(id);
  }

  /** How many corners were found for a switch (checks). */
  corners(id: SwitchId): number { return this.parts.get(id)?.corners.length ?? 0; }

  private readonly back = new THREE.Matrix4();
  private readonly tmp = new THREE.Vector3();
  /** Put a switch where it is now: rockers tip, buttons go in. */
  private move(id: SwitchId): void {
    const part = this.parts.get(id)!, { corners, rest, at, now, kind } = part;
    if (!corners.length) return;
    const to = this.panel.geometry.getAttribute('position') as THREE.BufferAttribute, a = kind === 'rocker' ? now * .2 : 0, c = Math.cos(a), s = Math.sin(a), deep = kind === 'button' ? now * .0042 : 0;
    for (let k = 0; k < corners.length; k++) {
      const x = rest[3 * k] - at.x, y = rest[3 * k + 1] - at.y;
      this.tmp.set(at.x + x * c - y * s + deep * Math.cos(LEAN), at.y + x * s + y * c - deep * Math.sin(LEAN), rest[3 * k + 2]).applyMatrix4(this.back);
      to.setXYZ(corners[k], this.tmp.x, this.tmp.y, this.tmp.z);
    }
    to.addUpdateRange(corners[0] * 3, (corners[corners.length - 1] - corners[0] + 1) * 3);
    to.needsUpdate = true;
  }

  private glowInside(): THREE.Mesh {
    const pos: number[] = [], uv: number[] = [], index: number[] = [], up = [Math.sin(LEAN), Math.cos(LEAN)];
    const add = (x: number, y: number, z: number, high: number, wide: number, sharp: number, shine: Colour, lit: () => boolean) => {
      const from = pos.length / 3;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(x + b * high * up[0], y + b * high * up[1], z + a * wide); uv.push(a, b, sharp); }
      index.push(from, from + 1, from + 2, from, from + 2, from + 3);
      this.bulbs.push({ sign: !sharp, from, lit, shine, now: -1, strewn: 0 });
    };
    SIGNALS.forEach((s, i) => add(.5945, .8715, -.085 + i * .0212, .021, .021, 1, SHINE[s], () => this.board.signal(s, this.pedals)));
    // the signs on the switches light up
    for (const s of SWITCHES) if (s.kind !== 'none') add(s.at[0] - .0165, s.at[1], s.at[2], s.size[0] * 1.15, s.size[1] * 1.15, 0, s.id === 'hazard' ? RED : PALE, () => s.id === 'hazard' ? this.board.signal('left', this.pedals) && this.board.on.hazard : s.id === 'wipers' ? this.board.wiping : this.board.on[s.id]);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aOut', new THREE.Float32BufferAttribute(uv, 3));
    g.setAttribute('aShine', new THREE.BufferAttribute(new Float32Array(pos.length / 3 * 4), 4));
    g.setIndex(index);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const o = varying(attribute('aOut', 'vec3')) as unknown as V3, far = o.xy.length(), lamp = pow(saturate(far.oneMinus()), 2.2).mul(.55).add(saturate(float(.47).sub(far).mul(9)).mul(.9)), sign = pow(saturate(far.mul(.8).oneMinus()), 1.5).mul(.32);
    mat.colorNode = (varying(attribute('aShine', 'vec4')) as unknown as V4).rgb.mul(mix(sign, lamp, o.z));
    return finished(g, mat, 'panel-glow', 6);
  }

  private glowOutside(lenses: readonly THREE.Mesh[]): THREE.Mesh {
    const pos: number[] = [], nor: number[] = [], out: number[] = [], index: number[] = [], p = new THREE.Vector3(), n = new THREE.Vector3(), turn = new THREE.Matrix3();
    const groups = new Map<string, { pos: number[]; nor: number[]; kind: Kind; side: -1 | 1; box: THREE.Box3 }>();
    const group = (kind: Kind, side: -1 | 1, tag = '') => {
      const key = `${kind}${side}${tag}`;
      let q = groups.get(key);
      if (!q) groups.set(key, (q = { pos: [], nor: [], kind, side, box: new THREE.Box3() }));
      return q;
    };
    for (const mesh of lenses) {
      mesh.updateWorldMatrix(true, false);
      const name = (mesh.material as THREE.Material).name, at = mesh.geometry.getAttribute('position'), normal = mesh.geometry.getAttribute('normal'), { of, whole } = loose(mesh);
      turn.getNormalMatrix(mesh.matrixWorld);
      for (let t = 0; t < whole.length; t += 3) {
        const b = of(whole[t]).box, z = (b[4] + b[5]) / 2, kind = lampOf(name, (b[2] + b[3]) / 2, z);
        if (!kind) continue;
        const q = group(kind, z < 0 ? -1 : 1, kind === 'tail' ? z.toFixed(2) + b[2].toFixed(2) : '');
        for (let k = 0; k < 3; k++) {
          const i = whole[t + k];
          p.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld);
          n.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize();
          q.box.expandByPoint(p);
          q.pos.push(...p.addScaledVector(n, .002).toArray());
          q.nor.push(...n.toArray());
        }
      }
    }
    for (const side of [-1, 1] as const) EXTRA.forEach(([kind, x, y, z, high, wide]) => {
      const q = group(kind, side), round = 20;
      for (let i = 0; i < round; i++) for (const [r, a] of [[0, i], [1, i], [1, i + 1]]) {
        // the yellow ones are square
        const t = a / round * 2 * Math.PI, c = Math.cos(t), s = Math.sin(t), fit = kind === 'fog' ? r / Math.max(Math.abs(c), Math.abs(s)) : r;
        p.set(kind === 'fog' ? x : x + (r ? -.012 : .004), y + fit * high * s, side * z + fit * wide * c);
        q.box.expandByPoint(p);
        q.pos.push(...p.toArray());
        q.nor.push(1, 0, 0);
      }
    });
    for (const q of groups.values()) {
      const from = pos.length / 3, c = q.box.getCenter(new THREE.Vector3()), ahead = q.box.max.x > 0 ? 1 : -1, size = LIGHT[q.kind].halo;
      for (const v of q.pos) pos.push(v);
      for (const v of q.nor) nor.push(v);
      // where on the lens it is, seen from the bulb; the headlights' sits towards the middle of the car
      const half = q.box.getSize(new THREE.Vector3()).multiplyScalar(.5), bulb = q.kind === 'head' ? c.z + q.side * .01 : c.z;
      for (let i = 0; i < q.pos.length / 3; i++) { out.push((q.pos[3 * i + 2] - bulb) / Math.max(half.z, .01), (q.pos[3 * i + 1] - c.y) / Math.max(half.y, .01), q.kind === 'head' ? -.5 : q.kind.startsWith('spot') ? -1 : 0); index.push(from + i); }
      const h = pos.length / 3;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(ahead > 0 ? q.box.max.x : q.box.min.x, c.y, c.z); nor.push(ahead, 0, 0); out.push(a, b, size); }
      index.push(h, h + 1, h + 2, h, h + 2, h + 3);
      this.lamps.push({ kind: q.kind, side: q.side, from, to: pos.length / 3, now: -1, strewn: 0 });
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('aOut', new THREE.Float32BufferAttribute(out, 3));
    g.setAttribute('aShine', new THREE.BufferAttribute(new Float32Array(pos.length / 3 * 4), 4));
    g.setIndex(index);
    const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    // each lamp is its lens, brightest from straight ahead, and a soft star around it that always faces the eye
    const corner = attribute('aOut', 'vec3') as unknown as V3, seen = modelViewMatrix.mul(vec4(attribute('position', 'vec3') as unknown as V3, 1)) as unknown as V4, star = varying(step(.01, corner.z)) as unknown as N, o = varying(corner.xy) as unknown as V2;
    const facing = varying(saturate(normalize(transformNormalToView(attribute('normal', 'vec3') as unknown as V3) as unknown as V3).dot(normalize(seen.xyz.negate())))) as unknown as N;
    mat.vertexNode = cameraProjectionMatrix.mul(seen.add(vec4(corner.xy, .35, 0).mul(corner.z.max(0))));
    const dark = lampU.dark as unknown as N, halo = pow(saturate(o.length().oneMinus()), 4).mul(pow(facing, 3)).mul(mix(.16, .5, dark)) as unknown as N;
    // behind clear glass one sees the lit mirror: a hot middle, and the ribs of the glass across it
    const clear = varying(step(corner.z, -.01)) as unknown as N, r = o.mul(vec2(mix(float(1.5), float(1), varying(step(corner.z, -.75))), 1)).length() as unknown as N, ribs = o.x.mul(46).sin().mul(.16).add(.84);
    const mirror = pow(saturate(r.mul(.8).oneMinus()), 2).mul(1.5).add(smoothstep(1.5, .5, r).mul(.16)).mul(ribs) as unknown as N;
    const plain = exp(o.dot(o).mul(-1.1)).mul(.62).add(.16), lens = facing.mul(facing).mul(.8).add(.2).mul(mix(plain, mirror, clear)) as unknown as N;
    // cracked glass strews it: streaks in the star, and patches on the lens
    const shine = varying(attribute('aShine', 'vec4')) as unknown as V4, angle = o.y.atan(o.x) as unknown as N, rays = angle.mul(5).add(shine.w.mul(19)).sin().mul(angle.mul(13).sin()).mul(1.3).add(.9).max(.15), spots = o.x.mul(9).sin().mul(o.y.mul(7).add(shine.w.mul(23)).sin()).mul(.9).add(.75).max(.1);
    mat.colorNode = shine.rgb.mul(mix(lens, halo, star)).mul(mix(float(1), mix(spots, rays, star), shine.w.min(1)));
    return finished(g, mat, 'lamp-glow', 6);
  }

  step(dt: number, pedals: Pedals): void {
    const { board } = this;
    this.pedals = pedals;
    board.step(dt, pedals.dark);
    const head = (side: -1 | 1) => board.lamp('head', side, pedals), { beam } = lampU, ease = 1 - Math.exp(-dt * 5);
    lampU.dark.value += ((pedals.dark ?? 0) - lampU.dark.value) * (1 - Math.exp(-dt * 2));
    tailU.value = board.lamp('tail', 1, pedals);
    lampU.dash.value += ((board.on.lights ? Math.max(.35, lampU.dark.value) : 0) - lampU.dash.value) * ease;
    lampU.cabin.value += ((board.on.cabin ? 1 : 0) - lampU.cabin.value) * ease;
    beam.value.set(head(-1), head(1), (['spotTop', 'spotLow'] as const).reduce((a, k) => a + board.lamp(k, -1, pedals) + board.lamp(k, 1, pedals), 0) / 4);
    lampU.lit.value = lampU.dark.value > .05 && beam.value.lengthSq() > 0 ? 1 : 0;
    for (const [id, part] of this.parts) {
      const left = Math.max(0, (this.flash.get(id) ?? 0) - dt), on = board.on[id] || left > 0, aim = part.kind === 'rocker' ? (on ? 1 : -1) : on ? 1 : 0;
      this.flash.set(id, left);
      if (part.now === aim) continue;
      // it snaps over
      part.now += Math.sign(aim - part.now) * Math.min(Math.abs(aim - part.now), dt * (part.kind === 'rocker' ? 26 : 16));
      this.move(id);
    }
    let any = false;
    // with the lights on, the signs on all switches can be read
    const faint = board.on.lights ? .3 : 0;
    for (const b of this.bulbs) { const level = b.lit() ? 1 : b.sign ? faint : 0; any ||= level > 0; this.light(this.cabin, b, b.from + 4, level, b.shine); }
    this.cabin.visible = any;
    any = false;
    for (const b of this.lamps) { const level = board.lamp(b.kind, b.side, pedals); any ||= level > 0; this.light(this.outside, b, b.to, level, LIGHT[b.kind].shine, board.glass(lampName(b.kind, b.side)).scatter); }
    this.outside.visible = any;
  }

  private light(mesh: THREE.Mesh, b: { from: number; now: number; strewn: number }, to: number, level: number, shine: Colour, strewn = 0): void {
    if (b.now === level && b.strewn === strewn) return;
    b.now = level;
    b.strewn = strewn;
    const a = mesh.geometry.getAttribute('aShine') as THREE.BufferAttribute;
    for (let i = b.from; i < to; i++) a.setXYZW(i, shine[0] * level, shine[1] * level, shine[2] * level, strewn);
    a.needsUpdate = true;
  }

  press(id: SwitchId, down = true): void {
    if (down) this.flash.set(id, .12);
    this.board.press(id, down);
  }

  /** The switch the driver looks at: `eye` and `way` (length 1) in the car's coordinates. */
  aim(eye: THREE.Vector3, way: THREE.Vector3): Switch | null { return aimAt(eye, way); }
}

export function aimAt(eye: THREE.Vector3, way: THREE.Vector3): Switch | null {
  let best: Switch | null = null, least = 1;
  const to = new THREE.Vector3();
  for (const s of SWITCHES) {
    const far = to.set(...s.at).sub(eye).length();
    if (far > 1.6) continue;
    // half a switch beside it still counts
    const off = Math.acos(Math.min(1, to.dot(way) / far)) / (Math.atan(Math.max(...s.size) / far) * 1.25 + .004);
    if (off < least) { least = off; best = s; }
  }
  return best;
}

function finished(g: THREE.BufferGeometry, mat: THREE.Material, name: string, order: number): THREE.Mesh {
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = name;
  mesh.renderOrder = order;
  mesh.visible = false;
  g.computeBoundingSphere();
  return mesh;
}

/** Keys and mouse for the switches: look at one (V) and click. */
export class SwitchControls {
  private readonly dot = document.createElement('div');
  private readonly note = document.createElement('div');
  private seen: Switch | null = null;
  private held: SwitchId | null = null;
  private readonly eye = new THREE.Vector3();
  private readonly way = new THREE.Vector3();
  private readonly into = new THREE.Matrix4();
  private left = 0;

  /** `say`: what a switch does now, if more than on or off. */
  constructor(private readonly switches: Switches, parent: HTMLElement, private readonly say: (id: SwitchId) => string | null = () => null) {
    this.dot.style.cssText = 'position:fixed;left:50%;top:50%;width:7px;height:7px;margin:-3.5px;border-radius:50%;background:#fff;box-shadow:0 0 0 1.5px rgba(0,0,0,.45);opacity:0;transition:opacity .12s;pointer-events:none;z-index:20';
    this.note.style.cssText = 'position:fixed;left:50%;top:calc(50% + 18px);transform:translateX(-50%);padding:4px 9px;border-radius:5px;background:rgba(12,12,12,.66);color:#fff;font:500 13px Inter,system-ui,sans-serif;opacity:0;transition:opacity .15s;pointer-events:none;z-index:20;white-space:nowrap';
    parent.append(this.dot, this.note);
    addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'Comma' || e.code === 'Period') return this.switches.board.indicate(e.code === 'Comma' ? -1 : 1);
      const s = SWITCHES.find((q) => e.code === (q.key === 'H' ? 'KeyH' : `Digit${q.key}`));
      if (s) this.press(s, true);
    });
    addEventListener('keyup', (e) => {
      const s = SWITCHES.find((q) => q.brief && e.code === (q.key === 'H' ? 'KeyH' : `Digit${q.key}`));
      if (s) this.press(s, false);
    });
    addEventListener('mousedown', (e) => { if (e.button === 0 && this.seen) { this.held = this.seen.id; this.press(this.seen, true); } });
    addEventListener('mouseup', () => this.release());
    addEventListener('blur', () => { this.release(); for (const s of SWITCHES) if (s.brief) this.switches.press(s.id, false); });
  }

  private release(): void {
    const s = SWITCHES.find((q) => q.id === this.held);
    this.held = null;
    if (s?.brief) this.press(s, false);
  }

  private press(s: Switch, down: boolean): void {
    this.switches.press(s.id, down);
    if (!down) return;
    this.left = 1.4;
    this.note.textContent = this.text(s);
  }

  private text(s: Switch): string {
    const more = this.say(s.id) ?? (s.brief ? null : this.switches.board.on[s.id] ? 'on' : 'off');
    return `${s.label}${more ? `: ${more}` : ''}  ·  ${s.key}`;
  }

  /** Once a frame. `looking`: the driver sits inside and looks round with the mouse. */
  update(dt: number, camera: THREE.Camera, car: THREE.Object3D, looking: boolean): void {
    this.seen = null;
    if (looking) {
      this.into.copy(car.matrixWorld).invert();
      camera.getWorldPosition(this.eye).applyMatrix4(this.into);
      camera.getWorldDirection(this.way).transformDirection(this.into);
      this.seen = this.switches.aim(this.eye, this.way);
      if (this.seen) this.note.textContent = this.text(this.seen);
    }
    this.left = Math.max(0, this.left - dt);
    const dot = this.seen ? '1' : '0', note = this.seen || this.left ? '1' : '0';
    if (this.dot.style.opacity !== dot) this.dot.style.opacity = dot;
    if (this.note.style.opacity !== note) this.note.style.opacity = note;
  }
}
