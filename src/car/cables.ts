// Hanging dashboard cables (red, blue, black) in the VAZ-2108 cabin: stiff, rubber-damped loops pinned at both sockets
// and driven by the car's real G-forces, landings, suspension bumps and gravel/engine vibration.
import * as THREE from 'three/webgpu';
import { loose } from './wipers';

/** Clamped-beam shape: 0 (with zero slope) at both plugged ends, 1 at the hanging belly. */
export function cableWeight(t: number): number {
  const u = Math.max(0, Math.min(1, (t - .06) / .88));
  const s = u * (1 - u);
  return 16 * s * s;
}

/** Stiff, heavily damped 3D spring for a thick insulated cable hanging by `sag` metres. */
export class CableSpring {
  x = 0; y = 0; z = 0;
  private vx = 0; private vy = 0; private vz = 0;
  readonly omega: number;
  readonly damp: number;
  readonly limitH: number;
  readonly limitV: number;
  readonly gain: number;

  constructor(readonly sag: number, readonly phase: number) {
    const s = Math.max(.06, Math.min(.22, sag));
    // shorter loops are stiffer; thicker/longer cable damps slightly harder
    this.omega = 20 + 2.2 / s;
    const zeta = s > .14 ? .46 : .41;
    this.damp = 2 * zeta * this.omega;
    this.limitH = Math.min(.015, Math.max(.008, s * .085));
    this.limitV = this.limitH * .78;
    this.gain = s * .0068;
  }

  /** Landing or impact jolt (`strength` ~ 0..2). */
  jolt(strength: number): void {
    const k = Math.min(2.5, Math.max(0, strength));
    const scale = .22 + .12 * (this.sag / .17);
    this.vy -= scale * k;
    this.vx += Math.cos(this.phase) * .07 * k;
    this.vz += Math.sin(this.phase) * .09 * k;
  }

  /** Advance the spring with car acceleration (m/s²: ahead, right) and front-suspension bump rate (m/s). */
  step(dt: number, ahead: number, right: number, bump: number): void {
    const w2 = this.omega * this.omega;
    // inertial push opposes car acceleration; steady-state deflection = -accel * gain
    const fx = -ahead * w2 * this.gain;
    const fz = -right * w2 * this.gain;
    const fy = -Math.max(-2.5, Math.min(2.5, bump)) * 18 * this.gain * this.omega;
    for (let left = Math.min(dt, .08); left > 0; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      this.vx += (fx - w2 * this.x - this.damp * this.vx) * h;
      this.vy += (fy - w2 * this.y - this.damp * this.vy) * h;
      this.vz += (fz - w2 * this.z - this.damp * this.vz) * h;
      this.x += this.vx * h;
      this.y += this.vy * h;
      this.z += this.vz * h;
    }
    if (Math.abs(this.x) > this.limitH) { this.x = Math.sign(this.x) * this.limitH; this.vx *= -.25; }
    if (Math.abs(this.z) > this.limitH) { this.z = Math.sign(this.z) * this.limitH; this.vz *= -.25; }
    if (Math.abs(this.y) > this.limitV) { this.y = Math.sign(this.y) * this.limitV; this.vy *= -.25; }
  }

  /** Current car-space offset (m), including small upward arc pull so the loop does not stretch. */
  offset(time: number, rattle: number, out: THREE.Vector3): THREE.Vector3 {
    const arc = Math.min(this.limitV * .5, (this.x * this.x + this.z * this.z) / (2 * Math.max(.06, this.sag)));
    // subtle high-frequency buzz on gravel / engine load (~0.2..1.1 mm)
    const p = time * (16 + this.phase * 2.1) + this.phase * 5;
    const vib = rattle * (.0004 + .0007 * (this.sag / .17));
    return out.set(
      this.x + Math.sin(p) * vib * .6,
      this.y + arc + Math.cos(p * 1.37) * vib,
      this.z + Math.sin(p * .83 + 1.2) * vib * .8,
    );
  }
}

interface Strand {
  spring: CableSpring;
  corners: Uint32Array;
  rest: Float32Array;
  weights: Float32Array;
  lo: number;
  hi: number;
}

/** Finds the loose hanging cable loops inside `bodysalon_2` and deforms them in place when inside the cabin. */
export class Cables {
  private readonly strands: Strand[] = [];
  private readonly invLinear = new THREE.Matrix3();
  private readonly tmp = new THREE.Vector3();
  private time = 0;
  private prevComp = -1;
  private dirty = false;

  /** `mesh`: `bodysalon_2` while still standing in the car's own coordinates. */
  constructor(private readonly mesh: THREE.Mesh) {
    mesh.updateWorldMatrix(true, false);
    this.invLinear.setFromMatrix4(mesh.matrixWorld).invert();
    this.find();
  }

  /** Number of hanging cable strands found (for checks). */
  get count(): number { return this.strands.length; }

  private find(): void {
    const { geometry: g } = this.mesh, pos = g.getAttribute('position'), { of, whole } = loose(this.mesh);
    // group triangles by loose island inside the dashboard cable zone (between trip-meter and passenger side)
    const islands = new Map<object, { box: [number, number, number, number, number, number]; tris: number[] }>();
    for (let t = 0; t < whole.length; t += 3) {
      const l = of(whole[t]), [x0, x1, y0, y1, z0, z1] = l.box;
      if (x0 <= .45 || x1 >= .72 || y0 <= .55 || y1 >= .85 || z0 <= .24 || z1 >= .44) continue;
      if (Math.max(x1 - x0, y1 - y0, z1 - z0) <= .08) continue;
      let entry = islands.get(l);
      if (!entry) islands.set(l, entry = { box: l.box, tris: [] });
      entry.tris.push(whole[t], whole[t + 1], whole[t + 2]);
    }
    const p = new THREE.Vector3();
    let idx = 0;
    for (const { box, tris } of islands.values()) {
      // weld coincident vertices inside this cable so double-BFS traces the true tube centerline
      const keyOf = new Map<string, number>(), wCoords: number[] = [], cornerToWeld = new Map<number, number>();
      for (let k = 0; k < tris.length; k++) {
        const c = tris[k];
        if (cornerToWeld.has(c)) continue;
        p.fromBufferAttribute(pos, c).applyMatrix4(this.mesh.matrixWorld);
        const key = `${Math.round(p.x * 2000)},${Math.round(p.y * 2000)},${Math.round(p.z * 2000)}`;
        let w = keyOf.get(key);
        if (w === undefined) { w = wCoords.length / 3; keyOf.set(key, w); wCoords.push(p.x, p.y, p.z); }
        cornerToWeld.set(c, w);
      }
      const nw = wCoords.length / 3;
      if (nw < 12) continue;
      const adj: number[][] = Array.from({ length: nw }, () => []);
      for (let k = 0; k < tris.length; k += 3) {
        const a = cornerToWeld.get(tris[k])!, b = cornerToWeld.get(tris[k + 1])!, c = cornerToWeld.get(tris[k + 2])!;
        adj[a].push(b, c); adj[b].push(a, c); adj[c].push(a, b);
      }
      const bfs = (starts: number[]) => {
        const d = new Int32Array(nw).fill(-1);
        const q = new Int32Array(nw);
        let head = 0, tail = 0, far = starts[0];
        for (const s of starts) if (d[s] < 0) { d[s] = 0; q[tail++] = s; }
        while (head < tail) {
          const u = q[head++], du = d[u];
          if (du > d[far]) far = u;
          for (const v of adj[u]) if (d[v] < 0) { d[v] = du + 1; q[tail++] = v; }
        }
        return { d, far };
      };
      const ringNear = (seed: number) => {
        const sx = wCoords[seed * 3], sy = wCoords[seed * 3 + 1], sz = wCoords[seed * 3 + 2], out: number[] = [];
        for (let u = 0; u < nw; u++) {
          const dx = wCoords[u * 3] - sx, dy = wCoords[u * 3 + 1] - sy, dz = wCoords[u * 3 + 2] - sz;
          if (dx * dx + dy * dy + dz * dz < .015 * .015) out.push(u);
        }
        return out;
      };
      const b1 = bfs([0]), ringA = ringNear(b1.far), b2 = bfs(ringA), ringB = ringNear(b2.far), b3 = bfs(ringB);
      // estimate actual sag from the higher socket end down to the belly
      let endAY = 0, endBY = 0;
      for (const u of ringA) endAY += wCoords[u * 3 + 1];
      for (const u of ringB) endBY += wCoords[u * 3 + 1];
      const topY = Math.max(endAY / ringA.length, endBY / ringB.length);
      const sag = Math.max(.06, topY - box[2]);

      const corners: number[] = [], weights: number[] = [];
      for (const [c, wId] of cornerToWeld) {
        const dA = b2.d[wId], dB = b3.d[wId];
        if (dA < 0 || dB < 0) continue;
        const w = cableWeight(dA / Math.max(1, dA + dB));
        if (w <= 1e-4) continue;
        corners.push(c);
        weights.push(w);
      }
      if (!corners.length) continue;
      // sort by buffer index for tighter GPU update ranges
      const order = corners.map((c, i) => [c, weights[i]] as const).sort((a, b) => a[0] - b[0]);
      const cArr = new Uint32Array(order.length), wArr = new Float32Array(order.length), rest = new Float32Array(order.length * 3);
      for (let i = 0; i < order.length; i++) {
        const c = order[i][0];
        cArr[i] = c;
        wArr[i] = order[i][1];
        rest[i * 3] = pos.getX(c);
        rest[i * 3 + 1] = pos.getY(c);
        rest[i * 3 + 2] = pos.getZ(c);
      }
      this.strands.push({ spring: new CableSpring(sag, 1.1 + idx * 1.9), corners: cArr, rest, weights: wArr, lo: cArr[0], hi: cArr[cArr.length - 1] });
      idx++;
    }
  }

  jolt(strength: number): void {
    for (const s of this.strands) s.spring.jolt(strength);
  }

  /** Step cable physics and upload vertex offsets when `inside` the cabin. */
  update(dt: number, ahead: number, right: number, frontComp: number, speedKmh: number, rpm: number, grounded: number, inside: boolean): void {
    if (!this.strands.length) return;
    const bump = this.prevComp >= 0 && dt > 1e-4 ? (frontComp - this.prevComp) / dt : 0;
    this.prevComp = frontComp;
    this.time += dt;
    for (const s of this.strands) s.spring.step(dt, ahead, right, bump);

    if (!inside) {
      if (!this.dirty) return;
      this.reset();
      return;
    }

    const rattle = Math.min(1, (Math.min(1, speedKmh / 90) * grounded) * .85 + Math.max(0, (rpm - 800) / 6500) * .3 + .12);
    const attr = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    attr.clearUpdateRanges();
    for (const { spring, corners, rest, weights, lo, hi } of this.strands) {
      const off = spring.offset(this.time, rattle, this.tmp).applyMatrix3(this.invLinear);
      const ox = off.x, oy = off.y, oz = off.z;
      for (let i = 0; i < corners.length; i++) {
        const w = weights[i], b = corners[i] * 3, r = i * 3;
        arr[b] = rest[r] + ox * w;
        arr[b + 1] = rest[r + 1] + oy * w;
        arr[b + 2] = rest[r + 2] + oz * w;
      }
      attr.addUpdateRange(lo * 3, (hi - lo + 1) * 3);
    }
    attr.needsUpdate = true;
    this.dirty = true;
  }

  private reset(): void {
    const attr = this.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = attr.array as Float32Array;
    attr.clearUpdateRanges();
    for (const { corners, rest, lo, hi } of this.strands) {
      for (let i = 0; i < corners.length; i++) {
        const b = corners[i] * 3, r = i * 3;
        arr[b] = rest[r]; arr[b + 1] = rest[r + 1]; arr[b + 2] = rest[r + 2];
      }
      attr.addUpdateRange(lo * 3, (hi - lo + 1) * 3);
    }
    attr.needsUpdate = true;
    this.dirty = false;
  }
}
