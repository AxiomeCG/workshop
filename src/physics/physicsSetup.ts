/** What the physics world is made of: colliders, test weights and pushes. No rendering here. */

import { Vector3, type BufferGeometry } from 'three';
import type { LoadZone, Manifest, Part, Vec3 } from '../model/assemblySchema';
import { analyseBeam, type BeamResult } from './beamStress';

export type ColliderSpec =
  | { kind: 'cuboid'; halfExtents: Vec3; center: Vec3 }
  | { kind: 'hull'; vertices: Float32Array };

/** How close a vertex must be to a corner of the bounds to count as that corner, as a share of the diagonal. */
const BOX_TOLERANCE = 0.02;

/** A box when the mesh reaches all eight corners of its bounds, as panels do; its convex hull otherwise. */
export function colliderFor(geometry: BufferGeometry): ColliderSpec {
  geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  const size = box.getSize(new Vector3());
  const position = geometry.getAttribute('position');
  const tolerance = size.length() * BOX_TOLERANCE;
  const reached = new Set<number>();
  const vertex = new Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    const corner = new Vector3(
      vertex.x - box.min.x < size.x / 2 ? box.min.x : box.max.x,
      vertex.y - box.min.y < size.y / 2 ? box.min.y : box.max.y,
      vertex.z - box.min.z < size.z / 2 ? box.min.z : box.max.z,
    );
    if (vertex.distanceTo(corner) <= tolerance) {
      reached.add((corner.x > box.min.x ? 1 : 0) | (corner.y > box.min.y ? 2 : 0) | (corner.z > box.min.z ? 4 : 0));
    }
  }
  if (reached.size === 8) {
    const center = box.getCenter(new Vector3());
    return { kind: 'cuboid', halfExtents: [size.x / 2, size.y / 2, size.z / 2], center: [center.x, center.y, center.z] };
  }
  return { kind: 'hull', vertices: Float32Array.from(position.array) };
}

export const LOADS_KG = [0, 5, 15, 30, 50, 80] as const;
/** The load of the pin and of the demo. */
export const TEST_LOAD_KG = 30;

/** What a load does to the panel it lies on. */
export function beamFor(manifest: Manifest, zone: LoadZone, loadKg: number): BeamResult {
  const part = manifest.parts.find((candidate) => candidate.id === zone.partId)!;
  const { youngsModulusMPa, yieldStrengthMPa } = manifest.materials[part.materialId]!;
  return analyseBeam({ ...zone, loadKg, youngsModulusMPa, yieldStrengthMPa });
}

export type Weight = { massKg: number; size: Vec3; position: Vec3 };

/** Cast iron blocks (about 7200 kg/m³). */
const BLOCKS: Record<number, Vec3> = {
  20: [0.16, 0.108, 0.16],
  10: [0.14, 0.071, 0.14],
  5: [0.12, 0.048, 0.12],
};
const PILES: Record<number, number[]> = {
  0: [],
  5: [5],
  15: [10, 5],
  30: [20, 10],
  50: [20, 20, 10],
  80: [20, 20, 20, 20],
};
/** A mass that a manifest asks for is one block, in the proportions of the largest. */
const blockFor = (massKg: number): Vec3 => BLOCKS[massKg] ?? (BLOCKS[20]!.map((side) => side * Math.cbrt(massKg / 20)) as Vec3);

const GAP_M = 0.01;
const DROP_M = 0.03;

/** The weights of a load, side by side just above the zone, ready to fall on it. */
export function weightLayout(loadKg: number, zone: LoadZone): Weight[] {
  const masses = PILES[loadKg] ?? [loadKg];
  const [cx, surface, cz] = zone.surfaceCenterM;
  const rows = masses.length > 2 ? [masses.slice(0, 2), masses.slice(2)] : [masses];
  const weights: Weight[] = [];
  rows.forEach((row, rowIndex) => {
    const width = row.reduce((sum, mass) => sum + blockFor(mass)[0], GAP_M * (row.length - 1));
    const depth = BLOCKS[20]![2] + GAP_M;
    let x = cx - width / 2;
    for (const mass of row) {
      const size = blockFor(mass);
      weights.push({
        massKg: mass,
        size,
        position: [
          x + size[0] / 2,
          surface + size[1] / 2 + DROP_M,
          rows.length === 1 ? cz : cz + (0.5 - rowIndex) * depth,
        ],
      });
      x += size[0] + GAP_M;
    }
  });
  return weights;
}

/** Room a load needs above its zone. */
const HEADROOM_M = 0.25;

/** Moving parts (a drawer) in the way of a load on `zone`; they are taken out for the test. */
export function movingPartsAbove(manifest: Manifest, zone: LoadZone): Set<string> {
  const byId = new Map(manifest.parts.map((part) => [part.id, part]));
  const [cx, surface, cz] = zone.surfaceCenterM;
  const found = new Set<string>();
  for (const joint of manifest.joints) {
    const inTheWay = joint.partIds.some((id) => {
      const part = byId.get(id);
      if (!part) return false;
      const [x, y, z] = part.assembledCenterM;
      const { dimensionsMm: size } = part;
      return (
        y > surface &&
        y - size.y / 2000 < surface + HEADROOM_M &&
        Math.abs(x - cx) < (size.x + zone.spanMm) / 2000 &&
        Math.abs(z - cz) < (size.z + zone.widthMm) / 2000
      );
    });
    if (inTheWay) joint.partIds.forEach((id) => found.add(id));
  }
  return found;
}

export type PushDirection = 'side' | 'front';

/** Speed the push would give the whole piece if it slid freely: a firm shove with one hand. */
const PUSH_SPEED_MS = 0.55;

/** The size the push and the shake are set for. */
const LARGE_MM = 520;
/** What is small is pushed more gently by hand: as fast as for a nightstand, a case of 98 mm would fly away. */
export const pushShareOf = ({ boundsMm }: Manifest): number => Math.min(1, Math.max(boundsMm.width, boundsMm.depth, boundsMm.height) / LARGE_MM);

/** What is not in the physics world: whole groups, or parts by id. */
type Excluded = { excludeGroups?: readonly Part['group'][]; excludeParts?: ReadonlySet<string> };

/**
 * Impulse (N s) of one push on the top edge: from the left, or from behind towards the front. It follows the mass of
 * the parts that are there, so that a piece without its drawer is not pushed harder than a whole one.
 */
export function computeNudgeImpulse(
  manifest: Manifest,
  direction: PushDirection,
  { excludeGroups = [], excludeParts, multiplier = 1 }: Excluded & { multiplier?: number } = {},
): Vec3 {
  const activeMassKg = manifest.parts
    .filter((part) => !excludeGroups.includes(part.group) && !excludeParts?.has(part.id))
    .reduce((sum, part) => sum + part.massKg, 0);
  const impulse = activeMassKg * PUSH_SPEED_MS * multiplier;
  return direction === 'side' ? [impulse, 0, 0] : [0, 0, impulse];
}

/** A pulse of a shake is softer than a push, and stronger with a load: the piece rocks by 3 to 10°, and never falls. */
const SHAKE_SHARE = 0.8;
const SHAKE_LOAD_SHARE = 0.7;
const SHAKE_BACK_S = 0.28;

export type Pulse = { atS: number; impulse: Vec3 };

/** Two pulses on the top edge: from the left, then from the right and from behind. */
export function shakePulses(manifest: Manifest, loadKg = 0, excluded: Excluded = {}): Pulse[] {
  const [push] = computeNudgeImpulse(manifest, 'side', excluded);
  const x = (push * SHAKE_SHARE + loadKg * PUSH_SPEED_MS * SHAKE_LOAD_SHARE) * pushShareOf(manifest);
  return [
    { atS: 0, impulse: [x, 0, 0] },
    { atS: SHAKE_BACK_S, impulse: [-x, 0, x * 0.5] },
  ];
}
