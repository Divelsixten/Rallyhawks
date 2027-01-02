// Panorama around the playable terrain. The hills follow altai-horizon.bin. Behind them stand the ranges of mountains.ts;
// the plain ones made here, not survey data, stand in for them if their picture does not load.
import * as THREE from 'three/webgpu';
import { attribute, float, length as distance, mix, positionWorld, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { inWeather } from '../look/airLight';
import { breeze } from './meadow';
import { mountains, whenMountains } from './mountains';
import { blend, ease, noise, sat } from './relief';
import { buildSky } from './sky';

type Sample = (x: number, z: number) => number;

/** Hills around the drivable square, out to `reach`: the real relief first, invented ranges on the skyline. */
export function buildPanorama(half: number, grid: number, edge: Sample, dem: Sample, forest: Sample, reach: number, detail: THREE.DataTexture) {
  const group = new THREE.Group();
  group.name = 'altai-horizon';
  group.add(buildSky(), mountains);

  // The first row sits on vertices of the terrain's border (its skirt covers what lies between).
  // The next rows fan out into rings, tighter near the map and along the skyline.
  const n = grid * 4;
  const rows = 84, hills = 60;
  const positions = new Float32Array(rows * n * 3);
  const rgb = new Float32Array(positions.length);
  const indices = new Uint32Array((rows - 1) * n * 6);
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.BufferAttribute(positions,3));
  mesh.setAttribute('color',new THREE.BufferAttribute(rgb,3));
  const skyline = reach * .72;
  let next = 0;
  for (let i = 0; i < n; ++i) {
    const side = Math.floor(i / grid);
    const d = (2 * (i % grid) / grid - 1) * half;
    const bx = [half, -d, -half, d][side], bz = [d, half, -d, -half][side];
    const length = Math.hypot(bx,bz);
    const nx = bx / length, nz = bz / length;
    const h0 = edge(bx,bz);
    const lift = h0 - dem(bx,bz);
    const rib = noise(nx * 7 + 21, nz * 7 - 4);
    const shoulder = noise(nx * 4, nz * 4);
    for (let j=0;j<rows;++j) {
      const k = i + j*n;
      const r = j <= hills ? length * (skyline/length) ** (j/hills) : skyline + (reach-skyline)*(j-hills)/(rows-1-hills);
      const x = nx * r, z = nz * r;
      let y = dem(x,z);
      const dry = ease(sat(y/25));
      y += ((noise(x/105,z/105)-.5)*13 + (noise(x/262,z/262)-.5)*34) * dry * sat((r-length)/300);
      y += lift * (1-ease(sat((r-length)/140)));
      if (j===0) y = h0;
      if (j > hills) {
        // Angular, correlated ridges. Widen the valleys towards the foot.
        const t = (j-hills)/(rows-1-hills);
        const a = nx * 13 + (1-t)*1.7, b = nz * 13 + (1-t)*.62;
        const ribs = 1 - Math.abs(noise(a,b)*2-1);
        const cuts = 1 - Math.abs(noise(a*3.29 + t,b*3.29 - t)*2-1);
        const peaks = 150 + 420*shoulder + 235*ribs + 118*cuts + 330*(rib-.5) + 92*(noise(a*8,b*8)-.5);
        y = blend(Math.max(y,-2), peaks, ease(sat(t*1.15))) - Math.max(0,t-.87)*900;
      }
      positions.set([x,y,z],3*k);
      if (j > 0) {
        const right = j*n + (i+1)%n;
        indices.set([k-n,right-n,k,k,right-n,right],next);
        next += 6;
      }
    }
  }
  mesh.setIndex(new THREE.BufferAttribute(indices,1));
  mesh.computeVertexNormals();
  const normals = mesh.getAttribute('normal');
  const colour = new THREE.Color(), snow = new THREE.Color();
  const shade = new THREE.Color(.08,.135,.21), rock = new THREE.Color(.32,.345,.35);
  const frost = new THREE.Color(.42,.57,.72), ice = new THREE.Color(1.18,1.1,.9);
  const sun = new THREE.Vector3(-.36,.326,.87).normalize();
  const normal = new THREE.Vector3();
  const sage = new THREE.Color(.095,.142,.05), straw = new THREE.Color(.2,.212,.08);
  const mist = new THREE.Color(.38,.45,.492), wood = new THREE.Color(.062,.088,.048);
  for (let k=0;k<positions.length/3;++k) {
    const x=positions[k*3],y=positions[k*3+1],z=positions[k*3+2];
    const j=Math.floor(k/n), out=Math.hypot(x,z);
    normal.fromBufferAttribute(normals,k);
    const sunlit = ease(sat(normal.dot(sun)*1.27+.12));
    const strata = noise(x/180,z/180);
    const weather = .66*noise(x/378+1.3,z/378)+.34*strata;
    if (j<=hills) {
      const tint = sat(.42 + .86*(weather-.5) + .26*sunlit);
      colour.copy(sage).lerp(straw,tint).multiplyScalar(.66+sunlit*.8);
      colour.lerp(wood,forest(x,z)*(1-.25*sunlit));
      colour.lerp(shade,ease(sat((out-1500)/4200))*.6);
      colour.lerp(mist, .34*ease(sat((out-900)/4800)));
    } else {
      const light = sat(sunlit*.89+strata*.11);
      colour.copy(shade).lerp(rock,light);
      const snowline = 640 + 110*(weather-.5) + 130*(strata-.5);
      const fraction = ease(sat((y-snowline+115*(normal.y-.65))/57)) * ease(sat((normal.y-.39)/.35));
      colour.lerp(snow.copy(frost).lerp(ice,sunlit),fraction);
      colour.lerp(mist, .22*(1-ease(sat((y-180)/500))));
    }
    colour.toArray(rgb,3*k);
  }
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  const pt = positionWorld.xz;
  const pigment = attribute('color','vec3') as unknown as THREE.Node<'vec3'>;
  const plains = float(1).sub(smoothstep(920,2100,distance(pt)));
  const terrace = texture(detail,pt.div(548));
  const streaks = texture(detail,vec2(pt.x.mul(.003).add(pt.y.mul(.002)),pt.y.mul(.012).sub(pt.x.mul(.007))));
  const gusts = breeze(pt,terrace.g);
  const light = terrace.r.sub(.5).mul(.52).add(streaks.r.sub(.5).mul(.32))
    .add(streaks.g.sub(.5).mul(.28)).add(gusts.mul(.044));
  const grass = pigment.mul(light.add(1)).add(vec3(.022,.017,.008).mul(smoothstep(-.8,.97,gusts)));
  mat.colorNode = inWeather(mix(pigment,grass,plains) as THREE.Node<'vec3'>);
  // in sectors, so that what lies behind the camera costs nothing
  const SECTORS = 9, p = new THREE.Vector3();
  for (let s=0;s<SECTORS;++s) {
    const from = Math.floor(n*s/SECTORS), to = Math.floor(n*(s+1)/SECTORS), part = new THREE.BufferGeometry(), box = new THREE.Box3();
    for (const [name,a] of Object.entries(mesh.attributes)) part.setAttribute(name,a);
    // the hills first: the ranges behind them are left out once the real ones stand there
    const mine = indices.slice(from*(rows-1)*6,to*(rows-1)*6), row = (k: number) => k % ((rows-1)*6) < hills*6;
    const near = mine.filter((_,k) => row(k)), far = mine.filter((_,k) => !row(k));
    mine.set(near);
    mine.set(far,near.length);
    part.setIndex(new THREE.BufferAttribute(mine,1));
    whenMountains(() => part.setDrawRange(0,near.length));
    for (let i=from;i<=to;++i) for (let j=0;j<rows;++j) box.expandByPoint(p.fromArray(positions,3*(i%n+j*n)));
    part.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
    const ridge = new THREE.Mesh(part,mat);
    ridge.name='altai-ridges';
    group.add(ridge);
  }
  return group;
}
