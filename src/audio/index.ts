// Minimal car + surface audio for the playground (M toggles mute, unlocks on first key/click).
import * as THREE from 'three/webgpu';
import type { Vehicle } from '../sim/vehicle';
import { publicUrl } from '../data';
import type { MixJson } from './mix';
import { AudioSystem, type AudioManifest } from './system';
import { CarAudio } from './carAudio';
import { makeVoice } from './madeEngine';
import { PacenotesAudio } from './pacenotesAudio';
import { WeatherAudio } from './weatherAudio';

export interface AudioHandle {
  sys: AudioSystem;
  car: CarAudio;
  pacenotes: PacenotesAudio;
}

export async function startPlaygroundAudio(vehicle: Vehicle, carId: string, camera: THREE.Camera, params: URLSearchParams, inside: () => boolean = () => false): Promise<AudioHandle | null> {
  if (params.get('audio') === '0' || !('AudioContext' in window || 'webkitAudioContext' in window)) return null;
  const base = import.meta.env.BASE_URL;
  const get = <T>(f: string) => fetch(publicUrl(`audio/${f}`, base)).then((r) => {
    if (!r.ok) throw new Error(`audio/${f}: HTTP ${r.status}`);
    return r.json() as Promise<T>;
  });
  const [manifest, mix] = await Promise.all([get<AudioManifest>('manifest.json'), get<MixJson>('mix.json')]);
  const sys = new AudioSystem(manifest, mix, base);
  sys.setPaused(true); // until the game says otherwise
  makeVoice(sys, carId); // first in line: the engine is what you wait for
  const car = new CarAudio(sys, vehicle, carId), rain = new WeatherAudio(sys, vehicle), pacenotes = new PacenotesAudio(sys);

  const unlock = () => {
    if (!sys.running) sys.unlock();
  };
  addEventListener('keydown', unlock, true);
  addEventListener('pointerdown', unlock, true);
  addEventListener('keydown', (e) => {
    if (!e.repeat && e.code === 'KeyM') {
      sys.volumes.muted = !sys.volumes.muted;
      sys.applyVolumes(false, false);
    }
  });
  void sys.loadAll(CarAudio.sounds(sys, carId));

  const right = new THREE.Vector3();
  let last = performance.now();
  const frame = (now: number) => {
    requestAnimationFrame(frame); // first, so that one bad frame cannot silence the rest of the drive
    // the first frame may carry a time from before the start: a step backwards makes loudnesses that are no numbers
    const dt = Math.min(Math.max(0, now - last) / 1000, 0.05);
    last = now;
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const l = Math.hypot(right.x, right.z) || 1;
    Object.assign(sys.listener, { x: vehicle.position.x, y: vehicle.position.y, z: vehicle.position.z, rx: right.x / l, rz: right.z / l });
    sys.setInside(inside());
    if (!sys.running) return;
    // a wet road is quieter under the tyres, apart from its hiss
    car.dryScale = 1 - .35 * vehicle.wet;
    car.update(dt);
    rain.update(dt, car.crash.open);
  };
  requestAnimationFrame(frame);
  return { sys, car, pacenotes };
}
