import { afterEach, describe, expect, it, vi } from 'vitest';
import { Controls } from '../src/input/controls';

const setUp = () => {
  const target = new EventTarget(), pad = { connected: true, mapping: 'standard', axes: [0], buttons: Array.from({ length: 16 }, () => ({ value: 0, pressed: false })) };
  vi.stubGlobal('navigator', { getGamepads: () => [pad] });
  const controls = new Controls(target as unknown as Window);
  return { controls, pad, key: (type: 'keydown' | 'keyup', code: string, where?: unknown) => {
    const e = Object.assign(new Event(type, { cancelable: true }), { code });
    if (where) Object.defineProperty(e, 'target', { value: where });
    target.dispatchEvent(e);
    return e;
  } };
};

describe('keyboard and gamepad', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('a stick that does not return to its middle leaves the car to the keyboard', () => {
    const { controls, pad, key } = setUp();
    pad.axes[0] = .2;
    controls.poll();
    key('keydown', 'KeyA');
    pad.axes[0] = .23;
    expect(controls.poll().input).toMatchObject({ steer: -1, digitalSteer: true });
    expect(controls.poll().input.steer).toBe(-1);
    pad.axes[0] = .8; // now somebody steers with it
    expect(controls.poll().input.digitalSteer).toBe(false);
    pad.axes[0] = 0;
    expect(controls.poll().input).toMatchObject({ steer: 0, digitalSteer: false });
  });

  it('keeps the page from scrolling, but leaves the keys to the buttons of a menu', () => {
    const { key } = setUp();
    expect(key('keydown', 'Space').defaultPrevented).toBe(true);
    expect(key('keydown', 'Space', { closest: (q: string) => q === 'dialog' ? {} : null }).defaultPrevented).toBe(false);
  });
});
