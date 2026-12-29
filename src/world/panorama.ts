// Panorama around the playable DEM. Relief beyond the map is a visual interpretation of
// steppe-horizon.bin. Its secondary ridges and snow gullies are procedural, not survey data.
import * as THREE from 'three/webgpu';
import { attribute, float, length as distance, cameraPosition, dot, max, mix, normalize, positionWorld, pow, saturate, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { breeze } from './meadow';
import { fogU } from '../look/fog';
import { blend, ease, noise, sat } from './relief';

function buildSky(detail: THREE.DataTexture) {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, fog: false });
  const ray = normalize(positionWorld.sub(cameraPosition));
  const up = max(ray.y, 0);
  const spot = saturate(dot(ray, fogU.toSun));
  const wash = mix(vec3(.95,.76,.51), vec3(.25,.49,.68), smoothstep(.007,.26,up));
  const blue = mix(wash, vec3(.075,.225,.44), smoothstep(.2,.72,up));
  const p = vec2(ray.x,ray.z).div(up.add(.07));
  const cloudUV = vec2(p.x.mul(.058).sub(p.y.mul(.025)), p.y.mul(.19).add(p.x.mul(.075)));
  const high = texture(detail, cloudUV);
  const veil = smoothstep(.54,.76,high.r.mul(.76).add(high.g.mul(.24))).mul(smoothstep(.03,.16,up)).mul(.44);
  const light = pow(spot,7).mul(.22).add(pow(spot,85).mul(.54)).add(pow(spot,540).mul(.95));
  const disk = smoothstep(.99984,.99989,spot).mul(3.6);
  mat.colorNode = mix(blue,vec3(1.25,1.09,.85),veil).add(vec3(1.1,.7,.29).mul(light)).add(vec3(1,.88,.60).mul(disk));
  const sky = new THREE.Mesh(new THREE.SphereGeometry(9260,48,28),mat);
  sky.name = 'assy-sky';
  sky.frustumCulled = false;
  sky.renderOrder = 3;
  return sky;
}

type Sample = (x: number, z: number) => number;

export function buildPanorama(half: number, grid: number, edge: Sample, dem: Sample, detail: THREE.DataTexture) {
  const group = new THREE.Group();
  group.name = 'tian-shan-horizon';
  group.add(buildSky(detail));

  // First row shares every vertex on the four sides of the collider. The next rows fan
  // out into rings, with tighter spacing along the skyline than on the valley floor.
  const n = grid * 4;
  const rows = 78;
  const positions = new Float32Array(rows * n * 3);
  const rgb = new Float32Array(positions.length);
  const indices = new Uint32Array((rows - 1) * n * 6);
  const mesh = new THREE.BufferGeometry();
  mesh.setAttribute('position', new THREE.BufferAttribute(positions,3));
  mesh.setAttribute('color',new THREE.BufferAttribute(rgb,3));
  let next = 0;
  for (let i = 0; i < n; ++i) {
    const side = Math.floor(i / grid);
    const d = (2 * (i % grid) / grid - 1) * half;
    const bx = [half, -d, -half, d][side], bz = [d, half, -d, -half][side];
    const length = Math.hypot(bx,bz);
    const nx = bx / length, nz = bz / length;
    const h0 = edge(bx,bz);
    const rib = noise(nx * 7 + 21, nz * 7 - 4);
    const shoulder = noise(nx * 4, nz * 4);
    const summit = 4590 + 680 * (shoulder - .5) + (rib - .5) * 370;
    for (let j=0;j<rows;++j) {
      const k = i + j*n;
      const r = j <= 16 ? blend(length,1420,j / 16)
        : j <= 32 ? 1420 + (j-16)*69
        : j <= 68 ? blend(2524,summit,(j-32)/36)
        : summit + (j-68)*129;
      const x = nx * r, z = nz * r;
      const relief = dem(x,z);
      const low = noise(x/338,z/338);
      const shoulderH = 14 + relief*.076 + (low-.5)*65 + (noise(x/156,z/156)-.5)*18;
      const upland = shoulderH + (87 + 105 * shoulder + 121*(low-.5) + (relief-380)*.17)
        * Math.exp(-(((r-1930-150*(rib-.5))/392)**2));
      let y = blend(h0, upland, ease(sat((r-length)/344)));
      if (j > 32) {
        // Angular, correlated ridges. Widen the glacial valleys towards the foot.
        const t = sat((j-32)/36);
        const a = nx * 13 + (1-t)*1.7, b = nz * 13 + (1-t)*.62;
        const ribs = 1 - Math.abs(noise(a,b)*2-1);
        const cuts = 1 - Math.abs(noise(a*3.29 + t,b*3.29 - t)*2-1);
        const peaks = 160 + .60 * relief + 360*shoulder + 245*ribs + 112*cuts + 395*(rib-.5) + 92*(noise(a*8,b*8)-.5);
        const spurs = (noise(x/262,z/262)-.5)*137 + (noise(x/105,z/105)-.5)*61;
        const toe = ease(sat((j-32)/7));
        y = blend(y, 80 + t * (peaks-80) + spurs*(.41 + t*.59),toe);
        y -= Math.max(0,j-68) * 52;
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
  const sage = new THREE.Color(.081,.128,.067), straw = new THREE.Color(.358,.259,.105);
  const mist = new THREE.Color(.38,.45,.492);
  for (let k=0;k<positions.length/3;++k) {
    const x=positions[k*3],y=positions[k*3+1],z=positions[k*3+2];
    const j=Math.floor(k/n);
    normal.fromBufferAttribute(normals,k);
    const sunlit = ease(sat(normal.dot(sun)*1.27+.12));
    const strata = noise(x/180,z/180);
    const weather = .66*noise(x/378+1.3,z/378)+.34*strata;
    if (j<=32) {
      const tint = sat(.42 + .86*(weather-.5) + .26*sunlit);
      colour.copy(sage).lerp(straw,tint).multiplyScalar(.66+sunlit*.8);
      colour.lerp(shade,ease(sat((j-7)/19))*.78);
      colour.lerp(mist, .19*ease(sat(j/26)));
    } else {
      const light = sat(sunlit*.89+strata*.11);
      colour.copy(shade).lerp(rock,light);
      const snowline = 582 + 110*(weather-.5) + 130*(strata-.5);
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
  mat.colorNode = mix(pigment,grass,plains);
  const ridge = new THREE.Mesh(mesh,mat);
  ridge.name='assy-ridges';
  group.add(ridge);
  return group;
}
