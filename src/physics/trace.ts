/** The lines that things leave where they touch. Where a line goes comes from the physics; the line itself is only drawn: it takes no ink and holds nothing back. */

import type { Body, Shape, Vec } from 'box3d-wasm/standard';
import { Line3, Quaternion, Vector3 } from 'three';
import type { Vec3 } from '../model/assemblySchema';
import type { SceneTrace } from '../model/sceneFile';
import type { Pose } from './box3dWorld';

/** So near to a surface, a point touches it: two things at rest on each other in Box3D are up to some tenths of a millimeter apart. */
export const TOUCHES_M = 5e-4;
/** How far around the point one looks for the surface: behind it too, should it have sunk in. */
export const LOOKS_M = 0.004;
/** A line goes straight on as long as none of its points is farther from it. */
const STRAIGHT_M = 5e-5;
const STAYS_M = 2e-5;
/** Of a line: bounded, whatever a scene does. */
export const MOST_POINTS = 6000;
const MOST_BETWEEN = 200;
const LENGTH_M = 10;

/** A point of a line, from the origin of what it is on, with the way out of the surface there. `starts`: nothing leads to it. */
export type InkPoint = { at: Vector3; out: Vector3; starts: boolean };
export type Ink = {
  /** Before the next part of a step: whether it touches now, and then how far the line goes. */
  draw(): void;
  /** They only grow, but for the last one, which goes on. */
  points: readonly InkPoint[];
  lengthM(): number;
  /** It had its length. */
  full(): boolean;
  /** How far the line is from the wanted ones, and they from it, at most; null without a line. */
  offM(): number | null;
  /** The nearest that the point has been to the surface; Infinity as long as it was farther than one looks. */
  nearestM(): number;
};

const at3 = ({ x, y, z }: Vec) => new Vector3(x, y, z);
/** `place`: where it is seen. Its body is there too, but for what its joints give. */
type Seen = { body: Body; place: () => Pose };

export function createInk({ atM = [0, 0, 0], mostM = LENGTH_M, wanted = [] }: SceneTrace, by: Seen, on: Seen, surface: readonly Shape[]): Ink {
  const middle = at3(by.body.getWorldCenterOfMass()).sub(at3(by.body.getPosition())).applyQuaternion(new Quaternion().copy(by.body.getRotation() as Quaternion).invert());
  const points: InkPoint[] = [];
  /** The length up to the last point but one, which stays. */
  let sureM = 0;
  /** Where it went since that one. */
  let between: Vector3[] = [];
  let drawing = false;
  let nearestM = Infinity;
  const live = () => (drawing ? points.at(-1)!.at.distanceTo(points.at(-2)!.at) : 0);
  const lengthM = () => sureM + live();
  const full = () => lengthM() >= mostM - 1e-9 || points.length >= MOST_POINTS;

  /** The place of the surface that the point touches, from the origin of what it is on. */
  const touched = (): { at: Vector3; out: Vector3 } | null => {
    const [pen, paper] = [by.place(), on.place()];
    const back = new Quaternion().copy(paper.rotation as Quaternion).invert();
    const fromPaper = (point: Vector3) => point.applyQuaternion(pen.rotation as Quaternion).add(at3(pen.position)).sub(at3(paper.position)).applyQuaternion(back);
    const tip = fromPaper(new Vector3(...atM));
    // From the middle of the thing and out through its point: the way a pen goes to its paper.
    const way = tip.clone().sub(fromPaper(middle.clone()));
    if (way.lengthSq() < 1e-12) way.set(0, -1, 0).applyQuaternion(back);
    way.normalize();
    const turn = on.body.getRotation() as Quaternion;
    const home = at3(on.body.getPosition());
    const from = tip.clone().addScaledVector(way, -LOOKS_M).applyQuaternion(turn).add(home);
    const reach = way.clone().multiplyScalar(2 * LOOKS_M).applyQuaternion(turn);
    const away = new Quaternion().copy(turn).invert();
    for (const shape of surface) {
      const hit = shape.rayCast({ x: from.x, y: from.y, z: from.z }, { x: reach.x, y: reach.y, z: reach.z });
      if (!hit.hit || hit.fraction <= 0) continue;
      const out = at3(hit.normal).applyQuaternion(away);
      const gapM = tip.clone().sub(at3(hit.point).sub(home).applyQuaternion(away)).dot(out);
      nearestM = Math.min(nearestM, Math.max(0, gapM));
      if (gapM <= TOUCHES_M) return { at: tip.addScaledVector(out, -gapM), out };
    }
    return null;
  };

  const lines = (): Vector3[][] => {
    const result: Vector3[][] = [];
    for (const { at, starts } of points) (starts ? result[result.push([]) - 1]! : result.at(-1)!).push(at);
    return result;
  };

  return {
    points, lengthM, full, nearestM: () => nearestM,
    draw() {
      const end = () => {
        sureM += live();
        drawing = false;
      };
      if (full()) return drawing ? end() : undefined;
      const found = touched();
      if (!found) return drawing ? end() : undefined;
      const { at, out } = found;
      if (!drawing) {
        drawing = true;
        between = [];
        points.push({ at, out, starts: true }, { at: at.clone(), out, starts: false });
        return;
      }
      const [anchor, last] = [points.at(-2)!, points.at(-1)!];
      if (at.distanceTo(last.at) < STAYS_M) return;
      const straight = new Line3(anchor.at, at);
      if (between.length < MOST_BETWEEN && between.every((one) => straight.closestPointToPoint(one, true, new Vector3()).distanceTo(one) < STRAIGHT_M)) {
        points[points.length - 1] = { at, out, starts: false };
      } else {
        sureM += live();
        between = [];
        points.push({ at, out, starts: false });
      }
      between.push(at);
    },
    offM() {
      if (points.length === 0 || wanted.length === 0) return null;
      const [drawn, asked] = [lines(), wanted.map((line) => line.map((point: Vec3) => new Vector3(...point)))];
      return Math.max(farthest(drawn, asked), farthest(asked, drawn));
    },
  };
}

/** How far some lines go from others at most. */
function farthest(from: Vector3[][], to: Vector3[][]): number {
  const pieces = to.flatMap((line) => (line.length === 1 ? [new Line3(line[0], line[0])] : line.slice(1).map((end, i) => new Line3(line[i], end))));
  const lengthM = from.reduce((sum, line) => line.reduce((all, point, i) => all + (i > 0 ? point.distanceTo(line[i - 1]!) : 0), sum), 0);
  const everyM = Math.max(5e-4, lengthM / 2000);
  const near = new Vector3();
  const offAt = (point: Vector3) => pieces.reduce((least, piece) => Math.min(least, piece.closestPointToPoint(point, true, near).distanceTo(point)), Infinity);
  let most = 0;
  for (const line of from) {
    line.forEach((point, i) => {
      const before = line[i - 1] ?? point;
      const count = Math.max(1, Math.ceil(point.distanceTo(before) / everyM));
      for (let k = 1; k <= count; k++) most = Math.max(most, offAt(before.clone().lerp(point, k / count)));
    });
  }
  return most;
}
