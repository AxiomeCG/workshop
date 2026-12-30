/** The walls of a described room, cut around their openings: the same pieces are drawn and stop what hits them. */

import type { Vec3 } from './assemblySchema';
import { WALLS, type Opening, type SceneRoom, type WallSide } from './sceneFile';

/** A flat piece in the plane of a wall: from its middle, in meters. */
export type Rect = { x: number; y: number; w: number; h: number };
export type WallPlan = {
  side: WallSide;
  color: string;
  /** The middle of the wall on the floor, and how it is turned about Y: its own +Z looks into the room. */
  atM: Vec3;
  turnY: number;
  widthM: number;
  /** What is left of it. `y` is above the floor. */
  pieces: Rect[];
  openings: (Rect & { pane?: string })[];
};

const TURN: Record<WallSide, number> = { back: 0, left: Math.PI / 2, right: -Math.PI / 2, front: Math.PI };

/** Along the wall as it is seen from inside, where x of the room may run the other way. */
const alongOf = (side: WallSide, along: number) => (side === 'left' || side === 'front' ? -along : along);

export function wallsOf(room: SceneRoom): WallPlan[] {
  const [width, height, depth] = room.sizeM;
  return WALLS.flatMap((side): WallPlan[] => {
    const color = room.walls?.[side];
    if (!color) return [];
    const across = side === 'back' || side === 'front';
    const widthM = across ? width : depth;
    const atM: Vec3 = across ? [0, 0, side === 'back' ? -depth / 2 : depth / 2] : [side === 'left' ? -width / 2 : width / 2, 0, 0];
    const openings = (room.openings ?? []).filter(({ wall }) => wall === side).map(({ atM: [along, bottom], sizeM: [w, h], pane }: Opening) => ({ x: alongOf(side, along), y: bottom + h / 2, w, h, ...(pane && { pane }) }));
    return [{ side, color, atM, turnY: TURN[side], widthM, openings, pieces: piecesAround(widthM, height, openings) }];
  });
}

/** Cuts a wall into columns at the sides of its openings, and each column above and below them. */
export function piecesAround(widthM: number, heightM: number, openings: Rect[]): Rect[] {
  const sides = [-widthM / 2, widthM / 2, ...openings.flatMap(({ x, w }) => [x - w / 2, x + w / 2])].sort((a, b) => a - b);
  const pieces: Rect[] = [];
  for (let i = 1; i < sides.length; i++) {
    const [from, to] = [sides[i - 1]!, sides[i]!];
    if (to - from < 1e-6) continue;
    const x = (from + to) / 2;
    const holes = openings.filter((one) => Math.abs(one.x - x) < one.w / 2).map(({ y, h }) => [y - h / 2, y + h / 2] as const).sort((a, b) => a[0] - b[0]);
    let bottom = 0;
    for (const [low, high] of [...holes, [heightM, heightM] as const]) {
      if (low - bottom > 1e-6) pieces.push({ x, y: (bottom + low) / 2, w: to - from, h: low - bottom });
      bottom = Math.max(bottom, high);
    }
  }
  return pieces;
}
