/**
 * The built-in demo: the birch nightstand of `public/demos/nightstand`, with procedural meshes.
 *
 * Workshop shows it until the ClassCAD bundle is there, so the app always has something to build, load and cut.
 */

import { BufferGeometry, CylinderGeometry, ExtrudeGeometry, Matrix4, Shape } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Manifest, Part, Vec3 } from '../model/assemblySchema';
import { nightstandHardware } from './nightstandHardware';
import { nightstandTimeline, type NightstandJoints } from './nightstandTimeline';
import { NIGHTSTAND_TRY_IT } from './nightstandTryIt';

type Range = [number, number];

type PartSpec = {
  id: string;
  name: string;
  group: 'carcass' | 'drawer';
  materialId: string;
  /** Extents in millimeters, at the assembled place. */
  x: Range;
  y: Range;
  z: Range;
  explode: Vec3;
  insert: Vec3;
  notes: string;
};

const MM = 0.001;

const panel = (
  id: string,
  name: string,
  materialId: string,
  [x, y, z]: [Range, Range, Range],
  explode: Vec3,
  insert: Vec3,
  notes: string,
): PartSpec => ({
  id, name, group: id.startsWith('drawer') ? 'drawer' : 'carcass', materialId, x, y, z, explode, insert, notes,
});

const PLY_18 = 'birch-ply-18';
const PLY_15 = 'birch-ply-15';
const PLY_6 = 'birch-ply-6';
const OAK = 'oak-solid';

/** Leg: 34 mm wide at the top, 22 mm at the floor, its foot splayed 12 mm outwards. */
const LEG = { height: 120, topRadius: 17, footRadius: 11, x: 168, z: 138, splay: 12 };

const leg = (id: string, name: string, sideX: 1 | -1, sideZ: 1 | -1): PartSpec => {
  const range = (center: number, side: 1 | -1): Range => {
    const outer = Math.max(center + LEG.topRadius, center + LEG.splay + LEG.footRadius);
    const inner = Math.min(center - LEG.topRadius, center + LEG.splay - LEG.footRadius);
    return side > 0 ? [inner, outer] : [-outer, -inner];
  };
  return {
    id,
    name,
    group: 'carcass',
    materialId: OAK,
    x: range(LEG.x, sideX),
    y: [0, LEG.height],
    z: range(LEG.z, sideZ),
    explode: [0.05 * sideX, -0.13, 0.05 * sideZ],
    insert: [0, -0.12, 0],
    notes: 'Tapered 34 to 22 mm, foot splayed 12 mm outwards.',
  };
};

const SPECS: PartSpec[] = [
  leg('leg-fl', 'Front left leg', -1, 1),
  leg('leg-fr', 'Front right leg', 1, 1),
  leg('leg-bl', 'Back left leg', -1, -1),
  leg('leg-br', 'Back right leg', 1, -1),
  panel('bottom-panel', 'Bottom panel', PLY_18, [[-210, 210], [120, 138], [-180, 180]],
    [0, -0.04, 0], [0, 0.07, 0], 'Drilled for the leg screws.'),
  panel('side-left', 'Left side', PLY_18, [[-210, -192], [138, 502], [-180, 180]],
    [-0.2, 0, 0], [0, 0.2, 0], 'Grooved for the back panel.'),
  panel('side-right', 'Right side', PLY_18, [[192, 210], [138, 502], [-180, 180]],
    [0.2, 0, 0], [0, 0.2, 0], 'Grooved for the back panel.'),
  panel('mid-shelf', 'Middle shelf', PLY_18, [[-192, 192], [318, 336], [-168, 174]],
    [0, 0.02, 0], [0, 0, 0.36], 'Separates the open niche from the drawer.'),
  panel('back-panel', 'Back panel', PLY_6, [[-192, 192], [138, 502], [-174, -168]],
    [0, 0, -0.2], [0, 0, -0.24], 'Squares the carcass. Fit it before the glue sets.'),
  panel('top-panel', 'Top panel', PLY_18, [[-210, 210], [502, 520], [-180, 180]],
    [0, 0.17, 0], [0, 0.16, 0], 'Edges eased 1.5 mm.'),
  panel('drawer-bottom', 'Drawer bottom', PLY_6, [[-164.5, 164.5], [348, 354], [-133, 162]],
    [0, -0.03, 0.3], [0, 0, 0.4], 'Slides between the drawer sides.'),
  panel('drawer-left', 'Drawer left side', PLY_15, [[-179.5, -164.5], [344, 474], [-148, 162]],
    [-0.05, 0.02, 0.3], [0, 0, 0.4], '12.5 mm slide clearance.'),
  panel('drawer-right', 'Drawer right side', PLY_15, [[164.5, 179.5], [344, 474], [-148, 162]],
    [0.05, 0.02, 0.3], [0, 0, 0.4], '12.5 mm slide clearance.'),
  panel('drawer-back', 'Drawer back', PLY_15, [[-164.5, 164.5], [354, 474], [-148, -133]],
    [0, 0.02, 0.24], [0, 0, 0.4], 'Sits behind the drawer bottom.'),
  panel('drawer-front', 'Drawer front', PLY_18, [[-190, 190], [338, 500], [162, 180]],
    [0, 0.02, 0.42], [0, 0, 0.22], 'Finger pull cut into the top edge, 2 mm reveal all around.'),
];

const size = ([min, max]: Range) => max - min;
const middle = ([min, max]: Range) => (min + max) / 2;
const center = (spec: PartSpec): Vec3 => [middle(spec.x) * MM, middle(spec.y) * MM, middle(spec.z) * MM];

const PULL = { width: 110, depth: 24 };

function volumeMm3(spec: PartSpec): number {
  if (spec.materialId === OAK) {
    const { height, topRadius: a, footRadius: b } = LEG;
    return (Math.PI * height * (a * a + a * b + b * b)) / 3;
  }
  const box = size(spec.x) * size(spec.y) * size(spec.z);
  if (spec.id !== 'drawer-front') return box;
  // The finger pull is a slot with two quarter-round ends.
  const { width, depth } = PULL;
  return box - (width * depth - (2 - Math.PI / 2) * depth * depth) * size(spec.z);
}

function createGeometry(id: string): BufferGeometry {
  const spec = SPECS.find((candidate) => candidate.id === id);
  if (!spec) throw new Error(`The built-in nightstand has no part "${id}".`);
  if (spec.materialId === OAK) return legGeometry(Math.sign(middle(spec.x)), Math.sign(middle(spec.z)));
  if (id === 'drawer-front') return drawerFrontGeometry(spec);
  return new RoundedBoxGeometry(size(spec.x) * MM, size(spec.y) * MM, size(spec.z) * MM, 2, 1.5 * MM)
    .translate(...center(spec));
}

function legGeometry(sideX: number, sideZ: number): BufferGeometry {
  const { height, topRadius, footRadius, splay } = LEG;
  const geometry = new CylinderGeometry(topRadius * MM, footRadius * MM, height * MM, 40, 1);
  geometry.translate(0, (height / 2) * MM, 0);
  // A shear, so that the foot stays flat on the floor: 0 at the top, `splay` at the bottom.
  const slope = splay / height;
  const shear = new Matrix4().set(
    1, -slope * sideX, 0, (LEG.x + splay) * sideX * MM,
    0, 1, 0, 0,
    0, -slope * sideZ, 1, (LEG.z + splay) * sideZ * MM,
    0, 0, 0, 1,
  );
  return geometry.applyMatrix4(shear);
}

function drawerFrontGeometry(spec: PartSpec): BufferGeometry {
  const halfWidth = (size(spec.x) / 2) * MM;
  const halfHeight = (size(spec.y) / 2) * MM;
  const pull = (PULL.width / 2) * MM;
  const depth = PULL.depth * MM;
  const shape = new Shape();
  shape.moveTo(-halfWidth, -halfHeight);
  shape.lineTo(halfWidth, -halfHeight);
  shape.lineTo(halfWidth, halfHeight);
  shape.lineTo(pull, halfHeight);
  shape.absarc(pull - depth, halfHeight, depth, 0, -Math.PI / 2, true);
  shape.lineTo(-pull + depth, halfHeight - depth);
  shape.absarc(-pull + depth, halfHeight, depth, -Math.PI / 2, -Math.PI, true);
  shape.lineTo(-halfWidth, halfHeight);
  shape.closePath();
  const thickness = size(spec.z) * MM;
  const geometry = new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false, curveSegments: 20 });
  geometry.translate(0, 0, -thickness / 2);
  return geometry.translate(...center(spec));
}

const plywood = (name: string, color: string, unitCostEur: number) => ({
  name, color, roughness: 0.62, metalness: 0, densityKgM3: 680, youngsModulusMPa: 9500, yieldStrengthMPa: 38, unitCostEur,
});

const materials: Manifest['materials'] = {
  [PLY_18]: plywood('Birch plywood 18 mm', '#d9b98a', 48),
  [PLY_15]: plywood('Birch plywood 15 mm', '#dcbf93', 42),
  [PLY_6]: plywood('Birch plywood 6 mm', '#d2b182', 22),
  [OAK]: {
    name: 'Solid oak', color: '#a9794a', roughness: 0.55, metalness: 0,
    densityKgM3: 720, youngsModulusMPa: 11000, yieldStrengthMPa: 45, unitCostEur: 5,
  },
};

const round = (value: number, digits: number) => Number(value.toFixed(digits));

const parts: Part[] = SPECS.map((spec) => {
  const volume = volumeMm3(spec);
  return {
    id: spec.id,
    name: spec.name,
    group: spec.group,
    materialId: spec.materialId,
    file: `parts/${spec.id}.glb`,
    dimensionsMm: { x: size(spec.x), y: size(spec.y), z: size(spec.z) },
    volumeCm3: round(volume / 1000, 1),
    massKg: round(volume * 1e-9 * materials[spec.materialId]!.densityKgM3, 3),
    assembledCenterM: center(spec),
    explodeOffsetM: spec.explode,
    insertOffsetM: spec.insert,
    notes: spec.notes,
  };
});

const JOINTS: NightstandJoints = {
  drawerSideY: 0.409, pullDepthMm: PULL.depth, dowelZ: [-0.135, -0.045, 0.045, 0.135], shelf: 'dowels', front: 'screws',
  backScrews: [[-0.18, 0.49], [0, 0.49], [0.18, 0.49], [-0.12, 0.327], [0.12, 0.327], [-0.18, 0.15], [0, 0.15], [0.18, 0.15]],
};

const DRAWER = ['drawer-front', 'drawer-left', 'drawer-right', 'drawer-back', 'drawer-bottom'];

const manifest: Manifest = {
  schemaVersion: '1.0',
  id: 'nightstand-built-in',
  name: 'Scandinavian Nightstand',
  subtitle: 'Birch plywood, one open niche, one drawer',
  source: { engine: 'built-in' },
  units: { mesh: 'meters-yup', dimensions: 'mm' },
  boundsMm: { width: 420, depth: 360, height: 520 },
  materials,
  parts,
  joints: [
    {
      id: 'drawer-slide', name: 'Drawer slide', type: 'slider', classcadConstraint: 'v1.assembly.slider',
      partIds: DRAWER, axis: [0, 0, 1], minM: 0, maxM: 0.24, defaultM: 0,
    },
  ],
  hardware: nightstandHardware(JOINTS),
  loadZones: [
    {
      id: 'top-load', name: 'Top panel', partId: 'top-panel', surfaceCenterM: [0, 0.52, 0],
      spanMm: 384, widthMm: 360, thicknessMm: 18, supportType: 'simply-supported',
    },
    {
      id: 'shelf-load', name: 'Middle shelf', partId: 'mid-shelf', surfaceCenterM: [0, 0.336, 0.003],
      spanMm: 384, widthMm: 342, thicknessMm: 18, supportType: 'simply-supported',
    },
  ],
  steps: [
    {
      step: 1, title: 'Fit the legs', partIds: ['bottom-panel', 'leg-fl', 'leg-fr', 'leg-bl', 'leg-br'],
      description: 'Stand the bottom panel on the four oak legs, feet pointing outwards, and screw down through it.',
      fasteners: '8 × wood screw Ø 4 × 40 mm', tip: 'Drill 3 mm pilot holes so the oak does not split.',
    },
    {
      step: 2, title: 'Raise the sides', partIds: ['side-left', 'side-right'],
      description: 'Glue the dowels and press both sides down onto the bottom panel, grooves at the back.',
      fasteners: '8 × dowel Ø 8 × 40 mm, wood glue',
    },
    {
      step: 3, title: 'Slide in the middle shelf', partIds: ['mid-shelf'],
      description: 'Slide the shelf in from the front until it is 6 mm behind the front edges.',
      fasteners: '8 × dowel Ø 8 × 40 mm, wood glue', tip: 'Check the 180 mm niche with a spacer block.',
    },
    {
      step: 4, title: 'Close the back', partIds: ['back-panel'],
      description: 'Push the back panel into its grooves. It squares the whole carcass.',
      fasteners: '8 × wood screw Ø 3 × 16 mm', tip: 'Both diagonals must measure the same.',
    },
    {
      step: 5, title: 'Set the top', partIds: ['top-panel'],
      description: 'Lower the top onto the dowels and clamp it until the glue is dry.',
      fasteners: '8 × dowel Ø 8 × 40 mm, wood glue',
    },
    {
      step: 6, title: 'Insert the drawer box',
      partIds: ['drawer-left', 'drawer-right', 'drawer-back', 'drawer-bottom'],
      description: 'Screw the drawer box together, fit the slides and run it into the carcass.',
      fasteners: '1 pair of 300 mm slides, 8 × wood screw Ø 4 × 40 mm',
    },
    {
      step: 7, title: 'Mount the drawer front', partIds: ['drawer-front'],
      description: 'Center the front with a 2 mm gap all around and screw it on from inside.',
      fasteners: '4 × wood screw Ø 4 × 30 mm', tip: 'Two playing cards make a good 2 mm spacer.',
    },
  ],
  bom: [
    { category: 'panel', name: 'Top and bottom panels', spec: 'Birch plywood 18 mm', qty: 2, unit: 'pcs', estCostEur: 14.5, partIds: ['top-panel', 'bottom-panel'] },
    { category: 'panel', name: 'Sides', spec: 'Birch plywood 18 mm', qty: 2, unit: 'pcs', estCostEur: 12.6, partIds: ['side-left', 'side-right'] },
    { category: 'panel', name: 'Middle shelf', spec: 'Birch plywood 18 mm', qty: 1, unit: 'pcs', estCostEur: 6.3, partIds: ['mid-shelf'] },
    { category: 'panel', name: 'Drawer front', spec: 'Birch plywood 18 mm', qty: 1, unit: 'pcs', estCostEur: 3, partIds: ['drawer-front'] },
    { category: 'panel', name: 'Drawer sides', spec: 'Birch plywood 15 mm', qty: 2, unit: 'pcs', estCostEur: 3.4, partIds: ['drawer-left', 'drawer-right'] },
    { category: 'panel', name: 'Drawer back', spec: 'Birch plywood 15 mm', qty: 1, unit: 'pcs', estCostEur: 1.7, partIds: ['drawer-back'] },
    { category: 'panel', name: 'Back panel', spec: 'Birch plywood 6 mm', qty: 1, unit: 'pcs', estCostEur: 3.1, partIds: ['back-panel'] },
    { category: 'panel', name: 'Drawer bottom', spec: 'Birch plywood 6 mm', qty: 1, unit: 'pcs', estCostEur: 2.1, partIds: ['drawer-bottom'] },
    { category: 'hardware', name: 'Tapered legs', spec: 'Solid oak, 120 mm', qty: 4, unit: 'pcs', estCostEur: 20, partIds: ['leg-fl', 'leg-fr', 'leg-bl', 'leg-br'] },
    { category: 'hardware', name: 'Drawer slides', spec: '300 mm, side mounted', qty: 1, unit: 'pair', estCostEur: 11.9 },
    { category: 'hardware', name: 'Dowels', spec: 'Beech, Ø 8 × 40 mm', qty: 24, unit: 'pcs', estCostEur: 2.4 },
    { category: 'hardware', name: 'Wood screws', spec: 'Assorted, Ø 3 to 4 mm', qty: 36, unit: 'pcs', estCostEur: 3.6 },
    { category: 'finish', name: 'Wood glue', spec: 'PVA D3', qty: 100, unit: 'ml', estCostEur: 2.2 },
    { category: 'finish', name: 'Hardwax oil', spec: 'Matte, clear', qty: 125, unit: 'ml', estCostEur: 9.5 },
  ],
  timeline: nightstandTimeline(JOINTS),
  tryIt: NIGHTSTAND_TRY_IT,
};

export const fallbackNightstand = { manifest, createGeometry };
