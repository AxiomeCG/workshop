/**
 * The five walls, cut open along the axis of an anchor. In millimeters: the face of the wall is at z = 0 and the wall
 * goes to -z, the axis of the anchor is at x = 0, y = 0, and what was at x > 0 is taken away.
 */

import { BoxGeometry, ExtrudeGeometry, Path, Shape, type BufferGeometry } from 'three';
import type { AnchorSize, WallMaterialId } from '../model/assemblySchema';
import { anchorFor, WALLS } from '../physics/wallAnchorPhysics';

export type WallLook = 'paper' | 'gypsum' | 'steel' | 'brick' | 'mortar' | 'concrete' | 'timber';
/** A slab of the wall across the hole, between two depths. */
export type Slab = { look: WallLook; from: number; to: number; y: [number, number]; /** The holes go through it. */ bored: boolean };
export type Block = { look: WallLook; x: [number, number]; y: [number, number]; z: [number, number]; /** On the other side of a void: seen through. */ far?: true };
export type WallCut = { slabs: Slab[]; blocks: Block[]; /** The whole thickness. */ depth: number };

/** What is left of the wall: how far to the left, down and up. */
export const CUT_MM = { wide: 440, down: 580, up: 210 };
/** In Try it, how high over the piece the line is that says how far apart its anchors are: over the weights on the top, and the pin on them. */
export const SIZES_OVER_M = 0.25;
const VOID_MM = 48;
const PAPER_MM = 0.5;
const BOARD_MM = 12.5;
const HEIGHT: [number, number] = [-CUT_MM.down, CUT_MM.up];
const WIDTH: [number, number] = [-CUT_MM.wide, 0];

/** Gypsum between two sheets of card. */
const board = (from: number, bored: boolean): Slab[] =>
  ([['paper', 0, PAPER_MM], ['gypsum', PAPER_MM, BOARD_MM - PAPER_MM], ['paper', BOARD_MM - PAPER_MM, BOARD_MM]] as const).map(([look, a, b]) => ({ look, from: from + a, to: from + b, y: HEIGHT, bored }));
const farBoard = (from: number): Block => ({ look: 'gypsum', x: WIDTH, y: HEIGHT, z: [-from - BOARD_MM, -from], far: true });

/** A stud of folded steel, 48 mm deep, its back to the left. */
function steelStud(x: number, front: number): Block[] {
  const sheet = 0.8;
  return [
    { look: 'steel', x: [x, x + sheet], y: HEIGHT, z: [-front - VOID_MM, -front] },
    { look: 'steel', x: [x, x + 36], y: HEIGHT, z: [-front - sheet, -front] },
    { look: 'steel', x: [x, x + 36], y: HEIGHT, z: [-front - VOID_MM, -front - VOID_MM + sheet] },
  ];
}

/** Where the other anchors are, from the one that is cut. */
type Others = [number, number][];
/** Where the stud may stand: the first place that leaves room for every anchor to open. */
const STUD = { wide: 36, clear: 25, places: [-190, -380, -88] };
const studPlace = (others: Others): number => STUD.places.find((x) => others.every(([at]) => at < x - STUD.clear || at > x + STUD.wide + STUD.clear)) ?? STUD.places[0]!;

function partition(boards: number, others: Others): WallCut {
  const front = boards * BOARD_MM;
  const slabs = Array.from({ length: boards }, (_, i) => board(i * BOARD_MM, true)).flat();
  const far = Array.from({ length: boards }, (_, i) => farBoard(front + VOID_MM + i * BOARD_MM));
  return { slabs, blocks: [...steelStud(studPlace(others), front), ...far], depth: 2 * front + VOID_MM };
}

/** A course of hollow bricks: three shells, webs between them, and a bed of mortar on top. */
const COURSE = { high: 200, joint: 10, shells: [[0, 15], [40, 50], [75, 90]] as [number, number][], webs: [-82, -28, 28, 82], web: 8 };
function hollowBrick(size: AnchorSize, others: Others): WallCut {
  const { holeMm, drillMm } = anchorFor('hollow-brick', size);
  const slabs: Slab[] = [];
  const blocks: Block[] = [];
  const pitch = COURSE.high + COURSE.joint;
  const depth = 90;
  const inside = ([a, b]: [number, number]): [number, number] => [Math.max(a, HEIGHT[0]), Math.min(b, HEIGHT[1])];
  for (let middle = 0; middle + pitch / 2 > HEIGHT[0]; middle -= pitch) {
    const [low, high] = inside([middle - COURSE.high / 2, middle + COURSE.high / 2]);
    for (const [from, to] of COURSE.shells) slabs.push({ look: 'brick', from, to, y: [low, high], bored: middle === 0 && from < holeMm });
    for (const y of COURSE.webs) if (middle + y > low) blocks.push({ look: 'brick', x: WIDTH, y: [middle + y - COURSE.web / 2, middle + y + COURSE.web / 2], z: [-75, -15] });
    // Upright webs, between the anchors too: the bit took out one that was in its way.
    const standing = [-70, -140, -210, -350, -420].filter((x) => others.every(([at]) => at < x - COURSE.web - drillMm || at > x + drillMm));
    for (const x of standing) blocks.push({ look: 'brick', x: [x - COURSE.web, x], y: [low, high], z: [-75, -15] });
    blocks.push({ look: 'mortar', x: WIDTH, y: [middle + COURSE.high / 2, middle + COURSE.high / 2 + COURSE.joint], z: [-depth, -1.5] });
  }
  slabs.push(...COURSE.shells.map(([from, to]): Slab => ({ look: 'brick', from, to, y: [COURSE.high / 2 + COURSE.joint, HEIGHT[1]], bored: false })));
  return { slabs, blocks, depth };
}

const RAIL = { deep: 70, high: 95, stud: 45 };
function timberFrame(size: AnchorSize): WallCut {
  const { holeMm } = anchorFor('wood-studs', size);
  const back = BOARD_MM + RAIL.deep;
  const half = RAIL.high / 2;
  return {
    slabs: [...board(0, true), { look: 'timber', from: BOARD_MM, to: holeMm, y: [-half, half], bored: true }, { look: 'timber', from: holeMm, to: back, y: [-half, half], bored: false }],
    // The studs stand 406 mm apart, too far for two anchors at 280 mm: the rail between them takes them all.
    blocks: [{ look: 'timber', x: [-343 - RAIL.stud / 2, -343 + RAIL.stud / 2], y: HEIGHT, z: [-back + 0.5, -BOARD_MM - 0.5] }, farBoard(back)],
    depth: back + BOARD_MM,
  };
}

const solid = (look: WallLook, wall: WallMaterialId, size: AnchorSize): WallCut => {
  const { thicknessMm } = WALLS[wall];
  const { holeMm } = anchorFor(wall, size);
  return { slabs: [{ look, from: 0, to: holeMm, y: HEIGHT, bored: true }, { look, from: holeMm, to: thicknessMm, y: HEIGHT, bored: false }], blocks: [], depth: thicknessMm };
};

export function wallCut(wall: WallMaterialId, size: AnchorSize = 'medium', others: Others = []): WallCut {
  switch (wall) {
    case 'placo-ba13':
      return partition(1, others);
    case 'placo-double':
      return partition(2, others);
    case 'hollow-brick':
      return hollowBrick(size, others);
    case 'concrete':
      return solid('concrete', wall, size);
    case 'wood-studs':
      return timberFrame(size);
  }
}

const MM = 0.001;

/** A slab with half of a hole at the cut, and whole ones at `others` (millimeters, from the cut). In meters. */
export function slabGeometry({ from, to, y: [low, high], bored }: Slab, radius: number, others: [number, number][]): BufferGeometry {
  const shape = new Shape();
  shape.moveTo(WIDTH[0], low);
  shape.lineTo(0, low);
  if (bored) {
    shape.lineTo(0, -radius);
    shape.absarc(0, 0, radius, -Math.PI / 2, Math.PI / 2, true);
  }
  shape.lineTo(0, high);
  shape.lineTo(WIDTH[0], high);
  shape.closePath();
  if (bored) for (const [x, y] of others) shape.holes.push(new Path().absarc(x, y, radius, 0, Math.PI * 2, true) as Path);
  return new ExtrudeGeometry(shape, { depth: to - from, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -to).scale(MM, MM, MM);
}

/** What the bit takes out of a slab: half of a rod, as long as the slab is thick, its deep end at z = 0. In meters. */
export function plugGeometry({ from, to }: Slab, radius: number, whole = false): BufferGeometry {
  const shape = new Shape();
  if (whole) shape.absarc(0, 0, radius, 0, Math.PI * 2, false);
  else {
    shape.moveTo(0, -radius);
    shape.absarc(0, 0, radius, -Math.PI / 2, Math.PI / 2, true);
    shape.closePath();
  }
  return new ExtrudeGeometry(shape, { depth: to - from, bevelEnabled: false, curveSegments: 16 }).scale(MM, MM, MM);
}

export function blockGeometry({ x, y, z }: Block): BufferGeometry {
  const size = [x, y, z].map(([a, b]) => b - a) as [number, number, number];
  const middle = [x, y, z].map(([a, b]) => (a + b) / 2) as [number, number, number];
  return new BoxGeometry(...size).translate(...middle).scale(MM, MM, MM);
}
