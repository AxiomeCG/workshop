/**
 * Pairs drawn by chance, and what must be said of each. That is worked out from the corners of its shapes alone, with nothing of
 * what it is held against: two solids without a hollow are as far apart as they are the way in which they are the farthest.
 */

import { BufferGeometry, Float32BufferAttribute, Quaternion, Vector3 } from 'three';
import type { Fit } from '../../model/assemblySchema';
import { LIMITS_MM, type Answer } from '../fits';
import type { PairSide } from '../pairs';
import { DEFAULT_ERRORS, type PrinterErrors } from '../profile';

export type Chance = () => number;
/** The same numbers for the same seed. */
export function chanceOf(seed: number): Chance {
  let state = seed;
  for (let i = 0; i < 8; i++) state = (state * 48271) % 2147483647;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}
export type Drawn = { family: string; sides: [PairSide, PairSide]; kind: Fit['kind']; errors: PrinterErrors; answer: Answer; /** Null where the two printers' ways or none say it. */ gapMm: number | null; text: string };

/* ——— Solids without a hollow ——— */

/** In millimeters. `ways` are straight out of its faces, and `along` the ways that its edges go. */
type Block = { corners: Vector3[]; faces: number[][]; ways: Vector3[]; along: Vector3[]; edges: [number, number][] };

/** An outline seen from the front, from z = −`long` / 2 to `long` / 2. Its corners go around against the clock. */
function bar(outline: [number, number][], long: number): Block {
  const n = outline.length;
  const corners = [-long / 2, long / 2].flatMap((z) => outline.map(([x, y]) => new Vector3(x, y, z)));
  const next = (i: number) => (i + 1) % n;
  const around = Array.from({ length: n }, (_, i) => i);
  const sides = around.map((i) => corners[next(i)]!.clone().sub(corners[i]!).normalize());
  return {
    corners,
    faces: [around.map((i) => n - 1 - i), around.map((i) => n + i), ...around.map((i) => [i, next(i), n + next(i), n + i])],
    ways: [new Vector3(0, 0, -1), new Vector3(0, 0, 1), ...sides.map(({ x, y }) => new Vector3(y, -x, 0))],
    along: [new Vector3(0, 0, 1), ...sides],
    edges: around.flatMap((i): [number, number][] => [[i, next(i)], [n + i, n + next(i)], [i, n + i]]),
  };
}
const turned = ({ corners, ways, along, ...rest }: Block, turn: Quaternion): Block => ({ ...rest, corners: corners.map((at) => at.clone().applyQuaternion(turn)), ways: ways.map((way) => way.clone().applyQuaternion(turn)), along: along.map((way) => way.clone().applyQuaternion(turn)) });
const moved = (block: Block, by: Vector3): Block => ({ ...block, corners: block.corners.map((at) => at.clone().add(by)) });
const farthest = ({ corners }: Block, way: Vector3): number => corners.reduce((most, at) => Math.max(most, at.dot(way)), -Infinity);
/** From the first to the second, that way. */
const between = (a: Block, b: Block, way: Vector3): number => -farthest(b, way.clone().negate()) - farthest(a, way);

/** How far two blocks are apart, and which way: under 0, how far one has to go to be out of the other. */
function apart(a: Block, b: Block): { mm: number; way: Vector3 } {
  let best = { mm: -Infinity, way: new Vector3() };
  const attempt = (way: Vector3) => {
    if (way.lengthSq() < 1e-12) return;
    const mm = between(a, b, way.normalize());
    if (mm > best.mm) best = { mm, way };
  };
  for (const way of a.ways) attempt(way.clone());
  for (const way of b.ways) attempt(way.clone().negate());
  for (const one of a.along) for (const other of b.along) for (const sign of [1, -1]) attempt(one.clone().cross(other).multiplyScalar(sign));
  if (best.mm <= 0) return best;
  // From a corner to a corner, and straight to an edge.
  for (const [own, other, sign] of [[a, b, 1], [b, a, -1]] as const) {
    for (const at of own.corners) {
      for (const [i, j] of other.edges) {
        const along = other.corners[j]!.clone().sub(other.corners[i]!);
        const share = Math.min(1, Math.max(0, at.clone().sub(other.corners[i]!).dot(along) / along.lengthSq()));
        attempt(other.corners[i]!.clone().addScaledVector(along, share).sub(at).multiplyScalar(sign));
      }
    }
  }
  return best;
}
/** The second one, moved along a way until it is that far from the first. */
function setApart(a: Block, b: Block, way: Vector3, mm: number): { block: Block; way: Vector3 } {
  let far = 60;
  for (let time = 0; time < 40; time++) {
    const now = apart(a, moved(b, way.clone().multiplyScalar(far)));
    if (Math.abs(now.mm - mm) < 1e-9) break;
    far -= (now.mm - mm) / Math.max(0.05, now.way.dot(way));
  }
  const block = moved(b, way.clone().multiplyScalar(far));
  return { block, way: apart(a, block).way };
}

/** In meters. Each face is split from one of its corners; `finer` splits every triangle at the middles of its edges, and some of them from their own middle too. */
function meshOf(blocks: Block[], finer: number, chance: Chance): BufferGeometry {
  let triangles = blocks.flatMap(({ corners, faces }) => faces.flatMap((face) => face.slice(2).map((to, i) => [face[0]!, face[i + 1]!, to].map((corner) => corners[corner]!))));
  for (let time = 0; time < finer; time++) {
    triangles = triangles.flatMap(([a, b, c]) => {
      const [ab, bc, ca] = [[a!, b!], [b!, c!], [c!, a!]].map(([from, to]) => from!.clone().add(to!).divideScalar(2)) as [Vector3, Vector3, Vector3];
      return [[a!, ab, ca], [ab, b!, bc], [ca, bc, c!], [ab, bc, ca]];
    });
  }
  if (finer > 0) {
    triangles = triangles.flatMap(([a, b, c]) => {
      const middle = a!.clone().add(b!).add(c!).divideScalar(3);
      return chance() < 0.3 ? [[a!, b!, middle], [b!, c!, middle], [c!, a!, middle]] : [[a!, b!, c!]];
    });
  }
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(triangles.flat().flatMap((at) => at.toArray().map((value) => value / 1000)), 3));
}

/* ——— How much room there is ——— */

/** It can go so far that way, less what there must be. */
type Wall = { way: Vector3; mm: number };
const FAR = 40;
/** The most room there is on all sides at once, and where: of every four walls that it may lie against, the place where it has as much from each. Infinity when nothing holds it. `far` is how far it may go along x, y and z. */
function mostRoom(walls: Wall[], far = [FAR, FAR, FAR]): { mm: number; at: Vector3 } {
  const rows = [...walls.map(({ way, mm }) => [...way.toArray(), 1, mm]), ...far.flatMap((mm, axis) => [1, -1].map((sign) => [...[0, 1, 2].map((k) => (k === axis ? sign : 0)), 0, mm]))];
  let best = { mm: -Infinity, at: new Vector3() };
  const pick = (from: number, some: number[][]) => {
    if (some.length === 4) {
      const place = solved(some);
      if (place && place[3]! > best.mm && rows.every((row) => row[0]! * place[0]! + row[1]! * place[1]! + row[2]! * place[2]! + row[3]! * place[3]! <= row[4]! + 1e-7)) best = { mm: place[3]!, at: new Vector3(place[0], place[1], place[2]) };
      return;
    }
    for (let i = from; i < rows.length; i++) pick(i + 1, [...some, rows[i]!]);
  };
  pick(0, []);
  return best.mm > FAR / 4 ? { mm: Infinity, at: best.at } : best;
}
/**
 * The same for one block between others, from where it is: to where it has as much from all of them, and from there again, as
 * past a corner there is more room than it looked from before it. Null when it goes far: between sides that lean it has more
 * and more room, and how far it goes then is not for this to say.
 */
function roomOf(a: Block, others: Block[], more: (way: Vector3) => number, far?: number[]): number | null {
  const at = new Vector3();
  for (let time = 0; time < 12 && at.length() < 0.8; time++) {
    const walls = others.map((one) => {
      const { mm, way } = apart(moved(a, at), one);
      return { way, mm: mm - more(way) };
    });
    const room = mostRoom(walls, far);
    if (room.mm - Math.min(...walls.map(({ mm }) => mm)) < 1e-5) return room.mm;
    at.add(room.at);
  }
  return null;
}
/** Four equations. */
function solved(rows: number[][]): number[] | null {
  const all = rows.map((row) => [...row]);
  for (let i = 0; i < 4; i++) {
    const pivot = all.slice(i).reduce((most, row, k) => (Math.abs(row[i]!) > Math.abs(all[most]![i]!) ? i + k : most), i);
    if (Math.abs(all[pivot]![i]!) < 1e-9) return null;
    [all[i], all[pivot]] = [all[pivot]!, all[i]!];
    for (let j = 0; j < 4; j++) {
      if (j === i) continue;
      const times = all[j]![i]! / all[i]![i]!;
      for (let k = i; k < 5; k++) all[j]![k]! -= times * all[i]![k]!;
    }
  }
  return all.map((row, i) => row[4]! / row[i]!);
}

/* ——— What must be said ——— */

type Made = { bought: [boolean, boolean]; up: [Vector3, Vector3]; errors: PrinterErrors };
/** What a way takes more than usual on this printer, on each side, with `inner` inside of the other. What was measured is along the plate, and what is bought has its size. */
function moreOf({ bought, up, errors }: Made, inner: 0 | 1, way: Vector3): number {
  const ofWay = (i: number, usual: number, measured: number) => (bought[i] ? 0 : usual + (measured - usual) * Math.sqrt(Math.max(0, 1 - up[i]!.dot(way) ** 2)));
  return (ofWay(inner, 0, errors.outsideMm) - ofWay(1 - inner, -0.2, errors.holeMm) - 0.2) / 2;
}
/** Null too near to where it changes. */
function saidOf(kind: Exclude<Fit['kind'], 'touch'>, roomMm: number, isHeld: boolean): Answer | null {
  const { from, to } = LIMITS_MM[kind];
  if (Math.abs(roomMm - from) < 0.009 || Math.abs(roomMm - to) < 0.009) return null;
  return roomMm < from ? 'too-tight' : roomMm > to ? 'too-loose' : !isHeld && (kind === 'press' || kind === 'snug') ? 'unchecked' : 'good';
}

/* ——— By chance ——— */

const KINDS = ['press', 'snug', 'slide', 'slide', 'free'] as const;
/** So many sides make a round bar. */
const ROUND = 24;
const turnOf = (chance: Chance): Quaternion => new Quaternion(...([0, 1, 2, 3].map(() => chance() * 2 - 1) as [number, number, number, number])).normalize();
const wayOf = (chance: Chance): Vector3 => new Vector3(0, 0, 1).applyQuaternion(turnOf(chance));
const among = <T>(chance: Chance, all: readonly T[]): T => all[Math.floor(chance() * all.length)]!;
/** Corners on an oval, at any place or all as far from each other. Some are thin, with a sharp edge up and down. */
function outlineOf(chance: Chance, sides: number): [number, number][] {
  const isThin = chance() < 0.3;
  const [wide, tall, first] = isThin ? [0.8 + chance() * 1.2, 4 + chance() * 2, Math.PI / 2 - (2 * Math.PI) / sides] : [3 + chance() * 3, 3 + chance() * 3, chance() * 2 * Math.PI];
  const isEven = !isThin && chance() < 0.5;
  const shares = Array.from({ length: sides }, () => (isEven || isThin ? 1 : 0.4 + chance()));
  const sum = shares.reduce((a, b) => a + b, 0);
  let angle = first;
  return shares.map((share) => {
    angle += (share / sum) * 2 * Math.PI;
    return [wide * Math.cos(angle), (isEven ? wide : tall) * Math.sin(angle)];
  });
}
/** Around the limits of each kind, on both sides of them. */
const roomFor = (chance: Chance, kind: (typeof KINDS)[number]): number => {
  const { from, to } = LIMITS_MM[kind];
  return chance() < 0.5 ? from - 0.01 - chance() * 0.07 : chance() < 0.7 ? from + (to - from) * chance() : to + 0.01 + chance() * 0.2;
};
const madeBy = (chance: Chance): Made => {
  const isMeasured = chance() < 0.4;
  const own = among(chance, [[false, false], [false, false], [true, false], [false, true]] as [boolean, boolean][]);
  const up = () => (chance() < 0.5 ? among(chance, [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]) : wayOf(chance));
  return { bought: own, up: [up(), up()], errors: isMeasured ? { outsideMm: chance() * 0.3, holeMm: -chance() * 0.4, from: { outside: 'measured', hole: 'measured' } } : DEFAULT_ERRORS };
};

/** Two bars that go by each other any way, or two blocks that lie any way: nothing is on the other side. */
function loose(chance: Chance, isCrossed: boolean): Draw {
  const kind = among(chance, [...KINDS, 'touch'] as const);
  const made = madeBy(chance);
  const block = () => bar(outlineOf(chance, among(chance, isCrossed ? [3, 4, 4, 5, 6, 8, ROUND, ROUND] : [3, 4, 4, 5, 6, 8])), isCrossed ? 30 : 4 + chance() * 12);
  // Across each other by no less than 12°, so that they do pass each other within their length.
  const turns = isCrossed ? [new Quaternion(), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.21 + chance() * (Math.PI - 0.42))] : [turnOf(chance), turnOf(chance)];
  const [a, b] = turns.map((turn) => turned(block(), turn)) as [Block, Block];
  const wanted = kind === 'touch' ? among(chance, [-1.2, -0.3, -0.2, -0.12, -0.08, -0.03, 0, 0.02, 0.04, 0.07, 0.2, 0.6]) : roomFor(chance, kind);
  if (kind !== 'touch' && wanted < -0.04) return null;
  const { block: other, way } = setApart(a, b, isCrossed ? new Vector3(0, 1, 0) : wayOf(chance), wanted);
  const gapMm = apart(a, other).mm;
  if (kind === 'touch') return { blocks: [[a], [other]], kind, made, answer: Math.abs(Math.abs(gapMm) - 0.05) < 0.005 ? null : gapMm < -0.05 ? 'overlap' : gapMm <= 0.05 ? 'good' : 'out-of-reach', gapMm: Math.max(0, gapMm) };
  const both = ([0, 1] as const).map((inner) => saidOf(kind, gapMm - moreOf(made, inner, way), false));
  return { blocks: [[a], [other]], kind, made, answer: both.includes(null) ? null : both[0] === both[1] ? both[0]! : 'unchecked', gapMm };
}

/** One in the middle of others that are all around it: a wall, or an edge that goes any way, on each of six sides. */
function among6(chance: Chance): Draw {
  const kind = among(chance, KINDS);
  const made: Made = { bought: [false, false], up: [wayOf(chance), wayOf(chance)], errors: DEFAULT_ERRORS };
  const a = turned(bar(outlineOf(chance, among(chance, [3, 4, 5, 6, 8])), 6 + chance() * 8), turnOf(chance));
  const frame = turnOf(chance);
  // What is in two of them at once is deeper in both together than in each.
  const roomMm = Math.max(0.005, roomFor(chance, kind));
  const blocks: Block[] = [];
  for (const axis of [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)]) {
    const aside = (chance() - 0.5) * roomMm * 1.6;
    for (const sign of [1, -1]) {
      const way = axis.clone().multiplyScalar(sign).applyQuaternion(frame).addScaledVector(wayOf(chance), 0.25).normalize();
      const own = turned(bar(chance() < 0.3 ? [[-12, -2], [12, -2], [12, 2], [-12, 2]] : outlineOf(chance, among(chance, [3, 4, 5, 6])), 30), turnOf(chance));
      blocks.push(setApart(a, own, way, roomMm + sign * aside + (chance() < 0.3 ? chance() * 0.4 : 0)).block);
    }
  }
  const mm = roomOf(a, blocks, () => 0);
  return mm === null ? null : { blocks: [[a], blocks], kind, made, answer: saidOf(kind, mm, true), gapMm: mm };
}

/** A bar between two walls, and between two edges that go across it. */
function guided(chance: Chance): Draw {
  const kind = among(chance, KINDS);
  const made = madeBy(chance);
  const a = bar(outlineOf(chance, among(chance, [3, 4, 4, 5, 6, 8, ROUND])), 34);
  const ways = [new Vector3(1, 0, 0), new Vector3(0, 1, 0)];
  const rooms = ways.map(() => Math.max(-0.04, roomFor(chance, kind)));
  const gaps = ways.map((way, i) => rooms[i]! + moreOf(made, 0, way));
  if (gaps.some((mm) => mm < -0.04)) return null;
  const aside = gaps.map((mm) => (chance() - 0.5) * Math.max(0, mm) * 1.8);
  const blocks = ways.flatMap((way, i) =>
    [1, -1].map((sign) => {
      const out = way.clone().multiplyScalar(sign);
      const own = i === 0 ? bar([[-2, -9], [2, -9], [2, 9], [-2, 9]], 22) : turned(bar(outlineOf(chance, among(chance, [3, 4, 5, 8, ROUND])), 30), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.3 + chance() * (Math.PI - 0.6)));
      return setApart(a, own, out, gaps[i]! + sign * aside[i]!).block;
    }),
  );
  // It is the same all along it. Where an edge is not straight in front of it, it has more room a little to one side.
  const mm = roomOf(a, blocks, (way) => moreOf(made, 0, way), [FAR, FAR, 0]);
  return mm === null ? null : { blocks: [[a], blocks], kind, made, answer: saidOf(kind, mm, true), gapMm: made.errors === DEFAULT_ERRORS && !made.bought.includes(true) ? mm : null };
}

/** A block that lies any way in a hole with flat sides, of which there may be many. */
function tilted(chance: Chance): Draw {
  const kind = among(chance, KINDS);
  const made = madeBy(chance);
  const isStraight = chance() < 0.4;
  const a = turned(bar(outlineOf(chance, among(chance, isStraight ? [3, 5, 8, 24, 48] : [3, 4, 4, 6, 8])), isStraight ? 20 : 5 + chance() * 9), isStraight ? new Quaternion() : turnOf(chance));
  const sides = among(chance, [3, 4, 4, 5, 6, 12, 24]);
  const first = chance() * Math.PI;
  const ways = Array.from({ length: sides }, (_, i) => new Vector3(Math.cos(first + (i / sides) * 2 * Math.PI), Math.sin(first + (i / sides) * 2 * Math.PI), 0));
  // A hole that is so much wider on each side leaves it that much more.
  const least = mostRoom(ways.map((way) => ({ way, mm: -farthest(a, way) - moreOf(made, 0, way) })));
  const roomMm = Math.max(-0.04, roomFor(chance, kind));
  const toSide = roomMm - least.mm;
  const walls = ways.map((way) => ({ way, mm: toSide - farthest(a, way) }));
  if (walls.some(({ way }) => roomMm + moreOf(made, 0, way) < -0.04)) return null;
  const tall = 1 + Math.max(farthest(a, new Vector3(0, 0, 1)), farthest(a, new Vector3(0, 0, -1)));
  const out = toSide / Math.cos(Math.PI / sides);
  const corner = (i: number, far: number): [number, number] => [(out + far) * Math.cos(first + ((i + 0.5) / sides) * 2 * Math.PI), (out + far) * Math.sin(first + ((i + 0.5) / sides) * 2 * Math.PI)];
  // One block for each side: together they go all around.
  const blocks = ways.map((_, i) => bar([corner(i - 1, 0), corner(i - 1, 5), corner(i, 5), corner(i, 0)], 2 * tall));
  const at = new Vector3(least.at.x, least.at.y, 0);
  const drawn = moved(a, at.addScaledVector(new Vector3(chance() - 0.5, chance() - 0.5, 0), Math.max(0, roomMm) * 0.8));
  // Aside, it may be drawn deeper in a wall than what is left alone.
  if (walls.some(({ way, mm }) => mm + farthest(a, way) - farthest(drawn, way) < -0.04)) return null;
  return { blocks: [[drawn], blocks], kind, made, answer: saidOf(kind, roomMm, true), gapMm: null };
}

type Draw = { blocks: [Block[], Block[]]; kind: Fit['kind']; made: Made; answer: Answer | null; gapMm: number | null } | null;
const FAMILIES: Record<string, (chance: Chance) => Draw> = {
  'bars across each other': (chance) => loose(chance, true),
  'blocks that lie any way': (chance) => loose(chance, false),
  'between six': among6,
  'between walls and edges': guided,
  'tilted in a hole': tilted,
};
export const FAMILY_NAMES = Object.keys(FAMILIES);

/** One of a family, meshed, turned and named by chance. */
export function draw(chance: Chance, family = among(chance, FAMILY_NAMES)): Drawn {
  for (;;) {
    const one = FAMILIES[family]!(chance);
    if (!one || one.answer === null) continue;
    const { blocks, kind, made, answer, gapMm } = one;
    const turn = turnOf(chance);
    const by = new Vector3(chance() - 0.5, chance() - 0.5, chance() - 0.5).multiplyScalar(300);
    const finer = blocks.map(() => among(chance, [0, 0, 1, 2]));
    const sides = blocks.map((all, i): PairSide => ({
      part: { id: 'ab'[i]!, name: 'ab'[i]! }, bought: made.bought[i]!, up: made.up[i]!.clone().applyQuaternion(turn),
      mesh: meshOf(all.map((block) => moved(turned(block, turn), by)), finer[i]!, chance),
    })) as [PairSide, PairSide];
    const text = `${family}, ${kind}, ${answer}${gapMm === null ? '' : ` at ${gapMm.toFixed(3)}`}, bought ${made.bought}, ${made.errors === DEFAULT_ERRORS ? 'usual printer' : `outsides ${made.errors.outsideMm.toFixed(3)}, holes ${made.errors.holeMm.toFixed(3)}`}, finer ${finer}`;
    return { family, sides: chance() < 0.5 ? sides : [sides[1], sides[0]], kind, errors: made.errors, answer, gapMm, text };
  }
}
