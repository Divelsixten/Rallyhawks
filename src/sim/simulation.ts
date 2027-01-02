// Fixed-step physics for the game loop: steps the world at 120 Hz however long the frame was, and
// gives the renderer the car's pose interpolated between the last two steps (handoff §3).
import type RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { PHYSICS_DT } from './physics';
import type { DriverInput, Vehicle } from './vehicle';
import { computeWallDeflection } from './arcadeHero';

/** The longest frame the game keeps up with (s): down to 10 fps the car drives as fast as the clock says. */
export const LONGEST_FRAME = .1;
const MAX_STEPS_PER_FRAME = Math.round(LONGEST_FRAME / PHYSICS_DT); // past this the game slows down instead of spiralling

/** A touch of another car that changes the speed by less than this leaves no trace (m/s). */
const BUMP = .55;
const NO_WALL = { vx: 0, vy: 0, vz: 0, deflected: false, impactKmh: 0, nx: 0, ny: 0, nz: 0 };

export interface DeflectEvent {
  pos: Vector3;
  normal: Vector3;
  speedKmh: number;
}

export class Simulation {
  private acc = 0;
  private prevPos = new Vector3();
  private prevRot = new Quaternion();
  private preStepVel = new Vector3();
  /** Optional listener notified when crash forgiveness deflects the car off a barrier/rock/tree. */
  onDeflect: ((e: DeflectEvent) => void) | null = null;
  /** Interpolated pose for rendering. */
  readonly renderPos = new Vector3();
  readonly renderRot = new Quaternion();
  /** Observe each completed physics step, even when multiple steps share a frame. */
  onStep: ((dt: number) => void) | null = null;
  steps = 0;
  /** Past this many steps per frame the game slows down instead of spiralling (headless runs raise it). */
  maxSteps = MAX_STEPS_PER_FRAME;
  /** Wall time of the last frame's physics steps (ms), for the perf readout. */
  lastStepMs = 0;

  private readonly along = new Vector3();

  /** Another car: what it did to this one's speed is the crash. */
  private bump(before: { x: number; y: number; z: number }, after: { x: number; y: number; z: number }): void {
    const { along } = this, lost = Math.abs((after.x - before.x) * along.x + (after.y - before.y) * along.y + (after.z - before.z) * along.z);
    if (lost < BUMP || !this.onDeflect) return;
    const pos = this.vehicle.position.clone().addScaledVector(along, -1.1);
    pos.y = this.vehicle.position.y + .45;
    // both cars together gave way by about twice of what this one lost: that is how hard it was
    this.onDeflect({ pos, normal: along.clone(), speedKmh: lost * 2 * 3.6 });
  }

  constructor(readonly world: RAPIER.World, readonly vehicle: Vehicle) {
    this.snap();
  }

  /** After a teleport: no interpolation from the old pose. */
  snap(): void {
    this.vehicle.readBody();
    this.prevPos.copy(this.vehicle.position);
    this.prevRot.copy(this.vehicle.quaternion);
    this.renderPos.copy(this.prevPos);
    this.renderRot.copy(this.prevRot);
    this.acc = 0;
  }

  /**
   * Run the fixed steps due this frame. `perStep`, when given, is called before every step with the
   * step's dt and returns the input for it (the stage flow, tracking and the autopilot live there).
   */
  advance(frameDt: number, input: DriverInput, perStep?: (dt: number, input: DriverInput) => DriverInput): void {
    this.acc = Math.min(this.acc + frameDt, PHYSICS_DT * this.maxSteps);
    const v = this.vehicle;
    const t0 = performance.now();
    while (this.acc >= PHYSICS_DT) {
      this.prevPos.copy(v.position);
      this.prevRot.copy(v.quaternion);
      v.input = perStep ? perStep(PHYSICS_DT, input) : input;
      v.step(PHYSICS_DT);
      v.brace();
      const lv0 = v.body.linvel();
      this.preStepVel.set(lv0.x, lv0.y, lv0.z);
      this.world.step();
      const lv1 = v.body.linvel(), ground = v.settle(PHYSICS_DT); // earth has its own rule; a wall deflects
      const met = v.onCar(this.along);
      if (met) this.bump(lv0, lv1);
      // two cars share what speed they have as their weights tell them to; the rule for walls would turn this one away
      const def = met ? NO_WALL : computeWallDeflection(
        this.preStepVel.x, this.preStepVel.y, this.preStepVel.z,
        lv1.x, lv1.y, lv1.z,
        v.up.y,
      );
      if (def.deflected) {
        if (!ground) v.body.setLinvel({ x: def.vx, y: def.vy, z: def.vz }, true);
        v.readBody();
        if (this.onDeflect) {
          const n = new Vector3(def.nx, def.ny, def.nz);
          const pos = v.position.clone().addScaledVector(n, -1.1);
          pos.y = v.position.y + 0.45;
          this.onDeflect({ pos, normal: n, speedKmh: def.impactKmh });
        }
      } else {
        v.readBody();
      }
      this.acc = Math.max(0, this.acc - PHYSICS_DT); // a teleport in perStep snaps acc to 0
      this.steps++;
      this.onStep?.(PHYSICS_DT);
    }
    this.lastStepMs = performance.now() - t0;
    const alpha = this.acc / PHYSICS_DT;
    this.renderPos.lerpVectors(this.prevPos, v.position, alpha);
    this.renderRot.slerpQuaternions(this.prevRot, v.quaternion, alpha);
  }
}
