// Pure spline + terrain/grit math for the dedicated exaggerated Group B rally stage ("Harjunkulma Extreme").
// Decoupled from Three.js / WebGL so tests can verify hairpins, crests, grades, width, surface variety & clearance.
import type { Surface } from './tuning';

export interface ProcSample {
  s: number;
  x: number;
  y: number;
  z: number;
  /** Unit forward tangent in XZ */
  tx: number;
  tz: number;
  /** Unit right vector in XZ (-tz, tx) */
  rx: number;
  rz: number;
  /** Signed curvature (rad/m, + = right turn, - = left turn) */
  curv: number;
  halfWidth: number;
  /** Cross-slope banking (+ = right side higher than left; rad) */
  bankRad: number;
  /** Dominant road surface at this s */
  surface: Surface;
  /** 0..1 washboard chatter intensity (placed before hairpins & tight braking zones) */
  washboard: number;
  /** 0..1 darkened brake-scrub / gravel-fan wear intensity */
  brakeWear: number;
  /** 0..1 puddle / damp darkness intensity (ford & low valley dips) */
  wetness: number;
  /** Height of raised outer berm on left / right side (m) */
  bermLeft: number;
  bermRight: number;
  /** Local road feature label (for pace/minimap/features) */
  tag?: string;
}

export interface ProcRoute {
  samples: ProcSample[];
  lengthM: number;
  stepM: number;
  fordRanges: { s0: number; s1: number; water: number }[];
  features: { n: number; s: number; name: string; p: [number, number, number] }[];
  crowds: { p: [number, number, number]; rotY: number; radius: number; count: number; variants: string; s: number }[];
}

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), hi);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};
/** Smooth bump 0 -> 1 -> 0 across [s0, s1] */
const bump = (s: number, s0: number, s1: number) => {
  if (s <= s0 || s >= s1) return 0;
  const u = (s - s0) / (s1 - s0);
  return Math.sin(u * Math.PI) ** 2;
};
/** Asymmetric ski-jump / Group B launch crest (ramps up steeply, drops faster on landing side) */
const kicker = (s: number, peakS: number, riseM: number, dropM: number, height: number) => {
  if (s < peakS - riseM || s > peakS + dropM) return 0;
  if (s <= peakS) {
    const u = (s - (peakS - riseM)) / riseM;
    return height * Math.sin(u * Math.PI * 0.5) ** 1.6;
  }
  const u = (s - peakS) / dropM;
  return height * Math.cos(u * Math.PI * 0.5) ** 1.35;
};

/** Deterministic hash noise [-1, 1] */
export function hash2(x: number, z: number): number {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453123;
  return (n - Math.floor(n)) * 2 - 1;
}

/** Smooth 2D value noise [-1, 1] */
export function noise2(x: number, z: number): number {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi), b = hash2(xi + 1, zi), c = hash2(xi, zi + 1), d = hash2(xi + 1, zi + 1);
  return lerp(lerp(a, b, u), lerp(c, d, u), v);
}

export function fbm2(x: number, z: number): number {
  return noise2(x, z) * 0.58 + noise2(x * 2.03 + 11.7, z * 2.03 - 4.3) * 0.28 + noise2(x * 4.11 - 7.1, z * 4.11 + 9.2) * 0.14;
}

/**
 * Curvature schedule (rad/m, + = right, - = left) over 2760 m:
 * engineered for explosive rally rhythm — fast straights slamming into square turns,
 * double hairpins, narrow chicane squeezes, blind crests, and sweeping finales.
 */
function curvatureAt(s: number): number {
  const turn = (s0: number, s1: number, peakRadPerM: number) => {
    if (s <= s0 || s >= s1) return 0;
    const u = (s - s0) / (s1 - s0);
    return peakRadPerM * Math.sin(u * Math.PI) ** 1.35;
  };
  let k = 0;
  // 1) Launch straight with fast sweeper right into birch chicane
  k += turn(155, 225, 0.011);
  k += turn(255, 315, -0.028); // quick flick left
  k += turn(320, 385, 0.032);  // hard flick right
  // 2) Square right at the farm hairpin
  k += turn(435, 505, 0.042);
  // 3) Slight kink climbing into the triple-crest roller coaster
  k += turn(585, 650, -0.012);
  k += turn(740, 815, 0.013);
  // 4) Steep switchback hairpin gorge: BIG left hairpin -> short sprint -> BIG right hairpin
  k += turn(965, 1035, -0.056); // ~180° hairpin left
  k += turn(1110, 1185, 0.055); // ~180° hairpin right
  // 5) Valley patched-tarmac blast & ford sweeper
  k += turn(1280, 1365, -0.014);
  k += turn(1460, 1545, 0.018);
  // 6) Tight canyon S-bends (aggressive left-right-left)
  k += turn(1610, 1680, -0.039);
  k += turn(1715, 1785, 0.041);
  k += turn(1820, 1885, -0.034);
  // 7) Fast logging lane with sweeping kinks into mega-jumps
  k += turn(1990, 2070, 0.015);
  k += turn(2160, 2225, -0.018);
  // 8) Final technical switchback right -> flat-out launch sprint to finish
  k += turn(2355, 2425, 0.051);
  k += turn(2490, 2555, -0.016);
  return k;
}

/**
 * Exaggerated Group B elevation profile with dramatic ski-jump crests, compressions,
 * steep switchback plunge, valley ford dip, and final launch hill.
 */
function elevationAt(s: number): number {
  let y = 26;
  // Subtle long-wavelength valley rolling
  y += Math.sin(s * 0.0042) * 8.5 + Math.cos(s * 0.0091 + 0.6) * 4.2;
  // 1) Twin launch mini-yumps right off the start
  y += kicker(s, 115, 32, 26, 1.9);
  y += kicker(s, 195, 30, 25, 2.5);
  // 2) Climb up to the blind crest after square right
  y += bump(s, 470, 620) * 5.8;
  y += kicker(s, 545, 32, 28, 3.2);
  // 3) TRIPLE-CREST GROUP B YUMPS (huge floaty airtime!)
  y += kicker(s, 665, 34, 30, 3.6);
  y += kicker(s, 770, 34, 30, 4.3);
  y += kicker(s, 880, 36, 32, 4.8);
  // 4) Plunge down into switchback hairpin gorge
  y -= smooth((s - 930) / 150) * 9.5;
  y += smooth((s - 1180) / 155) * 4.8;
  // 5) Valley tarmac dip & water splash ford
  y -= bump(s, 1380, 1510) * 4.2;
  // 6) Off-camber jump crest entering canyon S-bends
  y += kicker(s, 1575, 30, 26, 3.0);
  y += kicker(s, 1700, 24, 22, 1.8);
  // 7) Climb & TWIN DOWNHILL MEGA-JUMPS in the logging forest
  y += bump(s, 1900, 2140) * 7.8;
  y += kicker(s, 2045, 34, 34, 4.4);
  y += kicker(s, 2225, 34, 36, 5.1);
  // 8) Final sprint crest straight under the finish gantry
  y += kicker(s, 2605, 34, 30, 3.3);
  return y;
}

/**
 * Gritty road surface roughness offset (m) at road coordinates (s, lat).
 * Includes twin packed tire ruts, slightly proud center crown, washboard ripples before hairpins,
 * potholes, and raised outer corner berms.
 */
export function roadProfileOffset(sample: ProcSample, lat: number): number {
  const hw = sample.halfWidth;
  const absLat = Math.abs(lat);
  const edgeU = clamp(absLat / Math.max(1, hw), 0, 1.5);

  // Subtle organic crown + twin worn tire ruts centered at ±1.18 m
  const rutL = Math.exp(-(((lat + 1.18) / 0.58) ** 2));
  const rutR = Math.exp(-(((lat - 1.18) / 0.58) ** 2));
  const crown = 0.08 * (1 - clamp(edgeU, 0, 1) ** 2);
  const ruts = -0.105 * (rutL + rutR) * (sample.surface === 'tarmac' ? 0.25 : 1);

  // Cross-slope banking (superelevated outer edges on sharp turns)
  const bank = Math.sin(sample.bankRad) * clamp(lat, -hw, hw);

  // Exaggerated frequency-layered road noise (bumps, undulations, root hits)
  const tarmacScale = sample.surface === 'tarmac' ? 0.25 : 1;
  const layered =
    (Math.sin(sample.s * 0.29 + lat * 0.4) * 0.045
      + Math.sin(sample.s * 0.67 - lat * 0.55) * 0.028
      + noise2(sample.s * 0.16, lat * 0.45) * 0.065) * tarmacScale;

  // Braking-zone washboard chatter right before hairpins / square turns
  const washboard = sample.washboard * Math.sin(sample.s * 2.15) * 0.068 * clamp(1 - edgeU * 0.4, 0.2, 1);

  // Occasional potholes & drainage cuts on gravel/dirt
  let pothole = 0;
  if (sample.surface !== 'tarmac' && absLat < hw * 0.85) {
    const p = noise2(sample.s * 0.085 + 3.1, lat * 0.32 - 2.4);
    if (p > 0.66) pothole = -((p - 0.66) / 0.34) * 0.13;
  }

  // Raised gritty gravel/dirt berms just outside sharp corners (you can visually lean into them!)
  let berm = 0;
  if (lat < -hw * 0.82 && sample.bermLeft > 0) {
    const bu = clamp((-lat - hw * 0.82) / 1.9, 0, 1);
    berm = sample.bermLeft * Math.sin(bu * Math.PI);
  } else if (lat > hw * 0.82 && sample.bermRight > 0) {
    const bu = clamp((lat - hw * 0.82) / 1.9, 0, 1);
    berm = sample.bermRight * Math.sin(bu * Math.PI);
  }

  return crown + ruts + bank + layered + washboard + pothole + berm;
}

export const FINLAND_GB_ID = 'finland_gb';
export const FINLAND_GB_LENGTH = 2760;

export function generateFinlandGBRoute(stepM = 2): ProcRoute {
  const n = Math.floor(FINLAND_GB_LENGTH / stepM) + 1;
  const samples: ProcSample[] = [];
  let x = 0, z = 0, yaw = 0;

  // Precompute curvature & braking-zone intensity
  const curvs = new Float32Array(n);
  for (let i = 0; i < n; i++) curvs[i] = curvatureAt(i * stepM);

  const fordRanges = [{ s0: 1418, s1: 1474, water: 21.1 }];

  for (let i = 0; i < n; i++) {
    const s = i * stepM;
    const k = curvs[i];
    if (i > 0) {
      yaw += k * stepM;
      x += Math.cos(yaw) * stepM;
      z += Math.sin(yaw) * stepM;
    }
    const tx = Math.cos(yaw), tz = Math.sin(yaw);
    const rx = -tz, rz = tx;
    const y = elevationAt(s);

    // Tight gritty width: 6.2 m – 7.4 m (slightly wider right through hairpins for dramatic slides!)
    const absK = Math.abs(k);
    const pinch = bump(s, 250, 385) * 0.45 + bump(s, 1940, 2180) * 0.45;
    const halfWidth = clamp(3.35 + absK * 9.5 - pinch * 0.35, 3.05, 4.05);

    // Look ahead for upcoming sharp corner -> washboard chatter + brake wear!
    let aheadK = 0;
    for (let d = 10; d <= 52; d += 6) {
      const idx = Math.min(n - 1, Math.round((s + d) / stepM));
      aheadK = Math.max(aheadK, Math.abs(curvs[idx]));
    }
    const washboard = clamp((aheadK - 0.022) / 0.028, 0, 1) * (0.45 + 0.55 * Math.sin(s * 0.14) ** 2);
    const brakeWear = clamp((aheadK - 0.018) / 0.032, 0, 1);

    // Mixed surfaces for real tactile variety!
    let surface: Surface = 'gravel';
    if (s >= 1255 && s < 1412) surface = 'tarmac';      // surprise cracked tarmac valley blast!
    else if (s >= 1412 && s < 1525) surface = 'dirt';    // wet muddy valley & splash zone
    else if (s >= 1915 && s < 2280) surface = 'dirt';    // gritty rutted logging track!

    const wetness = bump(s, 1395, 1525) * 0.95;

    // Banking into fast corners; sneaky slight off-camber on canyon crest at 1560-1630
    let bankRad = clamp(k * 2.1, -0.095, 0.095);
    if (s > 1550 && s < 1640) bankRad = -0.065; // off-camber bite!

    // Raised outer berms on sharp corners so players see where to lean the rear
    const bermLeft = k > 0.020 ? clamp((k - 0.020) / 0.032, 0, 1) * 0.85 : 0;
    const bermRight = k < -0.020 ? clamp((-k - 0.020) / 0.032, 0, 1) * 0.85 : 0;

    samples.push({
      s, x, y, z, tx, tz, rx, rz, curv: k, halfWidth, bankRad,
      surface, washboard, brakeWear, wetness, bermLeft, bermRight,
    });
  }

  // Clamp ford water height cleanly just above the valley road surface
  const fordMid = samples[Math.round(1446 / stepM)];
  fordRanges[0].water = fordMid.y + 0.14;

  const featureDefs: [number, string][] = [
    [40, 'village launch'],
    [195, 'twin launch yumps'],
    [320, 'birch chicane squeeze'],
    [470, 'square right hairpin'],
    [665, 'triple-crest roller coaster'],
    [1000, 'left gorge hairpin'],
    [1145, 'right gorge hairpin'],
    [1310, 'patched tarmac valley blast'],
    [1445, 'muddy water splash'],
    [1680, 'canyon off-camber S-bends'],
    [2045, 'logging track mega-jump'],
    [2225, 'big downhill ski-jump'],
    [2390, 'final hairpin'],
    [2605, 'flat-out finish crest'],
  ];

  const features = featureDefs.map(([s, name], idx) => {
    const sm = samples[clamp(Math.round(s / stepM), 0, n - 1)];
    return { n: idx + 1, s, name, p: [sm.x, sm.y, sm.z] as [number, number, number] };
  });

  // Spectator crowds strictly well outside the road (halfWidth + 5.5 m minimum clearance!)
  const crowdSpots: [number, number, number][] = [
    [120, 1, 18], [210, -1, 16], [475, 1, 24], [670, -1, 22], [785, 1, 20],
    [895, -1, 22], [1005, -1, 24], [1150, 1, 24], [1445, 1, 18], [1725, -1, 18],
    [2050, 1, 22], [2235, -1, 26], [2395, 1, 22], [2615, -1, 20],
  ];
  const crowds = crowdSpots.map(([s, side, count]) => {
    const sm = samples[clamp(Math.round(s / stepM), 0, n - 1)];
    const off = sm.halfWidth + 6.8;
    const px = sm.x + sm.rx * side * off;
    const pz = sm.z + sm.rz * side * off;
    const yawToRoad = Math.atan2(sm.z - pz, sm.x - px);
    return {
      p: [px, sm.y + 0.5, pz] as [number, number, number],
      rotY: -yawToRoad,
      radius: 5.5,
      count,
      variants: 'both',
      s,
    };
  });

  return {
    samples,
    lengthM: FINLAND_GB_LENGTH,
    stepM,
    fordRanges,
    features,
    crowds,
  };
}

/**
 * Evaluate continuous terrain height around the route using the nearest precomputed sample(s),
 * returning blended ground height, road distance, and sample reference.
 */
export function roadToTerrainHeight(route: ProcRoute, x: number, z: number, approxIdx: number): {
  y: number;
  dist: number;
  lat: number;
  sample: ProcSample;
} {
  const S = route.samples;
  const n = S.length;
  let best = clamp(approxIdx, 0, n - 1);
  let bestD2 = Infinity;
  const lo = Math.max(0, best - 28);
  const hi = Math.min(n - 1, best + 28);
  for (let i = lo; i <= hi; i++) {
    const dx = x - S[i].x, dz = z - S[i].z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = i;
    }
  }
  const sm = S[best];
  const lat = (x - sm.x) * sm.rx + (z - sm.z) * sm.rz;
  const dist = Math.sqrt(bestD2);
  const hw = sm.halfWidth;
  if (Math.abs(lat) <= hw + 1.8) {
    return { y: sm.y + roadProfileOffset(sm, lat), dist, lat, sample: sm };
  }
  // Smooth blend out from gritty verge/berm into rolling Finnish hills + rocky banks
  const edge = Math.abs(lat) - (hw + 1.8);
  const blend = smooth(edge / 14);
  const hill = fbm2(x * 0.015, z * 0.015) * 18 + fbm2(x * 0.055 + 7, z * 0.055 - 3) * 4.5;
  // Slightly steeper valley walls in the switchback gorge & canyon S-bends
  const canyonWall = (bump(sm.s, 940, 1230) + bump(sm.s, 1590, 1895)) * clamp(edge * 0.22, 0, 14);
  const shoulderBase = sm.y + roadProfileOffset(sm, Math.sign(lat) * (hw + 1.8));
  const natural = sm.y - 1.2 + Math.abs(hill) * 0.65 + hill * 0.35 + canyonWall;
  return { y: lerp(shoulderBase, natural, blend), dist, lat, sample: sm };
}
