/**
 * A case of clear PLA for a tube of 22.5 × 76 mm, printed in one piece: a generic shape, without any name or logo on it.
 *
 * The outside goes from a foot of 32 × 34 mm to twelve facets. Its rim is low on the left and on the right, where two
 * fingers take the tube. Nothing hangs over by more than 45°, so it needs no support.
 */

import { BufferGeometry, Float32BufferAttribute, LatheGeometry, Vector2 } from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Manifest, TryIt } from '../model/assemblySchema';

const MM = 0.001;
const CASE = {
  halfX: 16, halfZ: 17, height: 98,
  /** Half the width across two facets: a wall of 1.1 mm. */
  apothem: 12.65,
  bore: 11.6,
  /** Where the tube stands. */
  floor: 22,
  lowRim: 72,
  foot: 2.5,
  waist: 16,
  chamfer: 0.6,
};
/** Under the floor, to print less: straight, then a cone that carries itself. */
const HOLLOW = { radius: 11.4, straight: 8, tip: 19.8 };
const TUBE = { radius: 11.25, height: 76, wall: 1, bottom: 1.5 };

/** Around the axis; a multiple of twelve, so that every facet has its two edges. */
const SIDES = 96;
const FACETS = 12;

const angleOf = (j: number) => (j / SIDES) * Math.PI * 2;
const smooth = (from: number, to: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

function facetRadius(angle: number): number {
  const half = Math.PI / FACETS;
  return CASE.apothem / Math.cos((((angle % (2 * half)) + 2 * half) % (2 * half)) - half);
}
/** A soft rectangle. */
const footRadius = (angle: number, power = 5) =>
  ((Math.abs(Math.cos(angle)) / CASE.halfX) ** power + (Math.abs(Math.sin(angle)) / CASE.halfZ) ** power) ** (-1 / power);
/** High in front and behind, low on the left and on the right. */
const rimY = (angle: number) => CASE.height - (CASE.height - CASE.lowRim) * smooth(0.25, 0.55, Math.abs(Math.cos(angle)));

function outerRadius(angle: number, y: number): number {
  if (y <= CASE.foot) return footRadius(angle) - Math.max(0, CASE.chamfer - y);
  const left = Math.max(0, 1 - (y - CASE.foot) / (CASE.waist - CASE.foot)) ** 2.5;
  return facetRadius(angle) + (footRadius(angle) - facetRadius(angle)) * left;
}

/** Rings from the outside of the foot, over the rim, down the bore and to the middle of its floor; then the hollow. */
function caseGeometry(): BufferGeometry {
  type Ring = (angle: number) => { r: number; y: number };
  const outside: Ring[] = [0, CASE.chamfer, CASE.foot, ...Array.from({ length: 14 }, (_, i) => CASE.foot + ((i + 1) / 14) * (CASE.waist - CASE.foot))].map(
    (y) => (angle) => ({ r: outerRadius(angle, y), y }),
  );
  /** From the waist or from the floor to the rim, which is not level. */
  const upTo = (from: number, share: number, radius: (angle: number) => number): Ring => (angle) => ({ r: radius(angle), y: from + share * (rimY(angle) - from) });
  const STEPS = 16;
  const steps = Array.from({ length: STEPS }, (_, i) => (i + 1) / STEPS);
  const skin: Ring[] = [
    ...outside,
    ...steps.map((share) => upTo(CASE.waist, share, facetRadius)),
    ...[...steps].reverse().map((share) => upTo(CASE.floor, share, () => CASE.bore)),
    () => ({ r: CASE.bore, y: CASE.floor }),
  ];
  const hollow: Ring[] = [() => ({ r: HOLLOW.radius, y: 0 }), () => ({ r: HOLLOW.radius, y: HOLLOW.straight })];

  const positions: number[] = [];
  const index: number[] = [];
  const add = (rings: Ring[]) => {
    const first = positions.length / 3;
    for (const ring of rings) {
      for (let j = 0; j < SIDES; j++) {
        const { r, y } = ring(angleOf(j));
        positions.push(r * Math.cos(angleOf(j)), y, r * Math.sin(angleOf(j)));
      }
    }
    return first;
  };
  /** Joins two rings with triangles that look away from the material, the second one being the next along the skin. */
  const join = (a: number, b: number) => {
    for (let j = 0; j < SIDES; j++) {
      const k = (j + 1) % SIDES;
      index.push(a + j, b + j, a + k, a + k, b + j, b + k);
    }
  };
  const close = (ring: number, y: number) => {
    const middle = positions.length / 3;
    positions.push(0, y, 0);
    for (let j = 0; j < SIDES; j++) index.push(ring + j, middle, ring + ((j + 1) % SIDES));
  };
  const outer = add(skin);
  for (let i = 0; i < skin.length - 1; i++) join(outer + i * SIDES, outer + (i + 1) * SIDES);
  close(outer + (skin.length - 1) * SIDES, CASE.floor);
  // Under the foot: up the hollow to its tip, then the flat ring the case stands on.
  const inner = add(hollow);
  join(inner + SIDES, inner);
  const tip = positions.length / 3;
  positions.push(0, HOLLOW.tip, 0);
  for (let j = 0; j < SIDES; j++) index.push(tip, inner + SIDES + j, inner + SIDES + ((j + 1) % SIDES));
  join(inner, outer);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  return geometry;
}

const tubeProfile = [
  [0, 0], [TUBE.radius - 0.8, 0], [TUBE.radius, 0.8], [TUBE.radius, TUBE.height - 0.3], [TUBE.radius - 0.3, TUBE.height],
  [TUBE.radius - TUBE.wall, TUBE.height], [TUBE.radius - TUBE.wall, TUBE.bottom], [0, TUBE.bottom],
] as const;

/** In meters, the tube in the case. The facets keep their edges. */
function createGeometry(id: string): BufferGeometry {
  // `toCreasedNormals` joins points closer than 0.01: it only works in millimeters.
  if (id === 'case') {
    const plain = caseGeometry();
    const creased = toCreasedNormals(plain, 0.4);
    plain.dispose();
    return creased.scale(MM, MM, MM);
  }
  if (id === 'tube') {
    const plain = new LatheGeometry(tubeProfile.map(([r, y]) => new Vector2(r, y + CASE.floor)), SIDES);
    const creased = toCreasedNormals(plain, 0.4);
    plain.dispose();
    return creased.scale(MM, MM, MM);
  }
  throw new Error(`The crystal holder has no part "${id}".`);
}

/** Inside of a closed mesh in millimeters. */
function volumeMm3(geometry: BufferGeometry): number {
  const { array } = geometry.getAttribute('position');
  let sum = 0;
  for (let i = 0; i < array.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = array.slice(i, i + 9) as unknown as [number, number, number, number, number, number, number, number, number];
    sum += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  geometry.dispose();
  return sum / 6;
}

const CRYSTAL = 'pla-crystal';
const ALUMINIUM = 'aluminium-black';
const materials: Manifest['materials'] = {
  [CRYSTAL]: { name: 'PLA Crystal', color: '#a9cfe0', roughness: 0.16, metalness: 0, densityKgM3: 1240, youngsModulusMPa: 2600, yieldStrengthMPa: 45 },
  [ALUMINIUM]: { name: 'Aluminium, anodised black', color: '#2f3540', roughness: 0.38, metalness: 0.55, densityKgM3: 2700, youngsModulusMPa: 69000, yieldStrengthMPa: 160 },
};
const measured = (id: string, materialId: string) => {
  const cm3 = volumeMm3(createGeometry(id).scale(1000, 1000, 1000)) / 1000;
  return { materialId, volumeCm3: Number(cm3.toFixed(2)), massKg: Number(((cm3 * materials[materialId]!.densityKgM3) / 1e6).toFixed(5)) };
};

const tryIt: TryIt = {
  environment: 'grid',
  scenarios: [
    {
      id: 'slide-tube',
      name: 'Slide the tube',
      description: 'Two fingers take the tube where the rim is low, pull it up by 55 mm and let it down again. The case must stay where it is.',
      actor: { assetId: 'workshop-hand', clip: 'Pinch', anchorM: [0.09, 0.1537, -0.035], rotationYDeg: -90, followJointId: 'tube-slide' },
      actions: [
        { atS: 0, kind: 'actor-clip', clip: 'Open' },
        { atS: 0.7, kind: 'actor-clip', clip: 'Pinch' },
        { atS: 1.7, kind: 'open-joint', jointId: 'tube-slide' },
        { atS: 3.4, kind: 'close-joint', jointId: 'tube-slide' },
        { atS: 5, kind: 'actor-clip', clip: 'Open' },
      ],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 3, label: 'Tilt while it slides' },
      ],
    },
    {
      id: 'desk-nudge',
      name: 'Desk nudge',
      description: 'Someone knocks the desk: a small shove on the rim, with the tube in.',
      actions: [{ atS: 0.4, kind: 'push', direction: 'side', multiplier: 0.18 }],
      assertions: [
        { metric: 'remainsStanding', op: '==', value: true, label: 'Stays standing' },
        { metric: 'maxTiltDeg', op: '<=', value: 12, label: 'Tilt after the shove' },
      ],
    },
  ],
};

const manifest: Manifest = {
  schemaVersion: '1.0',
  id: 'crystal-holder',
  name: 'Crystal Holder (FDM)',
  subtitle: 'Clear PLA case, printed in one piece, for a tube of 22.5 × 76 mm',
  source: { engine: 'built-in' },
  manufacturing: 'fdm-print',
  printSpec: { printer: 'bambu-a1', filament: 'PLA Crystal', grams: 18, printMinutes: 52, layerHeightMm: 0.2, supports: false },
  // Two fingers take it out.
  fits: [{ id: 'tube-in-case', partIds: ['tube', 'case'], kind: 'free' }],
  units: { mesh: 'meters-yup', dimensions: 'mm' },
  boundsMm: { width: 2 * CASE.halfX, depth: 2 * CASE.halfZ, height: CASE.height },
  materials,
  parts: [
    {
      id: 'case', name: 'Crystal case', group: 'printed', file: 'parts/case.glb', ...measured('case', CRYSTAL),
      dimensionsMm: { x: 2 * CASE.halfX, y: CASE.height, z: 2 * CASE.halfZ },
      assembledCenterM: [0, (CASE.height / 2) * MM, 0], explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0],
      notes: 'Bore of 23.2 mm: 0.35 mm of play all around the tube.',
    },
    {
      id: 'tube', name: 'Tube', group: 'hardware', file: 'parts/tube.glb', ...measured('tube', ALUMINIUM),
      dimensionsMm: { x: 2 * TUBE.radius, y: TUBE.height, z: 2 * TUBE.radius },
      assembledCenterM: [0, (CASE.floor + TUBE.height / 2) * MM, 0], explodeOffsetM: [0, 0.095, 0], insertOffsetM: [0, 0.095, 0],
      notes: 'It stands in for what the case will carry, and comes out by hand.',
    },
  ],
  joints: [
    { id: 'tube-slide', name: 'Tube', type: 'slider', classcadConstraint: 'v1.assembly.slider', partIds: ['tube'], axis: [0, 1, 0], minM: 0, maxM: 0.055, defaultM: 0 },
  ],
  loadZones: [],
  steps: [
    {
      step: 1, title: 'Take the case off the plate', partIds: ['case'],
      description: 'Let the plate cool down, then bend it: the case comes off by itself. There is no support to remove.',
      tip: 'If the tube is tight, one turn of 240 grit paper in the bore is enough.',
    },
    {
      step: 2, title: 'Slide the tube in', partIds: ['tube'],
      description: 'Hold the tube between two fingers, over the low sides of the rim, and let it down to the floor of the case.',
    },
  ],
  bom: [
    { category: 'panel', name: 'Crystal case', spec: 'PLA Crystal, 18 g', qty: 1, unit: 'pcs', estCostEur: 0.45, partIds: ['case'] },
    { category: 'hardware', name: 'Tube', spec: 'Aluminium, Ø 22.5 × 76 mm', qty: 1, unit: 'pcs', estCostEur: 2.4, partIds: ['tube'] },
  ],
  tryIt,
};

export const crystalHolder = { manifest, createGeometry };
