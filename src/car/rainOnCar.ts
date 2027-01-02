// Lets the rain on the windows (rainDrops.ts) feel what the car does, and shows it.
import * as THREE from 'three/webgpu';
import type { Vehicle } from '../sim/vehicle';
import { weather } from '../world/weather';
import type { CarModel } from './carModel';
import { PANES } from './glazing';
import { MOST } from './rainDrops';
import { rainU } from './rainGlass';

/** Drops that are followed one by one. */
const ROOM: Record<string, number> = { high: MOST, medium: 800, low: 480, minimal: 260 };
/** A door this far open (rad) has taken its window along. */
const AJAR = .03;

export class RainOnCar {
  private readonly down = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly away = PANES.map(() => false);
  private readonly drive = { rain: 0, speed: 0, pull: [0, -9.8, 0] as [number, number, number], swing: 0 };

  constructor(private readonly rain: NonNullable<CarModel['rain']>, private readonly glazing: CarModel['glazing'], private readonly panels: CarModel['panels']) {}

  setQuality(name: string): void { this.rain.drops.room = ROOM[name] ?? MOST; }
  clear(): void { this.rain.drops.clear(); }

  update(dt: number, car: Vehicle, rot: THREE.Quaternion, swing: number, inside: boolean): void {
    const { drops, cards } = this.rain, { drive, down } = this;
    drive.rain = weather.air.rain;
    drive.swing = swing;
    if (!drive.rain && !drops.any) { drops.step(dt, drive); if (rainU.on.value) cards.show(drops, inside); return; }
    drive.speed = Math.max(0, car.forwardSpeed);
    down.set(0, -9.8, 0).applyQuaternion(this.turn.copy(rot).invert());
    const held = car.wheelsInContact / 4, lim = (v: number) => Math.max(-14, Math.min(14, v));
    drive.pull[0] = down.x - lim(car.accelFwd * held);
    drive.pull[1] = down.y;
    drive.pull[2] = down.z - lim((car.forwardSpeed * car.yawRateDeg * (Math.PI / 180) + car.accelLat) * held);
    const h = this.panels?.hinges.all, { away } = this, open = (n: 'doorLeft' | 'doorRight' | 'hatch') => !!h && (h[n].torn || h[n].angle > AJAR);
    PANES.forEach((p, k) => { away[k] = !!this.glazing?.missing(p); });
    away[1] ||= open('hatch');
    away[2] ||= open('doorLeft');
    away[3] ||= open('doorRight');
    drops.missing(away);
    drops.step(dt, drive);
    cards.show(drops, inside);
  }
}
