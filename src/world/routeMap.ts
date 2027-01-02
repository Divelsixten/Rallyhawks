// The one drawing of the lap: the menu, the loading screen and the co-driver's tablet all show this line, start and thirds.
export type Point = readonly [number, number];

export interface RouteMap {
  /** From the world's metres to the picture's pixels. */
  to: (x: number, z: number) => [number, number];
  /** The lap as a closed line, in pixels. */
  line: [number, number][];
  start: [number, number];
  /** Where the second and the last third begin. */
  sectors: [number, number][];
}

/** `points` are the control points of the course file, in driving order. North is up, as on the track. */
export function routeMap(points: readonly Point[], width: number, height: number, pad: number): RouteMap {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of points) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const scale = Math.min((width - pad * 2) / Math.max(1, x1 - x0), (height - pad * 2) / Math.max(1, z1 - z0));
  const to = (x: number, z: number): [number, number] => [width / 2 + (x - (x0 + x1) / 2) * scale, height / 2 + (z - (z0 + z1) / 2) * scale];
  const far = [0];
  points.forEach(([x, z], i) => { const [u, v] = points[(i + 1) % points.length]; far.push(far[i] + Math.hypot(u - x, v - z)); });
  const at = (share: number): [number, number] => to(...points[far.findIndex((d) => d >= far[points.length] * share) % points.length]);
  return { to, line: points.map(([x, z]) => to(x, z)), start: to(...points[0]), sectors: [at(1 / 3), at(2 / 3)] };
}

export interface RouteSvgData {
  viewBox: string;
  width: number;
  height: number;
  path: string;
  start: [number, number];
  sectors: [number, number][];
}

/** The same map as a line for an SVG. */
export function buildRouteSvg(points: readonly Point[], width = 260, height = 200, pad = 14): RouteSvgData {
  const round = ([x, y]: [number, number]): [number, number] => [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
  const size = { viewBox: `0 0 ${width} ${height}`, width, height };
  if (points.length < 3) return { ...size, path: '', start: [width / 2, height / 2], sectors: [] };
  const map = routeMap(points, width, height, pad);
  const path = `${map.line.map((p, i) => `${i ? 'L' : 'M'}${round(p).join(' ')}`).join(' ')} Z`;
  return { ...size, path, start: round(map.start), sectors: map.sectors.map(round) };
}
