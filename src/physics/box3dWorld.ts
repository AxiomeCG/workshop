/** The physics of the Try it mode, on Box3D: the floor, the wall, the piece of furniture, its drawers and lids, and the test weights. */

import type { Body, Box3D, Link, PrismaticJoint, Quat, RevoluteJoint, Shape, Vec } from 'box3d-wasm/standard';
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { Joint, Part, Vec3, WallMaterialId } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import type { LoadedPlace } from '../model/loadPlace';
import { inOrder, OBJECT, type Expected, type SceneEvent } from '../model/sceneFile';
import { GRAVITY } from './beamStress';
import type { Weight } from './physicsSetup';
import { createStage, cutIn, type Stage } from './scenePlay';
import { HULL_ROOM } from './soundHull';
import { addSolid, groundOf, type Solid } from './sole';
import { cutsFor, HAND_WORLD, TOUCH } from './handBody';
import { createHandPlay, handRoom, type HandPlay, type ReadyHand } from './handPlay';
import type { Felt } from './handProbe';
import { gridOf, piecesOf, roomIn, warmPieces, type Room } from './contactPieces';
import { analyseAnchors, anchoringOf, HANG_M, type AnchorCheck } from './wallAnchorPhysics';

let loading: Promise<Box3D> | null = null;

/** Loads Box3D once. The single-threaded build needs no special header, so it also runs in a frame or on any host. */
export function loadBox3D(): Promise<Box3D> {
  loading ??= import('box3d-wasm/standard')
    .then((module) => module.default())
    .catch((error: unknown) => {
      // The next call tries again.
      loading = null;
      throw error;
    });
  return loading;
}

export const STEP_S = 1 / 60;
/** With 4, 80 kg on a 12 kg nightstand keeps trembling for 10 seconds instead of going to sleep. */
const SUB_STEPS = 8;
const FRICTION = 0.6;
const FLOOR_FRICTION = 0.7;
/** Spring of a slide: it settles in about half a second without overshooting. */
const SLIDE_HERTZ = 3;
const SLIDE_DAMPING = 1.1;
/** Spring of a hinge: it follows the hand closely. The hand itself turns a lid by this much, in radians per second, and slows down at the end. */
const HINGE_HERTZ = 9;
const HINGE_DAMPING = 1.1;
const HAND_RADIANS_PER_S = 2.2;
const HAND_SLOWS_PER_S = 7;
const HAND_THERE = 0.002;

/** The wall has no friction: what the anchors carry is then on the safe side, and it is what the formula says. */
const WALL = { half: { x: 1.5, y: 1.4, z: 0.05 }, friction: 0 };
/**
 * How an anchor comes out. The load has to lie still for a moment, and to be too much all that time. Then the one that
 * carries most lets go, and the next one right after it. It still hangs in its hole while it slides out: the top of the
 * piece leans out over its bottom edge, and only then does it fall. A long link that hangs from above does just that.
 */
const TEAR = { landedS: 0.3, overS: 0.35, nextS: 0.07, outM: 0.045, linkM: 3, mostS: 0.8 };

/** Density a shape is made with, only to measure its volume. */
const PROBE_DENSITY = 1000;
/** A hull of n vertices has up to 6n - 12 half edges, and Box3D refuses more than 255. */
const HULL_VERTICES = 32;

export type Pose = { position: Vec; rotation: Quat };

export type WorkshopWorld = {
  /** Moves the world by `STEP_S`. */
  step(): void;
  /** False once everything has come to rest: there is nothing left to compute or to draw. */
  isAwake(): boolean;
  /** Pose of the frame (`'frame'`), or of what a joint moves (its id). */
  pose(id: string): Pose;
  /** Pose of the main carcass frame (never collides with any joint id). */
  framePose(): Pose;
  /** Pose of a joint's moving body (never collides with `'frame'`). */
  jointPose(jointId: string): Pose;
  massKg(id: string): number;
  frameMassKg(): number;
  jointMassKg(jointId: string): number;
  tiltDeg(): number;
  /** Sends a joint there, within its limits: meters for a slider, radians for a revolute one. */
  setJointValue(jointId: string, value: number): void;
  /** Where a joint now is, in the same units. */
  jointValue(jointId: string): number;
  /** Takes the weights away and drops these instead. */
  setWeights(weights: Weight[]): void;
  weightPoses(): Pose[];
  /** For each anchor in the wall, in the order of the manifest: whether it still holds. Empty for a piece on the floor. */
  anchorsHeld(): boolean[];
  /** What the engine measures at each anchor that holds, in newtons. */
  anchorForcesN(): Vec[];
  /** What the anchors carry now, from the masses of this world and where they are. Null on the floor, and once one is out. */
  wallCheck(): AnchorCheck | null;
  /** An impulse (N s) on the middle of the top edge. */
  push(impulse: Vec3): void;
  /** What is around the piece in a described place, and what happens there. Null on the plain floor. */
  stage: Stage | null;
  /** The hand that uses the piece. Null when there is none. */
  hand: HandPlay | null;
  /** Gives the memory back to Box3D. The world is of no use after it; a second call does nothing. */
  destroy(): void;
};

export type Options = {
  /** Parts that are not in the world. */
  removed?: ReadonlySet<string>;
  /** Where each joint starts: meters for a slider, radians for a revolute one. */
  openings?: Record<string, number>;
  /** Hangs the piece on this wall; without it, the piece stands on the floor. The manifest must have a `wallMount`. */
  wall?: WallMaterialId;
  /** Stands the piece in this place. It stays at the origin of the world: the place is put around it. Not with a `wall`. */
  place?: LoadedPlace | null;
  /** What happens there, and what is expected. */
  script?: { events?: SceneEvent[]; expect?: Expected[] };
  /** A hand that does what it is asked to, and feels each part as it is. Not with a `wall`. */
  hand?: ReadyHand | null;
  /** Whether to measure how deep the hand is in what it touches. It takes as long as the physics. */
  measured?: boolean;
};

const vec = ([x, y, z]: Vec3): Vec => ({ x, y, z });
const speedOf = (body: Body): number => ((v) => Math.hypot(v.x, v.y, v.z))(body.getLinearVelocity());
const quat = ({ x, y, z, w }: Quaternion): Quat => ({ x, y, z, w });
/** What a joint resists with when a hand moves it: a drawer in newtons, a door in newton meters. */
const RUBS = { slider: 3, revolute: 0.08 };
/** How fast a handle springs back when it is let go, in radians per second. */
const SPRINGS_BACK = 4;
/** In meters or radians. */
const ARRIVED = 0.002;
/** Within the travel: the spring would otherwise press a drawer or a lid through its stop. */
const within = ({ minM, maxM }: Joint, value: number): number => Math.min(maxM, Math.max(minM, value));

type Hinge = { joint: RevoluteJoint; body: Body; axis: Vector3; pivot: Vec; /** Where the hand has it now, and where it goes. */ heldAt: number; wanted: number };

/** The model stays at the origin of the world: the place is put around it. */
const originOf = ({ object: { atM, turnDeg } }: LoadedPlace) => ({ atM, turnYDeg: turnDeg?.[1] ?? 0 });

/** Cuts what the hand will touch of a model and of its place, without holding up the page. */
export async function warmHand({ manifest, geometries }: Pick<Assembly, 'manifest' | 'geometries'>, hand: ReadyHand, place: LoadedPlace | null, signal: AbortSignal): Promise<void> {
  const room = handRoom(hand, manifest.joints);
  for (const one of place ? cutIn(place, room, originOf(place)) : []) {
    if (signal.aborted) return;
    await warmPieces(one.geometry, one.room, [], signal);
  }
  const grids = new Map(manifest.parts.map(({ id }) => [id, gridOf(geometries.get(id)!)]));
  for (const { id } of manifest.parts) {
    if (signal.aborted) return;
    const moves = manifest.joints.some(({ partIds }) => partIds.includes(id));
    await warmPieces(geometries.get(id)!, moves ? undefined : room, [...grids].filter(([other]) => other !== id).map(([, grid]) => grid), signal);
  }
}

export function createWorkshopWorld(
  b3: Box3D,
  { manifest, geometries }: Pick<Assembly, 'manifest' | 'geometries'>,
  { removed = new Set(), openings = {}, wall, place, script, hand, measured = false }: Options = {},
): WorkshopWorld {
  const world = new b3.World({ gravity: { x: 0, y: -GRAVITY, z: 0 }, ...(hand && { contactHertz: HAND_WORLD.contactHertz }) });
  const jointBodies = new Map<string, Body>();
  const slides = new Map<string, PrismaticJoint>();
  /** How much higher the spring of each slide aims, to carry what hangs on it. */
  const lifts = new Map<string, number>();
  const hinges = new Map<string, Hinge>();
  let frame: Body | undefined;
  let weights: Body[] = [];
  let alive = true;
  let stage: Stage | null = null;
  /** The shapes of the piece, for a place that asks what stands on what. */
  const tags: number[] = [];
  /** Its solids, that other things may stand on. */
  const standable: Shape[] = [];
  /** What the hand goes through: only there are things as they are. */
  const room = hand ? handRoom(hand, manifest.joints) : null;
  let handPlay: HandPlay | null = null;
  const felt: Felt[] = [];
  const events = place ? { enableContactEvents: true, enableHitEvents: true } : {};
  const mount = wall ? manifest.wallMount! : null;
  /** The parts are drawn on the floor. */
  const liftM = mount ? HANG_M - mount.bottomEdgeY : 0;
  let hooks: Body | undefined;
  type Anchor = { at: Vec3; ball: Link | null; /** While it slides out of its hole. */ hanging: Link | null; sinceS: number };
  const anchors: Anchor[] = [];

  const links = () => anchors.flatMap(({ ball, hanging }) => [ball, hanging].filter((link) => link !== null));

  const destroy = () => {
    if (!alive) return;
    alive = false;
    // Destroying the world frees all that is in it; every handle is freed even if one throws.
    let firstError: unknown;
    try {
      world.destroy();
    } catch (error) {
      firstError = error;
    }
    const handles: { delete: () => void }[] = [...links(), ...slides.values(), ...[...hinges.values()].map(({ joint }) => joint), ...jointBodies.values(), ...weights, world];
    if (frame) handles.push(frame);
    if (hooks) handles.push(hooks);
    if (stage) handles.push({ delete: stage.free });
    if (handPlay) handles.push({ delete: handPlay.free });
    handles.push(...standable.splice(0));
    for (const handle of handles) {
      try {
        handle.delete();
      } catch (error) {
        if (firstError === undefined) firstError = error;
      }
    }
    if (firstError !== undefined) throw firstError;
  };

  const clearWeights = () => {
    for (const weight of weights) {
      weight.destroy();
      weight.delete();
    }
    weights = [];
  };

  /** What is on the ground stands on its real sole. */
  const ground = groundOf(manifest.parts.filter(({ id }) => !removed.has(id)).map(({ id }) => geometries.get(id)!));
  /** Of the frame, for a place that asks how high it is. */
  const solids: Solid[] = [];
  /** Adds the shape of a part to a body, as heavy as the part. */
  const addPart = (body: Body, part: Part) => {
    const surface = { density: PROBE_DENSITY, friction: FRICTION, ...events, ...(room && { filter: TOUCH.hull }) };
    const before = body.getMass();
    const { shape, sole, solid } = addSolid(body, geometries.get(part.id)!, surface, ground);
    if (body === frame) solids.push(solid);
    try {
      const volumeM3 = (body.getMass() - before) / PROBE_DENSITY;
      shape.setDensity(part.massKg / volumeM3, true);
      if (place) for (const wedge of sole) tags.push(wedge.getUserData());
    } finally {
      if (place) standable.push(shape);
      else shape.delete();
      for (const wedge of sole) wedge.delete();
    }
    if (room) feel(body, part, room);
  };
  /** The part as it is, for the hand alone: it weighs nothing more. */
  const feel = (body: Body, { id, name }: Part, within: Room) => {
    const geometry = geometries.get(id)!;
    const { x, y, z, w } = body.getRotation();
    const toPart = new Matrix4().compose(new Vector3().copy(body.getPosition()), new Quaternion(x, y, z, w), new Vector3(1, 1, 1)).invert();
    // What a joint moves comes to the hand from elsewhere: all of it is cut.
    const moves = manifest.joints.some(({ partIds }) => partIds.includes(id));
    const pieces = piecesOf(geometry, moves ? undefined : roomIn(within, toPart), allGrids().filter((grid) => grid !== gridOf(geometry)));
    for (const points of pieces) body.createHull({ points, maxVertices: HULL_ROOM, density: 0, friction: FRICTION, filter: TOUCH.felt }).delete();
    felt.push({ own: true, id, name, geometry, pose: () => ({ position: body.getPosition(), rotation: body.getRotation() }) });
  };
  let grids: ReturnType<typeof gridOf>[] | null = null;
  const allGrids = () => (grids ??= manifest.parts.filter(({ id }) => !removed.has(id)).map(({ id }) => gridOf(geometries.get(id)!)));

  const joints = manifest.joints.filter((joint) => !joint.partIds.some((id) => removed.has(id)));
  const moving = new Set(joints.flatMap((joint) => joint.partIds));

  const startOf = (joint: Joint): number => within(joint, openings[joint.id] ?? joint.defaultM);

  const addHinge = (base: Body, joining: Joint) => {
    const { id, partIds, axis: along, pivotM, minM, maxM } = joining;
    const axis = new Vector3(...along).normalize();
    const pivot = new Vector3(...pivotM!);
    const turned = pivot.clone();
    const angle = startOf(joining);
    // The parts are drawn closed: the body starts turned about the pin.
    const turn = new Quaternion().setFromAxisAngle(axis, angle);
    const start = pivot.sub(turned.applyQuaternion(turn));
    start.y += liftM;
    const body = world.createBody({ type: 'dynamic', position: start, rotation: quat(turn) });
    jointBodies.set(id, body);
    for (const part of manifest.parts) if (partIds.includes(part.id)) addPart(body, part);
    // Box3D turns about the Z of the frame of a joint.
    const frameOf = { position: vec(pivotM!), rotation: quat(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), axis)) };
    const joint = world.createRevoluteJoint(base, body, {
      localFrameA: frameOf,
      localFrameB: frameOf,
      enableLimit: true,
      lowerAngle: minM,
      upperAngle: maxM,
      enableSpring: true,
      hertz: HINGE_HERTZ,
      dampingRatio: HINGE_DAMPING,
      targetAngle: angle,
    });
    hinges.set(id, { joint, body, axis, pivot: vec(pivotM!), heldAt: angle, wanted: angle });
    if (hand) loose.set(id, angle);
  };

  /** Joints that are left to the hand, and where they rest: no spring holds them until something else moves them. */
  const loose = new Map<string, number>();
  /** Where each was last asked to be, and those still on their way there. */
  const asked = new Map<string, number>();
  const onTheWay = new Set<string>();
  const loosen = (id: string) => {
    const joint = (hinges.get(id)?.joint ?? slides.get(id))!;
    joint.enableSpring(false);
    joint.enableMotor(true);
    joint.setMotorSpeed(0);
    const hinge = hinges.get(id);
    if (hinge) hinge.joint.setMaxMotorTorque(joints.find((one) => one.id === id)!.springBackNm ?? RUBS.revolute);
    else slides.get(id)!.setMaxMotorForce(RUBS.slider);
  };
  /** Once it is where it was sent, the hand may move it again. An open lid would fall: its spring goes on holding it. */
  const letGo = () => {
    for (const id of onTheWay) {
      const [hinge, slide] = [hinges.get(id), slides.get(id)];
      const level = Math.abs(new Vector3(...joints.find((one) => one.id === id)!.axis).normalize().y);
      if (hinge ? level < 0.9 : level > 0.1) onTheWay.delete(id);
      else if (Math.abs((hinge?.joint.getAngle() ?? slide!.getTranslation()) - asked.get(id)!) < ARRIVED) {
        onTheWay.delete(id);
        loose.set(id, asked.get(id)!);
        loosen(id);
      }
    }
  };
  /** A handle goes back by itself. */
  const springBack = () => {
    for (const [id, rest] of loose) {
      const hinge = hinges.get(id);
      if (!hinge || joints.find((one) => one.id === id)!.springBackNm === undefined) continue;
      const left = rest - hinge.joint.getAngle();
      hinge.joint.setMotorSpeed(Math.sign(left) * Math.min(SPRINGS_BACK, Math.abs(left) * 12));
    }
  };
  const holdAgain = (id: string) => {
    if (!loose.delete(id)) return;
    const joint = (hinges.get(id)?.joint ?? slides.get(id))!;
    joint.enableMotor(false);
    joint.enableSpring(true);
  };

  /** The hand on each lid: it goes on towards the angle it was sent to, and carries the weight, so that the spring does not sag. */
  const moveHinges = (base: Body) => {
    for (const hinge of hinges.values()) {
      const left = hinge.wanted - hinge.heldAt;
      if (left !== 0) {
        const reach = Math.min(HAND_RADIANS_PER_S, Math.abs(left) * HAND_SLOWS_PER_S) * STEP_S;
        hinge.heldAt = Math.abs(left) < HAND_THERE ? hinge.wanted : hinge.heldAt + Math.sign(left) * reach;
        hinge.joint.setTargetAngle(hinge.heldAt);
        hinge.joint.wakeBodies();
      }
      const { x, y, z, w } = base.getRotation();
      const axis = hinge.axis.clone().applyQuaternion(new Quaternion(x, y, z, w));
      const pin = base.getWorldPoint(hinge.pivot);
      const center = hinge.body.getWorldCenterOfMass();
      const arm = new Vector3(center.x - pin.x, center.y - pin.y, center.z - pin.z);
      const falls = arm.cross(new Vector3(0, -GRAVITY * hinge.body.getMass(), 0)).dot(axis);
      // As much on the box the other way: the hinge still puts the whole weight of the lid on it.
      hinge.body.applyTorque(vec(axis.clone().multiplyScalar(-falls).toArray()), false);
      base.applyTorque(vec(axis.multiplyScalar(falls).toArray()), false);
    }
  };

  /** The wall behind the piece, and a ball in each hole: the piece can turn about it, and leans on the wall with its bottom edge. */
  const hang = (piece: Body, { anchorsM, wallZ }: NonNullable<typeof mount>) => {
    const behind = world.createBody({ type: 'static', position: { x: 0, y: WALL.half.y, z: wallZ - WALL.half.z } });
    try {
      behind.createBox({ halfExtents: WALL.half, friction: WALL.friction }).delete();
    } finally {
      behind.delete();
    }
    hooks = world.createBody({ type: 'static' });
    for (const at of anchorsM) {
      const ball = world.createSphericalJoint(hooks, piece, { localFrameA: { position: vec([at[0], at[1] + liftM, at[2]]) }, localFrameB: { position: vec(at) } });
      anchors.push({ at, ball, hanging: null, sinceS: 0 });
    }
  };

  const allHeld = () => anchors.length > 0 && anchors.every(({ ball }) => ball !== null);
  /** One is out, and another is still in its hole: it goes on until all are free, also when the piece hangs still for a moment. */
  const givingWay = () => anchors.some(({ ball }) => !ball) && links().length > 0;
  const wallCheck = (): AnchorCheck | null => {
    if (!mount || !allHeld()) return null;
    let [massKg, moment] = [0, 0];
    for (const body of [frame!, ...jointBodies.values(), ...weights]) {
      const mass = body.getMass();
      massKg += mass;
      moment += mass * (body.getWorldCenterOfMass().z - mount.wallZ);
    }
    return analyseAnchors(wall!, { massKg, cgFromWallM: moment / massKg, ...anchoringOf(mount) });
  };

  let sinceLoadS = 0;
  let overS = 0;
  const release = (link: Link) => {
    link.destroy();
    link.delete();
  };
  const strain = ({ ball }: Anchor) => {
    const { x, y, z } = ball!.getConstraintForce();
    return Math.hypot(x, y, z);
  };
  /** One anchor lets go of its ball, and hangs on a link that only carries weight. */
  const tear = (anchor: Anchor) => {
    release(anchor.ball!);
    const [x, y, z] = anchor.at;
    anchor.ball = null;
    anchor.hanging = world.createDistanceJoint(hooks!, frame!, { localFrameA: { position: { x, y: y + liftM + TEAR.linkM, z } }, localFrameB: { position: vec(anchor.at) }, length: TEAR.linkM });
    anchor.sinceS = 0;
    frame!.setAwake(true);
  };
  const strainAnchors = () => {
    if (!mount) return;
    sinceLoadS += STEP_S;
    const check = sinceLoadS >= TEAR.landedS ? wallCheck() : null;
    overS = check?.status === 'fail' ? overS + STEP_S : 0;
    const held = anchors.filter(({ ball }) => ball);
    const torn = anchors.filter(({ ball }) => !ball);
    if (held.length > 0 && (overS >= TEAR.overS || (torn.length > 0 && torn.every(({ sinceS }) => sinceS >= TEAR.nextS)))) {
      tear(held.reduce((most, one) => (strain(one) > strain(most) ? one : most)));
    }
    for (const anchor of torn) {
      anchor.sinceS += STEP_S;
      const outM = frame!.getWorldPoint(vec(anchor.at)).z - mount.wallZ;
      if (!anchor.hanging || (outM < TEAR.outM && anchor.sinceS < TEAR.mostS)) continue;
      release(anchor.hanging);
      anchor.hanging = null;
      frame!.setAwake(true);
    }
  };

  try {
    if (!place) {
      const floor = world.createBody({ type: 'static', position: { x: 0, y: -0.05, z: 0 } });
      try {
        floor.createBox({ halfExtents: { x: 5, y: 0.05, z: 5 }, friction: FLOOR_FRICTION, ...(hand && { filter: TOUCH.solid }) }).delete();
      } finally {
        floor.delete();
      }
    }

    frame = world.createBody({ type: 'dynamic', position: { x: 0, y: liftM, z: 0 } });
    for (const part of manifest.parts) {
      if (!moving.has(part.id) && !removed.has(part.id)) addPart(frame, part);
    }

    for (const joint of joints) {
      // A second one would take the place of the first, whose handles nobody could free any more.
      if (jointBodies.has(joint.id)) throw new Error(`The joint "${joint.id}" is there twice.`);
      if (joint.type === 'revolute') {
        addHinge(frame, joint);
        continue;
      }
      const axis = new Vector3(...joint.axis).normalize();
      const opening = startOf(joint);
      const body = world.createBody({ type: 'dynamic', position: axis.clone().multiplyScalar(opening).add(new Vector3(0, liftM, 0)) });
      jointBodies.set(joint.id, body);
      for (const part of manifest.parts) if (joint.partIds.includes(part.id)) addPart(body, part);
      // The spring gets its strength from both masses, and holds up only that of the moving part.
      const lift = (axis.y * GRAVITY * (1 + body.getMass() / frame.getMass())) / (2 * Math.PI * SLIDE_HERTZ) ** 2;
      lifts.set(joint.id, lift);
      const { x, y, z, w } = new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), axis);
      const along = { rotation: { x, y, z, w } };
      slides.set(
        joint.id,
        // Two joined bodies do not collide: the slides carry the drawer, which passes close to the sides.
        world.createPrismaticJoint(frame, body, {
          localFrameA: along,
          localFrameB: along,
          enableLimit: true,
          lowerTranslation: joint.minM,
          upperTranslation: joint.maxM,
          enableSpring: true,
          hertz: SLIDE_HERTZ,
          dampingRatio: SLIDE_DAMPING,
          targetTranslation: opening + lift,
        }),
      );
      // One that goes up and down would fall.
      if (hand && Math.abs(axis.y) < 0.1) loose.set(joint.id, opening);
    }
    if (mount) hang(frame, mount);
    if (place) {
      const massKg = [frame, ...jointBodies.values()].reduce((sum, body) => sum + body.getMass(), 0);
      const { events: happens = [], expect = [] } = script ?? {};
      const still = manifest.parts.filter(({ id }) => !moving.has(id) && !removed.has(id)).map(({ id }) => geometries.get(id)!);
      stage = createStage(world, { ...place, events: inOrder(happens), expect }, {
        origin: originOf(place),
        given: { id: OBJECT, body: frame, massKg, solids, geometries: still, jointed: joints.length > 0 },
        ...(room && { felt: { room, add: (one) => felt.push(one) } }),
      });
      for (const tag of tags) stage.owns(tag, OBJECT);
      for (const shape of standable) stage.owns(shape.getUserData(), OBJECT, shape);
    }
    if (hand) {
      for (const [id, at] of loose) {
        asked.set(id, at);
        loosen(id);
      }
      const follow = (id: string) => {
        const joint = manifest.joints.find((one) => one.id === id)!;
        const { x, y, z, w } = frame!.getRotation();
        const axis = new Vector3(...joint.axis).normalize().applyQuaternion(new Quaternion(x, y, z, w));
        return { joint, axis, pivot: new Vector3().copy(frame!.getWorldPoint(vec(joint.pivotM ?? [0, 0, 0]))), value: () => hinges.get(id)?.joint.getAngle() ?? slides.get(id)!.getTranslation() };
      };
      const poseOf = (id: string | null): Pose => {
        const body = id === null ? frame! : jointBodies.get(id)!;
        return { position: body.getPosition(), rotation: body.getRotation() };
      };
      handPlay = createHandPlay(world, hand, { follow, poseOf, felt, measured });
    }
  } catch (error) {
    destroy();
    throw error;
  }

  const frameBody = frame;
  const bodyOf = (id: string): Body => (id === 'frame' ? frameBody : jointBodies.get(id)!);
  const poseOf = (body: Body): Pose => ({ position: body.getPosition(), rotation: body.getRotation() });

  return {
    step() {
      moveHinges(frameBody);
      strainAnchors();
      if (onTheWay.size > 0) letGo();
      if (loose.size > 0) springBack();
      stage?.before();
      handPlay?.before();
      const cuts = handPlay?.busy() ? cutsFor(Math.max(stage?.fastestMS() ?? 0, ...[frameBody, ...jointBodies.values()].map(speedOf)), STEP_S) : 1;
      for (let i = 0; i < cuts; i++) {
        world.step(STEP_S / cuts, hand ? Math.ceil(HAND_WORLD.subSteps / cuts) : SUB_STEPS);
        stage?.hear();
        handPlay?.hear((i + 1) / cuts);
      }
      stage?.after();
      handPlay?.after();
    },
    // An anchor that is about to come out does it, also when all is still.
    isAwake: () => world.getAwakeBodyCount() > 0 || stage?.busy() === true || handPlay?.busy() === true || overS > 0 || givingWay() || (mount !== null && allHeld() && sinceLoadS < TEAR.landedS + STEP_S),
    pose: (id) => poseOf(bodyOf(id)),
    framePose: () => poseOf(frameBody),
    jointPose: (jointId) => poseOf(jointBodies.get(jointId)!),
    massKg: (id) => bodyOf(id).getMass(),
    frameMassKg: () => frameBody.getMass(),
    jointMassKg: (jointId) => jointBodies.get(jointId)!.getMass(),
    tiltDeg() {
      const { x, z } = frameBody.getRotation();
      return (Math.acos(Math.min(1, Math.max(-1, 1 - 2 * (x * x + z * z)))) * 180) / Math.PI;
    },
    setJointValue(jointId, value) {
      const joint = joints.find(({ id }) => id === jointId);
      if (!joint) return;
      const wanted = within(joint, value);
      if (hand) {
        // Nothing new: it stays in the hand.
        if (Math.abs(wanted - (asked.get(jointId) ?? Infinity)) < 1e-9) return;
        asked.set(jointId, wanted);
        holdAgain(jointId);
        onTheWay.add(jointId);
      }
      const hinge = hinges.get(jointId);
      if (hinge) {
        // The next step wakes both bodies, and only if there is a way to go.
        hinge.wanted = wanted;
        if (hinge.heldAt !== wanted) hinge.joint.wakeBodies();
        return;
      }
      const slide = slides.get(jointId)!;
      slide.setTargetTranslation(wanted + lifts.get(jointId)!);
      slide.wakeBodies();
    },
    jointValue: (jointId) => hinges.get(jointId)?.joint.getAngle() ?? slides.get(jointId)!.getTranslation(),
    setWeights(next) {
      clearWeights();
      sinceLoadS = 0;
      overS = 0;
      try {
        for (const { massKg, size: [width, height, depth], position } of next) {
          const body = world.createBody({
            type: 'dynamic',
            position: vec([position[0], position[1] + liftM, position[2]]),
            linearDamping: 0.1,
            angularDamping: 0.3,
          });
          // Known before anything else can fail, or nobody could free it.
          weights.push(body);
          body
            .createBox({
              halfExtents: { x: width / 2, y: height / 2, z: depth / 2 },
              density: massKg / (width * height * depth),
              friction: FRICTION,
              ...(hand && { filter: TOUCH.solid }),
            })
            .delete();
        }
      } catch (error) {
        clearWeights();
        throw error;
      }
    },
    weightPoses: () => weights.map(poseOf),
    anchorsHeld: () => anchors.map(({ ball }) => ball !== null),
    anchorForcesN: () => anchors.flatMap(({ ball }) => (ball ? [ball.getConstraintForce()] : [])),
    wallCheck,
    push(impulse) {
      const top = frameBody.getWorldPoint({ x: 0, y: manifest.boundsMm.height / 1000, z: 0 });
      frameBody.applyLinearImpulse(vec(impulse), top, true);
    },
    stage,
    hand: handPlay,
    destroy,
  };
}

export function hullOf(vertices: Float32Array): { points: Vec[]; maxVertices: number } {
  // A mesh repeats a vertex in each of its triangles; the hull needs it once.
  const points = new Map<string, Vec>();
  for (let i = 0; i < vertices.length; i += 3) {
    const [x, y, z] = [vertices[i]!, vertices[i + 1]!, vertices[i + 2]!];
    points.set(`${x},${y},${z}`, { x, y, z });
  }
  return { points: [...points.values()], maxVertices: HULL_VERTICES };
}
