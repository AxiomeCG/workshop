/**
 * Follows the light of a lamp as it is thrown back, to know how much of it gets out in the end.
 *
 * The light walks. Where it lands, chance says whether it goes on, and which way: each time another one, as on a matt face.
 * What the walks do is counted by small areas: of all that left this one, so much landed on that one. The areas then trade
 * light by these counts until all of it has ended somewhere. So the same walks do for any plastic and any wall, and light
 * that goes back and forth for long, as between white walls, does not need longer ones.
 *
 * From the same counts comes how much light leaves each place, on its side that a wall may see: `lighting.ts` lights the walls by
 * what is in front of them.
 *
 * The walks are shared out between a few draws, each by its own chance: how far these are from each other says how sure the
 * whole is.
 */

import { Color, Quaternion, Vector3 } from 'three';
import type { Light, Material } from './assemblySchema';
import { isTranslucent, STAND_IN } from './filaments';
import type { Crossing, RayGrid } from './rayGrid';
import { plasticOf, type Passage, type Shares } from './wallOptics';

/** Under its face, so that a ray does not meet the one it starts from. */
export const SKIN_M = 5e-5;
/** Farther than anything of the model. */
export const FAR_M = 50;
/** Numbers from 0 to 1 that fill it evenly, however many are taken. */
const [EVENLY_A, EVENLY_B] = [0.7548776662, 0.569840291];

const DRAWS = 8;
/** What so few draws are apart is multiplied by this, to be right 95 times of 100. */
const OF_EIGHT = 2.36 / Math.sqrt(DRAWS);
/** The ways that light lands somewhere, at first, and at most: more are followed until the share that gets out is known this well. */
const [LANDINGS, MOST_LANDINGS] = [40_000, 200_000];
const WELL = 0.005;
/** The ways out of the lamp that are followed at once. */
const AT_ONCE = 64;
/** The size of an area, next to how far the lamp shines. What is farther is seen in less detail. */
const AREA = 0.4;
/** Places are measured by points this far apart, as a share of the size of an area. */
const MEASURED = 1 / 12;
/** So that places do not end where faces often are, as at the height of the lamp. */
const OFF = 0.371;
/** Of one part. */
const MOST_MEASURES = 50_000;
/** Even on perfect white, a walk ends some time. */
const MOST_BACK = 0.97;

export type Solid = { id: string; material: Material; grid: RayGrid };

/** What light lands on: something opaque, which throws this share of it back, or a wall. It is infinitely thick where it has no other side. */
export type Met = { bright: number } | { material: Material; mm: number };

export type Walks = {
  /** `passed`: the light there has been through a wall. */
  areas: { passed: boolean }[];
  mets: Met[];
  /** Of each landing: its area, and what is there. */
  areaOf: number[];
  metOf: number[];
  /** Where the light of the lamp lands at first, by draw: the number of a landing, or `AWAY` when nothing is in the way. */
  first: number[][];
  /** Where light lands next, by draw. For area `i`, at `2 * i` what it throws back, and at `2 * i + 1` what comes through. */
  next: number[][][];
  /** Of each landing: the place that it throws light back from, and the one where light comes out behind that wall. */
  backAt: number[];
  outAt: number[];
  /** Of each place, how large it is. */
  placesM2: number[];
  /** The number of the place around a point just before a face that looks this way, or `AWAY` when no light ever leaves it. */
  placeAt: (solid: Solid, before: Vector3, facing: Vector3) => number;
};
export const AWAY = -1;

const UP = new Vector3(0, 1, 0);
const turned = new Quaternion();
const out = new Vector3();

/** A way out of a point, for two numbers from 0 to 1: any way alike, or mostly `ahead`, as light leaves an LED or a matt face. */
export function wayOut(a: number, b: number, ahead: Vector3 | null): Vector3 {
  const cos = ahead ? Math.sqrt(a) : 2 * a - 1;
  const sin = Math.sqrt(1 - cos * cos);
  out.set(Math.cos(2 * Math.PI * b) * sin, cos, Math.sin(2 * Math.PI * b) * sin);
  return ahead ? out.applyQuaternion(turned.setFromUnitVectors(UP, ahead)) : out;
}

/** How bright a linear color is, next to white. */
export const brightnessOf = ([r, g, b]: number[]): number => 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;

/** What some light meets first, and where. */
export function firstMet(from: Vector3, way: Vector3, solids: Solid[]): (Crossing & { solid: Solid }) | null {
  let met: (Crossing & { solid: Solid }) | null = null;
  for (const solid of solids) {
    const [first] = solid.grid.crossings(from, way, met?.atM ?? FAR_M, true);
    if (first && first.atM < (met?.atM ?? Infinity)) met = { ...first, solid };
  }
  return met;
}

export const aimOf = ({ aim }: Light): Vector3 | null => (aim ? new Vector3(...aim).normalize() : null);
/** What carries a lamp does not stand in its light, unless it is the shade itself. */
export const carrierOf = ({ partId }: Light, solids: Solid[]): string | undefined => solids.find(({ id, material }) => id === partId && !isTranslucent(material))?.id;

/** Where light leaves again: just before the face that it landed on and, when that wall has another side, just after it, on the way of `inwards`. */
type Side = { solid: Solid; before: Vector3; after: Vector3 | null; inwards: Vector3 };
type Landed = { landing: number; side: Side };

/** The walks of the light of a lamp. The same ones on every run. */
export function* follow(light: Light, solids: Solid[]): Generator<void, Walks, void> {
  const draws = () => Array.from({ length: DRAWS }, (): number[] => []);
  const [areas, mets, areaOf, metOf, first, next, backAt, outAt, placesM2]: [Walks['areas'], Met[], number[], number[], number[][], number[][][], number[], number[], number[]] = [[], [], [], [], draws(), [], [], [], []];
  const areaBy = new Map<string, number>();
  const metBy = new Map(solids.map((solid) => [solid, new Map<number, number>()]));
  const brightBy = new Map(solids.map((solid) => [solid, isTranslucent(solid.material) ? null : brightnessOf(new Color(solid.material.color).toArray())]));
  /** Of each area, a place to leave from. */
  const sides: (Side | undefined)[] = [];
  let seed = 1;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  /** The number of something in its list, where it is put when it is new. */
  const numberOf = <T,>(by: Map<T, number>, key: T, list: unknown[], add: () => void) => {
    if (!by.has(key)) {
      by.set(key, list.length);
      add();
    }
    return by.get(key)!;
  };

  const [lamp, ahead, carrier] = [new Vector3(...light.positionM), aimOf(light), carrierOf(light, solids)];
  const others = solids.filter(({ id }) => id !== carrier);
  const farM = Array.from({ length: AT_ONCE * 4 }, (_, i) => firstMet(lamp, wayOut((i * EVENLY_A) % 1, (i * EVENLY_B) % 1, ahead), others)?.atM ?? 0).filter((atM) => atM > 0);
  const nearM = (AREA * farM.reduce((sum, atM) => sum + atM, 0)) / farM.length;

  /** The areas are larger far from the lamp. */
  const timesNear = (at: Vector3) => Math.max(0, Math.floor(Math.log2(at.distanceTo(lamp) / nearM / 4)));
  const numberBy = new Map(solids.map((solid, i) => [solid, i]));
  const placeBy = new Map<number, number>();
  const toLamp = new Vector3();
  /** The solid, the size, the cell from the lamp, the way, and whether the lamp shines there: what is on both sides of a screen is not one place. No cell is more than 16 away. */
  const keyOf = (solid: Solid, before: Vector3, facing: Vector3) => {
    const times = timesNear(before);
    const cell = (value: number, from: number) => Math.floor((value - from) / (nearM * 2 ** times) + OFF) + 16;
    const place = (cell(before.x, lamp.x) * 32 + cell(before.y, lamp.y)) * 32 + cell(before.z, lamp.z);
    const way = (Math.round(facing.x) + 1) * 9 + (Math.round(facing.y) + 1) * 3 + Math.round(facing.z) + 1;
    toLamp.subVectors(lamp, before);
    const lit = toLamp.dot(facing) > 0 && others.every(({ grid }) => grid.crossings(before, toLamp, 1, true).length === 0);
    return (((numberBy.get(solid)! * 32 + times) * 32768 + place) * 27 + way) * 2 + (lit ? 1 : 0);
  };

  /** Null when nothing is in the way. The light comes from a lamp, or it `leaves` a part, by a face that looks this way. */
  const land = (from: Vector3, way: Vector3, leaves: { solid: Solid; facing: Vector3 } | null, passed: boolean, among = solids): Landed | null => {
    const met = firstMet(from, way, among);
    if (!met) return null;
    const { solid } = met;
    const { material, grid } = solid;
    const bright = brightBy.get(solid)!;
    const clear = bright === null;
    // It is already in the next part, which lies against that face. But in something opaque that it never left, it stays. A part that is modeled inside out has an even number of faces ahead.
    const against = met.out && leaves !== null && (clear || solid !== leaves.solid) && grid.crossings(from, leaves.facing, FAR_M).length % 2 === 1;
    const inwards = against ? leaves.facing.clone() : grid.normalOf(met.face, new Vector3());
    if (inwards.dot(way) < 0) inwards.negate();
    const at = from.clone();
    if (!against) at.addScaledVector(way, met.atM).addScaledVector(inwards, SKIN_M);

    let [mm, after, behind]: [number, Vector3 | null, string] = [Infinity, null, ''];
    // In a wall from the start, there is no telling how light gets out of it.
    const [end] = clear && met.out === against ? grid.crossings(at, inwards, FAR_M, true) : [];
    if (end?.out) {
      mm = Math.round((end.atM + SKIN_M) * 1e6) / 1000;
      after = at.clone().addScaledVector(inwards, end.atM + SKIN_M);
      behind = firstMet(after, inwards, solids)?.solid.id ?? '';
    }
    const side: Side = { solid, before: at.addScaledVector(inwards, -2 * SKIN_M), after, inwards };

    const sizeM = nearM * 2 ** timesNear(at);
    const cell = `${Math.floor(at.x / sizeM)},${Math.floor(at.y / sizeM)},${Math.floor(at.z / sizeM)},${sizeM}`;
    const area = numberOf(areaBy, `${cell}>${Math.round(inwards.x)},${Math.round(inwards.y)},${Math.round(inwards.z)}>${passed}>${solid.id}>${behind}`, areas, () => {
      areas.push({ passed });
      next.push(draws(), draws());
    });
    if (clear ? end?.out : bright > 0) sides[area] ??= side;
    const placeOf = (before: Vector3, facing: Vector3) => numberOf(placeBy, keyOf(solid, before, facing), placesM2, () => placesM2.push(0));
    backAt.push(placeOf(side.before, inwards.clone().negate()));
    outAt.push(side.after ? placeOf(side.after, inwards) : AWAY);
    areaOf.push(area);
    metOf.push(numberOf(metBy.get(solid)!, mm, mets, () => mets.push(clear ? { material, mm } : { bright })));
    return { landing: areaOf.length - 1, side };
  };

  /** One step from a place, back or through, in a new way. */
  const step = ({ landing, side: { solid, before, after, inwards } }: Landed, through: 0 | 1, draw: number): Landed | null => {
    const area = areaOf[landing]!;
    const facing = through ? inwards : inwards.clone().negate();
    const to = land(through ? after! : before, wayOut(random(), random(), facing), { solid, facing }, through === 1 || areas[area]!.passed);
    next[2 * area + through]![draw]!.push(to?.landing ?? AWAY);
    return to;
  };

  /** Counts how large the places are, once they are all known. */
  function* measure(): Generator<void, Walks, void> {
    const facing = new Vector3();
    const eachM2 = (nearM * MEASURED) ** 2;
    for (const solid of farM.length > 0 ? solids : []) {
      const each = Math.max(eachM2, solid.grid.areaM2 / MOST_MEASURES);
      let count = 0;
      for (const { at, face } of solid.grid.pointsOn(each)) {
        if (++count % AT_ONCE === 0) yield;
        solid.grid.normalOf(face, facing);
        const place = placeBy.get(keyOf(solid, at.addScaledVector(facing, SKIN_M), facing));
        if (place !== undefined) placesM2[place]! += each;
      }
    }
    return walks;
  }
  const walks: Walks = { areas, mets, areaOf, metOf, first, next, backAt, outAt, placesM2, placeAt: (solid, before, facing) => placeBy.get(keyOf(solid, before, facing)) ?? AWAY };

  const stand = plasticOf(STAND_IN.optics!);
  const starts = Array.from({ length: DRAWS }, () => [random(), random()] as const);
  let began = 0;
  for (let enough = LANDINGS; ; enough += LANDINGS) {
    for (; (farM.length > 0 && areaOf.length < enough) || began % DRAWS > 0; began++) {
      yield;
      const draw = began % DRAWS;
      const [a, b] = starts[draw]!;
      const walking: [Landed, through: 0 | 1][] = [];
      const goOn = (to: Landed | null, how: 'straight' | 'around') => {
        if (!to) return;
        const met = mets[metOf[to.landing]!]!;
        const { through, back }: Shares = 'bright' in met ? { through: 0, back: met.bright } : met.mm < Infinity ? stand(met.mm)[how] : { through: 0, back: 0 };
        if (random() < Math.min(back, MOST_BACK)) walking.push([to, 0]);
        if (to.side.after && random() < through) walking.push([to, 1]);
      };
      for (let i = first[draw]!.length, end = i + AT_ONCE; i < end; i++) {
        const to = land(lamp, wayOut((a + i * EVENLY_A) % 1, (b + i * EVENLY_B) % 1, ahead), null, false, others);
        first[draw]!.push(to?.landing ?? AWAY);
        goOn(to, 'straight');
      }
      while (walking.length > 0) {
        const [from, through] = walking.pop()!;
        goOn(step(from, through, draw), 'around');
      }
    }
    // Where all the walks ended, one more leaves: with other plastics, there is light there.
    for (let area = 0; area < areas.length; area++) {
      const side = sides[area];
      for (const through of [0, 1] as const) {
        if (!side || (through === 1 && !side.after) || next[2 * area + through]!.some((one) => one.length > 0)) continue;
        step({ landing: areaOf.indexOf(area), side }, through, 0);
      }
    }
    if (farM.length === 0 || enough >= MOST_LANDINGS || endsOf(walks, (_, mm) => stand(mm)).doubt < WELL) return yield* measure();
  }
}

/** Shares of the light of a lamp. */
export type Ends = {
  /** What comes out through the walls, and with nothing in its way. */
  walls: number;
  open: number;
  /** What ends in a wall that has no other side: it cannot be followed. */
  lost: number;
  /** What comes out as it came from the lamp, turned by no wall. */
  unturned: number;
  /** What lands on walls after it was turned, each time. */
  again: number;
  /** Of each place, in lumens for each m²: what leaves it, thrown back or out of the wall. */
  leaves: Float64Array;
  /** How far what comes out may be from what more walks would tell, 95 times of 100. */
  doubt: number;
};

/** Where the light of a lamp ends, for what each wall does with it. */
export function endsOf(walks: Walks, passes: (material: Material, mm: number) => Passage): Ends {
  const passages = walks.mets.map((met): Passage => {
    if ('mm' in met) return met.mm < Infinity ? passes(met.material, met.mm) : { straight: DARK, around: DARK, unturned: 0 };
    const thrown = { through: 0, back: met.bright };
    return { straight: thrown, around: thrown, unturned: 0 };
  });
  const { first, next } = walks;
  // What leaves an area leaves it in all the ways that were walked from there.
  const ways = next.map((byDraw) => byDraw.flat());
  const starts = first.flat();
  const all = trade(walks, passages, starts, ways);
  // Those of one draw may be missing.
  const each = first.map((starts, draw) => trade(walks, passages, starts, next.map((byDraw, from) => (byDraw[draw]!.length > 0 ? byDraw[draw]! : ways[from]!))));
  const apart = (key: 'walls' | 'open') => {
    const mean = each.reduce((sum, one) => sum + one[key], 0) / DRAWS;
    return Math.sqrt(each.reduce((sum, one) => sum + (one[key] - mean) ** 2, 0) / (DRAWS - 1));
  };
  const { backAt, outAt, placesM2, metOf } = walks;
  const leaves = new Float64Array(placesM2.length);
  let again = 0;
  const leave = (landing: number, amount: number, { back, through }: Shares) => {
    leaves[backAt[landing]!]! += amount * back;
    if (outAt[landing] !== AWAY) leaves[outAt[landing]!]! += amount * through;
  };
  for (const landing of starts) if (landing !== AWAY) leave(landing, 1 / starts.length, passages[metOf[landing]!]!.straight);
  ways.forEach((on, from) => {
    const amount = all.sent[from]! / on.length;
    if (amount > 0) for (const landing of on) {
      if (landing === AWAY) continue;
      const met = metOf[landing]!;
      const wall = walks.mets[met]!;
      if ('mm' in wall && wall.mm < Infinity) again += amount;
      leave(landing, amount, passages[met]!.around);
    }
  });
  placesM2.forEach((m2, place) => (leaves[place] = m2 > 0 ? leaves[place]! / m2 : 0));
  return { ...all, again, leaves, doubt: all.settled ? OF_EIGHT * Math.max(apart('walls'), apart('open')) : 1 };
}
const DARK: Shares = { through: 0, back: 0 };

/** The areas trade light until this little of it is left, or until this little changes from one round to the next, some times in a row. */
const LITTLE = 1e-9;
const STEADY = 1e-5;
const IN_A_ROW = 3;
const MOST_ROUNDS = 1000;

/** From where the light of the lamp `starts`, and by the `ways` from each area. */
function trade({ areas, mets, areaOf, metOf }: Walks, passages: Passage[], starts: number[], ways: number[][]): Omit<Ends, 'doubt' | 'again' | 'leaves'> & { settled: boolean; /** What left by each of the `ways`, all in all. */ sent: Float64Array } {
  const ends = { walls: 0, open: 0, lost: 0, unturned: 0 };
  const sent = new Float64Array(ways.length);
  let light = new Float64Array(ways.length);
  const endless = mets.map((met) => 'mm' in met && met.mm === Infinity);
  const land = (landing: number, amount: number, { through, back }: Shares) => {
    const area = areaOf[landing]!;
    if (endless[metOf[landing]!]) ends.lost += amount;
    light[2 * area]! += amount * back;
    // It is not out yet: something may be on its way, also when nothing is straight ahead.
    light[2 * area + 1]! += amount * through;
  };
  let straight = new Float64Array(areas.length);
  for (const landing of starts) {
    if (landing === AWAY) {
      ends.open += 1 / starts.length;
      continue;
    }
    const { straight: shares, unturned } = passages[metOf[landing]!]!;
    land(landing, 1 / starts.length, shares);
    straight[areaOf[landing]!]! += unturned / starts.length;
  }

  // As it came, through one wall after the other.
  for (let wall = 0; wall < DRAWS && straight.some((amount) => amount > LITTLE); wall++) {
    const before = straight;
    straight = new Float64Array(areas.length);
    before.forEach((amount, area) => {
      const on = ways[2 * area + 1]!;
      if (amount > 0) for (const landing of on) {
        const kept = (amount / on.length) * (landing === AWAY ? 1 : passages[metOf[landing]!]!.unturned);
        if (landing !== AWAY) straight[areaOf[landing]!]! += kept;
        else ends.unturned += kept;
      }
    });
  }

  let left = light.reduce((sum, amount) => sum + amount, 0);
  let [told, steady] = [-1, 0];
  for (let round = 0; round < MOST_ROUNDS && left > LITTLE; round++) {
    const [before, was] = [light, { ...ends }];
    light = new Float64Array(ways.length);
    for (let from = 0; from < before.length; from++) {
      if (before[from] === 0) continue;
      sent[from]! += before[from]!;
      const on = ways[from]!;
      const amount = before[from]! / on.length;
      const passed = from % 2 === 1 || areas[from / 2]!.passed;
      for (const landing of on) {
        if (landing === AWAY) {
          ends[passed ? 'walls' : 'open'] += amount;
          continue;
        }
        const met = metOf[landing]!;
        land(landing, amount, passages[met]!.around);
      }
    }
    const still = light.reduce((sum, amount) => sum + amount, 0);
    const gone = left - still;
    left = still;
    // Nothing of it ever ends: all around is closed, and perfectly white.
    if (gone < LITTLE * LITTLE) return { ...ends, sent, settled: true };
    // After some rounds, each one is like the one before, only with less light: the rest ends as this one did.
    const rest = (key: keyof typeof ends) => ends[key] + ((ends[key] - was[key]) * left) / gone;
    const now = rest('walls') + rest('open');
    steady = Math.abs(now - told) < STEADY ? steady + 1 : 0;
    told = now;
    if (steady === IN_A_ROW) return { walls: rest('walls'), open: rest('open'), lost: rest('lost'), unturned: ends.unturned, sent: sent.map((all, from) => all + (before[from]! * left) / gone), settled: true };
  }
  return { ...ends, sent, settled: left <= LITTLE };
}
