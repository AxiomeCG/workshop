import { Box3, Matrix4, Plane, Vector3, type BufferGeometry } from 'three';
import type { Joint } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import { explodeOffset, floorLift } from '../model/stepAnimation';

export type SectionAxis = 'Off' | 'X' | 'Y' | 'Z';
export const SECTION_AXES: SectionAxis[] = ['Off', 'X', 'Y', 'Z'];

export type Bounds = { min: Vector3; max: Vector3 };

/** Keeps the plane just off the faces of the model, where cutting would flicker. */
const MARGIN_M = 0.0005;

export function modelBounds(geometries: Map<string, BufferGeometry>): Box3 {
  const bounds = new Box3();
  for (const geometry of geometries.values()) {
    geometry.computeBoundingBox();
    bounds.union(geometry.boundingBox!);
  }
  return bounds;
}

/** How many places of a lid on its way are looked at. */
const TURN_STEPS = 6;

/** The room a box takes from one end of a joint to the other. */
export function sweptBounds(box: Box3, { type, axis, pivotM, minM, maxM }: Joint, held?: (angle: number) => Matrix4): Box3 {
  const along = new Vector3(...axis).normalize();
  if (type === 'slider') return box.clone().union(box.clone().translate(along.multiplyScalar(maxM)));
  const pin = new Vector3(...pivotM!);
  const swept = box.clone();
  for (let i = 0; i <= TURN_STEPS; i++) {
    const angle = minM + ((maxM - minM) * i) / TURN_STEPS;
    const turn = new Matrix4().makeTranslation(pin).multiply(new Matrix4().makeRotationAxis(along, angle)).multiply(new Matrix4().makeTranslation(pin.clone().negate()));
    if (held) turn.multiply(held(angle));
    swept.union(box.clone().applyMatrix4(turn));
  }
  return swept;
}

/** Bounds of the model in the exploded view, raised above the floor as it is shown. */
export function explodedBounds(assembly: Pick<Assembly, 'manifest' | 'geometries'>, percent: number): Box3 {
  const bounds = new Box3();
  for (const part of assembly.manifest.parts) {
    const geometry = assembly.geometries.get(part.id)!;
    geometry.computeBoundingBox();
    bounds.union(geometry.boundingBox!.clone().translate(new Vector3(...explodeOffset(part.explodeOffsetM, percent))));
  }
  return bounds.translate(new Vector3(0, floorLift([bounds.min.y]), 0));
}

/** A clipping plane that removes what is beyond `percent` of the model on an axis; null when it is off. */
export function sectionPlane(axis: SectionAxis, percent: number, { min, max }: Bounds): Plane | null {
  if (axis === 'Off') return null;
  const key = axis.toLowerCase() as 'x' | 'y' | 'z';
  const from = min[key] - MARGIN_M;
  const to = max[key] + MARGIN_M;
  const normal = new Vector3();
  normal[key] = -1;
  return new Plane(normal, from + ((to - from) * percent) / 100);
}

/** The nearest part under the pointer that the section did not remove; `hits` are sorted by distance. */
export function firstVisiblePart(hits: { partId: string; point: Vector3 }[], plane: Plane | null): string | null {
  const hit = hits.find(({ point }) => !plane || plane.distanceToPoint(point) >= -1e-6);
  return hit?.partId ?? null;
}
