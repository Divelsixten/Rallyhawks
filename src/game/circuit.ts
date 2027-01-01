// The steppe circuit uses broad intermediate timing lines. They affect the clock only.
import type { Vector3 } from 'three';
import type { Road } from '../sim/road';
import type { Arcade } from '../sim/arcade';
import type { Simulation } from '../sim/simulation';
import { HALF_WORLD, WATER_Y, type Playground } from '../world/playground';

type Point = Pick<Vector3, 'x' | 'z'>;
type Line = ReturnType<Road['sampleAt']> & { reach: number };

/** Fraction along the last physics step when the car crossed this finite line forwards. */
function crossing(x: number, z: number, end: Point, line: Line): number | null {
  const { p, dx, dz, reach } = line;
  const before = (x - p.x) * dx + (z - p.z) * dz;
  const after = (end.x - p.x) * dx + (end.z - p.z) * dz;
  if (before >= 0 || after < 0) return null;
  const f = -before / (after - before);
  const side = (z + (end.z - z) * f - p.z) * dx - (x + (end.x - x) * f - p.x) * dz;
  return Math.abs(side) <= reach ? f : null;
}

export class CircuitClock {
  lap = 1;
  elapsed = 0;
  best: number | null = null;
  /** Difference (s) against the best recorded split at the last crossed intermediate sector; negative = faster. */
  sectorDelta: number | null = null;
  /** Seconds elapsed since the last sector delta was recorded. */
  sectorDeltaAge = Infinity;
  private bestSectors: (number | null)[] = [null, null, null];
  private started = false;
  private next = 0;
  private readonly lines: Line[];
  private x = 0;
  private z = 0;

  constructor(road: Road) {
    const finish = road.sampleAt(0);
    this.lines = [0.25, 0.5, 0.75].map(f => ({ ...road.sampleAt(f * road.length), reach: 100 }));
    this.lines.push({ ...finish, reach: finish.halfWidth + 1.3 });
    this.snap(finish.p);
  }

  /** Keep the running time and completed sectors. A teleport itself never crosses a line. */
  snap(position: Point): void {
    this.x = position.x;
    this.z = position.z;
  }

  /** Reset the current run back to the start line (used by pause menu stage restart). */
  reset(position: Point): void {
    this.lap = 1;
    this.elapsed = 0;
    this.started = false;
    this.next = 0;
    this.sectorDelta = null;
    this.sectorDeltaAge = Infinity;
    this.snap(position);
  }

  step(dt: number, position: Point, velocity: Point): void {
    // Vertical settling at spawn can exceed 5 km/h with no driver input.
    if (Math.hypot(velocity.x, velocity.z) * 3.6 > 5) this.started = true;
    if (this.sectorDelta !== null) this.sectorDeltaAge += dt;
    if (this.started) {
      const f = crossing(this.x, this.z, position, this.lines[this.next]);
      this.elapsed += dt;
      if (f !== null) {
        const idx = this.next;
        const carry = dt * (1 - f);
        const split = this.elapsed - carry;
        this.next++;
        if (this.next === this.lines.length) {
          this.best = Math.min(this.best ?? Infinity, split);
          this.lap++;
          this.elapsed = carry;
          this.next = 0;
        } else {
          const prevBest = this.bestSectors[idx];
          if (prevBest !== null) {
            this.sectorDelta = split - prevBest;
            this.sectorDeltaAge = 0;
            this.bestSectors[idx] = Math.min(prevBest, split);
          } else {
            this.bestSectors[idx] = split;
          }
        }
      }
    }
    this.snap(position);
  }
}

/** Off the edge of the terrain (the panorama beyond it has no collider) or afloat in the lake. */
export function outsideTerrain(position: Vector3): boolean {
  return Math.abs(position.x) >= HALF_WORLD || Math.abs(position.z) >= HALF_WORLD || position.y < WATER_Y - .5;
}

/** Share the same timing and recovery logic between the live game and the Rapier test. */
export function attachCircuit(sim: Simulation, arcade: Arcade, pg: Playground, onSnap: () => void) {
  const { vehicle } = sim;
  const { road } = pg;
  const clock = new CircuitClock(road);
  const snap = () => {
    sim.snap();
    clock.snap(vehicle.position);
    onSnap();
  };
  const roadPose = (lift = 0.35) => road.pose(road.project(vehicle.position).s, 1, 0, lift);
  const recover = () => {
    const pose = roadPose();
    vehicle.teleport(pose.position, pose.yawDeg);
    snap();
  };
  const spawn = pg.spawn();
  const restart = () => {
    vehicle.teleport(spawn.position, spawn.yawDeg);
    sim.snap();
    clock.reset(vehicle.position);
    onSnap();
  };
  // Arcade.recover adds its own drop distance to the supplied pose.
  arcade.findReset = () => roadPose(0.35 - vehicle.a.recover_drop_cm / 100);
  arcade.onRecovered = snap;
  sim.onStep = dt => {
    if (outsideTerrain(vehicle.position)) recover();
    else clock.step(dt, vehicle.position, vehicle.velocity);
  };
  vehicle.teleport(spawn.position, spawn.yawDeg);
  snap();
  return { clock, recover, restart };
}
