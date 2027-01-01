// Doors, wipers and switches, minus the Web Audio. Samples like in crashModel.ts.
import { buffer, finish, ping, ring, type Mode, type Sound } from './strike';

/** A panel falls shut: the thump of its tin, the lock that clacks, and a shiver after it. */
export function panelSlam(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .45), push = new Float32Array(out.length), f = 88 + 22 * r(), a = 1 - Math.exp(-2 * Math.PI * 900 / sampleRate);
  let low = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    low += (r() * 2 - 1 - low) * a;
    out[i] = Math.sin(6.283 * (f * t + 1.1 * (1 - Math.exp(-t * 30)))) * Math.exp(-t * 20) + low * 1.5 * Math.exp(-t * 55);
  }
  push[0] = 1;
  push[Math.floor((.009 + .006 * r()) * sampleRate)] = .7;
  ring(out, push, 0, Array.from({ length: 12 }, (_, m): Mode => ({ hz: (230 + 60 * r()) * (1 + .55 * m), level: .28 / (1 + .12 * m), long: .012 + .012 * r() })), sampleRate, 1);
  for (const at of [.004, .021 + .01 * r()]) ping(out, at, 1500 + 500 * r(), .005, .3, r, sampleRate, 4);
  for (let t = .05; t < .22; t += .016 + .02 * r()) ping(out, t, 700 + 900 * r(), .006, .09 * Math.exp(-(t - .05) * 12), r, sampleRate, 3);
  return finish(out, sampleRate, .08, 1.3);
}

/** The lock lets go: two dry clacks of its claw. */
export function latch(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .2);
  for (const [at, level] of [[0, .7], [.022 + .018 * r(), 1]]) {
    ping(out, at, 850 + 300 * r(), .006, level, r, sampleRate, 5);
    ping(out, at, 2500 + 700 * r(), .003, level * .5, r, sampleRate, 3);
  }
  return finish(out, sampleRate, .04);
}

/** A hinge or a seam bends past its end: steel that groans, in jerks that come faster and slower. */
export function groan(sampleRate: number, r: () => number): Sound {
  const long = .55 + .3 * r(), out = buffer(sampleRate, long), push = new Float32Array(out.length), from = 75 + 50 * r(), to = from * (1.5 + .8 * r());
  let phase = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    phase += (from + (to - from) * Math.sin(Math.PI * t) ** 1.5) * (1 + .5 * (r() - .5)) / sampleRate;
    if (phase < 1) continue;
    phase -= 1;
    push[i] = (.45 + .55 * r()) * Math.sin(Math.PI * t) ** .7;
  }
  ring(out, push, 0, Array.from({ length: 12 }, (_, m): Mode => ({ hz: 310 * 1.27 ** m * (.92 + .16 * r()), level: 1 / (1 + .2 * m), long: .004 + .006 * r() })), sampleRate, 1);
  return finish(out, sampleRate, .12, 1.3);
}

/** Water sheets under the rubber blade. */
export function wiperWet(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .55), a = 1 - Math.exp(-2 * Math.PI * 2100 / sampleRate), b = 1 - Math.exp(-2 * Math.PI * 500 / sampleRate);
  let one = 0, two = 0, low = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length;
    one += (r() * 2 - 1 - one) * a;
    two += (one - two) * a;
    low += (two - low) * b;
    out[i] = (two - low) * Math.sin(Math.PI * t ** .7) ** 1.3;
  }
  return finish(out, sampleRate, .05, 1.2);
}

/** Hardly any water: the blade sticks and jumps, a stutter with a squeak in it. */
export function wiperDry(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .5), push = new Float32Array(out.length), beat = 34 + 14 * r(), note = 640 + 260 * r();
  let phase = 0, turn = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / out.length, loud = Math.sin(Math.PI * t) ** .8;
    phase += beat * (1 + .7 * (r() - .5)) / sampleRate;
    if (phase >= 1) {
      phase -= 1;
      push[i] += (.5 + .5 * r()) * loud;
    }
    turn += note * (1 + .22 * t) / sampleRate;
    out[i] = (Math.sin(6.283 * turn) + .35 * Math.sin(12.566 * turn)) * .1 * loud * (1 - phase) ** 2;
  }
  ring(out, push, 0, [[190, .009], [330, .007], [610, .005], [1150, .003]].map(([hz, long]) => ({ hz: hz * (.94 + .12 * r()), level: .5, long })), sampleRate, 1);
  return finish(out, sampleRate, .06, 1.1);
}

/** The blades turn round: the rubber flips over, the linkage takes up its play. */
export function wiperTurn(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .16);
  ping(out, 0, 130 + 30 * r(), .018, 1, r, sampleRate, 3);
  ping(out, .012 + .008 * r(), 420 + 120 * r(), .007, .45, r, sampleRate, 4);
  return finish(out, sampleRate, .04);
}

/** The washer's little pump whirrs, two jets hiss against the glass. */
export function washerJet(sampleRate: number, r: () => number): Sound {
  const long = .75, out = buffer(sampleRate, long), a = 1 - Math.exp(-2 * Math.PI * 1500 / sampleRate);
  let low = 0, turn = 0, soft = 0;
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate, on = Math.min(1, t / .05) * Math.min(1, (long - t) / .12), x = r() * 2 - 1;
    turn += 250 * (1 - .5 * Math.exp(-t / .05)) / sampleRate;
    low += (x - low) * a;
    soft += (x - low - soft) * .45;
    out[i] = on * (.05 * (Math.sin(6.283 * turn) + .6 * Math.sin(12.566 * turn + 1) + .4 * Math.sin(25.13 * turn)) + .38 * soft * Math.min(1, t / .09) * (.85 + .15 * Math.sin(6.283 * 31 * t)));
  }
  return finish(out, sampleRate, .06);
}

/** A rocker switch, or a relay with a smaller body: one tick of plastic and a spring. */
export function click(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .07);
  ping(out, 0, 1250 + 250 * r(), .0032, .7, r, sampleRate, 4);
  ping(out, .0045 + .002 * r(), 2300 + 500 * r(), .0026, 1, r, sampleRate, 4);
  ping(out, .0045, 340 + 60 * r(), .006, .4, r, sampleRate, 2);
  return finish(out, sampleRate, .02);
}
