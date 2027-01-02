// Quality tiers for the post-processing, shadows, and grass density.
import type { PostQuality } from './post';

export interface PlantQuality {
  /** Scales the plant spacing: 1 = full density, 1.5 = under half the plants. */
  spacing: number;
  /** Scales how far the grass layers reach. */
  reach: number;
  /** Plain shapes for reed and the small things on the road, coarser soil away from the car. */
  plain?: boolean;
  /** How far trees throw shadows, as a share of 135 m: no shorter than the shadow map reaches. */
  shade?: number;
}

export interface Quality extends PostQuality {
  /** Size of the lake's mirror, as a share of the screen's width and height. */
  mirror: number;
  /** The car's own mirrors: width of the inner one's picture (pixels), and every how many frames one of them is drawn anew (0 = never). */
  behind: { wide: number; every: number };
  shadowMap: number;
  shadowFar: number;
  plants: PlantQuality;
  /** Most pixels of the picture per pixel of the page, where the tier was chosen by hand. */
  pixels: number;
  /** Chosen by hand it may draw at this share of the pixels when the computer is too slow. */
  least: number;
}

// no tier blurs by depth: with the game's cameras only what hangs right at the lens would show it, and it costs every pixel
export const QUALITY: Record<string, Quality> = {
  high: {
    ao: 0.5, aoSamples: 10, dofTaps: 0, shaftTaps: 20, mirrorSteps: 14, bloom: true, msaa: 4, cascades: 2, nightCascades: 1, headlightShadows: false,
    shadowMap: 2048, shadowFar: 170, scale: 1, postFog: false, mirror: .5, behind: { wide: 512, every: 2 }, plants: { spacing: 1, reach: 1 }, pixels: 1.5, least: .7,
  },
  medium: {
    ao: 0.5, aoSamples: 8, dofTaps: 0, shaftTaps: 14, mirrorSteps: 10, bloom: true, msaa: 0, cascades: 2, nightCascades: 1, headlightShadows: false,
    shadowMap: 2048, shadowFar: 150, scale: 1, postFog: false, mirror: .42, behind: { wide: 448, every: 2 }, plants: { spacing: 1.2, reach: 0.82 }, pixels: 1.5, least: .7,
  },
  low: {
    ao: 0, aoSamples: 8, dofTaps: 0, shaftTaps: 9, mirrorSteps: 6, bloom: false, msaa: 0, cascades: 1, nightCascades: 1, headlightShadows: false,
    shadowMap: 1024, shadowFar: 120, scale: 1, postFog: true, mirror: .33, behind: { wide: 352, every: 3 }, plants: { spacing: 1.3, reach: 0.64, plain: true }, pixels: 1.25, least: .55,
  },
  /** For old computers: what the eye follows while driving stays, the rest is thinner and nearer. */
  minimal: {
    ao: 0, aoSamples: 8, dofTaps: 0, shaftTaps: 0, mirrorSteps: 0, bloom: false, msaa: 0, cascades: 1, nightCascades: 1, headlightShadows: false,
    shadowMap: 512, shadowFar: 60, scale: 1, postFog: true, mirror: .2, behind: { wide: 192, every: 0 }, plants: { spacing: 2.2, reach: .42, plain: true, shade: .5 }, pixels: 1, least: .55,
  },
};

export const TIERS = Object.keys(QUALITY);
/** One of the tiers that save wherever it hardly shows. */
export const modest = (tier: string): boolean => !!QUALITY[tier]?.plants.plain;

/** Pixels of the picture per pixel of the page. `tier`: chosen by hand, null = found by itself. Only a graphics card of its own fills a fine screen entirely. */
export function pixelRatio(tier: string | null, ownCard: boolean, screen = devicePixelRatio): number {
  const most = tier && (modest(tier) || !ownCard) ? QUALITY[tier]?.pixels ?? 2 : ownCard ? 2 : 1.5;
  return Math.min(screen, most);
}
