// The lines that lead through the open steppe: a wooden power line that follows the road.
import * as THREE from 'three/webgpu';
import type RAPIER from '@dimforge/rapier3d-compat';
import { attribute, cameraPosition, float, length, positionWorld, saturate, sin } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Course, CourseData, PathIndex } from './course';
import { mulberry32 } from './relief';

const GAP = 9; // stations between two poles: 36 m
const TOP = 7.3, ARM = 1.05; // m: height of the crossbar, reach to the outer wire
const WIRES = [-ARM, -.42, .42, ARM];

/** A weathered larch pole bound to a concrete stub, as they stand along every road here. Crossbar along z. */
function pole(): THREE.BufferGeometry {
  const part = (g: THREE.BufferGeometry, x: number, y: number, z: number, c: [number, number, number]) => {
    const n = g.getAttribute('position').count;
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => c).flat(), 3));
    return g.translate(x, y, z);
  };
  const wood: [number, number, number] = [.19, .145, .105], grey: [number, number, number] = [.33, .32, .29], iron: [number, number, number] = [.06, .05, .045];
  const strut = (z: number) => new THREE.BoxGeometry(.05, .95, .05).rotateX(z * .85);
  return mergeGeometries([
    part(new THREE.CylinderGeometry(.085, .135, 8, 9, 6), 0, 4.1, 0, wood),
    part(new THREE.BoxGeometry(.17, 2.6, .19), .2, .45, 0, grey),
    part(new THREE.CylinderGeometry(.15, .16, .07, 9), .04, 1.05, 0, iron),
    part(new THREE.CylinderGeometry(.15, .16, .07, 9), .04, 1.5, 0, iron),
    part(new THREE.BoxGeometry(.1, .12, 2 * ARM + .24), .11, TOP - .12, 0, wood),
    part(strut(1), .1, TOP - .47, .36, wood), part(strut(-1), .1, TOP - .47, -.36, wood),
    ...WIRES.map((z) => part(new THREE.CylinderGeometry(.03, .05, .15, 7), .11, TOP + .03, z, [.42, .47, .43])),
  ]);
}

export function buildWayside(course: Course, wires: CourseData['wires'], height: (x: number, z: number) => number, roads: PathIndex[], rapier: typeof RAPIER, world: RAPIER.World): THREE.Group {
  const group = new THREE.Group(), r = mulberry32(5519), o = new THREE.Object3D(), poles: THREE.Matrix4[] = [], line: number[] = [];
  group.name = 'wayside';
  const a = new THREE.Vector3(), b = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3();
  for (const [from, to, side] of wires) {
    let last: THREE.Matrix4 | null = null;
    for (let i = 0; i < course.loop.length; i += GAP) {
      const s = course.loop[i];
      if (s.s < from || s.s > to) continue;
      const out = side * (s.half + (s.s > course.village[0] && s.s < course.village[1] ? 1.5 : 6.5)), x = s.x - s.tz * out, z = s.z + s.tx * out;
      if (roads.some((road) => { const n = road.nearest(x, z); return n.dist - n.half < 1.2; })) continue;
      o.position.set(x, height(x, z), z);
      o.rotation.set((r() - .5) * .07, Math.atan2(-s.tz, s.tx), (r() - .5) * .07, 'YXZ');
      o.updateMatrix();
      poles.push(o.matrix.clone());
      world.createCollider(rapier.ColliderDesc.cylinder(4, .16).setTranslation(x, o.position.y + 4, z));
      if (last) for (const w of WIRES) {
        a.set(.11, TOP + .1, w).applyMatrix4(last);
        b.set(.11, TOP + .1, w).applyMatrix4(o.matrix);
        const at = (t: number, v: THREE.Vector3) => { v.lerpVectors(a, b, t); v.y -= .85 * 4 * t * (1 - t); return v; };
        for (let k = 0; k < 10; k++) line.push(...at(k / 10, p).toArray(), ...at((k + 1) / 10, q).toArray());
      }
      last = o.matrix.clone();
    }
  }
  const wood = new THREE.MeshLambertNodeMaterial(), g = positionWorld;
  wood.colorNode = (attribute('color', 'vec3') as unknown as THREE.Node<'vec3'>).mul(sin(g.x.mul(61).add(g.z.mul(47)).add(sin(g.y.mul(2.3)).mul(2))).mul(.16).add(sin(g.y.mul(.9).add(g.x)).mul(.12)).add(1));
  const mesh = new THREE.InstancedMesh(pole(), wood, poles.length);
  mesh.name = 'poles';
  poles.forEach((m, i) => mesh.setMatrixAt(i, m));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.computeBoundingSphere();
  // a line is never thinner than a pixel, so it fades instead
  const thread = new THREE.LineBasicNodeMaterial({ color: '#2a2622', transparent: true, depthWrite: false });
  thread.opacityNode = saturate(float(16).div(length(g.sub(cameraPosition)))).mul(.85);
  const wire = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(line, 3)), thread);
  wire.name = 'wires';
  group.add(mesh, wire);
  return group;
}
