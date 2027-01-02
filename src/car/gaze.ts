// Where a driver looks: to the place on the road where he will be in a second. In a slide that is not where the nose points.
import type { Vector3 } from 'three';
import type { Road } from '../sim/road';

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
/** Seconds ahead, and metres at least. */
const AHEAD = 1, LEAST = 9;

/**
 * Turn of the head from the car's nose (rad, yaw + = right, pitch + = up). `forward`: the nose, level, length 1; `s`: place
 * along the lap, `off`: metres beside the road.
 */
export function gaze(road: Road, at: Vector3, forward: Vector3, velocity: Vector3, s: number, off: number, out: { yaw: number; pitch: number }): { yaw: number; pitch: number } {
  const speed = Math.hypot(velocity.x, velocity.z), along = forward.x * velocity.x + forward.z * velocity.z;
  out.yaw = out.pitch = 0;
  if (along < -1) return out;
  const awake = clamp((speed - 1.5) / 6, 0, 1), here = road.pose(s, 1).position, far = Math.max(LEAST, speed * AHEAD);
  // against the lap too
  const next = road.pose(s + 2, 1).position, way = Math.sign((next.x - here.x) * forward.x + (next.z - here.z) * forward.z) || 1, to = road.pose(s + way * far, 1).position;
  // on the road he follows its line, from where he is on it; away from it he looks where he is going
  const share = clamp(1 - off / 8, 0, 1) * awake, gone = along > 2 ? Math.atan2(forward.x * velocity.z - forward.z * velocity.x, along) : 0;
  const x = to.x - at.x, z = to.z - at.z, yaw = Math.atan2(forward.x * z - forward.z * x, forward.x * x + forward.z * z);
  out.yaw = clamp(Math.abs(yaw) > 1.6 ? gone : yaw * share + gone * (1 - share) * awake, -.8, .8);
  out.pitch = clamp(Math.atan2(to.y - at.y, far) * share, -.15, .15);
  return out;
}
