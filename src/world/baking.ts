// Has the ground baked in a worker, so that the page can load the cars in the meantime.
import { bake, valleyOf, type BakedField, type SteppeDem } from './bake';
import { buildCourse, type Course } from './course';

export interface Laid { course: Course; baked: BakedField }

/** At once, on this thread. */
export function layNow(dem: SteppeDem): Laid {
  const course = buildCourse(dem.course, valleyOf(dem));
  return { course, baked: bake(dem, course) };
}

export async function lay(dem: SteppeDem): Promise<Laid> {
  const course = buildCourse(dem.course, valleyOf(dem));
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL('./bakeWorker.ts', import.meta.url), { type: 'module' });
    const baked = await new Promise<BakedField>((done, failed) => {
      worker!.onmessage = ({ data }: MessageEvent<BakedField>) => done(data);
      worker!.onerror = failed;
      const { meta, valley, course: plan } = dem;
      worker!.postMessage([{ meta, valley, course: plan }, course]);
    });
    return { course, baked };
  } catch {
    return { course, baked: bake(dem, course) }; // no workers here: slower, but the same
  } finally {
    worker?.terminate();
  }
}
