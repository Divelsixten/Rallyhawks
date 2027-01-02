// The weather: which one is chosen, and what the air and the ground are like at this moment. Everybody reads it from here,
// the picture through `weatherU`, the simulation through `weather`. The air turns within seconds, the ground takes longer:
// it gets wet, puddles fill, and all of it dries again when the rain is over.
import { uniform } from '../look/shared'; // the objects of steady.ts only get the shared ones in every frame

export type WeatherKind = 'clear' | 'cloudy' | 'fog' | 'rain' | 'storm';
export const WEATHERS: readonly WeatherKind[] = ['clear', 'cloudy', 'fog', 'rain', 'storm'];
export const WEATHER_NAMES: Record<WeatherKind, string> = { clear: 'Sonnig', cloudy: 'Bewölkt', fog: 'Nebel', rain: 'Regen', storm: 'Gewitter' };

export interface Air {
  /** How much of the sky is shut by clouds: 0 = the photographed evening sky as it is, 1 = no sun at all. */
  cover: number;
  /** Rain falling, 0..1: .55 = steady rain, 1 = cloudburst. */
  rain: number;
  /** Fog on top of the usual haze, 0..1. */
  fog: number;
  /** 1 = the usual breeze. */
  wind: number;
  /** Lightning and thunder, 0..1. */
  thunder: number;
}
export const AIRS: Record<WeatherKind, Air> = {
  clear: { cover: 0, rain: 0, fog: 0, wind: 1, thunder: 0 },
  cloudy: { cover: .8, rain: 0, fog: .08, wind: 1.3, thunder: 0 },
  fog: { cover: .9, rain: 0, fog: 1, wind: .4, thunder: 0 },
  rain: { cover: .95, rain: .55, fog: .25, wind: 1.5, thunder: 0 },
  storm: { cover: 1, rain: 1, fog: .35, wind: 2.4, thunder: 1 },
};
const KEYS = ['cover', 'rain', 'fog', 'wind', 'thunder'] as const;
/** Seconds: for the air to turn, for dry ground to get wet and puddles to fill in a cloudburst, and for both to dry. */
const TURN = 6, SOAK = 9, FILL = 30, DRY = 100, DRAIN = 200;
/** What wetness and puddles end at in this rain. */
const full = (rain: number): number => Math.min(1, rain * 1.5);

/** The same for shaders; all 0 (wind 1) in clear weather. */
export const weatherU = { cover: uniform(0), rain: uniform(0), fog: uniform(0), wind: uniform(1), thunder: uniform(0), wet: uniform(0), puddles: uniform(0), flash: uniform(0) };

export class WeatherState {
  kind: WeatherKind = 'clear';
  /** The air now, on its way to AIRS[kind]. */
  readonly air: Air = { ...AIRS.clear };
  /** Film of water on everything under the sky, 0..1. */
  wet = 0;
  /** How full the puddles are, 0..1. */
  puddles = 0;
  /** Light of a flash of lightning, 0..1, over in a few tenths of a second. */
  flash = 0;
  /** A flash `far` metres away: its thunder is heard far / 340 s later. */
  onFlash: (far: number) => void = () => {};
  private next = 4;
  private again = 0;

  constructor(private readonly r: () => number = Math.random) {}

  /** `at once`: as if it had been like that for hours. */
  set(kind: WeatherKind, atOnce = false): void {
    this.kind = kind;
    if (!atOnce) return;
    Object.assign(this.air, AIRS[kind]);
    this.wet = this.puddles = full(this.air.rain);
    this.flash = 0;
    this.show();
  }

  step(dt: number): void {
    const to = AIRS[this.kind], { air } = this;
    for (const k of KEYS) {
      const d = to[k] - air[k];
      air[k] = Math.abs(d) < .002 ? to[k] : air[k] + d * (1 - Math.exp(-dt * 3 / TURN));
    }
    const end = full(air.rain), sun = 1 - .6 * air.cover;
    this.wet = this.wet < end ? Math.min(end, this.wet + dt * air.rain / SOAK) : Math.max(end, this.wet - dt * sun / DRY);
    this.puddles = this.puddles < end ? Math.min(end, this.puddles + dt * air.rain / FILL) : Math.max(end, this.puddles - dt * sun / DRAIN);
    this.flash = Math.max(0, this.flash - dt * 5);
    if (air.thunder > .5) {
      this.next -= dt;
      // a flash flickers two or three times
      if (this.again > 0 && this.flash < .3) { this.again--; this.flash = .5 + .5 * this.r(); }
      if (this.next <= 0) {
        this.next = 5 + 14 * this.r();
        this.again = Math.floor(3 * this.r());
        this.flash = 1;
        this.onFlash(300 + 3500 * this.r() ** 1.5);
      }
    }
    this.show();
  }

  private show(): void {
    for (const k of KEYS) weatherU[k].value = this.air[k];
    weatherU.wet.value = this.wet;
    weatherU.puddles.value = this.puddles;
    weatherU.flash.value = this.flash;
  }
}

/** The one of the game. */
export const weather = new WeatherState();

const KEPT = 'rallyhawks.weather';
const known = (s: string | null): s is WeatherKind => (WEATHERS as readonly (string | null)[]).includes(s);
/** `?weather=rain`, or what was chosen last time. */
export function firstWeather(params: URLSearchParams): WeatherKind {
  const asked = params.get('weather');
  if (known(asked)) return asked;
  try { const kept = localStorage.getItem(KEPT); return known(kept) ? kept : 'clear'; } catch { return 'clear'; }
}
export function chooseWeather(kind: WeatherKind): void {
  weather.set(kind);
  try { localStorage.setItem(KEPT, kind); } catch { /* private window */ }
}
