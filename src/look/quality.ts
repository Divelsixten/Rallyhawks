// Quality tiers for the post-processing, shadows, and grass density.
import type { PostQuality } from './post';

export interface PlantQuality {
  /** Scales the plant spacing: 1 = full density, 1.5 = under half the plants. */
  spacing: number;
  /** Scales how far the grass layers reach. */
  reach: number;
  /** Plain shapes for reed and the small things on the road, coarser soil away from the car. */
  plain?: boolean;
}

export interface Quality extends PostQuality {
  /** Size of the lake's mirror, as a share of the screen's width and height. */
  mirror: number;
  shadowMap: number;
  shadowFar: number;
  plants: PlantQuality;
}

export const QUALITY: Record<string, Quality> = {
  high: {
    ao: 0.5, aoSamples: 12, dofTaps: 12, shaftTaps: 20, mirrorSteps: 14, bloom: true, msaa: 4, cascades: 2, nightCascades: 1, headlightShadows: false,
    shadowMap: 2048, shadowFar: 170, scale: 1, postFog: false, mirror: .5, plants: { spacing: 1, reach: 1 },
  },
  medium: {
    ao: 0.5, aoSamples: 8, dofTaps: 8, shaftTaps: 14, mirrorSteps: 10, bloom: true, msaa: 0, cascades: 2, nightCascades: 1, headlightShadows: false,
    shadowMap: 2048, shadowFar: 150, scale: 1, postFog: false, mirror: .42, plants: { spacing: 1.2, reach: 0.82 },
  },
  low: {
    ao: 0, aoSamples: 8, dofTaps: 0, shaftTaps: 9, mirrorSteps: 6, bloom: false, msaa: 0, cascades: 1, nightCascades: 1, headlightShadows: false,
    shadowMap: 1024, shadowFar: 120, scale: 1, postFog: true, mirror: .33, plants: { spacing: 1.3, reach: 0.64, plain: true },
  },
};

export const TIERS = Object.keys(QUALITY);
