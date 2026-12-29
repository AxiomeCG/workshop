/**
 * A tool box of birch plywood 3 mm, 200 × 140 × 85 mm: six panels from one sheet, cut and engraved by a laser, with a lid
 * on two brass hinges.
 *
 * The layout on the bed is the drawing. The meshes, the SVG and the 3D bed all come from it, so what is on screen is what
 * the laser cuts.
 */

import type { BufferGeometry } from 'three';
import type { Engraving, FingerJoint, HardwareItem, LaserPartLayout, Manifest, Operation, Part, TryIt, Vec3 } from '../model/assemblySchema';
import { SIDE_PINCH_M } from '../kit/sidePinch';
import { panelLoops, type Point } from '../model/laserCutting';
import { laidOnBed, panelGeometry } from '../model/laserPanel';

const MM = 0.001;
const BOX = { width: 200, depth: 140, height: 85 };
const PLY = 3;
/** The lid lies on the walls. */
const WALL = BOX.height - PLY;
/** What two fingers take, in front of the box: as wide as the hand of the kit closes. */
const TAB = { width: 22.5, deep: 16 };
/** From the back to the front wall. The tab of the lid goes on to the full depth. */
const BODY = BOX.depth - TAB.deep;
const REAR = -BOX.depth / 2;
const FRONT = REAR + BODY;

type Line = Engraving['linesMm'][number];

/** Capitals of single strokes on a grid of 4 × 6: a laser follows them in one pass. */
const LETTERS: Record<string, Point[][]> = {
  W: [[[0, 0], [1, 6], [2, 2], [3, 6], [4, 0]]],
  O: [[[1, 0], [3, 0], [4, 1], [4, 5], [3, 6], [1, 6], [0, 5], [0, 1], [1, 0]]],
  R: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]], [[2, 3], [4, 6]]],
  K: [[[0, 0], [0, 6]], [[4, 0], [0, 4]], [[1.5, 2.5], [4, 6]]],
  S: [[[4, 1], [3, 0], [1, 0], [0, 1], [0, 2], [1, 3], [3, 3], [4, 4], [4, 5], [3, 6], [1, 6], [0, 5]]],
  H: [[[0, 0], [0, 6]], [[4, 0], [4, 6]], [[0, 3], [4, 3]]],
  P: [[[0, 6], [0, 0], [3, 0], [4, 1], [4, 2], [3, 3], [0, 3]]],
  T: [[[0, 0], [4, 0]], [[2, 0], [2, 6]]],
  L: [[[0, 0], [0, 6], [4, 6]]],
  '·': [[[1.7, 2.7], [2.3, 2.7], [2.3, 3.3], [1.7, 3.3], [1.7, 2.7]]],
  ' ': [],
};
/** From one letter to the next, and across a space. */
const LETTER_STEP = 5.6;
const SPACE_STEP = 3;

const strokes = (points: readonly Point[]): Line[] => points.slice(1).map((to, i): Line => [[...points[i]!], [...to]]);
const tidy = (lines: Line[]): Line[] => lines.map((line) => line.map(([x, y]) => [Number(x.toFixed(3)), Number(y.toFixed(3))]) as Line);

/** A line of text, centered on `x`. */
function written(text: string, x: number, y: number, heightMm: number): Line[] {
  const unit = heightMm / 6;
  const letters = [...text];
  const width = letters.reduce((sum, letter) => sum + (letter === ' ' ? SPACE_STEP : LETTER_STEP), LETTERS.S![0]![0]![0] - LETTER_STEP);
  let at = x - (width * unit) / 2;
  return letters.flatMap((letter) => {
    const left = at;
    at += (letter === ' ' ? SPACE_STEP : LETTER_STEP) * unit;
    return LETTERS[letter]!.flatMap((line) => strokes(line.map(([u, v]): Point => [left + u * unit, y + v * unit])));
  });
}

/** A Swiss pattern of nine by three squares: full ones, quarter circles, diagonals and lines. */
const PATTERN = ['aS/bH.dS\\', 'S/cS\\a.Hd', 'c.dH/S\\bS'];
const MODULE = { size: 18, left: 19, top: 26, gap: 1.2 };
const ARC_STEPS = 10;

function pattern(): { areas: Line[]; lines: Line[] } {
  const areas: Line[] = [];
  const lines: Line[] = [];
  const { size, gap } = MODULE;
  const full = size - 2 * gap;
  PATTERN.forEach((row, j) => [...row].forEach((sign, i) => {
    const [x, y] = [MODULE.left + i * size + gap, MODULE.top + j * size + gap];
    const place = (points: Point[]): Point[] => points.map(([u, v]) => [x + u * full, y + v * full]);
    if (sign === 'S') areas.push([[x, y], [x + full, y + full]]);
    if (sign === 'H') for (const v of [0, 0.2, 0.4, 0.6, 0.8, 1]) lines.push(...strokes(place([[0, v], [1, v]])));
    if (sign === '/' || sign === '\\') {
      for (const k of [-0.6, -0.3, 0, 0.3, 0.6]) {
        const ends: Point[] = [[Math.max(0, k), Math.max(0, -k)], [Math.min(1, 1 + k), Math.min(1, 1 - k)]];
        lines.push(...strokes(place(sign === '\\' ? ends : ends.map(([u, v]): Point => [1 - u, v]))));
      }
    }
    // Quarter circles around one of the four corners.
    const corner = 'abcd'.indexOf(sign);
    if (corner >= 0) {
      for (const r of [1, 0.75, 0.5, 0.25]) {
        const arc = Array.from({ length: ARC_STEPS + 1 }, (_, k): Point => {
          const angle = (k / ARC_STEPS) * (Math.PI / 2);
          const [u, v] = [r * Math.cos(angle), r * Math.sin(angle)];
          return [corner % 2 === 0 ? u : 1 - u, corner < 2 ? v : 1 - v];
        });
        lines.push(...strokes(place(arc)));
      }
    }
  }));
  return { areas, lines };
}

const { areas, lines } = pattern();
const engravings: Engraving[] = [
  { kind: 'rect', label: 'Squares of the pattern', linesMm: tidy(areas) },
  { kind: 'motif', label: 'Lines of the pattern', linesMm: tidy(lines) },
  { kind: 'lines', label: 'Rules', linesMm: [[[19, 88], [181, 88]], [[19, 116], [181, 116]]] },
  { kind: 'text', label: 'WORKSHOP · TOOLS', linesMm: tidy(written('WORKSHOP · TOOLS', BOX.width / 2, 96, 12)) },
];

/** Two panels share an edge: one begins with a tab, the other with a gap and has one tab less. In a corner, a third one meets them. */
const joint = (edge: FingerJoint['edge'], count: number, start: 'tab' | 'gap'): FingerJoint => ({ edge, count: start === 'tab' ? count : count - 1, depthMm: PLY, start, insetMm: PLY });
const ALONG = { width: 6, depth: 4, height: 3 };

/** What an xTool S1 can reach. */
const BED: [number, number] = [498, 319];
/** Around the panels, and between two of them. */
const EDGE = 8;
const GAP = 6;
/** Two columns: the lid over both sides, and the three other long panels. */
const RIGHT = EDGE + BOX.width + GAP;

const paths: LaserPartLayout[] = [
  {
    partId: 'lid', xMm: EDGE, yMm: EDGE, wMm: BOX.width, hMm: BOX.depth, engravings,
    // Only the tab is left of its front edge.
    cutouts: [0, (BOX.width + TAB.width) / 2].map((xMm) => ({ xMm, yMm: BODY, wMm: (BOX.width - TAB.width) / 2, hMm: TAB.deep })),
  },
  {
    partId: 'bottom', xMm: RIGHT, yMm: EDGE, wMm: BOX.width, hMm: BODY,
    fingerJoints: [joint('top', ALONG.width, 'gap'), joint('bottom', ALONG.width, 'gap'), joint('left', ALONG.depth, 'gap'), joint('right', ALONG.depth, 'gap')],
  },
  ...(['front', 'back'] as const).map((side, i): LaserPartLayout => ({
    partId: side, xMm: RIGHT, yMm: EDGE + BODY + GAP + i * (WALL + GAP), wMm: BOX.width, hMm: WALL,
    fingerJoints: [joint('left', ALONG.height, 'tab'), joint('right', ALONG.height, 'tab'), joint('bottom', ALONG.width, 'tab')],
  })),
  // Both sides lie on their side: the upper edge of the box is to the left.
  ...(['left', 'right'] as const).map((side, i): LaserPartLayout => ({
    partId: side, xMm: EDGE + i * (WALL + GAP), yMm: EDGE + BOX.depth + GAP, wMm: WALL, hMm: BODY,
    fingerJoints: [joint('top', ALONG.height, 'gap'), joint('bottom', ALONG.height, 'gap'), joint('right', ALONG.depth, 'tab')],
  })),
];
const layoutOf = (id: string) => paths.find(({ partId }) => partId === id);

const BIRCH = 'birch-ply-3';
const materials: Manifest['materials'] = {
  [BIRCH]: { name: 'Birch plywood 3 mm', color: '#dcc08f', roughness: 0.62, metalness: 0, densityKgM3: 680, youngsModulusMPa: 9500, yieldStrengthMPa: 38, unitCostEur: 9 },
};

type Placed = Pick<Part, 'id' | 'name' | 'dimensionsMm' | 'explodeOffsetM' | 'insertOffsetM' | 'notes'> & { centerMm: Vec3 };
const loopArea = (loop: readonly Point[]) => loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length]![1] - loop[(i + 1) % loop.length]![0] * y, 0) / 2;

function partOf({ centerMm, ...part }: Placed): Part {
  const volume = panelLoops(layoutOf(part.id)!).reduce((sum, loop) => sum + loopArea(loop), 0) * PLY;
  return {
    ...part,
    group: part.id === 'lid' ? 'lid' : 'box',
    materialId: BIRCH,
    file: `parts/${part.id}.glb`,
    volumeCm3: Number((volume / 1000).toFixed(2)),
    massKg: Number((volume * 1e-9 * materials[BIRCH]!.densityKgM3).toFixed(5)),
    assembledCenterM: centerMm.map((value) => Number((value * MM).toFixed(6))) as Vec3,
  };
}

const parts: Part[] = [
  partOf({
    id: 'bottom', name: 'Bottom', dimensionsMm: { x: BOX.width, y: PLY, z: BODY }, centerMm: [0, PLY / 2, (REAR + FRONT) / 2],
    explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0], notes: 'The four walls go into its notches.',
  }),
  partOf({
    id: 'back', name: 'Back', dimensionsMm: { x: BOX.width, y: WALL, z: PLY }, centerMm: [0, WALL / 2, REAR + PLY / 2],
    explodeOffsetM: [0, 0.02, -0.08], insertOffsetM: [0, 0, -0.1], notes: 'It carries both hinges.',
  }),
  ...([['left', 'Left side', -1], ['right', 'Right side', 1]] as const).map(([id, name, side]) =>
    partOf({
      id, name, dimensionsMm: { x: PLY, y: WALL, z: BODY }, centerMm: [(side * (BOX.width - PLY)) / 2, WALL / 2, (REAR + FRONT) / 2],
      explodeOffsetM: [side * 0.08, 0.02, 0], insertOffsetM: [side * 0.1, 0, 0],
    }),
  ),
  partOf({
    id: 'front', name: 'Front', dimensionsMm: { x: BOX.width, y: WALL, z: PLY }, centerMm: [0, WALL / 2, FRONT - PLY / 2],
    explodeOffsetM: [0, 0.02, 0.08], insertOffsetM: [0, 0, 0.1],
  }),
  partOf({
    id: 'lid', name: 'Lid', dimensionsMm: { x: BOX.width, y: PLY, z: BOX.depth }, centerMm: [0, BOX.height - PLY / 2, 0],
    explodeOffsetM: [0, 0.1, 0], insertOffsetM: [0, 0.1, 0], notes: 'Engraved: WORKSHOP · TOOLS and a pattern of squares, quarter circles and lines. Its tab stands 16 mm out of the front.',
  }),
];
const centerOf = (id: string) => parts.find((part) => part.id === id)!.assembledCenterM;

const HINGE_X = 0.06;
/** On the pin of the hinges: the upper rear edge of the box. */
const PIN: Vec3 = [0, BOX.height * MM, REAR * MM];
const MAGNET = { x: 0.075, radius: 4, thick: 3 };
const magnetAt = (side: number): Vec3 => [side * MAGNET.x, (WALL - MAGNET.thick / 2) * MM, (FRONT - PLY - MAGNET.radius) * MM];

const hardware: HardwareItem[] = [
  ...([-1, 1] as const).map((side): HardwareItem => ({
    id: `hinge-${side < 0 ? 'left' : 'right'}`, kind: 'butt-hinge-40', name: 'Brass hinge',
    positionM: [side * HINGE_X, PIN[1], PIN[2]],
    // One leaf hangs down the back, the other lies on the lid: folded by 90° around the corner.
    rotationDeg: [90, 180, 0], restDeg: 90, attachToPartId: 'back', jointId: 'lid-hinge', step: 5,
  })),
  ...([-1, 1] as const).map((side): HardwareItem => ({
    id: `magnet-${side < 0 ? 'left' : 'right'}`, kind: 'magnet-8x3', name: 'Magnet', positionM: magnetAt(side), attachToPartId: 'front', step: 4,
  })),
];

/** A point of the assembled box, on a face of a part. */
const on = (partId: string, at: Vec3, normal: Vec3, callout: string) => ({
  partId, atLocalM: at.map((value, i) => Number((value - centerOf(partId)[i]!).toFixed(6)) + 0) as Vec3, normal, callout,
});
const glue = (...place: Parameters<typeof on>): Operation => ({ kind: 'fasten', toolId: 'wood-glue', ...on(...place) });
const [halfW, front, middle] = [(BOX.width / 2) * MM, FRONT * MM, ((REAR + FRONT) / 2) * MM];
const HINGE_HOLES = [-1, 1].flatMap((side) => [-0.012, 0.012].map((x) => side * HINGE_X + x));
/** From the pin to the holes of a leaf. */
const HOLE_M = 0.0094;

const timeline: Manifest['timeline'] = [
  { phase: 'assemble', step: 1, title: 'Join the bottom and the back', operations: [glue('bottom', [0, 0.0015, PIN[2]], [0, 0, -1], 'A thin line of glue on the fingers')] },
  { phase: 'assemble', step: 2, title: 'Add both sides', operations: [-1, 1].map((side) => glue('bottom', [side * halfW, 0.0015, middle], [side, 0, 0], 'A thin line of glue on the fingers')) },
  { phase: 'assemble', step: 3, title: 'Close the front', operations: [glue('bottom', [0, 0.0015, front], [0, 0, 1], 'A thin line of glue on the fingers')] },
  {
    phase: 'assemble', step: 4, title: 'Glue in the magnets',
    operations: [-1, 1].map((side) => glue('front', [side * MAGNET.x, 0.078, front - PLY * MM], [0, 0, -1], 'One drop of epoxy, flush with the upper edge')),
    camera: { position: [0.2, 0.4, -0.27], target: [0, 0.06, 0.02] },
  },
  {
    phase: 'assemble', step: 5, title: 'Hang the lid',
    operations: [
      ...HINGE_HOLES.map((x): Operation => ({ kind: 'fasten', toolId: 'hex-key', ...on('back', [x, PIN[1] - HOLE_M, PIN[2]], [0, 0, -1], 'M2.5 screws, nuts inside') })),
      ...HINGE_HOLES.map((x): Operation => ({ kind: 'fasten', toolId: 'hex-key', ...on('lid', [x, PIN[1], PIN[2] + HOLE_M], [0, 1, 0], 'M2.5 screws, nuts inside') })),
    ],
    camera: { position: [-0.24, 0.32, -0.42], target: [0, 0.055, -0.02] },
  },
];

/** The hand comes from the front. It holds the tab 10.7 mm ahead of the lid, so that its fingertips turn clear of it. */
const HELD_MM: Vec3 = [0, BOX.height - PLY / 2, FRONT + 10.7];
const WRIST = [HELD_MM[0] * MM + SIDE_PINCH_M[0], HELD_MM[1] * MM - SIDE_PINCH_M[1], HELD_MM[2] * MM + SIDE_PINCH_M[2]].map((value) => Number(value.toFixed(5))) as Vec3;

const tryIt: TryIt = {
  environment: 'workbench',
  scenarios: [
    {
      id: 'open-lid',
      name: 'Open the lid',
      description: 'Two fingers take the tab, lift the lid to 95° and close it again. The box is light: it must not tip over backwards.',
      actor: { assetId: 'workshop-hand', clip: 'SidePinch', anchorM: WRIST, rotationYDeg: 180, followJointId: 'lid-hinge' },
      actions: [
        { atS: 0, kind: 'actor-clip', clip: 'Open' },
        { atS: 0.7, kind: 'actor-clip', clip: 'SidePinch' },
        { atS: 1.7, kind: 'open-joint', jointId: 'lid-hinge', toDeg: 95 },
        { atS: 4.4, kind: 'close-joint', jointId: 'lid-hinge' },
        { atS: 6.4, kind: 'actor-clip', clip: 'Open' },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 6, label: 'Tilt with the lid at 95°' },
      ],
    },
    {
      id: 'desk-bump',
      name: 'Desk bump',
      description: 'Someone knocks the open box from the left, with its lid at 95°.',
      actions: [
        { atS: 0.2, kind: 'open-joint', jointId: 'lid-hinge', toDeg: 95 },
        { atS: 2.6, kind: 'push', direction: 'side', multiplier: 1.5 },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 12, label: 'Tilt after the bump' },
      ],
    },
  ],
};

const manifest: Manifest = {
  schemaVersion: '1.0',
  id: 'laser-hinged-box',
  name: 'Laser Hinged Box',
  subtitle: 'Birch plywood 3 mm, cut and engraved, on two brass hinges',
  source: { engine: 'built-in' },
  manufacturing: 'laser-cut',
  laserSpec: {
    machine: 'xtool-s1', bedMm: BED, material: 'Birch plywood', thicknessMm: PLY, kerfMm: 0.15,
    powerCutPct: 100, speedCutMmS: 10, powerEngravePct: 30, speedEngraveMmS: 120, estMinutes: 9, paths,
  },
  units: { mesh: 'meters-yup', dimensions: 'mm' },
  boundsMm: BOX,
  materials,
  parts,
  joints: [
    {
      id: 'lid-hinge', name: 'Lid', type: 'revolute', classcadConstraint: 'v1.assembly.revolute', partIds: ['lid'],
      axis: [-1, 0, 0], pivotM: PIN, minDeg: 0, maxDeg: 105, defaultDeg: 0, minM: 0, maxM: (105 * Math.PI) / 180, defaultM: 0,
    },
  ],
  hardware,
  loadZones: [],
  steps: [
    {
      step: 1, title: 'Join the bottom and the back', partIds: ['bottom', 'back'],
      description: 'Take the panels off the bed and wipe the edges. Lay the bottom flat, and push the back into its notches.',
      fasteners: 'Wood glue', tip: 'Try all the joints dry first: they must go together by hand.',
    },
    {
      step: 2, title: 'Add both sides', partIds: ['left', 'right'],
      description: 'Push a side in from the left and one from the right, until the fingers are flush with the back.', fasteners: 'Wood glue',
    },
    {
      step: 3, title: 'Close the front', partIds: ['front'],
      description: 'Push the front in. Hold the box with tape until the glue is dry.', fasteners: 'Wood glue',
      tip: 'Both diagonals must measure the same.',
    },
    {
      step: 4, title: 'Glue in the magnets', partIds: [],
      description: 'Glue both magnets into the front corners, flush with the upper edge. Stick the steel discs under the lid, right above them.',
      fasteners: '2 × magnet Ø 8 × 3 mm, epoxy',
    },
    {
      step: 5, title: 'Hang the lid', partIds: ['lid'],
      description: 'Lay the lid on the box, engraving up. Mark the holes of both hinges on the back and on the lid, drill them, and screw the hinges on.',
      fasteners: '2 × brass hinge 40 × 30 mm, 8 × screw M2.5 × 8 mm', tip: 'Put a strip of paper under the lid while you screw: it will close without rubbing.',
    },
  ],
  bom: [
    { category: 'panel', name: 'Panels', spec: `Birch plywood 3 mm, one sheet of ${BED.join(' × ')} mm`, qty: 6, unit: 'pcs', estCostEur: 4.5, partIds: parts.map(({ id }) => id) },
    { category: 'hardware', name: 'Hinges', spec: 'Brass, 40 × 30 mm', qty: 2, unit: 'pcs', estCostEur: 3.2 },
    { category: 'hardware', name: 'Screws', spec: 'Brass, M2.5 × 8 mm, with nuts', qty: 8, unit: 'pcs', estCostEur: 1.2 },
    { category: 'hardware', name: 'Magnets', spec: 'Neodymium, Ø 8 × 3 mm', qty: 2, unit: 'pcs', estCostEur: 1 },
    { category: 'hardware', name: 'Steel discs', spec: 'Self-adhesive, Ø 10 × 0.5 mm', qty: 2, unit: 'pcs', estCostEur: 0.4 },
    { category: 'finish', name: 'Wood glue', spec: 'PVA D3', qty: 10, unit: 'ml', estCostEur: 0.3 },
  ],
  timeline,
  tryIt,
};

/** The panel as it is cut, turned from the bed to its place in the box. */
function createGeometry(id: string): BufferGeometry {
  const layout = layoutOf(id);
  const part = parts.find((one) => one.id === id);
  if (!layout || !part) throw new Error(`The laser box has no part "${id}".`);
  return panelGeometry(layout, PLY).applyQuaternion(laidOnBed(part, layout).invert()).translate(...part.assembledCenterM);
}

export const laserBox = { manifest, createGeometry };
