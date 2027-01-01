// The instruments in front of the driver: speed, water, revs and oil on faces drawn sharp, with needles that have some
// weight, and the red display beside them with the gear and the lap time. They sit just in front of the model's own.
import * as THREE from 'three/webgpu';
import { mix, texture, vec3 } from 'three/tsl';
import { lampU } from '../look/lamps';
import type { N, V3 } from '../world/vegetation';

export interface CarState { kmh: number; rpm: number; load: number; gear: number; lap: number }

interface Dial { name: string; at: [number, number, number]; r: number; from: number; to: number; step: number; minor: number; red?: [number, number]; unit: string }
/** Centres (m, car coordinates) and radii as measured in the model. */
const DIALS: Dial[] = [
  { name: 'speed', at: [.5975, .8255, -.439], r: .0455, from: 0, to: 200, step: 20, minor: 4, unit: 'км/ч' },
  { name: 'water', at: [.6035, .8625, -.3395], r: .0238, from: 40, to: 120, step: 20, minor: 2, red: [105, 120], unit: '°C' },
  { name: 'revs', at: [.6025, .854, -.2565], r: .0332, from: 0, to: 80, step: 10, minor: 2, red: [70, 80], unit: '×100' },
  { name: 'oil', at: [.6035, .8625, -.174], r: .0238, from: 0, to: 8, step: 2, minor: 2, red: [0, 1], unit: 'кг/см²' },
];
/** The panel leans back; needles start at half past seven and sweep three quarters of the circle. */
const LEAN = .19, START = Math.PI * 1.25, SWEEP = Math.PI * 1.5;
const FACE = 512, CREAM = '#e9e2c8', ORANGE = '#d8401f';

/** A needle with some weight: it swings a little past what it shows. */
export class Needle {
  value = 0;
  private speed = 0;
  constructor(private readonly stiff: number, private readonly damp: number) {}
  step(dt: number, target: number): number {
    for (let left = Math.min(dt, .1); left > 0; left -= .004) {
      const h = Math.min(left, .004);
      this.speed += ((target - this.value) * this.stiff - this.speed * this.damp) * h;
      this.value += this.speed * h;
    }
    return this.value;
  }
}

/** Oil pressure follows the revs, thinner when hot; the water warms up, faster under load, and the wind cools it. */
export class Engine {
  water = 62;
  oil = 0;
  step(dt: number, s: CarState): void {
    const aim = 84 + 16 * s.load * Math.min(1, s.rpm / 6000) - 6 * Math.min(1, s.kmh / 120);
    this.water += (aim - this.water) * (1 - Math.exp(-dt / 45));
    this.oil = s.rpm < 100 ? 0 : Math.min(6.4, 1.1 + s.rpm / 1000 * .95 - (this.water - 80) * .02);
  }
}

export class Instruments {
  readonly root = new THREE.Group();
  private readonly needles: { pivot: THREE.Object3D; needle: Needle; dial: Dial }[] = [];
  private readonly engine = new Engine();
  private readonly screen = document.createElement('canvas');
  private readonly picture: THREE.CanvasTexture;
  private shown = '';
  private time = 0;

  constructor() {
    // in the dark small bulbs behind the faces light the figures, warm and even
    const dash = lampU.dash as unknown as N;
    const lit = (map: THREE.Texture, glow: number) => {
      const m = new THREE.MeshStandardNodeMaterial({ map, roughness: .9 });
      m.emissiveNode = (texture(map).rgb as unknown as V3).mul(mix(vec3(glow), vec3(.62, .5, .3), dash));
      return m;
    };
    const red = new THREE.MeshStandardNodeMaterial({ color: 0xc2210c, roughness: .6, emissive: 0x5a0d02 }), black = new THREE.MeshStandardNodeMaterial({ color: 0x0b0b0b, roughness: .5 });
    red.emissiveNode = mix(vec3(.1, .004, .0006), vec3(.85, .07, .015), dash) as unknown as V3;
    for (const dial of DIALS) {
      const g = new THREE.Group(), out = new THREE.Vector3(-Math.cos(LEAN), Math.sin(LEAN), 0), right = new THREE.Vector3(0, 0, 1);
      g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, new THREE.Vector3().crossVectors(out, right), out));
      g.position.fromArray(dial.at);
      const map = new THREE.CanvasTexture(face(dial));
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(dial.r, 48), lit(map, .16));
      disc.position.z = .0012;
      // flat blade with a ridge, a counterweight and a cap over the axle
      const long = dial.r * .8, w = dial.r * .035, blade = new THREE.BufferGeometry(), back = -dial.r * .2;
      blade.setAttribute('position', new THREE.Float32BufferAttribute([-w * 1.4, back, 0, 0, back, w, w * 1.4, back, 0, w * .35, long, 0, 0, long, w * .3, -w * .35, long, 0], 3));
      blade.setIndex([0, 1, 4, 0, 4, 5, 1, 2, 3, 1, 3, 4]);
      blade.computeVertexNormals();
      const pivot = new THREE.Group(), cap = new THREE.Mesh(new THREE.CylinderGeometry(dial.r * .1, dial.r * .12, .0022, 20).rotateX(Math.PI / 2), black);
      pivot.position.z = .0034;
      pivot.add(new THREE.Mesh(blade, red), cap);
      g.add(disc, pivot);
      this.root.add(g);
      this.needles.push({ pivot, dial, needle: dial.name === 'water' ? new Needle(9, 6) : new Needle(420, 27) });
    }
    this.screen.width = 384;
    this.screen.height = 112;
    this.picture = new THREE.CanvasTexture(this.screen);
    this.picture.colorSpace = THREE.SRGBColorSpace;
    this.picture.anisotropy = 8;
    const show = new THREE.MeshBasicNodeMaterial();
    show.colorNode = (texture(this.picture).rgb as unknown as V3).mul(mix(.8, .5, lampU.dark as unknown as N));
    const display = new THREE.Mesh(new THREE.PlaneGeometry(.074, .0216).rotateY(-Math.PI / 2), show);
    display.position.set(.5872, .796, .181);
    this.root.add(display);
    this.write('N', 0);
  }

  /** Current simulated coolant temperature (°C). */
  get water(): number { return this.engine.water; }

  update(dt: number, s: CarState, visible: boolean): void {
    this.time += dt;
    this.engine.step(dt, s);
    if (!visible) return;
    const { time: t, engine } = this, shake = Math.sin(t * 71) * Math.sin(t * 43 + 1) * (.25 + s.rpm / 9000);
    const now: Record<string, number> = { speed: Math.abs(s.kmh) + shake * 1.1, water: engine.water, revs: s.rpm / 100 + shake * .7, oil: engine.oil + shake * .06 };
    for (const { pivot, needle, dial } of this.needles) pivot.rotation.z = START - Math.PI / 2 - SWEEP * needle.step(dt, Math.min(1.02, Math.max(-.01, (now[dial.name] - dial.from) / (dial.to - dial.from))));
    this.write(s.gear < 0 ? 'R' : s.gear === 0 ? 'N' : String(s.gear), s.lap);
  }

  private write(gear: string, seconds: number): void {
    const text = `${gear}|${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
    if (text === this.shown) return;
    this.shown = text;
    const g = this.screen.getContext('2d')!, { width: w, height: h } = this.screen, [a, b] = text.split('|');
    g.fillStyle = '#140302';
    g.fillRect(0, 0, w, h);
    const glyphs = (list: string, x: number) => {
      for (const c of list) { segments(g, c, x, 16, 44, 80); x += c === ':' ? 30 : 62; }
    };
    glyphs(a, 26);
    glyphs(b, b.length > 4 ? 98 : 150);
    this.picture.needsUpdate = true;
  }
}

/** Which of the seven bars light up: top, upper right, lower right, bottom, lower left, upper left, middle. */
const BARS: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgedc', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg', N: 'egc', R: 'eg' };
function segments(g: CanvasRenderingContext2D, c: string, x: number, y: number, w: number, h: number): void {
  const t = 9, m = h / 2, bar = (on: boolean, a: number, b: number, long: number, high: number) => { g.fillStyle = on ? '#ff3a1c' : '#2a0704'; g.fillRect(a, b, long, high); };
  if (c === ':') { bar(true, x + 4, y + m - 20, t, t); bar(true, x + 4, y + m + 11, t, t); return; }
  const on = BARS[c] ?? '';
  bar(on.includes('a'), x + t, y, w - 2 * t, t);
  bar(on.includes('g'), x + t, y + m - t / 2, w - 2 * t, t);
  bar(on.includes('d'), x + t, y + h - t, w - 2 * t, t);
  bar(on.includes('f'), x, y + t, t, m - 1.5 * t);
  bar(on.includes('b'), x + w - t, y + t, t, m - 1.5 * t);
  bar(on.includes('e'), x, y + m + t / 2, t, m - 1.5 * t);
  bar(on.includes('c'), x + w - t, y + m + t / 2, t, m - 1.5 * t);
}

function face(d: Dial): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), R = FACE / 2, big = d.r > .03;
  canvas.width = canvas.height = FACE;
  const g = canvas.getContext('2d')!, angle = (v: number) => -(START - SWEEP * (v - d.from) / (d.to - d.from));
  g.fillStyle = '#141414';
  g.fillRect(0, 0, FACE, FACE);
  g.translate(R, R);
  if (d.red) {
    g.strokeStyle = ORANGE;
    g.lineWidth = 16;
    g.beginPath();
    g.arc(0, 0, R * .87, angle(d.red[0]), angle(d.red[1]));
    g.stroke();
  }
  g.strokeStyle = g.fillStyle = CREAM;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const count = Math.round((d.to - d.from) / d.step), font = big ? 46 : 74;
  for (let i = 0; i <= count * d.minor; i++) {
    const main = i % d.minor === 0, a = angle(d.from + i * d.step / d.minor);
    g.lineWidth = main ? 9 : 4.5;
    g.beginPath();
    g.moveTo(Math.cos(a) * R * .93, Math.sin(a) * R * .93);
    g.lineTo(Math.cos(a) * R * (main ? .78 : .85), Math.sin(a) * R * (main ? .78 : .85));
    g.stroke();
    if (!main) continue;
    g.font = `600 ${font}px "Arial Narrow", "Roboto Condensed", Arial, sans-serif`;
    g.fillText(String(d.from + i / d.minor * d.step), Math.cos(a) * R * (big ? .6 : .52), Math.sin(a) * R * (big ? .6 : .52));
  }
  g.font = `500 ${big ? 30 : 48}px Arial, sans-serif`;
  g.fillText(d.unit, 0, R * (big ? .36 : .72));
  // the glass over it has been wiped a thousand times
  g.strokeStyle = 'rgba(255,255,255,.035)';
  g.lineWidth = 1.2;
  let seed = d.name.length * 7919;
  const r = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < 70; i++) {
    const a = r() * 6.283, x = (r() - .5) * FACE, y = (r() - .5) * FACE, l = 20 + r() * 90;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  return canvas;
}
