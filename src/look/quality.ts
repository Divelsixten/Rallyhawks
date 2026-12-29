// Quality tiers for the post-processing, shadows, and grass density.
import type { PostQuality } from './post';

export interface Quality extends PostQuality {
  shadowMap: number;
  shadowFar: number;
  /** Grass clump grid resolution per side (grid*grid clumps around the car). */
  grassGrid: number;
}

export const QUALITY: Record<string, Quality> = {
  high: {
    ao: 0.5, aoSamples: 12, dofTaps: 12, bloom: true, msaa: 4, cascades: 3, nightCascades: 1, headlightShadows: false,
    shadowMap: 2048, shadowFar: 170, scale: 1, postFog: false, grassGrid: 220,
  },
  medium: {
    ao: 0.5, aoSamples: 8, dofTaps: 8, bloom: true, msaa: 0, cascades: 2, nightCascades: 1, headlightShadows: false,
    shadowMap: 2048, shadowFar: 150, scale: 1, postFog: false, grassGrid: 168,
  },
  low: {
    ao: 0, aoSamples: 8, dofTaps: 0, bloom: false, msaa: 0, cascades: 1, nightCascades: 1, headlightShadows: false,
    shadowMap: 1024, shadowFar: 120, scale: 1, postFog: true, grassGrid: 120,
  },
};

export const TIERS = Object.keys(QUALITY);
