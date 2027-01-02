// The last step for the driver, once after driver.mjs: lays his thumbs across the rim of the wheel, slanting upwards.
// Closed by driver.py they stick straight out over it, like a pointing finger.
// node tools/convert/driverThumb.mjs driver.glb public/assets/driver.glb
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { meshopt } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';

const [, , from, to] = process.argv;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(from), root = doc.getRoot();
if (root.getExtras().thumbs) throw new Error('these thumbs are bent already');

// left hand, the model at rest (m): the thumb's root, how it turns there, and which way the thumb's tip lies
const ROOT = new Vector3(.2874, -.8701, .0899), TURN = new Vector3(-37, 35.6, -26.9).multiplyScalar(Math.PI / 180), ANGLE = TURN.length(), AXIS = TURN.normalize();
const FINGERS = new Vector3(0, -.98, .2).normalize(), SIDE = new Vector3(-.23, .198, .97);
SIDE.addScaledVector(FINGERS, -SIDE.dot(FINGERS)).normalize();
const PALM = FINGERS.clone().cross(SIDE), TIP = new Vector3().addScaledVector(FINGERS, .5).addScaledVector(SIDE, .6).add(PALM);
/** All of the turn up to here from the tip, along the glove, none from there on (m). */
const ALL = .036, NONE = .104;

const node = (name) => root.listNodes().find((n) => n.getName() === name);
const skinned = node('driver');
const prim = skinned.getMesh().listPrimitives()[0], skin = skinned.getSkin(), [at, normal, joints, weights] = ['POSITION', 'NORMAL', 'JOINTS_0', 'WEIGHTS_0'].map((k) => prim.getAttribute(k)), index = prim.getIndices().getArray();
const P = Array.from({ length: at.getCount() }, (_, i) => new Vector3(...at.getElement(i, []))), N = P.map((_, i) => new Vector3(...normal.getElement(i, [])));

for (const side of [1, -1]) {
  const hand = node(`Hand${side > 0 ? 'L' : 'R'}`), bone = skin.listJoints().indexOf(hand);
  const grip = new Vector3().setFromMatrixPosition(new Matrix4().fromArray(node(`Grip${side > 0 ? 'L' : 'R'}`).getWorldMatrix())), mirror = new Matrix4().makeScale(side, 1, 1);
  const go = mirror.multiply(new Matrix4().fromArray(hand.getWorldMatrix())).multiply(new Matrix4().fromArray(skin.getInverseBindMatrices().getElement(bone, []))), back = go.clone().invert();
  const turn = new Matrix3().setFromMatrix4(go), turnBack = new Matrix3().setFromMatrix4(back);
  grip.x *= side;
  const mine = (i) => { const j = joints.getElement(i, []), w = weights.getElement(i, []); return w.some((q, k) => q > .99 && j[k] === bone); };
  // one point where the picture's seams have several
  const points = new Map(), which = new Map();
  P.forEach((p, i) => {
    if (!mine(i)) return;
    const q = p.clone().applyMatrix4(go), key = q.toArray().map((x) => Math.round(x * 2e4)).join();
    if (!points.has(key)) points.set(key, { q, next: new Map(), d: Infinity });
    which.set(i, points.get(key));
  });
  for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = which.get(index[t + k]), b = which.get(index[t + (k + 1) % 3]);
    if (!a || !b || a === b) continue;
    const l = a.q.distanceTo(b.q);
    a.next.set(b, l); b.next.set(a, l);
  }
  // how far each is from the tip, along the glove
  const reach = (a) => a.q.clone().sub(grip).dot(TIP), thumb = [...points.values()].filter((a) => a.next.size && a.q.clone().sub(grip).dot(SIDE) > .02);
  const open = [thumb.reduce((a, b) => (reach(b) > reach(a) ? b : a))];
  open[0].d = 0;
  while (open.length) {
    open.sort((a, b) => b.d - a.d);
    const a = open.pop();
    for (const [b, l] of a.next) if (a.d + l < b.d && a.d + l < NONE) { if (b.d === Infinity) open.push(b); b.d = a.d + l; }
  }
  let bent = 0;
  for (const [i, { q, d }] of which) {
    const t = Math.min(1, Math.max(0, (d - ALL) / (NONE - ALL))), share = 1 - t * t * (3 - 2 * t);
    if (!share) continue;
    const r = new Quaternion().setFromAxisAngle(AXIS, ANGLE * share);
    P[i].copy(q).sub(ROOT).applyQuaternion(r).add(ROOT).applyMatrix4(back);
    N[i].applyMatrix3(turn).applyQuaternion(r).applyMatrix3(turnBack).normalize();
    bent++;
  }
  console.log(side > 0 ? 'left' : 'right', bent, 'corners bent');
}
const flat = (list) => new Float32Array(list.flatMap((p) => p.toArray()));
at.setArray(flat(P)).setNormalized(false);
normal.setArray(flat(N)).setNormalized(false);
root.setExtras({ ...root.getExtras(), thumbs: true });
await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(to, doc);
