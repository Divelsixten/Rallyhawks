import { describe, expect, it } from 'vitest';
import { Pause } from '../src/game/pause';

describe('pause', () => {
  it('tells everyone once per change', () => {
    const p = new Pause(), seen: string[] = [], off = p.watch((on) => seen.push(`a${on}`));
    p.watch((on) => seen.push(`b${on}`));
    p.toggle();
    p.set(true);
    expect(p.on).toBe(true);
    off();
    p.toggle();
    expect(p.on).toBe(false);
    expect(seen).toEqual(['atrue', 'btrue', 'bfalse']);
  });

  it('keeps the keys of the switches from the car, but not those a menu or the driver needs', () => {
    const p = new Pause(), target = new EventTarget(), got: string[] = [];
    p.attach(target);
    target.addEventListener('keydown', (e) => got.push((e as KeyboardEvent).code));
    const press = () => { for (const code of ['KeyV', 'Digit3', 'KeyH', 'KeyW', 'Enter', 'ArrowUp', 'Escape', 'KeyP']) target.dispatchEvent(Object.assign(new Event('keydown'), { code })); };
    p.set(true);
    press();
    expect(got).toEqual(['KeyW', 'Enter', 'ArrowUp', 'Escape', 'KeyP']);
    got.length = 0;
    p.set(false);
    press();
    expect(got).toHaveLength(8);
  });
});
