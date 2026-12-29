/** A model as a laser cutter makes it: the outline of each panel, and the way of the head over the sheet. */

import type { LaserPartLayout, LaserSpec, MachineId } from './assemblySchema';

export const MACHINES: Record<MachineId, { label: string }> = {
  'xtool-s1': { label: 'xTool S1' },
  glowforge: { label: 'Glowforge' },
};

/** In millimeters, x to the right and y towards the front, as in the SVG. */
export type Point = readonly [number, number];
/** A closed outline; the first point is not repeated. */
export type Loop = Point[];
type Box = { x0: number; y0: number; x1: number; y1: number };

/** Corners come out of divisions: below this, two of them are one. */
const SAME_MM = 1e-6;

/** What the finger joints and the cutouts take out of a panel. */
function takenOut({ wMm, hMm, fingerJoints = [], cutouts = [] }: LaserPartLayout): Box[] {
  const gaps = fingerJoints.flatMap(({ edge, count, depthMm, start = 'tab', insetMm = 0 }) => {
    const across = edge === 'top' || edge === 'bottom';
    const length = across ? wMm : hMm;
    const lengths = start === 'tab' ? 2 * count - 1 : 2 * count + 1;
    const each = (length - 2 * insetMm) / lengths;
    return Array.from({ length: lengths }, (_, i) => i)
      .filter((i) => i % 2 === (start === 'tab' ? 1 : 0))
      .map((i): Box => {
        // The first and the last length go on to the corner.
        const from = i === 0 ? 0 : insetMm + i * each;
        const to = i === lengths - 1 ? length : insetMm + (i + 1) * each;
        const [near, far] = edge === 'top' || edge === 'left' ? [0, depthMm] : [(across ? hMm : wMm) - depthMm, across ? hMm : wMm];
        return across ? { x0: from, x1: to, y0: near, y1: far } : { x0: near, x1: far, y0: from, y1: to };
      });
  });
  return [...gaps, ...cutouts.map(({ xMm, yMm, wMm: w, hMm: h }) => ({ x0: xMm, y0: yMm, x1: xMm + w, y1: yMm + h }))];
}

/** The numbers in order, each once. */
const steps = (values: number[]) => [...values].sort((a, b) => a - b).filter((value, i, all) => i === 0 || value - all[i - 1]! > SAME_MM);

/** The outlines of a panel from its own corner: the outside first, then its holes. */
export function panelLoops(layout: LaserPartLayout): Loop[] {
  const { wMm, hMm } = layout;
  const gone = takenOut(layout);
  const inside = (limit: number) => (value: number) => Math.min(limit, Math.max(0, value));
  const xs = steps([0, wMm, ...gone.flatMap(({ x0, x1 }) => [x0, x1].map(inside(wMm)))]);
  const ys = steps([0, hMm, ...gone.flatMap(({ y0, y1 }) => [y0, y1].map(inside(hMm)))]);
  const solid = (i: number, j: number): boolean => {
    if (i < 0 || j < 0 || i >= xs.length - 1 || j >= ys.length - 1) return false;
    const [x, y] = [(xs[i]! + xs[i + 1]!) / 2, (ys[j]! + ys[j + 1]!) / 2];
    return !gone.some(({ x0, x1, y0, y1 }) => x > x0 && x < x1 && y > y0 && y < y1);
  };

  /** From each corner of the grid, where the outline goes on with the panel on its right. */
  const next = new Map<string, [number, number][]>();
  const add = (from: [number, number], to: [number, number]) => next.set(from.join(), [...(next.get(from.join()) ?? []), to]);
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < ys.length - 1; j++) {
      if (!solid(i, j)) continue;
      if (!solid(i, j - 1)) add([i, j], [i + 1, j]);
      if (!solid(i + 1, j)) add([i + 1, j], [i + 1, j + 1]);
      if (!solid(i, j + 1)) add([i + 1, j + 1], [i, j + 1]);
      if (!solid(i - 1, j)) add([i, j + 1], [i, j]);
    }
  }

  const loops: Loop[] = [];
  while (next.size > 0) {
    const [first] = next.keys();
    const start = first!.split(',').map(Number) as [number, number];
    const corners: [number, number][] = [];
    let at = start;
    let before: [number, number] | null = null;
    do {
      corners.push(at);
      const ways: [number, number][] = next.get(at.join())!;
      // Where two pieces only touch at a corner, turning right stays on the same one.
      const turn = (way: [number, number]) => (before ? (at[0] - before[0]) * (way[1] - at[1]) - (at[1] - before[1]) * (way[0] - at[0]) : 0);
      const way = ways.reduce((best, one) => (turn(one) > turn(best) ? one : best));
      if (ways.length === 1) next.delete(at.join());
      else next.set(at.join(), ways.filter((one) => one !== way));
      before = at;
      at = way;
    } while (at.join() !== start.join());
    const points = corners.map(([i, j]): Point => [xs[i]!, ys[j]!]);
    // Only where the outline turns.
    loops.push(points.filter(([x, y], i) => {
      const [[px, py], [nx, ny]] = [points.at(i - 1)!, points[(i + 1) % points.length]!];
      return Math.abs((x - px) * (ny - y) - (y - py) * (nx - x)) > SAME_MM ** 2;
    }));
  }
  return loops.sort((a, b) => signedArea(b) - signedArea(a));
}

/** Above 0 for the outside of a panel, below for a hole. */
const signedArea = (loop: Loop) => loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length]![1] - loop[(i + 1) % loop.length]![0] * y, 0) / 2;

/** How long the engraving and the cut take on screen. */
export const LASER_S = 18;
/** Until here the head engraves. */
export const ENGRAVE_SHARE = 0.45;
/** Then it cuts until here, and the rest of the sheet goes away. */
export const CUT_SHARE = 0.93;
/** Between two lines of an area that is burnt. */
export const RASTER_STEP_MM = 0.8;
/** A long stroke is drawn piece by piece. */
const PIECE_MM = 4;
/** With the beam off the head goes this much faster. */
const TRAVEL_SPEED = 5;

export type Stroke = { from: Point; to: Point; /** When it begins and ends, as a share of its half of the work. */ start: number; end: number };
export type ToolPath = { engrave: Stroke[]; cut: Stroke[] };

const lengthOf = (from: Point, to: Point) => Math.hypot(to[0] - from[0], to[1] - from[1]);

/** Gives each stroke its time: its length, and the way to it. */
function timed(lines: [Point, Point][]): Stroke[] {
  let clock = 0;
  let at: Point = [0, 0];
  const strokes = lines.flatMap(([from, to]) => {
    clock += lengthOf(at, from) / TRAVEL_SPEED;
    at = to;
    const pieces = Math.max(1, Math.ceil(lengthOf(from, to) / PIECE_MM));
    const point = (i: number): Point => [from[0] + ((to[0] - from[0]) * i) / pieces, from[1] + ((to[1] - from[1]) * i) / pieces];
    return Array.from({ length: pieces }, (_, i): Stroke => {
      const start = clock;
      clock += lengthOf(from, to) / pieces;
      return { from: point(i), to: point(i + 1), start, end: clock };
    });
  });
  return strokes.map((stroke) => ({ ...stroke, start: stroke.start / clock, end: stroke.end / clock }));
}

/** The lines that burn an area, there and back. */
export function rasterLines([[ax, ay], [bx, by]]: [Point, Point]): [Point, Point][] {
  const [left, right, far, near] = [Math.min(ax, bx), Math.max(ax, bx), Math.min(ay, by), Math.max(ay, by)];
  const count = Math.max(1, Math.round((near - far) / RASTER_STEP_MM));
  return Array.from({ length: count }, (_, i) => {
    const y = far + ((i + 0.5) * (near - far)) / count;
    return i % 2 === 0 ? [[left, y], [right, y]] : [[right, y], [left, y]];
  });
}

/** What is engraved on a panel, as the strokes of the beam, from the corner of the panel. */
export const engravedLines = ({ engravings = [] }: LaserPartLayout): [Point, Point][] =>
  engravings.flatMap(({ kind, linesMm }) => (kind === 'rect' ? linesMm.flatMap((area) => rasterLines(area)) : linesMm));

/** The whole work on the bed, in order: all that is engraved, then the holes and the outside of each panel. */
export function toolPath({ paths }: LaserSpec): ToolPath {
  const onBed = ({ xMm, yMm }: LaserPartLayout, [x, y]: Point): Point => [x + xMm, y + yMm];
  return {
    engrave: timed(paths.flatMap((layout) => engravedLines(layout).map(([from, to]): [Point, Point] => [onBed(layout, from), onBed(layout, to)]))),
    cut: timed(paths.flatMap((layout) => [...panelLoops(layout)].reverse().flatMap((loop) => loop.map((point, i): [Point, Point] => [onBed(layout, point), onBed(layout, loop[(i + 1) % loop.length]!)])))),
  };
}

export type Head = {
  doing: 'engrave' | 'cut' | 'done';
  x: number;
  y: number;
  /** Off while the head goes from one stroke to the next. */
  beam: boolean;
  /** How many strokes are behind it. */
  engraved: number;
  cut: number;
};

/** Where the head is when `progress` of the work is done, from 0 to 1. */
export function headAt({ engrave, cut }: ToolPath, progress: number): Head {
  const engraving = progress < ENGRAVE_SHARE && engrave.length > 0;
  const strokes = engraving ? engrave : cut;
  const share = engraving ? progress / ENGRAVE_SHARE : Math.max(0, (progress - ENGRAVE_SHARE) / (CUT_SHARE - ENGRAVE_SHARE));
  // The first stroke that is not over.
  let [low, high] = [0, strokes.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (strokes[middle]!.end <= share) low = middle + 1;
    else high = middle;
  }
  const counts = engraving ? { engraved: low, cut: 0 } : { engraved: engrave.length, cut: low };
  const stroke = strokes[low];
  if (!stroke) {
    const [x, y] = strokes.at(-1)?.to ?? [0, 0];
    return { doing: engraving ? 'engrave' : 'done', x, y, beam: false, ...counts };
  }
  const beam = share >= stroke.start;
  const from = beam ? stroke.from : (strokes[low - 1]?.to ?? [0, 0]);
  const to = beam ? stroke.to : stroke.from;
  const [start, end] = beam ? [stroke.start, stroke.end] : [strokes[low - 1]?.end ?? 0, stroke.start];
  const t = end > start ? (share - start) / (end - start) : 1;
  return { doing: engraving ? 'engrave' : 'cut', x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t, beam, ...counts };
}

export const progressAt = (clockS: number): number => Math.min(1, Math.max(0, clockS / LASER_S));

/** `Engraving 32 % · 25 % at 180 mm/s · 9 min`. */
export function laserReadout(progress: number, spec: LaserSpec): string {
  const time = `${spec.estMinutes} min`;
  if (progress >= CUT_SHARE) return `Cut out · ${spec.paths.length} panels · ${time}`;
  const percent = `${Math.round(progress * 100)} %`;
  return progress < ENGRAVE_SHARE
    ? `Engraving ${percent} · ${spec.powerEngravePct} % at ${spec.speedEngraveMmS} mm/s · ${time}`
    : `Cutting ${percent} · ${spec.powerCutPct} % at ${spec.speedCutMmS} mm/s · ${time}`;
}
