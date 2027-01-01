import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { chipGeometry } from '../src/fx/pool';
import { Stones, getQuarry, madeQuarry, model, pebble, scannedQuarry, sculptures, type Quarry, type Scans, type Stone } from '../src/world/stones';

const eye = (x: number, y = 1.6, z = 0) => { const c = new THREE.PerspectiveCamera(); c.position.set(x, y, z); return c; };
const high = { spacing: 1, reach: 1 }, low = { spacing: 1.3, reach: .64, plain: true };
const stone = (x: number, s = .5, z = 0): Stone => ({ x, y: s * .15, z, size: [s, s, s], turn: new THREE.Quaternion(), sort: 'worn', warm: .3, moss: .5 });
/** What a field draws: for every level its triangles and where its stones lie. */
const drawn = (f: Stones) => f.group.children.map((m) => {
  const g = (m as THREE.Mesh<THREE.InstancedBufferGeometry>).geometry, a = g.getAttribute('aAt') as THREE.InterleavedBufferAttribute;
  return { triangles: g.index!.count / 3, at: m.visible ? Array.from({ length: g.instanceCount }, (_, i) => a.getX(i)) : [] };
});
const sphere = Array.from({ length: 600 }, (_, i) => { const y = 1 - (i + .5) / 300, k = Math.sqrt(1 - y * y); return new THREE.Vector3(Math.cos(i * 2.4) * k, y, Math.sin(i * 2.4) * k); });

const shapes = sculptures(), made = madeQuarry(shapes), scans = JSON.parse(readFileSync('public/assets/stones.json', 'utf8')) as Scans;
const blank = new Uint8Array(4 * 1536 * 1024).fill(128), planes = new Uint8Array(4 * 1536 * 4096).fill(128), scanned = scannedQuarry(scans, blank, planes);

/** Every triangle of every model: its corners, with the shape and the level it belongs to. */
function triangles({ points, levels }: Quarry, each: (v: THREE.Vector3[], kind: number, level: number) => void): void {
  const { data, width, height } = points.image as unknown as { data: Float32Array; width: number; height: number }, v = [0, 1, 2].map(() => new THREE.Vector3());
  for (let kind = 0; kind < height; kind++) levels.forEach((g, level) => {
    const at = g.getAttribute('aPoint'), index = g.index!;
    for (let i = 0; i < index.count; i += 3) each(v.map((q, k) => q.fromArray(data, 4 * (at.getX(index.getX(i + k)) + kind * width))), kind, level);
  });
}

describe('the shapes of stones', () => {
  it('are six views of five scans, or eight made lumps of about the same size', () => {
    expect(scans.stones).toHaveLength(6);
    expect(new Set(scans.stones.map((s) => s.from)).size).toBe(5);
    for (const [q, kinds] of [[made, 8], [scanned, 6]] as const) {
      expect(new Set(Object.values(q.sorts).flat())).toEqual(new Set(Array.from({ length: kinds }, (_, i) => i)));
      expect(q.levels.map((g) => g.index!.count / 3)).toEqual([720, 180, 80, 20]);
      const wide = Array.from({ length: kinds }, () => 0), high = [...wide];
      triangles(q, (v, kind, level) => { if (!level) for (const p of v) { wide[kind] = Math.max(wide[kind], Math.hypot(p.x, p.z)); high[kind] = Math.max(high[kind], p.y); } });
      for (const w of wide) expect(w).toBeGreaterThan(.75), expect(w).toBeLessThan(1.6);
      for (const h of high) expect(h).toBeGreaterThan(.25), expect(h).toBeLessThan(1.1);
    }
    const all = shapes.map((s) => sphere.map((d) => s.at(d.x, d.y, d.z)));
    for (let a = 0; a < 8; a++) for (let b = 0; b < a; b++) expect(Math.max(...all[a].map((r, i) => Math.abs(r - all[b][i])))).toBeGreaterThan(.15);
  });

  it('have models whose triangles all face outwards, plain ones as large as the full ones', () => {
    for (const q of [made, scanned]) {
      let inside = 0;
      const size = q.levels.map(() => [0, 0, 0, 0, 0, 0, 0, 0]);
      triangles(q, (v, kind, level) => {
        const across = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])), volume = across.dot(v[0]) / 6;
        if (volume <= 0) inside++;
        size[level][kind] += volume;
      });
      expect(inside).toBe(0);
      size[0].forEach((full, kind) => { if (full) for (const l of [1, 2, 3]) expect(size[l][kind] / full).toBeGreaterThan(q === made ? .55 : .98), expect(size[l][kind] / full).toBeLessThan(q === made ? 1.3 : 1.02); });
    }
  });

  it('lie on the surface their relief was taken from', () => {
    let off = 0;
    triangles(made, (v, kind) => { for (const q of v) { const d = q.clone().normalize(); off = Math.max(off, Math.abs(q.length() / shapes[kind].at(d.x, d.y, d.z) - 1)); } });
    expect(off).toBeLessThan(.19);
    const { data, width, height } = made.relief.image as unknown as { data: Uint8Array; width: number; height: number };
    off = 0;
    for (let k = 0; k < width * height; k += 7) off = Math.max(off, Math.abs(Math.hypot(data[4 * k] - 127.5, data[4 * k + 1] - 127.5, data[4 * k + 2] - 127.5) / 127.5 - 1));
    expect(off).toBeLessThan(.02);
    // the middle of each tile is the top of its stone
    for (let kind = 0; kind < 8; kind++) expect(data[4 * ((kind % 4 + .5) * width / 4 + (Math.floor(kind / 4) + .5) * height / 2 * width) + 1]).toBeGreaterThan(190);
  });

  it('are made when there are no scans, also as meshes for the road', () => {
    expect(getQuarry().colour).toBeNull();
    const g = model(5, 2);
    expect(g.index!.count / 3).toBe(80);
    expect(new Set(g.getAttribute('aKind').array)).toEqual(new Set([5]));
    expect(g.getAttribute('normal').count).toBe(g.getAttribute('position').count);
  });

  it('fly off the wheels as rounded gravel of 80 triangles with true normals', () => {
    for (const g of [chipGeometry(), pebble(shapes[6], 1)]) {
      const p = g.getAttribute('position'), n = g.getAttribute('normal');
      expect(g.index!.count / 3).toBe(80);
      for (let i = 0; i < p.count; i++) {
        const a = new THREE.Vector3().fromBufferAttribute(n, i);
        expect(a.length()).toBeCloseTo(1, 4);
        expect(a.dot(new THREE.Vector3().fromBufferAttribute(p, i).normalize())).toBeGreaterThan(.3);
      }
    }
  });
});

describe('the field of stones', () => {
  it('draws near ones in full, far ones plain and the furthest not at all', () => {
    const f = new Stones(() => 0);
    for (const x of [3, 25, 110, 400]) f.add(stone(x));
    f.setQuality(high);
    f.update(eye(0));
    expect(drawn(f)).toEqual([{ triangles: 720, at: [3] }, { triangles: 180, at: [25] }, { triangles: 20, at: [110] }]);
    f.setQuality(low); // does not look as far
    f.update(eye(0));
    expect(drawn(f).map((l) => l.at)).toEqual([[3], [25], []]);
    f.update(eye(398));
    expect(drawn(f).map((l) => l.at)).toEqual([[400], [], []]);
  });

  it('never has more than 64 in full, and shows the rest plainer', () => {
    const f = new Stones(() => 0);
    for (let i = 0; i < 400; i++) f.add(stone(1 + i % 20 * .2, .5, Math.floor(i / 20) * .2));
    f.setQuality(high);
    f.update(eye(0));
    expect(drawn(f).map((l) => l.at.length)).toEqual([64, 256, 80]);
  });

  it('hides what stands behind a hill', () => {
    const f = new Stones((x) => 30 * Math.exp(-(((x - 60) / 15) ** 2)));
    f.add(stone(130));
    f.setQuality(high);
    f.update(eye(0));
    expect(drawn(f).flatMap((l) => l.at)).toEqual([]);
    f.update(eye(100));
    expect(drawn(f).flatMap((l) => l.at)).toEqual([130]);
  });

  it('moves one alone when the car pushes it, also into another cell', () => {
    const f = new Stones(() => 0), s = stone(31);
    f.add(stone(5));
    const moved = f.add(s);
    f.setQuality(high);
    f.update(eye(20));
    const level = drawn(f).findIndex((l) => l.at.includes(31));
    s.x = 34;
    moved();
    expect(drawn(f)[level].at).toContain(34);
    f.update(eye(33));
    expect(drawn(f)[0].at).toEqual([34]);
    expect(drawn(f)[1].at).toEqual([5]);
  });
});
