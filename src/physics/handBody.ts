/**
 * A hand made of bodies in Box3D: a capsule for each phalanx, joints with stops, and motors of limited force. What moves it
 * are always targets: a finger stops because it touches, and the arm gives way to what is heavier.
 */

import type { Body, MotorJoint, RevoluteJoint, Shape, Vec, World } from 'box3d-wasm/standard';
import { Quaternion, Vector3 } from 'three';
import type { Vec3 } from '../model/assemblySchema';
import type { Pose } from './box3dWorld';
import { OPPOSE, OPPOSE_LIMITS_DEG, PALM, PALM_HULLS, PHALANGES, type Phalanx } from './handShape';

const RADIANS = Math.PI / 180;
const MM = 1e-3;

/** Who meets whom, as bits. Without a hand in the world, nothing has a filter. */
const [THING, FINGER, THUMB, FELT] = [1, 2, 4, 8];
export const TOUCH = {
  /** What the hand feels as it is: a floor, a wall, a ball, a box. */
  solid: { categoryBits: THING, maskBits: THING | FINGER | THUMB },
  /** The one hull of a part, for all but the hand. */
  hull: { categoryBits: THING, maskBits: THING },
  /** The pieces of the same part, for the hand alone. */
  felt: { categoryBits: FELT, maskBits: FINGER | THUMB },
};
/** The fingers go past each other and past the palm; the tip of the thumb stops on them. */
const FINGER_TOUCH = { categoryBits: FINGER, maskBits: THING | FELT | THUMB };
const PALM_TOUCH = { categoryBits: FINGER, maskBits: THING | FELT };
const THUMB_TOUCH = { categoryBits: THUMB, maskBits: THING | FELT | FINGER };
const NOTHING = { categoryBits: 0, maskBits: 0 };

/** The contacts of a world with a hand are as stiff as Box3D lets them be with this many sub-steps: with the usual ones, a finger sinks in by some millimeters. */
export const HAND_WORLD = { contactHertz: 1000, subSteps: 16 };
/** Box3D looks for contacts once a step, up to 2 cm ahead: what goes farther than this in one would be in the hand before it is felt. The step is then cut in some. */
const FEELS = { withinM: 0.008, most: 8 };
export const cutsFor = (speedMS: number, seconds: number): number => Math.min(FEELS.most, Math.max(1, Math.ceil((speedMS * seconds) / FEELS.withinM)));

/** Heavier than flesh: a phalanx of some grams cannot hold on to anything in Box3D. */
const DENSITY = 4400;
const PALM_DENSITY = 2200;
const FRICTION = 0.8;
/** How fast a finger bends, in radians per second, and how much faster than it really goes it is asked to. A motor that keeps asking for all its speed wins against a contact, and goes through. */
const BENDS = { most: 5, more: 0.3, perRadian: 12 };
/** The spring that holds the wrist to where it is wanted. */
const WRIST = { hertz: 14, dampingRatio: 1 };
/** From the joint of each phalanx to the tip of its finger: a force there is a torque here. */
const LEVERS_M: Record<string, number> = { 1: 0.085, 2: 0.05, 3: 0.022 };

/**
 * Box3D uses a contact again while two shapes are near where they were: a finger that goes by a handle would stop against
 * nothing. And a hand that starts slowly would be put to sleep.
 */
const AWARE = { enableContactRecycling: false, enableSleep: false };

export type Side = 'right' | 'left';
export type HandBody = {
  /** Where the wrist is wanted at the end of the next step. */
  aim(pose: Pose, seconds: number): void;
  /** The most the arm pushes with, in newtons, and turns with, in newton meters. */
  setArm(mostN: number, mostNm: number): void;
  /** Where a joint is wanted, in degrees, and the most its finger presses with, in newtons at its tip. */
  bend(joint: string, deg: number, mostN: number): void;
  /** Before each step: tells the motors. */
  drive(): void;
  angleDeg(joint: string): number;
  /** What the arm pulls the hand with, in newtons. */
  strainN(): Vec;
  pose(bone: string): Pose;
  /** With `told`: after each step, whether it has met something, since it was made. */
  listen(): void;
  isTouching(): boolean;
  bones: readonly string[];
  massKg: number;
  setAwake(awake: boolean): void;
  /** Gives its handles back. The world goes first, or `destroy` was called. */
  free(): void;
  destroy(): void;
};

const plain = ({ x, y, z }: Vector3): Vec => ({ x, y, z });
const turn = ({ x, y, z, w }: Quaternion) => ({ x, y, z, w });

/** From the table of the right hand, in millimeters, to a hand of this size, in meters. A turn about an axis is the other way round in a mirror. */
export const inHand = (side: Side, scale: number) => {
  const mirror = side === 'left' ? -1 : 1;
  return {
    point: ([x, y, z]: Vec3) => new Vector3(x * mirror, y, z).multiplyScalar(MM * scale),
    axis: ([x, y, z]: Vec3) => new Vector3(x, y * mirror, z * mirror).normalize(),
  };
};

/** `bent` is how its joints start, in degrees: straight without it. */
export function createHandBody(world: World, wrist: Pose, { side, scale }: { side: Side; scale: number }, bent: ReadonlyMap<string, number> = new Map(), told = false): HandBody {
  const { point, axis } = inHand(side, scale);
  const at = new Vector3().copy(wrist.position);
  const rotation = new Quaternion(wrist.rotation.x, wrist.rotation.y, wrist.rotation.z, wrist.rotation.w);
  const bodies = new Map<string, Body>();
  const extra: Body[] = [];
  /** Of its shapes, to know its contacts from the others. */
  const tags = new Set<number>();
  const keep = (shape: Shape) => {
    if (told) tags.add(shape.getUserData());
    shape.delete();
  };
  type Bend = { joint: RevoluteJoint; wanted: number; mostNm: number; leverM: number; last: number };
  const bends = new Map<string, Bend>();
  type Start = { at: Vector3; turn: Quaternion };
  const starts = new Map<string, Start>([[PALM, { at, turn: rotation }]]);
  const make = ({ at: from, turn: way }: Start): Body => world.createBody({ type: 'dynamic', position: plain(from), rotation: turn(way), gravityScale: 0, angularDamping: 1, isBullet: true, ...AWARE });
  const bentBy = (name: string, about: Vector3, way: Quaternion) => way.clone().multiply(new Quaternion().setFromAxisAngle(about, (bent.get(name) ?? 0) * RADIANS));

  const hinge = (name: string, base: Body, body: Body, from: Vector3, about: Vector3, [least, most]: [number, number], leverM: number) => {
    const frame = turn(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), about));
    const joint = world.createRevoluteJoint(base, body, {
      localFrameA: { position: plain(from), rotation: frame }, localFrameB: { position: { x: 0, y: 0, z: 0 }, rotation: frame },
      enableLimit: true, lowerAngle: least * RADIANS, upperAngle: most * RADIANS, enableMotor: true, motorSpeed: 0, maxMotorTorque: 0,
    });
    bends.set(name, { joint, wanted: 0, mostNm: 0, leverM, last: (bent.get(name) ?? 0) * RADIANS });
  };

  const palm = make(starts.get(PALM)!);
  bodies.set(PALM, palm);
  for (const corners of PALM_HULLS) keep(palm.createHull({ enableContactEvents: told, density: PALM_DENSITY, friction: FRICTION, filter: PALM_TOUCH, points: corners.map((corner) => plain(point(corner))) }));

  const addPhalanx = ({ name, parent, at: joint, axis: about, limitsDeg, from, to, radius }: Phalanx) => {
    const base = PHALANGES.find((one) => one.name === parent)?.at ?? [0, 0, 0];
    let [on, start] = [bodies.get(parent)!, point([joint[0] - base[0], joint[1] - base[1], joint[2] - base[2]])];
    const before = starts.get(parent)!;
    const here = start.clone().applyQuaternion(before.turn).add(before.at);
    const swings = axis([0, 0, -1]);
    const swung = name === 'Thumb1' ? bentBy(OPPOSE, swings, before.turn) : before.turn;
    const own = { at: here, turn: bentBy(name, axis(about), swung) };
    starts.set(name, own);
    const body = make(own);
    bodies.set(name, body);
    const thumb = name.startsWith('Thumb');
    keep(body.createCapsule({ enableContactEvents: told, density: DENSITY, friction: FRICTION, filter: thumb ? (name === 'Thumb1' ? PALM_TOUCH : THUMB_TOUCH) : FINGER_TOUCH, center1: plain(point(from)), center2: plain(point(to)), radius: radius * MM * scale }));
    const leverM = LEVERS_M[name.at(-1)!]! * scale;
    if (name === 'Thumb1') {
      // It turns two ways: a body that nothing touches is between both.
      const between = make({ at: here, turn: swung });
      extra.push(between);
      between.createSphere({ radius: 0.008 * scale, density: DENSITY, filter: NOTHING }).delete();
      hinge(OPPOSE, on, between, start, swings, OPPOSE_LIMITS_DEG, leverM);
      [on, start] = [between, new Vector3()];
    }
    hinge(name, on, body, start, axis(about), limitsDeg, leverM);
  };
  PHALANGES.forEach(addPhalanx);

  const arm = world.createBody({ type: 'kinematic', position: wrist.position, rotation: wrist.rotation });
  extra.push(arm);
  const pull: MotorJoint = world.createMotorJoint(arm, palm, {
    linearHertz: WRIST.hertz, linearDampingRatio: WRIST.dampingRatio, maxSpringForce: 0,
    angularHertz: WRIST.hertz, angularDampingRatio: WRIST.dampingRatio, maxSpringTorque: 0,
  });

  const all = [...bodies.values(), ...extra];
  let met = false;
  const free = () => {
    for (const { joint } of bends.values()) joint.delete();
    pull.delete();
    for (const body of all) body.delete();
  };
  return {
    aim: ({ position, rotation: way }, seconds) => arm.setTargetTransform({ position, rotation: way }, seconds, true),
    setArm(mostN, mostNm) {
      pull.setMaxSpringForce(mostN);
      pull.setMaxSpringTorque(mostNm);
    },
    bend(name, deg, mostN) {
      const one = bends.get(name)!;
      one.wanted = deg * RADIANS;
      one.mostNm = mostN * one.leverM;
    },
    drive() {
      for (const one of bends.values()) {
        const now = one.joint.getAngle();
        const left = one.wanted - now;
        const really = Math.abs(now - one.last) * 60;
        one.last = now;
        one.joint.setMotorSpeed(Math.sign(left) * Math.min(BENDS.most, really + BENDS.more, Math.abs(left) * BENDS.perRadian));
        one.joint.setMaxMotorTorque(one.mostNm);
      }
    },
    angleDeg: (name) => bends.get(name)!.joint.getAngle() / RADIANS,
    strainN: () => pull.getConstraintForce(),
    pose(bone) {
      const body = bodies.get(bone)!;
      return { position: body.getPosition(), rotation: body.getRotation() };
    },
    listen: () => void (met ||= world.getContactEvents().begin.some(({ shapeUserDataA, shapeUserDataB }) => tags.has(shapeUserDataA) !== tags.has(shapeUserDataB))),
    isTouching: () => met,
    bones: [...bodies.keys()],
    massKg: [...bodies.values()].reduce((sum, body) => sum + body.getMass(), 0),
    setAwake: (awake) => all.forEach((body) => body.setAwake(awake)),
    free,
    destroy() {
      for (const body of all) body.destroy();
      free();
    },
  };
}
