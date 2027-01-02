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
/** How far a line is from another one is right to this. */
const OFF_M = 1e-6;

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
  /** Why it ends before its point left the surface, when its author did not ask for that: a sentence, or null. */
  cutShort(): string | null;
  /** How far the line is from the wanted ones, and they from it, at most; null without a line. */
  offM(): number | null;
  /** The nearest that the point has been to the surface; Infinity as long as it was farther than one looks. */
  nearestM(): number;
};

const at3 = ({ x, y, z }: Vec) => new Vector3(x, y, z);
/** `place`: where it is seen, and where its points are counted from. Its body goes along, but for what its joints give. */
type Seen = { body: Body; place: () => Pose };

export function createInk(trace: SceneTrace, by: Seen, on: Seen, surface: readonly Shape[]): Ink {
  const { atM = [0, 0, 0], mostM = LENGTH_M, wanted = [] } = trace;
  /** A point of the world, as seen from a body. */
  const seenFrom = ({ body }: Seen, point: Vec) => at3(point).sub(at3(body.getPosition())).applyQuaternion(new Quaternion().copy(body.getRotation() as Quaternion).invert());
  const middle = seenFrom(by, by.body.getWorldCenterOfMass());
  /** The body of the floor has its middle under it. */
  const origin = seenFrom(on, on.place().position);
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
  /** Its point went on when it was full. */
  let wentOn = false;
  /** How far off it is, as long as nothing was drawn since. */
  let off: number | null = null;
  /** As far on the way from one point to the next as there is length left. */
  const asFar = (start: Vector3, end: Vector3): Vector3 => {
    const [far, left] = [start.distanceTo(end), mostM - sureM];
    if (far <= left) return end;
    wentOn = true;
    return start.clone().lerp(end, left / far);
  };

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
    const home = origin.clone().applyQuaternion(turn).add(at3(on.body.getPosition()));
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
    cutShort() {
      if (!wentOn) return null;
      if (points.length >= MOST_POINTS) return `the line had its ${MOST_POINTS.toLocaleString('en')} points, and nothing that its point did later is in it`;
      return trace.mostM === undefined ? `a line ends after ${LENGTH_M} m unless it has its \`mostM\`, and nothing that its point did later is in it` : null;
    },
    draw() {
      off = null;
      const end = () => {
        sureM += live();
        drawing = false;
      };
      if (wentOn) return drawing ? end() : undefined;
      const found = touched();
      if (!found) return drawing ? end() : undefined;
      const { at, out } = found;
      if (full()) return void (wentOn = at.distanceTo(points.at(-1)!.at) >= STAYS_M);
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
        points[points.length - 1] = { at: asFar(anchor.at, at), out, starts: false };
      } else {
        sureM += live();
        between = [];
        points.push({ at: asFar(last.at, at), out, starts: false });
      }
      between.push(at);
    },
    offM() {
      if (points.length === 0 || wanted.length === 0 || off !== null) return off;
      const [drawn, asked] = [lines(), wanted.map((line) => line.map((point: Vec3) => new Vector3(...point)))];
      return (off = Math.max(farthest(drawn, asked), farthest(asked, drawn)));
    },
  };
}

/** How far some lines go from others at most. */
export function farthest(from: readonly (readonly Vector3[])[], to: readonly (readonly Vector3[])[]): number {
  const all = to.flatMap((line) => (line.length === 1 ? [new Line3(line[0], line[0])] : line.slice(1).map((end, i) => new Line3(line[i], end))));
  const near = new Vector3();
  let most = 0;
  /** How far a place is from each of some pieces. The nearest one counts. */
  const look = (at: Vector3, pieces: readonly Line3[]): number[] => {
    const offs = pieces.map((piece) => piece.closestPointToPoint(at, true, near).distanceTo(at));
    most = Math.max(most, offs.reduce((least, one) => Math.min(least, one), Infinity));
    return offs;
  };
  /**
   * Going straight, one is never farther from a straight piece than at one of the two ends of the way: one looks in between only where that
   * leaves room for more. And a piece that is farther than this room from one end, by more than the way is long, is nowhere the nearest.
   */
  const between = (a: Vector3, b: Vector3, offA: number[], offB: number[], pieces: readonly Line3[]) => {
    const ends = offA.map((one, i) => Math.max(one, offB[i]!));
    const room = ends.reduce((least, one) => Math.min(least, one), Infinity);
    const wayM = a.distanceTo(b);
    if (room <= most + OFF_M || wayM < OFF_M) return;
    const kept = ends.flatMap((one, i) => (one - wayM <= room ? [i] : []));
    const middle = a.clone().lerp(b, 0.5);
    const some = kept.map((i) => pieces[i]!);
    const off = look(middle, some);
    between(a, middle, kept.map((i) => offA[i]!), off, some);
    between(middle, b, off, kept.map((i) => offB[i]!), some);
  };
  for (const line of from) {
    let before = look(line[0]!, all);
    for (const [i, at] of line.slice(1).entries()) {
      const now = look(at, all);
      between(line[i]!, at, before, now, all);
      before = now;
    }
  }
  return most;
}
