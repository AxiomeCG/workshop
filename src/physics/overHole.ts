/**
 * Box3D has the solid hull of each mesh: a hole or a hollow is closed. So a tube can stand there on a post that goes up its
 * hole, and touches nothing. This looks at the real meshes: whether one has something of the other right above it.
 */

import { Quaternion, Vector3, type BufferGeometry } from 'three';
import type { Pose } from './box3dWorld';

/** A mesh as it is in the world. */
export type Placed = { geometry: BufferGeometry; pose: Pose };
type Flat = [number, number];
/** Seen from above, with its bounds. */
type Patch = { points: Flat[]; from: Flat; to: Flat };

/** Nearer than this, side by side, they may touch. */
const NEAR_M = 1e-4;

/** What a triangle has between two heights, seen from above. */
function between(corners: Vector3[], lowM: number, highM: number): Flat[] {
  let points = corners;
  for (const [limit, side] of [[lowM, 1], [highM, -1]] as const) {
    points = points.flatMap((point, i) => {
      const next = points[(i + 1) % points.length]!;
      const [a, b] = [side * (point.y - limit), side * (next.y - limit)];
      return [...(a >= 0 ? [point] : []), ...(a >= 0 !== b >= 0 ? [point.clone().lerp(next, a / (a - b))] : [])];
    });
  }
  return points.map(({ x, z }) => [x, z]);
}

/** One at a time: mostly, the first ones touch already. */
function* patchesOf(meshes: readonly Placed[], lowM: number, highM: number): Generator<Patch> {
  const corners = [new Vector3(), new Vector3(), new Vector3()];
  for (const { geometry, pose: { position, rotation } } of meshes) {
    const positions = geometry.getAttribute('position');
    const { index } = geometry;
    const count = index?.count ?? positions.count;
    const { x, y, z, w } = rotation;
    // Heights first: most of a mesh is far from where they meet.
    const [u, v, t] = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)];
    const height = (i: number) => position.y + u * positions.getX(i) + v * positions.getY(i) + t * positions.getZ(i);
    const turn = new Quaternion(x, y, z, w);
    for (let i = 0; i + 2 < count; i += 3) {
      const [a, b, c] = index ? [index.getX(i), index.getX(i + 1), index.getX(i + 2)] : [i, i + 1, i + 2];
      const [ya, yb, yc] = [height(a!), height(b!), height(c!)];
      if ((ya < lowM && yb < lowM && yc < lowM) || (ya > highM && yb > highM && yc > highM)) continue;
      [a, b, c].forEach((at, k) => corners[k]!.fromBufferAttribute(positions, at!).applyQuaternion(turn).add(new Vector3(position.x, position.y, position.z)));
      const points = between(corners, lowM, highM);
      if (points.length === 0) continue;
      const [us, vs] = [points.map(([u]) => u), points.map(([, v]) => v)];
      yield { points, from: [Math.min(...us), Math.min(...vs)], to: [Math.max(...us), Math.max(...vs)] };
    }
  }
}

/** Whether a line can go between two convex patches: along a side of one of them. */
function apart(a: Flat[], b: Flat[]): boolean {
  return [a, b].some((points) =>
    points.some(([u, v], i) => {
      const [nextU, nextV] = points[(i + 1) % points.length]!;
      const length = Math.hypot(nextU - u, nextV - v);
      if (length < 1e-9) return false;
      const reach = (of: Flat[]) => of.map(([x, y]) => ((x - u) * (nextV - v) - (y - v) * (nextU - u)) / length);
      const [ofA, ofB] = [reach(a), reach(b)];
      return Math.max(...ofA) + NEAR_M < Math.min(...ofB) || Math.max(...ofB) + NEAR_M < Math.min(...ofA);
    }),
  );
}

/**
 * Whether something of `under` is right below something of `over`, within `reachM` of the height where their hulls meet: the
 * lowest of the one, and the top of the other. False when there is only a hole or a hollow there.
 */
export function isOver(over: { meshes: readonly Placed[]; lowM: number }, under: { meshes: readonly Placed[]; topM: number }, reachM: number): boolean {
  // A hair more than their heights: the hull and the mesh are rounded in different ways.
  const tops = [...patchesOf(under.meshes, under.topM - reachM, under.topM + NEAR_M)].sort((a, b) => a.from[0] - b.from[0]);
  for (const { points, from, to } of patchesOf(over.meshes, over.lowM - NEAR_M, over.lowM + reachM)) {
    for (const top of tops) {
      if (top.from[0] > to[0] + NEAR_M) break;
      if (top.to[0] < from[0] - NEAR_M || top.from[1] > to[1] + NEAR_M || top.to[1] < from[1] - NEAR_M) continue;
      if (!apart(points, top.points)) return true;
    }
  }
  return false;
}
