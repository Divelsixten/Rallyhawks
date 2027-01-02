// The steering wheel as one sees it turn. The front wheels answer a key at once, because that drives well; arms do not:
// they start softly, turn only so fast, and let the wheel run back a little quicker than they wind it up.
// For the eye alone. Nothing of this reaches the physics.

/** Turns of the steering wheel per turn of the front wheels: quicker than in the car of the shop, as rally cars have it. */
export const STEERING_RATIO = 6;

/** Fastest turn away from the middle and back to it (rad/s), how quickly that builds up and stops (rad/s²), and how it settles (1/s). */
const ARMS = { wind: 9, back: 13, pull: 90, settle: 11 };

export class SteeringWheel {
  /** rad, + = right. */
  turn = 0;
  private speed = 0;

  /** `steer`: the front wheels (rad). Returns where the steering wheel is now. */
  step(dt: number, steer: number): number {
    if (!(dt > 0)) return this.turn;
    dt = Math.min(dt, .05);
    const off = steer * STEERING_RATIO - this.turn, most = off * this.turn < 0 ? ARMS.back : ARMS.wind;
    // never faster than it can still be stopped in time
    const want = Math.sign(off) * Math.min(most, Math.abs(off) * ARMS.settle, Math.sqrt(1.4 * ARMS.pull * Math.abs(off)));
    this.speed += Math.min(ARMS.pull * dt, Math.max(-ARMS.pull * dt, want - this.speed));
    return this.turn += this.speed * dt;
  }
}
