/**
 * The joints of a scene: pivots and slides, with their stops, springs, friction and motors, and the links by which one follows another.
 *
 * How the parts of a mechanism go is worked out here, for all of them at once, and each one is exactly where its joints and its links
 * say. Box3D has no links, and it solves one joint after the other: a motor on a light crank would feel the heavy part that hangs on it
 * too late, and run away. What Box3D says is what the parts meet. Where one touches something, its joint there is lent its share of the
 * inertia and of the effort that the mechanism has behind it, with the room that it has, and what comes of that is taken back here.
 *
 * A link is imposed: no teeth and no cam touch anything. But its force is worked out, and goes both ways, so that what holds a
 * follower back holds back what leads it. What is linked passes through what it is linked to.
 */

import type { Body, World } from 'box3d-wasm/standard';
import { Vector3 } from 'three';
import { camCurve } from '../model/camCurve';
import { movedBy, nameFrom, type SceneJoint } from '../model/sceneFile';
import { createAxle, createPart, goes, knock, middleOf, ofOne, seenAt, seenGoing, sizeOf, weigh, type Axle, type Bears, type Found, type Part } from './axle';
import { GRAVITY } from './beamStress';
import type { Pose } from './box3dWorld';
import { at, AXES, balanced, dot, inverse, motionOf, NONE, placeOf, plus, product, RAD, same, sum, times, together, transposed, turnBetween, turnBy, vec, type Motion } from './motion';

/** With joints, a step is cut in so many parts of so many sub-steps. Contacts are as stiff as Box3D takes them then: they give way as the parts are light, and those of a mechanism are. */
export const JOINTED = { parts: 4, subSteps: 8, contactHertz: 1000 };
/** Of a speed that a force gives to a body over a part of a step, the share that already counts for how far it goes in it: Box3D changes the speed first, then the place, in each sub-step. */
export const COUNTS = (JOINTED.subSteps + 1) / (2 * JOINTED.subSteps);
/** What pushes along the joints answers each other this many times at most, until no speed changes. What would take turns for longer, as a motor and the stop that it is at, is solved at once then. */
const ROUNDS = 60;
const SETTLED = 1e-9;
/** At the top of a cam, nothing that pushes on the follower moves it. For Box3D, it is so many times heavier then, and held by this much. */
const IMMOVABLE = { times: 1e4, effort: 1e6 };
/** In Box3D, joints give way until they bear a new load. This much is left to them, and they keep this share of it from one part of a step to the next: were it all taken back at once, what stands on them would hop. */
const GIVES = { m: 0.002, keeps: 0.96 };
/** Of all that a joint moves, its own item is at least this share in Box3D. It solves one joint after the other, and what is lighter would not get to move the rest. */
const LIGHTEST = 0.25;
/** A joint is at its stop this near to it, in radians or meters. */
const AT_STOP = 1e-4;
/** In Box3D, a joint that is this near to its speed, as a share of it, goes as it was told. */
const AS_TOLD = 0.01;
/** One that holds what it bears is only helped when it lacks this share of its speed: Box3D does not tell well how much that help was. */
const HELD_BACK = 0.5;
/** For how many parts of a step more one is helped that was held back. */
const HELPS = 2;
/** And one that gets to another speed is there early, by up to so many times what it gains: nothing pushes it on then. */
const EARLY = 3;
/** Something really meets what it is near when that changes how the mechanism goes by this share. Less comes from how Box3D counts. */
const MEETS = 1e-3;
/** When what carries parts turns with them, they may win this much in a part of a step, and what it gives them. */
const WINS = 1.001;
/** What goes round in a loop, and would lose more than this share of what is in it from one place to the next, is stuck there. */
const JAMS = 0.9;
/** What is slower than this hardly goes, in radians or meters for a second. */
const GOES = 0.02;
/** What comes faster than this, in meters for a second, hits a part. Slower, it only pushes it. */
const HITS = 0.1;
/** Two of a group that hit something as fast as this, in meters for a second, in the same part of a step or in the next one: only after that does the one feel what the other one met. */
const STRIKES = { ms: 0.1, parts: 2 };
/** Nothing here goes that fast, in radians or meters for a second, unless what was worked out is wrong. */
const WILD = 1e4;
/** In a loop, to turn by 1 radian counts as much as to go this far. */
const TURN_M = 0.05;
/** A hand goes to where the pointer is as fast as this share of the way in a second, no faster than that, and gives no more on a crank. */
const HAND = { perS: 20, fastest: { pivot: 1440 * RAD, slide: 1 }, mostN: 20 };
const SPRING_DAMPING = 0.1;
/** What touches a part is in it as far as a spring would give way on which that part swings this often, in radians for a second, and twice as often on what never moves. It counts once it lasts for a step: a hit is over before. */
const CONTACT = { swings: (2 * Math.PI * 60 * JOINTED.parts * JOINTED.subSteps) / 8, lasts: JOINTED.parts };
/** Box3D lets nothing turn farther than this in one of its steps, in radians, nor go faster than this, in meters for a second. What is this near to it may be held back. */
export const FASTEST = { turn: Math.PI / 4, goMS: 400, nearly: 0.9 };
/** What is faster than this cannot be followed from one part of a step to the next. */
const FOLLOWS = {
  /** How often a spring swings in a second: up to there, its swings are right to 4 %. */
  swings: 20,
  /** How far from where its slope says a cam takes its follower, as a share of all its way. Any farther, and it would be over a rise before that costs anything. */
  cam: 0.02,
  /** How far what carries the parts turns, in radians. */
  carried: 0.2,
  /** The share of a speed that was taken away in all, to keep things from winning some. */
  slowed: 0.01,
};
/** What goes farther than this in a part of a step may be past something before that is felt. Box3D stops it in front of that: then it goes less than this share of its way. */
export const JUMPS = { m: 0.005, share: 0.95 };
/** A joint whose halves come farther apart than this has a load that it cannot take: what it does then says little. */
const APART_M = 0.002;
/** A motor is only stalled when it has been for this long. */
const LATELY_S = 0.5;

const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));

/** Which items go together, from 1 on: those whose joints follow each other, or the same one. They would stand in each other's way, and it is the link that says how they go. */
export function chainsOf(joints: readonly SceneJoint[]): Map<string, number> {
  const leads = (joint: SceneJoint): SceneJoint => (joint.follows ? leads(joints.find(({ id }) => id === joint.follows!.joint)!) : joint);
  const chains = new Map<string, number>();
  for (const joint of joints) if (!chains.has(movedBy(joint))) chains.set(movedBy(joint), joints.indexOf(leads(joint)) + 1);
  return chains;
}

/** What can go by itself: a joint that follows nothing, or along and about each axis of the world, something loose that joints hang on. */
type Free = { part: Part; motion?: Motion } & Bears;
type Aim = { goal: number; least: number; most: number };
/** Brings a joint to a speed, with an impulse for each part of a step that stays between two limits. `by`: what it gives. */
type Push = { axle: Axle; stops: boolean; aim: (seconds: number) => Aim; by: number } & Aim;
/** `farM`: all the way of a cam, in meters or radians. `leaps`: it went by too fast to be followed. */
type Linked = { follower: Axle; leader: Axle; at: (value: number) => number; slope: (value: number) => number; farM: number; leaps: boolean };
/** `among`: how many springs feel each other. `gives`: its knock in this part of a step. `holds`: how much heavier it makes what it pushes, for all that pushes too. `swings`: how often in a second, when that was too fast to be followed. */
type Spring = { axle: Axle; among: number; gives: number; holds: number; swings: number };

export type JointResult = {
  id: string;
  item: string;
  /** Of how far it is: 0 is where it started. */
  unit: 'degrees' | 'meters';
  end: number;
  lowest: number;
  highest: number;
  /** Of a joint that closes a loop: the most its two halves came apart. */
  apartM?: number;
  /** Its efforts in N·m for a pivot, in N for a slide, and its speeds for a second, at the end: what it was told and what it does. */
  motor?: { effort: number; peak: number; most: number; told: number; speed: number };
  /** The effort that goes through the link at the end. */
  follows?: { joint: string; effort: number; source: 'formula' };
  source: 'physics';
};

export type Mechanism = {
  /** Right before some events, that may push its items or let go of them. */
  listen(): void;
  /** Before each part of a step, of so many seconds. */
  drive(seconds: number): void;
  /** After it. `touches`: what moves and an item touches, or is about to; null when it touches nothing at all. */
  read(touches: (id: string) => readonly Body[] | null): void;
  /** Gives a motor another speed, in degrees or meters for a second. */
  tell(id: string, speed: number): void;
  /** The user has it in hand, this far from its axis, and wants it there, in radians or meters. About an axis, it goes there by the shorter way. */
  hold(id: string, value: number, reachM: number): void;
  letGo(id: string): void;
  held(): boolean;
  /** In radians or meters. */
  value(id: string): number;
  /** Where its joints have an item: where it is seen, and measured. Without one for what no joint moves. */
  place(id: string): Pose | undefined;
  /** What the motor of a joint gave over all of the last half second, how far apart the ends of its way were, and how far it was told to go, in the units of the results. */
  lately(id: string): { effort: number; went: number; toGo: number };
  /** Whether one cannot go without the other feels it: they never meet. */
  together(one: string, other: string): boolean;
  /** The farthest that what an item met pushed it out of the place where its joints hold it, in meters. */
  shoved(id: string): number;
  /** How far something was in it that it bore for a while, in meters, and how much it bore there, in newtons. */
  sunk(id: string): { byM: number; bearsN: number };
  /** Whether an item goes aside when it is hit: it is on a joint, and not at the stop that it is pushed to. */
  givesWay(id: string): boolean;
  /** What could not be worked out as it was asked for, in sentences that go on from a "But". Nothing that comes of it is sure. */
  doubts(): string[];
  results(): JointResult[];
  /** Gives back its handles. The world goes first. */
  free(): void;
};

export function createMechanism(world: World, joints: readonly SceneJoint[], find: (id: string) => Found): Mechanism {
  const handles: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(handle: T): T => (handles.push(handle), handle);
  const room = keep(world.createBody({ type: 'static' }));
  const found = new Map<string, Part | null>();
  const partOf = (id: string): Part | null => {
    if (!found.has(id)) {
      const what = find(id);
      found.set(id, what.moves ? createPart(id, what, what.moves) : null);
    }
    return found.get(id)!;
  };
  const hangs = new Map<Part, Axle>();
  const axles = joints.map((joint) => {
    const item = partOf(movedBy(joint))!;
    const axle = createAxle(world, joint, { a: joint.on === undefined ? room : find(joint.on).body, on: joint.on === undefined ? null : partOf(joint.on), item, closes: hangs.has(item), keep });
    if (!axle.closes) hangs.set(item, axle);
    return axle;
  });
  const named = new Map(axles.map((axle) => [axle.joint.id, axle]));
  /** What a part hangs on, one after the other, and itself first. */
  const upFrom = (part: Part): Part[] => {
    const on = hangs.get(part)?.on;
    return on ? [part, ...upFrom(on)] : [part];
  };
  const rootOf = (part: Part): Part => upFrom(part).at(-1)!;
  for (const part of hangs.keys()) for (const up of upFrom(part)) hangs.get(up)?.parts.add(part);
  // What hangs on another one comes after it.
  const tree = [...hangs.values()].sort((a, b) => upFrom(a.item).length - upFrom(b.item).length);
  const closing = axles.filter(({ closes }) => closes);
  const moving = [...found.values()].filter((part) => part !== null);
  const roots = moving.filter((part) => !hangs.has(part));

  const links = axles.flatMap((follower): Linked[] => {
    const { follows } = follower.joint;
    if (!follows) return [];
    const leader = named.get(follows.joint)!;
    return [{ follower, leader, ...wayOf(follower), leaps: false }];
  });
  const depthOf = (axle: Axle): number => ((link) => (link ? 1 + depthOf(link.leader) : 0))(links.find(({ follower }) => follower === axle));
  links.sort((a, b) => depthOf(a.follower) - depthOf(b.follower));
  /** Joints that cannot go without each other, by a link or round a loop, and parts that feel each other. */
  const tied = together(axles, [
    ...links.map(({ follower, leader }) => [follower, leader] as const),
    ...closing.flatMap((axle) => [axle.item, axle.on].flatMap((end) => (end ? upFrom(end) : [])).flatMap((part) => (hangs.has(part) ? [[axle, hangs.get(part)!] as const] : []))),
  ]);
  const near = together(moving, [...axles.flatMap(({ item, on }) => (on ? [[item, on] as const] : [])), ...axles.flatMap((axle) => [...tied.get(axle)!].map((one) => [axle.item, one.item] as const))]);

  const sprung = axles.filter(({ joint }) => joint.spring);
  const springs = sprung.map((axle): Spring => ({ axle, among: sprung.filter(({ item }) => near.get(axle.item)!.has(item)).length, gives: 0, holds: 0, swings: 0 }));
  const pushes = axles.flatMap(pushesOf);
  const motorOf = (axle: Axle) => pushes.find((push) => push.axle === axle)!;
  const leading = tree.filter(({ joint }) => !joint.follows).map((axle): Free & { axle: Axle } => ({ part: axle.item, axle, bore: [0, 0], holds: 0 }));
  const adrift = new Map(roots.map((part) => [part, [...AXES.map((axis) => ({ go: axis, spin: NONE.spin })), ...AXES.filter((axis) => !part.upright || axis.y > 0).map((axis) => ({ go: NONE.go, spin: axis }))].map((motion): Free => ({ part, motion, bore: [0, 0], holds: 0 }))]));

  let free: Free[] = [];
  /** How fast each free way goes, and how fast it will at the end of this part of a step if nothing is met. */
  let speeds: Float64Array = new Float64Array(0);
  let end = speeds;
  /** How fast each part went right before some events. */
  let heard: Map<Part, Motion> | null = null;
  /** What each free way has to move, with each other one, and how fast each one gets for a knock along each other one. Then the same over a part of a step, in which stiff springs hold back. */
  let masses = speeds;
  let answers = speeds;
  let gains = speeds;
  /** What going round with what carries them changed of the speeds in the last part of a step. */
  let swung: Float64Array | null = null;
  /** What brings back together the halves of joints that close a loop, out of how far apart they are, and how fast they go apart for 1 of each free way. */
  let loops: { back: Float64Array; rows: Float64Array; apart: Float64Array } | null = null;
  let partS = 1;
  /** How often what pushes could not be balanced, and of each set of parts, whether it got stuck while it was going, and how much of its speed was taken away. */
  let unbalanced = 0;
  const stuck = new Set<Set<Part>>();
  /** Of each group, two that hit something at the same time. */
  const struck = new Map<Set<Axle>, string[]>();
  const slowed = new Map<Set<Part>, number>();
  /** What touches something and what that is, all that feels it, and the joints that move what touches. */
  let touching = new Map<Part, readonly Body[]>();
  let touched = new Set<Part>();
  let meets = new Set<Axle>();

  const along = (part: Part, by: ArrayLike<number>): Motion => sum(...part.ways.map((way, i) => [way, by[i]!] as const));
  /** What knocks on the parts are along each free way. */
  const felt = (knockOf: (part: Part) => Motion): Float64Array => {
    const knocks = moving.map(knockOf);
    return Float64Array.from(free, (_, i) => moving.reduce((all, part, k) => all + dot(part.ways[i]!, knocks[k]!), 0));
  };
  const carry = () => {
    for (const root of roots) root.carried = root.loose() ? NONE : motionOf(root.body);
    for (const { item, on } of tree) item.carried = on ? at(on.carried, item.middle.clone().sub(on.middle)) : NONE;
  };

  const layOut = () => {
    const had = new Map(free.map((way, i) => [way, speeds[i]!]));
    swung = null;
    free = [...leading, ...roots.filter((root) => root.loose()).flatMap((root) => adrift.get(root)!)];
    // What is let go of starts at rest.
    speeds = Float64Array.from(free, (way) => had.get(way) ?? 0);
    leading.forEach(({ axle }, i) => (axle.row = Float64Array.from(free, (_, k) => (k === i ? 1 : 0))));
  };
  /** Puts each part where its joints say, and works out how all can go from there. */
  const stand = () => {
    for (const { follower, leader, at: goal, slope } of links) {
      const by = slope(leader.value);
      follower.value = goal(leader.value);
      follower.row = leader.row.map((one) => one * by);
    }
    for (const root of roots) {
      if (!root.loose()) Object.assign(root, placeOf(root.body));
      weigh(root);
      root.ways = free.map(({ part, motion }) => (motion && part === root ? motion : NONE));
    }
    for (const axle of tree) {
      const { item, on, row } = axle;
      axle.seat();
      weigh(item);
      const [own, arm] = [goes(axle, item), on ? item.middle.clone().sub(on.middle) : null];
      item.ways = free.map((_, i) => sum([own, row[i]!], [on ? at(on.ways[i]!, arm!) : NONE, 1]));
    }
    carry();
    const count = free.length;
    const heavy = moving.map((part) => part.ways.map((way) => knock(part, way)));
    masses = Float64Array.from({ length: count ** 2 }, (_, k) => moving.reduce((all, part, n) => all + dot(part.ways[Math.floor(k / count)]!, heavy[n]![k % count]!), 0));
    answers = inverse(masses, count);
    loops = null;
    if (closing.length > 0) {
      const flat = ({ go, spin }: Motion) => [go.x, go.y, go.z, spin.x * TURN_M, spin.y * TURN_M, spin.z * TURN_M];
      const all = 6 * closing.length;
      const rows = new Float64Array(all * count);
      const apart = closing.flatMap((axle, n) => {
        const gap = axle.measure();
        const { item, on, axis, point, kind } = axle;
        axle.row = Float64Array.from(free, (_, i) => {
          const parts = sum([at(item.ways[i]!, point.clone().sub(item.middle)), 1], [on ? at(on.ways[i]!, point.clone().sub(on.middle)) : NONE, -1]);
          const lets = kind === 'pivot' ? parts.spin : parts.go;
          const goesBy = lets.dot(axis);
          // Only what the joint does not let go is to be held.
          lets.addScaledVector(axis, -goesBy);
          flat(parts).forEach((by, k) => (rows[(6 * n + k) * count + i] = by));
          return goesBy;
        });
        return flat(gap);
      });
      const give = times(answers, transposed(rows, all, count), count);
      const stiff = times(rows, give, count);
      // Some directions hold the same thing twice, or nothing.
      const least = 1e-9 * Math.max(...Array.from({ length: all }, (_, k) => stiff[k * all + k]!), Number.MIN_VALUE);
      for (let k = 0; k < all; k++) stiff[k * all + k]! += least;
      const back = times(give, inverse(stiff, all), all);
      answers = plus(answers, times(back, transposed(give, count, all), all), -1);
      loops = { back, rows, apart: Float64Array.from(apart) };
    }
    gains = answers;
    answer();
  };
  const answer = () => {
    for (const axle of axles) {
      axle.answer = times(gains, axle.row, free.length);
      axle.eases = product(axle.row, axle.answer);
    }
  };
  /**
   * What a spring gives in a part of a step comes from where it is at its start, as long as that is no more than what stops the part that
   * it pushes: more would throw it back and forth, farther each time. What is over that is worked out with where the part gets to, and
   * for all that pushes, the part is so much heavier then. So it comes to rest where it should, however stiff the spring is.
   */
  const stretch = (seconds: number) => {
    for (const spring of springs) {
      const { axle, among } = spring;
      const { stiff, drag, force } = springOf(axle);
      const own = 1 / (axle.eases * among);
      // What slows it down is half of it from before and half from after, or it would slow down more than it should.
      const over = { stiff: Math.max(0, stiff - own / seconds ** 2), drag: Math.max(drag / 2, drag - own / seconds) };
      const gives = axle.eases > 0;
      spring.gives = gives ? (force - over.stiff * seconds * axle.speed) * seconds : 0;
      spring.holds = gives ? (over.drag + over.stiff * seconds) * seconds : 0;
      const swings = Math.sqrt(stiff * axle.eases) / (2 * Math.PI);
      if ((over.stiff > 0 || swings > FOLLOWS.swings) && (axle.joint.spring!.damping ?? SPRING_DAMPING) < 1) spring.swings = Math.max(spring.swings, swings);
    }
    const count = free.length;
    for (const { axle: { row }, holds } of springs) {
      if (holds === 0) continue;
      const by = times(gains, row, count);
      const share = 1 / (1 / holds + product(row, by));
      gains = gains.map((one, k) => one - by[Math.floor(k / count)]! * by[k % count]! * share);
    }
    if (gains !== answers) answer();
  };
  const goOn = (by: Float64Array) => {
    leading.forEach(({ axle }, i) => (axle.value += by[i]!));
    for (const root of roots) {
      const { go, spin } = sum(...free.flatMap(({ part, motion }, i) => (motion && part === root ? [[motion, by[i]!] as const] : [])));
      root.turn = turnBy(spin).multiply(root.turn).normalize();
      root.at = go.add(root.middle).sub(root.center.clone().applyQuaternion(root.turn));
    }
  };
  /** How much faster and which other way each part goes, for a second, while the free ways keep their speeds: it goes round with what holds it, and along its cam. */
  const swerves = (seconds: number): Map<Part, Motion> => {
    const rows = new Map(leading.map(({ axle }) => [axle, axle.row]));
    for (const { follower, leader, slope } of links) rows.set(follower, rows.get(leader)!.map((one) => one * slope(leader.value + product(leader.row, speeds) * seconds)));
    const all = new Map<Part, Motion>(roots.map((root) => [root, NONE]));
    /** How a point goes that stays on something which goes round so, and swerves so. */
    const onIt = (now: Motion, swerve: Motion, arm: Vector3): Vector3 => at(swerve, arm).go.add(now.spin.clone().cross(now.spin.clone().cross(arm)));
    for (const { item, on, kind, axis, point, row, joint: { follows } } of tree) {
      const [now, swerve] = on ? [on.now, all.get(on)!] : [NONE, NONE];
      const faster = axis.clone().multiplyScalar(follows ? product(plus(rows.get(hangs.get(item)!)!, row, -1), speeds) / seconds : 0);
      const across = now.spin.clone().cross(axis).multiplyScalar(product(row, speeds));
      const arm = (to: Vector3) => (on ? to.clone().sub(on.middle) : new Vector3());
      if (kind === 'slide') {
        all.set(item, { go: onIt(now, swerve, arm(item.middle)).addScaledVector(across, 2).add(faster), spin: swerve.spin });
        continue;
      }
      const spin = swerve.spin.clone().add(across).add(faster);
      all.set(item, { go: onIt(now, swerve, arm(point)).add(onIt(item.now, { go: NONE.go, spin }, item.middle.clone().sub(point))), spin });
    }
    return all;
  };
  /** Twice what is in each set of parts that feel each other, as they go. Only what pushes changes it. */
  const energies = (): Map<Set<Part>, number> => {
    const pushed = times(masses, speeds, free.length);
    const all = new Map<Set<Part>, number>();
    free.forEach(({ part }, i) => all.set(near.get(part)!, (all.get(near.get(part)!) ?? 0) + speeds[i]! * pushed[i]!));
    return all;
  };
  /** Tells Box3D how a part goes. */
  const goesOn = (part: Part) => {
    part.now = sum([part.carried, 1], [along(part, speeds), 1]);
    if (!part.loose()) return;
    part.body.setLinearVelocity(vec(part.now.go));
    part.body.setAngularVelocity(vec(part.now.spin));
  };
  /** And where each part is. */
  const write = () => {
    // Box3D would never come back from a place that is not a number, and the page would freeze.
    const wild = speeds.findIndex((one) => !(Math.abs(one) < WILD));
    if (wild >= 0) throw new Error(`"${hangs.get(free[wild]!.part)?.joint.id ?? free[wild]!.part.id}" goes faster and faster, and cannot be worked out. Give its motor less effort, or its parts more weight.`);
    const gives = tree.map((axle) => {
      if (!touched.has(axle.item) || !axle.item.loose()) return NONE;
      const { go, spin } = axle.gives();
      const arm = Math.max(...[axle.item, axle.on].map((end) => (end ? end.middle.distanceTo(axle.point) : 0)));
      return { go: go.multiplyScalar(GIVES.keeps).clampLength(0, GIVES.m), spin: spin.multiplyScalar(GIVES.keeps).clampLength(0, GIVES.m / Math.max(arm, GIVES.m)) };
    });
    for (const root of roots) root.put = { at: root.at, turn: root.turn };
    tree.forEach((axle, i) => (axle.item.put = axle.placed(axle.on?.put ?? axle.fixed, gives[i]!)));
    for (const part of moving) {
      goesOn(part);
      if (!part.loose()) continue;
      const { x, y, z, w } = part.put.turn;
      part.body.setTransform(vec(part.put.at), { x, y, z, w });
      const fast = !touched.has(part) && (part.now.go.length() + part.now.spin.length() * sizeOf(part)) * partS > JUMPS.m;
      if (fast !== part.fast) part.body.setBullet((part.fast = fast));
    }
    for (const part of moving) part.seen = {};
    for (const axle of axles) axle.speed = product(axle.row, speeds);
  };
  layOut();
  stand();
  write();

  /** How far Box3D let something go that feels nothing yet, as a share of its way: it stops what is fast in front of what it would go through. What turns faster than it can be followed tells nothing. */
  const share = (part: Part): number => {
    if (Math.max(part.now.spin.length(), part.due.spin.length()) * partS > FASTEST.turn) return 1;
    const is = seenAt(part);
    const { go, spin } = sum([part.now, partS * (1 - COUNTS)], [part.due, partS * COUNTS]);
    // Its middle tells it best. What turns about that has to say how far it turned, which is only known to a tenth when it turns about another axis too.
    if (go.length() > JUMPS.m / 10) return middleOf(part, is).sub(middleOf(part, part.put)).dot(go) / go.lengthSq();
    return turnBetween(part.put.turn, is.turn).dot(spin) / (0.9 * spin.lengthSq());
  };
  /** In Box3D, this joint goes as it was told, or comes short of it while it is pushed on: what it was lent held against all that it met. A stop always does. */
  const held = ({ lends, rests, spare, off, due, speed }: Axle, by: number): boolean => lends && !rests && (spare === IMMOVABLE.effort || !(by * off > 0 && Math.abs(off) > AS_TOLD * (Math.abs(due) + Math.abs(due - speed))));
  /**
   * How fast the free ways get for what the parts met, or how far with what moved them. Until what stands behind them is shared out, it may
   * count for more than one: together they may stop what goes, and not throw it back. `share`: how much of a speed counts.
   */
  const takenBack = (knocks: ReadonlyMap<Part, Motion>, goal: Float64Array, share: number): Float64Array => {
    const ones = tree.map((axle) => ({ axle, by: [...axle.parts].reduce((by, part) => by + dot(goes(axle, part), knocks.get(part) ?? NONE), 0) }));
    const through = () => ones.reduce((all, { axle, by }) => plus(all, axle.row, by), new Float64Array(free.length));
    // What hits all that hangs on something loose moves that, and its joints with it.
    const drifts = adrift.size > 0 ? times(gains, plus(felt((part) => knocks.get(part) ?? NONE), through(), -1), free.length) : null;
    for (const group of new Set(tied.values())) {
      if (group.size < 2) continue;
      const among = ones.filter(({ axle }) => group.has(axle));
      const shares = among.map(({ axle, by }) => -by * product(axle.row, goal));
      const inIt = Float64Array.from(free, ({ part }, i) => (group.has(hangs.get(part)!) ? goal[i]! : 0));
      const most = Math.max(product(inIt, times(masses, inIt, free.length)), ...shares);
      const taken = shares.reduce((a, b) => a + b, 0);
      if (taken > most) for (const one of among) one.by *= most / taken;
    }
    const gets = times(gains, through(), free.length);
    // What held goes on as it was told, also while the others are thrown back, as far as what is left of what it was lent allows.
    const rests = ones.filter(({ axle, by }) => held(axle, by)).map(({ axle }) => ((rest) => ({ axle, by: 0, goal: 0, least: -rest, most: rest }))(Math.max(0, axle.spare - Math.abs(axle.lent())) * partS * share));
    return answered(rests, drifts ? plus(gets, drifts) : gets);
  };
  /** How much slower parts that are heavier in Box3D than they really are make all go there, out of what each of them lacks to go along with what carries it. */
  const lagging = (lacks: ReadonlyMap<Part, Motion>): Motion[] => {
    const ways = [...tree.map((axle) => moving.map((part) => (axle.parts.has(part) ? goes(axle, part) : NONE))), ...free.flatMap(({ motion }, i) => (motion ? [moving.map((part) => part.ways[i]!)] : []))];
    const heavy = ways.map((way) => way.map((one, k) => (one === NONE ? NONE : knock(moving[k]!, one))));
    const weights = Float64Array.from({ length: ways.length ** 2 }, (_, n) => {
      const [way, other] = [ways[Math.floor(n / ways.length)]!, heavy[n % ways.length]!];
      return moving.reduce((all, part, k) => (way[k] === NONE || other[k] === NONE ? all : all + part.heavier * dot(way[k]!, other[k]!)), 0);
    });
    const lack = Float64Array.from(ways, (way) => moving.reduce((all, part, k) => all + dot(way[k]!, lacks.get(part) ?? NONE), 0));
    const by = times(inverse(weights, ways.length), lack, ways.length);
    return moving.map((_, k) => sum(...ways.map((way, i) => [way[k]!, by[i]!] as const)));
  };
  /** Lets all that pushes act on how the free ways go, each one answering the others until none changes any more. */
  const answered = (all: readonly (Aim & { axle: Axle; by: number })[], from: Float64Array): Float64Array => {
    // While a cam keeps its follower still, nothing that pushes on that one moves anything.
    const acting = all.filter(({ axle }) => moves(axle));
    let now = from;
    for (let round = 0; round < ROUNDS; round++) {
      let changed = 0;
      for (const push of acting) {
        const { row, answer, eases } = push.axle;
        const more = within(push.by + (push.goal - product(row, now)) / eases, push.least, push.most) - push.by;
        push.by += more;
        changed = Math.max(changed, Math.abs(more) * eases);
        now = plus(now, answer, more);
      }
      if (changed <= SETTLED) return now;
    }
    const each = (of: (push: (typeof acting)[number]) => number) => Float64Array.from(acting, of);
    const gets = Float64Array.from({ length: acting.length ** 2 }, (_, k) => product(acting[Math.floor(k / acting.length)]!.axle.row, acting[k % acting.length]!.axle.answer));
    const found = balanced(gets, each(({ axle, goal }) => goal - product(axle.row, from)), each(({ least }) => least), each(({ most }) => most), each(({ by }) => by));
    if (!found) {
      unbalanced++;
      return now;
    }
    return acting.reduce((speeds, push, i) => plus(speeds, push.axle.answer, (push.by = found[i]!)), from);
  };
  /** Nothing goes past a stop, whatever it met. Out of how far the free ways go, or how fast they do once they are as far as `gone`. */
  const stopped = (from: Float64Array, { gone, seconds }: { gone?: Float64Array; seconds: number }): Float64Array =>
    answered(pushes.filter(({ stops }) => stops).map((push) => ({ ...push, by: 0, goal: push.aim(seconds).goal - (gone ? product(push.axle.row, gone) / seconds : 0) })), from);
  /** How far or how fast a joint goes for 1 of another one of its group. And whether it goes the same way, also where a cam keeps the other one still. */
  const ratio = (of: Axle, to: Axle) => product(of.row, to.answer) / to.eases;
  const sameWay = (of: Axle, to: Axle) => Math.sign(product(of.row, to.answer));
  /** What some effort on a joint gives one way at most, over what is given already. What gives all that it may has not got to its speed, and would not hold anything back. And what presses on a stop can hold something else. */
  const more = ({ axle, stops, most, by }: Push, to: Axle, way: 1 | -1): number => {
    const gives = by * way * sameWay(axle, to);
    return stops ? Math.max(0, -gives) : Math.abs(by) < most ? most - gives : 0;
  };
  /** How far a joint can go back and forth, until it or another one of its group is at a stop. */
  const roomOf = (axle: Axle, seconds: number): [number, number] =>
    pushes.filter(({ axle: one, stops }) => stops && tied.get(axle)!.has(one)).reduce<[number, number]>(([low, high], { axle: one, goal, most }) => {
      const by = ratio(one, axle);
      const far = (goal * seconds) / by;
      // A stop that pushes forward is behind, also when something is a hair past it.
      return most > 0 === by > 0 ? [Math.max(low, Math.min(far, 0)), high] : [low, Math.min(high, Math.max(far, 0))];
    }, [-Infinity, Infinity]);
  /** How fast all that is loose and near its parts goes past them or at them, along the way that the joint moves them there. */
  const comesAt = (axle: Axle): number[] =>
    [...touching].filter(([part]) => axle.parts.has(part)).flatMap(([part, bodies]) => bodies.map((body) => {
      const arm = new Vector3().copy(body.getWorldCenterOfMass()).sub(part.middle);
      const along = at(goes(axle, part), arm).go.normalize();
      return new Vector3().copy(body.getLinearVelocity()).sub(at(part.now, arm).go).dot(along);
    }));
  /** It is still, at a stop, and nothing that it meets takes it away from there. Before it is still, it would throw back what comes. */
  const isSolid = (axle: Axle, seconds: number): boolean => {
    if (!moves(axle) || [speeds, end].some((one) => Math.abs(product(axle.row, one)) > SETTLED)) return false;
    const [low, high] = roomOf(axle, seconds);
    const toStop = (way: number) => (way < 0 ? low > -AT_STOP : high < AT_STOP);
    const bears = keepsOn(axle);
    return (toStop(-1) || toStop(1)) && (bears === 0 || toStop(bears)) && comesAt(axle).every((speed) => Math.abs(speed) < HITS || toStop(speed));
  };
  /** Whether it gets to something that may move, and that this slows it down: it bears much more than before. */
  const strikes = (axle: Axle): boolean => {
    const [now, before] = axle.bore;
    if (!meets.has(axle) || Math.abs(now) < 2 * Math.abs(before) || Math.abs(axle.off) < AS_TOLD * Math.abs(axle.due)) return false;
    const speed = Math.abs(axle.due) * (axle.kind === 'pivot' ? goes(axle, axle.item).go.length() + sizeOf(axle.item) : 1);
    return speed > STRIKES.ms && [...touching].some(([part, bodies]) => axle.parts.has(part) && bodies.length > 0);
  };
  /** What of the effort that a follower was lent goes through its link: its own stop bears the rest. */
  const linked = (axle: Axle): number => {
    const atItsStop = pushes.some(({ axle: one, stops, most, goal }) => one === axle && stops && most > 0 === axle.way > 0 && Math.abs(goal) * partS < AT_STOP);
    return axle.holds / partS + (atItsStop ? axle.way * Math.min(Math.abs(axle.lent()), axle.rests ? axle.spare : 0) : axle.lent());
  };
  const weighs = (axle: Axle): number => [...axle.parts].reduce((all, part) => all + ofOne(axle, part), 0);
  /**
   * What stands behind a joint counts once. When others of its group meet something too, each one gets a share of it, by what it bears, and
   * what they weigh themselves is there already. Or each jaw of a grip would press with all that its motor has.
   */
  const standsBehind = (axle: Axle): number => {
    if (!moves(axle)) return Infinity;
    const others = [...tied.get(axle)!].filter((one) => meets.has(one) && besides(one, axle)).map((one) => ({ bears: boreOf(one) * Math.abs(ratio(one, axle)), weighs: weighs(one) * ratio(one, axle) ** 2 }));
    const bears = boreOf(axle);
    const all = others.reduce((sum, one) => sum + one.bears, bears);
    // Before anything was met, they are all alike.
    const share = all > 0 ? bears / all : 1 / (1 + others.length);
    const left = others.reduce((rest, one) => rest - one.weighs * (one.bears < bears ? one.bears / bears : 1), 1 / axle.eases - weighs(axle));
    return share * Math.max(0, left);
  };
  /** How many times heavier the item of a joint is with all that stands behind it. And when what hangs on it weighs much more, enough for Box3D to solve that. */
  const heavierWith = (axle: Axle): number => {
    const { item, on, solid } = axle;
    const [behind, own] = [solid ? Infinity : standsBehind(axle), ofOne(axle, item)];
    const most = within(Math.max(1 + behind / own, (LIGHTEST * (weighs(axle) + behind)) / own), 1, IMMOVABLE.times);
    if (!on) return most;
    // What holds it takes it along: that way, it is to weigh no more than all that goes there.
    const arm = item.middle.clone().sub(on.middle);
    const taken = on.ways.reduce((all, way, i) => ((along) => all + dot(along, knock(item, along)) * gains[i * free.length + i]!)(at(way, arm)), 0);
    return Math.min(most, 1 + 1 / taken);
  };

  /** What the item of a joint bears itself, in newtons: what its joint holds, without what hangs on it. */
  const loadOn = (axle: Axle): number => {
    const holds = (one: Axle) => one.bears().addScaledVector(one.axis, one.kind === 'slide' ? one.holds / partS : 0);
    return tree.reduce((all, one) => (one.on === axle.item ? all.sub(holds(one)) : all), holds(axle)).length();
  };

  return {
    listen() {
      heard = new Map(moving.map((part) => [part, part.loose() ? motionOf(part.body) : NONE]));
    },
    drive(seconds) {
      partS = seconds;
      // What an event did since the last part of a step: it pushed something, let go of something, or carries it another way.
      const knocked = heard && new Map([...heard].map(([part, was]) => [part, part.loose() ? sum([motionOf(part.body), 1], [was, -1]) : NONE]));
      heard = null;
      if (roots.some((root) => root.loose() !== free.some(({ part }) => part === root))) {
        layOut();
        stand();
        write();
      }
      const before = new Map(moving.map((part) => [part, part.carried]));
      carry();
      if (knocked || roots.some((root) => !same(before.get(root)!, root.carried))) {
        const events = felt((part) => sum([knock(part, knocked?.get(part) ?? NONE), part.heavier], [knock(part, sum([before.get(part)!, 1], [part.carried, -1])), part.loose() ? 1 : 0]));
        speeds = plus(speeds, times(answers, events, free.length));
        // All that hangs together goes on with it from here, or Box3D would have a hit where there was none.
        moving.forEach(goesOn);
      }

      // How fast all goes at the end of this part: with the weights and the springs, then with all that pushes.
      stretch(seconds);
      const given = felt(({ massKg }) => ({ go: new Vector3(0, -GRAVITY * massKg * seconds, 0), spin: new Vector3() }));
      for (const { axle, gives } of springs) axle.row.forEach((one, i) => (given[i]! += one * gives));
      // When several joints of a group touch something, none of them has all that pushes there: what each one bears counts as a weight on it, and it holds just that.
      for (const axle of tree) {
        axle.shares = meets.has(axle) && [...tied.get(axle)!].some((one) => one !== axle && meets.has(one));
        axle.holds = axle.shares ? -keepsOn(axle) : 0;
        if (axle.holds !== 0) axle.row.forEach((one, i) => (given[i]! -= one * axle.holds));
      }
      // And so does what they all hang on, when it is loose.
      const sharing = new Set(tree.filter(({ holds }) => holds !== 0).map(({ item }) => near.get(item)!));
      free.forEach((one, i) => one.motion && (given[i]! -= one.holds = sharing.has(near.get(one.part)!) ? -keepsOn(one) : 0));
      end = plus(speeds, times(gains, given, free.length));
      for (const push of pushes) Object.assign(push, push.aim(seconds), { by: 0 });
      // What a group presses on can hold it back with all that it bore, each joint with its share. It stops it then, and never throws it back, as a weight would.
      const pressing = [...new Set(tied.values())].flatMap((group) => {
        const ones = tree.filter((axle) => group.has(axle) && moves(axle)).map((axle) => ({ axle, more: boreMore(axle) })).filter(({ more }) => more !== 0);
        const most = ones.reduce((all, { axle, more }) => all + more * ratio(axle, ones[0]!.axle), 0);
        return most === 0 ? [] : [{ ones, all: most, axle: ones[0]!.axle, by: 0, goal: 0, least: Math.min(0, most), most: Math.max(0, most) }];
      });
      end = answered([...pushes, ...pressing], end);
      for (const { ones, all, by } of pressing) for (const { axle, more } of ones) axle.holds -= more * (by / all);

      for (const axle of tree) {
        axle.solid = meets.has(axle) && isSolid(axle, seconds);
        const heavier = meets.has(axle) ? heavierWith(axle) : 1;
        if (Math.abs(heavier / axle.item.heavier - 1) > 1e-3) axle.item.weigh((axle.item.heavier = heavier));
      }
      const change = plus(end, speeds, -1);
      const swerve = swerves(seconds);
      const lacks = new Map<Part, Motion>();
      for (const part of moving) {
        if (!part.loose()) {
          part.due = part.carried;
          continue;
        }
        const [all, turns] = [along(part, change), swerve.get(part)!];
        part.due = sum([part.now, 1], [all, 1], [turns, seconds]);
        // What is heavier than it is gets what it takes to go along its own joint as it should, and is carried along by what holds it.
        const [axle, extra] = [hangs.get(part), part.heavier - 1];
        const own = axle && extra > 0 ? sum([goes(axle, part), extra * product(axle.row, change)]) : NONE;
        if (own !== NONE) lacks.set(part, knock(part, sum([all, extra], [own, -1])));
        const { go, spin } = knock(part, sum([all, 1], [own, 1], [turns, part.heavier * seconds]));
        const swings = part.now.spin.clone().cross(part.now.spin.clone().applyMatrix3(part.turning)).multiplyScalar(part.heavier);
        part.body.applyForce(vec(go.divideScalar(seconds)), vec(middleOf(part, part.put)), true);
        part.body.applyTorque(vec(spin.divideScalar(seconds).add(swings)), true);
      }

      const pushed = (part: Part | null, { go, spin }: Motion, by: number, from: Part) => {
        if (by === 0 || !part?.loose()) return;
        part.body.applyForce(vec(go.clone().multiplyScalar(by / seconds)), vec(middleOf(from, from.put)), true);
        part.body.applyTorque(vec(spin.clone().multiplyScalar(by / seconds)), true);
      };
      for (const { kind, item, on, axis, holds } of tree) {
        const way = kind === 'pivot' ? { go: NONE.go, spin: axis } : { go: axis, spin: NONE.spin };
        pushed(item, way, holds, item);
        pushed(on, way, -holds, item);
      }
      for (const { part, motion, holds } of free) if (motion) pushed(part, motion, holds, part);

      if (lacks.size > 0) {
        const lags = lagging(lacks);
        moving.forEach((part, k) => part.loose() && (part.due = sum([part.due, 1], [lags[k]!, -1])));
      }

      for (const axle of tree) {
        axle.hold(touched.has(axle.item));
        // What a floor holds up, it holds up through the joints of what stands on it.
        const standsOn = touched.has(axle.item) && adrift.has(rootOf(axle.item)) && rootOf(axle.item).loose();
        axle.due = axle.along(axle.on?.due ?? NONE, axle.item.due);
        if (!meets.has(axle) && !standsOn) {
          axle.lend();
          continue;
        }
        if (axle.solid) {
          Object.assign(axle, { rests: false, spare: IMMOVABLE.effort });
          axle.lend({ speed: 0, most: IMMOVABLE.effort, room: [-Infinity, Infinity] });
          continue;
        }
        // A motor holds against what hits it from that moment on, and not from the next part of a step on.
        const fastest = axle.needs ? 0 : comesAt(axle).reduce((most, speed) => (Math.abs(speed) > Math.abs(most) ? speed : most), 0);
        if (Math.abs(fastest) > HITS) Object.assign(axle, { needs: true, pushed: fastest });
        const group = tied.get(axle)!;
        const room = roomOf(axle, seconds);
        const way = (axle.way = axle.pushed < 0 ? 1 : -1);
        const spare = Math.min(IMMOVABLE.effort, pushes.filter(({ axle: one }) => group.has(one)).reduce((all, push) => all + more(push, axle, way) * Math.min(Math.abs(ratio(push.axle, axle)), IMMOVABLE.effort), 0) / seconds);
        // A stop holds whatever it takes, as long as no motor gets away from there, and so does a cam where its follower stays still. In Box3D a stop is a spring, so what is pushed onto it is held here.
        const atStop = (way > 0 ? room[0] > -AT_STOP : room[1] < AT_STOP) && (axle.due + axle.pushed) * way + spare * seconds * axle.eases <= 0;
        const firm = atStop || !moves(axle);
        // But it only holds. At the speed of a motor that is too weak, it would throw up what lies there.
        axle.rests = firm && moves(axle) && axle.due * way > 0;
        axle.spare = firm && !axle.rests ? IMMOVABLE.effort : spare;
        axle.lend({ speed: axle.rests ? 0 : axle.due, most: !axle.needs ? 0 : firm ? IMMOVABLE.effort : spare, room });
      }
    },
    read(touches) {
      const was = touched;
      touching = new Map(moving.flatMap((part) => ((bodies) => (bodies ? [[part, bodies] as const] : []))(touches(part.id))));
      touched = new Set([...touching.keys()].flatMap((part) => [...near.get(part)!]));
      meets = new Set(tree.filter((axle) => [...touching.keys()].some((part) => axle.parts.has(part))));
      // What touched nothing went as it was worked out, and Box3D is not asked.
      const met = moving.filter((part) => part.loose() && (touched.has(part) || was.has(part)));
      for (const axle of tree) {
        if (!touched.has(axle.item)) Object.assign(axle, { needs: false, needed: 0, pushed: 0, presses: false });
        else {
          // What is near something and is not held back needs no more than it gets: it would go too fast, and push all the others.
          const gains = axle.due - axle.speed;
          axle.off = axle.goes() - axle.due;
          const without = axle.off - (axle.shares ? 0 : axle.lent() * partS * axle.eases);
          const needs = Math.abs(without) > (axle.shares ? HELD_BACK : AS_TOLD) * (Math.abs(axle.due) + Math.abs(gains)) && !(without * gains > 0 && Math.abs(without) < EARLY * Math.abs(gains));
          // Once it was held back, it is helped for a little longer: what it pushed away comes back, and would slow it down each time.
          if (needs || axle.needed === 0) axle.pushed = without;
          // Without any help it is held back at once: what it presses on gives way just a little.
          axle.presses = axle.shares && needs && !axle.needs;
          axle.needs = needs || (axle.needed > 0 && !axle.shares);
          axle.needed = needs ? HELPS : Math.max(0, axle.needed - 1);
        }
      }
      const from = speeds;
      // When they are carried round, half of what that changes in this part counts already, which is as much as it was in the last one. What pushes answers that with what it has left.
      let far: Float64Array = (swung ? answered(pushes.map((push) => ({ ...push })), plus(end, swung, 1 / 2)) : end).map((one) => one * partS);
      for (const part of moving) part.met = met.includes(part) ? knock(part, sum([seenGoing(part), part.heavier], [part.due, -part.heavier])) : NONE;
      free.forEach((one, i) => one.motion && (one.bore = touched.has(one.part) ? [moving.reduce((by, part) => by + dot(part.ways[i]!, part.met), 0) - one.holds, one.bore[0]] : [0, 0]));
      for (const axle of tree) axle.bore = meets.has(axle) ? [[...axle.parts].reduce((by, part) => by + dot(goes(axle, part), part.met), 0) - axle.holds - axle.lent() * partS, axle.bore[0]] : [0, 0];
      for (const axle of tree) axle.struck = strikes(axle) ? STRIKES.parts : Math.max(0, axle.struck - 1);
      for (const axle of tree) if (axle.struck === STRIKES.parts) for (const one of tied.get(axle)!) if (one.struck > 0 && besides(one, axle)) struck.set(tied.get(axle)!, tree.filter((some) => some === one || some === axle).map(({ item }) => item.name));
      const lost = met.length > 0 ? takenBack(new Map(met.map((part) => [part, part.met])), end, 1) : null;
      speeds = lost ? plus(end, lost) : end;
      // What is only near something goes as far as if it were not.
      if (lost?.some((one, i) => Math.abs(one) > MEETS * (Math.abs(end[i]!) + Math.abs(from[i]!)))) {
        const off = new Map<Part, Motion>();
        for (const part of met) {
          const is = seenAt(part);
          const went: Motion = { go: middleOf(part, is).sub(middleOf(part, part.put)), spin: turnBetween(part.put.turn, is.turn) };
          off.set(part, knock(part, sum([went, part.heavier], [part.now, -part.heavier * partS * (1 - COUNTS)], [part.due, -part.heavier * partS * COUNTS])));
        }
        far = Float64Array.from(free, ({ part }, i) => partS * (met.includes(part) ? from[i]! + COUNTS * (end[i]! - from[i]!) : end[i]!));
        far = stopped(plus(far, takenBack(off, far, partS * COUNTS)), { seconds: 1 });
        speeds = stopped(speeds, { gone: far, seconds: partS });
      }
      // What Box3D stopped in front of something waits there, with all that goes with it, and meets that in the next part of a step.
      for (const part of moving) {
        const by = part.fast && part.loose() && !touched.has(part) ? within(share(part), 0, 1) : 1;
        const waited = part.waits;
        part.waits = by < JUMPS.share && !waited;
        part.jumps ||= by < JUMPS.share && waited;
        if (part.waits) far = far.map((one, i) => (near.get(free[i]!.part) === near.get(part) ? one * by : one));
      }
      // Half way each time, or two that want it all would take it in turns. Only what was needed counts.
      for (const axle of tree) axle.used = (axle.used + (axle.needed === HELPS && axle.spare > 0 ? Math.min(1, Math.abs(axle.lent()) / axle.spare) : 0)) / 2;

      const last = moving.map((part) => ({ ways: part.ways, had: knock(part, part.now), has: knock(part, sum([part.carried, 1], [along(part, speeds), 1])) }));
      const before = axles.map(({ value }) => value);
      const had = energies();
      goOn(far);
      stand();
      if (loops) {
        goOn(times(loops.back, loops.apart, loops.apart.length).map((by) => -by));
        stand();
        for (const axle of closing) axle.apart = Math.max(axle.apart, axle.measure().go.length());
        speeds = plus(speeds, times(loops.back, times(loops.rows, speeds, free.length), loops.apart.length), -1);
      }
      for (const link of links) {
        const [led, was] = [link.leader, link.follower].map((axle) => before[axles.indexOf(axle)]!) as [number, number];
        link.leaps ||= Math.abs(link.follower.value - was - link.slope(led) * (link.leader.value - led)) > FOLLOWS.cam * link.farM;
      }
      // As the parts turn about each other, what they have in them takes other speeds.
      const turned = moving.map((part, k) => sum([knock(part, sum([part.carried, 1], [along(part, speeds), 1])), 1], [last[k]!.has, -1]));
      const takes = Float64Array.from(free, (_, i) => moving.reduce((all, part, k) => all + (dot(part.ways[i]!, turned[k]!) + dot(last[k]!.ways[i]!, turned[k]!)) / 2, 0));
      const swings = times(answers, takes, free.length).map((one) => -one);
      swung = moving.some(({ carried }) => carried.spin.lengthSq() > 0) ? swings : null;
      speeds = plus(speeds, swings);
      // Going round wins and loses nothing. Half of the way from before and half from after wins a little each time, and that would add up.
      const rights = new Map([...energies()].map(([set, has]) => {
        const was = had.get(set)!;
        const turns = Math.max(0, ...[...set].map(({ carried }) => carried.spin.length())) * partS;
        if (turns === 0) {
          if (was * (1 - JAMS) <= has) return [set, has > 0 ? Math.sqrt(was / has) : 1] as const;
          // What hardly goes may be anywhere.
          if (axles.some(({ item, value }, i) => set.has(item) && Math.abs(value - before[i]!) > GOES * partS)) stuck.add(set);
          return [set, 1] as const;
        }
        // What carries it all gives it some when it turns, as it throws things outward: no more than this.
        const most = was * (WINS + turns) + turns * [...set].reduce((all, part) => all + dot(part.carried, knock(part, part.carried)), 0);
        const keeps = has > most ? Math.sqrt(most / has) : 1;
        slowed.set(set, (slowed.get(set) ?? 0) + (turns > FOLLOWS.carried ? 1 : 1 - keeps));
        return [set, keeps] as const;
      }));
      speeds = speeds.map((one, i) => one * rights.get(near.get(free[i]!.part)!)!);
      for (const part of moving) {
        const [axle, on] = [hangs.get(part), touching.get(part)];
        const firm = part.massKg * part.heavier * (CONTACT.swings * (on?.length === 0 ? 2 : 1)) ** 2;
        part.sinks = [axle && on && part.loose() ? loadOn(axle) / firm : 0, ...part.sinks].slice(0, CONTACT.lasts);
        const sinks = part.sinks.length < CONTACT.lasts ? 0 : Math.min(...part.sinks);
        if (sinks > part.sunk) Object.assign(part, { sunk: sinks, bearsN: sinks * firm });
      }
      for (const part of touched) {
        if (!part.loose() || !hangs.has(part)) continue;
        const is = seenAt(part);
        part.shoved = Math.max(part.shoved, middleOf(part, is).distanceTo(part.middle) + turnBetween(is.turn, part.turn).length() * sizeOf(part));
        if (part.now.spin.length() * partS > FASTEST.turn) part.whirls = Math.max(part.whirls, part.now.spin.length() / (2 * Math.PI));
      }
      write();
      moving.forEach((part, k) => (part.takes = sum([knock(part, part.now), 1], [last[k]!.had, -1], [part.met, -1], [{ go: new Vector3(0, GRAVITY * part.massKg * partS, 0), spin: new Vector3() }, 1])));

      axles.forEach((axle, i) => (axle.pace = (axle.value - before[i]!) / partS));
      for (const axle of axles) {
        axle.lowest = Math.min(axle.lowest, axle.value);
        axle.highest = Math.max(axle.highest, axle.value);
        if (!axle.joint.motor) continue;
        // Of what was lent, the share that the joints of its group took.
        const motor = motorOf(axle);
        const gave = [...tied.get(axle)!].reduce((all, one) => all + one.used * more(motor, one, one.way) * one.way * sameWay(axle, one), motor.by);
        axle.effort = Math.min(motor.most, Math.abs(gave)) / partS;
        axle.peak = Math.max(axle.peak, axle.effort);
        axle.lately.push({ value: axle.value, effort: axle.effort, told: axle.told });
        if (axle.lately.length > LATELY_S / partS + 1.5) axle.lately.shift();
      }
    },
    tell(id, speed) {
      const axle = named.get(id)!;
      axle.told = speed * (axle.kind === 'pivot' ? RAD : 1);
    },
    hold(id, value, reachM) {
      const axle = named.get(id)!;
      axle.held = { value, most: axle.kind === 'pivot' ? HAND.mostN * reachM : HAND.mostN };
    },
    letGo: (id) => void (named.get(id)!.held = null),
    held: () => axles.some(({ held }) => held),
    value: (id) => named.get(id)!.value,
    place(id) {
      const part = found.get(id);
      if (!part) return undefined;
      const { x, y, z, w } = part.turn;
      return { position: vec(part.at), rotation: { x, y, z, w } };
    },
    lately(id) {
      const { kind, lately } = named.get(id)!;
      const unit = kind === 'pivot' ? RAD : 1;
      const mean = (of: (one: (typeof lately)[number]) => number) => lately.reduce((all, one) => all + of(one), 0) / Math.max(1, lately.length);
      const [low, high] = lately.reduce(([low, high], { value }) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity]);
      return { effort: mean(({ effort }) => effort), went: Math.max(0, high - low) / unit, toGo: (mean(({ told }) => Math.abs(told)) * Math.max(0, lately.length - 1) * partS) / unit };
    },
    together: (one, other) => ((set) => set !== undefined && set === near.get(found.get(other)!))(near.get(found.get(one)!)),
    shoved: (id) => found.get(id)?.shoved ?? 0,
    sunk: (id) => ({ byM: found.get(id)?.sunk ?? 0, bearsN: found.get(id)?.bearsN ?? 0 }),
    givesWay: (id) => ((part) => part?.loose() === true && hangs.has(part) && part.heavier < IMMOVABLE.times)(found.get(id)),
    doubts() {
      const first = (set: Set<Part>) => axles.find(({ item }) => set.has(item))!.item.name;
      const inMm = (meters: number) => Number((meters * 1000).toFixed(1));
      return [
        ...closing.filter(({ apart }) => apart > APART_M).map(({ joint, apart }) => `the joint ${nameFrom(joint.id)} came ${inMm(apart)} mm apart: the parts do not go round together`),
        ...springs.filter(({ swings }) => swings > 0).map(({ axle: { joint }, swings }) => `the spring of ${nameFrom(joint.id)} swings ${Math.round(swings)} times a second, which is too fast to be followed: where it comes to rest is right, and how it swings is not. With a \`damping\` of 1 it does not swing`),
        ...links.filter(({ leaps }) => leaps).map(({ follower: { item } }) => `the cam that moves ${item.name} goes by too fast to be followed, and what it takes to go over it is not sure`),
        ...moving.filter(({ jumps }) => jumps).map(({ name }) => `${name} goes so fast that it may have gone through something`),
        ...moving.filter(({ whirls }) => whirls > 0).map(({ name, whirls }) => `${name} turns ${Math.round(whirls)} times a second next to something, which is too fast to be followed`),
        ...[...struck.values()].map((both) => `${both.join(' and ')} hit something at the same moment, and share what goes with them: how fast each thing goes on from there is not sure`),
        ...[...stuck].map((set) => `what goes round with ${first(set)} got stuck while it was going, or is too fast to be followed`),
        ...[...slowed].filter(([, share]) => share > FOLLOWS.slowed).map(([set]) => `what carries ${first(set)} turns too fast to be followed`),
        ...(unbalanced > 0 ? ['what pushes on the joints could not be balanced at each moment'] : []),
      ];
    },
    results() {
      // From the last follower up to what leads them all.
      const through = new Map<Axle, number>();
      for (const { follower } of [...links].reverse()) {
        const own = [...follower.parts].reduce((all, part) => all + dot(goes(follower, part), part.takes), 0) - springOf(follower).force * partS - pushes.reduce((all, { axle, by }) => all + (axle === follower ? by : 0), 0);
        const led = links.reduce((all, one) => all + (one.leader === follower ? one.slope(follower.value) * through.get(one.follower)! : 0), 0);
        through.set(follower, own + led + linked(follower) * partS);
      }
      return axles.map((axle) => {
        const { joint, kind, value, lowest, highest, closes, apart, effort, peak, told, pace } = axle;
        const unit = kind === 'pivot' ? RAD : 1;
        return {
          id: joint.id, item: movedBy(joint), unit: kind === 'pivot' ? 'degrees' : 'meters', end: value / unit, lowest: lowest / unit, highest: highest / unit,
          ...(closes && { apartM: apart }),
          ...(joint.motor && { motor: { effort, peak, most: mostOf(joint), told: told / unit, speed: pace / unit } }),
          ...(joint.follows && { follows: { joint: joint.follows.joint, effort: Math.abs(through.get(axle)!) / partS, source: 'formula' as const } }),
          source: 'physics' as const,
        };
      });
    },
    free: () => handles.splice(0).forEach((handle) => handle.delete()),
  };
}

/** Whether neither of two joints moves the item of the other one. */
const besides = (one: Axle, other: Axle): boolean => !one.parts.has(other.item) && !other.parts.has(one.item);
const boreOf = ({ bore: [now, before] }: Bears): number => Math.max(Math.abs(now), Math.abs(before));
/** What a joint bears: what it met in both of the last two parts of a step, or was given to hold and still meets. A hit is over in one. */
const keepsOn = ({ bore: [now, before], holds }: Bears): number => {
  const both = (one: number, other: number) => (one * other > 0 ? Math.min(Math.abs(one), Math.abs(other)) : 0);
  return Math.sign(now) * Math.max(both(now, before), both(now, -holds));
};
/** How much more one that presses on something bore a part of a step before the last one, when it may have had some help. */
const boreMore = ({ bore: [, before], holds, presses }: Axle): number => (presses && before * (before + holds) > 0 ? before + holds : 0);
/** A cam keeps its follower still at its top and at its bottom. */
const moves = (axle: Axle): boolean => axle.eases * ofOne(axle, axle.item) > SETTLED;
const mostOf = (joint: SceneJoint): number => ('pivot' in joint ? joint.motor?.mostNm : joint.motor?.mostN) ?? 0;
/** What pushes along a joint: first its motor or the hand of the user, last its stops, that have the last word. */
function pushesOf(axle: Axle): Push[] {
  const { joint, kind } = axle;
  const push = (stops: boolean, aim: Push['aim']): Push => ({ axle, stops, aim, by: 0, goal: 0, least: 0, most: 0 });
  const atMost = (goal: number, most: number): Aim => ({ goal, least: -most, most });
  const friction = 'pivot' in joint ? joint.frictionNm : joint.frictionN;
  const limits = 'pivot' in joint ? joint.limitsDeg?.map((deg) => deg * RAD) : joint.limitsM;
  const toHand = (to: number) => (kind === 'pivot' ? Math.atan2(Math.sin(to - axle.value), Math.cos(to - axle.value)) : to - axle.value);
  /** Lets it go as far as there is room. `side`: which way it pushes, and it never pulls. */
  const stop = (to: number, side: 1 | -1) => push(true, (seconds) => ({ goal: (to - axle.value) / seconds, least: side > 0 ? 0 : -Infinity, most: side > 0 ? Infinity : 0 }));
  return [
    ...(joint.motor || joint.byHand
      ? [push(false, (seconds) => (axle.held ? atMost(within(toHand(axle.held.value) * HAND.perS, -HAND.fastest[kind], HAND.fastest[kind]), axle.held.most * seconds) : atMost(axle.told, mostOf(joint) * seconds)))]
      : []),
    ...(friction ? [push(false, (seconds) => atMost(0, friction * seconds))] : []),
    ...(limits ? [stop(limits[0]!, 1), stop(limits[1]!, -1)] : []),
  ];
}

/** What the spring of a joint gives for each radian or meter, for each of them in a second, and now. */
function springOf({ joint, value, speed, eases }: Axle): { stiff: number; drag: number; force: number } {
  if (!joint.spring || eases === 0) return { stiff: 0, drag: 0, force: 0 };
  const [stiff, rest] = 'pivot' in joint ? [joint.spring!.nmPerDeg / RAD, (joint.spring!.restDeg ?? 0) * RAD] : [joint.spring!.nPerM, joint.spring!.restM ?? 0];
  const drag = 2 * (joint.spring.damping ?? SPRING_DAMPING) * Math.sqrt(stiff / eases);
  return { stiff, drag, force: -(stiff * (value - rest) + drag * speed) };
}

/** Where a follower is for each place of what it follows, and how fast that changes, in radians and meters. */
function wayOf({ joint, kind }: Axle): Pick<Linked, 'at' | 'slope' | 'farM'> {
  const { ratio, perTurnM, cam } = joint.follows!;
  const unit = kind === 'pivot' ? RAD : 1;
  if (cam) {
    const curve = camCurve(cam);
    const places = cam.map(([, place]) => place);
    return { at: (value) => curve.at(value / RAD) * unit, slope: (value) => (curve.slope(value / RAD) * unit) / RAD, farM: (Math.max(...places) - Math.min(...places)) * unit || Infinity };
  }
  const by = ratio ?? perTurnM! / (2 * Math.PI);
  return { at: (value) => value * by, slope: () => by, farM: Infinity };
}
