import { expect, test } from 'vitest';
import * as THREE from 'three/webgpu';
import { roundEdges } from '../src/car/cabin';

test('a box knows how far every corner is from its hard edges, a flat sheet has none', () => {
  const g = roundEdges(new THREE.BoxGeometry(1, 1, 1), new THREE.Matrix4()), edge = g.getAttribute('aEdge'), soft = g.getAttribute('aSoft'), p = g.getAttribute('position');
  for (let i = 0; i < edge.count; i += 3) {
    // each triangle has two outer edges (0 at their corners, 1 across) and the diagonal inside the face, which is no edge
    const zero = [0, 1, 2].map((k) => [0, 1, 2].filter((c) => edge.getComponent(i + c, k) === 0).length).sort();
    expect(zero).toEqual([0, 2, 2]);
  }
  // rounded, a corner looks away from the middle
  for (let i = 0; i < p.count; i++) expect(soft.getX(i) * p.getX(i) + soft.getY(i) * p.getY(i) + soft.getZ(i) * p.getZ(i)).toBeGreaterThan(.84);
  const flat = roundEdges(new THREE.PlaneGeometry(1, 1, 3, 3), new THREE.Matrix4()).getAttribute('aEdge');
  expect(Math.min(...(flat.array as Float32Array))).toBe(1);
});
