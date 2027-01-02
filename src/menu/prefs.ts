// Persisted menu preferences, car catalog helpers, stages, and credits data.
import type { CarData } from '../data';
import type { WeatherKind } from '../world/weather';

export type CarId = 'vaz2108';
export type QualityPref = 'auto' | 'low' | 'medium' | 'high';
export type TransmissionPref = 'auto' | 'manual';

export const AVAILABLE_CARS: readonly CarId[] = ['vaz2108'];

export interface MenuPrefs {
  carId: CarId;
  liveryIndex: number;
  quality: QualityPref;
  post: boolean;
  transmission: TransmissionPref;
  tractionAssist: boolean;
  cameraPreset: number;
  muted: boolean;
  masterVolume: number;
}

export const DEFAULT_PREFS: MenuPrefs = {
  carId: 'vaz2108',
  liveryIndex: 0,
  quality: 'auto',
  post: true,
  transmission: 'auto',
  tractionAssist: true,
  cameraPreset: 0,
  muted: false,
  masterVolume: 0.85,
};

const PREFS_KEY = 'rallyhawks.prefs';
const ODO_KEY = 'rallyhawks.odo_m';

function isCarId(v: unknown): v is CarId {
  return v === 'vaz2108';
}

function isQuality(v: unknown): v is QualityPref {
  return v === 'auto' || v === 'low' || v === 'medium' || v === 'high';
}

export function sanitizePrefs(raw: unknown): MenuPrefs {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const vol = typeof o.masterVolume === 'number' && Number.isFinite(o.masterVolume)
    ? Math.min(1, Math.max(0, o.masterVolume))
    : DEFAULT_PREFS.masterVolume;
  const liv = typeof o.liveryIndex === 'number' && Number.isInteger(o.liveryIndex) && o.liveryIndex >= 0
    ? o.liveryIndex
    : 0;
  const cam = typeof o.cameraPreset === 'number' && Number.isInteger(o.cameraPreset) && o.cameraPreset >= 0 && o.cameraPreset <= 1
    ? o.cameraPreset
    : 0;
  return {
    carId: isCarId(o.carId) ? o.carId : DEFAULT_PREFS.carId,
    liveryIndex: liv,
    quality: isQuality(o.quality) ? o.quality : DEFAULT_PREFS.quality,
    post: typeof o.post === 'boolean' ? o.post : DEFAULT_PREFS.post,
    transmission: o.transmission === 'manual' ? 'manual' : 'auto',
    tractionAssist: typeof o.tractionAssist === 'boolean' ? o.tractionAssist : DEFAULT_PREFS.tractionAssist,
    cameraPreset: cam,
    muted: typeof o.muted === 'boolean' ? o.muted : DEFAULT_PREFS.muted,
    masterVolume: Math.round(vol * 100) / 100,
  };
}

export function loadPrefs(): MenuPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? sanitizePrefs(JSON.parse(raw)) : { ...DEFAULT_PREFS };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function savePrefs(prefs: MenuPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(sanitizePrefs(prefs)));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

export function readOdoMeters(): number {
  try {
    const raw = localStorage.getItem(ODO_KEY);
    const n = raw ? Number(raw) : 0;
    return Number.isFinite(n) && n >= 0 ? n : 0;
  } catch {
    return 0;
  }
}

export interface StageEntry {
  id: 'altai';
  name: string;
  region: string;
  lengthKm: number;
  surface: string;
  elevationM: number;
  note: string;
}

export interface RouteSvgData {
  viewBox: string;
  width: number;
  height: number;
  path: string;
  start: [number, number];
  sectors: [number, number][];
}

/** Project real course (x, z) points into a clean SVG loop (same orientation as src/car/tablet.ts). */
export function buildRouteSvg(
  points: readonly [number, number][],
  width = 260,
  height = 200,
  pad = 14,
): RouteSvgData {
  if (points.length < 3) {
    return { viewBox: `0 0 ${width} ${height}`, width, height, path: '', start: [width / 2, height / 2], sectors: [] };
  }
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of points) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  const spanX = Math.max(1, x1 - x0);
  const spanZ = Math.max(1, z1 - z0);
  const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanZ);
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const to = (x: number, z: number): [number, number] => [
    Math.round((width / 2 + (x - cx) * scale) * 10) / 10,
    Math.round((height / 2 + (z - cz) * scale) * 10) / 10,
  ];

  // Compute cumulative arc length on full points to place exact 1/3 and 2/3 sector markers
  let totalLen = 0;
  const cum: number[] = [0];
  for (let i = 1; i <= points.length; i++) {
    const a = points[i - 1], b = points[i % points.length];
    totalLen += Math.hypot(b[0] - a[0], b[1] - a[1]);
    cum.push(totalLen);
  }
  const pointAtFrac = (frac: number): [number, number] => {
    const target = totalLen * frac;
    const idx = Math.max(0, cum.findIndex((d) => d >= target) - 1);
    const p = points[idx % points.length];
    return to(p[0], p[1]);
  };

  const step = Math.max(1, Math.floor(points.length / 210));
  const cmds: string[] = [];
  for (let i = 0; i < points.length; i += step) {
    const [sx, sy] = to(points[i][0], points[i][1]);
    cmds.push(`${i === 0 ? 'M' : 'L'}${sx} ${sy}`);
  }
  cmds.push('Z');

  return {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    path: cmds.join(' '),
    start: to(points[0][0], points[0][1]),
    sectors: [pointAtFrac(1 / 3), pointAtFrac(2 / 3)],
  };
}

export const STAGES: readonly StageEntry[] = [
  {
    id: 'altai',
    name: 'Altai Steppe',
    region: 'Kasachstan · Rundkurs',
    lengthKm: 6.8,
    surface: 'Schotter · Erde · Flussfurt',
    elevationM: 185,
    note: 'Offene Steppe, Waldstücke, Dorfdurchfahrt und eine flache Furt am See.',
  },
];

export interface CarSummary {
  id: CarId;
  name: string;
  group: string;
  drivetrain: string;
  massKg: number;
  torqueNm: number;
  maxRpm: number;
  gears: number;
  topSpeedKmh: number;
  car: CarData;
}

/** Combine car JSON and cars_tuning.json into concise real specs for the Garage UI. */
export function buildCarSummary(
  id: CarId,
  car: CarData,
  tuningJson: Record<string, unknown>,
): CarSummary {
  const defaults = (tuningJson.defaults ?? {}) as Record<string, Record<string, unknown>>;
  const cars = (tuningJson.cars ?? {}) as Record<string, Record<string, Record<string, unknown>>>;
  const entry = cars[id] ?? {};
  const pick = <T>(section: string, key: string, fallback: T): T => {
    const v = entry[section]?.[key] ?? defaults[section]?.[key];
    return (v !== undefined ? v : fallback) as T;
  };
  const ratios = pick<number[]>('gearbox', 'ratios', [3.2, 2.15, 1.55, 1.2, 1]);
  return {
    id,
    name: car.name.replace(/\b\w/g, (c) => c.toUpperCase()),
    group: `Gruppe ${car.group.toUpperCase()}`,
    drivetrain: pick<string>('drivetrain', 'type', 'FWD'),
    massKg: pick<number>('body', 'mass_kg', 950),
    torqueNm: pick<number>('engine', 'max_torque_nm', 180),
    maxRpm: pick<number>('engine', 'max_rpm', 7500),
    gears: ratios.length,
    topSpeedKmh: pick<number>('gearbox', 'redline_top_speed_kmh', 170),
    car,
  };
}

export interface LaunchConfig {
  stageId: 'altai';
  weather: WeatherKind;
  prefs: MenuPrefs;
}

export interface CreditGroup {
  category: string;
  items: readonly { title: string; author: string; license: string }[];
}

/** Attribution moved out of the boot screen and aligned with CREDITS.md. */
export const CREDITS: readonly CreditGroup[] = [
  {
    category: 'Fahrzeug & Cockpit',
    items: [
      { title: 'VAZ-2108 Rally (3D-Modell)', author: 'matthew0451 (Sketchfab)', license: 'CC BY-NC 4.0' },
      { title: 'Halle „Garage / Warehouse“', author: 'Dogus ß ô â (Sketchfab)', license: 'CC BY 4.0' },
      { title: 'Werkzeugwagen und Reifen „Realistic Car Garage – Cinematic Automotive“', author: 'Sagar Modi (Sketchfab)', license: 'CC BY 4.0' },
      { title: 'Kabinen-Oberflächen (9 Scans)', author: 'Rob Tuytel, Rohit Seervi, Charlotte Baglioni, Dario Barresi, Dimitrios Savva, colormass, Rico Cilliers (Poly Haven)', license: 'CC0' },
      { title: 'Glasschaden-Referenz', author: 'Foto-Referenz von Jose A. Bernat Bacete (Getty Images)', license: 'Nur Vorlage' },
    ],
  },
  {
    category: 'Dorf, Flugplatz & Figuren',
    items: [
      { title: 'Dorf-Modelle (Kamaz 5330, UAZ 452, Moskvich 407, Niva, MTZ-80, Bushaltestelle, Büste)', author: 'Brout, mamont nikita, Livagof, T 150, GameDev Nick, EvilCPU (Sketchfab)', license: 'CC BY 4.0' },
      { title: 'Flugzeug „An2“', author: 'manilov.ap (Sketchfab)', license: 'CC BY 4.0' },
      { title: 'Fahrer „Vazhan Zero“', author: 'Samuel Taiwo (Sketchfab)', license: 'CC BY 4.0' },
      { title: 'Beifahrer „Tung Sahur“', author: 'Alex CGW (Sketchfab)', license: 'CC BY 4.0' },
      { title: 'Pferde „Akhal-Teke Stallion“', author: 'Animal Animator, animalanimator.com (Sketchfab)', license: 'CC BY 4.0' },
    ],
  },
  {
    category: 'Landschaft, Natur & Audio',
    items: [
      { title: 'Steine & Felsen (5 Scans)', author: 'Rico Cilliers, Greg Zaal, Jenelle van Heerden, Dario Barresi (Poly Haven)', license: 'CC0' },
      { title: 'Himmel „Table Mountain 1 (Pure Sky)“', author: 'Greg Zaal, Jarod Guest (Poly Haven)', license: 'CC0' },
      { title: 'Rinde, Fichtenzweige & Gras', author: 'Rob Tuytel, Dimitrios Savva, Charlotte Baglioni, Rico Cilliers (Poly Haven)', license: 'CC0' },
      { title: 'Höhendaten & Berg-Panorama', author: 'Terrain Tiles on AWS (Mapzen/Tilezen · USGS SRTM/GMTED2010 · NOAA ETOPO1)', license: 'Open Data' },
      { title: 'Aufprall-Sounds (Archiv)', author: 'Kenney & OpenGameArt (game-sound-effects)', license: 'CC0' },
    ],
  },
];
