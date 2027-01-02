// Fine scratches in the front windows, and the arcs the wipers have ground into the windscreen. Like in a real car they
// are all but invisible until the sun shines through: then those that lie across the light flash up, as rings around it.
import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, dot, float, max, min, modelWorldMatrix, mix, normalize, positionLocal, positionWorld, pow, saturate, smoothstep, step, texture, varying, vec2, vec3, vec4 } from 'three/tsl';
import { airU } from '../look/airLight';
import { fogU } from '../look/fog';
import { U } from '../look/uniforms';
import { covers, DAMP_MUD, dirtU, DRY_MUD, splashes } from './dirt';
import { fineRain, rainU } from './rainGlass';
import { BLADES, filmAt, MORE, ROWS, spanOf, wipeU } from './wipers';
import { onShape, SHAPE } from './shape';
import type { N, V2, V3, V4 } from '../world/vegetation';

/** Metres one repeat of the scratches covers. */
const TILE = .42;
/** Where the sun strip begins, up along the glass (m). */
export let STRIP = 0;
onShape((s) => { STRIP = s.screen.strip; });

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

/** The panes of a car's glass from `behind` metres on, moved inwards by `inset`. `glass` must stand in the car's own coordinates. */
export function panes(glass: THREE.Mesh, behind: number, inset: number): THREE.BufferGeometry {
  glass.updateWorldMatrix(true, false);
  const from = glass.geometry, at = from.getAttribute('position'), index = from.index!, pos: number[] = [], uv: number[] = [], T: number[] = [], B: number[] = [], wiped: number[] = [], out: number[] = [];
  const p = [0, 1, 2].map(() => new THREE.Vector3()), n = new THREE.Vector3(), e = new THREE.Vector3(), mid = new THREE.Vector3(), t = new THREE.Vector3(), b = new THREE.Vector3(), seen = new Set<string>();
  const { screen, pane } = SHAPE, low = new THREE.Vector3(...screen.low);
  for (let i = 0; i < index.count; i += 3) {
    p.forEach((v, k) => v.fromBufferAttribute(at, index.getX(i + k)).applyMatrix4(glass.matrixWorld));
    mid.copy(p[0]).add(p[1]).add(p[2]).divideScalar(3);
    n.subVectors(p[1], p[0]).cross(e.subVectors(p[2], p[0])).normalize();
    const key = mid.toArray().map((v) => v.toFixed(3)).join(); // both sides of a pane may be there
    if (mid.x < behind || seen.has(key)) continue;
    seen.add(key);
    const front = pane(mid.x, mid.y, mid.z) === 'windscreen', across = front || Math.abs(n.x) > Math.abs(n.z);
    if (front) { t.set(0, 0, 1); b.set(...screen.up); } else { t.set(across ? 0 : 1, 0, across ? 1 : 0); b.set(0, 1, 0); }
    e.set(-.1, .95, 0).sub(mid);
    if (e.dot(n) < 0) n.negate();
    for (const v of p) {
      uv.push(across ? v.z : v.x, front ? e.subVectors(v, low).dot(b) : v.y);
      v.addScaledVector(n, inset);
      pos.push(...v.toArray());
      T.push(...t.toArray());
      B.push(...b.toArray());
      wiped.push(front ? 1 : 0);
      out.push(-n.x, -n.y, -n.z);
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, list, size] of [['position', pos, 3], ['normal', out, 3], ['uv', uv, 2], ['aRight', T, 3], ['aUp', B, 3], ['aWiped', wiped, 1]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(list, size));
  return g;
}

/**
 * Dust, mud, drops and grass on all windows, seen from both sides. Where the wipers have been, their own map says what is
 * left (wipers.ts): lanes in the dust, mud smeared along the arcs, ridges where the blades turn back.
 */
export function dirtyGlass(glass: THREE.Mesh): THREE.Mesh {
  const mat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }), map = splashes(), own = dirtU.glass as unknown as V4;
  const q = varying(attribute('uv', 'vec2')) as unknown as V2, wiped = varying(attribute('aWiped', 'float')) as unknown as N, at = positionLocal as unknown as V3;
  const cloud = texture(map, q.div(.8)) as unknown as V4, fine = texture(map, q.div(.33).add(.43)) as unknown as V4;
  // dust, half the mud, smeared mud, water
  let here = vec4(own.x, own.y.mul(.5), 0, own.z) as unknown as V4, swept = float(0) as unknown as N, before = float(0) as unknown as N, grain = float(.5) as unknown as N;
  BLADES.forEach((b, k) => {
    const s = spanOf(b), d = q.sub(vec2(b.u, b.v)) as unknown as V2, far = d.length().toVar() as unknown as N, swing = d.y.atan(d.x).sub(b.lie).sub(float(b.off).div(max(far, b.off)).asin()).toVar() as unknown as N;
    const c = swing.add(MORE).div(s.turn) as unknown as N, h = far.sub(s.low).div(s.long) as unknown as N, within = (v: N, e: number): N => smoothstep(0, e, v).mul(smoothstep(0, e, v.oneMinus())) as unknown as N;
    const on = within(c, .03).mul(within(h, .03)).mul(wiped).mul(wipeU.live as unknown as N).toVar() as unknown as N, film = filmAt(vec2(c, h.clamp(.5 / ROWS, 1 - .5 / ROWS).add(k).div(2)) as unknown as V2) as unknown as V4;
    // where both have been, the cleaner one counts
    here = mix(here, mix(film, min(here, film), before), on) as unknown as V4;
    before = on;
    const rubbed = on.mul(step(0, swing)).mul(step(swing, b.swing)).mul(step(b.from, far)).mul(step(far, b.to)) as unknown as N;
    swept = max(swept, rubbed) as unknown as N;
    // hair-fine lines along the blade's way
    grain = mix(grain, (texture(map, vec2(swing.mul(.07).add(k * .37), far.mul(7.3))) as unknown as V4).y, rubbed) as unknown as N;
  });
  const left = here.toVar() as unknown as V4, lines = grain.toVar() as unknown as N, mudHere = left.y.mul(2) as unknown as N, heap = mudHere.sub(1).max(0) as unknown as N;
  const keep = swept.mul(.9).oneMinus().toVar() as unknown as N;
  // more at the back and low down, like on the body
  const rear = smoothstep(SHAPE.tail[0], SHAPE.tail[1], at.x), low = smoothstep(.85, 1.25, at.y).oneMinus(), reach = rear.mul(.45).add(low.mul(.35)).add(wiped.mul(.3)).add(.62).toVar() as unknown as N;
  const wet = left.w as unknown as N;
  // the wind drives big drops up the windscreen and back along the sides; on the tail, in its lee, they run down
  const film = dirtU.film as unknown as V4, tail = step(.6, (attribute('normal', 'vec3') as unknown as V3).x.negate()) as unknown as N, behind = varying(tail) as unknown as N, upright = max(wiped, behind) as unknown as N;
  const along = mix(q.x, q.y, upright), aside = mix(q.y, q.x, upright).add(cloud.y.sub(.5).mul(.05)), drift = (dirtU.run as unknown as N).mul(wiped.sub(behind.mul(.25)).sub(upright.oneMinus()));
  const lane = texture(map, vec2(aside.div(.35), along.div(.9).sub(drift))) as unknown as V4, trail = (texture(map, vec2(aside.div(.3).add(.17), along.div(4.5))) as unknown as V4).z;
  const streak = smoothstep(.52, .68, trail).toVar() as unknown as N, lanes = streak.mul(film.y).mul(behind.mul(.5).oneMinus()) as unknown as N;
  const dust = saturate(left.x.mul(reach).mul(cloud.y.mul(.9).add(fine.y.mul(.5)).add(.2))).mul(mix(float(1), smoothstep(.2, .75, lines).mul(1.25), swept)).mul(wet.mul(.8).oneMinus()).mul(lanes.mul(.75).oneMinus()).min(.9) as unknown as N;
  const mud = covers(max(cloud.x, fine.x.mul(.94)).add(fine.y.sub(.5).mul(.2)) as unknown as N, mudHere.min(1).mul(reach).mul(.7).add(heap.mul(.55)) as unknown as N);
  const grass = covers((texture(map, q.div(vec2(.9, .2)).add(.21)) as unknown as V4).x as unknown as N, own.w.mul(reach).mul(keep).mul(.28) as unknown as N, .02);
  // small drops sit where they are and shrink, big ones are on their way, each with a wet trail
  const still = texture(map, q.div(.3)) as unknown as V4;
  const sit = covers(still.z as unknown as N, wet.mul(.85) as unknown as N, .12), flow = covers(lane.z as unknown as N, film.x.mul(.6).mul(mix(float(1), wet, swept)) as unknown as N, .1), drop = max(max(sit, flow), streak.mul(film.x).mul(.22).mul(mix(float(1), wet, swept))).mul((rainU.on as unknown as N).oneMinus()) as unknown as N; // rain has drops of its own
  // where a drop dried, its dirt is left along the rim, and a pale run behind those that moved
  const rim = smoothstep(.34, .4, still.z).mul(smoothstep(.43, .55, still.z).mul(.75).oneMinus()), stain = max(rim.mul(.65), streak.mul(smoothstep(.66, .84, trail).oneMinus()).mul(.55)).mul(film.z).mul(swept.mul(.7).oneMinus()).mul(wet.mul(1.4).min(1).oneMinus());
  // what the water took down lies along the lower edge, deepest in the corners
  const foot = mix(mix(float(SHAPE.glassFoot[0]), float(SHAPE.glassFoot[1]), behind), q.x.mul(q.x).mul(SHAPE.screen.foot[1]).add(SHAPE.screen.foot[0]), wiped), corner = wiped.mul(smoothstep(.35, .66, q.x.abs())), deep = film.w.mul(corner.mul(.07).add(.035)).mul(cloud.y.add(trail.mul(.7)).add(.35));
  const silt = smoothstep(.25, 1, q.y.sub(foot).div(deep.add(.001))).oneMinus().mul(smoothstep(0, .15, film.w)).mul(fine.y.mul(.5).add(.6)).min(.95);
  const smear = smoothstep(.22, .8, lines.add(left.z.mul(.5)).sub(.12)).mul(left.z).mul(.85);
  // a drop is bright at its foot and dark at its top, like a lens
  const shade = smoothstep(-.12, .12, still.z.sub((texture(map, q.div(.3).sub(vec2(0, .012))) as unknown as V4).z)) as unknown as N;

  // dirt on a window is lit from outside and shines through a little towards the inside
  const view = normalize((positionWorld as unknown as V3).sub(cameraPosition)) as unknown as V3, sun = fogU.toSun as unknown as V3, n = varying(modelWorldMatrix.mul(vec4(attribute('normal', 'vec3') as unknown as V3, 0)).xyz) as unknown as V3;
  const day = (U.skyColor as unknown as V3).mul(1.9).add(vec3(1, .86, .66).mul(saturate(dot(normalize(n), sun)).mul(.75).mul(airU.sun))) as unknown as V3, glow = pow(saturate(dot(view, sun)), 6).mul(.5).mul(airU.sun).add(1);
  const soil = mix(DRY_MUD, DAMP_MUD, saturate(wet.mul(1.5))).mul(fine.y.add(.5)), green = mix(vec3(.16, .2, .06), vec3(.45, .38, .18), cloud.y);
  const solid = max(max(mud, silt), grass).toVar() as unknown as N, thin = max(stain, smear), pale = mix((dirtU.tone as unknown as V3).mul(glow), DRY_MUD.mul(1.5), smear.div(max(thin.add(dust), .001)).min(1)), tone = mix(mix(pale, soil, max(mud, silt)), green, grass).mul(day) as unknown as V3;
  const water = (U.skyColor as unknown as V3).mul(mix(float(.35), float(1.5), shade)) as unknown as V3, a = max(max(dust.mul(.9), thin), solid.mul(.94)).toVar() as unknown as N, over = drop.mul(.42).mul(solid.oneMinus()).toVar() as unknown as N;
  // all of it lies on the outer side: on the sun strip the driver sees it up to the top edge, as the shadow it throws on the print
  const covered = step(0, dot(view, normalize(n))).mul(step(STRIP, q.y)).mul(step(.5, wiped)) as unknown as N;
  const rain = fineRain(covered).toVar() as unknown as V4, hides = a.add(over.mul(a.oneMinus())).mul(covered.mul(.4).oneMinus()).toVar() as unknown as N, all = float(1).sub(hides.oneMinus().mul(rain.w.oneMinus())) as unknown as N;
  const plain = mix(tone, water, over.div(max(a.add(over), .001))).mul(covered.mul(.72).oneMinus()).toVar() as unknown as V3;
  // the print of the sun strip stands a few millimetres before the glass: seen from outside the dirt lies on the print
  const outward = attribute('normal', 'vec3') as unknown as V3, outside = step(0, dot(cameraPosition.sub((modelWorldMatrix.mul(vec4(at, 1)) as unknown as V4).xyz) as unknown as V3, modelWorldMatrix.mul(vec4(outward, 0)).xyz as unknown as V3)) as unknown as N;
  mat.positionNode = at.add(outward.mul(outside.mul(attribute('aWiped', 'float') as unknown as N).mul(.006))) as unknown as V3;
  mat.opacityNode = all;
  mat.colorNode = mix(plain, rain.rgb, rain.w.div(max(all, .001))) as unknown as V3;
  const mesh = new THREE.Mesh(panes(glass, -9, -.003), mat);
  mesh.name = 'window-dirt';
  mesh.renderOrder = 4;
  return mesh;
}

/** Scratches on the front panes, a few millimetres inside them. */
export function scratchedGlass(glass: THREE.Mesh, r: () => number = Math.random): THREE.Mesh {
  const g = panes(glass, -.45, .004);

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
  for (const { u: x, v: y, from: r0, to: r1 } of BLADES) {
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
  const toward = saturate(dot(view, sun)) as unknown as N, near = pow(toward, 60).mul(1.5).add(pow(toward, 9).mul(.55)).mul(airU.sun) as unknown as N;
  mat.colorNode = vec3(1, .84, .6).mul(shine.mul(near)).add(vec3(.8, .85, .9).mul(haze.mul(.01).add(haze.mul(pow(toward, 14)).mul(.04)))) as unknown as V3;
  mat.opacityNode = float(1);
  const mesh = new THREE.Mesh(g, mat);
  mesh.name = 'scratches';
  mesh.renderOrder = 5;
  mesh.visible = false;
  return mesh;
}
