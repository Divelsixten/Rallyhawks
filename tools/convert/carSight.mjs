#!/usr/bin/env node
// Finds out which triangles of a closed car can be seen from outside and above the horizon, for src/car/slim.ts. The car
// is taken as the game builds it, so a dev server must be running. Run it again after a change of the car's GLB or of
// what src/car does to its meshes (until then the game draws such a mesh whole: slower, but right; it knows by the shape).
//
//   npx vite --port 3000 & node tools/convert/carSight.mjs vaz2108 fulvia falcon [--url http://localhost:3000/] [--chrome /path/to/chrome] [--looks 1200]
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2), arg = (k, d) => { const i = args.indexOf(k); return i < 0 ? d : args.splice(i, 2)[1]; };
const url = arg('--url', 'http://localhost:3000/'), executablePath = arg('--chrome', process.env.CHROME_PATH), looks = Number(arg('--looks', '1200'));
const browser = await chromium.launch({ executablePath }), page = await browser.newPage();
page.on('pageerror', (e) => console.error(String(e)));
// any file of the same server: the game itself must not start
await page.goto(`${url}data/camera.json`);
for (const id of args) {
  const found = await page.evaluate(async ({ id, looks }) => {
    const [{ loadCarModel }, { Cutout }, { shapeOf }, THREE] = await Promise.all([import('/src/car/carModel.ts'), import('/src/car/cutout.ts'), import('/src/car/slim.ts'), import('/node_modules/three/build/three.webgpu.js')]);
    const { root } = await loadCarModel(await (await fetch(`/data/cars/${id}.json`)).json());
    root.updateMatrixWorld(true);
    const body = root.getObjectByName('body'), v = new THREE.Vector3();
    // only what never moves against the body can be judged, and only that hides anything. Glass and what may leave with it hide nothing
    const parts = body.children.filter((o) => o.isMesh && o.visible).map((mesh) => {
      const g = mesh.geometry, p = g.attributes.position, at = new Float32Array(p.count * 3), index = Cutout.of(g).whole, m = mesh.material;
      for (let i = 0; i < p.count; i++) v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).toArray(at, 3 * i);
      return { name: mesh.name, shape: shapeOf(p, index, mesh.matrixWorld.getMaxScaleOnAxis()), at, q: new Float32Array(at.length), index, seen: new Uint8Array(index.length / 3), solid: !m.transparent && !m.alphaTest && !/glass|lamp|light|stickers/.test(m.name) };
    });
    const STEP = .004, HALF = 2.6, N = Math.ceil(2 * HALF / STEP), depth = new Float32Array(N * N);
    /** Every pixel whose middle lies in the triangle; stops when `put` says so. */
    const fill = (q, A, B, C, put) => {
      const ax = q[A], ay = q[A + 1], bx = q[B] - ax, by = q[B + 1] - ay, cx = q[C] - ax, cy = q[C + 1] - ay, det = bx * cy - cx * by;
      if (Math.abs(det) < 1e-9) return false;
      const x0 = Math.max(0, Math.ceil(ax + Math.min(0, bx, cx) - .5)), x1 = Math.min(N - 1, Math.floor(ax + Math.max(0, bx, cx) - .5)), y0 = Math.max(0, Math.ceil(ay + Math.min(0, by, cy) - .5)), y1 = Math.min(N - 1, Math.floor(ay + Math.max(0, by, cy) - .5));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + .5 - ax, py = y + .5 - ay, b = (px * cy - cx * py) / det, c = (bx * py - px * by) / det;
        if (b >= 0 && c >= 0 && b + c <= 1 && put(y * N + x, q[A + 2] + b * (q[B + 2] - q[A + 2]) + c * (q[C + 2] - q[A + 2]))) return true;
      }
      return false;
    };
    const LOW = Math.sin(-7 * Math.PI / 180);
    for (let n = 0; n < looks; n++) {
      // evenly over all directions from a little below the horizon up to straight above
      const up = LOW + (1 - LOW) * (n + .5) / looks, turn = n * Math.PI * (3 - Math.sqrt(5)), flat = Math.sqrt(1 - up * up);
      const to = new THREE.Vector3(flat * Math.cos(turn), up, flat * Math.sin(turn)), right = new THREE.Vector3(-Math.sin(turn), 0, Math.cos(turn)), high = new THREE.Vector3().crossVectors(to, right);
      depth.fill(-Infinity);
      for (const { at, q } of parts) for (let i = 0; i < at.length; i += 3) {
        const x = at[i], y = at[i + 1] - .7, z = at[i + 2];
        q[i] = (x * right.x + y * right.y + z * right.z + HALF) / STEP;
        q[i + 1] = (x * high.x + y * high.y + z * high.z + HALF) / STEP;
        q[i + 2] = x * to.x + y * to.y + z * to.z;
      }
      for (const { q, index, solid } of parts) if (solid) for (let t = 0; t < index.length; t += 3) fill(q, 3 * index[t], 3 * index[t + 1], 3 * index[t + 2], (k, z) => { if (z > depth[k]) depth[k] = z; return false; });
      // sheets that lie in each other all count
      for (const { q, index, seen } of parts) for (let t = 0; t < seen.length; t++) if (!seen[t]) seen[t] = +fill(q, 3 * index[3 * t], 3 * index[3 * t + 1], 3 * index[3 * t + 2], (k, z) => z > depth[k] - .001);
      if (n % 20 === 0) await new Promise((f) => setTimeout(f));
    }
    return Object.fromEntries(parts.map(({ name, shape, seen }) => {
      const bits = new Uint8Array(Math.ceil(seen.length / 8));
      seen.forEach((s, t) => { bits[t >> 3] |= s << (t & 7); });
      return [name, { n: seen.length, shape, seen: btoa(Array.from(bits, (b) => String.fromCharCode(b)).join('')), many: seen.reduce((a, b) => a + b, 0) }];
    }).filter(([, { n, many }]) => many < n * .97));
  }, { id, looks });
  for (const [name, { n, many }] of Object.entries(found)) { console.log(id, name, n, '->', many); delete found[name].many; }
  const glb = createHash('sha256').update(readFileSync(`public/assets/cars/${id}.glb`)).digest('hex').slice(0, 10);
  writeFileSync(`public/assets/cars/${id}.sight.json`, JSON.stringify({ glb, meshes: found }));
}
await browser.close();
