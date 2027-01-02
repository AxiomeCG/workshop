/**
 * A described scene, played in Box3D: its events, its measures and what it was expected to do. The 3D view and the tools of
 * the agent step the same play, so that they agree. It says of each result whether the physics gave it, or a formula, or
 * whether it is only for show.
 */

import type { Body, Box3D, Shape, Vec, World } from 'box3d-wasm/standard';
import { BoxGeometry, Line3, Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { placeOf, meshOf, turnOf, type LoadedItem, type LoadedScene, type Piece } from '../model/loadScene';
import type { Vec3 } from '../model/assemblySchema';
import { wallsOf } from '../model/roomShell';
import { kindOf, LIMITS, movedBy, nameFrom, type Expected, type ExpectedOfItem, type ExpectedOfJoint, type ExpectedOfTrace, type SceneCamera, type SceneEvent } from '../model/sceneFile';
import { easeInOutCubic } from '../model/stepAnimation';
import { GRAVITY } from './beamStress';
import { hullOf, STEP_S, type Pose } from './box3dWorld';
import { piecesOf, roomBox, roomIn, type Room } from './contactPieces';
import { TOUCH } from './handBody';
import type { Felt } from './handProbe';
import { chainsOf, COUNTS, createMechanism, FASTEST, JOINTED, JUMPS, type JointResult, type Mechanism } from './mechanism';
import { isOver, type Placed } from './overHole';
import { HULL_ROOM } from './soundHull';
import { addRoundSole, addSolid, groundOf, type Ground, type Solid } from './sole';
import { createInk, LOOKS_M, TOUCHES_M, type Ink, type InkPoint } from './trace';

const SUB_STEPS = 8;
const FRICTION = 0.6;
const FLOOR_FRICTION = 0.7;
/** The air and the soft ground: without it, a ball rolls for ever. */
const SPIN_DAMPING = 0.3;
const PROBE_DENSITY = 1000;
const WALL_M = 0.1;
/** The floor goes on outside of the room. */
const FLOOR_HALF_M = 25;
/** The sides of what is round, for its contact: Box3D takes at most 32 corners in a hull. */
const HULL_SIDES = 16;
/** Of the radius of a rounded edge: where the flat side that lies against its middle meets the sides of the box. */
const BEVEL = 2 - Math.SQRT2;
/** The smallest cut that is made, in meters and as a share of half the longest side: a square edge is that near to the rounded one. */
const LEAST_CUT = { m: 5e-4, share: 2e-4 };
/** The corners of a box. Its rounded edges are cut off by a flat side that lies against them: what is seen is all inside, and the edges go out of a true rounding by up to 8.3 % of its radius, the corners by 16 %. What is drawn has few sides: next to it, 9 and 17 %. */
export function boxCorners(box: Vec3, roundM = 0): Vector3[] {
  const half = box.map((side) => side / 2) as Vec3;
  const signs = [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [-1, 1].map((k): Vec3 => [i, j, k])));
  const at = (inM: Vec3) => signs.map(([i, j, k]) => new Vector3(i * (half[0] - inM[0]), j * (half[1] - inM[1]), k * (half[2] - inM[2])));
  const cutM = BEVEL * Math.min(roundM, ...half);
  // Smaller sides have no direction for Box3D, which may then never come back (see soundHull.ts).
  if (cutM < Math.max(LEAST_CUT.m, LEAST_CUT.share * Math.max(...half))) return at([0, 0, 0]);
  return [at([0, cutM, cutM]), at([cutM, 0, cutM]), at([cutM, cutM, 0])].flat();
}

/** Tilted this far, a thing has tipped over. */
export const TIPPED_DEG = 45;
/** After the last event: the least one waits, and the most until all is at rest. */
const SETTLE_S = { least: 1, most: 8 };
/** `stays-on` begins once things have settled in their places, and lets a thing hop for a moment. */
const PLACED_S = 0.5;
const HOP_S = 0.25;
/** How far under a thing its support may be. */
const REACH_M = 0.03;
/** Box3D lets nothing bounce that comes slower than this. */
const BOUNCES_MS = 1;
/** What goes along with what it stands on has the same speed, but for this share of it. */
const SLIDES = 0.1;
/** Nearer than this, it is on it; slower than this, it is still. */
const TOUCH_M = 0.005;
const MOVING_MS = 0.02;
/** With joints, all is at rest once nothing has gone farther than this for so long. Box3D would let a slow crank fall asleep while it turns. */
const STILL = { forS: 0.5, m: 2e-4, deg: 0.2 };
/** Of a motor that stalls: how near it is to the most it gives, and how much of the way that it was told to go it still goes, there and back or not. */
const STALLS = { effort: 0.98, way: 0.02 };
/** Of something on a joint that meets a thing so many times as heavy: how far that may push it out of its place before it is said, and before nothing is sure any more, as the one may be in the other. And how far what it bears may be in it. */
const SHOVED = { times: 10, toldM: 5e-4, mostM: 0.002 };

export type Source = 'physics' | 'formula' | 'decorative';
/** `UNSURE`: it would pass, but on a hole that the physics closes, or in a play that was not worked out as it was asked for. */
export type Verdict = 'PASS' | 'FAIL' | 'UNSURE';
export type ExpectResult = { label: string; status: Verdict; measured: string; wanted: string; failedAtS?: number; source: 'physics' };
export type ItemResult = {
  id: string;
  name: string;
  massKg: number;
  /** The most during the play. */
  maxTiltDeg: number;
  maxMovedM: number;
  /** At the end. */
  endTiltDeg: number;
  endsAtM: [number, number, number];
  /** The id of what is right under its middle; `floor`, or null for nothing. */
  endsOn: string | null;
  source: 'physics';
};
export type Hit = { atS: number; item: string; against: string; speedMS: number; source: 'physics' };
export type Launch = { atS: number; item: string; speedMS: number; source: 'formula' };
export type TraceResult = { id: string; lengthM: number; /** The times it was set down. */ lines: number; /** It had its whole length, and left no more. */ full: boolean; /** The most it is away from the lines that were wanted. */ offM?: number; source: 'physics' };
export type SceneReport = {
  ok: boolean;
  /** How long it lasted, and whether all was at rest by then. */
  durationS: number;
  atRest: boolean;
  expected: ExpectResult[];
  items: ItemResult[];
  /** The hardest of each pair. */
  hits: Hit[];
  launches: Launch[];
  joints?: JointResult[];
  traces?: TraceResult[];
  /** The joints that the user has moved by hand: then these results are not those of the scene alone. */
  byHand?: string[];
  /** What is not sure in this play, or at risk, in sentences. */
  warnings?: string[];
  /** What is what in this scene, to tell whoever looks at it. */
  sources: Record<Source, string[]>;
};

/** The things of a scene in a physics world, which may have others. */
export type Stage = {
  /** Before each step of the world: starts what is due, and carries what is held. */
  before(): void;
  /** With joints, a step is cut in parts: before each one, of so many seconds. */
  drive(seconds: number): void;
  /** After it, or each part of it: keeps what hit what. */
  hear(): void;
  /** After all of it: measures. */
  after(): void;
  /** Of what may move. */
  fastestMS(): number;
  /** The tag of a shape that belongs to an item made elsewhere. With the shape itself, others can stand on it: it stays with whoever made it. */
  owns(tag: number, id: string, shape?: Shape): void;
  /** How high the top of an item is over a point of the floor; null when it is not there. */
  topOf(id: string, x: number, z: number): number | null;
  /** When the last event is over. */
  lastS: number;
  nowS(): number;
  /** Everything has happened, and is at rest or has had its time. */
  done(): boolean;
  /** Something moves, or is about to. */
  busy(): boolean;
  pose(id: string): Pose;
  /** The last camera that was asked for, and how long it takes to go there. */
  shot(): { camera: SceneCamera; forS: number } | null;
  /** The user takes a joint in hand, this far from its axis, and wants it there: in radians or meters from where it started. */
  hold(joint: string, value: number, reachM: number): void;
  letGo(joint: string): void;
  /** Where a joint is, in radians or meters. */
  jointValue(joint: string): number;
  /** The line that a trace has left, from the origin of what it is on. */
  ink(trace: string): readonly InkPoint[];
  report(): SceneReport;
  /** Why the place where a thing stands now is not sure, in a sentence: there is only a hole or a hollow there. Null when nothing is wrong. */
  doubt(id: string): string | null;
  /** Gives back its handles. The world goes first. */
  free(): void;
};
export type ScenePlay = Pick<Stage, 'nowS' | 'done' | 'busy' | 'pose' | 'shot' | 'hold' | 'letGo' | 'jointValue' | 'ink' | 'report'> & {
  /** Moves it by `STEP_S`. */
  step(): void;
  destroy(): void;
};

const FLOOR = 'floor';
const vec = ([x, y, z]: readonly number[]): Vec => ({ x: x!, y: y!, z: z! });
const triple = ({ x, y, z }: Vec): [number, number, number] => [x, y, z];
const rounded = (value: number, digits = 2): number => Number(value.toFixed(digits)) + 0;
/** What a motor or a link gives. A small motor has very little of it: four digits that count, and not four after the point. */
const roundedEffort = (value: number): number => (Math.abs(value) < 1 ? rounded(Number(value.toPrecision(4)), 9) : rounded(value, 4));

/** The speed that takes a thing over a height and down to another place, without air. */
export function launchSpeed(from: Vec, to: Vec, overM: number): Vec {
  const top = Math.max(from.y, to.y) + overM;
  const up = Math.sqrt(2 * GRAVITY * (top - from.y));
  const flightS = up / GRAVITY + Math.sqrt((2 * (top - to.y)) / GRAVITY);
  return { x: (to.x - from.x) / flightS, y: up, z: (to.z - from.z) / flightS };
}

type Staged = Pick<LoadedScene, 'room' | 'items' | 'events' | 'expect' | 'durationS' | 'lights'> & Partial<Pick<LoadedScene, 'joints' | 'traces'>>;
type StageOptions = {
  /** Where the origin of the world is in the scene, and how it is turned about Y, in degrees. The events and the results stay those of the scene. */
  origin?: { atM: readonly number[]; turnYDeg: number };
  /** An item whose body the world has already. */
  given?: { id: string; body: Body; massKg: number; solids: Solid[]; /** The meshes of that body. */ geometries: BufferGeometry[]; /** Whether other bodies hang on it. */ jointed: boolean };
  /** For a hand: where it goes, in the world. What is there is felt as it is, and told. */
  felt?: { room: Room; add: (one: Felt) => void };
};

/** What is right as it is in Box3D is touched by the hand too. The others are a hull with fewer corners, or one that closes their holes. */
const isAsSeen = (shape: Piece['shape']) => shape !== undefined && Boolean(shape.ball || shape.capsule || shape.box);
type Origin = StageOptions['origin'];
/** Where the hand goes, as seen from an item in its place. */
function roomOf({ atM, turnDeg }: LoadedItem, room: Room, origin: Origin): Room {
  const one = new Vector3(1, 1, 1);
  const item = new Matrix4().compose(new Vector3(...atM), turnOf(turnDeg), one);
  const world = new Matrix4().compose(new Vector3(...((origin?.atM ?? [0, 0, 0]) as [number, number, number])), turnOf([0, origin?.turnYDeg ?? 0, 0]), one);
  return roomIn(room, item.invert().multiply(world));
}
/** What never moves and is all out of the way of the hand: its hull is enough, should the hand be thrown there. */
function isOutOfReach({ body }: LoadedItem, geometry: BufferGeometry, room: Room): boolean {
  if (body !== 'fixed') return false;
  geometry.computeBoundingBox();
  return !roomBox(room).intersectsBox(geometry.boundingBox!);
}
/** What of a place is cut for a hand, to do it ahead of time. */
export const cutIn = ({ items }: Pick<Staged, 'items'>, room: Room, origin: Origin): { geometry: BufferGeometry; room: Room }[] =>
  items.filter(({ body }) => body !== 'ghost').flatMap((item) => {
    const own = roomOf(item, room, origin);
    return item.pieces.filter(({ touched, shape, geometry }) => touched && !isAsSeen(shape) && !isOutOfReach(item, geometry, own)).map(({ geometry }) => ({ geometry, room: own }));
  });

type Mover = { item: LoadedItem; body: Body; solids: Solid[]; /** What gives it its weight. */ weights: Weight[]; massKg: number; upLocal: Vector3; held: boolean; start: Vec; maxTiltDeg: number; maxMovedM: number };
type Weight = { shape: Shape; density: number };
type Move = { id: string; fromS: number; forS: number; from: Pose; to: Pose };

export function createStage(world: World, scene: Staged, { origin, given, felt }: StageOptions = {}): Stage {
  const turn = turnOf([0, origin?.turnYDeg ?? 0, 0]);
  const back = turn.clone().invert();
  const middle = new Vector3(...((origin?.atM ?? [0, 0, 0]) as [number, number, number]));
  /** From the scene to the world, and back. Without an origin, they are the same, to the last digit. */
  const wayIn = ({ x, y, z }: Vec): Vec => (origin ? new Vector3(x, y, z).applyQuaternion(back) : { x, y, z });
  const pointIn = (at: Vec): Vec => (origin ? wayIn({ x: at.x - middle.x, y: at.y - middle.y, z: at.z - middle.z }) : at);
  const pointOut = (at: Vec): Vec => (origin ? new Vector3(at.x, at.y, at.z).applyQuaternion(turn).add(middle) : at);
  const turned = ({ x, y, z, w }: Pose['rotation'], by: Quaternion): Pose['rotation'] => {
    const result = by.clone().multiply(new Quaternion(x, y, z, w));
    return { x: result.x, y: result.y, z: result.z, w: result.w };
  };
  const poseIn = (pose: Pose): Pose => (origin ? { position: pointIn(pose.position), rotation: turned(pose.rotation, back) } : pose);
  const poseOut = (pose: Pose): Pose => (origin ? { position: pointOut(pose.position), rotation: turned(pose.rotation, turn) } : pose);
  const bodies: Body[] = [];
  /** The item of each shape, by the tag Box3D gave it. */
  const owners = new Map<number, string>();
  const movers = new Map<string, Mover>();
  /** What one can stand on. Each is asked by itself where it is: a ray through them all would stop at what stands there. */
  const solids: { id: string; shape: Shape }[] = [];
  /** Those of them that were made here. */
  const shapes: Shape[] = [];
  const keep = (shape: Shape, id: string) => {
    owners.set(shape.getUserData(), id);
    solids.push({ id, shape });
    shapes.push(shape);
  };
  /** Where a ray straight down from a point of the world first meets some of them. */
  const downTo = (from: Vec, reachM: number, isOne: (id: string) => boolean): { id: string; y: number } | null => {
    let found: { id: string; y: number } | null = null;
    for (const { id, shape } of solids) {
      if (!isOne(id)) continue;
      const hit = shape.rayCast(from, { x: 0, y: -reachM, z: 0 });
      // What it starts in is not under it.
      if (hit.hit && hit.fraction > 0 && hit.point.y > (found?.y ?? -Infinity)) found = { id, y: hit.point.y };
    }
    return found;
  };
  const ghosts = new Map<string, Pose>();
  const fixed = new Map<string, Pose>();
  const still = new Map<string, Body>();
  const { joints = [], traces = [] } = scene;
  let mechanism: Mechanism | null = null;
  const inks = new Map<string, Ink>();
  const free = () => {
    mechanism?.free();
    for (const handle of [...shapes.splice(0), ...bodies.splice(0)]) handle.delete();
  };

  const make = (options: Parameters<typeof world.createBody>[0]): Body => {
    const body = world.createBody(options);
    bodies.push(body);
    return body;
  };
  const ofBody = (body: Body): Pose => ({ position: body.getPosition(), rotation: body.getRotation() });
  const filterOf = (asSeen: boolean) => (felt ? { filter: asSeen ? TOUCH.solid : TOUCH.hull } : {});
  const chains = chainsOf(joints);
  /** Gives the hand a piece to feel, wherever it is: what is far from it now may fall on it, or be carried there. */
  const feel = (body: Body, item: LoadedItem, { geometry, shape }: Piece, friction: number) => {
    const { id, name } = item;
    if (!isAsSeen(shape) && !isOutOfReach(item, geometry, roomOf(item, felt!.room, origin))) for (const points of piecesOf(geometry, roomOf(item, felt!.room, origin))) body.createHull({ points, maxVertices: HULL_ROOM, density: 0, friction, filter: TOUCH.felt }).delete();
    felt!.add({ id, name, geometry, pose: () => ofBody(body) });
  };
  const addShape = (body: Body, piece: Pick<Piece, 'shape' | 'geometry'>, surface: { friction: number; restitution: number }, solids: Solid[], ground?: Ground, reachable = true): { shape: Shape; sole?: Shape[] } => {
    const { shape, geometry } = piece;
    const options = { ...surface, density: PROBE_DENSITY, enableContactEvents: true, enableHitEvents: true, ...filterOf(isAsSeen(shape) || !reachable) };
    if (shape?.ball) {
      const center = vec(shape.atM ?? [0, 0, 0]);
      solids.push({ points: [center], radiusM: shape.ball });
      return { shape: body.createSphere({ ...options, radius: shape.ball, center }) };
    }
    if (shape?.capsule) {
      const [radius, height] = shape.capsule;
      const half = Math.max(height / 2 - radius, 1e-5);
      const place = placeOf(shape);
      const [center1, center2] = [new Vector3(0, -half, 0).applyMatrix4(place), new Vector3(0, half, 0).applyMatrix4(place)];
      solids.push({ points: [center1, center2], radiusM: radius });
      return { shape: body.createCapsule({ ...options, radius, center1, center2 }) };
    }
    if (shape) {
      const place = placeOf(shape);
      const hull = shape.box
        ? { points: boxCorners(shape.box, shape.roundM).map((corner) => corner.applyMatrix4(place)).map(({ x, y, z }) => ({ x, y, z })), maxVertices: HULL_ROOM }
        : hullOf(Float32Array.from(meshOf(shape, HULL_SIDES).applyMatrix4(place).getAttribute('position').array));
      solids.push({ points: hull.points, radiusM: 0 });
      const made = body.createHull({ ...options, ...hull });
      return { shape: made, sole: ground && made.isValid() ? addRoundSole(body, geometry, options, ground) : [] };
    }
    const made = addSolid(body, geometry, options, ground);
    solids.push(made.solid);
    return made;
  };
  /** Gives a body the shapes of an item, and the mass it says. */
  const fill = (body: Body, item: LoadedItem, up: Vector3): { solids: Solid[]; weights: Weight[] } => {
    const corners: Solid[] = [];
    const chain = chains.get(item.id);
    const surface = { friction: item.friction ?? FRICTION, restitution: item.bounce ?? 0, ...(chain && { filter: { groupIndex: -chain } }) };
    const solid = item.pieces.filter(({ touched }) => touched);
    // Only what moves stands on something.
    const ground = item.body === 'fixed' || solid.length === 0 ? undefined : groundOf(solid.map(({ geometry }) => geometry), up);
    const made = solid.map((piece) => {
      const before = body.getMass();
      const { shape, sole = [] } = addShape(body, piece, surface, corners, ground, !felt || !isOutOfReach(item, piece.geometry, roomOf(item, felt.room, origin)));
      keep(shape, item.id);
      if (!shape.isValid()) throw new Error(`Box3D could not make a shape of “${item.name}”.`);
      for (const wedge of sole) {
        owners.set(wedge.getUserData(), item.id);
        wedge.delete();
      }
      return { shape, kg: body.getMass() - before, massKg: piece.massKg };
    });
    if (felt) for (const piece of solid) feel(body, item, piece, surface.friction);
    const total = body.getMass();
    const weights = total > 0 ? made.map(({ shape, kg, massKg }) => ({ shape, density: PROBE_DENSITY * (massKg !== undefined ? massKg / kg : item.massKg! / total) })) : [];
    for (const { shape, density } of weights) shape.setDensity(density, true);
    return { solids: corners, weights };
  };

  try {
    const floor = make({ type: 'static', ...poseIn({ position: { x: 0, y: -0.05, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } }) });
    still.set(FLOOR, floor);
    keep(floor.createBox({ halfExtents: { x: FLOOR_HALF_M, y: 0.05, z: FLOOR_HALF_M }, friction: scene.room?.friction ?? FLOOR_FRICTION, enableContactEvents: true, enableHitEvents: true, ...filterOf(true) }), FLOOR);
    felt?.add({ id: FLOOR, name: 'the floor', geometry: new BoxGeometry(2 * FLOOR_HALF_M, 0.1, 2 * FLOOR_HALF_M), pose: () => ofBody(floor) });
    if (scene.room) {
      for (const { atM, turnY, pieces, openings } of wallsOf(scene.room)) {
        const wall = make({ type: 'static', ...poseIn({ position: vec(atM), rotation: turnOf([0, (turnY * 180) / Math.PI, 0]) }) });
        for (const { x, y, w, h } of [...pieces, ...openings.filter(({ pane }) => pane)]) {
          keep(wall.createBox({ halfExtents: { x: w / 2, y: h / 2, z: WALL_M / 2 }, offset: { x, y, z: -WALL_M / 2 }, friction: FRICTION, enableContactEvents: true, enableHitEvents: true, ...filterOf(true) }), 'wall');
          felt?.add({ id: 'wall', name: 'a wall', geometry: new BoxGeometry(w, h, WALL_M).translate(x, y, -WALL_M / 2), pose: () => ofBody(wall) });
        }
      }
    }
    for (const item of scene.items) {
      const { x, y, z, w } = turnOf(item.turnDeg);
      const pose: Pose = { position: vec(item.atM), rotation: { x, y, z, w } };
      if (item.body === 'ghost') {
        ghosts.set(item.id, pose);
        continue;
      }
      if (item.id === given?.id) {
        movers.set(item.id, { item, body: given.body, solids: given.solids, weights: [], massKg: given.massKg, upLocal: new Vector3(0, 1, 0), held: false, start: given.body.getPosition(), maxTiltDeg: 0, maxMovedM: 0 });
        continue;
      }
      const moves = item.body !== 'fixed';
      // A joint says itself what slows it down. Old contacts would let parts that pass close by stop against nothing.
      const jointed = joints.some((joint) => movedBy(joint) === item.id);
      const body = make({ type: moves ? 'dynamic' : 'static', ...poseIn(pose), angularDamping: jointed ? 0 : SPIN_DAMPING, ...(item.upright && { motionLocks: { angularX: true, angularZ: true } }), ...(joints.length > 0 && { enableContactRecycling: false }) });
      const upLocal = new Vector3(0, 1, 0).applyQuaternion(turnOf(item.turnDeg).invert());
      const { solids, weights } = fill(body, item, upLocal);
      if (!moves) {
        fixed.set(item.id, pose);
        still.set(item.id, body);
        continue;
      }
      const massKg = body.getMass();
      if (item.body === 'held') body.setType('kinematic');
      movers.set(item.id, { item, body, solids, weights, massKg, upLocal, held: item.body === 'held', start: poseIn(pose).position, maxTiltDeg: 0, maxMovedM: 0 });
    }
    const bodyOf = (id: string) => movers.get(id)?.body ?? still.get(id)!;
    if (joints.length > 0) {
      world.enableSleeping(false);
      mechanism = createMechanism(world, joints, (id) => {
        const mover = movers.get(id);
        const name = scene.items.find((item) => item.id === id)!.name;
        if (!mover || id === given?.id) return { name, body: bodyOf(id), ...(mover && { moves: 'alone' as const }) };
        const weigh = (times: number) => mover.weights.forEach(({ shape, density }, i) => shape.setDensity(density * times, i === mover.weights.length - 1));
        return { name, body: mover.body, moves: { massKg: mover.massKg, upright: mover.item.upright ?? false, held: () => mover.held, weigh } };
      });
    }
    // The floor is counted from the origin of the scene, and not from the middle of its body.
    const ground = poseIn({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 } });
    const seen = (id: string) => ({ body: bodyOf(id), place: () => (id === FLOOR ? ground : (mechanism?.place(id) ?? ofBody(bodyOf(id)))) });
    for (const trace of traces) inks.set(trace.id, createInk(trace, seen(trace.by), seen(trace.on), solids.filter(({ id }) => id === trace.on).map(({ shape }) => shape)));
  } catch (error) {
    free();
    throw error;
  }

  const waiting: SceneEvent[] = [...scene.events];
  const lastS = Math.max(0, ...scene.events.map((event) => event.atS + ('forS' in event ? (event.forS ?? 0) : 0)));
  let moves: Move[] = [];
  /** When each motor stops that was driven for a time. */
  const stops = new Map<string, number>();
  const byHand = new Set<string>();
  /** When the user last had a joint in hand. */
  let handS = -Infinity;
  let shot: ReturnType<ScenePlay['shot']> = null;
  let steps = 0;
  const nowS = () => steps * STEP_S;
  const hits = new Map<string, Hit>();
  const launches: Launch[] = [];

  const pose = (id: string): Pose => {
    const mover = movers.get(id);
    if (!mover) return ghosts.get(id) ?? fixed.get(id)!;
    return poseOut(mechanism?.place(id) ?? ofBody(mover.body));
  };

  const start = (event: SceneEvent) => {
    if ('camera' in event) shot = { camera: event.camera, forS: event.forS ?? 0 };
    else if ('move' in event) {
      const from = pose(event.move);
      const to = event.turnDeg && turnOf(event.turnDeg);
      moves = [...moves.filter(({ id }) => id !== event.move), { id: event.move, fromS: nowS(), forS: event.forS, from, to: { position: vec(event.toM), rotation: to ? { x: to.x, y: to.y, z: to.z, w: to.w } : from.rotation } }];
    } else if ('drop' in event) {
      const mover = movers.get(event.drop)!;
      if (!mover.held) return;
      mover.held = false;
      mover.body.setLinearVelocity({ x: 0, y: 0, z: 0 });
      mover.body.setAngularVelocity({ x: 0, y: 0, z: 0 });
      mover.body.setType('dynamic');
      mover.body.setAwake(true);
    } else if ('push' in event) {
      const { body } = movers.get(event.push)!;
      body.applyLinearImpulse(wayIn(vec(event.impulseNs)), event.atM ? body.getWorldPoint(vec(event.atM)) : body.getWorldCenterOfMass(), true);
    } else if ('drive' in event) {
      mechanism!.tell(event.drive, (event.speedDegS ?? event.speedMS)!);
      stops.delete(event.drive);
      if (event.forS !== undefined) stops.set(event.drive, event.atS + event.forS);
    } else {
      const { body, massKg, item } = movers.get(event.launch)!;
      const speed = launchSpeed(body.getPosition(), pointIn(vec(event.toM)), event.overM);
      const now = body.getLinearVelocity();
      const impulse = { x: (speed.x - now.x) * massKg, y: (speed.y - now.y) * massKg, z: (speed.z - now.z) * massKg };
      body.applyLinearImpulse(impulse, body.getWorldCenterOfMass(), true);
      launches.push({ atS: rounded(nowS()), item: item.id, speedMS: rounded(Math.hypot(speed.x, speed.y, speed.z)), source: 'formula' });
    }
  };

  /** Carries what is held, and takes the ghosts along. */
  const carry = () => {
    const next = nowS() + STEP_S;
    for (const { id, fromS, forS, from, to } of moves) {
      const share = easeInOutCubic(Math.min(1, (next - fromS) / forS));
      const position = new Vector3().copy(from.position).lerp(new Vector3().copy(to.position), share);
      const [a, b] = [from.rotation, to.rotation].map(({ x, y, z, w }) => new Quaternion(x, y, z, w)) as [Quaternion, Quaternion];
      const { x, y, z, w } = a.slerp(b, share);
      const at: Pose = { position: { x: position.x, y: position.y, z: position.z }, rotation: { x, y, z, w } };
      if (ghosts.has(id)) ghosts.set(id, at);
      else movers.get(id)!.body.setTargetTransform(poseIn(at), STEP_S, true);
    }
  };
  /** A move that has arrived leaves no speed behind. */
  const arrive = () => {
    const there = moves.filter(({ fromS, forS }) => nowS() >= fromS + forS - 1e-9);
    if (there.length === 0) return;
    for (const { id, to } of there) {
      const body = movers.get(id)?.body;
      // Box3D takes it there by what it goes in a step, which is short of a large turn. Without a joint, all stays as it was before there were any.
      const { position, rotation } = poseIn(to);
      if (mechanism) body?.setTransform(position, rotation);
      body?.setLinearVelocity({ x: 0, y: 0, z: 0 });
      body?.setAngularVelocity({ x: 0, y: 0, z: 0 });
    }
    moves = moves.filter((move) => !there.includes(move));
  };

  const tiltOf = ({ body, upLocal }: Mover): number => {
    const { x, y, z, w } = body.getRotation();
    const up = upLocal.clone().applyQuaternion(new Quaternion(x, y, z, w)).y;
    return (Math.acos(Math.min(1, Math.max(-1, up))) * 180) / Math.PI;
  };

  /** How high its lowest point is. The bounds that Box3D gives are up to 3 cm larger than the thing. */
  const lowestOf = ({ body, solids }: Mover): number => {
    const { x, y, z, w } = body.getRotation();
    const [a, b, c] = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)];
    let lowest = Infinity;
    for (const { points, radiusM } of solids) for (const point of points) lowest = Math.min(lowest, a * point.x + b * point.y + c * point.z - radiusM);
    return body.getPosition().y + lowest;
  };

  /** What is right under the middle of a thing, how high both are, and how far under its lowest point. */
  const below = (id: string, reachM: number): { id: string; gapM: number; topM: number; lowM: number } | null => {
    const mover = movers.get(id)!;
    const from = mover.body.getWorldCenterOfMass();
    const lowest = lowestOf(mover);
    const found = downTo(from, from.y - lowest + reachM, (one) => one !== id);
    return found && { id: found.id, gapM: Math.max(0, lowest - found.y), topM: found.y, lowM: lowest };
  };

  /** The real meshes of an item in the world; null when they are not all known. */
  const meshesOf = (id: string): Placed[] | null => {
    const item = scene.items.find((one) => one.id === id);
    if (!item) return null;
    if (id === given?.id) return given.geometries.map((geometry) => ({ geometry, pose: poseIn(pose(id)) }));
    return item.pieces.filter(({ touched }) => touched).map(({ geometry }) => ({ geometry, pose: poseIn(pose(id)) }));
  };
  const doubt = (id: string): string | null => {
    const found = below(id, REACH_M);
    // Only what lies on it: something that leans touches it elsewhere.
    if (!found || Math.abs(found.topM - found.lowM) > TOUCH_M || (found.id === given?.id && given.jointed)) return null;
    const [over, under] = [meshesOf(id), meshesOf(found.id)];
    if (!over || !under || isOver({ meshes: over, lowM: found.lowM }, { meshes: under, topM: found.topM }, REACH_M)) return null;
    const [name, support] = [nameOf(id), nameOf(found.id)];
    return `“${name}” does not touch “${support}”: there is only a hole or a hollow between them, which the physics closes. So it is not sure that ${name} stands there`;
  };

  const under = (id: string): string | null => below(id, REACH_M)?.id ?? null;

  // In whole steps: the time of the clock is never exact. Not above: this file and the one of `STEP_S` need each other.
  const [placedSteps, hopSteps] = [PLACED_S, HOP_S].map((s) => Math.round(s / STEP_S)) as [number, number];
  /** For what stays somewhere: for how many steps it has not been there, the most that was, the highest it was above it, and when it was too long. */
  const away = new Map<Expected, { steps: number; most: number; highestM: number; failedAtS?: number }>();
  const tippedAt = new Map<string, number>();

  const measure = () => {
    for (const [id, mover] of movers) {
      const tilt = tiltOf(mover);
      const { x, y, z } = mover.body.getPosition();
      mover.maxTiltDeg = Math.max(mover.maxTiltDeg, tilt);
      mover.maxMovedM = Math.max(mover.maxMovedM, Math.hypot(x - mover.start.x, y - mover.start.y, z - mover.start.z));
      if (tilt >= TIPPED_DEG && !tippedAt.has(id)) tippedAt.set(id, nowS());
    }
    for (const one of scene.expect) {
      if (!('check' in one) || one.check !== 'stays-on' || steps < placedSteps) continue;
      const seen = away.get(one) ?? { steps: 0, most: 0, highestM: 0 };
      away.set(one, seen);
      const found = below(one.item, 2 * LIMITS.farM);
      if (found && found.id === one.on) seen.highestM = Math.max(seen.highestM, found.gapM);
      seen.steps = under(one.item) === one.on ? 0 : seen.steps + 1;
      seen.most = Math.max(seen.most, seen.steps);
      if (seen.steps > hopSteps) seen.failedAtS ??= (steps - hopSteps) * STEP_S;
    }
  };
  /** How many times each item touches each other one, or is about to, and what each one on a joint met that may move too. */
  const touches = new Map<string, Map<string, number>>();
  /** What bounced off something that gives way. */
  const bounced = new Map<string, [string, string]>();
  const met = new Map<string, Set<string>>();
  const hear = () => {
    const { begin, end, hit } = world.getContactEvents();
    if (mechanism) {
      for (const [pairs, by] of [[begin, 1], [end, -1]] as const) {
        for (const { shapeUserDataA, shapeUserDataB } of pairs) {
          const [a, b] = [owners.get(shapeUserDataA!), owners.get(shapeUserDataB!)];
          for (const [id, other] of [[a, b], [b, a]]) {
            if (!id) continue;
            const all = touches.get(id) ?? new Map<string, number>();
            touches.set(id, all.set(other ?? '', (all.get(other ?? '') ?? 0) + by));
            if (other && movers.has(other) && mechanism.place(id)) met.set(id, (met.get(id) ?? new Set()).add(other));
          }
        }
      }
      mechanism.read((id) => {
        const now = [...(touches.get(id) ?? [])].filter(([, times]) => times > 0).map(([other]) => other);
        const all = new Set([...now, ...[...bullets].filter((other) => comesTo(other, id))]);
        return all.size > 0 ? [...all].flatMap((other) => movers.get(other)?.body ?? []) : null;
      });
    }
    for (const ink of inks.values()) ink.draw();
    for (const { shapeUserDataA, shapeUserDataB, approachSpeed } of hit) {
      const [a, b] = [owners.get(shapeUserDataA), owners.get(shapeUserDataB)];
      if (!a || !b || a === b) continue;
      const [item, against] = movers.has(a) ? [a, b] : [b, a];
      if (approachSpeed > BOUNCES_MS && [a, b].some((id) => movers.get(id)?.item.bounce)) {
        for (const [one, other] of [[a, b], [b, a]] as const) if (mechanism?.givesWay(other)) bounced.set(`${one} ${other}`, [one, other]);
      }
      const pair = [a, b].sort().join(' ');
      if (approachSpeed > (hits.get(pair)?.speedMS ?? 0)) hits.set(pair, { atS: rounded(nowS() + STEP_S), item, against, speedMS: rounded(approachSpeed), source: 'physics' });
    }
  };

  /** How far a thing reaches from its origin. */
  const reaches = new Map<string, number>();
  const reachOf = (id: string): number => {
    if (!reaches.has(id)) reaches.set(id, movers.get(id)!.solids.reduce((most, { points, radiusM }) => points.reduce((far, { x, y, z }) => Math.max(far, Math.hypot(x, y, z) + radiusM), most), 0));
    return reaches.get(id)!;
  };
  /** In a scene with joints, what is not on one. */
  const alone = [...movers].filter(([id]) => mechanism && !mechanism.place(id));
  /** What goes round on something goes straight on in each part of a step, and so away from the axis. How far that took it. */
  const crept = new Map<string, { on: string; byM: number }>();
  const creep = (id: string, body: Body) => {
    const [go, place] = [new Vector3().copy(body.getLinearVelocity()), new Vector3().copy(body.getPosition())];
    for (const [on, times] of touches.get(id) ?? []) {
      const under = times > 0 ? movers.get(on)?.body : undefined;
      if (!under) continue;
      const spin = new Vector3().copy(under.getAngularVelocity());
      const along = new Vector3().copy(under.getLinearVelocity()).add(spin.clone().cross(place.clone().sub(under.getWorldCenterOfMass())));
      // What slides on it goes off anyway.
      if (along.distanceTo(go) > SLIDES * go.length()) continue;
      const was = crept.get(id);
      crept.set(id, { on, byM: (was?.byM ?? 0) + spin.cross(go).length() * COUNTS * (STEP_S / JOINTED.parts) ** 2 });
    }
  };
  /** What went as fast as Box3D lets anything go, or nearly: what it touches may have slowed it down since. */
  const fastest = { turns: new Set<string>(), flies: new Set<string>() };
  const turnsAtMost = (FASTEST.turn * JOINTED.parts) / (2 * Math.PI * STEP_S);
  const watch = () => {
    for (const [id, { body, held }] of alone) {
      const [go, spin] = [body.getLinearVelocity(), body.getAngularVelocity()].map(({ x, y, z }) => Math.hypot(x, y, z)) as [number, number];
      if (spin > FASTEST.nearly * 2 * Math.PI * turnsAtMost) fastest.turns.add(id);
      if (go > FASTEST.nearly * FASTEST.goMS) fastest.flies.add(id);
      if (!held) creep(id, body);
    }
  };
  /** When one is so fast that it may be past something before that is felt, Box3D looks at its whole way. */
  const bullets = new Set<string>();
  /** Box3D only tells that it is about to hit something when it does: whether it may in the next two parts of a step. */
  const comesTo = (fast: string, id: string): boolean => {
    const [body, other] = [movers.get(fast)!.body, movers.get(id)!.body];
    const apart = new Vector3().copy(body.getPosition()).sub(other.getPosition());
    const go = new Vector3().copy(body.getLinearVelocity()).sub(other.getLinearVelocity());
    return apart.dot(go) < 0 && apart.length() < reachOf(fast) + reachOf(id) + (2 * go.length() * STEP_S) / JOINTED.parts;
  };
  const aim = () => {
    for (const [id, { body }] of alone) {
      const { x, y, z } = body.getLinearVelocity();
      const fast = (Math.hypot(x, y, z) * STEP_S) / JOINTED.parts > JUMPS.m;
      if (fast !== bullets.has(id)) body.setBullet(fast);
      if (fast) bullets.add(id);
      else bullets.delete(id);
    }
  };
  /** It does not do that for two that are both that fast. Then those that went by each other in a step may have met, or not. */
  const passed = new Map<string, [string, string]>();
  let wereAt: Map<string, Pose> | null = null;
  const pass = (poses: Map<string, Pose>) => {
    const fast = [...poses].flatMap(([id, { position: p, rotation: q }]) => {
      const { position, rotation } = wereAt?.get(id) ?? { position: p, rotation: q };
      const [from, to] = [new Vector3().copy(position), new Vector3().copy(p)];
      const farM = from.distanceTo(to) + reachOf(id) * new Quaternion().copy(rotation as Quaternion).angleTo(new Quaternion().copy(q as Quaternion));
      return farM > JOINTED.parts * JUMPS.m ? [{ id, from, to, farM }] : [];
    });
    wereAt = poses;
    fast.forEach((a, i) => {
      for (const b of fast.slice(i + 1)) {
        if (a.farM + b.farM < 4 * JOINTED.parts * JUMPS.m || mechanism!.together(a.id, b.id)) continue;
        const way = new Line3(a.from.clone().sub(b.from), a.to.clone().sub(b.to));
        const at = way.closestPointToPointParameter(new Vector3(), false);
        if (at > 0 && at < 1 && way.at(at, new Vector3()).length() < reachOf(a.id) + reachOf(b.id)) passed.set(`${a.id} ${b.id}`, [a.id, b.id]);
      }
    });
  };

  /** Where all was a moment ago, and whether it has been there ever since. */
  let mark: { steps: number; poses: Map<string, Pose>; still: boolean } | null = null;
  let quiet = false;
  const settle = () => {
    if (!mechanism) return;
    const poses = new Map([...movers].map(([id, { body }]) => [id, ofBody(body)]));
    pass(poses);
    if (mark) {
      // At every step: what swings or turns may be back where it was after a while.
      mark.still &&= [...poses].every(([id, { position, rotation }]) => {
        const { position: p, rotation: q } = mark!.poses.get(id)!;
        const turned = 2 * Math.acos(Math.min(1, Math.abs(q.x * rotation.x + q.y * rotation.y + q.z * rotation.z + q.w * rotation.w)));
        return Math.hypot(position.x - p.x, position.y - p.y, position.z - p.z) < STILL.m && (turned * 180) / Math.PI < STILL.deg;
      });
      quiet &&= mark.still;
      if ((steps - mark.steps) * STEP_S < STILL.forS - STEP_S / 2) return;
    }
    quiet = mark !== null && mark.still;
    mark = { steps, poses, still: true };
  };
  /** A motor goes as it was told, however slowly. */
  const drives = () => joints.some(({ id, motor }) => motor && (({ went, toGo }) => toGo > 0 && went > STALLS.way * toGo)(mechanism!.lately(id)));
  const atRest = () => moves.length === 0 && (mechanism ? quiet && !mechanism.held() && !drives() : world.getAwakeBodyCount() === 0);
  const done = () => {
    if (mechanism?.held()) return false;
    const last = Math.max(lastS, handS);
    if (scene.durationS !== undefined) return nowS() >= Math.max(scene.durationS, handS + SETTLE_S.least);
    return nowS() >= last + SETTLE_S.least && (atRest() || nowS() >= last + SETTLE_S.most);
  };

  const nameOf = (id: string | null | undefined) => scene.items.find((item) => item.id === id)?.name ?? (id === FLOOR ? 'the floor' : id === 'wall' ? 'a wall' : 'nothing');
  /** A number with one more digit as long as it would look like the limit without being it. */
  const told = (value: number, digits: number, ...limits: (number | undefined)[]): number => {
    let shown = rounded(value, digits);
    for (let more = digits + 1; more < 7 && limits.includes(shown) && shown !== value; more++) shown = rounded(value, more);
    return shown;
  };
  const cm = (m: number) => `${rounded(m * 100, 1)} cm`;
  /** Where a thing is when the play stops, and whether it is still on its way. */
  const endOf = (id: string): string => {
    const found = below(id, REACH_M);
    const { x, y, z } = movers.get(id)!.body.getLinearVelocity();
    const where = found === null ? 'with nothing right under its middle' : found.gapM > TOUCH_M ? `${cm(found.gapM)} above ${nameOf(found.id)}` : `on ${nameOf(found.id)}`;
    return `ends ${where}${Math.hypot(x, y, z) > MOVING_MS ? ', still moving' : ''}`;
  };
  /** A measure between two limits. `each`: of its unit in the file, as meters are told in millimeters when they are small. */
  const between = ({ most = Infinity, least = -Infinity }: { most?: number; least?: number }, value: number, digits: number, unit: string, each = 1) => ({
    // At a stop, it is there but for the last digit.
    passed: value >= least - 1e-9 && value <= most + 1e-9,
    measured: `${told(value * each, digits, most * each, least * each)}${unit}`,
    wanted: [least > -Infinity && `≥ ${rounded(least * each, 6)}${unit}`, most < Infinity && `≤ ${rounded(most * each, 6)}${unit}`].filter(Boolean).join(', '),
  });
  const SMALL_M = 0.1;
  const lengthIn = (one: { most?: number; least?: number }, value: number) => (Math.max(Math.abs(value), Math.abs(one.most ?? 0), Math.abs(one.least ?? 0)) < SMALL_M ? between(one, value, 2, ' mm', 1000) : between(one, value, 3, ' m'));
  const judgeJoint = (one: ExpectedOfJoint): ExpectResult => {
    const name = nameFrom(one.joint);
    const result = mechanism!.results().find(({ id }) => id === one.joint)!;
    const turns = result.unit === 'degrees';
    if ('check' in one) {
      const { most, told: asked } = result.motor!;
      const { effort, went, toGo } = mechanism!.lately(one.joint);
      const force = turns ? ' N·m' : ' N';
      const stalls = asked !== 0 && effort >= STALLS.effort * most && went <= STALLS.way * toGo;
      const far = (value: number) => (turns ? `${rounded(value, 1)}°` : lengthIn({}, value).measured);
      return {
        label: one.label ?? `${name} stalls`, status: stalls ? 'PASS' : 'FAIL', source: 'physics', wanted: `over the last half second, its motor gives its ${most}${force} and does not move it`,
        measured: asked === 0 ? 'its motor is told to stand still at the end' : `${roundedEffort(effort)}${force} of ${most}, and it went ${far(went)} of the ${far(toGo)} that it was told to go`,
      };
    }
    const travel = one.measure === 'travelDeg' || one.measure === 'travelM';
    const value = travel ? result.highest - result.lowest : result.end;
    const { passed, measured, wanted } = turns ? between(one, value, 1, '°') : lengthIn(one, value);
    return { label: one.label ?? `${name}: ${travel ? 'travel' : turns ? 'turned' : 'moved'}`, status: passed ? 'PASS' : 'FAIL', measured: `${measured} ${travel ? 'from end to end' : 'from its start, at the end'}`, wanted, source: 'physics' };
  };
  const judgeTrace = (one: ExpectedOfTrace): ExpectResult => {
    const ink = inks.get(one.trace)!;
    const off = one.measure === 'offM';
    const label = one.label ?? `${nameFrom(one.trace)}: ${off ? 'distance from the wanted lines' : 'length'}`;
    const value = off ? ink.offM() : ink.lengthM();
    const { passed, measured, wanted } = lengthIn(one, value ?? 0);
    const cut = ink.cutShort();
    if (ink.points.length === 0) {
      const near = ink.nearestM();
      const measured = `nothing was drawn: its point was never ${near < Infinity ? `nearer than ${told(near * 1000, 1, TOUCHES_M * 1000)} mm` : `within ${LOOKS_M * 1000} mm`} of what is solid there, and ${TOUCHES_M * 1000} mm is touching`;
      return { label, status: 'FAIL', measured, wanted, source: 'physics' };
    }
    const result: ExpectResult = { label, status: passed ? 'PASS' : 'FAIL', measured: off ? `${measured} at most` : measured, wanted, source: 'physics' };
    // A line that is long enough stays so, whatever would have come after.
    return cut && !(passed && !off && one.most === undefined) ? unsure(result, cut) : result;
  };
  const unsure = (result: ExpectResult, why: string): ExpectResult => ({ ...result, status: result.status === 'PASS' ? 'UNSURE' : result.status, measured: `${result.measured.replace(/\.$/, '')}. But ${why}` });
  /** What of this play could not be worked out as it was asked for, and what was not played. */
  const doubts = (): string[] => {
    const late = done() ? waiting.find((event) => !('camera' in event)) : undefined;
    return [
      ...(mechanism?.doubts() ?? []),
      ...light().unsure,
      ...[...fastest.turns].map((id) => `${nameOf(id)} turned as fast as anything can here, ${turnsAtMost} times a second, and may have been slowed down`),
      ...[...fastest.flies].map((id) => `${nameOf(id)} went as fast as anything can here, ${FASTEST.goMS} m/s, and may have been slowed down`),
      ...[...bounced.values()].map(([one, other]) => `${nameOf(one)} bounced off ${nameOf(other)}, which gives way on its joint: there, it comes back slower than its \`bounce\` says`),
      ...[...crept].filter(([, { byM }]) => byM > SHOVED.mostM).map(([id, { on, byM }]) => `${nameOf(id)} goes round on ${nameOf(on)}, and crept away from its axis by some ${rounded(byM * 1000, 1)} mm, which it would not do in truth`),
      ...[...passed.values()].map(([one, other]) => `${nameOf(one)} and ${nameOf(other)} went by each other so fast that they may have gone through each other`),
      ...(late ? [`the play ends before all has happened: the next event is at ${late.atS} s`] : []),
    ];
  };
  /** What something on a joint met that weighs much more, in words. */
  const heaviest = (id: string, before: string, after: string): string => {
    const own = movers.get(id)!.massKg;
    const [heavy] = [...(met.get(id) ?? [])].sort((a, b) => movers.get(b)!.massKg - movers.get(a)!.massKg);
    const times = heavy === undefined ? 0 : movers.get(heavy)!.massKg / own;
    return times >= SHOVED.times ? `${before}${nameOf(heavy)} is ${Math.round(times)} times as heavy${after}` : '';
  };
  /** What on a joint is too light for what it met, in words: that pushed it out of its place, or is in it. One reason is enough for each. `holds`: where the results are right all the same. */
  const light = (): { unsure: string[]; holds: string[] } => {
    const all: { unsure: string[]; holds: string[] } = { unsure: [], holds: [] };
    if (!mechanism) return all;
    for (const [id, { massKg }] of movers) {
      const [name, shovedM, { byM, bearsN }] = [nameOf(id), mechanism.shoved(id), mechanism.sunk(id)];
      const mm = (m: number) => `${rounded(m * 1000, 1)} mm`;
      const sunk = `${name} weighs ${rounded(massKg * 1000, 1)} g and bears ${rounded(bearsN, 1)} N, so that what it touches is some ${mm(byM)} in it`;
      if (shovedM > SHOVED.mostM) all.unsure.push(`${name} was pushed ${mm(shovedM)} out of its place, and what pushed it may have gone into it or through it${heaviest(id, ': ', '')}`);
      else if (byM > SHOVED.mostM) all.unsure.push(sunk);
      else {
        const why = (shovedM > SHOVED.toldM && heaviest(id, '', ` as ${name}, and pushed it ${mm(shovedM)} out of its place`)) || (byM > SHOVED.toldM && sunk);
        if (why) all.holds.push(`${why}. A heavier ${name} holds better`);
      }
    }
    return all;
  };
  const judge = (one: Expected, doubt: string | undefined): ExpectResult => {
    const result = 'joint' in one ? judgeJoint(one) : 'trace' in one ? judgeTrace(one) : judgeItem(one);
    return doubt !== undefined && result.status === 'PASS' ? unsure(result, doubt) : result;
  };
  const judgeItem = (one: ExpectedOfItem): ExpectResult => {
    const { item } = one;
    const name = nameOf(item);
    const mover = movers.get(item)!;
    const result = (label: string, passed: boolean, measured: string, wanted: string, failedAtS?: number, unsure?: string | null): ExpectResult => ({
      label: one.label ?? label, status: !passed ? 'FAIL' : unsure ? 'UNSURE' : 'PASS', measured: passed && unsure ? `${measured.replace(/\.$/, '')}. ${unsure}` : measured, wanted, ...(!passed && failedAtS !== undefined && { failedAtS: rounded(failedAtS) }), source: 'physics',
    });
    if ('measure' in one) {
      const [value, unit] = one.measure === 'tiltDeg' ? [mover.maxTiltDeg, '°'] : [mover.maxMovedM, ' m'];
      const { most = Infinity, least = 0 } = one;
      const wanted = [least > 0 && `≥ ${least}${unit}`, most < Infinity && `≤ ${most}${unit}`].filter(Boolean).join(', ');
      return result(one.measure === 'tiltDeg' ? `${name}: tilt` : `${name}: distance moved`, value >= least && value <= most, `${told(value, 2, one.most, one.least)}${unit} at most`, wanted);
    }
    const tilt = `${told(mover.maxTiltDeg, 1, TIPPED_DEG)}° at most`;
    const at = tippedAt.get(item);
    const on = nameOf(one.on);
    const last = under(item);
    switch (one.check) {
      case 'stays-upright':
        return result(`${name} stays upright`, at === undefined, tilt, `under ${TIPPED_DEG}°`, at);
      case 'tips-over':
        return result(`${name} tips over`, at !== undefined, tilt, `${TIPPED_DEG}° or more`);
      case 'stays-on': {
        const { failedAtS, most, highestM } = away.get(one) ?? { most: 0, highestM: 0 };
        const passed = failedAtS === undefined && last === one.on;
        const longest = `Longest gap over ${cm(REACH_M)}: ${rounded(most * STEP_S)} s (limit: ${HOP_S} s)`;
        const measured = !away.has(one)
          ? `${endOf(item)}: too short a play to say more`
          : !passed
            ? `${most > 0 ? `${longest}, ` : ''}${endOf(item)}`
            : most > 0
              ? `${longest}.${highestM > REACH_M ? ` Peak: ${cm(highestM)}.` : ''}`
              : `From ${PLACED_S} s, the gap stayed within ${cm(REACH_M)}.`;
        return result(`${name} stays on ${on}`, passed, measured, `a gap over ${cm(REACH_M)} for ${HOP_S} s at most, from ${PLACED_S} s on`, failedAtS, doubt(item));
      }
      case 'ends-on':
        return result(`${name} ends on ${on}`, last === one.on, endOf(item), 'when the play stops', undefined, doubt(item));
    }
  };

  return {
    before() {
      // A line begins where its point is from the start, and not a part of a step later.
      if (steps === 0) for (const ink of inks.values()) ink.draw();
      for (const [joint, atS] of stops) {
        if (atS > nowS() + STEP_S / 2) continue;
        mechanism!.tell(joint, 0);
        stops.delete(joint);
      }
      const due = () => waiting.length > 0 && waiting[0]!.atS <= nowS() + STEP_S / 2;
      if (due()) mechanism?.listen();
      while (due()) start(waiting.shift()!);
      carry();
      aim();
      if (mechanism?.held()) handS = nowS() + STEP_S;
    },
    drive: (seconds) => mechanism!.drive(seconds),
    hear() {
      hear();
      watch();
    },
    fastestMS: () => [...movers.values()].reduce((most, { body }) => ((v) => Math.max(most, Math.hypot(v.x, v.y, v.z)))(body.getLinearVelocity()), 0),
    after() {
      steps++;
      arrive();
      measure();
      settle();
    },
    topOf(id, x, z) {
      const from = pointIn({ x, y: 2 * LIMITS.farM, z });
      const found = downTo(from, 2 * LIMITS.farM + 0.1, (one) => one === id);
      return found && pointOut({ ...from, y: found.y }).y;
    },
    owns(tag, id, shape) {
      owners.set(tag, id);
      if (shape) solids.push({ id, shape });
    },
    lastS,
    nowS,
    done,
    busy: () => !atRest() || waiting.length > 0,
    pose,
    shot: () => shot,
    hold(joint, value, reachM) {
      byHand.add(joint);
      mechanism!.hold(joint, value, reachM);
    },
    letGo: (joint) => mechanism!.letGo(joint),
    jointValue: (joint) => mechanism!.value(joint),
    ink: (trace) => inks.get(trace)!.points,
    doubt,
    report() {
      const wrong = doubts();
      const expected = scene.expect.map((one) => judge(one, wrong[0]));
      const warnings = [...wrong, ...[...inks.values()].flatMap((ink) => ink.cutShort() ?? []), ...light().holds].map((one) => `${one.charAt(0).toUpperCase()}${one.slice(1)}.`);
      return {
        ok: expected.every(({ status }) => status === 'PASS'),
        durationS: rounded(nowS()),
        atRest: atRest(),
        expected,
        items: [...movers].map(([id, mover]) => ({
          id, name: mover.item.name, massKg: rounded(mover.massKg, 4), maxTiltDeg: rounded(mover.maxTiltDeg, 1), maxMovedM: rounded(mover.maxMovedM, 3),
          endTiltDeg: rounded(tiltOf(mover), 1), endsAtM: triple(pose(id).position).map((value) => rounded(value, 3)) as [number, number, number], endsOn: under(id), source: 'physics' as const,
        })),
        hits: [...hits.values()].sort((a, b) => a.atS - b.atS),
        launches,
        ...(mechanism && { joints: mechanism.results().map(roundedJoint) }),
        ...(inks.size > 0 && {
          traces: [...inks].map(([id, ink]) => {
            const offM = ink.offM();
            return { id, lengthM: rounded(ink.lengthM(), 4), lines: ink.points.filter(({ starts }) => starts).length, full: ink.full(), ...(offM !== null && { offM: rounded(offM, 5) }), source: 'physics' as const };
          }),
        }),
        ...(byHand.size > 0 && { byHand: [...byHand] }),
        ...(warnings.length > 0 && { warnings }),
        sources: sourcesOf(scene, (id) => movers.get(id)!.massKg),
      };
    },
    free,
  };
}

function roundedJoint({ motor, follows, ...joint }: JointResult): JointResult {
  const digits = joint.unit === 'degrees' ? 2 : 5;
  const far = (value: number) => rounded(value, digits);
  return {
    ...joint, end: far(joint.end), lowest: far(joint.lowest), highest: far(joint.highest), ...(joint.apartM !== undefined && { apartM: rounded(joint.apartM, 5) }),
    ...(motor && { motor: { effort: roundedEffort(motor.effort), peak: roundedEffort(motor.peak), most: motor.most, told: far(motor.told), speed: far(motor.speed) } }),
    ...(follows && { follows: { ...follows, effort: roundedEffort(follows.effort) } }),
  };
}

/** What of a scene is physics, what is a formula and what is only for show, in words. */
export function sourcesOf(scene: Omit<Staged, 'expect' | 'durationS'>, massOf: (id: string) => number): Record<Source, string[]> {
  const kg = (mass: number) => `${rounded(mass, mass < 1 ? 3 : 1)} kg`;
  const still = scene.items.filter(({ body }) => body === 'fixed').map(({ name }) => name);
  const shown = scene.items.filter(({ body }) => body === 'ghost').map(({ name }) => name);
  const partly = scene.items.filter(({ body, pieces }) => body !== 'ghost' && pieces.some(({ touched }) => !touched));
  const moving = scene.items.filter(({ body }) => body === 'free' || body === 'held');
  const { joints = [], traces = [] } = scene;
  const nameOf = (id: string | undefined) => (id === undefined ? 'the room' : id === FLOOR ? 'the floor' : scene.items.find((item) => item.id === id)!.name);
  const loose = moving.filter(({ id }) => !joints.some((joint) => movedBy(joint) === id));
  const follows = joints.flatMap((joint) => (joint.follows ? [`${nameOf(movedBy(joint))} follows ${nameOf(movedBy(joints.find(({ id }) => id === joint.follows!.joint)!))} ${joint.follows.cam ? 'along a curve' : 'at a fixed ratio'}`] : []));
  const launched = [...new Set(scene.events.flatMap((event) => ('launch' in event ? [event.launch] : [])))].map((id) => scene.items.find((item) => item.id === id)!.name);
  const carried = moving.filter(({ body }) => body === 'held').map(({ name }) => name);
  return {
    physics: [
      ...(loose.length > 0 ? [`How these fall, slide, tip and hit: ${loose.map(({ id, name }) => `${name} (${kg(massOf(id))})`).join(', ')}. They are solid: nothing bends or breaks.`] : []),
      ...(joints.length > 0 ? [`How these move on their joints, with their weight, stops, springs, friction, and motors that give no more than they are set to: ${joints.map((joint) => `${nameOf(movedBy(joint))} (${kg(massOf(movedBy(joint)))}) ${kindOf(joint) === 'pivot' ? 'turns' : 'slides'} on ${nameOf(joint.on)}`).join(', ')}. What holds them never bends or wears.`] : []),
      ...traces.map(({ by, on }) => `Where ${nameOf(by)} leaves a line on ${nameOf(on)}: as long as it is within ${TOUCHES_M * 1000} mm of it.`),
      `What stops them and never moves: the floor${scene.room?.walls ? ', the walls' : ''}${still.length > 0 ? `, ${still.join(', ')}` : ''}.`,
    ],
    formula: [
      ...(launched.length > 0 ? [`The speed at which ${launched.join(', ')} takes off, worked out to come down at the place asked for. The flight and the landing are physics.`] : []),
      ...(follows.length > 0 ? [`Imposed, and not worked out from teeth or cams that touch: ${follows.join(', ')}. The force goes both ways: what blocks one stops the other. Nothing slips or jumps, and they pass through each other.`] : []),
    ],
    decorative: [
      ...(shown.length > 0 ? [`Only seen, nothing touches them: ${shown.join(', ')}.`] : []),
      ...(partly.length > 0 ? [`Details that are only seen: those of ${partly.map(({ name }) => name).join(', ')}.`] : []),
      ...scene.items.filter(({ upright }) => upright).map(({ name }) => `The balance of ${name}: it is kept upright, whatever happens.`),
      ...(carried.length > 0 ? [`The hand that carries ${carried.join(', ')}: it is not there, and has no limit of force.`] : []),
      ...traces.map(({ by }) => `The line that ${nameOf(by)} leaves: it is drawn, takes no ink and holds nothing back.`),
      `The light${scene.lights.length > 0 ? ' and the lamps: nothing here says how bright they really are' : ''}, the colors and the camera.`,
      ...scene.items.flatMap(({ name, note }) => (note ? [`${name}: ${note}`] : [])),
    ],
  };
}

/** A scene in a world of its own. */
export function createScenePlay(b3: Box3D, scene: Staged): ScenePlay {
  const jointed = (scene.joints?.length ?? 0) > 0;
  const world = new b3.World({ gravity: { x: 0, y: -GRAVITY, z: 0 }, ...(jointed && { contactHertz: JOINTED.contactHertz }) });
  let stage: Stage | null = null;
  let alive = true;
  const destroy = () => {
    if (!alive) return;
    alive = false;
    try {
      world.destroy();
    } finally {
      stage?.free();
      world.delete();
    }
  };
  try {
    stage = createStage(world, scene);
  } catch (error) {
    destroy();
    throw error;
  }
  const { before, drive, hear, after, nowS, done, busy, pose, shot, hold, letGo, jointValue, ink, report } = stage;
  return {
    step() {
      before();
      for (let part = 0; part < (jointed ? JOINTED.parts : 1); part++) {
        if (jointed) drive(STEP_S / JOINTED.parts);
        world.step(jointed ? STEP_S / JOINTED.parts : STEP_S, jointed ? JOINTED.subSteps : SUB_STEPS);
        hear();
      }
      after();
    },
    nowS, done, busy, pose, shot, hold, letGo, jointValue, ink, report, destroy,
  };
}

/** Plays a scene to its end without drawing it. Throws when it takes longer than `mostMs`: the file is not trusted. */
export function runScene(b3: Box3D, scene: Staged, mostMs = 30_000): SceneReport {
  const play = createScenePlay(b3, scene);
  const until = Date.now() + mostMs;
  try {
    while (!play.done()) {
      play.step();
      if (Date.now() > until) throw new Error(`The scene is too heavy: after ${mostMs / 1000} s of work, only ${rounded(play.nowS(), 1)} s of it were played. Use fewer or simpler things.`);
    }
    return play.report();
  } finally {
    play.destroy();
  }
}
