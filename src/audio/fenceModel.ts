// What a fence sounds like when a car goes through it, minus the Web Audio. Dry wood doesn't thud: its fibres let go at
// once, a crack as sharp as a shot, then the rest tears in splinters, and only behind that the boards hum shortly.
import { clamp, ramp } from './mix';
import { buffer, finish, ping, ring, type Mode, type Sound } from './strike';

/** Fibres tear at `at` (s): a burst of tiny snaps within `long` seconds, all in the bright part. Returns into `push` what shakes the board. */
function tear(out: Sound, push: Float32Array, at: number, long: number, level: number, r: () => number, sampleRate: number): void {
  const count = 10 + Math.floor(26 * r());
  for (let k = 0; k < count; k++) {
    const t = k ? long * r() ** 1.9 : 0, size = (k ? .12 + .5 * r() ** 3 : 1) * Math.exp(-t / long) * level, from = Math.floor((at + t) * sampleRate), n = Math.floor((.0009 + .0022 * r()) * sampleRate);
    if (from + 2 >= out.length) continue;
    push[from] += size;
    push[from + 1] -= size * .4;
    // each is a click of noise, no tone in it
    const edge = Math.min(.95, (.2 + .26 * r()) * 48000 / sampleRate);
    let low = 0, slow = 0;
    for (let i = 0; i < 7 * n && from + i < out.length; i++) {
      low += (r() * 2 - 1 - low) * edge;
      slow += (low - slow) * .08;
      out[from + i] += (low - slow) * 3.4 * size * Math.exp(-i / n);
    }
  }
}

/** The tones of a board: bending waves climb faster than harmonics, and wood swallows them within a few swings. */
const board = (hz: number, swings: number, r: () => number): Mode[] => [1, 1.62, 2.31, 2.76, 3.9, 5.4, 7.1, 8.93].map((k) => {
  const f = hz * k * (.94 + .12 * r());
  return { hz: f, level: (.6 + .8 * r()) / (1 + .16 * k), long: swings / (Math.PI * f) * (.8 + .4 * r()) };
});

/** Boards break: one hard crack, two to four more as the splinters let go. */
export function woodSnap(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .55), push = new Float32Array(out.length), cracks = 3 + Math.floor(3 * r());
  tear(out, push, 0, .016 + .012 * r(), 1, r, sampleRate);
  for (let k = 0, at = .012; k < cracks; k++) {
    at += .016 + .07 * r() ** 1.4;
    tear(out, push, at, .008 + .02 * r(), (.32 + .5 * r()) * .88 ** k, r, sampleRate);
  }
  for (let b = 0; b < 2; b++) ring(out, push, 0, board(230 + 190 * r(), 17, r), sampleRate, .3);
  return finish(out, sampleRate, .08, 1.5);
}

/** A post is thicker: its fibres groan a moment, then it goes with a deep crack. */
export function postSnap(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, .6), push = new Float32Array(out.length), late = .018 + .022 * r();
  for (let k = 0; k < 7; k++) tear(out, push, late * (k / 7) ** .6, .004, .16 + .14 * r(), r, sampleRate);
  tear(out, push, late, .034, 1, r, sampleRate);
  tear(out, push, late + .05 + .06 * r(), .03, .4, r, sampleRate);
  ring(out, push, 0, board(120 + 50 * r(), 12, r), sampleRate, .42);
  return finish(out, sampleRate, .08, 1.6);
}

/** Boards fall on the ground and on each other: each lands on one end, slaps down and comes to rest. */
export function woodClatter(sampleRate: number, r: () => number): Sound {
  const long = 1 + .4 * r(), out = buffer(sampleRate, long + .1), boards = 4 + Math.floor(3 * r());
  for (let b = 0; b < boards; b++) {
    const modes = board(210 + 330 * r(), 17, r), push = new Float32Array(out.length);
    let at = .02 + .5 * (b + r()) / boards, gap = .07 + .09 * r(), level = .5 + .5 * r();
    for (let k = 0; k < 6 && at < long && level > .04; k++) {
      const from = Math.floor(at * sampleRate), width = Math.max(1, Math.round((.00012 + .0003 * r()) * sampleRate)), n = .006 * sampleRate;
      for (let i = 0; i < width; i++) push[from + i] += level / width;
      let low = 0;
      for (let i = 0; i < n && from + i < out.length; i++) {
        low += (r() * 2 - 1 - low) * .5;
        out[from + i] += low * 2 * level * Math.exp(-i / (.0014 * sampleRate));
      }
      at += gap * (.75 + .5 * r());
      gap *= .62 + .16 * r();
      level *= .5 + .3 * r();
    }
    ring(out, push, 0, modes, sampleRate, .6);
  }
  return finish(out, sampleRate, .1, 1.4);
}

/** Iron bars: a clang that stays in the air, and the field of bars rattling in its frame. */
export function ironClang(sampleRate: number, r: () => number): Sound {
  const out = buffer(sampleRate, 1.3), push = new Float32Array(out.length);
  for (const [at, level] of [[0, 1], [.03 + .03 * r(), .5], [.09 + .06 * r(), .35]]) push[Math.floor(at * sampleRate)] += level;
  for (let b = 0; b < 3; b++) {
    const base = 240 + 260 * r();
    // a bar bends like a board, but hardly loses anything
    ring(out, push, 0, [1, 2.76, 5.4, 8.93, 13.3].map((k, i) => ({ hz: base * k * (.97 + .06 * r()), level: (.5 + .6 * r()) / (1 + .3 * i), long: (.16 + .12 * r()) / (1 + .55 * i) })), sampleRate, .5);
  }
  const mesh = Array.from({ length: 6 }, () => 1300 + 2600 * r());
  for (let t = .01, gap = .012; t < .95; t += gap * (.4 + 1.2 * r()), gap *= 1.045) ping(out, t, mesh[Math.floor(6 * r())] * (.98 + .04 * r()), .012 + .016 * r(), .2 * Math.exp(-t * 3) * (.4 + .6 * r()), r, sampleRate, 3);
  for (let i = 0, n = .012 * sampleRate; i < n; i++) out[i] += (r() * 2 - 1) * .5 * Math.exp(-i / (.0018 * sampleRate));
  return finish(out, sampleRate, .25, 1.5);
}

export interface FenceMix { snap: number; post: number; clatter: number; thump: number; /** Everything above this is lost (Hz): a push is duller than a blow. */ bright: number; pitch: number }
/** How thick the wood is (pitch), and how much of it breaks, stands in the ground, or falls about. */
const WOOD: Record<string, [pitch: number, snap: number, post: number, clatter: number]> = {
  picket: [1.15, 1, .5, .8], tall: [.92, 1, .6, 1], rail: [1, .8, .9, .7], logs: [.78, .25, 0, 1.25], snow: [1.3, 1, .35, .8], gate: [.8, 1, 1, 1.1],
};
/** One panel of a fence at `kmh`; `nth` = how many went before it in the same crash: more panels make it longer, not louder. */
export function fenceMix(kind: string, kmh: number, nth: number): FenceMix {
  const [pitch, snap, post, clatter] = WOOD[kind] ?? WOOD.rail, force = ramp(kmh, 3, 85), loud = .34 + .66 * force ** .7, less = nth ? Math.max(.22, .62 * .85 ** nth) : 1;
  return {
    snap: 1.5 * snap * loud * less, post: nth % 2 ? 0 : 1.1 * post * loud * less, clatter: .72 * clatter * (.5 + .5 * force) * Math.max(.35, less),
    thump: nth ? 0 : .08 + .3 * force, bright: 3200 + 12000 * force, pitch: pitch * (1.06 - .1 * force),
  };
}

/** How much of the fence is heard over the engine: the engine steps back a little. */
export const fenceHush = (kmh: number): number => clamp(.25 + .5 * ramp(kmh, 10, 80), 0, 1);
