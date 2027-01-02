// Shadows that hold still. The world's maps have a fixed size (the field of view opens with speed, the maps must not
// follow) and move in whole texels only, so an edge never crawls. The car has a map of its own that rides along with
// it: inside the cabin nothing slides over the dashboard.
import * as THREE from 'three/webgpu';
import * as TSL from 'three/tsl';

type N = THREE.Node<'float'>;
type V2 = THREE.Node<'vec2'>;
type V3 = THREE.Node<'vec3'>;

const { Fn, If, abs, dot, float, floor, fract, max, min, mix, reference, renderGroup, shadow, shadowPositionWorld, smoothstep, texture, uniform, vec2, vec4 } = TSL;

/** Everything in the world is on layer 0. What only the car's own map shall see sits on CAR_LAYER alone. */
export const CAR_LAYER = 1;
/** What only the world's maps shall see sits here alone. Set along with layer 0: a shadow camera that sees layer 0 alone would take over the layers of the eye. */
export const WORLD_ONLY = 2;
/** What only the mirrors of the car shall see (rearMirrors.ts) sits on this layer alone. */
export const REAR_LAYER = 4;
/** The low sun flattens the ground, so a map needs less room upwards than across. */
const FLAT = .5;
/** How far towards the sun something can stand and still throw its shadow into the map (m). */
const CASTERS = 90;
/** The world's two maps are drawn in turns, one per frame, unless a map's middle has moved by more than this share of its half width. */
const LAG = .1;

interface Box {
  /** Half its width and height across the light (m). */
  half: THREE.Vector2;
  /** Metres it reaches towards and away from the sun. */
  before: number; beyond: number;
  /** How far ahead of the eye its middle lies, in half widths; null = it rides with the car. */
  ahead: number | null;
}

export const worldBox = (half: number): Box => ({ half: new THREE.Vector2(half, half * FLAT), before: CASTERS + half, beyond: half * 1.5, ahead: .66 });
const CAR_BOX: Box = { half: new THREE.Vector2(2.9, 2.9), before: 8, beyond: 70, ahead: null };

/** The axes across the light, as a camera looking along it has them. */
export function lightAxes(dir: THREE.Vector3): { right: THREE.Vector3; up: THREE.Vector3 } {
  const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
  return { right, up: new THREE.Vector3().crossVectors(right, dir).normalize() };
}

/** Moves a point back onto the grid of texels that is fixed to the world. */
export function onGrid(p: THREE.Vector3, dir: THREE.Vector3, half: THREE.Vector2, texels: number): THREE.Vector3 {
  const { right, up } = lightAxes(dir), snap = (v: number, step: number) => Math.round(v / step) * step;
  const x = snap(p.dot(right), 2 * half.x / texels), y = snap(p.dot(up), 2 * half.y / texels), z = snap(p.dot(dir), 1);
  return p.set(0, 0, 0).addScaledVector(right, x).addScaledVector(up, y).addScaledVector(dir, z);
}

/** A soft edge five texels wide without any noise: three's own filter turns its samples pixel by pixel, which flickers in motion. */
const softEdge = ({ depthTexture, shadowCoord, shadow: s }: { depthTexture: THREE.DepthTexture; shadowCoord: V3; shadow: THREE.LightShadow }) => {
  const size = (reference('mapSize', 'vec2', s) as unknown as { setGroup(g: unknown): V2 }).setGroup(renderGroup);
  const at = shadowCoord.xy.mul(size).add(.5), base = floor(at).sub(.5).toVar(), f = fract(at).toVar();
  const axis = (t: N): [N, N][] => {
    const a = float(4).sub(t.mul(3)), c = t.mul(3).add(1);
    return [[a, float(3).sub(t.mul(2)).div(a).sub(2)], [float(7), t.add(3).div(7)], [c, t.div(c).add(2)]] as unknown as [N, N][];
  };
  let sum: N = float(0) as unknown as N;
  for (const [wu, u] of axis(f.x as unknown as N)) for (const [wv, v] of axis(f.y as unknown as N)) {
    const lit = (texture(depthTexture, base.add(vec2(u, v)).div(size) as unknown as V2) as unknown as { compare(z: N): N }).compare(shadowCoord.z as unknown as N);
    sum = sum.add(lit.mul(wu).mul(wv)) as unknown as N;
  }
  return sum.div(144);
};

class Caster extends THREE.Object3D {
  readonly target = new THREE.Object3D();
  castShadow = true;
  constructor(readonly shadow: THREE.DirectionalLightShadow) { super(); }
}

class ShadowMap {
  readonly light: Caster;
  readonly node: N & { dispose(): void };
  readonly centre = uniform(new THREE.Vector3()).setGroup(renderGroup);
  /** Drawn in this frame? If not, map, matrix and middle all stay as they were. */
  due = true;
  private readonly wanted = new THREE.Vector3(Infinity, 0, 0);

  constructor(readonly box: Box, sun: THREE.DirectionalLight, readonly texels: number) {
    const s = sun.shadow.clone() as THREE.DirectionalLightShadow, { x, y } = box.half, car = box.ahead === null;
    s.mapSize.set(texels, texels);
    Object.assign(s.camera, { left: -x, right: x, top: y, bottom: -y, near: 0, far: box.before + box.beyond });
    s.camera.updateProjectionMatrix();
    s.camera.layers.set(car ? CAR_LAYER : 0);
    if (!car) s.camera.layers.enable(WORLD_ONLY);
    s.bias = -(car ? .012 : .03 + x * .0012) / (box.before + box.beyond);
    s.normalBias = car ? .012 : .03;
    (s as unknown as { filterNode: unknown }).filterNode = softEdge;
    this.light = new Caster(s);
    this.node = shadow(this.light as unknown as THREE.Light, s) as unknown as N & { dispose(): void };
  }

  /** `rest`: this map may sit out a frame. */
  place(at: THREE.Vector3, dir: THREE.Vector3, rest = false): void {
    const { light, box } = this;
    this.due = !(rest && this.due && this.wanted.distanceTo(at) < LAG * box.half.x);
    light.shadow.autoUpdate = this.due;
    if (!this.due) return;
    this.wanted.copy(at);
    const c = this.centre.value.copy(at);
    if (box.ahead !== null) onGrid(c, dir, box.half, this.texels);
    light.position.copy(c).addScaledVector(dir, -box.before);
    light.target.position.copy(c).addScaledVector(dir, box.beyond);
    light.updateMatrixWorld();
    light.target.updateMatrixWorld();
  }
}

export class SunShadows extends THREE.ShadowBaseNode {
  private readonly car: ShadowMap;
  private readonly world: ShadowMap[];
  private readonly right = uniform(new THREE.Vector3(1, 0, 0)).setGroup(renderGroup);
  private readonly up = uniform(new THREE.Vector3(0, 1, 0)).setGroup(renderGroup);
  private readonly to = new THREE.Vector3();
  /** Frames so far. */
  private placed = 0;
  private readonly look = new THREE.Vector3();
  /** No sun, no shadow: the maps are neither drawn nor read. */
  off = false;
  private readonly shines = uniform(1).setGroup(renderGroup);

  /** `maps`: 1 or 2 for the world, the finer one around the car. */
  constructor(sun: THREE.DirectionalLight, maps: number, texels: number, far: number) {
    super(sun);
    this.car = new ShadowMap(CAR_BOX, sun, 1024);
    this.world = (maps > 1 ? [24, far * .62] : [far * .62]).map((half) => new ShadowMap(worldBox(half), sun, texels));
  }

  place(eye: THREE.PerspectiveCamera, car: THREE.Vector3, dir: THREE.Vector3): void {
    this.shines.value = this.off ? 0 : 1;
    if (this.off && this.placed > 2) {
      for (const m of [this.car, ...this.world]) m.light.shadow.autoUpdate = m.due = false;
      return;
    }
    this.placed++;
    const { right, up } = lightAxes(dir);
    this.right.value.copy(right);
    this.up.value.copy(up);
    this.car.place(this.to.copy(car).setY(car.y + .4), dir);
    eye.getWorldDirection(this.look).setY(0).normalize();
    const { world } = this, far = world[world.length - 1];
    for (let i = world.length - 1; i >= 0; i--) {
      const m = world[i];
      m.place(this.to.copy(eye.position).addScaledVector(this.look, m.box.half.x * m.box.ahead!), dir, m === far || far.due);
    }
  }

  /**
   * Keep the maps as they are while the lake's mirror is drawn, but not in their first frame: three makes a map's texture
   * anew when it first draws into it. A mirror that had read it before would hold on to the old one, WebGPU would refuse
   * all its later pictures, and the lake would show the same still picture for good.
   */
  freeze(on: boolean): void { for (const m of [this.car, ...this.world]) m.light.shadow.autoUpdate = !(on && this.placed > 1) && m.due; }

  /** 0 in the middle of a map, 1 at its edge. */
  private reach(m: ShadowMap): N {
    const d = (shadowPositionWorld as unknown as V3).sub(m.centre as unknown as V3);
    return max(abs(dot(d, this.right as unknown as V3)).div(m.box.half.x), abs(dot(d, this.up as unknown as V3)).div(m.box.half.y)) as unknown as N;
  }

  /** three asks for one, and warns in every frame without it. The maps update themselves. */
  override updateBefore(): undefined {}

  override setup(builder: THREE.NodeBuilder): THREE.Node {
    return Fn(() => {
      (this as unknown as { setupShadowPosition(b: unknown): void }).setupShadowPosition(builder);
      const lit = float(1).toVar();
      If(this.shines.greaterThan(0), () => {
        const inside = this.world.map((m, i) => float(1).sub(smoothstep(i === this.world.length - 1 ? .6 : .8, .97, this.reach(m))).toVar()); // the last one fades into no shadow at all: slowly
        // from the far map to the near one, each fading in from its edge; where the finer one covers it all, the coarser is not read
        for (let i = this.world.length - 1; i >= 0; i--) {
          const seen = inside[i].greaterThan(0);
          If(i ? seen.and(inside[i - 1].lessThan(1)) : seen, () => { lit.assign(mix(lit, this.world[i].node, inside[i])); });
        }
        If(this.reach(this.car).lessThan(.98), () => { lit.assign(min(lit, this.car.node)); });
      });
      return vec4(lit);
    })() as unknown as THREE.Node;
  }

  override dispose(): void {
    for (const m of [this.car, ...this.world]) m.node.dispose();
    super.dispose();
  }
}
