// How the driver holds himself: pelvis, back, chest, neck and head follow one another, each a little later and a little
// looser than the one below. A bend throws him outwards, then he braces himself against it; his head stays upright and
// looks where the road goes, before his hands turn the wheel. He breathes, and never sits quite still.
import { perlin1D } from '../camera/cameraRig';

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** A weight on a spring with a place of rest. `quick`: rad/s, `loose`: 1 = no swinging over. */
class Spring {
  value = 0;
  speed = 0;
  constructor(private readonly quick: number, private readonly loose: number, private readonly lo = -9, private readonly hi = 9) {}
  step(dt: number, to: number): number {
    for (let left = Math.min(dt, .1); left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.speed += ((to - this.value) * this.quick * this.quick - 2 * this.loose * this.quick * this.speed) * h;
      this.value += this.speed * h;
    }
    if (this.value < this.lo || this.value > this.hi) { this.value = clamp(this.value, this.lo, this.hi); this.speed *= -.15; }
    return this.value;
  }
}

/** Turns of a part (rad): forward, to his left, to his right shoulder. */
export interface Turn { pitch: number; yaw: number; roll: number }
const turn = (): Turn => ({ pitch: 0, yaw: 0, roll: 0 });

export interface Felt {
  /** Acceleration (m/s²) ahead and to the right; how far the wheel is turned (rad, + = right). */
  ahead: number; right: number; wheel: number;
  /** Where he wants to look (rad, + = right / up). */
  look: { yaw: number; pitch: number };
  /** How far his right arm is stretched out to the gear lever, and to the handbrake (0..1). */
  gear: number; handbrake: number;
  /** The player looks out of his eyes: he does not look away from the road by himself. */
  watched: boolean;
  /** How hard he works (0..1): he breathes faster. */
  effort: number;
}

export class Posture {
  readonly back = turn();
  readonly chest = turn();
  readonly head = turn();
  /** Shoulders, left and right: forward and up (model units). */
  readonly shoulders = [{ ahead: 0, up: 0 }, { ahead: 0, up: 0 }];
  private readonly s = {
    backPitch: new Spring(8, .62, -.035, .13), backRoll: new Spring(8, .58, -.14, .14), chestPitch: new Spring(11, .5, -.06, .13), chestRoll: new Spring(11, .5, -.13, .13), chestYaw: new Spring(9, .75),
    headPitch: new Spring(14, .42, -.22, .24), headRoll: new Spring(13, .42, -.22, .22), headYaw: new Spring(13, .85), headTilt: new Spring(12, .85), reachGear: new Spring(13, .8), reachBrake: new Spring(13, .8),
  };
  private braceRight = 0;
  private braceAhead = 0;
  private time = 0;
  private breath = 0;
  private lookYaw = 0;
  private lookPitch = 0;
  private nextGlance = 6;
  private glance = 0;

  constructor(private readonly random: () => number = Math.random) { this.time = random() * 50; }

  jolt(strength: number): void {
    const { s } = this;
    s.backPitch.speed += .5 * strength;
    s.chestPitch.speed += .9 * strength;
    s.headPitch.speed += 2.2 * strength;
    s.headRoll.speed += (this.random() - .5) * 2 * strength;
  }

  step(dt: number, f: Felt): void {
    const { s, back, chest, head } = this, ahead = clamp(f.ahead, -14, 14), right = clamp(f.right, -14, 14);
    this.time += dt;
    this.breath += dt * (1.5 + 1.4 * f.effort);
    // the muscles answer a third of a second later
    const late = 1 - Math.exp(-dt / .33);
    this.braceRight += (right - this.braceRight) * late;
    this.braceAhead += (ahead - this.braceAhead) * late;
    const air = Math.sin(this.breath), slow = (k: number, pace = .23) => perlin1D(this.time * pace + k);
    const gear = s.reachGear.step(dt, f.gear), pull = s.reachBrake.step(dt, f.handbrake);

    back.pitch = s.backPitch.step(dt, -ahead * .0085 + this.braceAhead * .004 + gear * .035 + pull * .03) + slow(3) * .006;
    back.roll = s.backRoll.step(dt, -right * .0125 + this.braceRight * .0105 + gear * .02 + pull * .05) + slow(17) * .008;
    chest.pitch = s.chestPitch.step(dt, -ahead * .006 + gear * .03 + pull * .05) + air * .0045;
    chest.roll = s.chestRoll.step(dt, -right * .0075 + this.braceRight * .008 + gear * .025 + pull * .07);
    // he turns with the wheel, towards what he looks at, and behind the arm that reaches out
    chest.yaw = s.chestYaw.step(dt, -.075 * Math.tanh(f.wheel / 1.5) - f.look.yaw * .1 + gear * .1 + pull * .06) + slow(31) * .01;

    // now and then a glance down at the dials, when there is time for it
    if ((this.nextGlance -= dt) <= 0) {
      const quiet = !f.watched && Math.abs(f.look.yaw) < .12 && Math.abs(f.wheel) < .4 && Math.abs(right) < 3;
      this.glance = quiet ? .32 + this.random() * .25 : 0;
      this.nextGlance = quiet ? 5 + this.random() * 9 : 1;
    }
    this.glance -= dt;
    // a head moves in one go and then rests, it does not creep after every metre of road
    const yaw = clamp(f.look.yaw, -.75, .75), pitch = this.glance > 0 ? -.2 : clamp(f.look.pitch, -.2, .2);
    if (Math.abs(yaw - this.lookYaw) > .05 || Math.abs(yaw) < .02) this.lookYaw += (yaw - this.lookYaw) * (1 - Math.exp(-dt * 12));
    if (Math.abs(pitch - this.lookPitch) > .03) this.lookPitch += (pitch - this.lookPitch) * (1 - Math.exp(-dt * 16));
    head.yaw = s.headYaw.step(dt, -this.lookYaw * .85) - chest.yaw + slow(47, .4) * .012;
    // the neck makes up for what the back does, all but the quick part of it
    head.pitch = s.headPitch.step(dt, -ahead * .0065) - (back.pitch + chest.pitch) * .75 + s.headTilt.step(dt, -this.lookPitch) + slow(59, .35) * .01;
    head.roll = s.headRoll.step(dt, -right * .005 + this.braceRight * .011) - (back.roll + chest.roll) * .8 + slow(71, .3) * .008;

    for (const [i, side] of ([1, -1] as const).entries()) {
      const r = side < 0 ? 1 : 0;
      this.shoulders[i].ahead = side * .018 * Math.tanh(f.wheel / 1.2) + r * (gear * .04 + pull * .035);
      this.shoulders[i].up = air * .004 + side * .012 * Math.tanh(f.wheel) + r * (-gear * .012 - pull * .04);
    }
  }
}
