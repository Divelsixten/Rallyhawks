import { describe, expect, it } from 'vitest';
import { events } from '../src/game/events';
import { GroundFeel } from '../src/game/groundFeel';

const dt = 1 / 120;
/** Five seconds over the same bumps; the largest camera movement in the last three. */
function ride(earth: number, hz: number, height: number, feel = new GroundFeel()) {
  let up = 0, pitch = 0, thumps = 0;
  const off = events.on('thump', () => thumps++);
  for (let i = 0; i < 5 / dt; i++) {
    const compression = height * Math.sin(6.283 * hz * i * dt);
    feel.step(Array.from({ length: 4 }, () => ({ inContact: true, compression, soilEarth: earth })), 80, dt);
    if (i * dt > 2) { up = Math.max(up, Math.abs(feel.up)); pitch = Math.max(pitch, Math.abs(feel.pitch)); }
  }
  off();
  return { up, pitch, thumps, feel };
}

describe('ground feel', () => {
  it('rocks in the forest and trembles on gravel', () => {
    expect(ride(1, 1.2, .03).up).toBeGreaterThan(ride(0, 1.2, .03).up * 3);
    expect(ride(0, 9, .008).pitch).toBeGreaterThan(ride(1, 9, .008).pitch * 2);
  });

  it('thumps under roots in the forest only, never faster than the rest between two', () => {
    const forest = ride(1, 9, .06);
    expect(forest.thumps).toBeGreaterThan(3);
    expect(forest.thumps).toBeLessThan(5 / .4);
    expect(ride(0, 9, .06).thumps).toBe(0);
  });

  it('shudders while the tyres shove forest floor along, not on gravel', () => {
    const shake = (earth: number, slip: number) => {
      const feel = new GroundFeel();
      let most = 0;
      for (let i = 0; i < 2 / dt; i++) {
        feel.step(Array.from({ length: 4 }, () => ({ inContact: true, compression: 0, soilEarth: earth, latSlipCms: slip })), 60, dt);
        most = Math.max(most, Math.abs(feel.pitch));
      }
      return most;
    };
    expect(shake(1, 600)).toBeGreaterThan(.002);
    expect(shake(1, 600)).toBeLessThan(.005);
    expect(shake(0, 600) + shake(1, 40)).toBeLessThan(1e-4);
  });

  it('knocks once where the ground changes, and rests off the soil', () => {
    const { feel } = ride(0, 1, .01);
    expect(ride(1, 1, .01, feel).thumps).toBe(1);
    expect(ride(-1, 1, .05, feel).up).toBeLessThan(1e-4);
  });
});
