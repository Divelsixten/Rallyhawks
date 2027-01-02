import type { Vehicle } from '../sim/vehicle';
import type { CarState } from './wire';

/** What the others need to know about my car. */
export function stateOf(v: Vehicle, more: Pick<CarState, 'id' | 'time' | 'jump' | 'lights' | 'lap' | 's' | 'best'>): CarState {
  const { position: p, quaternion: q, velocity: u, angularVelocity: w } = v;
  return {
    ...more,
    x: p.x, y: p.y, z: p.z, qx: q.x, qy: q.y, qz: q.z, qw: q.w, vx: u.x, vy: u.y, vz: u.z, wx: w.x, wy: w.y, wz: w.z,
    steer: v.wheelAngleDeg * Math.PI / 180, omega: v.wheels.map((o) => o.omega) as CarState['omega'], rpm: v.rpm, throttle: v.input.throttle,
    // backwards the two pedals have changed places
    brake: v.gear < 0 ? v.input.throttle > .05 && v.forwardSpeed < -.3 : v.input.brake > .05, reverse: v.gear < 0, handbrake: v.input.handbrake, gear: v.gear,
  };
}
