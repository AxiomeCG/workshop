/** How deep the skin of a hand is in what it touches: its real skin, in the real meshes, and not the shapes of the physics. */

import { Box3, Matrix4, Quaternion, Sphere, Vector3, type BufferGeometry } from 'three';
import type { Pose } from './box3dWorld';
import { gridOf, isInside } from './contactPieces';
import { inHand, type HandBody, type Side } from './handBody';
import { HAND_SKIN } from './handSkin';
import { HAND_SURFACE } from './handSurface';

/** Something that a hand may touch, as it is seen. */
export type Felt = { id: string; name: string; geometry: BufferGeometry; pose: () => Pose; /** Of the model, and not of the place. */ own?: boolean };
export type Depth = { mm: number; bone: string; id: string; name: string };

const ONE = new Vector3(1, 1, 1);
const FAR_M = 0.05;
/** How far the skin may go out of the bounds of its chosen points. */
const SKIN_M = 0.004;
/** The ways out of a solid that are tried. */
const WAYS = Array.from({ length: 40 }, (_, i) => {
  const y = 1 - (2 * i + 1) / 40;
  const turn = i * Math.PI * (3 - Math.sqrt(5));
  return new Vector3(Math.cos(turn) * Math.sqrt(1 - y * y), y, Math.sin(turn) * Math.sqrt(1 - y * y));
});

const matrixOf = ({ position, rotation: { x, y, z, w } }: Pose, to: Matrix4) => to.compose(new Vector3().copy(position), new Quaternion(x, y, z, w), ONE);

/** The points of the skin on each bone, from its joint. */
export function skinOf(side: Side, scale: number, skin: Record<string, readonly number[]> = HAND_SKIN): Map<string, Vector3[]> {
  const { point } = inHand(side, scale);
  return new Map(Object.entries(skin).map(([bone, tenths]) => [bone, Array.from({ length: tenths.length / 3 }, (_, i) => point([tenths[3 * i]! / 10, tenths[3 * i + 1]! / 10, tenths[3 * i + 2]! / 10]))]));
}

/** Some of the skin, in a ball: what is in it is no more than its radius from its middle. */
type Patch = {
  at: Vector3;
  radiusM: number;
  corners: [Vector3, Vector3, Vector3] | null;
  parts: Patch[] | null;
  /** Of the last look, for each thing: where its middle was in it, and how deep at most. It is no deeper now than that and what it has moved by. */
  seen: Map<Felt, { at: Vector3; depthM: number }>;
};

const sideOf = (corners: [Vector3, Vector3, Vector3]): Patch => {
  const at = corners[0].clone().add(corners[1]).add(corners[2]).divideScalar(3);
  return { at, radiusM: Math.max(...corners.map((corner) => corner.distanceTo(at))), corners, parts: null, seen: new Map() };
};
/** Balls in balls, down to the sides of the skin. */
function patchOf(all: Patch[]): Patch {
  if (all.length === 1) return all[0]!;
  const box = new Box3().setFromPoints(all.map(({ at }) => at));
  const at = box.getCenter(new Vector3());
  const size = box.getSize(new Vector3());
  const axis = size.x > size.y && size.x > size.z ? 'x' : size.y > size.z ? 'y' : 'z';
  const sorted = [...all].sort((a, b) => a.at[axis] - b.at[axis]);
  const half = sorted.length >> 1;
  return { at, radiusM: Math.max(...all.map((one) => one.at.distanceTo(at) + one.radiusM)), corners: null, parts: [patchOf(sorted.slice(0, half)), patchOf(sorted.slice(half))], seen: new Map() };
}
/** What a patch is made of: two of them, or a side cut in four. */
const partsOf = (patch: Patch): Patch[] => {
  if (patch.parts) return patch.parts;
  const [a, b, c] = patch.corners!;
  const [ab, bc, ca] = [a.clone().lerp(b, 0.5), b.clone().lerp(c, 0.5), c.clone().lerp(a, 0.5)];
  return (patch.parts = [sideOf([a, ab, ca]), sideOf([ab, b, bc]), sideOf([ca, bc, c]), sideOf([ab, bc, ca])]);
};

/** All of the skin of the file, on each bone, from its joint. */
export function surfaceOf(side: Side, scale: number): Map<string, Patch> {
  const { point } = inHand(side, scale);
  const read = (text: string) => new Int16Array(Uint8Array.from(atob(text), (one) => one.charCodeAt(0)).buffer);
  return new Map(Object.entries(HAND_SURFACE).map(([bone, [at, corners]]) => {
    const [values, sides] = [read(at), read(corners)];
    const points = Array.from({ length: values.length / 3 }, (_, i) => point([values[3 * i]! / 100, values[3 * i + 1]! / 100, values[3 * i + 2]! / 100]));
    return [bone, patchOf(Array.from({ length: sides.length / 3 }, (_, i) => sideOf([points[sides[3 * i]!]!, points[sides[3 * i + 1]!]!, points[sides[3 * i + 2]!]!])))];
  }));
}

/** How near to the deepest point of the skin it goes, and the smallest patch that it cuts. What it says is never less than what is seen, and more by about as much. */
const EXACT_M = 2e-5;
/** The corners of the skin are written to a hundredth of a millimeter. */
const ROUNDED_M = 1e-5;
const LEAST_M = 3e-4;
/** A larger patch is cut before it is looked at, and one that is out of a thing is looked at up to this much farther, to leave it alone for a while. */
const LARGE_M = 0.004;
const SPARE_M = 0.002;

/** Where the skin first is against something, in the world. */
export type Near = { id: string; name: string; bone: string; at: Vector3; gapM: number };
export type HandProbe = {
  /** Where all of the skin is the deepest now; null when it is in nothing. */
  deepest(): Depth | null;
  /** What of the model, or of its place, is the nearest to all of the skin, or to what of it is in a ball, up to there. */
  nearest(reachM: number, of?: { own?: boolean; within?: { at: Vector3; radiusM: number } }): Near | null;
  /** What is right in front of its skin that way: what stops it. */
  before(way: Vector3, reachM: number): string | null;
  /** Whether one of these bones is against something. */
  touches(bones: readonly string[], reachM: number): boolean;
};

/** `skin` has some points of it, which are enough to know what it touches; `surface` all of it, to measure. */
export function createHandProbe(hand: Pick<HandBody, 'pose'>, felt: readonly Felt[], skin: Map<string, Vector3[]>, surface: () => Map<string, Patch> = () => new Map()): HandProbe {
  const [fromHand, toThing, at, box] = [new Matrix4(), new Matrix4(), new Vector3(), new Box3()];
  const reach = new Map([...skin].map(([bone, points]) => [bone, new Box3().setFromPoints(points)]));
  /** The balls around each bone, and around each thing: most things are far from the hand. */
  const balls = new Map([...skin].map(([bone, points]) => [bone, new Sphere().setFromPoints(points)]));
  const [around, one] = [new Sphere(), new Sphere()];
  let all: Map<string, Patch> | null = null;
  /** Each bone that is near to each thing, with the way from one to the other. */
  const near = (moreM: number, visit: (thing: Felt, bone: string, points: Vector3[]) => void) => {
    const placed = [...skin].map(([bone, points]) => ({ bone, points, matrix: matrixOf(hand.pose(bone), new Matrix4()) }));
    const spots = placed.map(({ bone, matrix }) => balls.get(bone)!.clone().applyMatrix4(matrix));
    // Some millimeters for what of the skin is not in the points.
    spots.forEach((spot, i) => (i === 0 ? around.copy(spot) : around.union(spot)));
    around.radius += moreM + SKIN_M;
    for (const thing of felt) {
      if (!thing.geometry.boundingSphere) thing.geometry.computeBoundingSphere();
      if (!thing.geometry.boundingBox) thing.geometry.computeBoundingBox();
      matrixOf(thing.pose(), toThing);
      if (!one.copy(thing.geometry.boundingSphere!).applyMatrix4(toThing).intersectsSphere(around)) continue;
      toThing.invert();
      for (const { bone, points, matrix } of placed) {
        fromHand.multiplyMatrices(toThing, matrix);
        if (box.copy(reach.get(bone)!).applyMatrix4(fromHand).expandByScalar(moreM + SKIN_M).intersectsBox(thing.geometry.boundingBox!)) visit(thing, bone, points);
      }
    }
  };
  return {
    deepest() {
      let most: Depth | null = null;
      /** Of the smallest patches: no point of them is deeper than that. */
      let atMostM = 0;
      all ??= surface();
      const corner = new Vector3();
      near(0, (thing, bone) => {
        const { id, name, geometry } = thing;
        const grid = gridOf(geometry);
        const look = (patch: Patch): void => {
          const deepM = (most?.mm ?? 0) / 1000;
          at.copy(patch.at).applyMatrix4(fromHand);
          const seen = patch.seen.get(thing);
          const movedM = seen ? seen.at.distanceTo(at) : Infinity;
          if (seen && seen.depthM + movedM + patch.radiusM <= Math.max(deepM, atMostM) + EXACT_M) return;
          // Out of its bounds by more than its radius: nothing of it is in there.
          if (geometry.boundingBox!.distanceToPoint(at) > patch.radiusM) return;
          if (patch.radiusM > LARGE_M && patch.parts) return patch.parts.forEach(look);
          const reachM = patch.radiusM + SPARE_M;
          let surfaceM = grid.distance(at, reachM);
          // It went through no side since then.
          const inside = seen && movedM < Math.abs(seen.depthM) ? seen.depthM > 0 : geometry.boundingBox!.containsPoint(at) && isInside(grid, at);
          if (inside && surfaceM === Infinity) surfaceM = grid.distance(at, FAR_M);
          const depthM = inside ? Math.min(surfaceM, FAR_M) : -Math.min(surfaceM, reachM);
          if (seen) {
            seen.at.copy(at);
            seen.depthM = depthM;
          } else patch.seen.set(thing, { at: at.clone(), depthM });
          if (depthM > deepM) most = { mm: depthM * 1000, bone, id, name };
          // Deeper than that is not told: to cut it finer says no more, and never ends.
          if (depthM === FAR_M) return;
          const enoughM = Math.max(depthM, deepM, atMostM) + EXACT_M;
          if (depthM + patch.radiusM <= enoughM) return;
          if (patch.corners && surfaceM < Infinity) {
            // How far a side of the thing is from a side of the skin is the most at one of its corners.
            const face = grid.nearest;
            const mostM = Math.min(depthM + patch.radiusM, Math.max(...patch.corners.map((one) => grid.distanceTo(face, corner.copy(one).applyMatrix4(fromHand)))));
            if (mostM <= enoughM) return;
            if (patch.radiusM < LEAST_M) {
              atMostM = mostM;
              most ??= { mm: 0, bone, id, name };
              return;
            }
          }
          for (const part of partsOf(patch)) look(part);
        };
        const patch = all!.get(bone);
        if (patch) look(patch);
      });
      const found = most as Depth | null;
      return found && { ...found, mm: Math.max(found.mm, atMostM * 1000) + (EXACT_M + ROUNDED_M) * 1000 };
    },
    nearest(reachM, { own = true, within } = {}) {
      let found: Near | null = null;
      all ??= surface();
      const on = new Vector3();
      const world = new Vector3();
      near(reachM, (thing, bone) => {
        if ((thing.own ?? false) !== own) return;
        const fromSkin = matrixOf(hand.pose(bone), new Matrix4());
        const grid = gridOf(thing.geometry);
        const look = (patch: Patch): void => {
          if (within && world.copy(patch.at).applyMatrix4(fromSkin).distanceTo(within.at) > within.radiusM + patch.radiusM) return;
          const bestM = found?.gapM ?? reachM;
          const gapM = grid.distance(at.copy(patch.at).applyMatrix4(fromHand), bestM + patch.radiusM, on);
          if (gapM === Infinity) return;
          if (gapM < bestM) found = { id: thing.id, name: thing.name, bone, gapM, at: on.clone() };
          if (gapM - patch.radiusM < (found?.gapM ?? reachM) - EXACT_M && patch.radiusM > EXACT_M) for (const part of partsOf(patch)) look(part);
        };
        const before = found;
        const patch = all!.get(bone);
        if (patch) look(patch);
        const now = found as Near | null;
        if (now && now !== before) now.at.applyMatrix4(matrixOf(thing.pose(), new Matrix4()));
      });
      return found;
    },
    before(way, reachM) {
      const seen = new Map<string, number>();
      const turned = new Vector3();
      near(reachM, ({ name, geometry }, _bone, points) => {
        turned.copy(way).transformDirection(toThing);
        for (const point of points) if (gridOf(geometry).crossings(at.copy(point).applyMatrix4(fromHand), turned, reachM, true).length > 0) seen.set(name, (seen.get(name) ?? 0) + 1);
      });
      return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    },
    touches(bones, reachM) {
      let found = false;
      near(reachM, ({ geometry }, bone, points) => {
        if (found || !bones.includes(bone)) return;
        const grid = gridOf(geometry);
        found = points.some((point) => WAYS.some((way) => grid.crossings(at.copy(point).applyMatrix4(fromHand), way, reachM, true).length > 0));
      });
      return found;
    },
  };
}
