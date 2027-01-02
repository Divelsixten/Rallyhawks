// Game events: a tiny typed emitter between the simulation / stage flow and what only watches it
// (effects, audio). Emitting never feeds back into the sim: listeners read the payload and nothing
// they do reaches the physics. Positions are three metres (x, y up, z), speeds km/h unless named.
//
//   import { events } from './game/events';
//   const off = events.on('landing', (e) => ...);  off();   // or events.off('landing', fn)
//
// Who emits what (src/game/carEvents.ts unless noted):
//   landing        the car touches down after >= 0.3 s with every wheel off the ground
//   impact         a hit on something that isn't the ground under the wheels (merged over 0.2 s)
//   backfire       an exhaust pop or anti-lag crackle (src/fx/exhaust.ts, the same rules as the original)
//   splash         driving into or through a ford (stages that have one)
//   puddle         a wheel runs into standing water after rain
//   crowdReaction  spectators react (src/world/crowd.ts): cheer, near miss, gasp, groan, applause
//   breakable      the car drove through a bush or knocked over a post (src/world/fences.ts)
//   damage, glass, lamp, repair   what a hit did to the car (src/game/damage.ts)
//   thump          roots and ruts under a wheel, or a change of ground (src/game/groundFeel.ts)
//   countdown, go, finish, penalty   the stage flow (src/game/stageRun.ts)
import type { Vector3 } from 'three';
import type { Surface } from '../sim/tuning';
import type { Hit } from './damage';

export type CrowdReactionKind = 'cheer' | 'nearMiss' | 'gasp' | 'groan' | 'applause';

export type Side = 'front' | 'rear' | 'left' | 'right' | 'roof';
export type Pane = 'windscreen' | 'rear' | 'doorLeft' | 'doorRight' | 'quarterLeft' | 'quarterRight';
export type Panel = 'doorLeft' | 'doorRight' | 'hatch' | 'bonnet';
export type Lamp = 'frontLeft' | 'frontRight' | 'rearLeft' | 'rearRight' | 'extraLeftTop' | 'extraRightTop' | 'extraLeftLow' | 'extraRightLow' | 'fogLeft' | 'fogRight';

export interface GameEvents {
  /** Touch-down after a jump. `speed` = car speed (km/h), `fallSpeed` = peak downward speed in the air (m/s),
   * `strength` = fallSpeed / 7 m/s clamped to 0.3..1.5 (the original's landing intensity). */
  landing: { speed: number; airTime: number; fallSpeed: number; strength: number; surface: Surface; pos: Vector3 };
  /** A crash: `speed` = the body's velocity change (km/h), `hard` = speed >= 30 km/h (the original's hard-impact sound). */
  impact: { speed: number; hard: boolean; pos: Vector3; normal: Vector3; /** The same crash seen from the car (damage.ts). */ hit?: Hit;
    /** It has been reported as `damage` already, when it began. */ marked?: boolean; /** More of a crash that has been told a moment ago, and hardly harder: nobody is thrown about twice. */ again?: boolean; /** What was hit. */ by?: Hit['by'] };
  /** Spectators react; `pos` = the crowd group's centre (or the car for a finish with nobody near). */
  crowdReaction: { kind: CrowdReactionKind; pos: Vector3; intensity: number; count: number };
  /** One exhaust pop: `intensity` 0.5..1.2, `antilag` = a turbo car's crackle off throttle (quieter). */
  backfire: { pos: Vector3; intensity: number; antilag: boolean };
  /** Water: `entry` on driving in, then at most every 0.8 s while in it. */
  splash: { pos: Vector3; speed: number; entry: boolean };
  /** Wheel `wheel` (front left, front right, rear left, rear right) ran into a puddle `depth` metres deep at `speed` km/h;
   * `strength` 0..1 = how hard. How deep each wheel stands at any moment: `vehicle.wheels[i].deep`. */
  puddle: { wheel: number; depth: number; speed: number; strength: number; pos: Vector3 };
  /** The car broke a roadside breakable (src/world/fences.ts): `reaction` burst (a bush: leaves scatter) or fly
   * (a post knocked over); `sound`, `volume`, `pitch` = the original's choice for it (fx.json breakables). */
  breakable: { pos: Vector3; mesh: string; category: string; reaction: 'burst' | 'fly'; speed: number; sound: string; volume: number; pitch: number;
    /** Another player's car did it: it is heard, but leaves no mark on mine. */ other?: boolean };
  /** A hit left its mark on the car (src/game/damage.ts). `side` = where, `depth` = how deep the new dent is (m),
   * `scrape` 0..1 = how much paint it cost. `pos` in the world; `at` and `dir` (the way the metal is pushed) in the car's
   * own coordinates at rest: x ahead, y up, z right. */
  damage: { side: Side; kmh: number; depth: number; scrape: number; pos: Vector3; at: Vector3; dir: Vector3 };
  /** A flash of lightning `far` metres away; its thunder takes far / 340 s. */
  lightning: { far: number };
  /** A window took a hit of `force` 0..1: the windscreen cracks and stays, the others burst (`gone`). */
  glass: { pane: Pane; gone: boolean; force: number; pos: Vector3; at: Vector3 };
  /** A mirror of the car broke (src/car/rearMirrors.ts). */
  mirror: { pos: Vector3; at: Vector3 };
  /** A lamp broke. `at`: where in the car's coordinates, force 0..1. */
  lamp: { lamp: Lamp; pos: Vector3; at: Vector3; force: number };
  /** A hinged part: it springs open, slams shut, is bent past its stop, or is torn off. */
  panel: { panel: Panel; what: 'open' | 'slam' | 'bend' | 'tear'; strength: number; pos: Vector3 };
  /** A galloping horse has made a stride. */
  stride: { pos: { x: number; y: number; z: number }; size: number };
  /** The wipers turn round; `wet` 0..1. */
  wiper: { wet: number; turn: 'up' | 'down' };
  washer: Record<string, never>;
  /** A switch on the dashboard. */
  switch: { on: boolean };
  /** The relay of the indicators ticks. */
  relay: { on: boolean };
  horn: { on: boolean };
  /** The car is whole again. */
  repair: Record<string, never>;
  /** The ground knocks against the car; `strength` 0..1. */
  thump: { strength: number; /** The joint between two concrete slabs, or a loose slab that comes down. */ from?: 'joint' | 'slab' };
  // stage flow (src/game/stageRun.ts)
  /** A countdown digit appears (3, 2, 1). */
  countdown: { n: number };
  /** The start: the clock runs. */
  go: Record<string, never>;
  /** Over the finish line (`dnf` false), or the run retired (`dnf` true, `reason` why: terminal damage, left the
   * stage, time cap). Either way the car coasts to a stop and the results follow. */
  finish: { dnf: boolean; time: number; reason: string };
  /** A reset or recover cost `seconds` (+5 s). */
  penalty: { seconds: number; total: number };
}

type Listener<T> = (e: T) => void;

export class Emitter<E> {
  private map = new Map<keyof E, Set<Listener<never>>>();

  on<K extends keyof E>(name: K, fn: Listener<E[K]>): () => void {
    let set = this.map.get(name);
    if (!set) this.map.set(name, (set = new Set()));
    set.add(fn as Listener<never>);
    return () => this.off(name, fn);
  }

  off<K extends keyof E>(name: K, fn: Listener<E[K]>): void {
    this.map.get(name)?.delete(fn as Listener<never>);
  }

  emit<K extends keyof E>(name: K, e: E[K]): void {
    const set = this.map.get(name);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        (fn as Listener<E[K]>)(e);
      } catch (err) {
        // a listener's bug must not stop the game loop (or the other listeners)
        console.error(`event ${String(name)}:`, err);
      }
    }
  }

  /** Listener count (tests). */
  count(name: keyof E): number {
    return this.map.get(name)?.size ?? 0;
  }
}

/** The game's one event bus. */
export const events = new Emitter<GameEvents>();
