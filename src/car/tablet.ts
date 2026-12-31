// The co-driver's tablet: the whole lap as a line, with the car on it.
import * as THREE from 'three/webgpu';
import { texture } from 'three/tsl';

const W = 512, H = 352, YELLOW = '#ffc629';

export class Tablet {
  readonly root = new THREE.Group();
  private readonly map = document.createElement('canvas');
  private readonly screen = document.createElement('canvas');
  private readonly picture: THREE.CanvasTexture;
  private readonly to: (x: number, z: number) => [number, number];
  private wait = 0;

  constructor(route: { x: number; z: number }[]) {
    for (const c of [this.map, this.screen]) { c.width = W; c.height = H; }
    const xs = route.map((p) => p.x), zs = route.map((p) => p.z), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const scale = Math.min((W - 60) / (x1 - x0), (H - 60) / (z1 - z0));
    this.to = (x, z) => [W / 2 + (x - (x0 + x1) / 2) * scale, H / 2 + (z - (z0 + z1) / 2) * scale];
    const g = this.map.getContext('2d')!;
    g.fillStyle = '#191b1a';
    g.fillRect(0, 0, W, H);
    g.beginPath();
    for (const p of route) g.lineTo(...this.to(p.x, p.z));
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = 9;
    g.strokeStyle = '#efece2';
    g.stroke();
    this.picture = new THREE.CanvasTexture(this.screen);
    this.picture.colorSpace = THREE.SRGBColorSpace;
    const shell = new THREE.Mesh(new THREE.BoxGeometry(.262, .184, .012), new THREE.MeshStandardNodeMaterial({ color: 0x151515, roughness: 1 }));
    const glow = new THREE.MeshBasicNodeMaterial();
    glow.colorNode = texture(this.picture).rgb.mul(.75);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(.244, .168), glow);
    face.position.z = .0066;
    this.root.add(shell, face);
    this.draw(route[0].x, route[0].z);
  }

  private draw(x: number, z: number): void {
    const g = this.screen.getContext('2d')!, [u, v] = this.to(x, z);
    g.drawImage(this.map, 0, 0);
    g.beginPath();
    g.arc(u, v, 13, 0, Math.PI * 2);
    g.fillStyle = YELLOW;
    g.fill();
    g.lineWidth = 5;
    g.strokeStyle = '#191b1a';
    g.stroke();
    this.picture.needsUpdate = true;
  }

  /** A few times a second is plenty. */
  update(dt: number, x: number, z: number): void {
    if ((this.wait -= dt) > 0) return;
    this.wait = .2;
    this.draw(x, z);
  }
}
