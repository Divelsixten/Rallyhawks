// The horses' hooves (src/world/horses.ts reports every stride).
import { events } from '../game/events';
import { Samples } from './samples';
import type { AudioSystem } from './system';

const LOUD = .85, INSIDE = .6, FAR = 70; // m

export class HerdAudio {
  readonly samples: Samples<'herd'>;
  private readonly off: () => void;

  constructor(sys: AudioSystem) {
    this.samples = new Samples(sys, 'herd');
    this.off = events.on('stride', ({ pos, size }) => {
      const near = 1 - Math.hypot(pos.x - sys.listener.x, pos.z - sys.listener.z) / FAR;
      if (near > 0) this.samples.play('gallop', { level: (sys.inside ? INSIDE : LOUD) * near ** 1.7, out: sys.groups.surface, pitch: 1.05 / Math.sqrt(size), pos, bright: (sys.inside ? 500 : 900) + 2600 * near });
    });
  }

  dispose(): void {
    this.off();
    this.samples.dispose();
  }
}
