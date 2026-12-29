/** How a piece is held on the bench while a tool works on one of its faces. */

import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import type { Operation, Part, Vec3 } from '../model/assemblySchema';
import { sideAxes, type OperationGroup } from '../model/buildTimeline';
import { BENCH_TOP_M } from './benchLayout';

const UP = new Vector3(0, 1, 0);

export type SetUp = {
  /** Turns the part from its assembled place; the face to work on then looks up. */
  turn: Quaternion;
  /** Where the middle of the part is. */
  center: Vector3;
  size: Vector3;
};

type OnPart = Extract<Operation, { partId: string }>;
/** A thin board under what is drilled: the bench stays whole, and the far side of the hole clean. */
export const SCRAP_M = 0.012;
export const isBored = (operation: object): boolean => 'depthMm' in operation;
export const partOf = (group: OperationGroup): string | null => {
  const first = group[0];
  return first && 'partId' in first ? first.partId : null;
};

/** The face an operation works on. The sander takes the largest one, from above when it lies flat. */
export function faceOf(operation: OnPart | { normal: Vec3 }, part: Part): Vector3 {
  if ('normal' in operation) return new Vector3(...operation.normal);
  return new Vector3().setComponent(sideAxes(part).thin, 1);
}

export function setUpFor(operation: OnPart | { normal: Vec3 }, part: Part): SetUp {
  const turn = new Quaternion().setFromUnitVectors(faceOf(operation, part).normalize(), UP);
  const size = new Vector3(part.dimensionsMm.x, part.dimensionsMm.y, part.dimensionsMm.z).multiplyScalar(0.001);
  // Longest side across the view.
  const lying = size.clone().applyQuaternion(turn);
  if (Math.abs(lying.z) > Math.abs(lying.x) * 1.05) turn.premultiply(new Quaternion().setFromAxisAngle(UP, Math.PI / 2));
  const turned = turnedSize(size, turn);
  // What is drilled lies on a scrap board.
  const under = isBored(operation) ? SCRAP_M : 0;
  return { turn, size: turned, center: new Vector3(0, BENCH_TOP_M + under + turned.y / 2, 0) };
}

const turnedSize = (size: Vector3, turn: Quaternion): Vector3 =>
  new Box3(size.clone().multiplyScalar(-0.5), size.clone().multiplyScalar(0.5))
    .applyMatrix4(new Matrix4().makeRotationFromQuaternion(turn))
    .getSize(new Vector3());

/** Turns a tool onto a face: its +Y along the normal, and its grip where a hand has room. */
export function toolTurn(normal: Vector3): Quaternion {
  const up = normal.clone().normalize();
  // Sideways when it works from above, to the front on the sides of the model, down on its front and back.
  const grip = Math.abs(up.y) > 0.7 ? new Vector3(-1, 0, 0) : Math.abs(up.x) > 0.7 ? new Vector3(0, 0, 1) : new Vector3(0, -1, 0);
  const x = grip.addScaledVector(up, -grip.dot(up)).normalize().negate();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, up, new Vector3().crossVectors(x, up)));
}

/** A point of the part, once it is on the bench. */
export const onBench = ({ turn, center }: SetUp, atLocalM: Vec3): Vector3 => new Vector3(...atLocalM).applyQuaternion(turn).add(center);

/** The piece and the tool above it. */
export function setUpBounds({ center, size }: SetUp): Box3 {
  const half = size.clone().multiplyScalar(0.5);
  const box = new Box3(center.clone().sub(half), center.clone().add(half));
  // The height of a drill with its bit.
  box.max.y += 0.26;
  return box.expandByVector(new Vector3(0.04, 0, 0.04));
}

/** Close enough to see the pencil, the chips or the slot of a cam: around the places where a tool acts, and the end of the tool. */
export function closeUpOf(points: Vector3[]): Box3 {
  const box = new Box3().setFromPoints(points).expandByVector(new Vector3(0.06, 0.02, 0.05));
  box.max.y += 0.1;
  return box;
}

/** Where the two clamps go: on opposite sides, over the place where all the parts are in front of each other. */
export function clampPlaces(parts: Part[], spanMm: number, reachM: number): { from: Vector3; along: Vector3; out: Vector3 }[] {
  const boxes = parts.map(({ assembledCenterM, dimensionsMm: { x, y, z } }) =>
    new Box3().setFromCenterAndSize(new Vector3(...assembledCenterM), new Vector3(x, y, z).multiplyScalar(0.001)),
  );
  const around = boxes.reduce((all, box) => all.union(box), new Box3());
  const shared = boxes.reduce((all, box) => all.intersect(box), new Box3(new Vector3(-99, -99, -99), new Vector3(99, 99, 99)));
  const size = around.getSize(new Vector3()).toArray();
  const span = size.reduce((best, value, i) => (Math.abs(value * 1000 - spanMm) < Math.abs(size[best]! * 1000 - spanMm) ? i : best), 0);
  const middle = (i: number) => {
    // Parts that do not overlap on this axis are held in the middle of them all.
    const box = shared.min.getComponent(i) <= shared.max.getComponent(i) ? shared : around;
    return (box.min.getComponent(i) + box.max.getComponent(i)) / 2;
  };
  const room = (i: number) => Math.min(...boxes.map((box) => box.max.getComponent(i) - box.min.getComponent(i)));
  const spread = [0, 1, 2].filter((i) => i !== span).sort((a, b) => room(b) - room(a))[0]!;
  // The bar stays 30 mm clear of the wood.
  const pad = reachM - 0.03;
  return [1, -1].map((side) => {
    const from = new Vector3();
    [0, 1, 2].forEach((i) => from.setComponent(i, middle(i)));
    from.setComponent(span, around.min.getComponent(span));
    from.setComponent(spread, side > 0 ? around.max.getComponent(spread) - pad : around.min.getComponent(spread) + pad);
    return { from, along: new Vector3().setComponent(span, 1), out: new Vector3().setComponent(spread, side) };
  });
}
