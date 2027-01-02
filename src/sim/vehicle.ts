// The car: a raycast vehicle on a Rapier rigid body (handoff §5, UE RallyCar).
//
// Axes are three.js metres, Y up; the car's local frame is +X forward, +Y up, +Z right. Readouts
// that the arcade layers and the tests use keep UE's sign conventions: steer, body slip and yaw
// rate are positive to the right, yaw is degrees with + turning right.
//
// Each physics step (fixed, 120 Hz): wheel rays and suspension, the driver's steering, drive and
// brake torques, tyre forces (a combined-slip friction circle, so wheelspin eats side grip), wheel
// spin integrated semi-implicitly, aero; then the world steps. The arcade layers (slice 3) plug in
// through `ArcadeLayer`.
import type RAPIER from '@dimforge/rapier3d-compat';
import { Quaternion, Vector3 } from 'three';
import { feelOf, knackOf, type Knack } from './ground';
import { SURFACE_FRICTION, torqueShare, type ArcadeTuning, type AxleTuning, type CarTuning, type Surface } from './tuning';
import {
  SURFACE_TIRE_PROFILE, applyInputCurve, applyLoadSensitivity, applyLsDiff, computeDynamicWheelLoads, pacejkaGrip,
} from './tireModel';
import { WET, afloat, waterDrag, wetDrag, wetGrip } from './wet';
import {
  computeDriftForwardPush, computeLandingBoostDuration, computeStick,
} from './arcadeHero';

export interface DriverInput {
  throttle: number;
  brake: number;
  /** -1 left .. 1 right */
  steer: number;
  /** Keyboard steering: the digital ramp (UE bDigitalSteer). */
  digitalSteer: boolean;
  handbrake: boolean;
  /** Optional clutch-kick trigger (Shift / K on keyboard, A on gamepad). */
  clutchKick?: boolean;
}

export const noInput = (): DriverInput => ({ throttle: 0, brake: 0, steer: 0, digitalSteer: false, handbrake: false });

/** Surface under a wheel: from the collider (and triangle) the wheel ray hit. */
export interface SoilHit {
  /** Along the ray (m). */
  distance: number;
  normal: Vector3;
  /** Grip relative to the surface's, and rolling resistance on top of it (1 = doubled). */
  grip: number;
  drag: number;
  /** 1 = damp forest floor, 0 = dry gravel. */
  earth: number;
  /** 0 = packed hard, 1 = loose. */
  loose?: number;
  /** What lies there instead of the road's own surface. */
  surface?: Surface;
  /** Slope across the road of what wheels have worn into it (rise per metre), and the way it falls (x, z). */
  rut: number;
  rutX: number;
  rutZ: number;
}

/** Ground that gives way (world/soil.ts). Where it lies, wheels feel it instead of the colliders. */
export interface SoilContact {
  /** undefined: no soil here, ask the colliders. null: soil, but out of the wheel's reach. */
  contact(top: Vector3, down: Vector3, reach: number): SoilHit | null | undefined;
  /** How soaked it is, 0..1: soft, and easily torn up. */
  wet?: number;
  /** After each step: wheel `i`, its heading, and its load relative to rest. */
  work(i: number, wheel: WheelState, forward: Vector3, loadShare: number, dt: number): void;
}

export type SurfaceQuery = (collider: RAPIER.Collider | null, featureId: number | undefined, point: Vector3) => Surface;

export interface WheelState {
  inContact: boolean;
  surface: Surface;
  contactPoint: Vector3;
  normal: Vector3;
  /** Suspension compression from the rest position (m, + = compressed). */
  compression: number;
  /** Spring + damper force along the suspension (N). */
  load: number;
  /** Angular velocity (rad/s, + = rolling forward) and accumulated angle for the mesh. */
  omega: number;
  angle: number;
  /** Contact-patch slip, UE units for the ported logic: cm/s. Lat + = sliding right. */
  latSlipCms: number;
  /** |omega| r - |v along|: + = wheelspin, - = locking. The tyre's working slip is in here too. */
  longSlipCms: number;
  /**
   * Wheelspin as Chaos reports it (cm/s), which is what the arcade layers' thresholds are in: a
   * Chaos wheel rolls at the ground speed and only spins by the drive torque it can't pass on,
   * (excess / wheel inertia) x one 60 Hz step, capped at 30 rad/s (FSimpleWheelSim::Simulate).
   * Zero while the tyre holds the drive, however much it slips doing so.
   */
  spinCms: number;
  /** Tyre slip angle (deg). */
  slipAngleDeg: number;
  groundSpeedCms: number;
  /** Friction multiplier from the arcade layers (handbrake, power slide); 1 without them. */
  arcadeGrip: number;
  /** From soft ground (SoilHit); 1 and 0 elsewhere. */
  soilGrip: number;
  soilDrag: number;
  /** On living soil: 1 = damp forest floor, 0 = dry gravel; otherwise -1. */
  soilEarth: number;
  soilLoose: number;
  /** The sideways slip the tyre has answered to so far (ground.ts `late`). */
  lean: number;
  /** Sideways push of a rut's flank (share of the load, world x and z). */
  rutX: number;
  rutZ: number;
  /** Puddle it stands in (m), how long it has been in one (s), and how far it swims on it (0..1). */
  deep: number;
  wading: number;
  afloat: number;
}

/** Hooks the arcade layers (slice 3) provide; each runs at the point UE's RallyCar::Tick does. */
export interface ArcadeLayer {
  /** Handbrake, power slide and traction control: after body kinematics, before steering. */
  beforeSteering(v: Vehicle, dt: number): void;
  /** Steering assists on top of the driver's smoothed, lock-limited steer. Returns the applied steer. */
  assistSteer(v: Vehicle, steer: number): number;
  /** Per-wheel friction multiplier (handbrake / power slide). */
  wheelGrip(v: Vehicle, i: number): number;
  /** Turbo is core; arcade forces (yaw helpers, stability, drag, air control) after the tyres. */
  applyForces(v: Vehicle, dt: number): void;
  /** Auto recover and last good pose, after forces. */
  afterForces(v: Vehicle, dt: number): void;
}

const G = 9.81;
const DEG = Math.PI / 180;
const AIR_DENSITY = 1.225;
/**
 * Tyre and chassis constants, tuned against the testtrack.json bands (tools/test/handling.ts can
 * override them: --tyre key=value). UE's grip came from Chaos' tyre model; gripScale makes surface
 * friction x axle friction land on the measured UE numbers (tarmac ~1.1 g, gravel ~0.95 g).
 */
export const TYRE = {
  /** How much of a rut's slope pulls the wheel into it, on gravel and in the forest; what a sliding tyre gains in forest floor and loses on gravel. */
  rutGravel: .12, rutForest: .8, plough: .1, float: .12,
  /** How far ruts turn the front wheels, as a share of full lock. */
  rutSteer: .07,
  gripScale: 0.82,
  /** Longitudinal peak over the lateral one (traction and braking at the peak; a locked wheel slides at 1). */
  longPeak: 1,
  /**
   * Slip angle at the peak (deg), times (400 / cornering_stiffness)^corneringExponent. Chaos'
   * cornering stiffness doesn't carry over: any exponent above 0 made the low-stiffness AWD rears
   * oversteer at speed and planted the lama, the opposite of the UE cars. Passing range 5.0-6.0.
   */
  slipAnglePeakDeg: 5.5,
  corneringExponent: 0,
  /** Slip ratio at the peak. */
  slipRatioPeak: 0.12,
  /** Normalised slip past the peak over which the force falls to its sliding value. */
  slideFalloff: 2,
  slipRefSpeed: 3, // m/s: slip-ratio denominator floor (standstill)
  slipAngleRefSpeed: 1.5,
  rollingResistance: 0.012, // share of the load
  suspensionHz: 1.8, // natural frequency per corner; Chaos' spring rates don't map 1:1 (handoff §5.1)
  /** The rubber stop: where it starts (share of the travel), how much stiffer than the spring it gets, and what it gives back. */
  bumpStart: .55, bumpStopRate: 9, bumpReturn: .25,
  /** Most a wheel can push up (x its share of the weight): a kerb or a hard landing does not catapult the car. */
  mostLoad: 5,
  /** Over a crest: drop of the wheels (m) at which the whole help with the grip holds the car down and its strength. */
  hangDrop: .04, hangPull: 1.5,
  wheelInertia: 0.8, // kg m^2 per wheel (tyre + rim + hub + brake)
  engineInertia: 0.05, // kg m^2, reflected through the gearing to the driven wheels
  /** Chaos wheel traction control: drive torque cap over what the tyre passes on. */
  wheelTcMargin: 0.14,
  /** Slip ratio where the wheel traction control starts to take the margin back. */
  wheelTcSlip: 0.12,
  /**
   * The traction-control share (estimateRearDriveShare) divides by a wheel's grip, which UE reads
   * from Chaos' suspension *spring* force (FWheelStatus.SpringForce), not the wheel load. UE's own
   * traces (Kd8: share 0.70 swift, 1.10 lama, 0.83 quint, 0.70 kaze in 4th at full throttle) put
   * that force at 0.64-0.79 of our load; 0.72 lands every car's share on UE's.
   */
  tcLoadScale: 0.72,
};
/** Chaos ThrottleInputRate / BrakeInputRate defaults and RallyCar's HandbrakeInputRate (per s). */
const PEDAL_RISE = 6;
const PEDAL_FALL = 10;
const HANDBRAKE_RATE = 30;
/** Chaos wheel defaults (UChaosVehicleWheel: WheelMass 20 kg, MaxWheelspinRotation 30 rad/s) and UE's fixed 60 Hz step. */
const CHAOS_WHEEL_MASS = 20;
const CHAOS_MAX_SPIN = 30;
const CHAOS_DT = 1 / 60;
/** Flatter than this (upward part of its normal) a thing in the way is a bank, steeper a wall. */
const BANK = .35;
/** Speed lost to the furrow per speed into the ground, and the fastest a blow against it turns the car (rad/s). */
const FURROW = .6, MOST_SPIN = 2.6;
/** How a car leaves the ground: looked at over this length (m, each way), what it may rise faster than the ground does (m/s), and how hard tyres, dampers and earth hold back the rest (m/s²). */
/** Shifting down may turn the engine this many times its highest speed, no more. */
const OVERREV = 1.12;
const SPAN = 1.5, SPRING_OFF = .9, HOLD = 32;
/** Turning nose-down over an edge: what gravity makes of it (rad/s), and how fast the dampers take away more (rad/s²). */
const MOST_DIVE = .5, KICK_OFF = 40;
/** How much faster than the ground the driven wheels may turn when the car pulls away (m/s): loose ground lets them dig. */
const SPIN: Record<Surface, number> = { tarmac: .4, rock: 1, gravel: 2.6, dirt: 3.6, grass: 4, snow: 5, water: 3, none: 0 };
const SPIN_FOREST = 5.5, SPIN_FULL = 15, SPIN_NONE = 60; // on damp forest floor; km/h up to which it is so, and from which it is over
const OWN_HEAP = .12; // slope of the little heap a tyre pushes ahead of it in soft soil
const COM_BASE_HEIGHT = 0.62; // m above the ground: UE com_offset_cm z is relative to this
const OVERHANG_RISE = 0.16; // how much higher the body's lower edge is at the nose and the tail (m)
/**
 * The colliders lie lower than the road that is seen, for the wheels' sake (BODY_SINK). A car on its side or its roof is
 * therefore carried by its corners: leaning further than `lean` (up.y), this deep in the ground when four share the
 * weight (m), no corner with more than `most` times the weight, so that a hard landing still reaches the collider, and with this much friction.
 */
const DOWN = new Vector3(0, -1, 0);
const LYING = { lean: .45, rest: .016, most: .7, friction: .5, feel: .5 };
const BODY_CLEARANCE = 0.22; // chassis collider bottom above the ground at rest

export const ramp = (x: number, start: number, full: number) =>
  full > start ? Math.min(Math.max((x - start) / (full - start), 0), 1) : x >= start ? 1 : 0;
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
/** UE FMath::FInterpConstantTo */
export function interpConstantTo(cur: number, target: number, dt: number, speed: number): number {
  const d = target - cur;
  const step = speed * dt;
  return Math.abs(d) <= step ? target : cur + Math.sign(d) * step;
}

interface WheelDef {
  key: 'fl' | 'fr' | 'rl' | 'rr';
  front: boolean;
  left: boolean;
  axle: AxleTuning;
  /** Local wheel centre at rest (three metres). */
  rest: Vector3;
  raise: number;
  drop: number;
  k: number;
  c: number;
  staticLoad: number;
  driven: boolean;
  /** Share of the drive torque this wheel gets. */
  driveShare: number;
}

/** What the body ran into, told by the shape of its collider: trees and posts are cylinders, boulders balls. */
export type Struck = 'earth' | 'wood' | 'stone' | 'wall' | 'iron' | 'car';

type Corners = Record<'fl' | 'fr' | 'rl' | 'rr', [number, number, number]>;

/** The collision group of other players' cars (net/rival.ts). Rays that look for the ground look through them. */
export const CAR_GROUP = 0x0002;
const NO_CARS = ((0xffff << 16) | (0xffff & ~CAR_GROUP)) >>> 0;

/** The corners of a car's body: x, y, z (m), one after the other. */
function cornersOf(t: CarTuning, wheelPosCm: Corners): number[] {
  const xf = wheelPosCm.fl[0] / 100, xr = wheelPosCm.rl[0] / 100, h = t.height - BODY_CLEARANCE;
  // the nose and the tail rise towards their ends, like a real car's: a square box would catch every bank with its lower edge
  const long = t.length / 2 * 0.95, wide = t.width / 2 * 0.95, low = BODY_CLEARANCE + h * 0.05, high = BODY_CLEARANCE + h * 0.95, hull: number[] = [];
  for (const z of [-wide, wide]) {
    for (const [x, y] of [[xf + 0.25, low], [long, low + OVERHANG_RISE], [xr - 0.25, low], [-long, low + OVERHANG_RISE], [long, high - h * 0.35], [-long, high - h * 0.25]]) hull.push(x, y, z);
    for (const x of [long * 0.1, -long * 0.7]) hull.push(x, t.roof - .01, z * 0.72);
  }
  return hull;
}

/** What of a car others can bump into. */
export function hullOf(rapier: typeof RAPIER, t: CarTuning, wheelPosCm: Corners): RAPIER.ColliderDesc {
  const long = t.length / 2 * 0.95, wide = t.width / 2 * 0.95, h = t.height - BODY_CLEARANCE;
  return (rapier.ColliderDesc.convexHull(new Float32Array(cornersOf(t, wheelPosCm))) ?? rapier.ColliderDesc.cuboid(long, h * 0.45, wide).setTranslation(0, BODY_CLEARANCE + h / 2, 0))
    .setDensity(0)
    .setFriction(0.4)
    .setRestitution(0);
}

/** Its centre of mass, and how hard it is to turn (from the car's envelope). */
export const centreOf = (t: CarTuning): Vector3 => new Vector3(t.comOffsetCm[0] / 100, COM_BASE_HEIGHT + t.comOffsetCm[2] / 100, t.comOffsetCm[1] / 100);
export function inertiaOf(t: CarTuning): { x: number; y: number; z: number } {
  const [sRoll, sPitch, sYaw] = t.inertiaScale, m = t.massKg, L = t.length * 0.9, W = t.width * 0.9, H = t.height * 0.8;
  return { x: (m / 12) * (H * H + W * W) * sRoll, y: (m / 12) * (L * L + W * W) * sYaw, z: (m / 12) * (L * L + H * H) * sPitch };
}

export class Vehicle {
  readonly t: CarTuning;
  readonly body: RAPIER.RigidBody;
  readonly wheels: WheelState[] = [];
  readonly defs: WheelDef[] = [];
  input: DriverInput = noInput();
  arcade: ArcadeLayer | null = null;
  /** Arcade tuning in force (traction assist picks arcade or arcadeAssist). */
  a: ArcadeTuning;
  tractionAssist = true;
  /** Weather grip per surface (slice 8): a multiplier on the clear-weather friction; empty = clear. */
  weatherGrip: Partial<Record<Surface, number>> = {};
  /** Weather multipliers on the arcade tuning, by its JSON names (rain: handbrake_yaw_accel x1.8). */
  weatherArcade: Record<string, number> = {};
  /**
   * Snow's ice patches (UE ARallyCar::UpdateIce): the ice weight 0..1 at a world point on the road (soft
   * patch ends), and the grip there. Wheels on the road surfaces blend their weather grip toward it.
   */
  iceAt: ((p: Vector3) => number) | null = null;
  iceGrip = 1;
  /** How wet the ground is, 0..1, and how deep water stands at a place (m; null = nowhere): see `rain`. */
  wet = 0;
  private standing: ((x: number, z: number) => number) | null = null;
  /** The arcade tuning as the weather has changed it. */
  private readonly mixed: ArcadeTuning;
  /** Ice weight under each wheel, refreshed every step (0 without ice). */
  readonly iceWeight = [0, 0, 0, 0];

  // drivetrain
  transmission: 'auto' | 'manual' = 'auto';
  gear = 1;
  rpm = 0;
  shiftTimer = 0;
  private sinceShift = 10;
  /** The throttle of the last second or two: a short lift does not make the box change up. */
  private foot = 0;
  turboBoost = 0;
  appliedMaxTorque: number;
  standstillBrakeTime = 0;

  // steering (UE UpdateSteering)
  smoothedSteer = 0;
  appliedSteer = 0;
  /** Front wheel angle (deg, + = right). */
  wheelAngleDeg = 0;

  // body kinematics (UE UpdateBodyKinematics), refreshed each step
  readonly position = new Vector3();
  readonly quaternion = new Quaternion();
  readonly velocity = new Vector3();
  readonly angularVelocity = new Vector3();
  readonly forward = new Vector3(1, 0, 0);
  readonly up = new Vector3(0, 1, 0);
  readonly right = new Vector3(0, 0, 1);
  forwardSpeed = 0; // m/s along the nose
  accelFwd = 0; // m/s^2 smoothed longitudinal acceleration (+ = accelerating, - = braking)
  accelLat = 0; // m/s^2 smoothed lateral acceleration (+ = accelerating right)
  bodySlipDeg = 0;
  yawRateDeg = 0; // UE sign: + = turning right
  wheelsInContact = 0;
  airTime = 0;
  /** Remaining duration (s) of landing compression speed + grip boost reward. */
  compressionBoostTimer = 0;
  private prevAirTime = 0;
  private wasGrounded = true;
  clutchKickTimer = 0;
  private prevFwdSpeed = 0;
  private prevLatSpeed = 0;
  private hasPrevAccel = false;
  private clutchKickCooldown = 0;
  private prevClutchKick = false;
  private dynLoads: [number, number, number, number] = [0, 0, 0, 0];

  // arcade readouts (set by the arcade layers; zero without them)
  powerSlide = 0;
  powerStrength = 0;
  powerUnder = 0;
  rearSpinCms = 0;
  frontSpinCms = 0;
  tcScale = 1;
  handbrakeEngage = 0;

  private world: RAPIER.World;
  private rapier: typeof RAPIER;
  private surfaceAt: SurfaceQuery;
  soil: SoilContact | null = null;
  private readonly corners: number[];
  private readonly corner = new Vector3();
  private readonly above = new Vector3();
  private prevCompression = [0, 0, 0, 0];
  private hadContact = [false, false, false, false];
  private comLocal = new Vector3();

  constructor(rapier: typeof RAPIER, world: RAPIER.World, tuning: CarTuning, surfaceAt: SurfaceQuery,
    wheelPosCm: Corners) {
    this.rapier = rapier;
    this.world = world;
    this.t = tuning;
    this.surfaceAt = surfaceAt;
    this.a = tuning.arcadeAssist;
    this.mixed = { ...tuning.arcadeAssist };
    this.appliedMaxTorque = tuning.maxTorqueNm;
    const t = tuning;

    // centre of mass and corner loads
    this.comLocal.copy(centreOf(t));
    const xf = wheelPosCm.fl[0] / 100;
    const xr = wheelPosCm.rl[0] / 100;
    const frontShare = clamp((this.comLocal.x - xr) / (xf - xr), 0.2, 0.8);

    const nDriven = t.drivetrain === 'AWD' ? 4 : 2;
    for (const key of ['fl', 'fr', 'rl', 'rr'] as const) {
      const front = key[0] === 'f';
      const axle = front ? t.front : t.rear;
      const p = wheelPosCm[key];
      const corner = (t.massKg * (front ? frontShare : 1 - frontShare)) / 2;
      const k = corner * (2 * Math.PI * (axle.ride_hz ?? TYRE.suspensionHz)) ** 2;
      const driven = t.drivetrain === 'AWD' || (t.drivetrain === 'FWD') === front;
      const driveShare = !driven ? 0 : nDriven === 2 ? 0.5 : (front ? 1 - t.frontRearSplit : t.frontRearSplit) / 2;
      this.defs.push({
        key, front, left: key[1] === 'l', axle,
        rest: new Vector3(p[0] / 100, t.wheelRadius, p[1] / 100),
        raise: axle.susp_max_raise_cm / 100,
        drop: axle.susp_max_drop_cm / 100,
        k,
        // Slightly under-damped rally dampers so ruts & washboard give lively chassis bounce without flipping
        c: 2 * axle.damping_ratio * Math.sqrt(k * corner) * 0.78,
        staticLoad: corner * G,
        driven,
        driveShare,
      });
      this.wheels.push({
        inContact: false, surface: 'none', contactPoint: new Vector3(), normal: new Vector3(0, 1, 0),
        compression: 0, load: 0, omega: 0, angle: 0, latSlipCms: 0, longSlipCms: 0, spinCms: 0, slipAngleDeg: 0,
        groundSpeedCms: 0, soilGrip: 1, soilDrag: 0, soilEarth: -1, soilLoose: 0, lean: 0, rutX: 0, rutZ: 0, arcadeGrip: 1, deep: 0, wading: 0, afloat: 0,
      });
    }

    // body: chassis box collider (mass from the tuning, not the box), inertia from the car's envelope
    const desc = rapier.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true);
    this.body = world.createRigidBody(desc);
    world.createCollider(hullOf(rapier, t, wheelPosCm), this.body);
    this.corners = cornersOf(t, wheelPosCm);
    const m = t.massKg;
    const inertia = inertiaOf(t);
    this.body.setAdditionalMassProperties(m, this.comLocal, inertia, { x: 0, y: 0, z: 0, w: 1 }, true);
    this.body.setAngularDamping(this.a.ground_angular_damping);
    this.body.setLinearDamping(0);
  }

  setTractionAssist(on: boolean): void {
    this.tractionAssist = on;
    const base = on ? this.t.arcadeAssist : this.t.arcade;
    const k = Object.keys(this.weatherArcade);
    if (!k.length && !this.wet) {
      this.a = base;
      return;
    }
    // UE ApplyWeather: the car's arcade tuning (for this assist mode) times the weather's multipliers
    const a = Object.assign(this.mixed, base);
    for (const key of k) if (key in a) (a as Record<string, number>)[key] *= this.weatherArcade[key];
    for (const key in WET.arcade) a[key as keyof ArcadeTuning] *= 1 + (WET.arcade[key as keyof ArcadeTuning]! - 1) * this.wet;
    this.a = a;
  }

  /**
   * The weather (UE ARallyCar::ApplyWeather): grip per surface, the arcade multipliers and the ice. Clear
   * weather (empty maps, no ice) leaves the car exactly as it was.
   */
  applyWeather(grip: Partial<Record<Surface, number>>, arcadeScale: Record<string, number>, ice?: { grip: number; at: (p: Vector3) => number } | null): void {
    this.weatherGrip = { ...grip };
    this.weatherArcade = { ...arcadeScale };
    this.iceAt = ice?.at ?? null;
    this.iceGrip = ice?.grip ?? 1;
    this.iceWeight.fill(0);
    this.setTractionAssist(this.tractionAssist);
  }

  /** Once a frame: how wet the ground is, and where water stands on it. Dry, and without puddles, the car is exactly as it was. */
  rain(wet: number, standing: ((x: number, z: number) => number) | null): void {
    if (!standing && this.standing) for (const w of this.wheels) w.deep = w.wading = w.afloat = 0;
    this.standing = standing;
    if (this.soil) this.soil.wet = wet;
    if (wet === this.wet) return;
    this.wet = wet;
    this.setTractionAssist(this.tractionAssist);
  }

  /** The puddle under a wheel. Its edge is soft: a tyre is longer than the rim of a puddle. */
  private wade(w: WheelState, dt: number): void {
    const water = w.surface === 'water' || w.surface === 'rock' ? 0 : Math.max(0, this.standing!(w.contactPoint.x, w.contactPoint.z) || 0);
    w.deep += (water - w.deep) * (1 - Math.exp(-dt / .035));
    if (w.deep < .001) { w.deep = w.afloat = 0; w.wading = Math.max(0, w.wading - 2 * dt); return; }
    w.wading += dt;
    w.afloat = afloat(w.deep, this.velocity.length(), w.wading);
  }

  // ---------------------------------------------------------------- readouts (UE names)
  get speedKmh(): number {
    return this.velocity.length() * 3.6;
  }
  get forwardSpeedKmh(): number {
    return this.forwardSpeed * 3.6;
  }
  /** UE yaw (deg): + = turned right of +X. */
  get yawDeg(): number {
    return Math.atan2(this.forward.z, this.forward.x) / DEG;
  }
  get driven(): { front: boolean; rear: boolean } {
    return { front: this.t.drivetrain !== 'RWD', rear: this.t.drivetrain !== 'FWD' };
  }

  /** Speed-sensitive steering lock (share of max angle). */
  steerLockScale(kmh: number): number {
    const s = this.t.steering;
    if (s.lock_half_kmh > 0) {
      const x = kmh / s.lock_half_kmh;
      return s.high_speed_ratio + (1 - s.high_speed_ratio) / (1 + x * x);
    }
    return lerp(1, s.high_speed_ratio, clamp(kmh / Math.max(1, s.high_speed_kmh), 0, 1));
  }

  // ---------------------------------------------------------------- placement
  /** Place the car stopped, wheels at rest, at a three position with a UE yaw (deg). */
  teleport(pos: Vector3, yawDeg: number): void {
    const q = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -yawDeg * DEG);
    this.body.setTranslation(pos, true);
    this.body.setRotation(q, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    for (const w of this.wheels) w.omega = 0;
    this.hadContact.fill(false);
    this.smoothedSteer = this.appliedSteer = this.torqueSteer = this.rutSteer = 0;
    this.gear = 1;
    this.shiftTimer = 0;
    this.standstillBrakeTime = 0;
    this.turboBoost = 0;
    this.throttleInput = this.brakeInput = this.handbrakeInput = 0;
    this.accelFwd = this.accelLat = 0;
    this.prevFwdSpeed = this.prevLatSpeed = 0;
    this.hasPrevAccel = false;
    this.clutchKickTimer = this.clutchKickCooldown = 0;
    this.prevClutchKick = false;
    this.airTime = this.compressionBoostTimer = this.prevAirTime = 0;
    this.wasGrounded = true;
    this.readBody();
  }

  /** Set the body velocity along the nose (tests launch the car at speed) and spin the wheels to match. */
  launch(speedMs: number): void {
    this.readBody();
    const v = this.forward.clone().multiplyScalar(speedMs);
    this.body.setLinvel(v, true);
    for (const w of this.wheels) w.omega = speedMs / this.t.wheelRadius;
    this.readBody();
  }

  // ---------------------------------------------------------------- step
  /** Everything before the world steps. */
  step(dt: number): void {
    this.readBody(dt);
    this.updateWheels(dt);
    if (this.gear > 0) this.lastDriveGear = this.gear;
    this.arcade?.beforeSteering(this, dt);
    this.updateSteering(dt);
    const { throttle, brake, handbrake } = this.standstillBrake(dt);
    this.updatePedals(dt, throttle, brake, handbrake);
    this.updateClutchKick(dt);
    this.updateGearbox(dt, brake);
    this.updateTurbo(dt);
    // Smooth non-linear throttle curve (input^1.5) for crisp modulation & snappy full deflection
    const shapedThrottle = applyInputCurve(this.throttleInput, 1.5);
    this.applyWheelForces(dt, shapedThrottle, this.brakeInput, this.handbrakeInput);
    this.applyAero();
    if (this.soil && this.up.y < LYING.lean) this.lie(this.soil);
    this.updateArcadeHero(dt);
    this.arcade?.applyForces(this, dt);
    this.arcade?.afterForces(this, dt);
  }

  /** Cast a downward ray beneath the car to estimate height & ground slope normal for landing alignment. */
  groundBelow(maxDist = 10): { dist: number; normal: Vector3 } | null {
    const ray = new this.rapier.Ray(this.position, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRayAndGetNormal(ray, maxDist, true, undefined, NO_CARS, undefined, this.body);
    if (!hit) return null;
    return { dist: hit.timeOfImpact, normal: new Vector3(hit.normal.x, hit.normal.y, hit.normal.z).normalize() };
  }

  private updateArcadeHero(dt: number): void {
    if (this.compressionBoostTimer > 0) this.compressionBoostTimer = Math.max(0, this.compressionBoostTimer - dt);

    const grounded = this.wheelsInContact >= 1;
    // the tyres are pressed into the ground for a moment after a big landing: more grip, but no push from nowhere
    if (!grounded) {
      this.airTime += dt;
      this.prevAirTime = this.airTime;
    } else {
      if (!this.wasGrounded && this.prevAirTime > 0.28) {
        const boostS = computeLandingBoostDuration(this.prevAirTime);
        if (boostS > 0) {
          this.compressionBoostTimer = Math.max(this.compressionBoostTimer, boostS);
        }
      }
      this.airTime = 0;
      this.prevAirTime = 0;
    }
    this.wasGrounded = grounded;

    // Drift-snap & forward push so sideways slides propel out of hairpins instead of bogging down
    const driftPush = computeDriftForwardPush(this.bodySlipDeg, this.throttleInput, this.forwardSpeed, this.wheelsInContact);
    if (driftPush > 0) {
      this.addAccel(this.tmp.copy(this.forward).multiplyScalar(driftPush), dt);
    }
  }

  private updateClutchKick(dt: number): void {
    if (this.clutchKickCooldown > 0) this.clutchKickCooldown = Math.max(0, this.clutchKickCooldown - dt);
    if (this.clutchKickTimer > 0) this.clutchKickTimer = Math.max(0, this.clutchKickTimer - dt);
    const kick = !!this.input.clutchKick;
    if (kick && !this.prevClutchKick && this.clutchKickCooldown <= 0 && this.gear > 0 && this.input.throttle > 0.2 && this.speedKmh > 12) {
      this.clutchKickTimer = 0.24;
      this.clutchKickCooldown = 0.55;
      // Kick RPM up briefly to load the rear tires on re-engagement
      this.rpm = Math.min(this.t.maxRpm * 0.96, this.rpm + 1200);
    }
    this.prevClutchKick = kick;
  }

  lastDriveGear = 1;

  readBody(dt = 0): void {
    const tr = this.body.translation();
    const r = this.body.rotation();
    const lv = this.body.linvel();
    const av = this.body.angvel();
    this.position.set(tr.x, tr.y, tr.z);
    this.quaternion.set(r.x, r.y, r.z, r.w);
    this.velocity.set(lv.x, lv.y, lv.z);
    this.angularVelocity.set(av.x, av.y, av.z);
    this.forward.set(1, 0, 0).applyQuaternion(this.quaternion);
    this.up.set(0, 1, 0).applyQuaternion(this.quaternion);
    this.right.set(0, 0, 1).applyQuaternion(this.quaternion);
    this.forwardSpeed = this.velocity.dot(this.forward);
    const lat = this.velocity.dot(this.right);
    if (dt > 0 && this.hasPrevAccel) {
      const rawFwd = clamp((this.forwardSpeed - this.prevFwdSpeed) / dt, -20, 20);
      const rawLat = clamp((lat - this.prevLatSpeed) / dt, -20, 20);
      const alpha = clamp(dt * 12, 0, 1);
      this.accelFwd = lerp(this.accelFwd, rawFwd, alpha);
      this.accelLat = lerp(this.accelLat, rawLat, alpha);
    }
    this.prevFwdSpeed = this.forwardSpeed;
    this.prevLatSpeed = lat;
    this.hasPrevAccel = true;
    this.bodySlipDeg = Math.abs(this.forwardSpeed) > 0.5 || Math.abs(lat) > 0.5
      ? Math.atan2(lat, Math.abs(this.forwardSpeed)) / DEG : 0;
    // three: + rotation about up turns left; UE + yaw rate turns right
    this.yawRateDeg = -this.angularVelocity.dot(this.up) / DEG;
  }

  private tmp = new Vector3();
  private tmp2 = new Vector3();

  /** World velocity of a world point on the body. */
  pointVelocity(p: Vector3, out = new Vector3()): Vector3 {
    const com = this.body.worldCom();
    this.tmp.set(p.x - com.x, p.y - com.y, p.z - com.z);
    return out.copy(this.angularVelocity).cross(this.tmp).add(this.velocity);
  }

  private updateWheels(dt: number): void {
    const R = this.t.wheelRadius;
    const down = this.tmp2.copy(this.up).negate();
    this.wheelsInContact = 0;
    for (let i = 0; i < 4; i++) {
      const d = this.defs[i];
      const w = this.wheels[i];
      // ray from the wheel centre at full compression, down the suspension axis
      const top = new Vector3().copy(d.rest).addScaledVector(new Vector3(0, 1, 0), d.raise)
        .applyQuaternion(this.quaternion).add(this.position);
      const len = d.raise + d.drop + R;
      const ray = new this.rapier.Ray(top, down);
      const soft = this.soil?.contact(top, down, len);
      const hit = soft === undefined ? this.world.castRayAndGetNormal(ray, len, true, undefined, NO_CARS, undefined, this.body) : null;
      w.soilGrip = soft?.grip ?? 1;
      w.soilDrag = soft?.drag ?? 0;
      w.soilEarth = soft?.earth ?? -1;
      w.soilLoose = soft?.loose ?? 0;
      const pull = soft ? clamp(soft.rut, -.4, .4) * lerp(TYRE.rutGravel, TYRE.rutForest, soft.earth) : 0;
      w.rutX = soft ? soft.rutX * pull : 0;
      w.rutZ = soft ? soft.rutZ * pull : 0;
      if (!hit && !soft) {
        w.inContact = false;
        w.surface = 'none';
        w.compression = -d.drop;
        w.load = w.deep = w.afloat = 0;
        this.hadContact[i] = false;
        this.soil?.work(i, w, this.forward, 0, dt);
        continue;
      }
      const distance = soft ? soft.distance : hit!.timeOfImpact, normal = soft ? soft.normal : hit!.normal;
      const e = distance - R; // travel down from full compression
      w.inContact = true;
      w.compression = d.raise - e;
      w.contactPoint.copy(top).addScaledVector(down, distance);
      w.normal.set(normal.x, normal.y, normal.z);
      w.surface = soft?.surface ?? this.surfaceAt(hit?.collider ?? null, (hit as { featureId?: number } | null)?.featureId, w.contactPoint);
      if (this.standing) this.wade(w, dt);
      w.soilDrag += feelOf('drag', w.surface, w.soilEarth);
      if (this.wet > 0) w.soilDrag += wetDrag(w.surface, w.soilEarth, this.wet);
      this.wheelsInContact++;
    }
    // snow: ice under the wheels on the road surfaces (UE UpdateIce)
    if (this.iceAt) {
      for (let i = 0; i < 4; i++) {
        const w = this.wheels[i];
        const road = w.surface === 'tarmac' || w.surface === 'gravel' || w.surface === 'dirt';
        this.iceWeight[i] = w.inContact && road ? this.iceAt(w.contactPoint) : 0;
      }
    }
    // springs, dampers, rollbars
    for (let i = 0; i < 4; i++) {
      const d = this.defs[i];
      const w = this.wheels[i];
      if (!w.inContact) continue;
      const prev = this.hadContact[i] ? this.prevCompression[i] : w.compression;
      const vel = (w.compression - prev) / dt;
      let f = d.staticLoad + d.k * w.compression + d.c * (vel < 0 ? d.axle.rebound_scale ?? 1 : 1) * vel;
      // the stop swallows a hard landing instead of throwing the car up again
      const into = w.compression - d.raise * TYRE.bumpStart;
      if (into > 0) f += d.k * TYRE.bumpStopRate * into * Math.min(1, into / (d.raise * (1 - TYRE.bumpStart))) * (vel < 0 ? TYRE.bumpReturn : 1);
      const other = this.wheels[i ^ 1];
      if (other.inContact) f += d.axle.rollbar_scaling * d.k * (w.compression - other.compression);
      w.load = clamp(f, 0, d.staticLoad * TYRE.mostLoad);
      this.prevCompression[i] = w.compression;
      this.hadContact[i] = true;
    }
  }

  /** UE UpdateSteering: rate-limited driver steer, speed-sensitive lock, then the assists. */
  private updateSteering(dt: number): void {
    const t = this.t;
    const s = t.steering;
    const a = this.a;
    const kmh = this.speedKmh;
    const In = this.input;
    let target = clamp(In.steer, -1, 1);
    if (!In.digitalSteer && s.analog_exponent !== 1) target = applyInputCurve(target, s.analog_exponent);
    let rateScale = 1;
    if (In.digitalSteer && a.digital_soft_full_kmh > 0) {
      const w = ramp(kmh, a.digital_soft_start_kmh, a.digital_soft_full_kmh);
      target *= lerp(1, a.digital_max_high_speed, w);
      rateScale = lerp(1, a.digital_rate_high_speed, w);
    }
    const returning = Math.abs(target) < Math.abs(this.smoothedSteer) || target * this.smoothedSteer < 0;
    const rate = In.digitalSteer
      ? (returning ? s.return_rate_digital : s.rate_digital * rateScale)
      : (returning ? s.return_rate : s.rate);
    this.smoothedSteer = interpConstantTo(this.smoothedSteer, target, dt, rate);

    // less lock at speed; while sliding, counter-steer may open up to the slip angle (+ headroom)
    let limit = this.steerLockScale(kmh);
    if (this.smoothedSteer * this.bodySlipDeg > 0 && s.max_angle_deg > 1 && this.wheelsInContact >= 2) {
      limit = Math.max(limit, Math.min(1, (Math.abs(this.bodySlipDeg) + s.countersteer_headroom_deg) / s.max_angle_deg));
    }
    let steer = this.smoothedSteer * limit;
    if (this.arcade) steer = this.arcade.assistSteer(this, steer);
    this.updateTorqueSteer(dt);
    this.updateRutSteer(dt);
    this.appliedSteer = clamp(steer + this.damageSteerPull + this.torqueSteer * a.torque_steer + this.rutSteer * TYRE.rutSteer, -1, 1);
    this.wheelAngleDeg = this.appliedSteer * s.max_angle_deg;
  }

  /** How the engine tugs at the steering of a front-driven car, -1..1: the front wheel with more load pulls towards the other side. */
  torqueSteer = 0;

  private updateTorqueSteer(dt: number): void {
    const [l, r] = this.wheels;
    let pull = 0;
    if (this.a.torque_steer > 0 && this.gear > 0 && this.wheelsInContact >= 2) {
      const calm = 1 - ramp(this.speedKmh, 60, 120);
      pull = clamp((l.load - r.load) / Math.max(1, l.load + r.load) * 2, -1, 1) * ramp(this.throttleInput, .5, 1) * calm * (1 - ramp(Math.abs(this.smoothedSteer), .1, .5));
    }
    this.torqueSteer += (pull - this.torqueSteer) * (1 - Math.exp(-dt * 14));
  }

  /** How ruts and puddles tug at the front wheels, -1..1 (+ = to the right). */
  rutSteer = 0;

  private updateRutSteer(dt: number): void {
    const right = this.tmp.set(0, 0, 1).applyQuaternion(this.quaternion);
    let pull = 0;
    for (const w of this.wheels.slice(0, 2)) if (w.inContact) pull += (w.rutX * right.x + w.rutZ * right.z) * 2;
    if (this.standing) pull += (this.wheels[1].deep - this.wheels[0].deep) * WET.tug;
    this.rutSteer += (clamp(pull, -1, 1) * ramp(this.speedKmh, 5, 25) - this.rutSteer) * (1 - Math.exp(-dt * 12));
  }

  /** Where the body touches something that pushes along `n` (world), at the last step. */
  touching(n: Vector3): { points: Vector3[]; by: Struck } {
    const out: Vector3[] = [], own = this.body.collider(0), { ShapeType } = this.rapier;
    let by: Struck = 'wall';
    this.world.contactPairsWith(own, (other) => this.world.contactPair(own, other, (m) => {
      const q = m.normal();
      if (Math.abs(q.x * n.x + q.y * n.y + q.z * n.z) < .5) return;
      const shape = other.shapeType();
      by = this.others.has(other.handle) ? 'car' : shape === ShapeType.HeightField || shape === ShapeType.TriMesh ? 'earth' : shape === ShapeType.Cylinder ? 'wood' : shape === ShapeType.Ball || shape === ShapeType.ConvexPolyhedron ? 'stone' : 'wall';
      for (let i = 0; i < m.numSolverContacts(); i++) { const p = m.solverContactPoint(i); if (p) out.push(new Vector3(p.x, p.y, p.z)); }
    }));
    const { struck } = this;
    this.struck = null;
    return out.length || !struck ? { points: out, by } : struck;
  }
  /** What gave way to the car in this step and is no longer there to touch (world/felling.ts). */
  struck: { points: Vector3[]; by: Struck } | null = null;
  /** The speed (m/s) that things which gave way, like a fence, have taken off since the last step: that is no crash. */
  readonly lost = new Vector3();

  /** Colliders of the other cars on the track. */
  readonly others = new Set<number>();
  /** The car touches another one. `along`, if given, becomes the direction in which that one pushes it (length 1). */
  onCar(along?: Vector3): boolean {
    if (!this.others.size) return false;
    const own = this.body.collider(0);
    let met = false;
    this.world.contactPairsWith(own, (other) => {
      if (this.others.has(other.handle)) this.world.contactPair(own, other, (m, flipped) => {
        if (!m.numSolverContacts()) return;
        met = true;
        const q = m.normal(), way = flipped ? 1 : -1; // the normal points out of the first of the two
        along?.set(q.x * way, q.y * way, q.z * way);
      });
    });
    return met;
  }

  private readonly v0 = new Vector3();
  private readonly w0 = new Vector3();
  private readonly push = new Vector3();
  /** Right before the world steps: what `settle` compares with. */
  brace(): void {
    const v = this.body.linvel(), w = this.body.angvel();
    this.v0.set(v.x, v.y, v.z);
    this.w0.set(w.x, w.y, w.z);
  }

  /**
   * Right after the world has stepped: metal and earth give way, they don't spring. Where the body itself hit sloping
   * ground, it keeps only the speed along the slope, loses some of that to the furrow it digs, and is not spun round. True
   * if it was ground that it hit, false if it was a wall or nothing.
   */
  settle(dt: number): boolean {
    const ground = this.give(dt);
    if (this.wheelsInContact > 0) this.hold(dt);
    return ground;
  }

  private give(dt: number): boolean {
    const v = this.body.linvel(), f = this.body.userForce(), k = dt / this.t.massKg, { v0, w0, push } = this;
    push.set(v.x - v0.x - f.x * k, v.y - v0.y - f.y * k + G * dt, v.z - v0.z - f.z * k);
    const hard = push.length();
    if (hard < .05) return false;
    const own = this.body.collider(0), n = this.tmp.set(0, 0, 0);
    let most = 0;
    this.world.contactPairsWith(own, (other) => this.world.contactPair(own, other, (m) => {
      if (!m.numSolverContacts()) return;
      const q = m.normal(), along = q.x * push.x + q.y * push.y + q.z * push.z;
      if (Math.abs(along) > most) { most = Math.abs(along); n.set(q.x, q.y, q.z).multiplyScalar(Math.sign(along)); }
    }));
    if (!most || n.y < BANK) return false;
    const now = this.push.set(v.x, v.y, v.z), into = Math.max(0, -v0.dot(n)), off = now.dot(n) - Math.max(v0.dot(n), .2);
    if (off > 0) now.addScaledVector(n, -off);
    const along = now.length();
    if (along > .5) now.multiplyScalar(1 - Math.min(.35, FURROW * into / along));
    this.body.setLinvel(now, true);
    const w = this.body.angvel(), spin = Math.hypot(w.x, w.y, w.z), most0 = Math.max(w0.length(), MOST_SPIN);
    if (spin > most0) this.body.setAngvel({ x: w.x * most0 / spin, y: w.y * most0 / spin, z: w.z * most0 / spin }, true);
    return true;
  }

  /**
   * A car is as long as many a bump. It rises as the ground does from its tail to its nose, not as fast as the steepest
   * stone under one wheel would throw it: the rest goes into dampers, tyres and loose earth. While a wheel still touches.
   * With only the tail still on the edge the nose drops a little; the rear springs must not kick the car over it.
   */
  private hold(dt: number): void {
    const v = this.body.linvel(), flat = Math.hypot(v.x, v.z), [fl, fr, rl, rr] = this.wheels;
    if (!fl.inContact && !fr.inContact && (rl.inContact || rr.inContact) && this.forwardSpeed > 3) {
      const w = this.body.angvel(), dive = -(w.x * this.right.x + w.y * this.right.y + w.z * this.right.z) - MOST_DIVE;
      if (dive > 0) { const q = Math.min(dive, KICK_OFF * dt); this.body.setAngvel({ x: w.x + this.right.x * q, y: w.y + this.right.y * q, z: w.z + this.right.z * q }, true); }
    }
    if (v.y < SPRING_OFF || flat < 3) return;
    const p = this.body.translation(), x = v.x / flat * SPAN, z = v.z / flat * SPAN, ahead = this.groundAt(p.x + x, p.y, p.z + z), behind = this.groundAt(p.x - x, p.y, p.z - z);
    if (ahead === null || behind === null) return;
    const off = v.y - flat * (ahead - behind) / (2 * SPAN) - SPRING_OFF;
    if (off > 0) this.body.setLinvel({ x: v.x, y: v.y - Math.min(off, HOLD * dt), z: v.z }, true);
  }

  private groundAt(x: number, y: number, z: number): number | null {
    const hit = this.world.castRay(new this.rapier.Ray({ x, y: y + 2.5, z }, { x: 0, y: -1, z: 0 }), 7, true, undefined, NO_CARS, undefined, this.body);
    return hit ? y + 2.5 - hit.timeOfImpact : null;
  }

  damageSteerPull = 0;
  damageTorqueScale = 1;

  /**
   * Chaos' pedal path (UChaosVehicleMovementComponent): each input moves toward its target at a
   * rise / fall rate (throttle and brake 6 / 10 per s, the handbrake 30 as RallyCar sets it), and
   * the engine gets the throttle *squared* (UChaosWheeledVehicleSimulation::ApplyInput). Partial
   * throttle (0.3 in a slide) is therefore ~0.1 of the torque, which is what costs UE's cars their
   * speed in a slide; the brake stays linear.
   */
  throttleInput = 0;
  brakeInput = 0;
  handbrakeInput = 0;

  private updatePedals(dt: number, throttle: number, brake: number, handbrake: boolean): void {
    const rate = (cur: number, target: number, rise: number, fall: number) => {
      const d = target - cur;
      const rising = (d > 0) === (cur > 0) || (d !== 0 && cur === 0);
      const max = dt * (rising ? rise : fall);
      return cur + clamp(d, -max, max);
    };
    this.throttleInput = rate(this.throttleInput, clamp(throttle, 0, 1), PEDAL_RISE, PEDAL_FALL);
    this.brakeInput = rate(this.brakeInput, clamp(brake, 0, 1), PEDAL_RISE, PEDAL_FALL);
    this.handbrakeInput = rate(this.handbrakeInput, handbrake ? 1 : 0, HANDBRAKE_RATE, HANDBRAKE_RATE);
  }

  /** Brake held at a standstill means reverse in auto mode, after a short hold (UE Tick). */
  private standstillBrake(dt: number): { throttle: number; brake: number; handbrake: boolean } {
    const In = this.input;
    let throttle = In.throttle * this.tcScale; // traction control (1 unless the arcade layer cuts it)
    let brake = In.brake;
    let handbrake = In.handbrake;
    if (this.transmission === 'auto') {
      if (In.brake > 0 && In.throttle <= 0 && this.gear >= 0 && Math.abs(this.forwardSpeedKmh) < this.a.reverse_hold_kmh) {
        this.standstillBrakeTime += dt;
        if (this.standstillBrakeTime < this.a.reverse_delay_s) {
          brake = 0;
          handbrake = true;
        } else if (this.gear > 0) {
          this.gear = -1; // Chaos auto reverse
          this.shiftTimer = 0;
        }
      } else {
        this.standstillBrakeTime = 0;
      }
      // in reverse the pedals swap (Chaos bReverseAsBrake / bThrottleAsBrake)
      if (this.gear < 0) {
        if (In.throttle > 0 && this.forwardSpeedKmh > -this.a.reverse_hold_kmh) {
          this.gear = 1;
        } else {
          const b = brake;
          brake = throttle;
          throttle = b;
        }
      }
    } else if (this.gear < 0) {
      // in manual reverse, brake/throttle still map cleanly for driving backwards
      const b = brake;
      brake = throttle;
      throttle = b;
    }
    return { throttle, brake, handbrake };
  }

  private drivenOmega(): number {
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 4; i++) {
      if (this.defs[i].driven) {
        sum += this.wheels[i].omega;
        n++;
      }
    }
    return n ? sum / n : 0;
  }

  gearRatio(g = this.gear): number {
    return g > 0 ? this.t.gearRatios[g - 1] : g < 0 ? -this.t.reverseRatio : 0;
  }

  shiftUp(): boolean {
    if (this.gear < 0) {
      this.gear = 1;
      this.shiftTimer = this.t.shiftTime;
      this.sinceShift = 0;
      return true;
    }
    if (this.gear < this.t.gearRatios.length) {
      this.gear++;
      this.shiftTimer = this.t.shiftTime;
      this.sinceShift = 0;
      return true;
    }
    return false;
  }

  shiftDown(): boolean {
    // the gearbox refuses what would tear the engine apart
    const roadRpm = Math.abs(this.forwardSpeed) / this.t.wheelRadius * 60 / (2 * Math.PI) * this.t.gearRatios[this.gear - 2] * this.t.finalDrive;
    if (this.gear > 1 && roadRpm > this.t.maxRpm * OVERREV) return false;
    if (this.gear > 1) {
      this.gear--;
      this.shiftTimer = this.t.shiftTime;
      this.sinceShift = 0;
      return true;
    }
    if (this.gear === 1 && Math.abs(this.forwardSpeedKmh) < 20) {
      this.gear = -1;
      this.shiftTimer = this.t.shiftTime;
      this.sinceShift = 0;
      return true;
    }
    return false;
  }

  private updateGearbox(dt: number, brake: number): void {
    const t = this.t;
    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    const ratio = this.gearRatio();
    const wheelRpm = (Math.abs(this.drivenOmega()) * 60) / (2 * Math.PI);
    const roadRpmCur = ((Math.abs(this.forwardSpeed) / t.wheelRadius) * 60 / (2 * Math.PI)) * Math.abs(ratio) * t.finalDrive;
    const rawWheelRpm = wheelRpm * Math.abs(ratio) * t.finalDrive;
    const digging = 1 - ramp(this.speedKmh, SPIN_FULL, SPIN_NONE);
    // Blend wheel RPM with road RPM while grounded so moderate wheelspin sounds lively without falsely pinning the limiter
    const effectiveRpm = this.wheelsInContact >= 2 && this.gear > 0 && Math.abs(this.forwardSpeed) > 1
      ? lerp(roadRpmCur, Math.min(rawWheelRpm, roadRpmCur * 1.18 + 350 + 3000 * digging), 0.35 + .5 * digging)
      : rawWheelRpm;
    this.rpm = Math.max(t.idleRpm, effectiveRpm);
    // shift on road speed, not on the driven wheels: wheelspin must not upshift out of a slide
    // (UE core-13), and a downshift must not land above the upshift point (no hunting)
    this.sinceShift += dt;
    this.foot += (this.input.throttle - this.foot) * (1 - Math.exp(-dt / (this.input.throttle > this.foot ? .2 : 1.6)));
    const up = lerp(t.shiftCruiseRpmNorm, t.shiftUpRpmNorm, this.foot);
    if (this.transmission !== 'auto') return;
    if (this.gear > 0 && this.shiftTimer === 0 && this.wheelsInContact >= 2) {
      const roadRpm = (g: number) => ((Math.abs(this.forwardSpeed) / t.wheelRadius) * 60 / (2 * Math.PI)) * t.gearRatios[g - 1] * t.finalDrive;
      const norm = roadRpm(this.gear) / t.maxRpm;
      const rpmNorm = this.rpm / t.maxRpm;
      const wantsUp = norm > up || (rpmNorm > 0.96 && norm > 0.78);
      if (wantsUp && brake < .2 && this.gear < t.gearRatios.length) {
        this.gear++;
        this.shiftTimer = t.shiftTime;
        this.sinceShift = 0;
      } else if (norm < t.shiftDownRpmNorm && this.gear > 1 && this.sinceShift > 0.5
        && roadRpm(this.gear - 1) / t.maxRpm < up * 0.95) {
        this.gear--;
        this.shiftTimer = t.shiftTime;
        this.sinceShift = 0;
      }
    }
  }

  private updateTurbo(dt: number): void {
    const t = this.t;
    let torque = t.maxTorqueNm;
    if (t.turbo.enabled) {
      const target = this.input.throttle > 0.5 && this.rpm / t.maxRpm > t.turbo.min_rpm_norm ? 1 : 0;
      const tau = target > this.turboBoost ? t.turbo.lag_s : t.turbo.lag_s * 0.4;
      this.turboBoost += (target - this.turboBoost) * (1 - Math.exp(-dt / Math.max(0.01, tau)));
      torque = t.maxTorqueNm * (1 - t.turbo.share + t.turbo.share * this.turboBoost);
    }
    this.appliedMaxTorque = torque * this.damageTorqueScale;
  }

  /** Engine torque at the crank for this throttle (N m; < 0 = engine braking handled separately). */
  engineTorque(throttle: number): number {
    const t = this.t;
    if (this.shiftTimer > 0 || this.gear === 0 || throttle <= 0) return 0;
    if (this.rpm >= t.maxRpm) return 0; // limiter
    // Exaggerated rally acceleration punch in low/mid gears (important out of hairpins & up to crests)
    const accelPunch = this.gear === 1 ? 1.24 : this.gear === 2 ? 1.20 : this.gear === 3 ? 1.12 : 1.05;
    // strong away from rest, flatter from the middle of the speed range on
    const pull = lerp(1, this.a.pull_high_speed_scale, clamp((this.speedKmh - this.a.pull_fade_start_kmh) / (this.a.pull_fade_full_kmh - this.a.pull_fade_start_kmh), 0, 1));
    return throttle * torqueShare(t, this.rpm / t.maxRpm) * this.appliedMaxTorque * accelPunch * pull;
  }

  /** Friction coefficient for wheel i on its surface, before the arcade multipliers. */
  surfaceGrip(i: number): number {
    const w = this.wheels[i];
    const s = this.t.surfaces[w.surface];
    // weather grip for the surface, blended to the ice grip on an ice patch (UE UpdateWheelFriction)
    const wg = this.weatherGrip[w.surface] ?? 1;
    const ice = this.iceWeight[i];
    return SURFACE_FRICTION[w.surface] * this.defs[i].axle.friction * (s?.grip_scale ?? 1)
      * (ice > 0 ? wg + (this.iceGrip - wg) * ice : wg) * TYRE.gripScale
      * (this.wet > 0 ? wetGrip(w.surface, w.soilEarth, this.wet) * (i < 2 ? 1 : 1 - (1 - WET.tail) * this.wet) : 1)
      * (w.deep > 0 ? (1 - WET.slush * Math.min(1, w.deep / .03)) * (1 - WET.float * w.afloat) : 1);
  }

  private fx = new Vector3();
  private fwdW = new Vector3();
  private rightW = new Vector3();
  private centre = new Vector3();
  private pv = new Vector3();

  /** throttle: what the engine gets (Chaos: the rate-limited input squared); brake, handbrake: 0..1. */
  private applyWheelForces(dt: number, throttle: number, brake: number, handbrake: number): void {
    const stick = computeStick(this.t.massKg, this.velocity.length()) / 4 * Math.max(.35, this.wheelsInContact / 4);
    const t = this.t;
    const body = this.body;
    body.resetForces(true);
    body.resetTorques(true);
    const R = t.wheelRadius;
    const ratio = this.gearRatio();
    const crank = this.engineTorque(throttle);
    // The spin readout's engine: Chaos' wheels roll at the ground speed, so its engine turns at
    // road speed (plus a little slip) and never reaches the limiter through wheelspin. Ours reads
    // the spinning wheels, which hit the limiter and cut the drive a real slide is made of.
    const roadRpm = ((Math.abs(this.forwardSpeed) / t.wheelRadius) * 60 / (2 * Math.PI)) * Math.abs(ratio) * t.finalDrive;
    const crankRoad = this.shiftTimer > 0 || this.gear === 0 || throttle <= 0 || roadRpm >= t.maxRpm ? 0
      : throttle * torqueShare(t, Math.max(t.idleRpm, roadRpm) / t.maxRpm) * this.appliedMaxTorque;
    const reflected = TYRE.engineInertia * (ratio * t.finalDrive) ** 2;
    // Chaos: engine braking whenever the throttle reaching the engine is zero
    const engineBraking = throttle < 1e-6 && this.gear !== 0 && this.shiftTimer === 0;
    const steerRad = this.wheelAngleDeg * DEG;
    const cs = Math.cos(steerRad), sn = Math.sin(steerRad);

    // Dynamic longitudinal & lateral weight transfer loads per wheel
    const cgHeightM = clamp(t.height * 0.42 + t.comOffsetCm[2] / 100, 0.34, 0.72);
    this.dynLoads = computeDynamicWheelLoads({
      massKg: t.massKg,
      accelFwd: this.accelFwd,
      accelLat: this.accelLat,
      wheelbaseM: t.wheelbase,
      trackFrontM: t.trackFront,
      trackRearM: t.trackRear,
      cgHeightM,
      staticLoads: [this.defs[0].staticLoad, this.defs[1].staticLoad, this.defs[2].staticLoad, this.defs[3].staticLoad],
    });

    // Compute per-wheel torque using LSD (power/coast locking) + AWD center bias coupling
    const totalWheelDriveT = crank * ratio * t.finalDrive * t.efficiency * (this.clutchKickTimer > 0 ? 1.42 : 1);
    const totalWheelAskedT = crankRoad * ratio * t.finalDrive * t.efficiency;
    const isAccel = throttle > 0.05 && this.gear > 0;
    const wheelDrive: [number, number, number, number] = [0, 0, 0, 0];
    const wheelAsked: [number, number, number, number] = [0, 0, 0, 0];

    if (t.drivetrain === 'FWD') {
      const [fl, fr] = applyLsDiff(totalWheelDriveT, this.wheels[0].omega, this.wheels[1].omega, this.wheels[0].inContact, this.wheels[1].inContact, isAccel, t.lsd);
      const [afl, afr] = applyLsDiff(totalWheelAskedT, this.wheels[0].omega, this.wheels[1].omega, this.wheels[0].inContact, this.wheels[1].inContact, isAccel, t.lsd);
      wheelDrive[0] = fl; wheelDrive[1] = fr;
      wheelAsked[0] = afl; wheelAsked[1] = afr;
    } else if (t.drivetrain === 'RWD') {
      const [rl, rr] = applyLsDiff(totalWheelDriveT, this.wheels[2].omega, this.wheels[3].omega, this.wheels[2].inContact, this.wheels[3].inContact, isAccel, t.lsd);
      const [arl, arr] = applyLsDiff(totalWheelAskedT, this.wheels[2].omega, this.wheels[3].omega, this.wheels[2].inContact, this.wheels[3].inContact, isAccel, t.lsd);
      wheelDrive[2] = rl; wheelDrive[3] = rr;
      wheelAsked[2] = arl; wheelAsked[3] = arr;
    } else {
      // AWD: rear-biased rally split (e.g. 40% front / 60% rear) with center LSD coupling
      const frontOm = (this.wheels[0].omega + this.wheels[1].omega) * 0.5;
      const rearOm = (this.wheels[2].omega + this.wheels[3].omega) * 0.5;
      const baseRear = clamp(t.frontRearSplit + (this.clutchKickTimer > 0 ? 0.12 : 0), 0.35, 0.85);
      const centerShift = clamp((frontOm - rearOm) / 14, -1, 1) * 0.12 * (isAccel ? 0.7 : 0.4);
      const rearShare = clamp(baseRear + centerShift, 0.35, 0.85);
      const frontT = totalWheelDriveT * (1 - rearShare);
      const rearT = totalWheelDriveT * rearShare;
      const [fl, fr] = applyLsDiff(frontT, this.wheels[0].omega, this.wheels[1].omega, this.wheels[0].inContact, this.wheels[1].inContact, isAccel, t.lsd);
      const [rl, rr] = applyLsDiff(rearT, this.wheels[2].omega, this.wheels[3].omega, this.wheels[2].inContact, this.wheels[3].inContact, isAccel, t.lsd);
      wheelDrive[0] = fl; wheelDrive[1] = fr; wheelDrive[2] = rl; wheelDrive[3] = rr;

      const [afl, afr] = applyLsDiff(totalWheelAskedT * (1 - rearShare), this.wheels[0].omega, this.wheels[1].omega, this.wheels[0].inContact, this.wheels[1].inContact, isAccel, t.lsd);
      const [arl, arr] = applyLsDiff(totalWheelAskedT * rearShare, this.wheels[2].omega, this.wheels[3].omega, this.wheels[2].inContact, this.wheels[3].inContact, isAccel, t.lsd);
      wheelAsked[0] = afl; wheelAsked[1] = afr; wheelAsked[2] = arl; wheelAsked[3] = arr;
    }

    for (let i = 0; i < 4; i++) {
      const d = this.defs[i];
      const w = this.wheels[i];
      const inertia = TYRE.wheelInertia + (d.driven ? reflected * d.driveShare : 0);
      // torques on the wheel (LSD-distributed)
      let driveT = d.driven ? wheelDrive[i] : 0;
      const driveAsked = d.driven ? wheelAsked[i] : 0;
      // Soft rev limiter per driven wheel (prevents harsh cut/spin oscillation in 1st & 2nd gear)
      if (driveT !== 0) {
        const wRpm = (Math.abs(w.omega) * Math.abs(ratio) * t.finalDrive * 60) / (2 * Math.PI);
        if (wRpm >= t.maxRpm) driveT = 0;
        else if (wRpm > t.maxRpm * 0.94) driveT *= clamp((t.maxRpm - wRpm) / (t.maxRpm * 0.06), 0, 1);
      }
      // left foot on the brake, right foot on the power: the driven fronts keep pulling, the rears steady the car
      let brakeT = brake * d.axle.brake_torque * (d.front && d.driven && this.gear > 0 ? 1 - this.a.left_foot_share * throttle : 1);
      if (engineBraking && d.driven) brakeT += t.engineBrake * this.rpm;
      // Chaos ApplyInput: the handbrake replaces the wheel's brake torque while it is held
      if (handbrake > 0 && !d.front && d.axle.handbrake_torque > 0) brakeT = handbrake * d.axle.handbrake_torque;
      if (w.inContact) brakeT += TYRE.rollingResistance * (1 + w.soilDrag) * w.load * R;
      // sliding sideways, a tyre pushes forest floor ahead of it, but rides on the stones of dry gravel
      const slide = w.soilEarth < 0 ? 1 : 1 + lerp(-TYRE.float, TYRE.plough, w.soilEarth) * clamp((Math.abs(w.latSlipCms) - 150) / 450, 0, 1);

      if (!w.inContact) {
        // free wheel: drive and brakes only
        let om = w.omega + (dt * driveT) / inertia;
        const db = (dt * brakeT) / inertia;
        om = Math.abs(om) <= db ? 0 : om - Math.sign(om) * db;
        w.omega = om;
        w.lean = w.latSlipCms = w.longSlipCms = w.spinCms = w.slipAngleDeg = w.groundSpeedCms = 0;
        w.angle += w.omega * dt;
        continue;
      }

      // contact frame: the wheel's heading projected on the ground
      const n = w.normal;
      const fwdLocal = d.front ? this.tmp.set(cs, 0, sn) : this.tmp.set(1, 0, 0);
      this.fwdW.copy(fwdLocal).applyQuaternion(this.quaternion);
      this.fwdW.addScaledVector(n, -this.fwdW.dot(n)).normalize();
      this.rightW.copy(this.fwdW).cross(n).normalize();
      this.centre.copy(w.contactPoint).addScaledVector(n, R);
      const v = this.pointVelocity(this.centre, this.pv);
      const vLong = v.dot(this.fwdW);
      const vLat = v.dot(this.rightW);

      const arcadeGrip = this.arcade ? this.arcade.wheelGrip(this, i) : 1;
      w.arcadeGrip = arcadeGrip;
      const tireProf = SURFACE_TIRE_PROFILE[w.surface] ?? SURFACE_TIRE_PROFILE.gravel;
      const muBase = this.surfaceGrip(i) * w.soilGrip;
      const boostGrip = this.compressionBoostTimer > 0 ? 1.25 : 1;
      const knack = (key: keyof Knack) => knackOf(t.grounds, key, w.surface, w.soilEarth, w.soilLoose, this.wet);
      const muLat = muBase * knack('grip') * arcadeGrip * tireProf.latMult * boostGrip;
      // driven wheels bite harder while pulling away
      // (not against the handbrake: there they only scrabble)
      const launch = driveT > 0 ? lerp(lerp(this.a.launch_grip, 1, handbrake), 1, clamp(this.speedKmh / this.a.launch_fade_kmh, 0, 1)) : 1;
      const muLong = muBase * knack(driveT !== 0 && brakeT < Math.abs(driveT) ? 'drive' : 'brake') * tireProf.longMult * boostGrip * launch;
      // Blend dynamic suspension compression load with explicit accel/cornering weight transfer + load sensitivity
      const blendedLoad = (w.load + stick) * 0.65 + this.dynLoads[i] * 0.35;
      const fz = applyLoadSensitivity(lerp(d.staticLoad, blendedLoad, d.axle.wheel_load_ratio), d.staticLoad);
      const fMax = muLat * slide * Math.max(0, fz);
      const fMaxLong = muLong * slide * Math.max(0, fz) * TYRE.longPeak;

      // longitudinal: semi-implicit wheel spin against a linear tyre, then the combined-slip limit
      const vRef = Math.max(Math.abs(vLong), TYRE.slipRefSpeed);
      // Chaos' wheelspin readout, from the drive before any traction control
      const excessT = brakeT > Math.abs(driveAsked) ? 0 : Math.abs(driveAsked) - fMaxLong * R;
      w.spinCms = excessT > 0
        ? Math.min(CHAOS_MAX_SPIN, (excessT / (0.5 * CHAOS_WHEEL_MASS * R * R)) * CHAOS_DT) * R * 100 : 0;
      // Per-wheel traction control: clamp torque cleanly near peak longitudinal slip to avoid runaway wheelspin
      if (d.axle.traction_control && driveT !== 0) {
        const kappa = Math.max(0, w.longSlipCms / 100) / vRef;
        const digs = (w.soilEarth < 0 ? SPIN[w.surface] : lerp(SPIN.gravel, SPIN_FOREST, w.soilEarth)) * (1 - ramp(this.speedKmh, SPIN_FULL, SPIN_NONE)) * (1 + handbrake) * (1 + WET.spin * this.wet);
        const k0 = TYRE.wheelTcSlip + digs / vRef;
        const excess = (TYRE.wheelTcMargin + .12 * digs) * clamp(1 - (kappa - k0) / (k0 * 0.8), -0.35, 1);
        const cap = fMaxLong * R * Math.max(0.65, 1 + excess);
        if (Math.abs(driveT) > cap) driveT = Math.sign(driveT) * cap;
      }
      const cLong = fMaxLong / (TYRE.slipRatioPeak * vRef); // N per m/s of slip
      // fx === null: linear tyre, solved implicitly; else the saturated tyre force, held constant.
      // The brake (Coulomb) opposes the way the wheel would turn without it; if it would carry the
      // wheel through zero, it holds the wheel instead.
      const solve = (om0: number, fx: number | null): number => {
        const step = (brakeTorque: number) => fx === null
          ? (om0 + (dt * (driveT - brakeTorque)) / inertia + (dt * cLong * vLong * R) / inertia) / (1 + (dt * cLong * R * R) / inertia)
          : om0 + (dt * (driveT - brakeTorque - fx * R)) / inertia;
        const free = step(0);
        if (brakeT <= 0) return free;
        const sgn = Math.sign(free);
        if (sgn === 0) return 0;
        const braked = step(sgn * brakeT);
        return braked * sgn <= 0 ? 0 : braked;
      };
      let om = solve(w.omega, null);
      // combined slip
      const alphaPeak = (d.axle.slip_peak_deg ?? TYRE.slipAnglePeakDeg) * (400 / Math.max(50, d.axle.cornering_stiffness)) ** TYRE.corneringExponent * feelOf('peak', w.surface, w.soilEarth);
      const slipAngle = Math.atan2(vLat, Math.max(Math.abs(vLong), TYRE.slipAngleRefSpeed));
      w.lean += (Math.tan(slipAngle) - w.lean) * (1 - Math.exp(-dt * Math.max(4, Math.abs(vLong)) / feelOf('late', w.surface, w.soilEarth)));
      // How hard the drive or the brake asks the tyre to push, relative to its longitudinal peak.
      // Chaos clips the force the wheel *asks for* to the grip, so a spinning or locked wheel keeps
      // a share of side grip; past the peak, the longitudinal slip that sets the force direction is
      // capped at this demand.
      const demand = Math.max(1, (Math.abs(driveT) + brakeT) / R / Math.max(1, fMaxLong));
      const forces = (omega: number) => {
        let sx = (omega * R - vLong) / vRef / TYRE.slipRatioPeak;
        if (Math.abs(sx) > demand) sx = Math.sign(sx) * demand;
        const sy = w.lean / Math.tan(alphaPeak * DEG);
        const s = Math.hypot(sx, sy);
        if (s < 1e-6) return { fx: 0, fy: 0, s };
        // Pacejka Magic Formula combined-slip curve (peaks smoothly before breakaway, progressive slide per surface)
        const gripCurve = pacejkaGrip(s, w.surface);
        const fLong = gripCurve;
        const fLat = s <= 1 ? gripCurve : lerp(gripCurve, gripCurve * d.axle.side_slip, clamp((s - 1) / 1.4, 0, 1));
        return { fx: (fMaxLong * fLong * sx) / s, fy: (-fMax * fLat * sy) / s, s };
      };
      let F = forces(om);
      if (F.s > 1) {
        // saturated: spin the wheel against the force the tyre can actually give
        om = solve(w.omega, F.fx);
        F = forces(om);
      }
      // low-speed: never push past stopping the patch this step
      const corner = d.staticLoad / G;
      const latCap = (corner * Math.abs(vLat)) / dt;
      if (Math.abs(F.fy) > latCap) F.fy = Math.sign(F.fy) * latCap;
      w.omega = om;
      w.angle += om * dt;

      // readouts for the arcade layers, FX and audio (UE cm/s)
      w.slipAngleDeg = slipAngle / DEG;
      w.latSlipCms = vLat * 100;
      w.longSlipCms = (Math.abs(om) * R - Math.abs(vLong)) * 100;
      w.groundSpeedCms = v.length() * 100;

      // forces at the wheel centre (UE bLegacyWheelFrictionPosition: steadier than at the patch)
      this.fx.copy(this.up).multiplyScalar(w.load)
        .addScaledVector(this.fwdW, F.fx)
        .addScaledVector(this.rightW, F.fy);
      // The ground pushes square to itself. A wheel that runs into a rise is held back by it: without that the springs
      // would lift the car for nothing, and every bank would be a catapult. Across, ruts have their own rule (rutX).
      // What the tyre itself heaps up in soft soil is in its drag already.
      const steep = Math.max(.5, n.dot(this.up)), rise = clamp(n.dot(this.forward) / steep, -1, 1), back = w.soilEarth < 0 ? rise : Math.sign(rise) * Math.max(0, Math.abs(rise) - OWN_HEAP), aside = w.soilEarth < 0 ? clamp(n.dot(this.right) / steep, -1, 1) : 0;
      this.fx.addScaledVector(this.forward, w.load * back).addScaledVector(this.right, w.load * aside);
      this.fx.x += w.rutX * w.load;
      this.fx.z += w.rutZ * w.load;
      // parting the water holds back this wheel alone: a puddle on one side pulls the car round to it
      if (w.deep > 0) {
        const fast = Math.hypot(v.x, v.z);
        if (fast > .1) { const held = waterDrag(w.deep, fast, w.load) / fast; this.fx.x -= v.x * held; this.fx.z -= v.z * held; }
      }
      this.soil?.work(i, w, this.fwdW, w.load / d.staticLoad, dt);
      body.addForceAtPoint(this.fx, this.centre, true);
    }
  }

  /** On its side or its roof the car lies on the road that is seen. */
  private lie(soil: SoilContact): void {
    const { corners, corner, above } = this, weight = this.t.massKg * G, at = this.position, q = this.quaternion;
    const spring = weight / 4 / LYING.rest, damper = .9 * Math.sqrt(spring * this.t.massKg / 4);
    for (let i = 0; i < corners.length; i += 3) {
      corner.set(corners[i], corners[i + 1], corners[i + 2]).applyQuaternion(q).add(at);
      above.copy(corner).y += LYING.feel;
      const hit = soil.contact(above, DOWN, LYING.feel);
      if (!hit) continue;
      const v = this.pointVelocity(corner, this.pv), push = clamp(spring * (LYING.feel - hit.distance) - damper * v.y, 0, weight * LYING.most);
      const slip = Math.hypot(v.x, v.z), hold = -Math.min(LYING.friction * push / Math.max(slip, .01), damper);
      this.body.addForceAtPoint(this.fx.set(v.x * hold, push, v.z * hold), corner, true);
    }
  }

  private applyAero(): void {
    const t = this.t;
    const v = this.velocity;
    const speed = v.length();
    if (speed < 0.1) return;
    const area = (t.frontalWidthCm / 100) * (t.frontalHeightCm / 100);
    const q = 0.5 * AIR_DENSITY * speed * speed * area;
    this.fx.copy(v).multiplyScalar((-q * t.dragCoefficient) / speed);
    this.body.addForce(this.fx, true);
    if (this.wheelsInContact > 0) {
      // the help with the grip (see computeStick) never loads the springs; only wheels hanging over a crest pull the car after the road
      let hang = 0;
      for (const w of this.wheels) if (w.inContact) hang += clamp(-w.compression / TYRE.hangDrop, 0, 1) / 4;
      this.fx.copy(this.up).multiplyScalar(-(q * t.downforceCoefficient + computeStick(t.massKg, speed) * hang * TYRE.hangPull));
      this.body.addForce(this.fx, true);
    }
  }

  /** UE AddTorqueInDegrees(..., bAccelChange): a yaw acceleration (deg/s^2, + = right) about the car's up. */
  addYawAccel(degPerS2: number, dt: number): void {
    const av = this.body.angvel();
    const d = -degPerS2 * DEG * dt;
    this.body.setAngvel({ x: av.x + this.up.x * d, y: av.y + this.up.y * d, z: av.z + this.up.z * d }, true);
  }

  /** An angular acceleration (rad/s^2) about a world axis, applied as a velocity change. */
  addAngularAccel(axis: Vector3, radPerS2: number, dt: number): void {
    const av = this.body.angvel();
    const d = radPerS2 * dt;
    this.body.setAngvel({ x: av.x + axis.x * d, y: av.y + axis.y * d, z: av.z + axis.z * d }, true);
  }

  /** A linear acceleration (m/s^2) as a velocity change. */
  addAccel(a: Vector3, dt: number): void {
    const lv = this.body.linvel();
    this.body.setLinvel({ x: lv.x + a.x * dt, y: lv.y + a.y * dt, z: lv.z + a.z * dt }, true);
  }

  /** Drive share of the rears vs their grip at this throttle (UE EstimateRearDriveShare); 0 = can't tell. */
  estimateRearDriveShare(throttle: number): number {
    const t = this.t;
    if (this.gear <= 0 || t.drivetrain === 'FWD') return 0;
    const share = torqueShare(t, clamp(this.rpm / t.maxRpm, 0, 1));
    const rearShare = t.drivetrain === 'AWD' ? clamp(t.frontRearSplit, 0, 1) : 1;
    const wheelT = share * this.appliedMaxTorque * throttle * t.gearRatios[this.gear - 1] * t.finalDrive * t.efficiency * rearShare * 0.5;
    const driveN = wheelT / Math.max(0.05, t.wheelRadius);
    let grip = 0;
    let n = 0;
    for (let i = 2; i < 4; i++) {
      const w = this.wheels[i];
      if (w.inContact) {
        // UE: spring force x the physical material's friction x the wheel's friction multiplier
        // (no TYRE.gripScale: the traction-control shares in cars_tuning.json are in those units)
        grip += (w.load * TYRE.tcLoadScale * this.surfaceGrip(i) * w.arcadeGrip) / TYRE.gripScale;
        n++;
      }
    }
    return n > 0 && grip > 1 ? driveN / (grip / n) : 0;
  }
}
