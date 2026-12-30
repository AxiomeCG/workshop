/**
 * What a hand does in a scenario, as an agent writes it, from the simplest to the finest: a grip of the library, then where
 * the palm goes, then each joint. They are always targets, with the most force it may take: what the hand meets decides.
 */

import { FINGERS, JOINTS_OF, OPPOSE, OPPOSE_LIMITS_DEG, PHALANGES, type Finger } from '../physics/handShape';
import type { Vec3 } from './assemblySchema';

/** For each finger, its joints from the palm to the tip, in degrees: 0 is straight. The thumb starts with how far it swings in front of the palm. */
export type Angles = Partial<Record<Finger, number[]>>;

/** A way to take hold, of the library. */
export type Grip = {
  /** The point of the hand that comes to the point to hold: millimeters from the wrist of a right hand of 185 mm. Fingers to +Z, palm to -Y, thumb to +X. */
  atHandMm: Vec3;
  /** What goes first: the palm, flat, or the tips of the fingers. */
  leads: 'palm' | 'fingers';
  /** The fingers on the way there, and when it lets go. */
  ready: Angles;
  /** Once it is there: how they close, `afterS` seconds from then. */
  close: { afterS: number; deg: Angles }[];
  /** How far back it starts and ends, in millimeters. */
  fromMm: number;
  /** The most each finger presses with, and the arm on the way there, in newtons. */
  mostN: number;
  armN: number;
};

/** `forS` is how long it takes, and `mostN` the most force. */
export type HandAct = { atS: number; forS?: number; mostN?: number } & (
  | { /** Of the library, as `name@version`. */ grip: string; /** The point to hold, in the assembled model. */ atM: Vec3; /** The way the hand goes to get there. */ approach: Vec3; /** The side its thumb is on. */ thumb: Vec3 }
  | { /** The palm goes on by this much, as it is. */ moveM: Vec3 }
  | { /** The middle of the palm goes there, looking this way. */ palm: { atM: Vec3; faces: Vec3; thumb: Vec3 } }
  | { /** The wrist turns about an axis, through a point: the middle of the palm without one. */ turnDeg: number; axis: Vec3; aboutM?: Vec3 }
  | { /** Goes along with what a joint moves, as far as this. */ follow: string; toDeg?: number; toM?: number }
  | { /** From 0, straight, to 1, a fist. */ curl: Partial<Record<Finger, number>> }
  | { bones: Angles }
  | { /** Opens, then goes back the way it came. */ release: true }
);

export type HandScript = {
  /** Without it, a right hand. */
  side?: 'right' | 'left';
  /** 1 is 185 mm, 0.65 the hand of a small child. */
  scale?: number;
  acts: HandAct[];
};

const VERBS = ['grip', 'moveM', 'palm', 'turnDeg', 'follow', 'curl', 'bones', 'release'] as const;
const OWN: Record<(typeof VERBS)[number], readonly string[]> = {
  grip: ['atM', 'approach', 'thumb'], moveM: [], palm: [], turnDeg: ['axis', 'aboutM'], follow: ['toDeg', 'toM'], curl: [], bones: [], release: [],
};
/** How long an act takes without `forS`. */
const TAKES_S = { grip: 1.2, moveM: 1, palm: 1, turnDeg: 1, follow: 1.2, curl: 0.5, bones: 0.5, release: 1.2 } as const;
/** Those that the arm does: the others only move fingers. */
const MOVES_ARM: readonly string[] = ['grip', 'moveM', 'palm', 'turnDeg', 'follow', 'release'];
export const HAND_LIMITS = { acts: 40, lastS: 60, farM: 3, mostN: 60, scale: [0.4, 1.5], /** A push that is as good as none. */ leastN: 0.1 } as const;
export const GRIP_REF = /^[a-z0-9][a-z0-9_-]{0,39}@[1-9]\d{0,3}$/;

type Obj = Record<string, unknown>;
type Say = (path: string, problem: string) => void;
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const isVector = (value: unknown, most: number): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((one) => Number.isFinite(one) && Math.abs(one) <= most);
const isNumber = (value: unknown, least: number, most: number) => typeof value === 'number' && value >= least && value <= most;
const norm = (value: Vec3) => Math.hypot(...value);

const limitsOf = (joint: string): [number, number] => (joint === OPPOSE ? OPPOSE_LIMITS_DEG : PHALANGES.find(({ name }) => name === joint)!.limitsDeg);

function known(value: Obj, path: string, names: readonly string[], say: Say) {
  for (const name of Object.keys(value)) if (!names.includes(name)) say(`${path}.${name.slice(0, 40)}`, `must be left out: it is not one of ${names.join(', ')}`);
}

function checkAngles(value: unknown, path: string, say: Say) {
  if (!isObject(value)) return say(path, `must be an object with some of ${FINGERS.join(', ')}`);
  known(value, path, FINGERS, say);
  for (const finger of FINGERS) {
    const angles = value[finger];
    const joints = JOINTS_OF[finger];
    if (angles === undefined) continue;
    if (!Array.isArray(angles) || angles.length !== joints.length) {
      say(`${path}.${finger}`, `must be ${joints.length} angles in degrees, from the palm to the tip`);
      continue;
    }
    angles.forEach((angle, i) => {
      const [least, most] = limitsOf(joints[i]!);
      if (!isNumber(angle, least, most)) say(`${path}.${finger}[${i}]`, `must be from ${least} to ${most} degrees`);
    });
  }
}

/** Two directions that make a hand: the thumb is beside, never along. */
function checkWays(value: Obj, path: string, first: string, say: Say) {
  const ways = [first, 'thumb'].map((name) => {
    const way = value[name];
    if (isVector(way, 1e3) && norm(way) > 1e-6) return way;
    say(`${path}.${name}`, 'must be a direction, as [0, 1, 0]');
    return null;
  });
  const [a, b] = ways;
  if (a && b && Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) > 0.35 * norm(a) * norm(b)) say(`${path}.thumb`, `must be across \`${first}\`: a thumb is on a side of the hand`);
}

export function checkGrip(value: unknown, path: string, say: Say): void {
  if (!isObject(value)) return say(path, 'must be an object');
  known(value, path, ['atHandMm', 'leads', 'ready', 'close', 'fromMm', 'mostN', 'armN'], say);
  if (!isVector(value.atHandMm, 250)) say(`${path}.atHandMm`, 'must be [x, y, z], in millimeters from the wrist');
  if (value.leads !== 'palm' && value.leads !== 'fingers') say(`${path}.leads`, 'must be "palm" or "fingers"');
  checkAngles(value.ready, `${path}.ready`, say);
  if (!Array.isArray(value.close) || value.close.length > 6) say(`${path}.close`, 'must be a list of 6 steps at most');
  else {
    value.close.forEach((step: unknown, i) => {
      const at = `${path}.close[${i}]`;
      if (!isObject(step)) return say(at, 'must be an object');
      known(step, at, ['afterS', 'deg'], say);
      if (!isNumber(step.afterS, 0, 5)) say(`${at}.afterS`, 'must be from 0 to 5 seconds');
      checkAngles(step.deg, `${at}.deg`, say);
    });
  }
  if (!isNumber(value.fromMm, 10, 300)) say(`${path}.fromMm`, 'must be from 10 to 300');
  for (const name of ['mostN', 'armN']) if (!isNumber(value[name], HAND_LIMITS.leastN, HAND_LIMITS.mostN)) say(`${path}.${name}`, `must be from ${HAND_LIMITS.leastN} to ${HAND_LIMITS.mostN} newtons`);
}

type Jointed = { id: string; type: 'slider' | 'revolute'; minM: number; maxM: number };

export function checkHand(value: unknown, path: string, joints: readonly Jointed[], say: Say): void {
  if (!isObject(value)) return say(path, 'must be an object with `acts`');
  known(value, path, ['side', 'scale', 'acts'], say);
  if (value.side !== undefined && value.side !== 'right' && value.side !== 'left') say(`${path}.side`, 'must be "right" or "left"');
  const [small, large] = HAND_LIMITS.scale;
  if (value.scale !== undefined && !isNumber(value.scale, small, large)) say(`${path}.scale`, `must be from ${small} to ${large}: 1 is a hand of 185 mm`);
  const { acts } = value;
  if (!Array.isArray(acts) || acts.length === 0 || acts.length > HAND_LIMITS.acts) return say(`${path}.acts`, `must be a list of 1 to ${HAND_LIMITS.acts} acts`);
  let beforeS = 0;
  let there = false;
  let released = false;
  /** Until when the arm is on its way, and what it does. */
  let busy: { untilS: number; what: string } | null = null;
  acts.forEach((act: unknown, i) => {
    const at = `${path}.acts[${i}]`;
    if (!isObject(act)) return say(at, 'must be an object');
    const verbs = VERBS.filter((verb) => act[verb] !== undefined);
    const [verb] = verbs;
    if (verbs.length !== 1 || !verb) return say(at, `must have one of ${VERBS.join(', ')}, which says what the hand does`);
    known(act, at, ['atS', 'forS', 'mostN', verb, ...OWN[verb]], say);
    if (!isNumber(act.atS, beforeS, HAND_LIMITS.lastS)) say(`${at}.atS`, `must be from ${beforeS} to ${HAND_LIMITS.lastS} seconds: the acts are in order`);
    else beforeS = act.atS as number;
    if (act.forS !== undefined && !isNumber(act.forS, 0.1, 20)) say(`${at}.forS`, 'must be from 0.1 to 20 seconds');
    if (act.mostN !== undefined && !isNumber(act.mostN, HAND_LIMITS.leastN, HAND_LIMITS.mostN)) say(`${at}.mostN`, `must be from ${HAND_LIMITS.leastN} to ${HAND_LIMITS.mostN} newtons`);
    if (verb === 'grip' || verb === 'palm') there = true;
    else if (!there) say(at, `must come after a \`grip\` or a \`palm\`: ${released ? 'the hand has let go, and is away' : 'the hand is nowhere yet'}`);
    if (verb === 'release') [there, released] = [false, true];
    if (MOVES_ARM.includes(verb) && act.atS === beforeS) {
      // One arm does one thing at a time: the second would take the place of the first, unseen.
      if (busy && beforeS < busy.untilS - 1e-6) say(`${at}.atS`, `must be ${Number(busy.untilS.toFixed(2))} or more: until then the arm does ${busy.what}. Start later, or give that one a shorter \`forS\``);
      busy = { untilS: beforeS + (typeof act.forS === 'number' ? act.forS : TAKES_S[verb]), what: `its \`${verb}\` of acts[${i}]` };
    }
    const point = (one: unknown, where: string) => isVector(one, HAND_LIMITS.farM) || say(where, `must be [x, y, z] in meters, ${HAND_LIMITS.farM} at most`);
    switch (verb) {
      case 'grip':
        if (typeof act.grip !== 'string' || !GRIP_REF.test(act.grip)) say(`${at}.grip`, 'must be a grip of the library with its version, as "flat-palm@1"');
        point(act.atM, `${at}.atM`);
        checkWays(act, at, 'approach', say);
        break;
      case 'moveM':
        point(act.moveM, `${at}.moveM`);
        break;
      case 'palm':
        if (!isObject(act.palm)) return say(`${at}.palm`, 'must be an object with `atM`, `faces` and `thumb`');
        known(act.palm, `${at}.palm`, ['atM', 'faces', 'thumb'], say);
        point(act.palm.atM, `${at}.palm.atM`);
        checkWays(act.palm, `${at}.palm`, 'faces', say);
        break;
      case 'turnDeg':
        if (!isNumber(act.turnDeg, -180, 180)) say(`${at}.turnDeg`, 'must be from -180 to 180 degrees');
        if (!isVector(act.axis, 1e3) || norm(act.axis) < 1e-6) say(`${at}.axis`, 'must be a direction, as [0, 0, 1]');
        if (act.aboutM !== undefined) point(act.aboutM, `${at}.aboutM`);
        break;
      case 'follow': {
        const joint = joints.find(({ id }) => id === act.follow);
        if (!joint) return say(`${at}.follow`, 'must be the id of a joint');
        const [field, other, per] = joint.type === 'revolute' ? ['toDeg', 'toM', 180 / Math.PI] : ['toM', 'toDeg', 1];
        if (act[other as string] !== undefined) say(`${at}.${other}`, `must be left out: that joint goes with \`${field}\``);
        const [least, most] = [joint.minM, joint.maxM].map((end) => Number((end * (per as number)).toFixed(4))) as [number, number];
        if (!isNumber(act[field as string], least, most)) say(`${at}.${field}`, `must be from ${least} to ${most}`);
        break;
      }
      case 'curl':
        if (!isObject(act.curl)) return say(`${at}.curl`, `must be an object with some of ${FINGERS.join(', ')}`);
        known(act.curl, `${at}.curl`, FINGERS, say);
        for (const finger of FINGERS) if (act.curl[finger] !== undefined && !isNumber(act.curl[finger], 0, 1)) say(`${at}.curl.${finger}`, 'must be from 0, straight, to 1, a fist');
        break;
      case 'bones':
        checkAngles(act.bones, `${at}.bones`, say);
        break;
      case 'release':
        if (act.release !== true) say(`${at}.release`, 'must be true');
    }
  });
}

export function secondsOf(act: HandAct): number {
  return act.forS ?? TAKES_S[VERBS.find((verb) => verb in act)!];
}
/** After the last act: what was touched comes to rest. */
export const handEndS = ({ acts }: HandScript): number => Math.max(...acts.map((act) => act.atS + secondsOf(act)));

/** The grips of the library that a hand uses. */
export const gripsOf = ({ acts }: HandScript): string[] => [...new Set(acts.flatMap((act) => ('grip' in act ? [act.grip] : [])))];
