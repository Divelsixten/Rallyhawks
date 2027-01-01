// What rain does to the ground under the tyres, and what standing water does to a wheel that runs into it. Only numbers;
// vehicle.ts asks for them while the ground is wet or a wheel stands in a puddle, and never in dry weather.
import type { ArcadeTuning, Surface } from './tuning';

/** The one place to tune how the rain drives. */
export const WET = {
  /** Grip left on soaked ground; what is not named here does not care. `mud`: on top of that on bare forest floor. */
  grip: { tarmac: .74, rock: .77, gravel: .9, dirt: .8, grass: .75 } as Partial<Record<Surface, number>>, mud: .82,
  /** The rear tyres run in the slush the front ones leave: the tail is a little looser still. */
  tail: .93,
  /** Extra rolling resistance (1 = doubled) on soaked ground, and on forest floor. */
  drag: { tarmac: .4, rock: .4, gravel: 1.5, dirt: 3, grass: 2.2 } as Partial<Record<Surface, number>>, mudDrag: 5,
  /** How much faster the driven wheels may dig when the car pulls away. */
  spin: .7,
  /** How much deeper wheels press into soaked soil, and how much more of it they tear up. */
  press: .6, dig: .7,
  /** The help of the arcade layers: slides begin sooner and last longer, but are easier to catch. */
  arcade: { slide_bite: .78, countersteer_gain: 1.2, stability_yaw_damping: 1.25, lift_rear_grip: .9, lift_yaw_accel: 1.1, launch_grip: .9 } as Partial<Record<keyof ArcadeTuning, number>>,
  /** A wheel's face in the water (m wide, with drag), and the most of its load that the water may hold it back with. */
  face: .11, most: .55,
  /** Grip lost to the slush at the bottom of a puddle. */
  slush: .16,
  /** Aquaplaning: from and up to this speed (m/s) and depth (m); most of the grip it takes; how soon the tread breaks through (s), and what is left of it then. */
  floatFrom: 15, floatFull: 31, filmFrom: .012, filmFull: .045, float: .5, through: .55, rest: .35,
  /** How far uneven water tugs at the steering per metre of depth (1 = as far as the deepest rut). */
  tug: 9,
};

const sat = (x: number): number => Math.min(Math.max(x, 0), 1);

/** Grip left. `earth`: 1 = damp forest floor, otherwise 0 or less (SoilHit). */
export const wetGrip = (on: Surface, earth: number, wet: number): number =>
  (1 - wet * (1 - (WET.grip[on] ?? 1))) * (1 - wet * sat(earth) * (1 - WET.mud));

/** Rolling resistance on top of the dry one (1 = doubled). */
export const wetDrag = (on: Surface, earth: number, wet: number): number => {
  const plain = WET.drag[on] ?? 0;
  return wet * (plain + sat(earth) * Math.max(0, WET.mudDrag - plain));
};

/** What holds back a wheel that parts water `deep` metres deep (N). Next to nothing at walking pace, so no puddle ever keeps a car. */
export const waterDrag = (deep: number, speed: number, load: number): number =>
  Math.min(500 * WET.face * deep * speed * speed, WET.most * load);

/** How far a tyre swims, 0..1, `since` seconds after it ran into the water: at speed it rides up on it, then the tread cuts through. */
export const afloat = (deep: number, speed: number, since: number): number =>
  sat((speed - WET.floatFrom) / (WET.floatFull - WET.floatFrom)) * sat((deep - WET.filmFrom) / (WET.filmFull - WET.filmFrom))
  * (WET.rest + (1 - WET.rest) * Math.exp(-since / WET.through));
