// A bolt of lightning: now and then a flash is no mere glow in the clouds but stands on the horizon, branched and gone in
// a moment. One flat shape of thin bands, turned to the eye; four different ones are made at the start and take turns.
import * as THREE from 'three/webgpu';
import { attribute, exp, float, smoothstep, vec3 } from 'three/tsl';
import { uniform } from '../look/shared';
import { flashAt } from './clouds';
import { mulberry32 } from './numbers';
import { weather } from './weather';

type N = THREE.Node<'float'>;

const SHAPES = 4, LIVE = .34; // seconds a bolt stands
/** Share of the flashes that show a bolt, and how near one may strike (m). */
const SHOWN = .6, NEAR = 700;

/** One bolt from (0, 1) down to about (0, 0), branches included, as bands [x0, y0, x1, y1, width, light]. */
export function boltPath(r: () => number): number[][] {
  const bands: number[][] = [];
  const run = (x: number, y: number, lean: number, end: number, width: number, light: number, depth: number) => {
    const from = y;
    while (y > end) {
      const step = (.012 + .03 * r()) * (depth ? .8 : 1), side = lean * step + (r() - .5) * step * 2.3, k = (from - y) / (from - end), keep = depth ? 1 - k : 1;
      bands.push([x, y, x + side, y - step, width * (.35 + .65 * keep), light * (depth ? keep : 1)]);
      x += side;
      y -= step;
      if (!depth) lean += -x * .06 + (r() - .5) * .25;
      if (depth < 2 && y > .12 && r() < (depth ? .1 : .2)) run(x, y, (r() < .5 ? -1 : 1) * (.5 + r() * .9), Math.max(.03, y - (.1 + .3 * r())), width * .5, light * .45, depth + 1);
    }
  };
  run(0, 1, (r() - .5) * .5, 0, 1, 1, 0);
  return bands;
}

export class Lightning {
  readonly mesh: THREE.Mesh;
  private readonly light = uniform(0);
  private readonly parts: [number, number][] = [];
  private readonly look = new THREE.Vector3();
  private age = LIVE;
  private dim = 1;
  private turn = 0;

  constructor(private readonly heightAt: (x: number, z: number) => number, private readonly r: () => number = Math.random) {
    const rnd = mulberry32(11), pos: number[] = [], how: number[] = [], index: number[] = [];
    for (let s = 0; s < SHAPES; s++) {
      const first = index.length;
      for (const [x0, y0, x1, y1, w, l] of boltPath(rnd)) {
        // a thin core inside a wide faint glow: the band carries how far from its middle a point lies
        const k = pos.length / 3, half = .016 * w;
        for (const [x, y] of [[x0, y0 + .002], [x1, y1 - .002]]) for (const side of [-1, 1]) { pos.push(x + side * half, y, 0); how.push(side, l); }
        index.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
      }
      this.parts.push([first, index.length - first]);
    }
    const g = new THREE.BufferGeometry(), mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aBolt', new THREE.Float32BufferAttribute(how, 2));
    g.setIndex(index);
    const at = attribute('aBolt', 'vec2') as unknown as THREE.Node<'vec2'>, off = at.x.abs() as unknown as N;
    const core = smoothstep(.24, .07, off).mul(7), glow = exp(off.mul(off).mul(-7)).sub(exp(float(-7))).mul(.45);
    mat.colorNode = vec3(.8, .85, 1).mul(core.add(glow)).mul(at.y).mul(this.light as unknown as N);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.name = 'lightning';
    this.mesh.frustumCulled = this.mesh.visible = false;
    this.mesh.renderOrder = 1; // after the ranges on the skyline
  }

  /** A flash `far` metres away: where it is, and sometimes its bolt. Mostly where one is looking, or nobody would see any. */
  strike(far: number, camera: THREE.PerspectiveCamera): void {
    const { look, mesh, r } = this, ahead = camera.getWorldDirection(look), turn = Math.atan2(ahead.z, ahead.x) + (r() - .5) * (r() < .75 ? 1.5 : 6.2);
    flashAt.value.set(Math.cos(turn), .28, Math.sin(turn)).normalize();
    if (r() > SHOWN || far < NEAR) return;
    const x = camera.position.x + Math.cos(turn) * far, z = camera.position.z + Math.sin(turn) * far, foot = this.heightAt(x, z), high = 1050;
    mesh.position.set(x, foot - 15, z);
    // from the ground into the clouds, wider than high is rare
    mesh.scale.set(high * (.8 + .5 * r()) * (r() < .5 ? -1 : 1), high, 1);
    mesh.rotation.set(0, Math.atan2(camera.position.x - x, camera.position.z - z), 0);
    mesh.geometry.setDrawRange(...this.parts[this.turn = (this.turn + 1) % SHAPES]);
    mesh.updateMatrixWorld();
    this.light.value = 0;
    this.dim = 1.7 * Math.exp(-far / 2600);
    this.age = 0;
  }

  update(dt: number): void {
    this.mesh.visible = this.age < LIVE;
    if (!this.mesh.visible) return;
    // it flickers with the light it throws on the land; far ones are dimmed by the rain between
    this.light.value = Math.min(1, 2 - 2 * this.age / LIVE) * (.35 + .65 * weather.flash) * this.dim;
    this.age += dt;
  }
}
