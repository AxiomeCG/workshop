/** The parts of a mechanism, and the axes that its joints let them go along or about. */

import type { Body, DistanceJoint, Link, PrismaticJoint, RevoluteJoint, Vec, World } from 'box3d-wasm/standard';
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { kindOf, type SceneJoint } from '../model/sceneFile';
import { at, AXES, dot, motionOf, NONE, placeOf, RAD, turnBetween, turnBy, vec, type Motion, type Place } from './motion';

export type Part = Place & {
  id: string; name: string; body: Body; massKg: number;
  /** Nothing carries it: it answers to forces. `upright`: nothing makes it lean. */
  loose: () => boolean; upright: boolean;
  /** Its middle, and how it resists to being turned, as seen from it. Then both in the world, now. */
  center: Vector3; inertia: Matrix3; middle: Vector3; turning: Matrix3;
  /** How it goes for 1 of each free way, what the thing that carries it all adds to that, and how it goes now. */
  ways: Motion[]; carried: Motion; now: Motion;
  /** For Box3D: where it was put, how many times heavier it is, how it was told to go, and how it will at the end of this part of a step if it meets nothing. */
  put: Place; heavier: number; weigh: (times: number) => void; told: Motion; due: Motion;
  /** What it met in the last part of a step, and all that it takes from its joints. */
  met: Motion; takes: Motion;
  /** It goes so far in a part of a step that Box3D has to look at its whole way, and it was stopped there once in front of something that it did not feel yet. Then whether it went on all the same. */
  fast: boolean; waits: boolean; jumps: boolean;
  /** The farthest that what it met pushed it out of the place where its joints hold it, in meters, and the most turns it made in a second next to something when that was too fast for Box3D. */
  shoved: number; whirls: number;
  /** How far what it bears is in it, in meters: in the last parts of a step, and the farthest that it was for that long. Then what it bore there, in newtons. */
  sinks: number[]; sunk: number; bearsN: number;
  seen: { place?: Place; motion?: Motion };
};
/** What the things that were met gave it, in the last part of a step and in the one before. And what it is given to hold that, when several joints of a group touch something. */
export type Bears = { bore: [number, number]; holds: number };
export type Axle = Bears & {
  joint: SceneJoint; kind: 'pivot' | 'slide'; item: Part; on: Part | null;
  /** Where what holds it was at the start. Without a part, it stays there. */
  fixed: Place;
  /** The first joint of an item is the one that it hangs on. Another one closes a loop, and Box3D does not know it. */
  closes: boolean;
  axis: Vector3; point: Vector3;
  /** All that it moves. */
  parts: Set<Part>;
  /** Since the start, in radians or meters, how fast that changes now, and how fast it did over the last part of a step. */
  value: number; speed: number; pace: number; lowest: number; highest: number;
  /** How fast it goes for 1 of each free way, how fast they get for a knock along it, and how fast it gets itself. */
  row: Float64Array; answer: Float64Array; eases: number;
  /** Sets its axis by what holds it, and its item where its value says. */
  seat: () => void;
  /** Takes its value from where its two halves are, and says how far these are apart, and how much one is turned from the other. */
  measure: () => Motion;
  /** The same of its halves in Box3D, whose joints give a little under what they bear. */
  gives: () => Motion;
  /** Where its item is on something that is there, with its halves so far apart. */
  placed: (on: Place, apart: Motion) => Place;
  /** The most its two halves came apart, in meters. */
  apart: number;
  /** Whether its halves go together in Box3D whatever that takes. Only what pushes on something needs it: what is solved one after the other slowly goes astray. */
  hold: (firm: boolean) => void;
  /** Gives the joint of Box3D a speed to keep with some effort, and a way to go until it stops. Or takes them back. */
  lend: (what?: { speed: number; most: number; room: [number, number] }) => void;
  /** Whether it has some effort to give there, the effort that took, all that its group could spare, and the share of it that it took. Then which way that helps, whether it is held at a stop that its motor would take it away from, if it had more, or is as solid as the stop that it is at, and whether others of its group touch something too. */
  lends: boolean; lent: () => number; spare: number; used: number; way: 1 | -1; rests: boolean; solid: boolean; shares: boolean;
  /** All that it holds in Box3D, in newtons: what its item met, and what hangs on that. All else is given to them by hand. */
  bears: () => Vector3;
  /** For how many parts of a step more a hit counts as just now. */
  struck: number;
  /** How fast it goes, when what holds it and its item go so. */
  along: (on: Motion, item: Motion) => number;
  /** How fast it goes in Box3D, how fast it is to go there at the end of this part of a step, how far off that it was then, and would have been without what it was lent, and whether it takes some effort: now, or a moment ago. Then whether it presses on something: without any, it is held back at once. */
  goes: () => number; due: number; off: number; pushed: number; needs: boolean; needed: number; presses: boolean;
  /** What its motor was last told. */
  told: number; effort: number; peak: number;
  /** Where it was, what its motor gave and what it was told, for a little while up to now. */
  lately: { value: number; effort: number; told: number }[];
  held: { value: number; most: number } | null;
};
export type Found = {
  name: string;
  body: Body;
  /** Without it, it never moves. `held`: something else moves it. `weigh`: makes it so many times heavier. `alone`: it goes its own way, whatever hangs on it. */
  moves?: { massKg: number; upright: boolean; held: () => boolean; weigh: (times: number) => void } | 'alone';
};

/** What keeps the two halves of a joint together gives this at most, or next to nothing: with 0, Box3D would go on with what it gave last. It holds them across from so far, and from another place once a slide went on by so much. */
const HOLDS = { on: 1e6, off: 1e-9, fromM: 100, movesM: 0.01 };

const matrixOf = (turn: Quaternion) => new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(turn));

export function createPart(id: string, { name, body }: Found, moved: NonNullable<Found['moves']>): Part {
  const { at: place, turn } = placeOf(body);
  const { massKg, upright, held, weigh: heavier } = moved === 'alone' ? { massKg: 0, upright: false, held: () => true, weigh: () => {} } : moved;
  const part: Part = {
    id, name, body, massKg, upright, fast: false, waits: false, jumps: false, shoved: 0, whirls: 0, sinks: [], sunk: 0, bearsN: 0, seen: {}, loose: () => !held(), at: place, turn, put: { at: place, turn }, middle: new Vector3(), turning: new Matrix3(), ways: [], carried: NONE, now: NONE, heavier: 1, weigh: heavier, told: NONE, due: NONE, met: NONE, takes: NONE,
    center: new Vector3().copy(body.getWorldCenterOfMass()).sub(place).applyQuaternion(turn.clone().invert()), inertia: moved === 'alone' ? new Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0) : inertiaOf(body, held()),
  };
  // Its weight is given to it here.
  if (moved !== 'alone') body.setGravityScale(0);
  weigh(part);
  return part;
}

/** Where Box3D has a part, and how fast it goes there. It is asked once, until `seen` is empty again. */
export const seenAt = (part: Part): Place => (part.seen.place ??= placeOf(part.body));
export const seenGoing = (part: Part): Motion => (part.seen.motion ??= motionOf(part.body));
export const middleOf = ({ center }: Part, { at: place, turn }: Place): Vector3 => center.clone().applyQuaternion(turn).add(place);
/** Where the middle of a part is now, and how it resists to being turned there. */
export function weigh(part: Part): void {
  part.middle = middleOf(part, part);
  const turn = matrixOf(part.turn);
  part.turning = turn.clone().multiply(part.inertia).multiply(turn.transpose());
}

/** Box3D does not tell how a body resists to being turned: a knock about each axis does. */
function inertiaOf(body: Body, carried: boolean): Matrix3 {
  // What is carried has no mass, until it is let go.
  if (carried) body.setType('dynamic');
  const still = { x: 0, y: 0, z: 0 };
  const gives = AXES.map((axis) => {
    body.setAngularVelocity(still);
    body.applyAngularImpulse(vec(axis), true);
    return body.getAngularVelocity();
  }) as [Vec, Vec, Vec];
  body.setAngularVelocity(still);
  if (carried) body.setType('kinematic');
  const turn = matrixOf(placeOf(body).turn);
  const [a, b, c] = gives;
  const inWorld = new Matrix3().set(a.x, b.x, c.x, a.y, b.y, c.y, a.z, b.z, c.z).invert();
  return turn.clone().transpose().multiply(inWorld).multiply(turn);
}

/** How far from its middle most of a part is. */
export const sizeOf = ({ massKg, inertia: { elements } }: Part): number => Math.sqrt((elements[0]! + elements[4]! + elements[8]!) / (2 * massKg));

/** The knock that makes a part go so. */
export const knock = ({ massKg, turning }: Part, { go, spin }: Motion): Motion => ({ go: go.clone().multiplyScalar(massKg), spin: spin.clone().applyMatrix3(turning) });
/** How a part goes for 1 of a joint that moves it. */
export const goes = ({ kind, axis, point }: Axle, { middle }: Part): Motion => (kind === 'pivot' ? { go: axis.clone().cross(middle.clone().sub(point)), spin: axis } : { go: axis, spin: NONE.spin });
/** What a part weighs for a joint that moves it. */
export const ofOne = (axle: Axle, part: Part): number => ((way) => dot(way, knock(part, way)))(goes(axle, part));

export function createAxle(world: World, joint: SceneJoint, { a, on, item, closes, keep }: { a: Body; on: Part | null; item: Part; closes: boolean; keep: <T extends { delete(): void }>(handle: T) => T }): Axle {
  const kind = kindOf(joint);
  const turns = kind === 'pivot';
  const b = item.body;
  const [fixed, start] = [placeOf(a), placeOf(b)];
  const axis = new Vector3(...joint.axis).applyQuaternion(start.turn).normalize();
  const point = 'pivot' in joint ? new Vector3(...(joint.atM ?? [0, 0, 0])).applyQuaternion(start.turn).add(start.at) : new Vector3().copy(b.getWorldCenterOfMass());
  // Box3D turns about the Z of its frame, and slides along the X.
  const main = turns ? AXES[2] : AXES[0];
  const frame = new Quaternion().setFromUnitVectors(main, axis);
  const frameIn = ({ at: place, turn }: Place): Place => {
    const back = turn.clone().invert();
    return { at: point.clone().sub(place).applyQuaternion(back), turn: back.clone().multiply(frame) };
  };
  const [inA, inB] = [frameIn(fixed), frameIn(start)];
  const said = ({ at: place, turn: { x, y, z, w } }: Place) => ({ position: vec(place), rotation: { x, y, z, w } });
  const frames = { localFrameA: said(inA), localFrameB: said(inB) };
  const box3d: RevoluteJoint | PrismaticJoint | null = closes
    ? null
    : keep(
        turns
          ? world.createRevoluteJoint(a, b, { ...frames, enableLimit: false, lowerAngle: 0, upperAngle: 0, enableMotor: true, motorSpeed: 0, maxMotorTorque: 0 })
          : world.createPrismaticJoint(a, b, { ...frames, enableLimit: false, lowerTranslation: 0, upperTranslation: 0, enableMotor: true, motorSpeed: 0, maxMotorForce: 0 }),
      );
  if (closes) keep(world.createFilterJoint(a, b, {}));
  const holds: ((by: number) => void)[] = [];
  /** What holds its halves together along with the joint of Box3D. */
  let along: Link[] = [];
  /** Keeps a slide on a straight line, by what holds it across. */
  let straighten = () => {};
  if (!closes) {
    // The joints of Box3D are springs, as weak as what they hold is light. So how fast the halves go where the joint does not let them can be held too, whatever that takes.
    const both = keep(world.createMotorJoint(a, b, { localFrameA: { position: vec(inA.at) }, localFrameB: { position: vec(inB.at) } }));
    holds.push((by) => (turns ? both.setMaxVelocityForce(by) : both.setMaxVelocityTorque(by)));
    // What is left is two ways across: of a point further along the axis of a pivot, that does not lean then, or of the middle of what slides. Held twice, a way would be pushed more and more from both ends.
    const point = ({ at: place, turn }: Place, alongM: number, way: Vector3, m: number) => ({ position: vec(main.clone().multiplyScalar(alongM).addScaledVector(way, m).applyQuaternion(turn).add(place)) });
    const hold = (alongM: number, by: number) => AXES.filter((one) => one !== main).map((way) => world.createDistanceJoint(a, b, { localFrameA: point(inA, alongM, way, HOLDS.fromM), localFrameB: point(inB, turns ? alongM : 0, way, 0), length: HOLDS.fromM, enableSpring: true, hertz: 0, enableMotor: true, motorSpeed: 0, maxMotorForce: by }));
    let across: DistanceJoint[] = hold(turns ? sizeOf(item) : 0, HOLDS.off);
    along = [both, ...across];
    let acrossFrom = 0;
    straighten = () => {
      // From where it is no more right across from, it would go round, be held back, and push what it touches aside.
      if (Math.abs(axle.value - acrossFrom) > HOLDS.movesM) {
        for (const one of across) one.destroy();
        for (const one of across) one.delete();
        across = hold((acrossFrom = axle.value), HOLDS.on);
        along = [both, ...across];
      }
      for (const one of across) one.setMotorSpeed((axle.speed * (axle.value - acrossFrom)) / HOLDS.fromM);
    };
    holds.push((by) => across.forEach((one) => one.setMaxMotorForce(by)));
    keep({ delete: () => across.forEach((one) => one.delete()) });
  }

  const host = () => on ?? fixed;
  const wayFrom = ({ turn }: Place) => main.clone().applyQuaternion(inA.turn).applyQuaternion(turn);
  const inWorld = (end: Place, { at: place, turn }: Place) => end.at.clone().applyQuaternion(turn).add(place);
  const reach = () => {
    axle.axis = wayFrom(host());
    axle.point = inWorld(inA, host());
  };
  /** How far along the joint two halves that are there are, and how far apart otherwise. */
  const between = (from: Place, to: Place): { value: number; apart: Motion } => {
    const way = wayFrom(from);
    const gap = inWorld(inB, to).sub(inWorld(inA, from));
    const [half, other] = [from.turn.clone().multiply(inA.turn), to.turn.clone().multiply(inB.turn)];
    if (turns) {
      const { x, y, z, w } = half.clone().invert().multiply(other);
      const angle = 2 * Math.atan2(main.x * x + main.y * y + main.z * z, w);
      return { value: angle + 2 * Math.PI * Math.round((axle.value - angle) / (2 * Math.PI)), apart: { go: gap, spin: way.cross(main.clone().applyQuaternion(other)) } };
    }
    const value = gap.dot(way);
    return { value, apart: { go: gap.addScaledVector(way, -value), spin: turnBetween(half, other) } };
  };
  /** For a slide, Box3D tells what goes along it on the third axis of its frame. */
  const alongIt = (force: Vec) => new Vector3().copy(force).dot(new Vector3(0, 0, 1).applyQuaternion(inA.turn).applyQuaternion(host().turn));
  let most = 0;
  let limited = false;
  let firm = false;
  const axle: Axle = {
    joint, kind, item, on, fixed, closes, axis, point, parts: new Set(), lately: [], value: 0, speed: 0, pace: 0, lowest: 0, highest: 0, row: new Float64Array(0), answer: new Float64Array(0), eases: 0, apart: 0, spare: 0, used: 0, way: 1, rests: false, solid: false, shares: false, struck: 0, due: 0, off: 0, pushed: 0, lends: false, needs: false, needed: 0, presses: false, bore: [0, 0], holds: 0, effort: 0, peak: 0, held: null,
    told: 'pivot' in joint ? (joint.motor?.speedDegS ?? 0) * RAD : (joint.motor?.speedMS ?? 0),
    seat() {
      reach();
      Object.assign(item, axle.placed(host(), NONE));
    },
    placed(from, { go, spin }) {
      const turn = from.turn.clone().multiply(inA.turn);
      if (turns) turn.multiply(new Quaternion().setFromAxisAngle(main, axle.value));
      turn.premultiply(turnBy(spin)).multiply(inB.turn.clone().invert()).normalize();
      const place = inWorld(inA, from).add(go).sub(inB.at.clone().applyQuaternion(turn));
      return { at: turns ? place : place.addScaledVector(wayFrom(from), axle.value), turn };
    },
    measure() {
      reach();
      const { value, apart } = between(host(), item);
      axle.value = value;
      return apart;
    },
    gives: () => between(on ? seenAt(on) : fixed, seenAt(item)).apart,
    along: (from, to) => (turns ? axle.axis.dot(to.spin) - axle.axis.dot(from.spin) : axle.axis.dot(to.go) - axle.axis.dot(on ? at(from, item.middle.clone().sub(on.middle)).go : from.go)),
    goes: () => axle.along(on ? seenGoing(on) : NONE, seenGoing(item)),
    hold(all) {
      if (all !== firm) for (const by of holds) by(all ? HOLDS.on : HOLDS.off);
      firm = all;
      if (firm && !turns) straighten();
    },
    lend({ speed, most: effort, room: [low, high] } = { speed: 0, most: 0, room: [-Infinity, Infinity] }) {
      if (!box3d || (effort === 0 && most === 0 && low === -Infinity && high === Infinity && !limited)) return;
      most = effort;
      axle.lends = effort > 0;
      if ('setMaxMotorTorque' in box3d) box3d.setMaxMotorTorque(effort);
      else box3d.setMaxMotorForce(effort);
      box3d.setMotorSpeed(speed);
      // Box3D forgets whole turns, and stops before half a one.
      const here = turns ? axle.value - 2 * Math.PI * Math.round(axle.value / (2 * Math.PI)) : axle.value;
      const [from, to] = [here + Math.max(low, -1), here + Math.min(high, 1)];
      const stops = (low > -Infinity || high < Infinity) && (!turns || (from > -3 && to < 3));
      if (stops) box3d.setLimits(from, to);
      if (stops !== limited) box3d.enableLimit((limited = stops));
    },
    lent() {
      if (!box3d || most === 0) return 0;
      return 'getMotorTorque' in box3d ? box3d.getMotorTorque() : alongIt(box3d.getConstraintForce());
    },
    bears() {
      const all = along.reduce((sum, one) => sum.add(one.getConstraintForce()), new Vector3());
      if (!box3d) return all;
      const force = box3d.getConstraintForce();
      return turns ? all.add(force) : all.addScaledVector(axle.axis, alongIt(force));
    },
  };
  return axle;
}
