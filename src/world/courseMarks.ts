// The finish gate, and the marks beside the road: arrow signs in bends, marker posts where the ground falls away, stakes at
// crests and through the ford. The car knocks the marks over (fences.ts).
// X = along the road and Z = to the driver's right in all local coordinates.
import * as THREE from 'three/webgpu';
import { float } from 'three/tsl';
import { occluder } from '../look/materials';
import type { Course, Station } from './course';
import { Fences, MARK_HALF, type Mark } from './fences';
import { markMaterial } from './markLook';
import { mulberry32 } from './relief';
import { WATER_Y } from './terrain';

/** Marks are drawn in parts of this many metres of road. */
const PART = 450;
type Ground = (x:number, z:number) => number;

const carbon = new THREE.Color('#252b30');
const yellow = new THREE.Color('#efc32e');
const linen = new THREE.Color('#e2ddca');

function bannerTexture() {
  // The course and collision tests also run headlessly, without a canvas.
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 160;
  const ink = canvas.getContext('2d');
  if (!ink) return;
  ink.fillStyle = '#24292d';
  ink.fillRect(0, 0, canvas.width, canvas.height);
  ink.fillStyle = '#f2c634';
  for (const side of [0, 1]) {
    ink.save();
    if (side) { ink.translate(canvas.width, 0); ink.scale(-1, 1); }
    ink.fillRect(0,0,256,160);
    ink.transform(1,0,-.44,1,0,0);
    for (let x=250;x<480;x+=63) ink.fillRect(x,0,35,160);
    ink.restore();
  }
  ink.fillStyle = '#f6f3e9';
  ink.textAlign = 'center';
  ink.textBaseline = 'middle';
  ink.font = 'italic 800 116px Inter, Arial, sans-serif';
  ink.fillText('RALLYHAWKS',1024,86);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

function finishBanner(width: number) {
  const map = bannerTexture();
  const shape = new THREE.BoxGeometry(.38,1.12,width);
  // The driver approaches the -X face. Keep the upper and lower edges plain.
  const uv = shape.getAttribute('uv');
  for (let k=0;k<uv.count;k++) if (k<4 || k>7) uv.setXY(k,.34,.95);
  const mat = new THREE.MeshBasicNodeMaterial({map:map ?? null,color:map ? 0xffffff : carbon, transparent:true}); // it keeps its depth: the fog of the finished picture goes by that
  mat.opacityNode = float(1).sub(occluder(2.04,.97,1.24));
  const face = new THREE.Mesh(shape,mat);
  face.name = 'finish-banner';
  face.position.y = 6.98;
  face.castShadow = true;
  return face;
}

export function courseMarks({ loop, crests, village, bridge }: Course, ground: Ground, soil: [number, number], railed: (s: number, side: number) => boolean, detail: THREE.DataTexture): { group: THREE.Group; marks: Fences } {
  const group = new THREE.Group();
  group.name = 'course-marks';
  const posts: THREE.Matrix4[] = [], colours: THREE.Color[] = [];
  const dummy = new THREE.Object3D();
  const frame = new THREE.Object3D();
  const station = (s:Station, lateral:number, angle=0) => {
    const x=s.x-s.tz*lateral, z=s.z+s.tx*lateral;
    frame.position.set(x,ground(x,z),z);
    frame.rotation.y = Math.atan2(-s.tz,s.tx) + angle;
    frame.updateMatrix();
  };
  const box = (x:number,y:number,z:number, w:number,h:number,d:number, c:THREE.Color) => {
    dummy.position.set(x,y,z);
    dummy.scale.set(w,h,d);
    dummy.updateMatrix();
    posts.push(new THREE.Matrix4().multiplyMatrices(frame.matrix,dummy.matrix));
    colours.push(c);
  };

  const onBridge = (s:Station) => s.s>bridge[0]-3 && s.s<bridge[1]+3;

  station(loop[0],0);
  const span = loop[0].half + 1.3;
  for (const sign of [-1,1]) {
    const z = span * sign;
    box(0,3.46,z,.36,8.1,.36,carbon);
    box(0,1.38,z,.38,1.92,.38,yellow);
    box(0,2.57,z,.38,.135,.38,linen);
    box(0,2.91,z,.38,.135,.38,linen);
    box(0,6.12,z,.38,.53,.38,yellow);
  }
  const banner = finishBanner(2*span+.42);
  banner.applyMatrix4(frame.matrix);
  group.add(banner);

  const marks = new Fences(detail, () => markMaterial(detail), true), r = mulberry32(6021);
  /** Stands `lateral` m to the driver's right, facing the driver, turned by `angle`. `right`: points there, or has a red reflector. */
  const mark = (kind: Mark, s: Station, lateral: number, right: boolean, angle = 0) => {
    const x = s.x - s.tz * lateral, z = s.z + s.tx * lateral, a = Math.atan2(s.tz, s.tx) - angle + (r() - .5) * .12, w = MARK_HALF[kind], ux = -Math.sin(a) * w, uz = Math.cos(a) * w;
    marks.add(kind, [x - ux, z - uz], [x + ux, z + uz], ground, [right ? 1 : 0, r(), r() ** 1.5], r, ` ${Math.floor(s.s / PART)}`);
  };
  for (let i=6; i<loop.length; i+=2) {
    const s=loop[i];
    // a sharp bend has a whole row of them
    if (onBridge(s) || (i%6 && Math.abs(s.curvature)<.03)) continue;
    if (Math.abs(s.curvature)<.0085 || (s.s>village[0]-15 && s.s<village[1]+15) || crests.some(crest => Math.abs(crest-s.s)<7)) continue;
    const turn = Math.sign(s.curvature);
    mark('arrow',s,-turn*(s.half+1.84),turn>0,turn*.21);
  }
  for (let i=0; i<loop.length; i+=2) {
    const s=loop[i];
    if (onBridge(s)) continue;
    // tall stakes show the way through the ford
    if (ground(s.x,s.z)<WATER_Y-.05) {
      if (i%4===0) for (const side of [-1,1]) mark('stake',s,side*(s.half+.9),false);
      continue;
    }
    if (s.s>soil[0]-20 && s.s<soil[1]+20 || s.s>village[0]-15 && s.s<village[1]+15) continue;
    for (const side of [-1,1]) {
      const low=(l:number) => s.y-ground(s.x-s.tz*side*(s.half+l),s.z+s.tx*side*(s.half+l));
      if (crests.some(crest => Math.abs(crest-s.s)<6)) continue; // the stakes stand there
      if (low(15)<2.2 || low(4)<-.7 || railed(s.s,side)) continue; // nor behind a wall of earth
      mark('marker',s,side*(s.half+1.25),side>0);
    }
  }
  for (const distance of crests) {
    const s = loop.reduce((a,b) => Math.abs(a.s-distance) < Math.abs(b.s-distance) ? a : b);
    for (const side of [-1,1]) mark('stake',s,side*(s.half+1.06),false);
  }
  group.add(...marks.meshes());
  const fixtures = new THREE.InstancedMesh(new THREE.BoxGeometry(),new THREE.MeshLambertNodeMaterial(),posts.length);
  posts.forEach((m,i)=>{ fixtures.setMatrixAt(i,m); fixtures.setColorAt(i,colours[i]); });
  fixtures.castShadow = fixtures.receiveShadow = true;
  group.add(fixtures);
  return { group, marks };
}
