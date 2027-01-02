// The instruments in front of the driver: speed, water, revs and oil on faces drawn sharp, with needles that have some
// weight, and the red display beside them with the gear and the lap time. They sit just in front of the model's own. The Lancia has the
// white figures of 1970, two small needles more, and a speedometer that counts the kilometres.
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { attribute, mix, texture, vec3 } from 'three/tsl';
import { lampU } from '../look/lamps';
import type { N, V3 } from '../world/vegetation';
import { SHAPE, type Dial } from './shape';

export interface CarState { kmh: number; rpm: number; load: number; gear: number; lap: number }

/** Needles start at half past seven and sweep three quarters of the circle. */
const START = Math.PI * 1.25, SWEEP = Math.PI * 1.5;
const FACE = 512, CREAM = '#e9e2c8', ORANGE = '#d8401f', WHITE = '#f1efe6';
/** The small ones of the Lancia only have the upper quarter of the circle. */
const sweepOf = (d: Dial): [number, number] => d.marks && d.r < .03 ? [Math.PI * .77, Math.PI * .54] : [START, SWEEP];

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
  /** The oil warms up later than the water and gets hotter. */
  oilTemp = 58;
  step(dt: number, s: CarState): void {
    const aim = 84 + 16 * s.load * Math.min(1, s.rpm / 6000) - 6 * Math.min(1, s.kmh / 120);
    this.water += (aim - this.water) * (1 - Math.exp(-dt / 45));
    this.oilTemp += (this.water + 14 * s.load * Math.min(1, s.rpm / 6000) + 4 - this.oilTemp) * (1 - Math.exp(-dt / 70));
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
    // the blades shine, their caps do not (the colour says which)
    const blades = (colour: number, by: V3) => {
      const m = new THREE.MeshStandardNodeMaterial({ color: colour, roughness: .55 }), on = (attribute('aBlade', 'float') as unknown as N);
      m.colorNode = mix(vec3(.0033), vec3(...new THREE.Color(colour).toArray()), on) as unknown as V3;
      m.emissiveNode = by.mul(on) as unknown as V3;
      return m;
    };
    const red = blades(0xc2210c, mix(vec3(.1, .004, .0006), vec3(.85, .07, .015), dash) as unknown as V3), white = blades(0xefeadb, mix(vec3(.1), vec3(.7, .6, .4), dash) as unknown as V3);
    const { dials, dialLean: LEAN } = SHAPE;
    for (const dial of dials) {
      const g = new THREE.Group(), out = new THREE.Vector3(-Math.cos(LEAN), Math.sin(LEAN), 0), right = new THREE.Vector3(0, 0, 1);
      g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, new THREE.Vector3().crossVectors(out, right), out));
      g.position.fromArray(dial.at);
      const map = new THREE.CanvasTexture(dial.marks ? face1970(dial) : face(dial));
      map.colorSpace = THREE.SRGBColorSpace;
      map.anisotropy = 8;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(dial.r, 48), lit(map, .16));
      disc.position.z = .0012;
      // flat blade with a ridge, a counterweight and a cap over the axle
      const slim = dial.marks ? .8 : 1, long = dial.r * (dial.marks ? .84 : .8), w = dial.r * .035 * slim, blade = new THREE.BufferGeometry(), back = -dial.r * .2;
      blade.setAttribute('position', new THREE.Float32BufferAttribute([-w * 1.4, back, 0, 0, back, w, w * 1.4, back, 0, w * .35, long, 0, 0, long, w * .3, -w * .35, long, 0], 3));
      blade.setIndex([0, 1, 4, 0, 4, 5, 1, 2, 3, 1, 3, 4]);
      blade.computeVertexNormals();
      const says = (g: THREE.BufferGeometry, v: number) => g.setAttribute('aBlade', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1));
      const pivot = new THREE.Group(), cap = new THREE.CylinderGeometry(dial.r * .1, dial.r * .12, .0022, 20).rotateX(Math.PI / 2).toNonIndexed().deleteAttribute('uv');
      pivot.position.z = .0034;
      pivot.add(new THREE.Mesh(mergeGeometries([says(blade.toNonIndexed(), 1), says(cap, 0)]), dial.marks && dial.r > .03 ? white : red));
      g.add(disc, pivot);
      this.root.add(g);
      this.needles.push({ pivot, dial, needle: /water|fuel|oilTemp/.test(dial.name) ? new Needle(9, 6) : new Needle(420, 27) });
    }
    this.screen.width = 384;
    this.screen.height = 112;
    this.picture = new THREE.CanvasTexture(this.screen);
    this.picture.colorSpace = THREE.SRGBColorSpace;
    this.picture.anisotropy = 8;
    const show = new THREE.MeshBasicNodeMaterial();
    show.colorNode = (texture(this.picture).rgb as unknown as V3).mul(mix(.8, .5, lampU.dark as unknown as N));
    const display = new THREE.Mesh(new THREE.PlaneGeometry(.074, .0216).rotateY(-Math.PI / 2), show);
    display.position.set(...SHAPE.display);
    display.rotation.z = -SHAPE.displayLean;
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
    const now: Record<string, number> = { speed: Math.abs(s.kmh) + shake * 1.1, water: engine.water, revs: s.rpm / 100 + shake * .7, oil: engine.oil + shake * .06, oilTemp: engine.oilTemp, fuel: .72 + .03 * Math.sin(t * .9) * Math.min(1, s.kmh / 40) };
    for (const { pivot, needle, dial } of this.needles) { const [start, sweep] = sweepOf(dial); pivot.rotation.z = start - Math.PI / 2 - sweep * needle.step(dt, Math.min(1.02, Math.max(-.01, (now[dial.name] - dial.from) / (dial.to - dial.from)))); }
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

/** White figures on slate, as Veglia made them. */
function face1970(d: Dial): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), big = d.r > .03, size = big ? 2 * FACE : FACE, R = size / 2, [start, sweep] = sweepOf(d);
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d')!, angle = (v: number) => -(start - sweep * (v - d.from) / (d.to - d.from));
  const dark = g.createRadialGradient(R, R * .8, R * .1, R, R, R);
  dark.addColorStop(0, '#24282b');
  dark.addColorStop(1, '#141618');
  g.fillStyle = dark;
  g.fillRect(0, 0, size, size);
  g.translate(R, R);
  const arc = (r: number, from: number, to: number, wide: number, colour: string) => { g.strokeStyle = colour; g.lineWidth = wide * R; g.beginPath(); g.arc(0, 0, r * R, from, to); g.stroke(); };
  const write = (text: string, x: number, y: number, high: number, colour = WHITE, weight = 600, font = '"Helvetica Neue", Helvetica, Arial, sans-serif', widest?: number) => { g.fillStyle = colour; g.font = `${weight} ${high * R}px ${font}`; g.fillText(text, x * R, y * R, widest && widest * R); };
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  if (d.red) arc(big ? .9 : .84, angle(d.red[0]), angle(d.red[1]), big ? .07 : .13, '#d3261c');
  if (!big) arc(.9, angle(d.from), angle(d.to), .025, WHITE);
  const count = Math.round((d.to - d.from) / d.step) * d.minor;
  for (let i = 0; i <= count; i++) {
    const main = i % d.minor === 0, a = angle(d.from + i * d.step / d.minor), c = Math.cos(a) * R, s = Math.sin(a) * R, inner = big ? main ? .8 : .87 : main ? .72 : .8;
    g.strokeStyle = WHITE;
    g.lineWidth = R * (big ? main ? .024 : .01 : main ? .05 : .025);
    g.beginPath();
    g.moveTo(c * .945, s * .945);
    g.lineTo(c * inner, s * inner);
    g.stroke();
    if (main) { const far = big ? .645 : .5; write(d.marks![i / d.minor], Math.cos(a) * far, Math.sin(a) * far, big ? .155 : .24); }
  }
  if (!big) {
    // the needle turns about the middle; its foot is covered, the name stands below
    write(d.unit, 0, .36, .2, WHITE, 600, undefined, 1.25);
    write('VEGLIA', 0, .64, .12, '#a9aaa6', 500);
  } else if (d.name === 'speed') {
    write('km/h', 0, -.27, .1);
    write('VEGLIA BORLETTI', 0, .66, .05, '#a9aaa6', 500);
    // the two counters: all the way, and today's
    const drums = (figures: string, y: number, high: number, last: boolean) => {
      const w = high * .66, x0 = -figures.length * w / 2;
      g.fillStyle = '#050505';
      g.fillRect((x0 - .02) * R, (y - high / 2 - .02) * R, (figures.length * w + .04) * R, (high + .04) * R);
      [...figures].forEach((f, i) => {
        const light = last && i === figures.length - 1, x = x0 + i * w, drum = g.createLinearGradient(0, (y - high / 2) * R, 0, (y + high / 2) * R);
        for (const [at, c] of light ? [[0, '#8d8a80'], [.5, '#ece8dc'], [1, '#8d8a80']] as const : [[0, '#090909'], [.5, '#2b2c2d'], [1, '#090909']] as const) drum.addColorStop(at, c);
        g.fillStyle = drum;
        g.fillRect((x + .006) * R, (y - high / 2) * R, (w - .012) * R, high * R);
        write(f, x + w / 2, y + .008, high * .82, light ? '#b3201a' : WHITE);
      });
    };
    drums('47312', .3, .15, false);
    drums('0186', .5, .12, true);
  } else {
    write(d.unit, 0, -.3, .1);
    write('RPM × 100', 0, .3, .075);
    write('VEGLIA BORLETTI', 0, .66, .05, '#a9aaa6', 500);
    // the badge at its foot
    g.fillStyle = '#9c1f5a';
    g.beginPath();
    g.roundRect(-.13 * R, .41 * R, .26 * R, .12 * R, .03 * R);
    g.fill();
    write('HF', 0, .474, .1, WHITE, 800);
  }
  return canvas;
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
