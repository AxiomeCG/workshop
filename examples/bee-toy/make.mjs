/**
 * Works out the toy of the bee: `node examples/bee-toy/make.mjs`. From how the bee is to rise and to flap come the curves of its two
 * cams, from the curves the cams themselves, and from all that `scene.json`.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { camCurve } from '../../src/model/camCurve.ts';
import { camOutline, glb, plate, pretty } from '../meshes.mjs';

const RAD = Math.PI / 180;
const round = (value, digits = 6) => Number(value.toFixed(digits)) + 0;

// How it goes: in one turn of the crank it rises and comes down once, and flaps three times.

const RISE_M = 0.016;
const FLAP_DEG = 28;
/** From the middle of the bee, where the second rod lifts the roots of both wings, to their hinges. */
const ROOT_M = 0.009;
const riseAt = (degrees) => (RISE_M * (1 - Math.cos(degrees * RAD))) / 2;
const flapAt = (degrees) => FLAP_DEG * Math.sin(3 * degrees * RAD);
/** What lifts their roots lowers the wings. */
const rootsAt = (degrees) => riseAt(degrees) - ROOT_M * Math.sin(flapAt(degrees) * RAD);

const camOf = (valueAt) => Array.from({ length: 90 }, (_, i) => [4 * i, round(valueAt(4 * i))]);
const cams = { rise: camOf(riseAt), roots: camOf(rootsAt), flap: camOf(flapAt) };

// The toy. Its shaft goes from the left to the right, and its crank is at the right.

const ROLLER_M = 0.005;
/** From the shaft to the middle of each roller, at the start. */
const START_M = 0.023;
const SHAFT_M = 0.056;
const ROD_X = 0.0075;
const TOP_M = 0.104;
const BEE_M = 0.146;
const HINGE = { x: ROOT_M, y: 0.0135, z: 0.002 };

const outline = (cam) => {
  const curve = camCurve(cam);
  // In its own frame the shaft stands along Y, and what is over it in the toy is to its left.
  return camOutline((degrees) => START_M + curve.at(degrees), 180, ROLLER_M);
};
/** Half an oval, from the hinge outwards. */
const wing = Array.from({ length: 48 }, (_, i) => {
  const angle = (i / 48) * 2 * Math.PI;
  const along = 0.03 - 0.029 * Math.cos(angle);
  return [along, -(0.009 + 0.0095 * (along / 0.059)) * Math.sin(angle) - 0.006 * (along / 0.059)];
});
const MESHES = {
  rise: plate(outline(cams.rise), 0.007),
  roots: plate(outline(cams.roots), 0.007),
  'wing-right': plate(wing, 0.0016, { edgeM: 0.0005 }),
  'wing-left': plate(wing.map(([x, z]) => [-x, z]).reverse(), 0.0016, { edgeM: 0.0005 }),
};

// The scene.

const WOOD = { base: '#8A6246', light: '#E6CDA6', dark: '#5E4434' };
const COLOR = { rise: '#E4674F', roots: '#2F8F8B', bee: '#EDB445', stripe: '#3A2D28', wing: '#DDEBEF', steel: '#C9CDD3', white: '#FFFDF7' };
const seen = (shape) => ({ ...shape, only: 'seen' });
const place = (...at) => at.map((value) => round(value, 5));
const both = (shapeAt) => [-1, 1].map(shapeAt);

/** A rod over its cam, from its roller up to the bee. Its origin is the middle of the roller. */
const rod = (color) => {
  const length = BEE_M - SHAFT_M - START_M - 0.006;
  return [
    { cylinder: [0.0028, round(length)], atM: place(0, length / 2, 0), color, only: 'touch' },
    seen({ cylinder: [0.0028, round(length - 0.006)], atM: place(0, length / 2 + 0.003, 0), color: COLOR.steel, roughness: 0.35 }),
    seen({ box: [0.0095, 0.014, 0.006], atM: place(0, 0.006, 0), roundM: 0.002, color }),
    seen({ cylinder: [ROLLER_M, 0.006], turnDeg: [0, 0, 90], color: WOOD.dark }),
  ];
};
const wingItem = (side, name) => ({
  id: `wing-${side}`, name, body: 'free', massKg: 0.002, atM: place((side === 'left' ? -1 : 1) * HINGE.x, BEE_M + HINGE.y, HINGE.z),
  shapes: [
    { box: [0.05, 0.0016, 0.024], atM: place((side === 'left' ? -1 : 1) * 0.031, 0.0008, -0.002), only: 'touch' },
    seen({ glb: `parts/wing-${side}.glb`, color: COLOR.wing }),
    seen({ cylinder: [0.0018, 0.016], turnDeg: [90, 0, 0], color: COLOR.stripe }),
  ],
});
const flower = (x, z, height, color) => [
  seen({ cylinder: [0.001, height], atM: place(x, TOP_M + 0.008 + height / 2, z), color: '#5B8C4A' }),
  ...Array.from({ length: 6 }, (_, i) => seen({ cylinder: [0.0042, 0.0016], atM: place(x + 0.0062 * Math.cos((i * Math.PI) / 3), TOP_M + 0.008 + height, z + 0.0062 * Math.sin((i * Math.PI) / 3)), color })),
  seen({ cylinder: [0.0036, 0.003], atM: place(x, TOP_M + 0.0085 + height, z), color: COLOR.bee }),
];

const scene = {
  schemaVersion: '1.0', id: 'bee-toy', name: 'The bee that flaps its wings',
  description: 'One crank turns two cams. The red one lifts the bee, the green one the roots of its wings. One turn makes it rise and come down once, and flap three times.',
  camera: { fromM: [0.262, 0.27, 0.345], lookAtM: [0.008, 0.082, 0] },
  items: [
    {
      id: 'box', name: 'Box', body: 'fixed',
      shapes: [
        { box: [0.15, 0.012, 0.1], atM: [0, 0.006, 0], roundM: 0.004, color: WOOD.base },
        { box: [0.15, 0.008, 0.076], atM: place(0, TOP_M + 0.004, 0), roundM: 0.003, color: WOOD.base },
        ...both((side) => ({ box: [0.008, round(TOP_M - 0.011), 0.05], atM: place(side * 0.062, (TOP_M + 0.012) / 2, 0), roundM: 0.002, color: WOOD.dark })),
        ...both((side) => seen({ cylinder: [0.0052, 0.003], atM: place(side * ROD_X, TOP_M + 0.0092, 0), color: WOOD.light })),
        ...flower(-0.054, 0.018, 0.02, COLOR.white), ...flower(-0.061, -0.012, 0.03, COLOR.rise), ...flower(0.058, -0.022, 0.024, COLOR.white),
      ],
    },
    { id: 'crank', name: 'Crank', use: 'crank@1', with: { scale: 0.62, knob: COLOR.bee, arm: WOOD.dark }, atM: place(0.071, SHAFT_M, 0), turnDeg: [0, 0, -90] },
    {
      // It stands along Y here, and lies to the right in the toy.
      id: 'shaft', name: 'Shaft and cams', body: 'free', massKg: 0.06, atM: place(0, SHAFT_M, 0), turnDeg: [0, 0, -90],
      shapes: [
        { cylinder: [0.003, 0.142], atM: [0, 0, 0], color: COLOR.steel, roughness: 0.35 },
        seen({ glb: 'parts/rise.glb', atM: place(0, -ROD_X - 0.0035, 0), color: COLOR.rise }),
        seen({ glb: 'parts/roots.glb', atM: place(0, ROD_X - 0.0035, 0), color: COLOR.roots }),
        ...both((side) => seen({ cylinder: [0.0065, 0.004], atM: place(0, side * 0.0155, 0), color: WOOD.light })),
      ],
    },
    { id: 'roots', name: 'Rod of the wings', body: 'free', massKg: 0.008, atM: place(ROD_X, SHAFT_M + START_M, 0), shapes: rod(COLOR.roots) },
    {
      // Its origin is over its roller, in the middle of its body.
      id: 'bee', name: 'Bee', body: 'free', massKg: 0.045, atM: place(0, BEE_M, 0),
      shapes: [
        { capsule: [0.0175, 0.056], turnDeg: [90, 0, 0], color: COLOR.bee },
        ...[-0.016, -0.003].map((z) => seen({ cylinder: [0.01785, 0.0065], atM: place(0, 0, z), turnDeg: [90, 0, 0], color: COLOR.stripe })),
        seen({ cone: [0.0045, 0.0004, 0.01], atM: place(0, 0, -0.0315), turnDeg: [-90, 0, 0], color: COLOR.stripe }),
        { ball: 0.0145, atM: place(0, 0.003, 0.027), color: COLOR.stripe },
        ...both((side) => seen({ ball: 0.0042, atM: place(side * 0.0062, 0.0075, 0.0385), color: COLOR.white })),
        ...both((side) => seen({ ball: 0.0021, atM: place(side * 0.0064, 0.0078, 0.0414), color: COLOR.stripe })),
        ...both((side) => seen({ capsule: [0.0008, 0.015], atM: place(side * 0.0072, 0.0215, 0.032), turnDeg: [18, 0, side * -24], color: COLOR.stripe })),
        ...both((side) => seen({ ball: 0.0021, atM: place(side * 0.0103, 0.0285, 0.0345), color: COLOR.stripe })),
        ...rod(COLOR.rise).map((shape) => ({ ...shape, atM: place(-ROD_X + (shape.atM?.[0] ?? 0), SHAFT_M + START_M - BEE_M + (shape.atM?.[1] ?? 0), 0) })),
      ],
    },
    wingItem('left', 'Left wing'), wingItem('right', 'Right wing'),
  ],
  joints: [
    { id: 'crank', pivot: 'crank', on: 'box', axis: [0, -1, 0], frictionNm: 0.004, motor: { mostNm: 0.15 }, byHand: true },
    { id: 'shaft', pivot: 'shaft', on: 'box', axis: [0, -1, 0], follows: { joint: 'crank', ratio: 1 } },
    { id: 'rise', slide: 'bee', on: 'box', axis: [0, 1, 0], frictionN: 0.1, follows: { joint: 'shaft', cam: cams.rise } },
    { id: 'roots', slide: 'roots', on: 'box', axis: [0, 1, 0], frictionN: 0.05, follows: { joint: 'shaft', cam: cams.roots } },
    { id: 'flap-right', pivot: 'wing-right', on: 'bee', axis: [0, 0, 1], follows: { joint: 'shaft', cam: cams.flap } },
    { id: 'flap-left', pivot: 'wing-left', on: 'bee', axis: [0, 0, -1], follows: { joint: 'shaft', cam: cams.flap } },
  ],
  events: [{ atS: 0.5, drive: 'crank', speedDegS: 180, forS: 6 }],
  expect: [
    { joint: 'crank', measure: 'endDeg', least: 1079, most: 1081, label: 'The crank makes three turns' },
    { joint: 'rise', measure: 'travelM', least: 0.0158, most: 0.0162, label: 'The bee rises by 16 mm' },
    { joint: 'flap-left', measure: 'travelDeg', least: 55, most: 57, label: 'Its left wing goes 28° up and 28° down' },
    { joint: 'flap-right', measure: 'travelDeg', least: 55, most: 57, label: 'So does the right one' },
  ],
  durationS: 7.5,
};

const folder = fileURLToPath(new URL('./', import.meta.url));
mkdirSync(`${folder}parts`, { recursive: true });
for (const [name, mesh] of Object.entries(MESHES)) {
  const file = glb(mesh, 'examples/bee-toy/make.mjs');
  writeFileSync(`${folder}parts/${name}.glb`, file);
  console.log(`${name}.glb: ${Math.round(file.length / 1024)} KB`);
}
writeFileSync(`${folder}scene.json`, `${pretty(scene)}\n`);
