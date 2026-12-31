// Fine scratches in the front windows, and the arcs the wipers have ground into the windscreen. Like in a real car they
// are all but invisible until the sun shines through: then those that lie across the light flash up, as rings around it.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dot, float, max, modelWorldMatrix, normalize, positionWorld, pow, saturate, smoothstep, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import { fogU } from '../look/fog';
import type { N, V2, V3, V4 } from '../world/vegetation';

/** Metres one repeat of the scratches covers. */
const TILE = .42;
/** Where the sun strip begins, up along the glass (m). */
const STRIP = .474;
/** The wipers' axles (right of the middle, up along the glass) and the part of the circle their blades touch (m). */
const WIPERS = [[-.557, .02, .2, .665], [.003, .02, .19, .606]] as const;

/** red, green: which way a scratch runs, as cos and sin of twice its angle; blue: how deep it is. */
function scratches(r: () => number): THREE.CanvasTexture {
  const S = 1024, c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgb(128,128,0)';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 2600; i++) {
    const a = r() * Math.PI, bend = (r() - .5) * .5, long = 14 + r() ** 3 * 260, x = r() * S, y = r() * S, deep = 60 + r() ** 3 * 195;
    g.strokeStyle = `rgb(${128 + 127 * Math.cos(2 * a)},${128 + 127 * Math.sin(2 * a)},${deep})`;
    g.lineWidth = .7 + r() * .9;
    for (const ox of [0, -S, S]) for (const oy of [0, -S, S]) {
      if (x + ox < -300 || x + ox > S + 300 || y + oy < -300 || y + oy > S + 300) continue;
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      // the canvas runs down, the glass up
      g.quadraticCurveTo(x + ox + Math.cos(a) * long / 2 - Math.sin(a) * long * bend * .2, y + oy - Math.sin(a) * long / 2 - Math.cos(a) * long * bend * .2, x + ox + Math.cos(a) * long, y + oy - Math.sin(a) * long);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** The front panes of a car's glass, a few millimetres inside it. `glass` must stand in the car's own coordinates. */
export function scratchedGlass(glass: THREE.Mesh, r: () => number = Math.random): THREE.Mesh {
  glass.updateWorldMatrix(true, false);
  const from = glass.geometry, at = from.getAttribute('position'), index = from.index!, pos: number[] = [], uv: number[] = [], T: number[] = [], B: number[] = [], wiped: number[] = [];
  const p = [0, 1, 2].map(() => new THREE.Vector3()), n = new THREE.Vector3(), e = new THREE.Vector3(), mid = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), seen = new Set<string>();
  const low = new THREE.Vector3(.822, .941, 0);
  for (let i = 0; i < index.count; i += 3) {
    p.forEach((v, k) => v.fromBufferAttribute(at, index.getX(i + k)).applyMatrix4(glass.matrixWorld));
    mid.copy(p[0]).add(p[1]).add(p[2]).divideScalar(3);
    n.subVectors(p[1], p[0]).cross(e.subVectors(p[2], p[0])).normalize();
    const key = mid.toArray().map((v) => v.toFixed(3)).join(); // both sides of a pane may be there
    if (mid.x < -.45 || seen.has(key)) continue;
    seen.add(key);
    const front = Math.abs(n.x) > Math.abs(n.z);
    if (front) { t.set(0, 0, 1); b.set(-.559, .394, 0).normalize(); } else { t.set(1, 0, 0); b.set(0, 1, 0); }
    e.set(-.1, .95, 0).sub(mid);
    if (e.dot(n) < 0) n.negate();
    for (const v of p) {
      uv.push(front ? v.z : v.x, front ? e.subVectors(v, low).dot(b) : v.y);
      v.addScaledVector(n, .004);
      pos.push(...v.toArray());
      T.push(...t.toArray());
      B.push(...b.toArray());
      wiped.push(front ? 1 : 0);
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, list, size] of [['position', pos, 3], ['uv', uv, 2], ['aRight', T, 3], ['aUp', B, 3], ['aWiped', wiped, 1]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(list, size));

  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
  const world = (name: string) => varying(modelWorldMatrix.mul(vec4(attribute(name, 'vec3') as unknown as V3, 0)).xyz) as unknown as V3;
  const q = varying(attribute('uv', 'vec2')) as unknown as V2, map = scratches(r);
  const view = normalize((positionWorld as unknown as V3).sub(cameraPosition)) as unknown as V3, sun = fogU.toSun as unknown as V3;
  // from the sun's place on the glass to this spot; twice its angle, like the scratches
  const away = view.sub(sun), w = normalize(vec2(dot(away, world('aRight')), dot(away, world('aUp'))).add(1e-5)) as unknown as V2;
  const twice = (v: V2) => vec2(v.x.mul(v.x).sub(v.y.mul(v.y)), v.x.mul(v.y).mul(2)) as unknown as V2, ray = twice(w);
  const one = texture(map, q.div(TILE)) as unknown as V4, two = texture(map, q.div(TILE * 1.7).add(vec2(.31, .77))) as unknown as V4;
  const flash = (s: V4) => pow(saturate(dot(s.xy.mul(2).sub(1), ray).negate()), 9).mul(s.z) as unknown as N;
  let shine = flash(one).add(flash(two).mul(.8)) as unknown as N, haze = one.z.mul(.5).add(two.z.mul(.3)) as unknown as N;
  for (const [x, y, r0, r1] of WIPERS) {
    const d = q.sub(vec2(x, y)) as unknown as V2, far = d.length(), on = smoothstep(r0, r0 + .015, far).mul(smoothstep(r1, r1 + .004, far).oneMinus()).mul(attribute('aWiped', 'float') as unknown as N);
    // grit under the blade draws whole circles; along one of them the scratch comes and goes
    const turn = d.x.div(max(d.y.abs(), .05)).atan().mul(.09), line = (texture(map, vec2(turn.add(x), far.mul(2.6))) as unknown as V4).z.add((texture(map, vec2(turn.mul(.4).add(.5), far.mul(5.1))) as unknown as V4).z.mul(.7));
    const across = pow(saturate(dot(twice(normalize(d.add(1e-5)) as unknown as V2), ray)), 5);
    shine = shine.add(line.mul(across).mul(on).mul(1.1)) as unknown as N;
    // where the blade turns back, a faint seam stays
    const seam = smoothstep(0, .007, far.sub(r1).abs()).oneMinus().mul(attribute('aWiped', 'float') as unknown as N);
    haze = haze.add(line.mul(on).mul(.25)).add(seam.mul(.5)) as unknown as N;
  }
  // no sun comes through the strip along the top
  shine = shine.mul(smoothstep(STRIP - .003, STRIP + .003, q.y).mul(attribute('aWiped', 'float') as unknown as N).oneMinus()) as unknown as N;
  const toward = saturate(dot(view, sun)) as unknown as N, near = pow(toward, 60).mul(1.5).add(pow(toward, 9).mul(.55)) as unknown as N;
  mat.colorNode = vec3(1, .84, .6).mul(shine.mul(near)).add(vec3(.8, .85, .9).mul(haze.mul(.01).add(haze.mul(pow(toward, 14)).mul(.04)))) as unknown as V3;
  mat.opacityNode = float(1);
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'scratches';
  mesh.renderOrder = 5;
  mesh.visible = false;
  return mesh;
}
