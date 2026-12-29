import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { GroundIndex, TileLayer, type Ground } from '../src/world/vegetation';
import { DEM_RES, HALF_WORLD, HEIGHT_RES } from '../src/world/playground';

const blank = (n: number) => new THREE.DataTexture(new Uint8Array(n * n * 4), n, n);
const ground: Ground = { heightTex: blank(DEM_RES + 1), maskTex: blank(HEIGHT_RES), detail: blank(4), slopeTex: blank(4), minY: 0, maxY: 10 };

const SIZE = 8;
function layer(grows: (x: number, z: number) => boolean, inner = 0, outer = 60) {
  return new TileLayer({
    name: 'test', cells: 4, spacing: SIZE / 4, inner, outer, grows, ground: new GroundIndex(ground),
    geometry: new THREE.PlaneGeometry(), material: new THREE.MeshBasicMaterial(),
  });
}

/** World centres of the tiles that the layer draws from this eye point. */
function draw(l: TileLayer, eye: THREE.Vector3, target: THREE.Vector3) {
  const cam = new THREE.PerspectiveCamera(50, 16 / 9, .1, 2000);
  cam.position.copy(eye);
  cam.lookAt(target);
  cam.updateMatrixWorld();
  l.update(eye, new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)));
  const at = l.mesh.geometry.getAttribute('aTile');
  return Array.from({ length: l.visible }, (_, k) => ({ x: (at.getX(k) / 4 + .5) * SIZE, z: (at.getY(k) / 4 + .5) * SIZE }));
}

describe('vegetation tiles', () => {
  const eye = new THREE.Vector3(3, 2, 5), ahead = new THREE.Vector3(103, 2, 5);

  it('draws what is ahead and in range, nearest first, and nothing behind the camera', () => {
    const tiles = draw(layer(() => true), eye, ahead);
    expect(tiles.length).toBeGreaterThan(20);
    const d = tiles.map((t) => Math.hypot(t.x - eye.x, t.z - eye.z));
    expect(d).toEqual([...d].sort((a, b) => a - b));
    expect(Math.max(...d)).toBeLessThan(60 + SIZE);
    expect(Math.min(...tiles.map((t) => t.x))).toBeGreaterThan(eye.x - SIZE);
    // every tile centre in the middle of the view is there
    for (let x = 12; x < 60; x += SIZE) expect(tiles.some((t) => t.x === x && t.z === 4)).toBe(true);
  });

  it('skips the inner range and tiles where nothing grows', () => {
    const far = draw(layer(() => true, 40), eye, ahead);
    expect(Math.min(...far.map((t) => Math.hypot(t.x - eye.x, t.z - eye.z)))).toBeGreaterThan(40 - SIZE);
    const bare = layer(() => false);
    expect(draw(bare, eye, ahead)).toEqual([]);
    expect(bare.mesh.visible).toBe(false);
  });

  it('stays within the tile buffer at the corner of the map', () => {
    const l = layer(() => true, 0, 300);
    const tiles = draw(l, new THREE.Vector3(HALF_WORLD, 60, HALF_WORLD), new THREE.Vector3(0, 0, 0));
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.length).toBeLessThanOrEqual(l.mesh.geometry.getAttribute('aTile').count);
  });
});
