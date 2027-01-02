// Persisted menu preferences, car catalog helpers, stages, and credits data.
import type { CarData } from '../data';
import type { Room } from '../net/peer';
import type { WeatherKind } from '../world/weather';

export type CarId = 'vaz2108' | 'fulvia' | 'falcon';
export const QUALITY_PREFS = ['auto', 'minimal', 'low', 'medium', 'high'] as const;
export type QualityPref = typeof QUALITY_PREFS[number];
export const QUALITY_LABELS: Record<QualityPref, string> = { auto: 'Auto', minimal: 'Sehr niedrig', low: 'Niedrig', medium: 'Mittel', high: 'Hoch' };
export type TransmissionPref = 'auto' | 'manual';

export const AVAILABLE_CARS: readonly CarId[] = ['vaz2108', 'fulvia', 'falcon'];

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
  coDriver: boolean;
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
  coDriver: true,
};

const PREFS_KEY = 'rallyhawks.prefs';
const ODO_KEY = 'rallyhawks.odo_m';

export function isCarId(v: unknown): v is CarId {
  return (AVAILABLE_CARS as readonly unknown[]).includes(v);
}

function isQuality(v: unknown): v is QualityPref {
  return (QUALITY_PREFS as readonly unknown[]).includes(v);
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
    coDriver: typeof o.coDriver === 'boolean' ? o.coDriver : DEFAULT_PREFS.coDriver,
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

export { buildRouteSvg, type RouteSvgData } from '../world/routeMap';

export interface StageEntry {
  id: 'altai';
  name: string;
  region: string;
  lengthKm: number;
  surface: string;
  elevationM: number;
  note: string;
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
  /** The race is driven with those in this room. */
  room?: Room;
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
      { title: 'Lancia Fulvia Rallye (3D-Modell, Cockpit ergänzt)', author: 'Floppy (Sketchfab)', license: 'CC BY-NC 4.0' },
      { title: 'Ford Falcon XB GT Safari (Basis: Max’s Interceptor)', author: 'Chris Kuhn & Sven Neubert (BlendSwap #79776)', license: 'CC BY 3.0' },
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
