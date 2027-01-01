/**
 * Works out the machine that draws a smiling star: `node examples/star-machine/make.mjs`. From the drawing come the curves of its
 * three cams, from the curves the cams themselves, and from all that `scene.json`. Another drawing in `DRAWING` is another machine.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { camCurve } from '../../src/model/camCurve.ts';
import { camOutline, circle, crown, glb, plate, pretty } from '../meshes.mjs';

const RAD = Math.PI / 180;
const round = (value, digits = 6) => Number(value.toFixed(digits)) + 0;

// The drawing, in meters on its paper: x to the right, z towards the viewer.

const STAR = { tipM: 0.05, innerM: 0.025 };
const star = Array.from({ length: 11 }, (_, i) => {
  // From the tip on the left, where the pen is out of the way.
  const [angle, radius] = [(162 - 36 * i) * RAD, i % 2 ? STAR.innerM : STAR.tipM];
  return [radius * Math.cos(angle), -radius * Math.sin(angle)];
});
const eye = (x) => [[x, -0.0095], [x, -0.0035]];
const smile = Array.from({ length: 25 }, (_, i) => {
  const angle = (-25 - (130 * i) / 24) * RAD;
  return [0.0115 * Math.cos(angle), 0.0005 - 0.0115 * Math.sin(angle)];
});
/** Each line, with the degrees of the crank that it takes, and those of the way to the next one. */
const DRAWING = [
  { line: star, degrees: 180, then: 30 },
  { line: eye(-0.0095), degrees: 9, then: 20 },
  { line: eye(0.0095), degrees: 9, then: 20 },
  { line: smile, degrees: 36, then: 44 },
];

// Its way: where the pen is on the paper at each degree of the crank, and how high.

const UP_M = 0.008;
/** To set the pen down, or to lift it. Half way up, it may go elsewhere. */
const LIFT_DEG = 8;
const smooth = (share) => {
  const u = Math.min(1, Math.max(0, share));
  return u * u * (3 - 2 * u);
};
const between = ([x, z], [toX, toZ], share) => [x + (toX - x) * share, z + (toZ - z) * share];

const way = [];
const go = (degrees, at) => {
  for (let i = 0; i < degrees; i++) way.push(at(i));
};
const [first] = DRAWING[0].line;
go(LIFT_DEG + 4, (i) => ({ at: first, upM: UP_M * (1 - smooth(i / LIFT_DEG)) }));
DRAWING.forEach(({ line, degrees, then }, n) => {
  // A long line is one piece for each of its sides, and the pen stops at each corner; a short one is gone through in one go.
  const sides = line.length - 1;
  const corners = line === smile ? 1 : sides;
  const each = degrees / corners;
  go(degrees, (i) => {
    const corner = Math.floor(i / each);
    const along = ((corner + smooth(i / each - corner)) * sides) / corners;
    const side = Math.min(sides - 1, Math.floor(along));
    return { at: between(line[side], line[side + 1], along - side), upM: 0 };
  });
  const next = DRAWING[n + 1]?.line[0];
  go(then, (i) => ({
    at: between(line.at(-1), next ?? first, smooth((i - LIFT_DEG / 2) / ((next ? then : 30) - LIFT_DEG))),
    upM: UP_M * smooth(i / LIFT_DEG) * (next ? smooth((then - i) / LIFT_DEG) : 1),
  }));
});
if (way.length !== 360) throw new Error(`The drawing takes ${way.length}° of the crank, and not 360°.`);

// Its cams. At the start, every joint is at 0. The paper goes the other way than the pen on it.

const camOf = (value) => way.map((one, degrees) => [degrees, round(value(one))]);
const cams = {
  leftRight: camOf(({ at }) => at[0] - first[0]),
  frontBack: camOf(({ at }) => first[1] - at[1]),
  upDown: camOf(({ upM }) => upM - UP_M),
};
const curves = Object.fromEntries(Object.entries(cams).map(([name, cam]) => [name, camCurve(cam)]));
const [least, most] = [Math.min, Math.max].map((pick) => pick(...cams.frontBack.map(([, value]) => value)));

// The machine, seen from above, from the shaft of its cams.

const ROLLER_M = 0.006;
/** From the shaft to the middle of each roller, at the start. */
const START = { leftRight: 0.024, frontBack: 0.024 - least, upDown: Math.hypot(0.114, 0.03) };
/** Which way each roller is: to the right, to the viewer, and to the right but a little behind. */
const FACES = { leftRight: 0, frontBack: -90, upDown: Math.atan2(0.03, 0.114) / RAD };
const PEN_M = 0.161;
const shaftX = -0.0713;
const paperX = shaftX + PEN_M - first[0];

const outline = (name) => camOutline((degrees) => START[name] + curves[name].at(degrees), FACES[name], ROLLER_M);

const HIGH = { wheel: 0.016, upDown: 0.0215, bar: 0.0365, frontBack: 0.0445, leftRight: 0.0565, arm: 0.0695, paper: 0.051, crank: 0.0865 };
/** Of the green cam, where the pen is down. */
const LOW_M = 0.0035;
const MESHES = {
  wheel: plate(circle(0.126, 120), 0.006),
  'up-down': crown(0.112, 0.1235, (angle) => LOW_M + UP_M + curves.upDown.at(angle - FACES.upDown)),
  'front-back': plate(outline('frontBack'), 0.008),
  'left-right': plate(outline('leftRight'), 0.008),
  table: plate(circle(0.06, 96), 0.008, { edgeM: 0.0012 }),
  paper: plate(circle(0.057, 96), 0.0008, { edgeM: 0.0002 }),
};

// The scene.

const WOOD = { base: '#8A6246', light: '#E6CDA6', dark: '#5E4434' };
const COLOR = { leftRight: '#E4674F', frontBack: '#EDB445', upDown: '#2F8F8B', ink: '#27406B', steel: '#C9CDD3', paper: '#FFFDF7' };
const seen = (shape) => ({ ...shape, only: 'seen' });
const place = (...at) => at.map((value) => round(value, 5));
/** From the origin of the cams, or of what hangs on them. */
const roller = (x, y, z, height, color) => seen({ cylinder: [ROLLER_M, height], atM: place(x, y, z), color });

const guideX = 0.139;
const scene = {
  schemaVersion: '1.0', id: 'star-machine', name: 'The star machine',
  description: 'One crank turns three cams. The red one moves the pen left and right, the yellow one the paper to the front and back, the green one lifts the pen. In one turn, they draw a star that smiles.',
  camera: { fromM: [0.14, 0.52, 0.43], lookAtM: [0.004, 0.03, 0.006] },
  items: [
    {
      id: 'base', name: 'Base', body: 'fixed',
      shapes: [
        { box: [0.428, 0.012, 0.284], atM: [0, 0.006, 0], roundM: 0.004, color: WOOD.base },
        seen({ cylinder: [0.006, 0.0745], atM: place(shaftX, 0.04925, 0), color: COLOR.steel, roughness: 0.35 }),
        ...[-0.022, 0.022].map((z) => seen({ cylinder: [0.004, 0.09], atM: place(shaftX + guideX, 0.057, z), color: COLOR.steel, roughness: 0.35 })),
        ...[-0.03, 0.03].map((x) => ({ box: [0.008, 0.022, 0.25], atM: place(paperX + x, 0.023, 0.004), roundM: 0.002, color: WOOD.dark })),
      ],
    },
    { id: 'crank', name: 'Crank', use: 'crank@1', with: { knob: COLOR.leftRight, arm: WOOD.dark }, atM: place(shaftX, HIGH.crank, 0), turnDeg: [0, 60, 0] },
    {
      id: 'cams', name: 'Cams', body: 'free', massKg: 0.35, atM: place(shaftX, HIGH.wheel, 0),
      shapes: [
        { cylinder: [0.1, 0.006], atM: [0, 0.003, 0], only: 'touch' },
        seen({ glb: 'parts/wheel.glb', color: WOOD.light }),
        seen({ glb: 'parts/up-down.glb', atM: place(0, HIGH.upDown - HIGH.wheel, 0), color: COLOR.upDown }),
        seen({ glb: 'parts/front-back.glb', atM: place(0, HIGH.frontBack - HIGH.wheel, 0), color: COLOR.frontBack }),
        seen({ glb: 'parts/left-right.glb', atM: place(0, HIGH.leftRight - HIGH.wheel, 0), color: COLOR.leftRight }),
        seen({ cylinder: [0.01, 0.0495], atM: place(0, 0.02575, 0), color: WOOD.light }),
      ],
    },
    {
      // It holds the arm of the pen, and rides on the green cam.
      id: 'lift', name: 'Lift', body: 'free', massKg: 0.06, atM: place(shaftX + guideX, HIGH.arm + 0.004 + UP_M, 0),
      shapes: [
        { box: [0.02, 0.02, 0.064], roundM: 0.003, color: COLOR.upDown },
        seen({ box: [0.03, 0.007, 0.01], atM: place(-0.02, -0.004, -0.03), roundM: 0.002, color: COLOR.upDown }),
        seen({ cylinder: [0.003, 0.034], atM: place(0.114 - guideX, -0.022, -0.03), color: COLOR.steel, roughness: 0.35 }),
        seen({ cylinder: [0.005, 0.008], atM: place(0.114 - guideX, HIGH.upDown + LOW_M + 0.005 - (HIGH.arm + 0.004), -0.03), turnDeg: [90, round(FACES.upDown - 90, 2), 0], color: WOOD.dark }),
      ],
    },
    {
      // Its origin is over its roller.
      id: 'pen', name: 'Pen', body: 'free', massKg: 0.05, atM: place(shaftX + START.leftRight, HIGH.arm + UP_M, 0),
      shapes: [
        { box: [PEN_M - START.leftRight + 0.018, 0.008, 0.01], atM: place((PEN_M - START.leftRight) / 2, 0.004, 0), roundM: 0.002, color: COLOR.leftRight },
        seen({ cylinder: [0.0035, 0.014], atM: place(0, -0.002, 0), color: COLOR.steel, roughness: 0.35 }),
        roller(0, -0.009 - UP_M / 2, 0, 0.008 + UP_M, WOOD.dark),
        seen({ cylinder: [0.0085, 0.016], atM: place(PEN_M - START.leftRight, 0.004, 0), color: COLOR.leftRight }),
        seen({ cylinder: [0.0045, 0.058], atM: place(PEN_M - START.leftRight, 0.0225, 0), color: COLOR.ink }),
        seen({ cone: [0.0008, 0.0045, 0.0115], atM: place(PEN_M - START.leftRight, -0.01225, 0), color: WOOD.light }),
        seen({ cone: [0.0005, 0.0009, 0.002], atM: place(PEN_M - START.leftRight, -0.0174, 0), color: COLOR.ink }),
      ],
    },
    {
      // Its origin is the middle of the drawing.
      id: 'paper', name: 'Paper', body: 'free', massKg: 0.12, atM: place(paperX, HIGH.paper, -first[1]),
      shapes: [
        { cylinder: [0.06, 0.0088], atM: place(0, -0.0044, 0), only: 'touch' },
        seen({ glb: 'parts/table.glb', atM: place(0, -0.0088, 0), color: COLOR.frontBack }),
        seen({ glb: 'parts/paper.glb', atM: place(0, -0.0008, 0), color: COLOR.paper, roughness: 1 }),
        seen({ box: [paperX - shaftX + 0.016, 0.006, 0.009], atM: place((shaftX - paperX) / 2, HIGH.bar + 0.003 - HIGH.paper, START.frontBack + first[1]), roundM: 0.002, color: COLOR.frontBack }),
        seen({ box: [0.05, 0.006, 0.03], atM: place(0, HIGH.bar + 0.003 - HIGH.paper, START.frontBack + first[1] - 0.012), roundM: 0.002, color: COLOR.frontBack }),
        seen({ cylinder: [0.003, 0.014], atM: place(shaftX - paperX, HIGH.bar + 0.007 - HIGH.paper, START.frontBack + first[1]), color: COLOR.steel, roughness: 0.35 }),
        roller(shaftX - paperX, HIGH.frontBack + 0.004 - HIGH.paper, START.frontBack + first[1], 0.008, WOOD.dark),
      ],
    },
  ],
  joints: [
    { id: 'crank', pivot: 'crank', on: 'base', axis: [0, -1, 0], frictionNm: 0.01, motor: { mostNm: 0.4 }, byHand: true },
    { id: 'cams', pivot: 'cams', on: 'base', axis: [0, -1, 0], follows: { joint: 'crank', ratio: 1 } },
    { id: 'up-down', slide: 'lift', on: 'base', axis: [0, 1, 0], frictionN: 0.1, follows: { joint: 'cams', cam: cams.upDown } },
    { id: 'left-right', slide: 'pen', on: 'lift', axis: [1, 0, 0], frictionN: 0.1, follows: { joint: 'cams', cam: cams.leftRight } },
    { id: 'front-back', slide: 'paper', on: 'base', axis: [0, 0, 1], frictionN: 0.1, follows: { joint: 'cams', cam: cams.frontBack } },
  ],
  traces: [
    {
      id: 'drawing', by: 'pen', atM: place(PEN_M - START.leftRight, HIGH.paper - HIGH.arm + 0.0001, 0), on: 'paper', color: COLOR.ink, widthM: 0.0018, mostM: 2,
      wanted: DRAWING.map(({ line }) => line.map(([x, z]) => place(x, 0, z))),
    },
  ],
  events: [{ atS: 0.5, drive: 'crank', speedDegS: 36, forS: 10 }, { atS: 10.6, camera: { fromM: place(paperX + 0.03, 0.27, 0.13), lookAtM: place(paperX - 0.008, 0.045, 0.012) }, forS: 1.2 }],
  expect: [
    { joint: 'crank', measure: 'endDeg', least: 359.9, most: 360.1, label: 'The crank makes one turn' },
    { trace: 'drawing', measure: 'offM', most: 0.0002, label: 'The line is the star that was wanted' },
    { trace: 'drawing', measure: 'lengthM', least: 0.36, most: 0.38, label: 'All of it is drawn, and nothing else' },
  ],
  durationS: 12,
};

const folder = fileURLToPath(new URL('./', import.meta.url));
mkdirSync(`${folder}parts`, { recursive: true });
for (const [name, mesh] of Object.entries(MESHES)) {
  const file = glb(mesh, 'examples/star-machine/make.mjs');
  writeFileSync(`${folder}parts/${name}.glb`, file);
  console.log(`${name}.glb: ${Math.round(file.length / 1024)} KB`);
}
writeFileSync(`${folder}scene.json`, `${pretty(scene)}\n`);
console.log(`The paper goes from ${round(least * 1000, 1)} to ${round(most * 1000, 1)} mm.`);
