/** Takes a drawer, a door or a lid by hand: from where the pointer goes to how far the joint opens. Nothing is drawn here. */

import { Plane, Vector3, type Ray } from 'three';
import type { Joint } from '../model/assemblySchema';

/** Below this, a press is a click. */
export const DRAG_PX = 5;
/** Let go in this first share of its travel, a joint closes by itself. */
export const SNAP_SHARE = 0.08;
/** So near its axis, a point says nothing about the angle. */
const NEAR_AXIS_M = 0.004;
const TURN = Math.PI * 2;

/** From one direction to another about an axis, as a right hand closes around it, from −π to π. */
export const signedAngle = (from: Vector3, to: Vector3, axis: Vector3): number => Math.atan2(from.clone().cross(to).dot(axis), from.dot(to));

export const snapClosed = ({ minM, maxM }: Joint, value: number): number => (value - minM < (maxM - minM) * SNAP_SHARE ? minM : value);

export type JointDrag = {
  /** Where the joint is wanted now; null as long as it may still be a click. The ray is in the frame of the model. */
  move: (x: number, y: number, ray: Ray) => number | null;
  dragging: () => boolean;
  release: () => { kind: 'tap' } | { kind: 'drag'; value: number; closed: boolean };
};

/** The plane along the axis of a slide, through what was taken, that faces the eye the most. */
function slidePlane(axis: Vector3, point: Vector3, { direction }: Ray): Plane {
  const normal = direction.clone().addScaledVector(axis, -direction.dot(axis));
  // Seen right along the axis, every plane is as good as another.
  if (normal.lengthSq() < 1e-6) normal.set(Math.abs(axis.y) > 0.9 ? 1 : 0, Math.abs(axis.y) > 0.9 ? 0 : 1, 0);
  return new Plane().setFromNormalAndCoplanarPoint(normal.normalize(), point);
}

type Start = { /** Where the joint is. */ value: number; /** What was taken, and the ray that took it, in the frame of the model. */ point: Vector3; ray: Ray; x: number; y: number };

export function startJointDrag(joint: Joint, { value: from, point, ray, x: startX, y: startY }: Start): JointDrag {
  const axis = new Vector3(...joint.axis).normalize();
  const within = (value: number) => Math.min(joint.maxM, Math.max(joint.minM, value));
  const hit = new Vector3();
  let dragged = false;
  let value = from;

  let valueAt: (at: Ray) => number | null;
  if (joint.type === 'slider') {
    const plane = slidePlane(axis, point, ray);
    valueAt = (at) => (at.intersectPlane(plane, hit) ? from + hit.sub(point).dot(axis) : null);
  } else {
    // Across the axis, at the height of the hand: a plane through another height would slip under the pointer.
    const plane = new Plane().setFromNormalAndCoplanarPoint(axis, point);
    const pin = plane.projectPoint(new Vector3(...joint.pivotM!), new Vector3());
    const arm = point.clone().sub(pin);
    /** Since the start, over more than half a turn too. */
    let turned = 0;
    valueAt = (at) => {
      if (!at.intersectPlane(plane, hit) || hit.sub(pin).length() < NEAR_AXIS_M || arm.length() < NEAR_AXIS_M) return null;
      const angle = signedAngle(arm, hit, axis);
      turned = angle + TURN * Math.round((turned - angle) / TURN);
      return from + turned;
    };
  }

  return {
    move(x, y, at) {
      dragged ||= Math.hypot(x - startX, y - startY) >= DRAG_PX;
      if (!dragged) return null;
      const wanted = valueAt(at);
      if (wanted !== null) value = within(wanted);
      return value;
    },
    dragging: () => dragged,
    release() {
      if (!dragged) return { kind: 'tap' };
      const end = snapClosed(joint, value);
      return { kind: 'drag', value: end, closed: end === joint.minM };
    },
  };
}
