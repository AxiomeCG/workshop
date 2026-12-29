/** A stool of birch and oak, 380 × 380 × 450 mm: a seat, four tapered legs and two rails. */

import { CylinderGeometry, ExtrudeGeometry, Matrix4, Shape, type BufferGeometry } from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { Manifest, Operation, Part, TryIt, Vec3 } from '../model/assemblySchema';

const MM = 0.001;
const SEAT = { side: 380, thick: 24, corner: 24, eased: 2 };
const HEIGHT = 450;
const UNDER_SEAT = HEIGHT - SEAT.thick;
/** Its foot stands 12 mm farther out than its top, in both directions: so it is still sawn from a 40 mm batten. */
const LEG = { topRadius: 17, footRadius: 11, top: 150, splay: 12 };
/** From front to back, its ends 9 mm in the legs. */
const RAIL = { wide: 22, high: 32, long: 306, y: 170 };
const DOWEL = { diameter: 12, inSeat: 15, inLeg: 36 };

const OAK = 'oak-solid';
const PLY = 'birch-ply-24';

const LEGS = [
  { id: 'leg-fl', name: 'Front left leg', x: -1, z: 1 },
  { id: 'leg-fr', name: 'Front right leg', x: 1, z: 1 },
  { id: 'leg-bl', name: 'Back left leg', x: -1, z: -1 },
  { id: 'leg-br', name: 'Back right leg', x: 1, z: -1 },
] as const;
const RAILS = [
  { id: 'rail-left', name: 'Left rail', x: -1 },
  { id: 'rail-right', name: 'Right rail', x: 1 },
] as const;

/** The box around a leg goes from the inside of its top to the outside of its foot. */
const legInner = LEG.top - LEG.topRadius;
const legOuter = LEG.top + LEG.splay + LEG.footRadius;
const legMiddle = (legInner + legOuter) / 2;
/** Middle of a leg at the height of the rails. */
const railX = LEG.top + LEG.splay * (1 - RAIL.y / UNDER_SEAT);

const materials: Manifest['materials'] = {
  [PLY]: { name: 'Birch plywood 24 mm', color: '#d9b98a', roughness: 0.62, metalness: 0, densityKgM3: 680, youngsModulusMPa: 9500, yieldStrengthMPa: 38, unitCostEur: 99 },
  [OAK]: { name: 'Solid oak', color: '#a9794a', roughness: 0.55, metalness: 0, densityKgM3: 720, youngsModulusMPa: 11000, yieldStrengthMPa: 45, unitCostEur: 9 },
};

const round = (value: number, digits: number) => Number(value.toFixed(digits));

type Placed = Pick<Part, 'id' | 'name' | 'materialId' | 'dimensionsMm' | 'explodeOffsetM' | 'insertOffsetM' | 'notes'> & { centerMm: Vec3; volumeMm3: number };

const partOf = ({ centerMm, volumeMm3, ...part }: Placed): Part => ({
  ...part,
  group: 'frame',
  file: `parts/${part.id}.glb`,
  volumeCm3: round(volumeMm3 / 1000, 1),
  massKg: round(volumeMm3 * 1e-9 * materials[part.materialId]!.densityKgM3, 3),
  assembledCenterM: centerMm.map((value) => round(value * MM, 6)) as Vec3,
});

const { topRadius: a, footRadius: b } = LEG;
const parts: Part[] = [
  ...LEGS.map(({ id, name, x, z }) =>
    partOf({
      id, name, materialId: OAK,
      dimensionsMm: { x: legOuter - legInner, y: UNDER_SEAT, z: legOuter - legInner },
      centerMm: [x * legMiddle, UNDER_SEAT / 2, z * legMiddle],
      volumeMm3: (Math.PI * UNDER_SEAT * (a * a + a * b + b * b)) / 3,
      explodeOffsetM: [x * 0.07, 0, z * 0.12],
      insertOffsetM: [0, 0, z * 0.14],
      notes: 'Tapered 34 to 22 mm, splayed 2 degrees both ways.',
    }),
  ),
  ...RAILS.map(({ id, name, x }) =>
    partOf({
      id, name, materialId: OAK,
      dimensionsMm: { x: RAIL.wide, y: RAIL.high, z: RAIL.long },
      centerMm: [x * railX, RAIL.y, 0],
      volumeMm3: RAIL.wide * RAIL.high * RAIL.long,
      explodeOffsetM: [x * 0.07, 0, 0],
      insertOffsetM: [0, 0, 0],
      notes: 'Its ends go 9 mm deep into the legs.',
    }),
  ),
  partOf({
    id: 'seat', name: 'Seat', materialId: PLY,
    dimensionsMm: { x: SEAT.side, y: SEAT.thick, z: SEAT.side },
    centerMm: [0, HEIGHT - SEAT.thick / 2, 0],
    volumeMm3: (SEAT.side ** 2 - (4 - Math.PI) * SEAT.corner ** 2) * SEAT.thick,
    explodeOffsetM: [0, 0.16, 0],
    insertOffsetM: [0, 0.16, 0],
    notes: 'Corners rounded to 24 mm, edges eased 2 mm.',
  }),
];

const UP: Vec3 = [0, 1, 0];
const DOWN: Vec3 = [0, -1, 0];
type Leg = (typeof LEGS)[number];
/** The middle of the top of a leg is not the middle of the box around it. */
const topOf = ({ x, z }: Leg): Vec3 => [round(x * (LEG.top - legMiddle) * MM, 6), (UNDER_SEAT / 2) * MM, round(z * (LEG.top - legMiddle) * MM, 6)];
const onSeat = ({ x, z }: Leg, side: 1 | -1): Vec3 => [x * LEG.top * MM, (side * SEAT.thick * MM) / 2, z * LEG.top * MM];

const frame = (side: 'left' | 'right', step: number): NonNullable<Manifest['timeline']>[number] => {
  const [front, back, rail] = side === 'left' ? ['leg-fl', 'leg-bl', 'rail-left'] : ['leg-fr', 'leg-br', 'rail-right'];
  return {
    phase: 'assemble', step, title: `Join the ${side} frame`,
    operations: [
      ...[1, -1].map((end): Operation => ({
        kind: 'fasten', toolId: 'wood-glue', partId: rail!, atLocalM: [0, 0, (end * RAIL.long * MM) / 2], normal: [0, 0, end], callout: 'Glue the end of the rail',
      })),
      { kind: 'clamp', toolId: 'bar-clamp', partIds: [front!, rail!, back!], spanMm: 2 * legOuter, callout: 'Until the glue is dry' },
    ],
  };
};

const timeline: Manifest['timeline'] = [
  {
    phase: 'prep', title: 'Drill the seat and the legs, sand',
    description: 'One dowel joins each leg to the seat. Drill the seat from below, and never through it.',
    operations: [
      ...LEGS.map((leg): Operation => ({
        kind: 'drill', toolId: 'drill-driver', partId: 'seat', atLocalM: onSeat(leg, -1), normal: DOWN, diameterMm: DOWEL.diameter, depthMm: DOWEL.inSeat, callout: 'Dowels of the legs, from below',
      })),
      ...LEGS.map((leg): Operation => ({
        kind: 'drill', toolId: 'drill-driver', partId: leg.id, atLocalM: topOf(leg), normal: UP, diameterMm: DOWEL.diameter, depthMm: DOWEL.inLeg, callout: 'Dowel, end of the leg',
      })),
      { kind: 'sand', toolId: 'orbital-sander', partId: 'seat', callout: '120, then 180, then 240 grit' },
    ],
  },
  frame('left', 1),
  frame('right', 2),
  {
    phase: 'assemble', step: 3, title: 'Set the seat',
    operations: [
      ...LEGS.map((leg): Operation => ({ kind: 'fasten', toolId: 'wood-glue', partId: leg.id, atLocalM: topOf(leg), normal: UP, callout: 'Glue the dowel and the end of the leg' })),
      ...LEGS.map((leg): Operation => ({ kind: 'fasten', toolId: 'mallet', partId: 'seat', atLocalM: onSeat(leg, 1), normal: UP, callout: 'Knock the seat home, over each leg' })),
    ],
  },
];

const tryIt: TryIt = {
  environment: 'grid',
  scenarios: [
    {
      id: 'sit-test',
      name: 'Sit test (75 kg)',
      description: 'A dummy 1.75 m tall comes to the stool and sits down: its 75 kg are on the seat, 450 mm above the floor.',
      // Its feet stay where they are, and its hips go back over the seat.
      actor: { assetId: 'workshop-dummy', clip: 'Idle', anchorM: [0.32, 0, 0], rotationYDeg: 90 },
      actions: [
        { atS: 0.6, kind: 'actor-clip', clip: 'Sit' },
        { atS: 1.8, kind: 'set-load', loadKg: 75, zoneId: 'seat-load' },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 2, label: 'Tilt under the sitter' },
        { metric: 'safetyFactor', op: '>=', value: 5, label: 'Strength of the seat' },
        { metric: 'maxDeflectionMm', op: '<=', value: 1, label: 'Bend of the seat' },
      ],
    },
    {
      id: 'side-lean',
      name: 'Side lean bump',
      description: 'A dummy kneels on the left and shoves the edge of the seat, with 40 kg on it.',
      actor: { assetId: 'workshop-dummy', clip: 'Push', anchorM: [-0.685, 0, 0], rotationYDeg: 90 },
      actions: [
        { atS: 0, kind: 'actor-clip', clip: 'Idle' },
        { atS: 0.2, kind: 'set-load', loadKg: 40, zoneId: 'seat-load' },
        { atS: 1, kind: 'actor-clip', clip: 'Push' },
        { atS: 2.1, kind: 'push', direction: 'side', multiplier: 14 },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 12, label: 'Tilt after the shove' },
        { metric: 'safetyFactor', op: '>=', value: 5, label: 'Strength of the seat' },
      ],
    },
  ],
};

const manifest: Manifest = {
  schemaVersion: '1.0',
  id: 'workshop-stool',
  name: 'Workshop Stool',
  subtitle: 'Birch seat, oak legs and rails',
  source: { engine: 'built-in' },
  units: { mesh: 'meters-yup', dimensions: 'mm' },
  boundsMm: { width: SEAT.side, depth: SEAT.side, height: HEIGHT },
  materials,
  parts,
  joints: [],
  loadZones: [
    {
      // From leg to leg.
      id: 'seat-load', name: 'Seat', partId: 'seat', surfaceCenterM: [0, HEIGHT * MM, 0],
      spanMm: 2 * LEG.top, widthMm: SEAT.side, thicknessMm: SEAT.thick, supportType: 'simply-supported',
    },
  ],
  steps: [
    {
      step: 1, title: 'Join the left frame', partIds: ['leg-fl', 'leg-bl', 'rail-left'],
      description: 'Glue the left rail between the front and the back leg, 170 mm above the floor. The feet point outwards.',
      fasteners: '2 mortises 22 × 32 mm, 9 mm deep, wood glue', tip: 'Lay the frame flat to check that both legs are in one plane.',
    },
    {
      step: 2, title: 'Join the right frame', partIds: ['leg-fr', 'leg-br', 'rail-right'],
      description: 'The same on the other side, as in a mirror.',
      fasteners: '2 mortises 22 × 32 mm, 9 mm deep, wood glue',
    },
    {
      step: 3, title: 'Set the seat', partIds: ['seat'],
      description: 'Glue a dowel into the top of each leg, and lower the seat onto the four of them.',
      fasteners: '4 × dowel Ø 12 × 50 mm, wood glue', tip: 'Put it on a flat floor before the glue dries: all four feet must touch.',
    },
  ],
  bom: [
    { category: 'panel', name: 'Seat', spec: 'Birch plywood 24 mm', qty: 1, unit: 'pcs', estCostEur: 14.3, partIds: ['seat'] },
    { category: 'hardware', name: 'Tapered legs', spec: 'Solid oak, 426 mm', qty: 4, unit: 'pcs', estCostEur: 26, partIds: LEGS.map(({ id }) => id) },
    { category: 'hardware', name: 'Rails', spec: 'Solid oak, 22 × 32 × 306 mm', qty: 2, unit: 'pcs', estCostEur: 9, partIds: RAILS.map(({ id }) => id) },
    { category: 'hardware', name: 'Dowels', spec: 'Beech, Ø 12 × 50 mm', qty: 4, unit: 'pcs', estCostEur: 1.6 },
    { category: 'finish', name: 'Wood glue', spec: 'PVA D3', qty: 50, unit: 'ml', estCostEur: 1.1 },
    { category: 'finish', name: 'Hardwax oil', spec: 'Matte, clear', qty: 75, unit: 'ml', estCostEur: 5.7 },
  ],
  timeline,
  tryIt,
};

function legGeometry({ x, z }: Leg): BufferGeometry {
  const geometry = new CylinderGeometry(LEG.topRadius * MM, LEG.footRadius * MM, UNDER_SEAT * MM, 40, 1).translate(0, (UNDER_SEAT / 2) * MM, 0);
  // A shear, so that both ends stay level.
  const slope = LEG.splay / UNDER_SEAT;
  const foot = (LEG.top + LEG.splay) * MM;
  return geometry.applyMatrix4(new Matrix4().set(1, -slope * x, 0, foot * x, 0, 1, 0, 0, 0, -slope * z, 1, foot * z, 0, 0, 0, 1));
}

function seatGeometry(): BufferGeometry {
  // The bevel grows the outline by as much as it eases the edge.
  const half = (SEAT.side / 2 - SEAT.eased) * MM;
  const corner = (SEAT.corner - SEAT.eased) * MM;
  const shape = new Shape();
  shape.moveTo(-half + corner, -half);
  shape.lineTo(half - corner, -half);
  shape.absarc(half - corner, -half + corner, corner, -Math.PI / 2, 0, false);
  shape.lineTo(half, half - corner);
  shape.absarc(half - corner, half - corner, corner, 0, Math.PI / 2, false);
  shape.lineTo(-half + corner, half);
  shape.absarc(-half + corner, half - corner, corner, Math.PI / 2, Math.PI, false);
  shape.lineTo(-half, -half + corner);
  shape.absarc(-half + corner, -half + corner, corner, Math.PI, Math.PI * 1.5, false);
  const eased = SEAT.eased * MM;
  return new ExtrudeGeometry(shape, { depth: SEAT.thick * MM - 2 * eased, bevelThickness: eased, bevelSize: eased, bevelSegments: 3, curveSegments: 12 })
    .translate(0, 0, eased)
    .rotateX(-Math.PI / 2)
    .translate(0, UNDER_SEAT * MM, 0);
}

function createGeometry(id: string): BufferGeometry {
  const leg = LEGS.find((one) => one.id === id);
  if (leg) return legGeometry(leg);
  const rail = RAILS.find((one) => one.id === id);
  if (rail) return new RoundedBoxGeometry(RAIL.wide * MM, RAIL.high * MM, RAIL.long * MM, 2, 1.5 * MM).translate(rail.x * railX * MM, RAIL.y * MM, 0);
  if (id === 'seat') return seatGeometry();
  throw new Error(`The stool has no part "${id}".`);
}

export const workshopStool = { manifest, createGeometry };
