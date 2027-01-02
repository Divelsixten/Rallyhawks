// An engine worked out from its insides: the pressure in each cylinder, its valves, and the waves that run through the
// pipes of its exhaust until they leave the tail. The firing order, the length of the pipes and what joins where give
// every engine its own voice. Makes seamless loops, a few seconds long, each at one speed (makers.ts, madeEngine.ts).
// Pressures in bar, volumes in m³, angles in degrees of the crank (720 to a cycle, 0 = a cylinder's own firing).

export interface EngineBuild {
  /** When each cylinder fires, and which exhaust it breathes into. */
  fires: readonly number[]; bank: readonly number[];
  /** Volume of one cylinder (m³) and its compression. */
  swept: number; squeeze: number;
  /** Pressure of what it breathes at full throttle and with the throttle shut (1 = plain air). */
  breath: readonly [number, number];
  /** Opening angles: exhaust from, to; intake from, to; and the valves' widest openings (m²). */
  exhaust: readonly [number, number]; intake: readonly [number, number]; port: number; throat: number;
  /** Header pipe of each cylinder (m), the pipe behind the collector, the silencer, the tail; and how wide each is (m²). */
  header: readonly number[]; collector: readonly number[]; silencer: number; tail: readonly number[];
  wide: { header: number; collector: number; silencer: number; tail: number };
  /** What the silencer leaves of a wave, and how far up it lets sound through (Hz). */
  quiet: number; dull: number;
  /** Share of the two exhausts that crosses over between them. */
  cross: number;
  /** Intake trumpets (m) and how loud they are against the exhaust; valve gear likewise. */
  trumpet: number; honk: number; clatter: number;
  /** Below this it sounds full, above it falls off (Hz); and the share of the bare, bright sound that stays. */
  full: number; bare: number;
  /** How hard the waves crack at the tail, and how loud the gas hisses. */
  bite: number; hiss: number;
  /** How unlike one another the cylinders are, and how unlike one cycle is to the next: pulling, idling. */
  uneven: number; rough: readonly [number, number];
  /** The speeds (1/min) it is worked out at: pulling (the first one is its idle), and on the overrun. */
  on: readonly number[]; off: readonly number[];
}

/** V8 of 5.8 litres with a crossed crank: each bank fires unevenly, which is the burble. Short open pipes, a blower that packs it with air. */
export const V8: EngineBuild = {
  // firing order 1-3-7-2-6-5-4-8, cylinders 1 to 4 on the right
  fires: [0, 270, 90, 540, 450, 360, 180, 630], bank: [0, 0, 0, 0, 1, 1, 1, 1],
  swept: 7.2e-4, squeeze: 8.6, breath: [1.55, .36],
  exhaust: [122, 378], intake: [338, 584], port: 1.15e-3, throat: 1.5e-3,
  header: [.78, .7, .84, .92, .8, .72, .86, .95], collector: [1.35, 1.48], silencer: .42, tail: [1.5, 1.62],
  wide: { header: 1.5e-3, collector: 4.2e-3, silencer: 7e-3, tail: 3.6e-3 },
  quiet: .84, dull: 4200, cross: .7, full: 330, bare: 1.3, bite: .5, hiss: .012, trumpet: .2, honk: .12, clatter: .05, uneven: .06, rough: [.05, .2],
  on: [850, 1350, 2000, 2900, 4000, 5300, 6700], off: [1700, 2900, 4500, 6500],
};

/** Narrow V4 of 1.3 litres: even firing, but short pipes of unlike length into one thin exhaust, and two double carburettors that honk. */
export const V4: EngineBuild = {
  fires: [0, 540, 180, 360], bank: [0, 0, 0, 0], // 1-3-4-2
  swept: 3.25e-4, squeeze: 10.5, breath: [1, .3],
  exhaust: [118, 384], intake: [332, 592], port: 6.4e-4, throat: 8e-4,
  header: [.38, .62, .44, .7], collector: [1.15], silencer: .3, tail: [1.25],
  wide: { header: 8.5e-4, collector: 1.5e-3, silencer: 2.9e-3, tail: 1.3e-3 },
  quiet: .86, dull: 7000, cross: 0, full: 500, bare: 3.2, bite: .7, hiss: .05, trumpet: .29, honk: 1, clatter: .12, uneven: .13, rough: [.045, .16],
  on: [1000, 1700, 2600, 3700, 4900, 6200, 7600], off: [2000, 3400, 5200, 7200],
};

/** How many cycles a loop holds, how many samples, and the speed it really has (the nearest at which both are whole). */
export function loopSize(rpm: number, rate: number, seconds = 2.2): { cycles: number; samples: number; rpm: number } {
  const cycles = Math.max(8, Math.round(seconds * rpm / 120)), samples = Math.round(cycles * 120 / rpm * rate);
  return { cycles, samples, rpm: cycles * 120 * rate / samples };
}

/** A pipe as two waves that pass through one another. The strong ones overtake the weak, so their fronts grow steep: that is the rasp. */
class Pipe {
  private readonly to = new Float64Array(1024);
  private readonly fro = new Float64Array(1024);
  private at = 0;
  private a = 0;
  private b = 0;
  readonly admits: number;
  constructor(length: number, readonly wide: number, speed: number, rate: number, private readonly keep: number, dull: number, private readonly steep = 0, heavy = .39) {
    this.long = Math.min(1000, Math.max(2, length / speed * rate));
    this.soft = 1 - Math.exp(-2 * Math.PI * dull / rate);
    this.admits = wide / (heavy * speed) * 1e5; // flow per pressure
  }
  private readonly long: number;
  private readonly soft: number;
  private read(from: Float64Array, late: number): number {
    const p = this.at - late + 2048, i = Math.floor(p), t = p - i;
    return from[i & 1023] * (1 - t) + from[(i + 1) & 1023] * t;
  }
  /** What arrives at the far end, and back at the near one. */
  far(): number {
    let v = this.read(this.to, this.long);
    if (this.steep) v = this.read(this.to, Math.max(1, this.long * (1 - Math.max(-.16, Math.min(.16, this.steep * v)))));
    this.a += (v - this.a) * this.soft;
    return this.a * this.keep;
  }
  near(): number {
    this.b += (this.read(this.fro, this.long) - this.b) * this.soft;
    return this.b * this.keep;
  }
  push(near: number, far: number): void {
    this.at = (this.at + 1) & 1023;
    this.to[this.at] = near;
    this.fro[this.at] = far;
  }
}

const GAS = 1.33;
/** Lift of a valve between two angles, 0..1. */
const lift = (a: number, [from, to]: readonly [number, number]) => a <= from || a >= to ? 0 : Math.sin(Math.PI * (a - from) / (to - from)) ** .95;
/** Flow through an opening (m³/s) between two pressures that it evens out itself, by `gives` bar for every m³/s; never faster than sound. */
function through(area: number, from: number, to: number, speed: number, gives: number): number {
  const d = Math.abs(from - to), hi = Math.max(from, to, .05), most = area * speed;
  let x = d / (hi + gives * most / Math.sqrt(d / hi + .05));
  for (let i = 0; i < 4; i++) x = d / (hi + gives * most / Math.sqrt(x + .05));
  return Math.sign(from - to) * most * Math.min(.62, x / Math.sqrt(x + .05));
}

/** One loop. `pull`: on the throttle, else on the overrun; the idle is the first of `build.on`. */
export function engineLoop(build: EngineBuild, wanted: number, pull: boolean, rate: number, r: () => number): Float32Array<ArrayBuffer> {
  const { cycles, samples, rpm } = loopSize(wanted, rate), n = build.fires.length, idle = pull && wanted === build.on[0], banks = Math.max(...build.bank) + 1;
  const top = build.on[build.on.length - 1], pace = rpm / top, step = cycles * 720 / samples, dt = 1 / rate;
  // full throttle breathes best in the middle; a blower packs more the faster it turns
  const breath = idle ? .44 : pull ? build.breath[0] * (.86 + .14 * Math.sin(Math.PI * Math.min(1, .25 + pace * .7))) : build.breath[1];
  const speed = pull && !idle ? 470 + 110 * pace : 410, w = build.wide;
  const clear = build.swept / (build.squeeze - 1);
  // volume over the turn of the crank, by quarter degrees
  const room = new Float64Array(2881);
  for (let i = 0; i <= 2880; i++) { const a = i / 4 * Math.PI / 180, s = Math.sin(a) / 3.4; room[i] = clear + build.swept / 2 * (1 - Math.cos(a) + 3.4 * (1 - Math.sqrt(1 - s * s))); }
  const gauss = () => (r() + r() + r() + r() - 2) * 1.7;
  const own = build.fires.map(() => 1 + build.uneven * gauss()), rough = build.rough[idle ? 1 : 0];
  // what each cylinder burns in each cycle; on the overrun it mostly does not, and now and then it catches
  const burns = build.fires.map((_, c) => Float64Array.from({ length: cycles }, () => own[c] * Math.max(.15, 1 + rough * gauss()) * (pull ? 1 : r() < .22 ? .5 + .6 * r() : .1)));
  const late = build.fires.map(() => Float64Array.from({ length: cycles }, () => pull ? 2 * gauss() : 18 * r()));
  const hot = pull && !idle ? 1 : .55;
  const headers = build.header.map((l) => new Pipe(l, w.header, speed * 1.08, rate, .96, 12000, .3 * hot));
  const pipes = build.collector.map((l) => new Pipe(l, w.collector, speed, rate, .95, 11000, .5 * hot));
  const cans = build.collector.map(() => new Pipe(build.silencer, w.silencer, speed * .95, rate, build.quiet, build.dull));
  const tails = build.tail.map((l) => new Pipe(l, w.tail, speed * .9, rate, .95, 11000, .4 * hot));
  const horns = build.fires.map((_, c) => new Pipe(build.trumpet * (1 + .05 * (c % 3)), build.throat * 1.25, 345, rate, .96, 7000, 0, 1.2));
  const P = new Float64Array(n).fill(1), hush = new Float64Array(banks), before = new Float64Array(banks), ends = new Float64Array(n), hiss = Float32Array.from({ length: samples }, () => r() * 2 - 1);
  const out = new Float32Array(samples), sum = new Float64Array(banks), admit = new Float64Array(banks), ahead = new Float64Array(n), homes = new Float64Array(n), cross = new Float64Array(banks), backs = new Float64Array(banks);
  let drawn = 0, tick = 0, airy = 0, airs = 0;
  // the last third of a second first: it dies away into the beginning, so the end runs into it
  const warm = Math.min(samples, Math.round(.33 * rate));
  for (let s = -warm; s < samples; s++) {
    const k = (s + samples) % samples, turn = k * step + (idle ? 9 * Math.sin(2 * Math.PI * 2 * k / samples) : 0);
    let suck = 0;
    sum.fill(0); admit.fill(0);
    for (let c = 0; c < n; c++) {
      const whole = (turn - build.fires[c] + 720 * cycles) / 720, cycle = Math.floor(whole), a = (whole - cycle) * 720, q = a * 4, i = q | 0;
      const V = room[i] + (room[i + 1] - room[i]) * (q - i), dV = (room[i + 1] - room[i]) * 4 * step;
      // fire: heat over some 60 degrees from shortly before the top
      const x = ((a > 700 ? a - 720 : a) + 16 - late[c][(cycle + (a > 700 ? 1 : 0)) % cycles]) / 62, heat = x > 0 && x < 1 ? 6 * x * (1 - x) * step / 62 * 31 * breath * build.swept * burns[c][(cycle + (a > 700 ? 1 : 0)) % cycles] : 0;
      let p = P[c] + (-GAS * P[c] * dV + (GAS - 1) * heat) / V;
      const pipe = headers[c], home = pipe.near(), open = lift(a, build.exhaust) * build.port, face = 1 + 2 * home;
      let gone = 0;
      if (open > 0) {
        gone = through(open, p, face, speed * 1.1, 1 / pipe.admits + GAS * p * dt / V);
        p -= GAS * p * gone * dt / V;
      }
      homes[c] = home + gone / pipe.admits;
      const horn = horns[c], back = horn.near(), wide = lift(a, build.intake) * build.throat;
      let taken = 0;
      if (wide > 0) {
        taken = through(wide, breath + 2 * back, p, 357, 1 / horn.admits + GAS * p * dt / V);
        p += GAS * Math.max(p, .1) * taken * dt / V;
      }
      P[c] = Math.max(.05, Math.min(140, p));
      const mouth = horn.far(), flown = mouth * 2;
      horn.push(back - taken / horn.admits, -.9 * mouth);
      suck += flown - ends[c];
      ends[c] = flown;
      // valves that close
      if (a > build.intake[1] && a < build.intake[1] + step * 40 || a > build.exhaust[1] && a < build.exhaust[1] + step * 40) tick += .05;
      ahead[c] = pipe.far();
      sum[build.bank[c]] += pipe.admits * ahead[c];
      admit[build.bank[c]] += pipe.admits;
    }
    // where the headers of a bank meet, and the two banks a little
    for (let b = 0; b < banks; b++) { backs[b] = pipes[b].near(); cross[b] = 2 * (sum[b] + pipes[b].admits * backs[b]) / (admit[b] + pipes[b].admits); }
    for (let c = 0; c < n; c++) headers[c].push(homes[c], cross[build.bank[c]] - ahead[c]);
    let sound = 0;
    const meets = banks > 1 ? (pipes[0].far() + pipes[1].far()) / 2 : 0;
    for (let b = 0; b < banks; b++) {
      const pipe = pipes[b], can = cans[b], tail = tails[b];
      const arrived = pipe.far(), come = banks > 1 ? arrived + (meets - arrived) * build.cross : arrived, canBack = can.near(), canFar = can.far(), tailBack = tail.near(), tailFar = tail.far();
      const one = 2 * (pipe.admits * come + can.admits * canBack) / (pipe.admits + can.admits), two = 2 * (can.admits * canFar + tail.admits * tailBack) / (can.admits + tail.admits);
      pipe.push(cross[b] - backs[b], one - come);
      can.push(one - canBack, two - canFar);
      hush[b] += (tailFar - hush[b]) * .5;
      const bounced = -.66 * hush[b], out1 = tailFar - bounced;
      tail.push(two - tailBack, bounced);
      // what is heard is the change of the flow, and the gas itself hisses as it rushes out
      airs += (hiss[k] - airs) * .2;
      sound += (out1 - before[b]) + build.hiss * airs * Math.abs(out1) ** 1.5;
      before[b] = out1;
    }
    airy += (hiss[(k * 7 + 3) % samples] - airy) * .6;
    drawn += (suck - drawn) * .45;
    tick *= .9;
    if (s >= 0) out[s] = sound + build.honk * drawn + build.clatter * .06 * tick * airy * (.4 + pace);
  }
  return finish(out, rate, build, (idle ? .085 : pull ? .13 + .07 * pace : .05 + .035 * pace));
}

/** What is heard of it at a loudness (rms): without standing pressure, cracking where it is loud, as bright as the engine is. */
function finish(x: Float32Array<ArrayBuffer>, rate: number, { full, bare, bite }: EngineBuild, rms: number): Float32Array<ArrayBuffer> {
  const n = x.length, share = (hz: number) => 1 - Math.exp(-2 * Math.PI * hz / rate), a = share(26), b = share(full), c = share(5200), y = hold.subarray(0, n);
  const even = (to: number) => to / Math.sqrt(y.reduce((s, v) => s + v * v, 0) / n);
  /** Runs a filter round the loop until its end fits its beginning. */
  const round = (f: (v: number) => number) => { for (let i = -Math.min(n, rate >> 2); i < n; i++) { const v = f(x[(i + n) % n]); if (i >= 0) y[i] = v; } x.set(y); };
  let low = 0, body = 0, soft = 0;
  round((v) => v - (low += (v - low) * a));
  // a loud wave has a hard front and a soft back
  const one = even(bite);
  for (let i = 0; i < n; i++) x[i] = Math.tanh(x[i] * one + .25);
  low = 0;
  round((v) => {
    low += (v - low) * a;
    body += (v - low - body) * b;
    soft += ((v - low) * bare - soft) * c;
    return body + soft;
  });
  const k = even(rms);
  return x.map((v) => .9 * Math.tanh(v * k / .9));
}
const hold = new Float64Array(1 << 19);

/** What a loop of the blower turns at (1/min of the crank). */
export const BLOWER_RPM = 4000;
/** The blower on the bonnet: two rotors of three twisted lobes, driven faster than the crank by a toothed belt. Each lobe that shuts a parcel of air in is a beat, the gears between the rotors sing above it. */
export function blowerLoop(rate: number, r: () => number): Float32Array<ArrayBuffer> {
  const turns = 160, n = Math.round(turns * 60 / BLOWER_RPM * rate), out = new Float32Array(n), ratio = 1.45, spin = turns * ratio; // turns of the rotors in the loop
  const tones: [number, number][] = [[6, 1], [12, .95], [18, .7], [24, .3], [30, .13], [5, .1], [7, .1], [11, .07], [13, .07], [27, .1], [33, .2], [34, .06], [66, .05], [1, .12]];
  const waves = tones.map(([order, level]) => ({ w: 2 * Math.PI * order * spin / n, level, start: r() * 6.283, sway: 1 + Math.floor(r() * 4), deep: .15 + .25 * r() }));
  let soft = 0, band = 0;
  const noise = Float32Array.from({ length: n }, () => r() * 2 - 1), beat = 2 * Math.PI * 6 * spin / n;
  for (let s = -2000; s < n; s++) {
    const k = (s + n) % n;
    soft += (noise[k] - soft) * .3;
    band += (soft - band) * .06;
    if (s < 0) continue;
    let v = 0;
    for (const t of waves) v += t.level * (1 + t.deep * Math.sin(2 * Math.PI * t.sway * k / n)) * Math.sin(t.w * k + t.start + .25 * Math.sin(2 * Math.PI * 3 * k / n));
    out[k] = v + (soft - band) * 1.1 * (1 + .8 * Math.sin(beat * k));
  }
  const k = .16 / Math.sqrt(out.reduce((s, v) => s + v * v, 0) / n);
  return out.map((v) => .8 * Math.tanh(v * k / .8));
}
