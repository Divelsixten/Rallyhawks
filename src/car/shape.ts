// What the code has to know about the shape of each car: where its windows, lamps, doors, dials and switches are. All of it
// is measured in the model, in the car's own coordinates (x ahead, y up, z right, m; the ground at y = 0, the origin midway
// between the axles). One car is driven at a time: `setShape` is called before its model is taken apart (carModel.ts),
// and whoever needs the numbers keeps a copy by `onShape`.
import type { Lamp, Pane, Panel } from '../game/events';
import type { Blade } from './wipers';
import type { MirrorGlass } from './rearMirrors';
import type { Kind, SwitchId } from './switches';

type Three = readonly [number, number, number];
type Box = readonly [number, number, number, number, number, number];
export interface Dial { name: string; at: Three; r: number; from: number; to: number; step: number; minor: number; red?: [number, number]; unit: string; /** A white face as of 1970: what stands at the marks; small ones only use the upper quarter. */ marks?: readonly string[] }
export interface Hinging { pivot: Three; arm: Three; face: Three; spread: number }

/** A lever or pedal: it turns about `pivot` across the car. `parts`: whole pieces of that material whose middles lie in the box. */
export interface Lever { parts: RegExp; box: Box; pivot: Three }
/** One for a hand: the middle of the grip, which way the thumb points along it, and how far it goes (rad). */
export interface Handle extends Lever { grip: Three; along: Three; throw: number }
/** One for a foot: where the ball of the foot pushes, and how far it goes (rad). */
export interface Pedal extends Lever { pad: Three; throw: number }
export interface Controls {
  gear: Handle; handbrake: Handle; gas: Pedal; brake: Pedal; clutch: Pedal;
  /** Where the left foot rests, and the height of the floor under the heels. */
  rest: Three; floor: number;
}

export interface CarShape {
  /** How high the body stands over its drawn height, and the free space over the tyres front and rear (m). */
  ride: number; room: { f: number; r: number };
  /** Its paint and chrome are smooth enough to mirror the sky (costs a look at the sky's picture per pixel). */
  gleam: boolean;
  /** Longest edge (m) of the sheet metal, which is split so that it can bend, and over what length a dent's slope is measured. Shiny paint shows every face. */
  sheet: { edge: number; slope: number };
  /** The windscreen: the lower middle of the plane its places are measured in, and the way up along it (length 1). `deep`: how far the real glass is from that plane at most. */
  screen: { low: Three; up: Three; deep: number; /** Height of the lower edge in the middle, and how much it rises to the sides (m per m²). */ foot: readonly [number, number]; /** Where a printed sun strip begins, up along the glass; 9 = there is none. */ strip: number };
  /** Lower edges of the side windows and of the rear one, and between which x dirt gets thicker towards the tail. */
  glassFoot: readonly [number, number]; tail: readonly [number, number];
  /** The rear window: its lowest middle, and the way up along it. */
  rear: { low: Three; up: Three };
  /** How far the side windows lean in, as a share of their height. */
  lean: readonly [number, number];
  /** Where the map of the drops on the side windows begins (v). */
  sideFrom: number;
  /** Which window a point of the glass belongs to (left: z < 0). */
  pane(x: number, y: number, z: number): Pane;
  /** Every window as a box (min, max). */
  panes: Record<Pane, Box>;
  /** Where the driver looks through to see the road (on the windscreen). */
  sight: { u: number; v: number; wide: number; high: number };
  /** Mirrors with what is behind the car in them (rearMirrors.ts). */
  mirrors?: readonly MirrorGlass[];
  blades: readonly [Blade, Blade];
  /** The pieces of both wipers lie in this box (x, x, y, y); whose one is, by its middle. */
  wipers: { box: readonly [number, number, number, number]; first(x: number, z: number): boolean };
  /** The washer's nozzles on the bonnet, and how far up the glass they hit. */
  jets: { from: Three; to: number };
  /** Where each lamp is; those that are missing the car does not have. */
  lamps: Partial<Record<Lamp, Three>>;
  /** The lamp a place on the glass of the lamps belongs to. */
  lampAt(x: number, y: number, z: number): Lamp;
  /** What shines there. `mesh`: name of its material. */
  lensAt(mesh: string, y: number, z: number): Kind | null;
  /** The lenses are one piece each (or are told apart triangle by triangle). */
  lensPieces: boolean;
  /** Lamps that have no lens of their own in the model: what, x, y, z and half sizes up and across. */
  extra: readonly (readonly [Kind, number, number, number, number, number])[];
  /** Bowls behind the round driving lamps (y, z) and the x of their rims, and the flat yellow ones, if they have to be made. */
  bowls: readonly (readonly [number, number])[];
  /** Where the light on the road comes from: left and right headlamp, driving lamps. */
  beams: readonly [Three, Three, Three];
  /** Dashboard: how far it leans back (rad), the dials, the row of warning lamps (first one), the display, and the switches. */
  dials: readonly Dial[]; dialLean: number;
  signals: Three; /** From one lamp to the next. */ signalStep: number; display: Three; displayLean: number; dashLean: number;
  /** Middle of each switch, half its size up and across, and how far its sign stands out. */
  switches: Record<SwitchId, { at: Three; size: readonly [number, number] }>; proud: number;
  /** Driver: hips, steering wheel, his size against the model's 1.85 m and how far he leans back (rad; + = forward), so that his
   * helmet stays below the roof. Co-driver: front of his seat's back, its top, its middle. */
  hips: Three; build: { /** How far his shoulders come forward to the wheel (model units), and how far out from his middle there is room for an elbow at the door (m). */ size: number; lean: number; forward: number; room: number; /** How much longer his legs are than the model's, to reach the pedals. */ legs: number }; /** Of its rim: the middle, the tilt, how far out its core runs and how thick it is (radius). */ wheel: { at: Three; tilt: number; rim: number; thick: number };
  seat: { back: number; top: number; z: number };
  /** What he works with hands and feet (levers.ts, driver.ts). */
  controls: Controls;
  /** What moves with each panel: whole pieces of these materials that lie within the box. */
  panels: Record<Panel, { box: Box; parts: RegExp; pane?: Pane; glued?: { parts: RegExp; box: Box } }>;
  /** Corners closer than this are one, when its parts are told apart (m). */
  weld: number;
  /** Of the cabin's trim these heights belong to the doors. */
  trimTop: number;
  hinges: Record<Panel, Hinging>;
  /** The engine is that of the VAZ, here at another size in another place: a point p of it is at (p - from) * scale + to. */
  engine: { from: Three; to: Three; scale: number };
  /** For the dents: the axles and the height of the hubs; where flanks and roof begin to give way (from, to). */
  axles: readonly [number, number]; hub: number;
  flank: readonly [number, number]; belt: readonly [number, number]; roof: readonly [number, number];
  /** Nose, tail, half width and height of the skin. */
  skin: { nose: number; tail: number; wide: number; high: number };
  /** What lies in the very plane of another sheet in the model and would show through it in flecks: whose corners, where, how far down. */
  lower?: { part: string; from: Three; to: Three; by: number };
  /** Dirt stays outside: beyond these z, above these y, ahead of and behind these x (each from, to). */
  outside: { side: readonly [number, number]; top: readonly [number, number]; nose: readonly [number, number]; tail: readonly [number, number] };
}

const DEG = Math.PI / 180;
const unit = ([x, y, z]: Three): Three => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
const left = (b: Box): Box => [b[0], b[1], -b[5], b[3], b[4], -b[2]];

const VAZ_DOOR: Box = [-.535, .27, .5, .765, 1.325, 1], VAZ_DOOR_PARTS = /^(carcass_2108R|outer|salon_[12])$/;
const VAZ_BOWLS = [[.58, -.195], [.58, .195], [.39, -.295], [.39, .295]] as const;
const VAZ: CarShape = {
  gleam: false, sheet: { edge: .085, slope: .018 }, ride: .035, room: { f: .115, r: .075 },
  screen: { low: [.822, .941, 0], up: [-.8174, .5761, 0], deep: .075, foot: [.013, .15], strip: .474 },
  glassFoot: [.85, .9], tail: [-1.1, -1.5],
  rear: { low: [-1.9, .825, 0], up: unit([1.56, 1, 0]) },
  lean: [.92, .38], sideFrom: .85,
  pane(x, y, z) {
    // windscreen and rear window are two sloping planes, the sides end a hand's breadth before them
    if (x > .822 - 1.42 * (y - .941) - .1) return 'windscreen';
    if (x < -1.3 - 1.56 * (1.21 - y) + .1 && Math.abs(z) < .6) return 'rear';
    return x > -.5 ? (z < 0 ? 'doorLeft' : 'doorRight') : z < 0 ? 'quarterLeft' : 'quarterRight';
  },
  panes: {
    windscreen: [.26, .94, -.68, .82, 1.33, .68], rear: [-1.78, .89, -.59, -1.19, 1.3, .59],
    doorLeft: [-.43, .85, -.76, .54, 1.28, -.56], doorRight: [-.43, .85, .56, .54, 1.28, .76],
    quarterLeft: [-1.55, .84, -.74, -.58, 1.25, -.54], quarterRight: [-1.55, .84, .54, -.58, 1.25, .74],
  },
  sight: { u: -.35, v: .25, wide: .29, high: .14 },
  // they swing until the tip is just below the upper edge
  blades: [
    { u: -.557, v: .02, from: .212, to: .667, off: .0785, lie: -2 * DEG, swing: 60 * DEG },
    { u: .003, v: .02, from: .197, to: .613, off: .038, lie: 7.2 * DEG, swing: 68 * DEG },
  ],
  wipers: { box: [.67, .9, .93, 1.02], first: (_x, z) => z < -.05 },
  jets: { from: [1.06, .914, .352], to: .36 },
  lamps: {
    frontLeft: [1.85, .66, -.58], frontRight: [1.85, .66, .58], rearLeft: [-1.83, .63, -.58], rearRight: [-1.83, .63, .58],
    extraLeftTop: [2.07, .58, -.19], extraRightTop: [2.07, .58, .19], extraLeftLow: [2.07, .39, -.29], extraRightLow: [2.07, .39, .29], fogLeft: [1.93, .37, -.51], fogRight: [1.93, .37, .51],
  },
  lampAt: (x, _y, z) => x > 0 ? (z < 0 ? 'frontLeft' : 'frontRight') : z < 0 ? 'rearLeft' : 'rearRight',
  lensAt(mesh, y, z) {
    const side = Math.abs(z);
    if (/outer_glass_FRONT/.test(mesh)) return side < .6 ? 'head' : 'turnFront';
    if (/inner_glass_REAR/.test(mesh)) return side > .605 ? 'turnRear' : side > .39 && side < .526 && y < .632 ? 'reverse' : 'tail';
    return null;
  },
  lensPieces: true,
  // the round lamps before the bumper and the yellow ones in it
  extra: [['spotTop', 2.076, .5815, .1935, .066, .066], ['spotLow', 2.073, .392, .2945, .066, .066], ['fog', 1.936, .365, .5105, .037, .081]],
  bowls: VAZ_BOWLS,
  beams: [[1.85, .66, -.45], [1.85, .66, .45], [2.05, .5, 0]],
  dials: [
    { name: 'speed', at: [.5975, .8255, -.439], r: .0455, from: 0, to: 200, step: 20, minor: 4, unit: 'км/ч' },
    { name: 'water', at: [.6035, .8625, -.3395], r: .0238, from: 40, to: 120, step: 20, minor: 2, red: [105, 120], unit: '°C' },
    { name: 'revs', at: [.6025, .854, -.2565], r: .0332, from: 0, to: 80, step: 10, minor: 2, red: [70, 80], unit: '×100' },
    { name: 'oil', at: [.6035, .8625, -.174], r: .0238, from: 0, to: 8, step: 2, minor: 2, red: [0, 1], unit: 'кг/см²' },
  ],
  dialLean: .19, signals: [.5945, .8715, -.085], signalStep: .0212, display: [.5872, .796, .181], displayLean: 0, dashLean: .26,
  switches: {
    lights: { at: [.585, .798, -.2045], size: [.0135, .0085] }, spots: { at: [.585, .798, -.1675], size: [.0135, .0085] },
    wipers: { at: [.581, .783, -.029], size: [.014, .012] }, washer: { at: [.579, .7835, -.0715], size: [.0165, .0145] },
    hazard: { at: [.58, .781, .042], size: [.021, .017] }, cabin: { at: [.533, .6865, .0305], size: [.0145, .0085] },
    horn: { at: [.43, .826, -.351], size: [.035, .035] },
  },
  proud: .0165,
  hips: [-.055, .535, -.351], build: { size: .83, lean: -.08, forward: .05, room: .25, legs: 1.17 }, wheel: { at: [.439, .83, -.351], tilt: -.262, rim: .1484, thick: .0155 },
  seat: { back: -.165, top: .435, z: .35 },
  controls: {
    gear: { parts: /^salon_2$/, box: [.13, .55, -.02, .18, .75, .02], pivot: [.155, .47, 0], grip: [.155, .718, 0], along: unit([.15, .45, -.88]), throw: .2 },
    handbrake: { parts: /^salon_2$/, box: [.02, .48, -.08, .06, .52, -.05], pivot: [-.036, .478, -.068], grip: [.045, .503, -.068], along: unit([.94, .34, 0]), throw: .4 },
    gas: { parts: /^salon_3$/, box: [.84, .33, -.2, .94, .45, -.15], pivot: [.975, .462, -.178], pad: [.852, .372, -.178], throw: .2 },
    brake: { parts: /^salon_3$/, box: [.84, .33, -.3, .94, .45, -.24], pivot: [.975, .462, -.27], pad: [.868, .362, -.27], throw: .13 },
    clutch: { parts: /^salon_3$/, box: [.78, .33, -.4, .91, .45, -.34], pivot: [.975, .462, -.371], pad: [.802, .385, -.371], throw: .24 },
    rest: [.795, .375, -.5], floor: .272,
  },
  panels: {
    // the frames of the sliding windows are glued to them, like the writing to the rear window
    doorRight: { box: VAZ_DOOR, parts: VAZ_DOOR_PARTS, pane: 'doorRight', glued: { parts: /^salon_2$/, box: [-.2, .9, .6, .28, 1.13, .74] } },
    doorLeft: { box: left(VAZ_DOOR), parts: VAZ_DOOR_PARTS, pane: 'doorLeft', glued: { parts: /^salon_2$/, box: [-.2, .9, -.74, .28, 1.13, -.6] } },
    hatch: { box: [-1.9, .7, -.64, -1.14, 1.335, .64], parts: /^(carcass_2108R|outer|stickers|things)$/, pane: 'rear', glued: { parts: /^stickers$/, box: [-1.4, 1.15, -.5, -1.18, 1.31, .5] } },
    bonnet: { box: [.9, .77, -.69, 1.73, .945, .69], parts: /^(carcass_2108R|outer|stickers)$/ },
  },
  weld: .0012, trimTop: .9, // above are the pads of the roll cage
  hinges: {
    doorLeft: { pivot: [.738, .6, -.8], arm: [-.6, 0, 0], face: [0, 0, -1], spread: .46 },
    doorRight: { pivot: [.738, .6, .8], arm: [-.6, 0, 0], face: [0, 0, 1], spread: .46 },
    hatch: { pivot: [-1.158, 1.316, 0], arm: [-.42, -.3, 0], face: unit([-.58, .81, 0]), spread: .34 },
    bonnet: { pivot: [.915, .925, 0], arm: [.4, -.04, 0], face: [0, 1, 0], spread: .21 },
  },
  engine: { from: [0, 0, 0], to: [0, 0, 0], scale: 1 },
  axles: [1.225, -1.222], hub: .291, flank: [.56, .84], belt: [1.05, 1.25], roof: [1.15, 1.33],
  skin: { nose: 1.95, tail: -1.9, wide: .88, high: 1.37 },
  outside: { side: [.6, .66], top: [1.24, 1.28], nose: [.72, .8], tail: [-1.62, -1.7] },
};

const FULVIA_DOOR: Box = [-.64, .27, .47, .56, 1.3, .9], FULVIA_DOOR_PARTS = /^(carcass_2108R|outer|chrome|stickers|salon_1)$/;
/** The side windows lean in; this is where their glass is (|z|) at a height. */
const flankAt = (y: number): number => .634 - .255 * (y - .82);
const FULVIA: CarShape = {
  gleam: true, sheet: { edge: .05, slope: .034 }, ride: .03, room: { f: .075, r: .06 },
  screen: { low: [.693, .791, 0], up: unit([-.727, .686, 0]), deep: .16, foot: [.0, .27], strip: 9 },
  glassFoot: [.825, .87], tail: [-.7, -1.1],
  rear: { low: [-1.15, .855, 0], up: unit([.387, .36, 0]) },
  lean: [.968, .25], sideFrom: .79,
  pane(x, y, z) {
    const side = Math.abs(z), l = z < 0;
    // the windscreen is bent round its corners, there only the sides' lean tells them apart
    if (x > .475 || (x > .734 - 1.06 * (y - .84) - .24 && side < flankAt(y) - .015 && x > .1)) return 'windscreen';
    if (x < -.66 && side < flankAt(y) - .02 && x < -.7 - .97 * (1.265 - y) + .12) return 'rear';
    return x > -.56 ? (l ? 'doorLeft' : 'doorRight') : l ? 'quarterLeft' : 'quarterRight';
  },
  panes: {
    windscreen: [.18, .82, -.63, .74, 1.28, .63], rear: [-1.15, .87, -.57, -.71, 1.26, .57],
    doorLeft: [-.57, .82, -.65, .46, 1.24, -.52], doorRight: [-.57, .82, .52, .46, 1.24, .65],
    quarterLeft: [-1.05, .83, -.63, -.57, 1.22, -.52], quarterRight: [-1.05, .83, .52, -.57, 1.22, .63],
  },
  sight: { u: -.343, v: .29, wide: .27, high: .14 },
  blades: [
    // it turns back beside the pillar, or the mud it pushes along would be left right before the driver's eyes
    { u: -.355, v: -.008, from: .188, to: .568, off: .0975, lie: 1 * DEG, swing: 98 * DEG },
    { u: .094, v: -.03, from: .173, to: .529, off: .0908, lie: 11.9 * DEG, swing: 72 * DEG },
  ],
  // both lie one behind the other: the axles low down, the rubbers higher up, further right
  wipers: { box: [.49, .84, .8, 1.02], first: (x, z) => z < (x > .71 ? -.05 : .21) },
  jets: { from: [.84, .9, .2], to: .34 },
  lamps: {
    frontLeft: [1.86, .5, -.575], frontRight: [1.86, .5, .575], rearLeft: [-1.965, .69, -.525], rearRight: [-1.965, .69, .525],
    extraLeftTop: [1.91, .495, -.378], extraRightTop: [1.91, .495, .378], extraLeftLow: [2.01, .318, -.312], extraRightLow: [2.01, .318, .312],
  },
  lampAt(x, y, z) {
    const l = z < 0;
    if (x < 0) return l ? 'rearLeft' : 'rearRight';
    return y < .405 ? (l ? 'extraLeftLow' : 'extraRightLow') : Math.abs(z) < .482 ? (l ? 'extraLeftTop' : 'extraRightTop') : l ? 'frontLeft' : 'frontRight';
  },
  lensAt(mesh, y, z) {
    const side = Math.abs(z);
    if (/outer_glass_FRONT/.test(mesh)) return side > .68 ? 'turnFront' : y < .405 ? 'spotLow' : side < .482 ? 'spotTop' : 'head';
    if (/outer_glass_REAR/.test(mesh)) return side > .5 ? 'turnRear' : 'tail';
    return null;
  },
  lensPieces: false,
  extra: [['reverse', -1.951, .601, .529, .02, .03]],
  bowls: [],
  beams: [[1.86, .5, -.5], [1.86, .5, .5], [2.01, .33, 0]],
  dials: [
    { name: 'speed', at: [.4222, .8346, -.477], r: .0505, from: 0, to: 180, step: 20, minor: 4, unit: 'km/h', marks: ['', '20', '40', '60', '80', '100', '120', '140', '160', '180'] },
    { name: 'revs', at: [.4222, .8346, -.209], r: .0505, from: 0, to: 80, step: 10, minor: 5, red: [65, 80], unit: 'GIRI', marks: ['0', '10', '20', '30', '40', '50', '60', '70', '80'] },
    { name: 'fuel', at: [.4348, .8681, -.392], r: .0205, from: 0, to: 1, step: .5, minor: 2, red: [0, .12], unit: 'BENZINA', marks: ['0', '½', '4/4'] },
    { name: 'water', at: [.4348, .8681, -.343], r: .0205, from: 40, to: 100, step: 30, minor: 2, red: [94, 100], unit: 'ACQUA', marks: ['40', '70', '100'] },
    { name: 'oil', at: [.4348, .8681, -.294], r: .0205, from: 0, to: 8, step: 4, minor: 2, red: [0, 1], unit: 'OLIO', marks: ['0', '25', '50'] },
    { name: 'oilTemp', at: [.4343, .8537, .2065], r: .0255, from: 60, to: 120, step: 30, minor: 3, red: [112, 120], unit: 'TEMP OLIO', marks: ['60', '90', '120'] },
  ],
  dialLean: .36, signals: [.4208, .8368, -.409], signalStep: .0165, display: [.4306, .8552, .1245], displayLean: .36, dashLean: .36,
  switches: {
    lights: { at: [.4309, .8551, -.1], size: [.0174, .0098] }, spots: { at: [.4309, .8551, -.0725], size: [.0174, .0098] }, cabin: { at: [.4309, .8551, -.045], size: [.0174, .0098] },
    wipers: { at: [.4309, .8551, -.0105], size: [.0136, .0125] }, washer: { at: [.4309, .8551, .0225], size: [.0136, .0125] }, hazard: { at: [.4309, .8551, .0585], size: [.0155, .0145] },
    horn: { at: [.276, .826, -.343], size: [.035, .035] },
  },
  proud: .0066,
  mirrors: [
    { name: 'inside', part: /^salon_1$/, at: [.2238, 1.1755, -.0015], faces: [-.9795, -.0014, -.2014], wide: .121, high: .0315, round: .014, bulge: .55, toward: [-1, -.02, 0], view: [58, 21] },
    { name: 'left', part: /^chrome$/, at: [.8315, .837, -.728], faces: [-.997, .066, 0], wide: .047, high: .047, round: .047, bulge: 2.2, toward: [-1, -.05, -.16], view: [36, 32] },
    { name: 'right', part: /^chrome$/, at: [.8315, .837, .728], faces: [-.997, .066, 0], wide: .047, high: .047, round: .047, bulge: 2.2, toward: [-1, -.05, .16], view: [36, 32] },
  ],
  hips: [-.085, .517, -.343], build: { size: .79, lean: -.12, forward: 0, room: .14, legs: 1 }, wheel: { at: [.2715, .8249, -.343], tilt: -.319, rim: .166, thick: .0138 },
  seat: { back: -.19, top: .44, z: .343 },
  controls: {
    gear: { parts: /^salon_1$/, box: [.05, .5, -.03, .16, .75, .02], pivot: [.17, .45, -.012], grip: [.08, .71, -.012], along: unit([.1, .45, -.88]), throw: .17 },
    handbrake: { parts: /^salon_1$/, box: [-.2, .43, -.02, .03, .57, .02], pivot: [-.28, .42, 0], grip: [-.04, .524, 0], along: unit([.9, .36, 0]), throw: .22 },
    gas: { parts: /^salon_1$/, box: [.6, .33, -.29, .68, .39, -.24], pivot: [.6, .29, -.262], pad: [.643, .378, -.262], throw: -.16 },
    brake: { parts: /^salon_1$/, box: [.57, .36, -.38, .7, .56, -.32], pivot: [.74, .655, -.35], pad: [.592, .405, -.35], throw: .12 },
    clutch: { parts: /^salon_1$/, box: [.57, .36, -.475, .7, .56, -.415], pivot: [.74, .655, -.445], pad: [.592, .405, -.445], throw: .2 },
    rest: [.635, .37, -.525], floor: .275,
  },
  panels: {
    doorRight: { box: FULVIA_DOOR, parts: FULVIA_DOOR_PARTS, pane: 'doorRight' },
    doorLeft: { box: left(FULVIA_DOOR), parts: FULVIA_DOOR_PARTS, pane: 'doorLeft' },
    hatch: { box: [-2.02, .7, -.55, -1.05, .97, .55], parts: /^(carcass_2108R|chrome|badges)$/ },
    bonnet: { box: [.84, .585, -.56, 2.02, .92, .56], parts: /^(carcass_2108R|chrome)$/ },
  },
  weld: .0003, trimTop: 1,
  hinges: {
    doorLeft: { pivot: [.53, .58, -.765], arm: [-.56, 0, 0], face: [0, 0, -1], spread: .42 },
    doorRight: { pivot: [.53, .58, .765], arm: [-.56, 0, 0], face: [0, 0, 1], spread: .42 },
    hatch: { pivot: [-1.075, .912, 0], arm: [-.42, -.04, 0], face: unit([-.1, 1, 0]), spread: .25 },
    bonnet: { pivot: [.868, .878, 0], arm: [.52, -.08, 0], face: [0, 1, 0], spread: .38 },
  },
  engine: { from: [.94, .29, 0], to: [.9, .215, 0], scale: .85 },
  lower: { part: 'suspention', from: [1.61, .15, -.68], to: [1.8, .32, .68], by: .025 }, // the strut under the radiator
  axles: [1.1725, -1.1725], hub: .303, flank: [.52, .76], belt: [.88, 1.1], roof: [1.1, 1.29],
  skin: { nose: 1.97, tail: -1.95, wide: .78, high: 1.31 },
  outside: { side: [.42, .48], top: [1.19, 1.23], nose: [.6, .68], tail: [-1, -1.08] },
};

const FALCON_DOOR: Box = [-.61, .43, .66, .68, 1.46, 1.06], FALCON_DOOR_PARTS = /^(carcass_2108R|outer|chrome|salon_[12])$/;
const FALCON: CarShape = {
  gleam: true, sheet: { edge: .08, slope: .028 }, ride: .02, room: { f: .12, r: .11 },
  screen: { low: [.715, 1.135, 0], up: unit([-.41, .31, 0]), deep: .14, foot: [.0, .18], strip: 9 },
  glassFoot: [1.1, 1.15], tail: [-1.1, -1.6],
  rear: { low: [-1.25, 1.12, 0], up: unit([.45, .34, 0]) },
  lean: [.93, .36], sideFrom: 1.08,
  pane(x, y, z) {
    if (x > .64 - 1.17 * (y - 1.09) - .14 && Math.abs(z) < .8) return 'windscreen';
    if (x < -1.05 && Math.abs(z) < .65) return 'rear';
    return x > -.38 ? (z < 0 ? 'doorLeft' : 'doorRight') : z < 0 ? 'quarterLeft' : 'quarterRight';
  },
  panes: {
    windscreen: [.18, 1.09, -.79, .65, 1.45, .79], rear: [-1.25, 1.1, -.65, -.85, 1.42, .65],
    doorLeft: [-.38, 1.08, -.87, .52, 1.44, -.65], doorRight: [-.38, 1.08, .65, .52, 1.44, .87],
    quarterLeft: [-.98, 1.1, -.86, -.36, 1.43, -.67], quarterRight: [-.98, 1.1, .67, -.36, 1.43, .86],
  },
  sight: { u: -.35, v: .22, wide: .32, high: .15 },
  blades: [
    { u: -.5, v: .035, from: .1, to: .46, off: .045, lie: 2 * DEG, swing: 86 * DEG },
    { u: .08, v: .035, from: .1, to: .46, off: .045, lie: 2 * DEG, swing: 86 * DEG },
  ],
  wipers: { box: [.5, .8, 1.1, 1.26], first: (_x, z) => z < .02 },
  jets: { from: [.92, 1.07, .38], to: .35 },
  lamps: {
    frontLeft: [2.135, .846, -.69], frontRight: [2.135, .846, .69],
    extraLeftTop: [2.15, .846, -.49], extraRightTop: [2.15, .846, .49],
    extraLeftLow: [2.287, .628, -.37], extraRightLow: [2.287, .628, .37],
    rearLeft: [-2.43, .893, -.65], rearRight: [-2.43, .893, .65],
  },
  lampAt(x, y, z) {
    const l = z < 0;
    if (x < 0) return l ? 'rearLeft' : 'rearRight';
    if (y < .72) return l ? 'extraLeftLow' : 'extraRightLow';
    return Math.abs(z) < .58 ? (l ? 'extraLeftTop' : 'extraRightTop') : l ? 'frontLeft' : 'frontRight';
  },
  lensAt(mesh, y, z) {
    if (/outer_glass_FRONT/.test(mesh)) return y < .72 ? 'spotLow' : (y > 1.3 || Math.abs(z) < .58) ? 'spotTop' : 'head';
    if (/outer_glass_REAR/.test(mesh)) return y < .72 ? 'turnFront' : 'tail';
    return null;
  },
  lensPieces: false,
  extra: [],
  bowls: [],
  beams: [[2.15, .85, -.6], [2.15, .85, .6], [2.29, .63, 0]],
  dials: [
    { name: 'speed', at: [.3615, 1.0311, -.485], r: .052, from: 0, to: 220, step: 20, minor: 4, unit: 'km/h' },
    { name: 'revs', at: [.3615, 1.0311, -.345], r: .052, from: 0, to: 80, step: 10, minor: 5, red: [62, 80], unit: '×100' },
    { name: 'fuel', at: [.3791, 1.1176, -.47], r: .0195, from: 0, to: 1, step: .5, minor: 2, red: [0, .12], unit: 'FUEL' },
    { name: 'water', at: [.3791, 1.1176, -.415], r: .0195, from: 40, to: 120, step: 40, minor: 2, red: [105, 120], unit: '°C' },
    { name: 'oil', at: [.3791, 1.1176, -.36], r: .0195, from: 0, to: 8, step: 4, minor: 2, red: [0, 1], unit: 'bar' },
    { name: 'oilTemp', at: [.3159, 1.0231, .065], r: .027, from: 60, to: 140, step: 20, minor: 2, red: [125, 140], unit: 'OIL' },
  ],
  dialLean: .2, signals: [.3308, 1.095, -.205], signalStep: .0205, display: [.3286, 1.0892, .0555], displayLean: .2, dashLean: .2,
  switches: {
    lights: { at: [.312, 1.0239, -.203], size: [.0182, .0105] }, spots: { at: [.312, 1.0239, -.171], size: [.0182, .0105] }, cabin: { at: [.312, 1.0239, -.139], size: [.0182, .0105] },
    wipers: { at: [.312, 1.0239, -.1], size: [.0143, .0135] }, washer: { at: [.312, 1.0239, -.061], size: [.0143, .0135] }, hazard: { at: [.312, 1.0239, -.018], size: [.0168, .016] },
    horn: { at: [.241, 1.049, -.397], size: [.035, .035] },
  },
  proud: .007,
  mirrors: [
    { name: 'left', part: /^chrome$/, at: [.3371, 1.171, -.91], faces: [-1, 0, 0], wide: .044, high: .033, round: .033, bulge: 1.6, toward: [-1, -.04, -.14], view: [34, 26] },
    { name: 'right', part: /^chrome$/, at: [.3371, 1.171, .91], faces: [-1, 0, 0], wide: .044, high: .033, round: .033, bulge: 1.6, toward: [-1, -.04, .14], view: [34, 26] },
  ],
  hips: [-.26, .72, -.397], build: { size: .83, lean: -.1, forward: .02, room: .26, legs: 1.1 },
  wheel: { at: [.2412, 1.0487, -.3966], tilt: -.3, rim: .1539, thick: .016 },
  seat: { back: -.38, top: .64, z: .397 },
  controls: {
    gear: { parts: /^salon_3$/, box: [.22, .78, -.03, .33, .95, .03], pivot: [.3, .72, 0], grip: [.27, .925, 0], along: unit([.1, .45, -.88]), throw: .18 },
    handbrake: { parts: /^salon_3$/, box: [-.12, .72, -.03, .12, .83, .03], pivot: [-.16, .68, 0], grip: [.04, .785, 0], along: unit([.86, .51, 0]), throw: .22 },
    gas: { parts: /^salon_3$/, box: [.56, .54, -.31, .72, .72, -.23], pivot: [.665, .725, -.27], pad: [.61, .595, -.27], throw: .16 },
    brake: { parts: /^salon_3$/, box: [.56, .54, -.455, .72, .72, -.36], pivot: [.665, .725, -.41], pad: [.625, .615, -.41], throw: .12 },
    clutch: { parts: /^salon_3$/, box: [.56, .54, -.54, .72, .72, -.456], pivot: [.665, .725, -.49], pad: [.61, .595, -.49], throw: .18 },
    rest: [.6, .57, -.6], floor: .49,
  },
  panels: {
    doorRight: { box: FALCON_DOOR, parts: FALCON_DOOR_PARTS, pane: 'doorRight' },
    doorLeft: { box: left(FALCON_DOOR), parts: FALCON_DOOR_PARTS, pane: 'doorLeft' },
    hatch: { box: [-2.45, .8, -.65, -1.25, 1.15, .65], parts: /^(carcass_2108R|outer)$/ },
    bonnet: { box: [.72, .96, -.65, 2.08, 1.15, .65], parts: /^(carcass_2108R|outer)$/ },
  },
  weld: .001, trimTop: 1.1,
  hinges: {
    doorLeft: { pivot: [.64, .82, -.93], arm: [-.56, 0, 0], face: [0, 0, -1], spread: .42 },
    doorRight: { pivot: [.64, .82, .93], arm: [-.56, 0, 0], face: [0, 0, 1], spread: .42 },
    hatch: { pivot: [-1.25, 1.12, 0], arm: [-.45, -.05, 0], face: unit([-.1, 1, 0]), spread: .25 },
    bonnet: { pivot: [.75, 1.08, 0], arm: [.55, -.04, 0], face: [0, 1, 0], spread: .32 },
  },
  engine: { from: [0, 0, 0], to: [0, 0, 0], scale: 1 },
  axles: [1.377, -1.377], hub: .3954, flank: [.72, .98], belt: [1.08, 1.32], roof: [1.35, 1.54],
  skin: { nose: 2.26, tail: -2.46, wide: 1.03, high: 1.63 },
  outside: { side: [.76, .82], top: [1.44, 1.49], nose: [.85, .94], tail: [-1.75, -1.85] },
};

export const SHAPES: Record<string, CarShape> = { vaz2108: VAZ, fulvia: FULVIA, falcon: FALCON };
/** The car that is driven. */
export let SHAPE: CarShape = VAZ;
const heard: ((s: CarShape) => void)[] = [];
/** Told at once, and whenever another car is taken. */
export function onShape(tell: (s: CarShape) => void): void { heard.push(tell); tell(SHAPE); }
/** What `make` builds is measured by another car's shape; the car that is driven stays what it is. */
export function inShapeOf<T>(id: string, make: () => T): T {
  const own = Object.keys(SHAPES).find((k) => SHAPES[k] === SHAPE)!;
  setShape(id);
  try { return make(); } finally { setShape(own); }
}
/** Before the model of another car is taken apart. */
export function setShape(id: string): void {
  const s = SHAPES[id];
  if (!s) throw new Error(`no shape for ${id}`);
  SHAPE = s;
  for (const tell of heard) tell(s);
}
