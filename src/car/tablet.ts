// The co-driver's tablet: the whole lap as a line, with the car on it.
import * as THREE from 'three/webgpu';
import { length, mix, smoothstep, texture, uv, vec2, vec3 } from 'three/tsl';
import { uniform } from '../look/shared';

const W = 512, H = 352;
const YELLOW = new THREE.Color('#ffc629'), INK = new THREE.Color('#191b1a');

export class Tablet {
  readonly root = new THREE.Group();
  /** Where the car is on the screen, in its pixels. The shader draws the dot: a new picture each time would have to be sent to the GPU. */
  private readonly at = uniform(new THREE.Vector2());
  private readonly to: (x: number, z: number) => [number, number];
  private wait = 0;

  constructor(route: { x: number; z: number }[]) {
    const map = document.createElement('canvas');
    map.width = W;
    map.height = H;
    const xs = route.map((p) => p.x), zs = route.map((p) => p.z), x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs);
    const scale = Math.min((W - 60) / (x1 - x0), (H - 60) / (z1 - z0));
    this.to = (x, z) => [W / 2 + (x - (x0 + x1) / 2) * scale, H / 2 + (z - (z0 + z1) / 2) * scale];
    const g = map.getContext('2d')!;
    g.fillStyle = '#191b1a';
    g.fillRect(0, 0, W, H);
    g.beginPath();
    for (const p of route) g.lineTo(...this.to(p.x, p.z));
    g.closePath();
    g.lineJoin = 'round';
    g.lineWidth = 9;
    g.strokeStyle = '#efece2';
    g.stroke();
    const picture = new THREE.CanvasTexture(map);
    picture.colorSpace = THREE.SRGBColorSpace;
    const shell = new THREE.Mesh(new THREE.BoxGeometry(.262, .184, .012), new THREE.MeshStandardNodeMaterial({ color: 0x151515, roughness: 1 }));
    const glow = new THREE.MeshBasicNodeMaterial();
    const off = length(vec2(uv().x, uv().y.oneMinus()).mul(vec2(W, H)).sub(this.at)), ink = (c: THREE.Color) => vec3(c.r, c.g, c.b);
    const dot = mix(mix(ink(YELLOW), ink(INK), smoothstep(9.5, 11.5, off)), texture(picture, uv()).rgb, smoothstep(14.5, 16.5, off));
    glow.colorNode = dot.mul(.75);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(.244, .168), glow);
    face.position.z = .0066;
    this.root.add(shell, face);
    this.update(0, route[0].x, route[0].z);
  }

  /** A few times a second is plenty. */
  update(dt: number, x: number, z: number): void {
    if ((this.wait -= dt) > 0) return;
    this.wait = .2;
    this.at.value.set(...this.to(x, z));
  }
}
