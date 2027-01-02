// The mirrors of a car, with what really is behind it. The world is drawn once more for each, from the glass backwards
// and into a small picture, a few times in a row less often than the road ahead. Every spot of the glass looks up where
// the driver's look goes on from there, so the picture moves when the head moves, and a piece of broken glass that has
// shifted shows its own part of it. Seen from outside a mirror just holds the sky.
import * as THREE from 'three/webgpu';
import { attribute, float, getViewPosition, mix, normalize, positionLocal, smoothstep, step, texture, uniform, vec2, vec3, vec4 } from 'three/tsl';
import { mulberry32 } from '../world/relief';
import { fogPixel, fogU } from '../look/fog';
import { mirrored } from '../look/mirror';
import { CAR_LAYER, REAR_LAYER } from '../look/shadows';
import { U } from '../look/uniforms';
import type { N, V2, V3, V4 } from '../world/vegetation';

/**
 * The glass of one mirror, in the car's coordinates: the material it is part of in the model, its middle, half its
 * width and height (m), how round its corners are, how much it bulges (1/m), and where it shall look.
 * `view`: what its picture takes in, across and up (deg).
 */
export interface MirrorGlass {
  name: 'inside' | 'left' | 'right';
  part: RegExp;
  at: readonly [number, number, number]; faces: readonly [number, number, number];
  wide: number; high: number; round: number; bulge: number;
  toward: readonly [number, number, number]; view: readonly [number, number];
}

/** What of the car itself cannot be made out in the mirror inside, and in those on the wings. */
const NEVER = /^(bodychrome|bodybadges|bodyengine|bodysuspention|bodystickers|bodylamp_bulbs|body(inn|out)er_glass_\w+|scratches|lamp-glow)$/, UNSEEN = /^(bodyengine|bodysuspention|bodytubes|bodysalon_[13]|bodylamp_bulbs|scratches)$/;

const COLS = 192;
const v3 = (a: readonly [number, number, number]) => new THREE.Vector3(...a);

/**
 * How a mirror breaks: cracks run out from where it was hit and others across them, which makes a few large pieces, each
 * a little out of place. Per pixel: how far its piece has tipped (across, up), distance to the next crack (0..1 = 2 mm), 1 = fallen out.
 */
export function cracked(wide: number, high: number, cols: number, rows: number, random: () => number, hit: readonly [number, number] = [(random() - .5) * wide, (random() - .5) * high]): Uint8Array {
  const out = new Uint8Array(cols * rows * 4), rays = 7 + Math.floor(random() * 3), size = Math.max(wide, high);
  const angle = Array.from({ length: rays }, (_, i) => (i + .15 + random() * .7) / rays * 2 * Math.PI), bend = angle.map(() => (random() - .5) * .5);
  const rings = angle.map(() => [size * (.1 + random() * .16), size * (random() < .3 ? 9 : .4 + random() * .5), size * (random() < .4 ? 9 : 1.05 + random() * .5)]), slant = angle.map(() => [0, 1, 2].map(() => (random() - .5) * .9));
  const pieces = new Map<number, [number, number, boolean]>();
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const x = ((c + .5) / cols * 2 - 1) * wide - hit[0], y = ((r + .5) / rows * 2 - 1) * high - hit[1], far = Math.hypot(x, y);
    let gap = Infinity, sector = 0, best = Infinity;
    const turn = Math.atan2(y, x);
    for (let i = 0; i < rays; i++) {
      const d = turn - angle[i] - bend[i] * Math.min(1, far / size), round = d - Math.floor(d / (2 * Math.PI)) * 2 * Math.PI;
      gap = Math.min(gap, far * Math.abs(Math.sin(Math.min(round, 2 * Math.PI - round, Math.PI / 2))));
      if (round < best) { best = round; sector = i; }
    }
    // the cracks across run slanting from ray to ray, each at a distance of its own, and some are missing
    const share = Math.min(1, best / (2 * Math.PI / rays)), ring = rings[sector].map((a, k) => a * (1 + slant[sector][k] * (share - .5)) * (1 - .1 * Math.sin(share * Math.PI)));
    let step = 0;
    for (const a of ring) { if (far > a) step++; gap = Math.min(gap, Math.abs(far - a)); }
    const id = sector * 8 + step;
    if (!pieces.has(id)) pieces.set(id, [(random() - .5), (random() - .5), step === 1 ? random() < .16 : random() < .05]);
    const [a, b, gone] = pieces.get(id)!, i = (r * cols + c) * 4;
    out[i] = 128 + a * 254;
    out[i + 1] = 128 + b * 254;
    out[i + 2] = Math.min(255, gap / .002 * 255);
    out[i + 3] = gone ? 255 : 0;
  }
  return out;
}

class Glass {
  readonly mesh: THREE.Mesh;
  readonly eye: THREE.PerspectiveCamera;
  readonly target = new THREE.RenderTarget(8, 8, { type: THREE.HalfFloatType });
  /** 0 = it only holds the sky, 1 = the picture. */
  readonly live = uniform(0);
  readonly head = uniform(new THREE.Vector3());
  readonly middle: THREE.Vector3;
  broken = false;
  /** Left out of its picture. */
  readonly skip: THREE.Object3D[] = [];
  private readonly harm: THREE.DataTexture;
  private readonly hurt = uniform(0);
  private readonly world = uniform(new THREE.Matrix4());
  private readonly back = uniform(new THREE.Matrix4());
  private readonly rows: number;
  /** The camera's place in the car. */
  private readonly rest = new THREE.Matrix4();

  constructor(readonly of: MirrorGlass, source: THREE.Mesh, into: THREE.Matrix4, seat: THREE.Vector3) {
    const at = this.middle = v3(of.at), faces = v3(of.faces).normalize(), up = new THREE.Vector3(0, 1, 0), right = new THREE.Vector3().crossVectors(faces, up).normalize();
    up.crossVectors(right, faces);
    // the faces of the model that are its glass, a hair further out
    const g = source.geometry, p = g.getAttribute('position'), index = g.index!, a = [0, 1, 2].map(() => new THREE.Vector3()), side = new THREE.Vector3(), d = new THREE.Vector3(), pos: number[] = [], on: number[] = [];
    for (let i = 0; i < index.count; i += 3) {
      a.forEach((v, k) => v.fromBufferAttribute(p, index.getX(i + k)).applyMatrix4(into));
      side.subVectors(a[1], a[0]).cross(d.subVectors(a[2], a[0])).normalize();
      d.copy(a[0]).add(a[1]).add(a[2]).divideScalar(3).sub(at);
      if (side.dot(faces) < .8 || Math.abs(d.dot(right)) > of.wide + .004 || Math.abs(d.dot(up)) > of.high + .004 || Math.abs(d.dot(faces)) > .02) continue;
      for (const v of a) {
        d.subVectors(v, at);
        on.push(d.dot(right), d.dot(up));
        v.addScaledVector(faces, .0008).toArray(pos, pos.length);
      }
    }
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    shape.setAttribute('aOn', new THREE.Float32BufferAttribute(on, 2));
    shape.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => faces.getComponent(i % 3)), 3));
    shape.setIndex(pos.slice(0, pos.length / 3).map((_, i) => i));

    // it is set for the driver's eyes at rest: half way between them and where it shall look
    const toward = v3(of.toward).normalize(), set = toward.clone().sub(at.clone().sub(seat).normalize()).normalize(), across = new THREE.Vector3().crossVectors(toward, new THREE.Vector3(0, 1, 0)).normalize(), above = new THREE.Vector3().crossVectors(across, toward);
    const [fw, fh] = of.view.map((v) => Math.tan(v * Math.PI / 360));
    this.eye = new THREE.PerspectiveCamera(of.view[1], fw / fh, .04, 9500);
    this.eye.layers.enable(CAR_LAYER);
    this.eye.layers.enable(REAR_LAYER);
    this.eye.position.copy(at).addScaledVector(faces, .03);
    this.eye.lookAt(this.eye.position.clone().add(toward));
    this.eye.updateMatrix();
    this.rest.copy(this.eye.matrix);

    const rows = this.rows = Math.round(COLS * Math.min(1, of.high / of.wide));
    this.harm = new THREE.DataTexture(new Uint8Array(COLS * rows * 4), COLS, rows);
    this.harm.magFilter = this.harm.minFilter = THREE.LinearFilter;
    this.harm.needsUpdate = true;
    this.target.depthTexture = new THREE.DepthTexture(8, 8);

    const mat = new THREE.MeshBasicNodeMaterial({ fog: false }), q = attribute('aOn', 'vec2') as unknown as V2, k = (v: THREE.Vector3) => vec3(v.x, v.y, v.z) as unknown as V3;
    const harm = texture(this.harm, q.div(vec2(of.wide * 2, of.high * 2)).add(.5)) as unknown as V4, hurt = this.hurt as unknown as N;
    const tip = harm.xy.sub(.502).mul(.16).mul(hurt).add(q.mul(of.bulge)) as unknown as V2;
    const way = normalize((positionLocal as unknown as V3).sub(this.head as unknown as V3)) as unknown as V3, n = normalize(k(set).add(k(right).mul(tip.x)).add(k(up).mul(tip.y))) as unknown as V3;
    const on2 = way.sub(n.mul(way.dot(n).mul(2))).toVar() as unknown as V3, ahead = on2.dot(k(toward)).max(.05) as unknown as N;
    const spot = vec2(on2.dot(k(across)).div(ahead).div(fw), on2.dot(k(above)).div(ahead).div(fh).negate()).mul(.5).add(.5).clamp(.004, .996).toVar() as unknown as V2;
    const seen = (texture(this.target.texture, spot) as unknown as V4).rgb as unknown as V3, deep = (texture(this.target.depthTexture, spot) as unknown as V4).r as unknown as N;
    // where the scene is drawn without its haze (fog.ts), it is laid over the picture here
    const place = (this.world.mul(vec4(getViewPosition(spot, deep, this.back) as unknown as V3, 1)) as unknown as V4).xyz as unknown as V3;
    const hazed = mix(fogPixel(seen, place, U.camPos as unknown as V3), seen, step(.999999, deep).max(fogU.inScene as unknown as N)) as unknown as V3;
    const sky = U.skyColor as unknown as V3, plain = mix(vec3(.05, .055, .045), sky.mul(1.3), smoothstep(-.08, .12, on2.y)) as unknown as V3;
    // along a crack light is caught on one side; where a piece is missing one sees what it was glued to
    const crack = smoothstep(.08, .22, harm.z).oneMinus().mul(hurt), glint = smoothstep(.2, .34, harm.z).oneMinus().mul(hurt).mul(harm.x.mul(.9).add(.1));
    const glass = mix(mix(plain, hazed, this.live as unknown as N).mul(.86), sky.mul(1.1), glint.mul(.5)).mul(crack.mul(.8).oneMinus()) as unknown as V3;
    mat.colorNode = mix(glass, sky.mul(.035), step(.5, harm.w).mul(hurt)) as unknown as V3;
    // round corners; what lies beyond is the frame
    const corner = vec2(q.x.abs().sub(of.wide - of.round).max(0), q.y.abs().sub(of.high - of.round).max(0)).length() as unknown as N;
    mat.maskNode = corner.lessThan(float(of.round)) as unknown as THREE.Node<'bool'>;
    this.mesh = new THREE.Mesh(shape, mat);
    this.mesh.name = `mirror-${of.name}`;
  }

  break(random: () => number): void {
    (this.harm.image.data as unknown as Uint8Array).set(cracked(this.of.wide, this.of.high, COLS, this.rows, random));
    this.harm.needsUpdate = true;
    this.hurt.value = 1;
    this.broken = true;
  }

  mend(): void {
    this.hurt.value = 0;
    this.broken = false;
  }

  size(wide: number): void {
    const w = Math.round(wide * (this.of.name === 'inside' ? 1 : .4)), h = Math.round(w / this.eye.aspect);
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);
  }

  /** Where it stands now. */
  place(car: THREE.Matrix4): void {
    this.eye.matrixWorld.multiplyMatrices(car, this.rest);
    this.eye.matrixWorld.decompose(this.eye.position, this.eye.quaternion, this.eye.scale);
  }

  drawn(): void {
    this.world.value.copy(this.eye.matrixWorld);
    this.back.value.copy(this.eye.projectionMatrixInverse);
    this.live.value = 1;
  }
}

/** Width of the inner mirror's picture (pixels), and every how many frames one mirror is drawn anew. 0 = never: it holds the sky. */
export interface MirrorQuality { wide: number; every: number }

export class RearMirrors {
  /** In the car's coordinates, fixed to its body. */
  readonly root = new THREE.Group();
  readonly glasses: Glass[];
  quality: MirrorQuality = { wide: 384, every: 2 };
  private readonly random = mulberry32(61);
  private readonly frustum = new THREE.Frustum();
  private readonly clip = new THREE.Matrix4();
  private readonly ball = new THREE.Sphere(new THREE.Vector3(), .14);
  private frames = 0;
  private turn = 0;

  /** `hidden`: what does not have to be in the picture. */
  constructor({ root, board, seat }: { root: THREE.Object3D; board(o: THREE.Object3D): void; seat: THREE.Object3D }, list: readonly MirrorGlass[], private readonly hidden: readonly THREE.Object3D[]) {
    board(this.root);
    root.updateMatrixWorld(true);
    const into = new THREE.Matrix4(), back = this.root.matrixWorld.clone().invert(), parts: THREE.Mesh[] = [], eyes = seat.getWorldPosition(new THREE.Vector3()).applyMatrix4(back);
    root.traverse((o) => { if ((o as THREE.Mesh).isMesh && /^body/.test(o.name)) parts.push(o as THREE.Mesh); });
    this.root.name = 'rear-mirrors';
    this.glasses = list.flatMap((of) => {
      const source = parts.find((m) => of.part.test((m.material as THREE.Material).name));
      return source ? [new Glass(of, source, into.multiplyMatrices(back, source.matrixWorld), eyes)] : [];
    });
    this.root.add(...this.glasses.map((g) => g.mesh));
    root.traverse((o) => { for (const g of this.glasses) if ((g.of.name === 'inside' ? NEVER : UNSEEN).test(o.name)) g.skip.push(o); });
  }

  /** A hit, in the car's coordinates: what is near it breaks, and a very hard one shakes all of them to pieces. Returns which broke. */
  hit(at: THREE.Vector3, kmh: number): Glass[] {
    const broke = this.glasses.filter((g) => !g.broken && (kmh > 62 || kmh > (g.of.name === 'inside' ? 38 : 16) + 34 * Math.max(0, g.middle.distanceTo(at) - .35)));
    for (const g of broke) g.break(this.random);
    return broke;
  }

  repair(): void { for (const g of this.glasses) g.mend(); }

  /** Before the picture itself is drawn. `inside`: the driver's view; `all`: draw them all whatever is in view (to build what they need while loading). */
  render(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, inside: boolean, frozen: (on: boolean) => void, all = false): void {
    const { every, wide } = this.quality, on = (inside || all) && every > 0;
    if (!on) { for (const g of this.glasses) g.live.value = 0; return; }
    this.root.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const car = this.root.matrixWorld;
    this.clip.copy(car).invert();
    for (const g of this.glasses) g.head.value.copy(camera.position).applyMatrix4(this.clip);
    this.frustum.setFromProjectionMatrix(this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem);
    const seen = all ? this.glasses : this.glasses.filter((g) => { this.ball.center.copy(g.middle).applyMatrix4(car); return this.frustum.intersectsSphere(this.ball); });
    if (!seen.length) return;
    const now = all ? seen : seen.filter((g) => !g.live.value);
    if (!now.length && ++this.frames >= every) {
      this.frames = 0;
      // every other time the one inside, which is the largest
      const rest = seen.filter((g) => g.of.name !== 'inside'), main = seen.find((g) => g.of.name === 'inside');
      now.push(main && (this.turn % 2 === 0 || !rest.length) ? main : rest[(this.turn >> 1) % rest.length]);
      this.turn++;
    }
    if (!now.length) return;

    const were = this.hidden.map((o) => o.visible), old = renderer.getRenderTarget(), clear = renderer.autoClear, lake = mirrored.value;
    for (const o of this.hidden) o.visible = false;
    this.root.visible = false;
    mirrored.value = 0; // the lake's picture is made for the eyes ahead
    frozen(true);
    renderer.autoClear = true;
    for (const g of now) {
      g.size(wide);
      g.place(car);
      renderer.setRenderTarget(g.target);
      const shown = g.skip.filter((o) => o.visible);
      for (const o of shown) o.visible = false;
      renderer.render(scene, g.eye);
      for (const o of shown) o.visible = true;
      g.drawn();
    }
    renderer.setRenderTarget(old);
    renderer.autoClear = clear;
    frozen(false);
    mirrored.value = lake;
    this.root.visible = true;
    this.hidden.forEach((o, i) => { o.visible = were[i]; });
  }
}
