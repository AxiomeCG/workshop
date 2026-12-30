/** Plays what a hand is asked to do, act by act, and says how it went: how deep it was in what it touched, and what it could not do. */

import type { World } from 'box3d-wasm/standard';
import { Matrix4, type Box3, Quaternion, Vector3 } from 'three';
import type { Joint, Vec3 } from '../model/assemblySchema';
import { gripsOf, handEndS, secondsOf, type Angles, type Grip, type HandAct, type HandScript } from '../model/handScript';
import { easeInOutCubic } from '../model/stepAnimation';
import { STEP_S, type Pose } from './box3dWorld';
import { createHandBody, inHand, type HandBody, type Side } from './handBody';
import { roomBox, type Room } from './contactPieces';
import { createHandProbe, skinOf, surfaceOf, type Depth, type Felt } from './handProbe';
import { FINGERS, FIST_DEG, JOINTS_OF, nameOfBone, PALM } from './handShape';

/** A script with the grips it names, out of the library. */
export type ReadyHand = { script: HandScript; grips: ReadonlyMap<string, Grip> };

/** Deeper than this, the hand goes through a thing. */
export const THROUGH_MM = 1;
/** The middle of the palm, in millimeters from the wrist. */
const PALM_AT: Vec3 = [1, -17, 60];
/** An act that says nothing of its force. */
const USUAL = { fingerN: 5, armN: 12 };
/** What the wrist turns with, for each newton of the arm, on a hand of 185 mm. */
const TURNS_M = 0.12;
/** The arm meets something when it pulls with this share of its force and yet goes much slower than it is asked to, for some steps. */
const MEETS = { share: 0.4, slower: 0.4, steps: 4 };
/** Its first contact with the model is looked for when something of it is as near as this, and told from where its skin is against it, if it gets there soon. */
const MEETS_M = 0.003;
const AGAINST = { withinM: 0.001, soonS: 0.5 };
/** A flat hand is on its point when the skin of it this near to the middle of its palm is on something, for a hand of 185 mm. */
const FLAT_M = 0.02;
/** The way to a second grip: first to where that one starts from. */
const FIRST_LEG = 0.45;
/** The shares of a release: the hand opens on its way to where it came in, then finds where that is now, and goes back with the rest. */
const OPENS = 0.35;
const FINDS = 0.15;
/** How far from the point to hold a grip may close, for a hand of 185 mm. */
const NEAR_M = 0.025;
/** The fingers have closed on something when the skin of one of them is this near to it. */
const TOUCHES_M = 0.002;
const CLOSES_S = 0.7;
/** What is held stays this near to where it was once the fingers had closed, for a hand of 185 mm: farther, it has slipped out. */
const HOLDS_M = 0.03;
/** Between two looks at whether closing fingers have touched it, in steps. */
const LOOKS = 6;
/** How far a joint may be ahead of the hand that follows it, and how much of its way it may miss. */
const FOLLOW = { aheadRad: 0.4, aheadM: 0.04, missed: 0.15 };
/** An act that starts later than it is written by more than this is told. */
const LATE_S = 0.05;
/** After the last act. */
const RESTS_S = 0.5;
const SLEEPS_S = 3;
/** Around what the hand goes through. */
const ROOM_M = 0.02;

export type HandReport = {
  /** The deepest it was in each thing, the worst first. */
  depths: (Depth & { atS: number })[];
  /** What it could not do, and when. */
  problems: { atS: number; text: string }[];
  /** What is good to know, and is no failure. */
  notes: string[];
  /** What it touched first, and where, in the assembled model. Null when it touched nothing, or was not measured. */
  first: { id: string; name: string; bone: string; atS: number; atM: Vec3 } | null;
  /** Something of its place that it touched before anything of the model. */
  beside: string | null;
};

export type HandPlay = {
  before(): void;
  /** After each part of a step, with the share of it that is over: what it has met, and how deep it is. */
  hear(share: number): void;
  after(): void;
  /** Something is still to come, or has not come to rest. */
  busy(): boolean;
  pose(bone: string): Pose;
  bones: readonly string[];
  side: Side;
  scale: number;
  /** When the last act is over. It goes on with the time as long as one is not. */
  readonly lastS: number;
  angleDeg(joint: string): number;
  /** The model itself is in its fingers: it may lean, and does not fall. */
  holds(): boolean;
  report(): HandReport;
  free(): void;
};

/** What the hand can follow: where it turns or slides in the world, and how far it is. */
export type Followed = { joint: Joint; axis: Vector3; pivot: Vector3; value: () => number };

type Placed = { at: Vector3; turn: Quaternion };
const poseOf = ({ at: { x, y, z }, turn }: Placed): Pose => ({ position: { x, y, z }, rotation: { x: turn.x, y: turn.y, z: turn.z, w: turn.w } });
const placedOf = ({ position, rotation: { x, y, z, w } }: Pose): Placed => ({ at: new Vector3().copy(position), turn: new Quaternion(x, y, z, w) });
const between = (from: Placed, to: Placed, share: number): Placed => ({ at: from.at.clone().lerp(to.at, share), turn: from.turn.clone().slerp(to.turn, share) });
const back = ({ at, turn }: Placed, way: Vector3, byM: number): Placed => ({ at: at.clone().addScaledVector(way, -byM), turn });
/** A place as seen from a thing, and back. */
const seenFrom = (thing: Placed, { at, turn }: Placed): Placed => {
  const undo = thing.turn.clone().invert();
  return { at: at.clone().sub(thing.at).applyQuaternion(undo), turn: undo.multiply(turn) };
};
const putIn = (thing: Placed, { at, turn }: Placed): Placed => ({ at: at.clone().applyQuaternion(thing.turn).add(thing.at), turn: thing.turn.clone().multiply(turn) });
const about = ({ at, turn }: Placed, pivot: Vector3, axis: Vector3, angle: number): Placed => {
  const by = new Quaternion().setFromAxisAngle(axis, angle);
  return { at: at.clone().sub(pivot).applyQuaternion(by).add(pivot), turn: by.multiply(turn) };
};

/** A wrist such that a point of the hand is at `atM`, with this leading way and the thumb on that side. */
export function wristFor({ side, scale }: { side: Side; scale: number }, leads: Grip['leads'], atHandMm: Vec3, atM: Vec3, way: Vec3, thumb: Vec3): Placed {
  const ahead = new Vector3(...way).normalize();
  const x = new Vector3(...thumb).projectOnPlane(ahead).normalize().multiplyScalar(side === 'left' ? -1 : 1);
  const [y, z] = leads === 'palm' ? [ahead.clone().negate(), x.clone().cross(ahead.clone().negate())] : [ahead.clone().cross(x), ahead];
  const turn = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z));
  return { at: new Vector3(...atM).sub(inHand(side, scale).point(atHandMm).applyQuaternion(turn)), turn };
}

const sizeOf = ({ side = 'right', scale = 1 }: HandScript) => ({ side, scale });

/** Where the wrist is sent, act by act, as if nothing was in its way: for the room it needs, and for the camera. */
function wayOf({ script, grips }: ReadyHand, joints: readonly Joint[]): Placed[] {
  const size = sizeOf(script);
  const way: Placed[] = [];
  for (const act of script.acts) {
    const now = way.at(-1)!;
    if ('grip' in act) {
      const { atHandMm, leads, fromMm } = grips.get(act.grip)!;
      const there = wristFor(size, leads, atHandMm, act.atM, act.approach, act.thumb);
      way.push(back(there, new Vector3(...act.approach).normalize(), fromMm * 1e-3 * size.scale), there);
    } else if ('palm' in act) way.push(wristFor(size, 'palm', PALM_AT, act.palm.atM, act.palm.faces, act.palm.thumb));
    else if ('moveM' in act) way.push({ ...now, at: now.at.clone().add(new Vector3(...act.moveM)) });
    else if ('turnDeg' in act) way.push(about(now, act.aboutM ? new Vector3(...act.aboutM) : middleOf(now, size), new Vector3(...act.axis).normalize(), (act.turnDeg * Math.PI) / 180));
    else if ('follow' in act) {
      const joint = joints.find(({ id }) => id === act.follow)!;
      const axis = new Vector3(...joint.axis).normalize();
      way.push(joint.type === 'revolute' ? about(now, new Vector3(...joint.pivotM!), axis, goalOf(act) - joint.defaultM) : { ...now, at: now.at.clone().addScaledVector(axis, goalOf(act) - joint.defaultM) });
    }
  }
  return way;
}
const middleOf = ({ at, turn }: Placed, { side, scale }: { side: Side; scale: number }) => inHand(side, scale).point(PALM_AT).applyQuaternion(turn).add(at);
const goalOf = ({ toDeg, toM }: Extract<HandAct, { follow: string }>) => (toDeg !== undefined ? (toDeg * Math.PI) / 180 : toM!);

/** Around the wrist, the palm, the fingers, their tips and the thumb: x, y, z and how far, in millimeters. */
const BALLS: readonly (readonly [number, number, number, number])[] = [[0, 0, -20, 45], [0, -5, 50, 55], [0, -15, 105, 60], [0, -20, 155, 50], [55, -30, 70, 45]];
/** Between two places of its way. */
const LEGS = 6;

/** All that the hand may touch on its way is in there. */
export function handRoom(hand: ReadyHand, joints: readonly Joint[]): Room {
  const size = sizeOf(hand.script);
  const { point } = inHand(size.side, size.scale);
  const way = wayOf(hand, joints);
  const all = way.flatMap((to, i) => (i === 0 ? [to] : Array.from({ length: LEGS }, (_, k) => between(way[i - 1]!, to, (k + 1) / LEGS))));
  return {
    centers: all.flatMap(({ at, turn }) => BALLS.map(([x, y, z]) => point([x, y, z]).applyQuaternion(turn).add(at))),
    radiiM: all.flatMap(() => BALLS.map(([, , , around]) => around * 1e-3 * size.scale + ROOM_M)),
  };
}

/** Where it is seen. */
export const handBounds = (hand: ReadyHand, joints: readonly Joint[]): Box3 => roomBox(handRoom(hand, joints)).expandByScalar(-ROOM_M);

const each = (angles: Angles, visit: (joint: string, deg: number) => void) => {
  for (const finger of FINGERS) angles[finger]?.forEach((deg, i) => visit(JOINTS_OF[finger][i]!, deg));
};
const cm = (m: number) => `${Number((m * 100).toFixed(1))} cm`;
const said = (at: readonly number[]) => `[${at.join(', ')}]`;

type Options = {
  /** Of the joints that can be followed. */
  follow: (jointId: string) => Followed;
  /** Where the model is, or what one of its joints moves. */
  poseOf: (jointId: string | null) => Pose;
  /** What it may touch. */
  felt?: readonly Felt[];
  /** Whether to measure how deep it is in it, at every step. */
  measured?: boolean;
  /** Skin of another hand than the one of the kit. */
  skin?: Record<string, readonly number[]>;
};

export function createHandPlay(world: World, hand: ReadyHand, { follow, poseOf: poseOfModel, felt, measured = false, skin }: Options): HandPlay {
  const { script, grips } = hand;
  for (const name of gripsOf(script)) if (!grips.has(name)) throw new Error(`${name} is not in the library.`);
  const size = sizeOf(script);
  const { side, scale } = size;
  /** Later than what is written when an act had to wait for the one before it. */
  let lastS = handEndS(script);
  const waiting = [...script.acts];

  const [first] = script.acts as [HandAct];
  const startOf = (act: HandAct): Placed => {
    if (!('grip' in act)) return wristFor(size, 'palm', PALM_AT, ...(({ atM, faces, thumb }) => [atM, faces, thumb] as const)((act as Extract<HandAct, { palm: unknown }>).palm));
    const { atHandMm, leads, fromMm } = grips.get(act.grip)!;
    return back(wristFor(size, leads, atHandMm, act.atM, act.approach, act.thumb), new Vector3(...act.approach).normalize(), fromMm * 1e-3 * scale);
  };
  /** Where the arm holds the wrist now. */
  let target = startOf(first);
  const startAngles = new Map<string, number>();
  if ('grip' in first) each(grips.get(first.grip)!.ready, (joint, deg) => void startAngles.set(joint, deg));
  const body: HandBody = createHandBody(world, poseOf(target), size, startAngles, measured);
  const probe = felt && createHandProbe(body, felt, skinOf(side, scale, skin), () => surfaceOf(side, scale));
  let steps = 0;
  const nowS = () => steps * STEP_S;
  let gone: Map<string, Pose> | null = null;
  let asleep = false;
  let restsAtS = 0;

  const setArm = (mostN: number) => body.setArm(mostN, mostN * TURNS_M * scale);
  const bend = (angles: Angles, mostN: number) => each(angles, (joint, deg) => body.bend(joint, deg, mostN));
  // A hand holds itself open without any strength.
  bend(Object.fromEntries(FINGERS.map((finger) => [finger, JOINTS_OF[finger].map(() => 0)])), USUAL.fingerN);
  if ('grip' in first) bend(grips.get(first.grip)!.ready, grips.get(first.grip)!.mostN);
  setArm(USUAL.armN);

  type Motion = { path: (share: number) => Placed; fromS: number; forS: number; /** It stops at what it meets, from this share of its way on. */ stops?: { way: Vector3; from: number }; then?: (stopped: boolean) => void };
  let motion: Motion | null = null;
  let met = 0;
  /** Where the wrist was sent, and where it was, one step ago. */
  let before = { asked: target.at, really: target.at };
  /** What the last grip still has to do: its fingers close, then it is judged. */
  const later: { atS: number; run: () => void }[] = [];
  /** No act takes the place of another: a grip is over once it is judged, and what the arm does once it is done. Fingers may move while the arm goes on. */
  const isFor = (act: HandAct) => later.length === 0 && (!motion || (!motion.stops && ('curl' in act || 'bones' in act)));
  let firstMet: HandReport['first'] = null;
  let firstGapM = Infinity;
  let beside: string | null = null;
  const problems: HandReport['problems'] = [];
  const notes: string[] = [];
  const depths = new Map<string, Depth & { atS: number }>();
  /** Of the last grip: how it lets go. */
  let held: { grip: Grip; way: Vector3; /** Where the hand came to, and the way it came, as seen from what it holds. */ came?: { from: string | null; at: Placed; way: Vector3 }; /** One of its fingers has touched something. */ touched?: boolean; /** The hand as seen from the model, once closed: closing fingers draw it to the palm. */ closed?: Placed } | null = null;

  const placed = () => placedOf(body.pose(PALM));
  /** It leans on what sticks out, and the middle of the palm is on nothing: what it pushes is not what it was sent to. */
  const isAside = (atM: Vec3, { atHandMm }: Grip) => {
    const { at, turn } = placed();
    const middle = inHand(side, scale).point(atHandMm).applyQuaternion(turn).add(at);
    if (probe!.nearest(MEETS_M, { within: { at: middle, radiusM: FLAT_M * scale } })) return;
    const met = probe!.nearest(MEETS_M);
    if (met) notes.push(`At ${nowS().toFixed(1)} s the hand leans on “${met.name}”, ${Math.round(inModel(met.at).y * 1000)} mm high, ${cm(met.at.distanceTo(new Vector3(...atM)))} from the point it was sent to, ${said(atM)}: the middle of the palm touches nothing there. docs/hands.md says how to push the top of what has a wide foot.`);
  };
  const inModel = (at: Vector3) => seenFrom(placedOf(poseOfModel(null)), { at, turn: new Quaternion() }).at;
  const start = (act: HandAct) => {
    const [fromS, forS, from] = [nowS(), secondsOf(act), target];
    if (fromS - act.atS > LATE_S) notes.push(`What is at ${act.atS} s waited until ${fromS.toFixed(2)} s: the act before it was not over. A grip is over once its fingers have closed.`);
    if ('grip' in act) {
      const grip = grips.get(act.grip)!;
      const way = new Vector3(...act.approach).normalize();
      const there = wristFor(size, grip.leads, grip.atHandMm, act.atM, act.approach, act.thumb);
      const outside = back(there, way, grip.fromMm * 1e-3 * scale);
      const near = from.at.distanceTo(outside.at) < 1e-6;
      held = { grip, way };
      bend(grip.ready, grip.mostN);
      setArm(grip.armN);
      motion = {
        fromS, forS, stops: { way, from: near ? 0 : FIRST_LEG },
        path: (share) => (near ? between(outside, there, easeInOutCubic(share)) : share < FIRST_LEG ? between(from, outside, easeInOutCubic(share / FIRST_LEG)) : between(outside, there, easeInOutCubic((share - FIRST_LEG) / (1 - FIRST_LEG)))),
        then: (stopped) => {
          const now = placed();
          const gapM = there.at.clone().sub(now.at).dot(way);
          const before = probe?.before(way, 0.006);
          const short = stopped && gapM > NEAR_M * scale ? `The hand stopped ${cm(gapM)} before ${said(act.atM)}, against ${before ? `“${before}”` : 'something'}` : null;
          if (grip.close.length === 0) {
            if (short) problems.push({ atS: nowS(), text: `${short}. Change \`atM\`, \`approach\` or \`thumb\`` });
            else if (probe && before !== null && measured) isAside(act.atM, grip);
            else if (probe && before === null) problems.push({ atS: nowS(), text: `The palm touches nothing at ${said(act.atM)}: put \`atM\` on the face to push` });
            return;
          }
          // Of a handle that turns, it is the handle that is held.
          const next = script.acts.slice(script.acts.indexOf(act) + 1).find((one) => 'follow' in one || 'grip' in one);
          const from = next && 'follow' in next ? next.follow : null;
          const thing = placedOf(poseOfModel(from));
          held!.came = { from, at: seenFrom(thing, now), way: way.clone().applyQuaternion(thing.turn.clone().invert()) };
          const mostN = act.mostN ?? grip.mostN;
          for (const { afterS, deg } of grip.close) later.push({ atS: nowS() + afterS, run: () => bend(deg, mostN) });
          const closing = [...new Set(grip.close.flatMap(({ deg }) => FINGERS.filter((finger) => deg[finger])))].flatMap((finger) => JOINTS_OF[finger]);
          later.push({
            atS: nowS() + Math.max(...grip.close.map(({ afterS }) => afterS)) + CLOSES_S,
            run: () => {
              if (held) held.closed = seenFrom(placedOf(poseOfModel(null)), placed());
              if (probe && !probe.touches(closing, TOUCHES_M)) problems.push({ atS: nowS(), text: `${short ? `${short}, and its` : 'The'} fingers closed on nothing. ${short ? 'Change `atM`, `approach` or `thumb`' : `What is at ${said(act.atM)} is too thin for ${act.grip}, or it is beside it`}` });
            },
          });
        },
      };
    } else if ('palm' in act) {
      const { atM, faces, thumb } = act.palm;
      const there = wristFor(size, 'palm', PALM_AT, atM, faces, thumb);
      setArm(act.mostN ?? USUAL.armN);
      held = { grip: held?.grip ?? { atHandMm: PALM_AT, leads: 'palm', ready: {}, close: [], fromMm: 80, mostN: USUAL.fingerN, armN: USUAL.armN }, way: new Vector3(...faces).normalize() };
      motion = { fromS, forS, path: (share) => between(from, there, easeInOutCubic(share)) };
    } else if ('moveM' in act || 'turnDeg' in act) {
      setArm(act.mostN ?? USUAL.armN);
      const start = placed();
      const askedM = 'moveM' in act ? new Vector3(...act.moveM) : null;
      const path = askedM
        ? (share: number) => ({ ...from, at: from.at.clone().addScaledVector(askedM, easeInOutCubic(share)) })
        : 'turnDeg' in act
          ? ((pivot, axis, angle) => (share: number) => about(from, pivot, axis, angle * easeInOutCubic(share)))(act.aboutM ? new Vector3(...act.aboutM) : middleOf(from, size), new Vector3(...act.axis).normalize(), (act.turnDeg * Math.PI) / 180)
          : () => from;
      motion = {
        fromS, forS, path,
        then: () => {
          if (!askedM || askedM.length() < 1e-6) return;
          const goneM = placed().at.sub(start.at).dot(askedM.clone().normalize());
          if (goneM < askedM.length() * 0.7) notes.push(`At ${nowS().toFixed(1)} s the hand had moved by ${cm(Math.max(0, goneM))} of ${cm(askedM.length())}: ${act.mostN ?? USUAL.armN} N is not enough for more.`);
        },
      };
    } else if ('follow' in act) {
      const { joint, axis, pivot, value } = follow(act.follow);
      setArm(act.mostN ?? USUAL.armN);
      const [begins, goal] = [value(), goalOf(act)];
      const turns = joint.type === 'revolute';
      const ahead = turns ? FOLLOW.aheadRad : FOLLOW.aheadM;
      motion = {
        fromS, forS,
        path: (share) => {
          const asked = begins + (goal - begins) * easeInOutCubic(share);
          // It leans in for what is missing, and does not run away from what it holds.
          const by = asked - begins + Math.min(ahead, Math.max(-ahead, asked - value()));
          return turns ? about(from, pivot, axis, by) : { ...from, at: from.at.clone().addScaledVector(axis, by) };
        },
        then: () => {
          const missed = Math.abs(goal - value());
          if (missed <= Math.max(FOLLOW.missed * Math.abs(goal - begins), 1e-4)) return;
          const told = (one: number) => (turns ? `${Math.round((one * 180) / Math.PI)}°` : cm(one));
          problems.push({ atS: nowS(), text: `“${joint.name}” is at ${told(value())}, and the hand was to take it to ${told(goal)}: it lost it, or ${act.mostN ?? USUAL.armN} N is not enough` });
        },
      };
    } else if ('curl' in act) {
      for (const finger of FINGERS) if (act.curl[finger] !== undefined) bend({ [finger]: FIST_DEG[finger].map((deg) => deg * act.curl[finger]!) }, act.mostN ?? USUAL.fingerN);
    } else if ('bones' in act) bend(act.bones, act.mostN ?? USUAL.fingerN);
    else {
      const { grip, way, came } = held!;
      bend(grip.ready, Math.max(grip.mostN, USUAL.fingerN));
      const now = placed();
      // The arm lets go too: it leans on nothing.
      target = now;
      setArm(USUAL.armN);
      // What it held was drawn to the palm, or has moved: the hand goes out of it the way it came in. It looks where that is
      // when it lets go, and once more with its fingers open. In between it does not follow: what still hangs on a finger comes
      // along, and the two would run away.
      const wayOut = () => {
        const thing = came && placedOf(poseOfModel(came.from));
        return came && thing ? { at: putIn(thing, came.at), way: came.way.clone().applyQuaternion(thing.turn) } : { at: now, way };
      };
      const first = wayOut();
      let out: typeof first | null = null;
      motion = {
        fromS, forS,
        path: (share) => {
          if (share < OPENS) return between(now, first.at, easeInOutCubic(share / OPENS));
          out ??= wayOut();
          if (share < OPENS + FINDS) return between(first.at, out.at, easeInOutCubic((share - OPENS) / FINDS));
          return back(out.at, out.way, grip.fromMm * 1e-3 * scale * easeInOutCubic((share - OPENS - FINDS) / (1 - OPENS - FINDS)));
        },
      };
      held = null;
    }
  };

  return {
    side, scale, bones: body.bones,
    get lastS() {
      return lastS;
    },
    before() {
      // Something else has begun to move: it may come to the hand.
      if (asleep && world.getAwakeBodyCount() > 0) {
        asleep = false;
        restsAtS = nowS() + RESTS_S;
        body.setAwake(true);
      }
      if (gone || asleep) return;
      const dueS = nowS() + STEP_S / 2;
      for (const one of later.filter(({ atS }) => atS <= dueS)) {
        later.splice(later.indexOf(one), 1);
        one.run();
      }
      while (waiting[0] && waiting[0].atS <= dueS && isFor(waiting[0])) start(waiting.shift()!);
      if (motion) target = motion.path(Math.min(1, (nowS() + STEP_S - motion.fromS) / motion.forS));
      body.aim(poseOf(target), STEP_S);
      body.drive();
    },
    hear(share) {
      if (!measured || !probe || gone || asleep) return;
      const atS = nowS() + share * STEP_S;
      body.listen();
      const depth = probe.deepest();
      if (depth && depth.mm > (depths.get(depth.id)?.mm ?? 0)) depths.set(depth.id, { ...depth, atS });
      if (!body.isTouching() || firstGapM <= AGAINST.withinM || (firstMet && atS > firstMet.atS + AGAINST.soonS)) return;
      const near = probe.nearest(firstMet ? AGAINST.withinM : MEETS_M);
      if (near && (!firstMet || near.id === firstMet.id)) {
        const { x, y, z } = inModel(near.at);
        firstMet = { id: near.id, name: near.name, bone: near.bone, atS, atM: [x, y, z] };
        firstGapM = near.gapM;
      }
      if (!firstMet) beside ??= probe.nearest(MEETS_M, { own: false })?.name ?? null;
    },
    after() {
      steps++;
      if (gone || asleep) return;
      if (motion) {
        const { stops, fromS, forS, then } = motion;
        const share = (nowS() - fromS) / forS;
        const pulls = stops && share >= stops.from ? new Vector3().copy(body.strainN()).dot(stops.way) : 0;
        const really = placed().at;
        const [askedM, wentM] = stops ? [target.at.clone().sub(before.asked).dot(stops.way), really.clone().sub(before.really).dot(stops.way)] : [0, 0];
        before = { asked: target.at, really };
        met = pulls > MEETS.share * (held?.grip.armN ?? USUAL.armN) && wentM < MEETS.slower * askedM ? met + 1 : 0;
        const stopped = met >= MEETS.steps;
        if (stopped) target = placed();
        if (stopped || share >= 1 - 1e-6) {
          motion = null;
          met = 0;
          then?.(stopped);
        }
      }
      if (held?.came && !held.touched && steps % LOOKS === 0) held.touched = probe?.touches(FINGERS.filter((finger) => held!.grip.close.some(({ deg }) => deg[finger])).flatMap((finger) => JOINTS_OF[finger]), TOUCHES_M) ?? false;
      if (waiting.length > 0 || later.length > 0 || motion) lastS = Math.max(lastS, nowS());
      if (nowS() < lastS + RESTS_S) return;
      if (!held) {
        // It has let go and gone back: there is nothing left to compute.
        gone = new Map(body.bones.map((bone) => [bone, body.pose(bone)]));
        body.destroy();
      } else if (nowS() >= Math.max(lastS + SLEEPS_S, restsAtS)) {
        asleep = true;
        body.setAwake(false);
      }
    },
    busy: () => !gone && !asleep,
    pose: (bone) => gone?.get(bone) ?? body.pose(bone),
    angleDeg: (joint) => (gone ? 0 : body.angleDeg(joint)),
    holds() {
      if (!held?.came || !held.touched || held.came.from !== null) return false;
      if (!held.closed) return true;
      const point = inHand(side, scale).point(held.grip.atHandMm);
      const of = ({ at, turn }: Placed, from: Vector3) => from.clone().applyQuaternion(turn).add(at);
      return of(placed(), point).distanceTo(of(placedOf(poseOfModel(null)), of(held.closed, point))) < HOLDS_M * scale;
    },
    report: () => ({ depths: [...depths.values()].sort((a, b) => b.mm - a.mm), problems, notes, first: firstMet, beside: beside ?? (firstMet ? null : ([...depths.values()][0]?.name ?? null)) }),
    free: () => {
      if (!gone) body.free();
    },
  };
}

/** What the hand touched first, in words. */
export const firstOf = ({ first, beside }: Pick<HandReport, 'first' | 'beside'>): string =>
  first
    ? `The hand first touched “${first.name}” with its ${nameOfBone(first.bone)}, ${Math.round(first.atM[1] * 1000)} mm high, at ${first.atS.toFixed(2)} s.`
    : beside === null ? 'The hand touched nothing.' : `The hand touched “${beside}”, and nothing of the model.`;

/** When the hand went through a thing, in words. */
export const throughOf = ({ depths }: Pick<HandReport, 'depths'>): string[] =>
  depths.filter(({ mm }) => mm > THROUGH_MM).map(({ mm, bone, name, atS }) => `The ${nameOfBone(bone)} of the hand is ${mm.toFixed(1)} mm inside “${name}” at ${atS.toFixed(2)} s, and ${THROUGH_MM} mm is the most`);
