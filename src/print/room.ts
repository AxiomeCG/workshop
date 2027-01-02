/** How much room a thing has that is stopped from several sides at once, and where it has the most of it. It is moved there, and never turned. */

import { Vector3 } from 'three';

/** It can go so far that way. Under 0, it is already past that. */
export type Stop = { way: Vector3; mm: number };
export type Room = {
  /** On each side, where it has the most. */
  mm: number;
  /** From where it is to there: no farther than it takes. */
  by: Vector3;
  /** The stops that leave it no more, by their number, and how much each of them counts: 1 for all of them. Two that are opposite count for half each. */
  held: { stop: number; share: number }[];
};

/** A cage around all of it: what ends up against that can go that far. */
export const cageOf = (mm: number): Stop[] => [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]].map(([x, y, z]) => ({ way: new Vector3(x, y, z).normalize(), mm }));
const CAGE = cageOf(100);
/** It is only moved where that gives it more room than this, for each millimeter. Sides that open by less than that, 0.1°, are straight. */
const WORTH_IT = 0.002;
/** Of several places that are as good, it is drawn to one, or it would go around between them forever. */
const LEAN = [3.1e-8, -1.7e-8, 2.3e-8] as const;
const MOST_STEPS = 1000;
const EXACT_MM = 1e-6;
const COUNTS = 1e-3;

type Row = [x: number, y: number, z: number, room: number];

/**
 * The most room there is, less what it takes to get there: a linear program, in three numbers for the place and one for the
 * room. It goes from one set of four stops to the next, as long as another one is in the way.
 *
 * `free` when nothing holds it; `unknown` when no answer was found, which is none. It is not moved along `notAlong`.
 */
export function mostRoom(all: readonly Stop[], notAlong: Vector3 | null = null): Room | 'free' | 'unknown' {
  const stops = notAlong ? all.map(({ way, mm }) => ({ way: way.clone().projectOnPlane(notAlong), mm })) : all;
  const four = CAGE.map(({ way, mm }, i) => ({ row: [way.x, way.y, way.z, 1] as Row, mm, stop: -1 - i }));
  for (let step = 0; step < MOST_STEPS; step++) {
    const rows = four.map(({ row }) => row);
    const place = solve(rows, four.map(({ mm }) => mm));
    const shares = solve(turned(rows), [...LEAN, 1]);
    if (!place || !shares) return 'unknown';
    const [x, y, z, left] = place;
    const far = Math.hypot(x, y, z);
    let [worst, most] = [-1, -Infinity];
    for (let i = 0; i < stops.length; i++) {
      const { way, mm } = stops[i]!;
      const over = way.x * x + way.y * y + way.z * z - mm;
      if (over > most) [worst, most] = [i, over];
    }
    if (most + left + WORTH_IT * far <= EXACT_MM) {
      const held = new Map<number, number>();
      four.forEach(({ stop }, i) => shares[i]! > COUNTS && held.set(stop, (held.get(stop) ?? 0) + shares[i]!));
      if ([...held.keys()].some((stop) => stop < 0)) return 'free';
      const sum = [...held.values()].reduce((a, b) => a + b, 0);
      const by = new Vector3(x, y, z);
      if (notAlong) by.projectOnPlane(notAlong);
      return { mm: -most, by, held: Array.from(held, ([stop, share]) => ({ stop, share: share / sum })) };
    }
    // It takes the place of the one that is the first not to count any more.
    const { way, mm } = stops[worst]!;
    const cost = far > 0 ? WORTH_IT / far : 0;
    const row: Row = [way.x + cost * x, way.y + cost * y, way.z + cost * z, 1];
    const less = solve(turned(rows), row);
    if (!less) return 'unknown';
    let [leaves, soonest] = [-1, Infinity];
    for (const i of [0, 1, 2, 3]) {
      if (less[i]! <= 1e-9) continue;
      const after = Math.max(0, shares[i]!) / less[i]!;
      if (after < soonest) [leaves, soonest] = [i, after];
    }
    if (leaves < 0) return 'unknown';
    four[leaves] = { row, mm, stop: worst };
  }
  return 'unknown';
}

export type Away = { way: Vector3; /** How much room it gains with each millimeter: 1 straight out of one face, and little where the sides hardly lean. */ gain: number };
/** For what is free: the way that takes it from all of them at once. That is the middle of the narrowest cone with all of their ways in it. */
export function awayFrom(stops: readonly Stop[]): Away {
  if (stops.length === 0) return { way: new Vector3(0, 1, 0), gain: 1 };
  const { way, gain } = coneAround(stops.map((stop) => stop.way));
  return { way: way.negate(), gain };
}
/** With `on` on its edge: three ways at most say which cone it is. */
function coneAround(ways: readonly Vector3[], on: Vector3[] = []): Away {
  let cone = on.length > 0 ? coneOf(on) : null;
  if (on.length === 3) return cone!;
  for (const [i, way] of ways.entries()) if (!cone || way.dot(cone.way) < cone.gain - 1e-9) cone = coneAround(ways.slice(0, i), [...on, way]);
  return cone!;
}
function coneOf([a, b, c]: Vector3[]): Away {
  const way = (c ? b!.clone().sub(a!).cross(c.clone().sub(a!)) : b ? a!.clone().add(b) : a!.clone()).normalize();
  const gain = way.dot(a!);
  return gain < 0 ? { way: way.negate(), gain: -gain } : { way, gain };
}

const turned = (rows: Row[]): Row[] => [0, 1, 2, 3].map((i) => rows.map((row) => row[i]!) as Row);

/** Four equations. Null when they do not say. */
function solve(rows: Row[], right: number[]): Row | null {
  const all = rows.map((row, i) => [...row, right[i]!]);
  for (let i = 0; i < 4; i++) {
    let pivot = i;
    for (let j = i + 1; j < 4; j++) if (Math.abs(all[j]![i]!) > Math.abs(all[pivot]![i]!)) pivot = j;
    if (Math.abs(all[pivot]![i]!) < 1e-13) return null;
    [all[i], all[pivot]] = [all[pivot]!, all[i]!];
    for (let j = 0; j < 4; j++) {
      if (j === i) continue;
      const times = all[j]![i]! / all[i]![i]!;
      for (let k = i; k < 5; k++) all[j]![k]! -= times * all[i]![k]!;
    }
  }
  return all.map((row, i) => row[4]! / row[i]!) as Row;
}
