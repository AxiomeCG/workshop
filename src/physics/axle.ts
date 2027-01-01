/** The parts of a mechanism, and the axes that its joints let them go along or about. */

import type { Body, PrismaticJoint, RevoluteJoint, Vec, World } from 'box3d-wasm/standard';
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { kindOf, type SceneJoint } from '../model/sceneFile';
import { AXES, dot, NONE, placeOf, RAD, turnBetween, vec, type Motion, type Place } from './motion';

export type Part = Place & {
  id: string; body: Body; massKg: number;
  /** Nothing carries it: it answers to forces. `upright`: nothing makes it lean. */
  loose: () => boolean; upright: boolean;
  /** Its middle, and how it resists to being turned, as seen from it. Then both in the world, now. */
  center: Vector3; inertia: Matrix3; middle: Vector3; turning: Matrix3;
  /** How it goes for 1 of each free way, what the thing that carries it all adds to that, and how it goes now. */
  ways: Motion[]; carried: Motion; now: Motion;
  /** For Box3D: how many times heavier it is, how it was told to go, and how it will at the end of this part of a step if it meets nothing. */
  heavier: number; weigh: (times: number) => void; told: Motion; due: Motion;
  /** What it met in the last part of a step, and all that it takes from its joints. */
  met: Motion; takes: Motion;
};
export type Axle = {
  joint: SceneJoint; kind: 'pivot' | 'slide'; item: Part; on: Part | null;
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
  /** The most its two halves came apart, in meters. */
  apart: number;
  /** Gives the joint of Box3D a speed to keep with some effort, and a way to go until it stops. Or takes them back. */
  lend: (what?: { speed: number; most: number; room: [number, number] }) => void;
  /** The effort that took, all that its group could spare, and the share of it that it took. */
  lent: () => number; spare: number; used: number;
  /** What its motor was last told. */
  told: number; effort: number; peak: number;
  held: { value: number; most: number } | null;
};
export type Found = {
  body: Body;
  /** Without it, it never moves. `held`: something else moves it. `weigh`: makes it so many times heavier. `alone`: it goes its own way, whatever hangs on it. */
  moves?: { massKg: number; upright: boolean; held: () => boolean; weigh: (times: number) => void } | 'alone';
};

const matrixOf = (turn: Quaternion) => new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(turn));

export function createPart(id: string, body: Body, moved: NonNullable<Found['moves']>): Part {
  const { at: place, turn } = placeOf(body);
  const { massKg, upright, held, weigh: heavier } = moved === 'alone' ? { massKg: 0, upright: false, held: () => true, weigh: () => {} } : moved;
  const part: Part = {
    id, body, massKg, upright, loose: () => !held(), at: place, turn, middle: new Vector3(), turning: new Matrix3(), ways: [], carried: NONE, now: NONE, heavier: 1, weigh: heavier, told: NONE, due: NONE, met: NONE, takes: NONE,
    center: new Vector3().copy(body.getWorldCenterOfMass()).sub(place).applyQuaternion(turn.clone().invert()), inertia: moved === 'alone' ? new Matrix3().set(0, 0, 0, 0, 0, 0, 0, 0, 0) : inertiaOf(body, held()),
  };
  // Its weight is given to it here.
  if (moved !== 'alone') body.setGravityScale(0);
  weigh(part);
  return part;
}

/** Where the middle of a part is now, and how it resists to being turned there. */
export function weigh(part: Part): void {
  part.middle.copy(part.center).applyQuaternion(part.turn).add(part.at);
  const turn = matrixOf(part.turn);
  part.turning.copy(turn).multiply(part.inertia).multiply(turn.transpose());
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

  const host = () => on ?? fixed;
  const reach = () => {
    const { at: place, turn } = host();
    axle.axis.copy(main).applyQuaternion(inA.turn).applyQuaternion(turn);
    axle.point.copy(inA.at).applyQuaternion(turn).add(place);
  };
  let most = 0;
  let limited = false;
  const axle: Axle = {
    joint, kind, item, on, closes, axis, point, parts: new Set(), value: 0, speed: 0, pace: 0, lowest: 0, highest: 0, row: new Float64Array(0), answer: new Float64Array(0), eases: 0, apart: 0, spare: 0, used: 0, effort: 0, peak: 0, held: null,
    told: 'pivot' in joint ? (joint.motor?.speedDegS ?? 0) * RAD : (joint.motor?.speedMS ?? 0),
    seat() {
      reach();
      item.turn = host().turn.clone().multiply(inA.turn);
      if (turns) item.turn.multiply(new Quaternion().setFromAxisAngle(main, axle.value));
      item.turn.multiply(inB.turn.clone().invert()).normalize();
      item.at = axle.point.clone().sub(inB.at.clone().applyQuaternion(item.turn));
      if (!turns) item.at.addScaledVector(axle.axis, axle.value);
    },
    measure() {
      reach();
      const gap = inB.at.clone().applyQuaternion(item.turn).add(item.at).sub(axle.point);
      const [from, to] = [host().turn.clone().multiply(inA.turn), item.turn.clone().multiply(inB.turn)];
      if (turns) {
        const { x, y, z, w } = from.clone().invert().multiply(to);
        const angle = 2 * Math.atan2(main.x * x + main.y * y + main.z * z, w);
        axle.value = angle + 2 * Math.PI * Math.round((axle.value - angle) / (2 * Math.PI));
        return { go: gap, spin: axle.axis.clone().cross(main.clone().applyQuaternion(to)) };
      }
      axle.value = gap.dot(axle.axis);
      return { go: gap.addScaledVector(axle.axis, -axle.value), spin: turnBetween(from, to) };
    },
    lend({ speed, most: effort, room: [low, high] } = { speed: 0, most: 0, room: [-Infinity, Infinity] }) {
      if (!box3d || (effort === 0 && most === 0 && low === -Infinity && high === Infinity && !limited)) return;
      most = effort;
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
      // For a slide, Box3D tells what goes along it on the third axis of its frame.
      return 'getMotorTorque' in box3d ? box3d.getMotorTorque() : new Vector3().copy(box3d.getConstraintForce()).dot(new Vector3(0, 0, 1).applyQuaternion(inA.turn).applyQuaternion(host().turn));
    },
  };
  return axle;
}
