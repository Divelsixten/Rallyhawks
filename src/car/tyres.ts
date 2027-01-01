// Rubber gives. Under the car's weight a tyre stands on a flat patch as long as a hand; after a jump it is pressed
// together until the rim is two fingers above the ground, its walls bulge, and it swings back. In a bend the patch stays
// behind while the rim moves on. The physics knows stiff wheels only; all of this is for the eye.
import * as THREE from 'three/webgpu';
import { attribute, float, Fn, max, mix, normalize, normalLocal, positionLocal, smoothstep, vec3 } from 'three/tsl';
import { uniform } from '../look/shared';
import type { Bent } from '../game/wheelDamage';
import type { N, V3, V4 } from '../world/vegetation';

/** How far the tyre is pressed in per car weight on it (m, like a 200 kN/m tyre), and how far at most: then the rim is near. */
const GIVE = .011, MOST = .055;
/** The rubber's own swing: fast, and dead after two or three. */
const HZ = 8, DAMPING = .3;
/** How far the patch is dragged sideways at full slide (m). */
const DRAG = .016;
/** Share of the tyre's radius where the rim ends, and how much of the lost height comes out at the walls. */
const RIM = .7, BULGE = .5;
/** Wheels tilt in at the top as the front struts are pressed in (rad per m). */
const STRUT = .3;

interface Wheel { inContact: boolean; load: number; compression: number; normal: { x: number; y: number; z: number }; latSlipCms: number }

/**
 * What the shaders read, for each wheel. ground: the plane the tyre stands on in the turning wheel's own coordinates, its
 * direction (down) and distance from the axle. side: how far the patch is dragged along the axle.
 */
export const tyreU = [0, 1, 2, 3].map(() => ({ ground: uniform(new THREE.Vector4(0, -1, 0, 9)), side: uniform(0) }));

export class Tyres {
  /** How far each tyre is pressed in, and how far its patch is dragged to the right (m). */
  readonly squash = [GIVE, GIVE, GIVE, GIVE];
  readonly side = [0, 0, 0, 0];
  /** The ground under each wheel: its upward direction in the car's coordinates, smoothed. */
  readonly up = [0, 1, 2, 3].map(() => new THREE.Vector3(0, 1, 0));
  private readonly speed = [0, 0, 0, 0];
  private readonly n = new THREE.Vector3();
  private readonly back = new THREE.Quaternion();

  /** `weight`: what one wheel carries at rest (N). */
  constructor(private readonly weight: number) {}

  step(dt: number, wheels: readonly Wheel[], car: THREE.Quaternion): void {
    const w = 2 * Math.PI * HZ, ease = (rate: number) => 1 - Math.exp(-rate * dt);
    this.back.copy(car).invert();
    wheels.forEach((wheel, i) => {
      const load = wheel.inContact ? wheel.load / this.weight : 0, goal = Math.min(MOST, GIVE * load);
      for (let left = Math.min(dt, .1); left > 1e-6; left -= .004) {
        const h = Math.min(left, .004);
        this.speed[i] += (w * w * (goal - this.squash[i]) - 2 * DAMPING * w * this.speed[i]) * h;
        this.squash[i] += this.speed[i] * h;
        if (this.squash[i] > MOST || this.squash[i] < 0) {
          this.squash[i] = Math.min(Math.max(this.squash[i], 0), MOST);
          this.speed[i] = 0;
        }
      }
      const slide = wheel.inContact ? -Math.max(-1, Math.min(1, wheel.latSlipCms / 350)) * Math.min(1.3, load) : 0;
      this.side[i] += (DRAG * slide - this.side[i]) * ease(18);
      if (wheel.inContact) this.n.set(wheel.normal.x, wheel.normal.y, wheel.normal.z).applyQuaternion(this.back); else this.n.set(0, 1, 0);
      this.up[i].lerp(this.n, ease(25)).normalize();
    });
  }

  /** How much lower the body stands on the soft tyres than on stiff ones (m). */
  get sag(): number { return (this.squash[0] + this.squash[1] + this.squash[2] + this.squash[3]) / 4; }
}

const turned = new THREE.Quaternion(), down = new THREE.Vector3();
/**
 * Put wheel `i` where it belongs: `hub` steers, rises and hangs crooked, `wheel` in it spins. Returns how far the top of
 * the tyre has risen towards its arch (m).
 */
export function stand(i: number, hub: THREE.Object3D, wheel: THREE.Object3D, radius: number, steer: number, state: { angle: number; compression: number }, tyres: Tyres, bent: Bent): number {
  const { x, y, z } = (hub.userData.rest ??= hub.position.clone()) as THREE.Vector3, out = Math.sign(z), front = i < 2;
  const camber = bent.camber - (front ? out * STRUT * Math.min(Math.max(state.compression, 0), .12) : 0);
  hub.rotation.set(camber, (front ? -steer : 0) - bent.toe, 0, 'YXZ');
  const rise = state.compression - tyres.squash[i];
  hub.position.set(x + bent.back, y + rise, z + bent.side);
  // rolling forward (+X) turns the wheel about -Z; the bent rim tumbles with it
  wheel.rotation.set(bent.wobble, 0, -state.angle);
  const up = tyres.up[i], { ground, side } = tyreU[i];
  down.copy(up).negate().applyQuaternion(turned.copy(hub.quaternion).multiply(wheel.quaternion).invert());
  // the physics measures straight down: on a slope the stiff wheel stood a little in the ground
  ground.value.set(down.x, down.y, down.z, Math.max(radius * up.y - tyres.squash[i], radius - MOST - .008));
  side.value = tyres.side[i];
  // a tilted tyre reaches higher with one shoulder
  return rise + .13 * Math.abs(Math.sin(bent.camber) + Math.sin(bent.wobble));
}

/** Let the rubber of a wheel's material give. Needs `aAt` (dirt.ts) in the wheel's coordinates; `scale`: metres per unit of the mesh. */
export function rubber(mat: THREE.MeshStandardNodeMaterial, i: number, radius: number, scale: number): void {
  const { ground, side } = tyreU[i], g = ground as unknown as V4, n = g.xyz as unknown as V3;
  mat.positionNode = Fn(() => {
    const at = attribute('aAt', 'vec3') as unknown as V3, far = at.xy.length().toVar() as unknown as N, out = at.xy.div(max(far, .001)).toVar();
    // 0 at the rim .. 1 at the tread
    const wall = smoothstep(0, 1, far.div(radius).sub(RIM).div(1 - RIM).clamp(0, 1)).toVar() as unknown as N, part = far.div(radius).sub(RIM).div(1 - RIM).clamp(0, 1).toVar() as unknown as N;
    // how deep the tread would stand in the ground here; its ends are rounded, a tread does not fold
    const reach = out.dot(n.xy).mul(radius).add(at.z.mul(n.z)), deep = reach.sub(g.w).toVar() as unknown as N;
    const need = deep.add(deep.mul(deep).add(.00004).sqrt()).mul(.5).sub(.001).max(0).mul(part.greaterThan(0).select(1, 0)).toVar() as unknown as N;
    const belly = part.mul(float(1).sub(part)).mul(4).toVar() as unknown as N, way = at.z.sign(), low = smoothstep(.35, 1, out.dot(n.xy)) as unknown as N;
    // pressed towards the axle, the walls more the nearer they are to the tread
    const press = n.mul(need.mul(part).negate()) as unknown as V3;
    const swell = way.mul(belly).mul(need).mul(BULGE).mul(smoothstep(.02, .07, at.z.abs())) as unknown as N;
    const move = press.add(vec3(0, 0, swell.add((side as unknown as N).mul(wall).mul(low)))) as unknown as V3;
    // the flat patch looks down; where the wall bulges, its lower half looks down more and its upper half up
    const own = normalLocal as unknown as V3, face = smoothstep(0, .006, need).mul(smoothstep(.85, .97, part)) as unknown as N;
    const slope = float(1).sub(part.mul(2)).mul(4 * BULGE / (radius * (1 - RIM))).mul(need).mul(own.z.abs()) as unknown as N;
    own.assign(normalize(mix(own.sub(vec3(out.mul(slope), 0)), n, face.mul(own.z.abs().oneMinus()))) as unknown as V3);
    return (positionLocal as unknown as V3).add(move.div(scale));
  })() as unknown as V3;
}
