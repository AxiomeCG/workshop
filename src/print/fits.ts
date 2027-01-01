/** Parts that go together: whether the room that there is between them is what their author wants, on this printer. What there is comes from `pairs.ts`. */

import { Vector3 } from 'three';
import type { Fit, Vec3 } from '../model/assemblySchema';
import { mesh, mm, round, usual, type Code, type Evidence, type Mark, type Notice } from './notices';
import { isInto, PLACE_MM, REACH_MM, type Faulty, type Meeting, type PairLook, type PairReading, type PairSide } from './pairs';
import { FUSES_MM } from './pieces';
import { DEFAULT_ERRORS, type PrinterErrors } from './profile';
import { mostRoom, type Room, type Stop } from './room';
import { TOUCH_MM, type Fault } from './solid';

/** On each side, as it is drawn, for a printer that makes `DEFAULT_ERRORS`. */
export const LIMITS_MM: Record<Exclude<Fit['kind'], 'touch'>, { from: number; aim: number; to: number }> = {
  press: { from: -0.05, aim: 0.05, to: 0.075 },
  snug: { from: 0.075, aim: 0.1, to: 0.15 },
  slide: { from: 0.15, aim: 0.2, to: 0.275 },
  free: { from: 0.275, aim: 0.35, to: 0.5 },
};
/** A round mesh is made of flats: a gap is not more exact than that. */
const HAIR_MM = 0.005;
/** From there on, a way goes along the height of the print. At 45° it does not: a wall that leans is made of the outlines of its layers. */
const UPRIGHT = 0.75;
/** Two ways that are that near are one. */
const SAME_WAY = Math.cos((5 * Math.PI) / 180);
/** Sides that lean by less than 6° hold a part as straight ones do. */
const HOLDS = 0.1;
/** One that counts for less than that among those that hold a part does not say which way it is held. */
const HARDLY = 0.1;

export type Answer = 'overlap' | 'too-tight' | 'good' | 'too-loose' | 'out-of-reach' | 'unchecked';
export type FitAnswer = {
  id: string;
  kind: Fit['kind'];
  partIds: [string, string];
  answer: Answer;
  /** On each side when it is `held`; else between the two. Null when it was not measured. */
  gapMm: number | null;
  /** One is between sides of the other. */
  held: boolean;
  overlapMm: number;
  /** The one of all the ways it is stopped that leaves it the least, in the assembled model. Null when that is more than one. */
  way: Vec3 | null;
  /** That way, on this printer. */
  wantedMm: { from: number; aim: number; to: number } | null;
  /** What was measured on the printer counts for that way. */
  measured: boolean;
  /** What to know of it also when it is good. */
  remark: string | null;
  /** In short, for one that is `unchecked`. */
  why: string | null;
  atMm: Vec3 | null;
  /** Null when it is good. */
  notice: Notice | null;
  /** For what is printed in place. */
  fuses: Notice | null;
};

/** With -0 as 0. */
const vec = (at: Vector3): Vec3 => at.toArray().map((value) => round(value, 2) + 0) as Vec3;

export const namesOf = ({ sides }: Pick<PairLook, 'sides'>): string => sides.map(({ part: { name } }) => `“${name}”`).join(' and ');
const WHY: Record<Fault, (name: string) => string> = {
  again: (name) => `faces of “${name}” are there twice`,
  open: (name) => `the mesh of “${name}” is not closed`,
  'inside-out': (name) => `“${name}” is inside out`,
  nothing: (name) => `“${name}” is next to nothing`,
  crossed: (name) => `“${name}” goes across itself, and a piece of it is inside out`,
};
/** Why nothing was measured, in words. */
export const reasonOf = (faults: Faulty[]): string => faults.map(({ part, fault }) => WHY[fault](part.name)).join(', and ');

/** For parts that the file says nothing of. What is bought may cut its way in: all of these are told at once. */
export function overlapsOf(looks: PairLook[]): Notice[] {
  const deepest = (some: PairLook[]) => some.filter(({ overlap }) => isInto(overlap)).sort((a, b) => b.overlap!.mm - a.overlap!.mm);
  const withBought = (one: PairLook) => one.sides.some(({ bought }) => bought);
  const notice = (all: PairLook[], level: 'error' | 'warn', more: string): Notice => {
    const [worst] = all as [PairLook];
    const places = all.map(({ sides, overlap }) => ({ sides, atMm: vec(overlap!.at) }));
    return {
      code: 'overlap', level, partIds: [...new Set(looks.flatMap((one) => (all.includes(one) ? one.sides.map(({ part }) => part.id) : [])))], atMm: places[0]!.atMm,
      message: `${namesOf(worst)} are ${mm(worst.overlap!.mm)} into each other${more}.`,
      fix: `Take ${mm(worst.overlap!.mm)} off one of them there, or move it. If one goes into the other, say how in \`fits\` of assembly.json.`,
      evidence: [mesh('Into each other', worst.overlap!.mm), usual('Left alone up to', TOUCH_MM), ...(all.length > 1 ? [{ name: 'Pairs', value: all.length, from: 'mesh' } as const] : [])],
      marks: places.flatMap(({ sides, atMm }) => sides.map(({ part }) => ({ partId: part.id, atMm }))),
    };
  };
  const printed = deepest(looks.filter((one) => !withBought(one))).map((one) => notice([one], 'error', ''));
  const screws = deepest(looks.filter(withBought));
  if (screws.length === 0) return printed;
  const others = screws.slice(1);
  const so = others.length > 0 ? `, and so ${others.length === 1 ? 'is another pair' : `are ${others.length} other pairs`} with a bought part: ${others.map(namesOf).join(', ')}` : '';
  return [...printed, notice(screws, 'warn', `${so}. This is right for a screw that cuts its own thread, and for nothing else`)];
}

/** What is left once it is printed: of all the ways it is stopped, the one that leaves it the least. */
type Left = {
  /** As if the printer made the usual errors. */
  mm: number;
  /** What is drawn there, and how much more than usual it takes on this printer. */
  gapMm: number;
  moreMm: number;
  held: { meeting: Meeting; share: number }[];
};

/** How much of a way goes across the plate: what was measured is across it, and says nothing of heights. */
const acrossOf = ({ up }: PairSide, way: Vector3): number => Math.sqrt(Math.max(0, 1 - up.dot(way) ** 2));
/** What is bought has the size of its mesh. */
function errorOf(side: PairSide, which: 'outsideMm' | 'holeMm', errors: PrinterErrors, way: Vector3): number {
  return side.bought ? 0 : DEFAULT_ERRORS[which] + (errors[which] - DEFAULT_ERRORS[which]) * acrossOf(side, way);
}
const USUAL_MM = DEFAULT_ERRORS.outsideMm - DEFAULT_ERRORS.holeMm;

/** `wary` takes the one that needs more room where the shapes do not say which part is inside. */
function leastLeft({ sides, meetings, isHeld, goesOff }: PairReading, errors: PrinterErrors, wary: boolean): Left | null {
  const takes = (inner: 0 | 1, way: Vector3) => (errorOf(sides[inner], 'outsideMm', errors, way) - errorOf(sides[1 - inner as 0 | 1], 'holeMm', errors, way) - USUAL_MM) / 2;
  const more = meetings!.map(({ way, inner }) => (inner === null ? (wary ? Math.max : Math.min)(takes(0, way), takes(1, way)) : takes(inner, way)));
  const stops = meetings!.map(({ way, mm: drawnMm }, i) => ({ way, mm: drawnMm - more[i]! }));
  const room = isHeld ? mostRoom(stops, goesOff?.way) : nearestOf(stops);
  if (typeof room === 'string') return null;
  const sum = (valueOf: (i: number) => number) => room.held.reduce((total, { stop, share }) => total + share * valueOf(stop), 0);
  return { mm: room.mm, gapMm: sum((i) => meetings![i]!.mm), moreMm: sum((i) => more[i]!), held: room.held.map(({ stop, share }) => ({ meeting: meetings![stop]!, share })) };
}

/** What nothing holds stays where it is drawn. */
function nearestOf(stops: Stop[]): Pick<Room, 'mm' | 'held'> {
  const stop = stops.reduce((best, { mm: own }, i) => (own < stops[best]!.mm ? i : best), 0);
  return { mm: stops[stop]!.mm, held: [{ stop, share: 1 }] };
}

const isUpright = (sides: [PairSide, PairSide], way: Vector3): boolean => sides.some(({ bought, up }) => !bought && Math.abs(up.dot(way)) > UPRIGHT);

/** Of those that hold it: one line, whichever way along it. */
function lineOf(held: Left['held']): Vec3 | null {
  const { way } = held.reduce((a, b) => (b.share > a.share ? b : a)).meeting;
  return held.some(({ meeting, share }) => share > HARDLY && Math.abs(meeting.way.dot(way)) < SAME_WAY) ? null : eitherWay(way);
}
function eitherWay(way: Vector3): Vec3 {
  const first = way.toArray().find((value) => Math.abs(value) > 0.05)!;
  return vec(way.clone().multiplyScalar(Math.sign(first)));
}
/** In words, in the assembled model. */
export function alongOf(way: Vec3 | null): string {
  if (!way) return '';
  const axis = way.findIndex((value) => value > SAME_WAY);
  return ` along ${axis >= 0 ? 'xyz'[axis] : `(${way.join(', ')})`}`;
}

/** Says what a reading means for this printer. Takes no time: `errors` may change while one types. */
export function judgeFit(reading: PairReading, fit: Pick<Fit, 'id' | 'kind' | 'atM' | 'printedInPlace'>, errors: PrinterErrors, layerMm: number): FitAnswer {
  const { sides, faults, overlap, apart, meetings, isHeld } = reading;
  const loose = looseOf(reading);
  const [a, b] = sides;
  const { kind } = fit;
  const names = [a, b].map(({ part: { name } }) => `“${name}”`) as [string, string];
  const marks = (ends: [Vector3, Vector3], points?: [Vector3[], Vector3[]]): Mark[] =>
    sides.map(({ part }, i) => ({ partId: part.id, atMm: vec(ends[i]!), ...(points && { points: thinned(points[i]!).flatMap(vec) }) }));
  const notice = (code: Code, level: Notice['level'], ends: [Vector3, Vector3] | null, text: Pick<Notice, 'message' | 'fix'>, evidence: Evidence[], points?: [Vector3[], Vector3[]]): Notice => ({
    code, level, partIds: [a.part.id, b.part.id], ...(ends && { atMm: vec(ends[0]) }), ...text, evidence, marks: ends ? marks(ends, points) : [],
  });
  const base = { id: fit.id, kind, partIds: [a.part.id, b.part.id] as [string, string], gapMm: null, held: isHeld, overlapMm: overlap ? round(overlap.mm, 3) : 0, way: null, wantedMm: null, measured: false, remark: null, why: null, atMm: null, notice: null, fuses: null };
  /** It is no good news, and never goes without its reason. */
  const unchecked = (why: string, fix: string, ends: [Vector3, Vector3] | null = null, more = '', evidence: Evidence[] = []) => ({
    answer: 'unchecked' as const, why, notice: notice('unchecked-fit', 'unchecked', ends, { message: `The ${kind} fit of ${names[0]} and ${names[1]} was not checked: ${why}.${more}`, fix }, evidence),
  });

  if (faults.length > 0) return { ...base, ...unchecked(reasonOf(faults), 'Mend the mesh first.') };
  if (isInto(overlap)) {
    const aim = kind === 'touch' ? '' : `, and leave ${LIMITS_MM[kind].aim} mm on each side for a ${kind} fit`;
    return {
      ...base, answer: 'overlap', atMm: vec(overlap.at),
      notice: notice('overlap', 'error', [overlap.at, overlap.at], { message: `${names[0]} and ${names[1]} are ${mm(overlap.mm)} into each other.`, fix: `Take ${mm(overlap.mm)} off one of them there, or move it${aim}.` }, [
        mesh('Into each other', overlap.mm), usual('Left alone up to', TOUCH_MM),
      ]),
    };
  }
  // What is in the other by so little that it is left alone is no farther from it than what touches it.
  const fuses = fit.printedInPlace && apart && apart.mm < FUSES_MM - HAIR_MM
    ? notice('may-fuse', 'warn', apart.ends, {
        message: `${names[0]} and ${names[1]} are printed in place, and ${round(apart.mm) > 0 ? `${mm(apart.mm)} apart where they are the nearest` : 'touch each other'}: they may come out as one.`,
        fix: `Leave ${FUSES_MM} mm between them all around.`,
      }, [mesh('Apart', apart.mm), usual('Stays apart from', FUSES_MM)])
    : null;
  if (kind === 'touch') {
    if (apart && apart.mm <= TOUCH_MM) return { ...base, answer: 'good', gapMm: round(apart.mm, 3), atMm: vec(apart.ends[0]), fuses };
    return {
      ...base, answer: 'out-of-reach', gapMm: apart && round(apart.mm, 3), atMm: apart && vec(apart.ends[0]), fuses,
      notice: apart
        ? notice('out-of-reach', 'error', apart.ends, { message: `${names[0]} does not reach ${names[1]}: it is ${mm(apart.mm)} short.`, fix: `Bring them together there: ${mm(apart.mm)} longer, or nearer.` }, [
            mesh('Apart', apart.mm), usual('Touches up to', TOUCH_MM),
          ])
        : notice('out-of-reach', 'error', null, { message: `${names[0]} and ${names[1]} should touch, but one of them is not within ${PLACE_MM} mm of the place that was given.`, fix: 'Look at `atM` of this fit, in meters in the assembled model, and at where the parts are.' }, []),
    };
  }
  if (meetings?.length === 0) {
    return {
      ...base, answer: 'out-of-reach', atMm: apart && vec(apart.ends[0]), fuses,
      notice: notice('out-of-reach', 'error', apart?.ends ?? null, {
        message: `${names[0]} and ${names[1]} should go into each other, and nothing of one is within ${REACH_MM} mm of the other.`,
        fix: 'Look at where they are in the assembled model, and at their sizes.',
      }, apart ? [mesh('Apart', apart.mm)] : []),
    };
  }

  const limits = LIMITS_MM[kind];
  const nearby = fit.atM ? ` within ${PLACE_MM} mm of the place that was given` : '';
  const answerOf = ({ mm: left }: Left) => (left < limits.from - HAIR_MM ? 'too-tight' : left > limits.to + HAIR_MM ? 'too-loose' : 'good');
  const [most, least] = meetings ? [leastLeft(reading, errors, false), leastLeft(reading, errors, true)] : [null, null];
  if (!most || !least) return { ...base, fuses, ...unchecked('no place was found where one is as far from the other on all sides', 'Cut a test piece out of both, and try it.', apart?.ends) };
  const { gapMm, moreMm, held } = least;
  const { meeting } = held.reduce((one, other) => (other.share > one.share ? other : one));
  const way = lineOf(held);
  const gap = { gapMm: round(gapMm, 3) + 0, way, atMm: vec(meeting.ends[0]), fuses };
  const answer = answerOf(least);
  if (answerOf(most) !== answer) {
    const [low, high] = [most, least].map(({ moreMm: own }) => round(limits.from + own, 3)) as [number, number];
    return {
      ...base, ...gap,
      ...unchecked(
        'their shapes do not say which of the two goes around the other',
        `Leave ${round(limits.aim + least.moreMm, 2)} mm on each side if you can: that is enough both ways. Or cut a test piece, and try it.`,
        meeting.ends, ` They are ${mm(gapMm)} apart, and do not come out of the printer alike: it takes ${low} mm at least one way, and ${high} mm the other way.`, [mesh('Apart', gapMm, 'mm', 2), usual('Wanted from, one way', low), usual('The other way', high)],
      ),
    };
  }

  if ((!isHeld || loose) && answer === 'good' && STAYS.includes(kind)) {
    return { ...base, ...gap, ...unchecked(`nothing holds one in the other${loose ? alongOf(eitherWay(loose)) : ' from the other side'}${nearby}, and a ${kind} fit takes that to stay`, 'Look at where they are in the assembled model. If they only slide along each other, say `slide`.', meeting.ends, '', [mesh('Apart', gapMm, 'mm', 2)]) };
  }

  const wantedMm = { from: round(limits.from + moreMm, 3), aim: round(limits.aim + moreMm, 3), to: round(limits.to + moreMm, 3) };
  /** What counts for the way that leaves the least. */
  const counted = (which: 'outsideMm' | 'holeMm') =>
    held.some(({ meeting: { way, inner } }) => both.some((i) => (inner === null || (which === 'outsideMm') === (inner === i)) && !sides[i].bought && acrossOf(sides[i], way) > 0.1));
  const printers = [
    ...(counted('outsideMm') ? [{ name: 'Outsides come out', value: round(errors.outsideMm, 2), unit: 'mm', from: errors.from.outside }] : []),
    ...(counted('holeMm') ? [{ name: 'Holes come out', value: round(errors.holeMm, 2), unit: 'mm', from: errors.from.hole }] : []),
  ] satisfies Evidence[];
  const found = { ...base, ...gap, answer, wantedMm, measured: printers.some(({ from }) => from === 'measured'), remark: remarkOf(reading, least, layerMm, nearby) } satisfies FitAnswer;
  if (answer === 'good') return found;

  const offMm = Math.abs(wantedMm.aim - gapMm) * 2;
  const range = `${round(gapMm, 2)} mm ${isHeld ? 'on each side' : 'apart'}${alongOf(way)}, where ${wantedMm.from} to ${wantedMm.to} mm are wanted`;
  const unsure = printers.some(({ from }) => from === 'default') ? ' These limits are usual values, not measured on your printer.' : '';
  const steps = isUpright(sides, meeting.way) ? ` This gap is along the height of the print: it comes out in steps of one layer (${layerMm} mm).` : '';
  const tight = answer === 'too-tight';
  const what = meeting.inner === null ? `${names[0]} and ${names[1]} are ${tight ? 'too tight' : 'too loose'}` : `“${sides[meeting.inner].part.name}” is ${tight ? 'too tight' : 'too loose'} in “${sides[1 - meeting.inner as 0 | 1].part.name}”`;
  const points = both.map((i) => reading.facing.filter(({ of, way: own }) => of === i && held.some((one) => Math.abs(one.meeting.way.dot(own)) > 0.9)).map(({ ends }) => ends[i])) as [Vector3[], Vector3[]];
  return {
    ...found,
    notice: notice(answer, 'warn', meeting.ends, {
      message: `${what} for a ${kind} fit: ${range}.${steps}${unsure}`,
      fix: !isHeld ? `Bring them ${mm(offMm / 2, 2)} ${tight ? 'farther apart' : 'nearer'}.` : tight ? `Make the opening ${mm(offMm, 2)} wider, or what goes into it ${mm(offMm, 2)} narrower.` : `Make the opening ${mm(offMm, 2)} narrower, or what goes into it ${mm(offMm, 2)} wider.`,
    }, [
      mesh(isHeld ? 'Gap on each side' : 'Apart', gapMm, 'mm', 2),
      usual('Wanted from', wantedMm.from),
      usual('Wanted to', wantedMm.to),
      ...printers,
    ], points),
  };
}

const both = [0, 1] as const;
/** These go in by force, and stay. */
const STAYS: readonly Fit['kind'][] = ['press', 'snug'];

/** The way that it just goes off, as nothing keeps it there. */
const looseOf = ({ goesOff }: PairReading): Vector3 | null => (goesOff && goesOff.gain >= HOLDS ? goesOff.way : null);

/** What is right by the meshes, and may still surprise. */
function remarkOf(reading: PairReading, { gapMm, held }: Left, layerMm: number, nearby: string): string | null {
  const { sides, meetings, isHeld } = reading;
  const loose = looseOf(reading);
  const upright = meetings!.filter(({ way }) => isUpright(sides, way));
  const between = isHeld ? mostRoom(upright) : 'free';
  const heightMm = typeof between !== 'string' ? between.mm : held.every(({ meeting }) => upright.includes(meeting)) ? gapMm : null;
  return [
    ...(isHeld ? [] : [`Nothing holds it from the other side${nearby}: this is the gap as it is drawn.`]),
    ...(loose ? [`Nothing holds it${alongOf(eitherWay(loose))}${nearby}: that way, it is taken as it is drawn.`] : []),
    ...(heightMm !== null ? [`Along the height of the print it has ${mm(heightMm, 3)}${isHeld ? ' on each side' : ''}: that comes out in steps of one layer (${layerMm} mm), and the coupon says nothing of it.`] : []),
  ].join(' ') || null;
}

/** As many as show where it is. */
const thinned = <T>(all: T[], most = 400): T[] => all.filter((_, i) => i % Math.ceil(all.length / most) === 0);
