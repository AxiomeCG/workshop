import { Vector3, type Box3 } from 'three';
import type { TryActor } from '../model/assemblySchema';

export type CameraPose = { position: Vector3; target: Vector3 };

/** Where the camera looks from at first: the front right, a little from above. */
export const VIEW_DIRECTION = new Vector3(0.72, 0.42, 1).normalize();
/** The front left: there is the thumb of a right hand that comes from the front. From the other side, the hand hides what it holds. */
const THUMB_DIRECTION = VIEW_DIRECTION.clone().setX(-VIEW_DIRECTION.x);

/** Where to look at an actor from; undefined is the usual view, around the whole of the model. */
export const viewOfActor = (actor: TryActor | null | undefined, small: boolean): Vector3 | undefined =>
  actor?.clip === 'SidePinch' ? THUMB_DIRECTION : actor && small ? VIEW_DIRECTION : undefined;

/** How far the camera may drift before the view counts as changed, as a share of the size of the model. */
const TOLERANCE = 0.02;

export const isAway = (now: CameraPose, home: CameraPose, radius: number): boolean =>
  Math.max(now.position.distanceTo(home.position), now.target.distanceTo(home.target)) > radius * TOLERANCE;

/** How far to stand from the middle of a box, looking along `direction`, to have all its corners in the picture. */
export function distanceToFit(box: Box3, direction: Vector3, halfHeight: number, halfWidth: number): number {
  const center = box.getCenter(new Vector3());
  const right = new Vector3(0, 1, 0).cross(direction).normalize();
  const up = direction.clone().cross(right);
  let distance = 0;
  for (let i = 0; i < 8; i++) {
    const corner = new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(center);
    const nearer = corner.dot(direction);
    distance = Math.max(
      distance,
      nearer + Math.abs(corner.dot(right)) / Math.tan(halfWidth),
      nearer + Math.abs(corner.dot(up)) / Math.tan(halfHeight),
    );
  }
  return distance;
}

type Controls = { object: { position: Vector3 }; target: Vector3; enableDamping: boolean; update: () => unknown };

/** Puts the camera in its place, and stops the turn a drag left behind: it would carry the camera away again. */
export function goHome(controls: Controls, home: CameraPose): void {
  const damped = controls.enableDamping;
  // Without damping, an update spends the whole turn that was left.
  controls.enableDamping = false;
  controls.update();
  controls.object.position.copy(home.position);
  controls.target.copy(home.target);
  controls.update();
  controls.enableDamping = damped;
}

type Limited = { minDistance: number; maxDistance: number; maxPolarAngle: number; getPolarAngle: () => number; object: { position: Vector3 }; target: Vector3 };
export type Limits = { nearestM: number; farthestM: number; /** From straight above, in radians. */ lowest: number };

/** On the way between two shots, each with limits of its own, there are none: they would hold the camera back, as if the user had. */
export function freeCamera(controls: Limited): void {
  Object.assign(controls, { minDistance: 0, maxDistance: Infinity, maxPolarAngle: Math.PI });
}

/** What the user may do from here. Where the camera is now is always allowed. */
export function limitCamera(controls: Limited, { nearestM, farthestM, lowest }: Limits): void {
  const distance = controls.object.position.distanceTo(controls.target);
  controls.minDistance = Math.min(nearestM, distance * 0.99);
  controls.maxDistance = Math.max(farthestM, distance * 1.01);
  controls.maxPolarAngle = Math.max(lowest, controls.getPolarAngle() + 0.01);
}
