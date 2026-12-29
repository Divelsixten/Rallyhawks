// Renders remote multiplayer cars smoothly in the 3D scene using the shared ghost mesh shader,
// plus color-coded floating nameplates and stage progress bar dots.
import * as THREE from 'three/webgpu';
import { loadCar } from '../data';
import { ghostMesh } from '../game/ghostVisual';
import type { CarSnapshot, PlayerInfo } from './protocol';

interface RemoteCarEntry {
  player: PlayerInfo;
  mesh: THREE.Mesh | null;
  loading: boolean;
  carId: string;
  targetPos: THREE.Vector3;
  targetQuat: THREE.Quaternion;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  hasPose: boolean;
  progress: number;
  speedKmh: number;
  finished: boolean;
  finishTime: number | null;
  dnf: boolean;
  labelEl: HTMLElement | null;
  dotEl: HTMLElement | null;
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};

export class RemoteCars {
  private entries = new Map<string, RemoteCarEntry>();
  private labelsRoot: HTMLElement | null = null;
  private proj = new THREE.Vector3();

  constructor(private scene: THREE.Scene, private myPlayerId: string) {}

  attachLabels(parent: HTMLElement): void {
    const e = document.createElement('div');
    e.className = 'mp-labels';
    parent.prepend(e);
    this.labelsRoot = e;
  }

  syncPlayers(players: PlayerInfo[]): void {
    const activeIds = new Set<string>();
    for (const p of players) {
      if (p.id === this.myPlayerId) continue;
      activeIds.add(p.id);
      let entry = this.entries.get(p.id);
      if (!entry) {
        entry = {
          player: p,
          mesh: null,
          loading: false,
          carId: p.car,
          targetPos: new THREE.Vector3(),
          targetQuat: new THREE.Quaternion(),
          pos: new THREE.Vector3(),
          quat: new THREE.Quaternion(),
          hasPose: false,
          progress: 0,
          speedKmh: 0,
          finished: false,
          finishTime: null,
          dnf: false,
          labelEl: null,
          dotEl: null,
        };
        this.entries.set(p.id, entry);
        void this.loadMeshFor(entry, p);
      } else {
        entry.player = p;
        if (entry.carId !== p.car && !entry.loading) {
          void this.loadMeshFor(entry, p);
        }
        if (entry.labelEl) {
          const nameSpan = entry.labelEl.querySelector('.name');
          if (nameSpan && nameSpan.textContent !== p.name) nameSpan.textContent = p.name;
          const dot = entry.labelEl.querySelector<HTMLElement>('.dot');
          if (dot) dot.style.background = p.color;
        }
      }
    }
    for (const [id, entry] of this.entries) {
      if (!activeIds.has(id)) {
        if (entry.mesh) {
          this.scene.remove(entry.mesh);
          entry.mesh.geometry.dispose();
        }
        entry.labelEl?.remove();
        this.entries.delete(id);
      }
    }
  }

  private async loadMeshFor(entry: RemoteCarEntry, p: PlayerInfo): Promise<void> {
    entry.loading = true;
    entry.carId = p.car;
    try {
      const carData = await loadCar(p.car).catch(() => loadCar('swift'));
      const livery = carData.liveries[Math.min(p.livery, carData.liveries.length - 1)] ?? carData.liveries[0];
      const mesh = await ghostMesh(carData, {
        kind: 'livery',
        livery,
        tint: p.color,
        tintMix: 0.45,
        trim: '#181a1e',
      });
      if (!this.entries.has(p.id)) {
        mesh.geometry.dispose();
        return;
      }
      if (entry.mesh) {
        this.scene.remove(entry.mesh);
        entry.mesh.geometry.dispose();
      }
      mesh.userData.ghostGlow = 0.25;
      mesh.userData.ghostOpacity = 0.85;
      mesh.visible = entry.hasPose;
      entry.mesh = mesh;
      this.scene.add(mesh);
    } finally {
      entry.loading = false;
    }
  }

  applyTick(cars: CarSnapshot[]): void {
    for (const c of cars) {
      if (c.id === this.myPlayerId) continue;
      const entry = this.entries.get(c.id);
      if (!entry) continue;
      entry.progress = c.progress;
      entry.speedKmh = c.speedKmh;
      entry.finished = c.finished;
      entry.finishTime = c.finishTime;
      entry.dnf = c.dnf;
      if (Math.hypot(c.x, c.y, c.z) > 0.01 || c.clock > 0.05) {
        entry.targetPos.set(c.x, c.y, c.z);
        entry.targetQuat.set(c.qx, c.qy, c.qz, c.qw).normalize();
        if (!entry.hasPose || entry.pos.distanceTo(entry.targetPos) > 20) {
          entry.pos.copy(entry.targetPos);
          entry.quat.copy(entry.targetQuat);
        }
        entry.hasPose = true;
      }
    }
  }

  markers(): { id: string; name: string; color: string; progress: number }[] {
    const out: { id: string; name: string; color: string; progress: number }[] = [];
    for (const [id, e] of this.entries) {
      out.push({ id, name: e.player.name, color: e.player.color, progress: e.progress });
    }
    return out;
  }

  update(dt: number, playerPos: THREE.Vector3, camera: THREE.Camera, width: number, height: number, hidden: boolean): void {
    const k = dt > 0 ? 1 - Math.exp(-dt * 12) : 1;
    for (const e of this.entries.values()) {
      if (e.hasPose) {
        e.pos.lerp(e.targetPos, k);
        e.quat.slerp(e.targetQuat, k);
      }
      if (e.mesh) {
        if (!e.hasPose || e.dnf) {
          e.mesh.visible = false;
        } else {
          const pd = e.pos.distanceTo(playerPos);
          const cd = e.pos.distanceTo(camera.position);
          const alpha = 0.85 * smoothstep(2.2, 5.5, pd) * smoothstep(3.5, 8.0, cd);
          e.mesh.visible = alpha >= 0.05;
          e.mesh.userData.ghostOpacity = alpha;
          e.mesh.position.copy(e.pos);
          e.mesh.quaternion.copy(e.quat);
        }
      }
      if (this.labelsRoot) {
        if (!e.labelEl) {
          const el = document.createElement('div');
          el.className = 'mp-label';
          el.innerHTML = `<span class="dot"></span><span class="name"></span>`;
          (el.querySelector('.dot') as HTMLElement).style.background = e.player.color;
          (el.querySelector('.name') as HTMLElement).textContent = e.player.name;
          this.labelsRoot.appendChild(el);
          e.labelEl = el;
        }
        if (hidden || !e.hasPose || e.dnf) {
          e.labelEl.style.display = 'none';
          continue;
        }
        this.proj.copy(e.pos);
        this.proj.y += 2.1;
        this.proj.project(camera);
        if (this.proj.z < -1 || this.proj.z > 1) {
          e.labelEl.style.display = 'none';
          continue;
        }
        const x = (this.proj.x * 0.5 + 0.5) * width;
        const y = (-this.proj.y * 0.5 + 0.5) * height;
        const dist = e.pos.distanceTo(camera.position);
        if (x < -80 || x > width + 80 || y < -40 || y > height + 40 || dist > 260) {
          e.labelEl.style.display = 'none';
          continue;
        }
        const fade = 1 - smoothstep(140, 260, dist);
        e.labelEl.style.display = '';
        e.labelEl.style.opacity = fade.toFixed(2);
        e.labelEl.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px) translate(-50%, -100%)`;
      }
    }
  }

  dispose(): void {
    for (const e of this.entries.values()) {
      if (e.mesh) {
        this.scene.remove(e.mesh);
        e.mesh.geometry.dispose();
      }
      e.labelEl?.remove();
    }
    this.entries.clear();
    this.labelsRoot?.remove();
    this.labelsRoot = null;
  }
}
