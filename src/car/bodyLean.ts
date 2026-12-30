// The body shows where the weight is: it rolls out of bends, dives on the brakes, squats under power and nods at each
// shift. Only for the eye; the physics has its own, much smaller movement on the springs.
const G = 9.81, RAD = Math.PI / 180;
const ROLL = 4.2, PITCH = 3, NOD = 1.1, MOST = 5.5; // degrees per g, per g, per shift, at all
const HZ = 1.7, DAMPING = .5;

export class BodyLean {
  /** Radians: roll + = to the right, pitch + = nose up. */
  roll = 0;
  pitch = 0;
  private vr = 0;
  private vp = 0;
  private gear = 1;

  /** Accelerations in m/s² along the nose and to the right, felt by the car (0 in the air). */
  step(dt: number, forward: number, right: number, gear: number): void {
    const cap = (deg: number) => Math.max(-MOST, Math.min(MOST, deg)) * RAD, w = 2 * Math.PI * HZ;
    // turning right pushes the body to the left
    const roll = cap(-right / G * ROLL), pitch = cap(forward / G * PITCH);
    if (gear !== this.gear && gear > 0) this.vp -= NOD * RAD * w;
    this.gear = gear;
    for (let left = Math.min(dt, .1); left > 1e-6; left -= .008) {
      const h = Math.min(left, .008);
      this.vr += (w * w * (roll - this.roll) - 2 * DAMPING * w * this.vr) * h;
      this.vp += (w * w * (pitch - this.pitch) - 2 * DAMPING * w * this.vp) * h;
      this.roll += this.vr * h;
      this.pitch += this.vp * h;
    }
  }
}
