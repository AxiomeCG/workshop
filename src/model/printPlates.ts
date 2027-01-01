/** What is printed, on as many plates as it takes: the side each part lies on, its place, and what no plate can hold. */

import { Box3, Quaternion, Vector3, type BufferGeometry } from 'three';
import { printedParts, type Part, type PrinterId, type Vec3 } from './assemblySchema';
import { planPanels } from './cutPlan';
import type { Assembly } from './loadAssembly';
import { layerCount, PRINTERS } from './printing';

/** Left free between two parts, and around the plate. */
export const PART_GAP_MM = 5;
export const EDGE_MM = 5;

export type PlacedPart = {
  part: Part;
  /** From how it is assembled to how it is printed. */
  turn: Quaternion;
  /** The middle of its box, from the middle of the plate: to the right, and to the front. */
  xMm: number;
  zMm: number;
  /** Its box as it lies: along X, up, and along Z. */
  sizeMm: Vec3;
};

export type Plate = {
  number: number;
  of: number;
  parts: PlacedPart[];
  /** Of its tallest part. */
  layers: number;
};

export type PrintPlan = {
  /** One at least; it is empty when nothing fits. */
  plates: Plate[];
  /** In words, each part that no plate can hold: it is on none of them. */
  tooLarge: string[];
  /** The same parts, in the same order, as they would lie. */
  left: Lying[];
  /** In words, what has no room on the plate the file gives it: it is on another one. */
  moved: string[];
};

/** A part on one of its sides, before it has a place. */
type Lying = Pick<PlacedPart, 'part' | 'turn' | 'sizeMm'>;
/** `alone`: it needs all of the plate, up to its edge. */
type Fitting = Lying & { alone: boolean };

const UP = new Vector3(0, 1, 0);
const DOWN = new Vector3(0, -1, 0);
/** Numbers of a mesh are rounded, by less than this up to some meters from its origin. What is farther out is over the edge. */
const ROUND_MM = 0.002;
const QUARTER = Math.PI / 2;
const FULL = 2 * Math.PI;
const turned = (radians: number) => new Quaternion().setFromAxisAngle(UP, radians);

/** The box of a mesh once it is turned. */
function sizeOf(geometry: BufferGeometry, turn: Quaternion): Vec3 {
  const position = geometry.getAttribute('position');
  const box = new Box3();
  const corner = new Vector3();
  for (let i = 0; i < position.count; i++) box.expandByPoint(corner.fromBufferAttribute(position, i).applyQuaternion(turn));
  return box.getSize(corner).multiplyScalar(1000).toArray();
}

type Corner = [x: number, z: number];
/**
 * What is around a part as it lies, seen from above. What is hollow in it makes no difference to where it fits: so the edges
 * always turn the same way, and `edges` only grows, by one full turn in all. It has the direction of the edge after each corner.
 */
type Outline = { corners: Corner[]; edges: number[] };

/** In millimeters. */
function outlineOf(geometry: BufferGeometry, lying: Quaternion): Outline {
  const position = geometry.getAttribute('position');
  const point = new Vector3();
  const points = Array.from({ length: position.count }, (_, i): Corner => {
    const { x, z } = point.fromBufferAttribute(position, i).applyQuaternion(lying).multiplyScalar(1000);
    return [x, z];
  }).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  /** From one end to the other, without the points that are inside of the way. */
  const side = (sorted: Corner[]) => {
    const way: Corner[] = [];
    for (const [x, z] of sorted) {
      for (; way.length > 1; way.pop()) {
        const [[ax, az], [bx, bz]] = [way.at(-2)!, way.at(-1)!];
        if ((bx - ax) * (z - az) > (bz - az) * (x - ax)) break;
      }
      way.push([x, z]);
    }
    return way.slice(0, -1);
  };
  const corners = [...side(points), ...side(points.reverse())];
  let [way, beforeX, beforeZ] = [0, 1, 0];
  const edges = corners.map(([x, z], i) => {
    const [nextX, nextZ] = corners[(i + 1) % corners.length]!;
    const [dx, dz] = [nextX - x, nextZ - z];
    way += Math.atan2(beforeX * dz - beforeZ * dx, beforeX * dx + beforeZ * dz);
    [beforeX, beforeZ] = [dx, dz];
    return way;
  });
  return { corners, edges };
}

/** The corner that is the farthest out in a direction: the edges before it go there, and those after it come back. A round part has thousands of them, so they are not all tried. */
function farthest({ corners, edges }: Outline, radians: number): Corner {
  const back = (((radians + QUARTER - edges[0]!) % FULL) + FULL) % FULL;
  let [low, high] = [0, edges.length];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (edges[middle]! - edges[0]! < back) low = middle + 1;
    else high = middle;
  }
  return corners[low % corners.length]!;
}

/** From the corner that is the farthest out on one side to the one on the other, and how much of that is in this direction. */
function spanOf(outline: Outline, radians: number): { x: number; z: number; mm: number } {
  const [from, to] = [farthest(outline, radians + Math.PI), farthest(outline, radians)];
  const [x, z] = [to[0] - from[0], to[1] - from[1]];
  return { x, z, mm: x * Math.cos(radians) + z * Math.sin(radians) };
}
const boxAt = (outline: Outline, turn: number): [number, number] => [spanOf(outline, turn).mm, spanOf(outline, turn + QUARTER).mm];

/** The turns that lay one of its edges straight, up to a quarter: from there on, the box is the same the other way round. */
const straight = ({ edges }: Outline): number[] => edges.map((way) => (way + FULL) % QUARTER).sort((a, b) => a - b);

/** The smallest box around it is one of the straight ones. It stays as it is when they gain next to nothing. */
const smallest = (outline: Outline): number =>
  [0, ...straight(outline)]
    .map((turn) => ({ turn, box: boxAt(outline, turn) }))
    .reduce((best, one) => (one.box[0] * one.box[1] < best.box[0] * best.box[1] - 1 ? one : best)).turn;

/**
 * All the turns that are worth a try on a plate that is wider than deep by `widerMm`: straight, then across it with as much
 * left free one way as the other. Between two straight ones both sides of the box first grow, then shrink: so a part that
 * fits at all fits in one of these.
 */
function* turnsToTry(outline: Outline, widerMm: number): Generator<number, void> {
  const turns = straight(outline);
  yield* turns;
  for (const [i, from] of turns.entries()) {
    const between = (from + (turns[i + 1] ?? turns[0]! + QUARTER)) / 2;
    // Up to the next edge, these are the corners that are the farthest out.
    const [w, d] = [spanOf(outline, between), spanOf(outline, between + QUARTER)];
    const [cos, sin] = [w.x - d.z, w.z + d.x];
    for (const more of [widerMm, -widerMm]) {
      const share = more / Math.hypot(cos, sin);
      if (Math.abs(share) <= 1) for (const side of [1, -1]) yield Math.atan2(sin, cos) + side * Math.acos(share);
    }
  }
}

/** The directions with the most flat surface: a part lies on one of these faces. */
const MOST_FACES = 12;
/** What is this close to the plate lies on it. */
const FLAT_M = 0.00005;
/** Under a slope of 45°, plastic needs a support. */
const HANGS = Math.SQRT1_2;
/** How much better another side must be, to print a part otherwise than it is assembled. */
const BETTER = 0.1;
/** Reading a large mesh takes a tenth of a second, and the sides do not depend on the printer. */
const sidesCache = new WeakMap<BufferGeometry, Vector3[]>();

/**
 * The sides a part can lie on, the best one first: the largest flat face under it, and the least that hangs over. A slicer
 * goes by the same two. The part stays as it is assembled unless another side is clearly better.
 */
export function sidesToLieOn(geometry: BufferGeometry): Vector3[] {
  const known = sidesCache.get(geometry);
  if (known) return known;
  const position = geometry.getAttribute('position');
  const index = geometry.getIndex();
  const count = index ? index.count : position.count;
  const triangles: { a: Vector3; b: Vector3; c: Vector3; out: Vector3; area: number }[] = [];
  const faces = new Map<string, Vector3>();
  const corner = (at: number) => new Vector3().fromBufferAttribute(position, index ? index.getX(at) : at);
  for (let i = 0; i < count; i += 3) {
    const [a, b, c] = [corner(i), corner(i + 1), corner(i + 2)];
    const out = b.clone().sub(a).cross(c.clone().sub(a));
    const area = out.length() / 2;
    if (area === 0) continue;
    const key = out.normalize().toArray().map((value) => Math.round(value * 100)).join();
    faces.set(key, (faces.get(key) ?? new Vector3()).addScaledVector(out, area));
    triangles.push({ a, b, c, out, area });
  }
  const axes = [0, 1, 2].flatMap((axis) => [1, -1].map((side) => new Vector3().setComponent(axis, side)));
  const flat = [...faces.values()].sort((a, b) => b.length() - a.length()).slice(0, MOST_FACES).map((sum) => sum.clone().normalize());
  const ways = [DOWN, ...axes, ...flat].filter((way, i, all) => all.findIndex((other) => other.dot(way) > 0.9999) === i);

  const costs = ways.map((down) => {
    let lowest = -Infinity;
    for (const { a, b, c } of triangles) lowest = Math.max(lowest, a.dot(down), b.dot(down), c.dot(down));
    let cost = 0;
    for (const { a, b, c, out, area } of triangles) {
      const facing = out.dot(down);
      if (facing <= HANGS) continue;
      cost += Math.min(a.dot(down), b.dot(down), c.dot(down)) > lowest - FLAT_M ? -area : area * facing;
    }
    return cost;
  });
  const asAssembled = costs[0]! - Math.abs(costs[0]!) * BETTER;
  const sides = ways.map((down, i) => ({ down, cost: i === 0 ? asAssembled : costs[i]! })).sort((a, b) => a.cost - b.cost).map(({ down }) => down);
  sidesCache.set(geometry, sides);
  return sides;
}

type Printer = (typeof PRINTERS)[PrinterId];

function lieOn(part: Part, geometry: BufferGeometry, down: Vector3): Lying {
  const lying = new Quaternion().setFromUnitVectors(down, DOWN);
  // On a slanted face it comes to lie askew.
  const askew = down.toArray().every((value) => Math.abs(value) <= 0.9999);
  const turn = askew ? turned(smallest(outlineOf(geometry, lying))).multiply(lying) : lying;
  return { part, turn, sizeMm: sizeOf(geometry, turn) };
}

/** Whether it goes on the plate one way round or the other, with this much left free at the edge. */
function fits([w, d]: [number, number], { widthMm, depthMm }: Printer, edgeMm: number): boolean {
  const room = [widthMm - 2 * edgeMm, depthMm - 2 * edgeMm].sort((a, b) => a - b);
  return [w, d].sort((a, b) => a - b).every((side, i) => side <= room[i]! + ROUND_MM);
}

/** To a hundredth of a millimeter: a mesh is not more exact, and one more layer is not made of less. What fits still does, on plates of whole millimeters. */
const rounded = (sizeMm: Vec3) => sizeMm.map((side) => Number(side.toFixed(2))) as Vec3;

/** Turned so that it goes on the plate: a long part may lie across it. Null when it is too large or too tall. */
function fitOn(lying: Lying, geometry: BufferGeometry, printer: Printer): Fitting | null {
  const [w, h, d] = lying.sizeMm;
  if (h > printer.heightMm + ROUND_MM) return null;
  let outline: Outline | undefined;
  for (const edgeMm of [EDGE_MM, 0]) {
    const alone = edgeMm === 0;
    if (fits([w, d], printer, edgeMm)) return { ...lying, sizeMm: rounded(lying.sizeMm), alone };
    outline ??= outlineOf(geometry, lying.turn);
    for (const more of turnsToTry(outline, printer.widthMm - printer.depthMm)) {
      if (!fits(boxAt(outline, more), printer, edgeMm)) continue;
      const turn = turned(more).multiply(lying.turn);
      return { ...lying, turn, sizeMm: rounded(sizeOf(geometry, turn)), alone };
    }
  }
  return null;
}

/** To a hundredth of a millimeter, and never down to what would have fit. */
const inWords = (mm: number) => Math.ceil((mm - ROUND_MM) * 100) / 100;

function whyNot({ part: { name }, sizeMm: [long, h, short] }: Lying, { label, widthMm, depthMm, heightMm }: Printer): string {
  if (h > heightMm + ROUND_MM) return `“${name}” is too tall to print: ${inWords(h)} mm as it lies, and the ${label} stops at ${heightMm} mm.`;
  return `“${name}” is too large for a plate: ${inWords(long)} × ${inWords(short)} mm as it lies, and the ${label} has ${widthMm} × ${depthMm} mm.`;
}

/** In the smallest box around it, its long side first. */
function straightened({ part, turn, sizeMm: [, h] }: Lying, geometry: BufferGeometry): Lying {
  const outline = outlineOf(geometry, turn);
  const more = smallest(outline);
  const [w, d] = boxAt(outline, more);
  return { part, turn: turned(more).multiply(turn), sizeMm: w < d ? [d, h, w] : [w, h, d] };
}

/** As few plates as these parts fit on, with what is on each in the middle of it. */
function pack(parts: Fitting[], { widthMm, depthMm }: Printer): PlacedPart[][] {
  const together = (some: Fitting[], edgeMm: number) =>
    planPanels(
      some.map(({ part: { id, name }, sizeMm: [w, , d] }) => ({ partId: id, name, lengthMm: w, widthMm: d })),
      { lengthMm: widthMm - 2 * edgeMm + ROUND_MM, widthMm: depthMm - 2 * edgeMm + ROUND_MM },
      PART_GAP_MM,
    ).sheets.map(({ placements }) => {
      const middle = (from: 'x' | 'y', size: 'w' | 'h') =>
        (Math.min(...placements.map((one) => one[from])) + Math.max(...placements.map((one) => one[from] + one[size]))) / 2;
      const [x, y] = [middle('x', 'w'), middle('y', 'h')];
      return placements.map((one): PlacedPart => {
        const { part, turn, sizeMm: [w, h, d] } = some.find(({ part }) => part.id === one.partId)!;
        const place = { part, xMm: one.x + one.w / 2 - x, zMm: one.y + one.h / 2 - y };
        const asItLies = Math.abs(one.w - w) < ROUND_MM && Math.abs(one.h - d) < ROUND_MM;
        return asItLies ? { ...place, turn, sizeMm: [w, h, d] } : { ...place, turn: turned(QUARTER).multiply(turn), sizeMm: [d, h, w] };
      });
    });
  return [...together(parts.filter(({ alone }) => !alone), EDGE_MM), ...parts.filter(({ alone }) => alone).flatMap((one) => together([one], 0))];
}

/** Lays out all that is printed. A part is on one plate, and all of it is on that plate, or it is named in `tooLarge`. */
export function planPlates({ manifest, geometries }: Pick<Assembly, 'manifest' | 'geometries'>, printerId: PrinterId): PrintPlan {
  const printer = PRINTERS[printerId];
  const left: Lying[] = [];
  /** By the number the file gives, or by material. */
  const asked = new Map<number, Fitting[]>();
  const others = new Map<string, Fitting[]>();
  const add = <T,>(to: Map<T, Fitting[]>, key: T, one: Fitting) => to.set(key, [...(to.get(key) ?? []), one]);
  for (const part of printedParts(manifest)) {
    const geometry = geometries.get(part.id)!;
    const sides = part.print?.down ? [new Vector3(...part.print.down).normalize()] : sidesToLieOn(geometry);
    let found: Fitting | null = null;
    for (const down of sides) if ((found = fitOn(lieOn(part, geometry, down), geometry, printer))) break;
    if (!found) left.push(straightened(lieOn(part, geometry, sides[0]!), geometry));
    else if (part.print?.plate) add(asked, part.print.plate, found);
    else add(others, part.materialId, found);
  }

  const plates: PlacedPart[][] = [];
  /** They go between the plates that have a number in the file. */
  const next: PlacedPart[][] = [];
  const full: { plate: PlacedPart[]; rest: PlacedPart[][] }[] = [];
  for (const [number, parts] of asked) {
    const [plate, ...rest] = pack(parts, printer);
    plates[number - 1] = plate!;
    next.push(...rest);
    if (rest.length > 0) full.push({ plate: plate!, rest });
  }
  next.push(...[...others.values()].flatMap((parts) => pack(parts, printer)));
  for (let i = 0; next.length > 0; i++) plates[i] ??= next.shift()!;
  const used = plates.filter(Boolean);
  if (used.length === 0) used.push([]);

  const numberOf = (plate: PlacedPart[]) => used.indexOf(plate) + 1;
  return {
    plates: used.map((parts, i) => ({
      number: i + 1,
      of: used.length,
      parts,
      layers: parts.length > 0 ? layerCount(Math.max(...parts.map(({ sizeMm }) => sizeMm[1])), manifest.printSpec!) : 0,
    })),
    tooLarge: left.map((one) => whyNot(one, printer)),
    left,
    moved: full.flatMap(({ plate, rest }) => rest.flatMap((other) => other.map(({ part }) => `Plate ${numberOf(plate)} has no room left for “${part.name}”: it is on plate ${numberOf(other)}.`))),
  };
}
