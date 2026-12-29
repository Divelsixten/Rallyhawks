import { readFileSync } from 'node:fs';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createWorld, initPhysics } from '../src/sim/physics';
import { buildPlayground, DEM_RES, WORLD_SIZE, meadowDryness, poppyPatchAt, type DemMeta, type SteppeDem } from '../src/world/playground';

function loadDem(): SteppeDem {
  const meta = JSON.parse(readFileSync('public/data/steppe-dem.json', 'utf8')) as DemMeta;
  const toU16 = (p: string) => {
    const b = readFileSync(p);
    return new Uint16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  return { meta, valley: toU16('public/data/steppe-dem.bin'), horizon: toU16('public/data/steppe-horizon.bin') };
}

describe('kazakh steppe DEM circuit', () => {
  it('keeps steppe dryness and wild poppy patch masks within [0, 1]', () => {
    for (const [x, z] of [[0, 0], [220, -140], [-310, 260], [400, 120]]) {
      const d = meadowDryness(x, z, 12);
      const p = poppyPatchAt(x, z);
      expect(d).toBeGreaterThanOrEqual(0);
      expect(d).toBeLessThanOrEqual(1);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });

  it('builds a DEM rally circuit that spawns on gravel and reports steppe grass off-road', async () => {
    const rapier = await initPhysics();
    const world = createWorld(rapier);
    const pg = buildPlayground(loadDem(), rapier, world);
    expect(pg.lapLengthM).toBeGreaterThan(2000);
    expect(pg.maxY).toBeGreaterThan(pg.minY + 10);
    const sp = pg.spawn();
    expect(pg.surfaceAt(null as never, undefined, sp.position)).toBe('gravel');
    expect(pg.surfaceAt(null as never, undefined, new THREE.Vector3(0, 0, 0))).toBe('grass');
    world.free();
  });
});

describe('Assy Plateau ground cover', () => {
  let world: ReturnType<typeof createWorld>;
  let pg: ReturnType<typeof buildPlayground>;
  beforeAll(async () => {
    const rapier = await initPhysics();
    world = createWorld(rapier);
    pg = buildPlayground(loadDem(), rapier, world);
  });
  afterAll(() => world.free());

  it('packs every terrain vertex, including the outer row, to the nearest 16-bit height', () => {
    const ground = pg.group.getObjectByName('steppe-terrain') as THREE.Mesh;
    const position = ground.geometry.getAttribute('position');
    const { width, height, data } = pg.heightTex.image;
    expect([width,height]).toEqual([DEM_RES+1,DEM_RES+1]);
    expect(position.count).toEqual(width*height);
    const step = (pg.maxY-pg.minY)/65535;
    let worst = 0;
    for (let i=0;i<position.count;i++) {
      const decoded = pg.minY + (256*data![4*i]+data![4*i+1])*step;
      worst = Math.max(worst,Math.abs(decoded-position.getY(i)));
    }
    expect(worst).toBeLessThanOrEqual(.5*step+.000003);
    expect(pg.heightTex.magFilter).toBe(THREE.NearestFilter);
  });

  it('joins the distant hills to all four sides of the driveable mesh', () => {
    const ground = pg.group.getObjectByName('steppe-terrain') as THREE.Mesh;
    const ridges = pg.group.getObjectByName('assy-ridges') as THREE.Mesh;
    const pos = ground.geometry.getAttribute('position');
    const edge = ridges.geometry.getAttribute('position');
    const onEdge = new Set<number>();
    let gap = 0;
    for (let i=0;i<4*DEM_RES;i++) {
      const x = edge.getX(i), z = edge.getZ(i);
      const u = Math.round((x/WORLD_SIZE+.5)*DEM_RES);
      const v = Math.round((z/WORLD_SIZE+.5)*DEM_RES);
      const k = u + v*(DEM_RES+1);
      onEdge.add(k);
      gap = Math.max(gap,Math.abs(pos.getX(k)-x),Math.abs(pos.getZ(k)-z),Math.abs(pos.getY(k)-edge.getY(i)));
    }
    expect(gap).toBeLessThan(.00001);
    expect(onEdge.size).toBe(4*DEM_RES);
  });

  it('keeps the road clear and the tyre offsets on opposite sides of the centreline', () => {
    const { width, data } = pg.maskTex.image;
    const pixel = (x:number,z:number) => {
      const cell = (n:number) => Math.round((n/WORLD_SIZE+.5)*(width-1));
      return 4*(cell(x) + cell(z)*width);
    };
    for (let s=0;s<pg.lapLengthM;s+=13) {
      const {p,dx,dz} = pg.road.sampleAt(s);
      const centre = pixel(p.x,p.z);
      expect(data![centre]).toBe(255);
      expect(data![centre+3]).toBe(0);
      const right = pixel(p.x-3*dz,p.z+3*dx);
      const left = pixel(p.x+3*dz,p.z-3*dx);
      expect(data![right+1]).toBeGreaterThan(128);
      expect(data![left+1]).toBeLessThan(128);
    }
  });
});
