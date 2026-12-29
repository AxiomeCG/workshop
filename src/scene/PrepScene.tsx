/** Prep: one piece on the bench, the face to work on up, and the tool above it. */

import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef, type RefObject } from 'react';
import { BoxGeometry, Vector3, type BufferGeometry, type Group } from 'three';
import { ToolMesh } from '../kit/ToolMesh';
import type { Operation, Part, Vec3 } from '../model/assemblySchema';
import { groupTiming, type ScheduledGroup } from '../model/buildTimeline';
import type { CutPlan } from '../model/cutPlan';
import type { Assembly } from '../model/loadAssembly';
import { easeInOutCubic } from '../model/stepAnimation';
import { formatLength, type UnitSystem } from '../model/storeCatalog';
import { BENCH_TOP_M } from './benchLayout';
import { edgesOf } from './modelGeometry';
import { usePalette } from './palette';
import { PartMesh } from './PartMesh';
import { isBored, onBench, SCRAP_M, setUpFor, type SetUp } from './setUp';
import { Tag, ToolAtWork } from './ToolAtWork';
import { Chips, groundAround, Marking, ScrapBoard, type Line } from './WorkshopFx';

type AtPoint = Extract<Operation, { atLocalM: Vec3 }>;
type Props = { assembly: Assembly; scheduled: ScheduledGroup; plan: CutPlan; clock: RefObject<number>; system: UnitSystem };

const UP = new Vector3(0, 1, 0);
const ONES = new Vector3(1, 1, 1);
const COME_IN_S = 0.4;
/** Past the last hole, and on both sides of a single one. */
const LINE_MORE_M = 0.03;
/** The share of an act in which the bit goes down, see `height` in `ToolAtWork.tsx`. */
export const BIT = { in: 0.3, down: 0.35 };
/** The most measures at once: more would hide the pencil. */
const MOST_MARKS = 3;

/** From the hole to the ruler once it is put down, and what the ruler and the pencil take behind that. */
const REST = { gap: 0.012, room: 0.045 };

/**
 * The line to draw before the holes: through the first ones that are in a row, as far as the wood goes. `restM` is how far
 * behind it the ruler can lie while the holes are drilled; null when there is no room for it on the piece.
 */
export function markingLine(points: Vector3[], { center, size }: SetUp, radiusM = 0): Line & { on: Vector3[]; restM: number | null } {
  const [first, second] = points as [Vector3, Vector3 | undefined];
  const along = second ? second.clone().sub(first).normalize() : new Vector3(1, 0, 0);
  const on = points.filter((point) => point.clone().sub(first).cross(along).length() < 0.001);
  const places = on.map((point) => point.clone().sub(first).dot(along));
  const end = (by: number) => {
    const at = first.clone().addScaledVector(along, by);
    return at.set(within(at.x, center.x, size.x), at.y, within(at.z, center.z, size.z));
  };
  const line = { from: end(Math.min(...places) - LINE_MORE_M), to: end(Math.max(...places) + LINE_MORE_M) };
  const flip = ({ from, to }: Line): Line => ({ from: to, to: from });
  const restM = radiusM + REST.gap;
  const isFree = ({ from, to }: Line) => {
    const behind = UP.clone().cross(to.clone().sub(from).normalize());
    const far = behind.clone().multiplyScalar(restM + REST.room);
    const onWood = [from, to].every((point) => Math.abs(point.x + far.x - center.x) <= size.x / 2 && Math.abs(point.z + far.z - center.z) <= size.z / 2);
    return onWood && points.every((point) => {
      const by = point.clone().sub(from).dot(behind);
      return by < 0.001 || by > restM + REST.room + radiusM;
    });
  };
  // The ruler lies behind its line, on the far side from the eye, or on the near side when only that one has room.
  const usual = line.to.x < line.from.x || (Math.abs(line.to.x - line.from.x) < 1e-6 && line.to.z > line.from.z) ? flip(line) : line;
  if (isFree(usual)) return { ...usual, on, restM };
  return isFree(flip(usual)) ? { ...flip(usual), on, restM } : { ...usual, on, restM: null };
}
const within = (value: number, middle: number, size: number) => Math.min(middle + size / 2, Math.max(middle - size / 2, value));

export function PrepScene({ assembly, scheduled, plan, clock, system }: Props) {
  const { room } = usePalette();
  const { manifest, geometries } = assembly;
  const { operations, startS } = scheduled;
  const first = operations[0]!;
  const part = 'partId' in first ? manifest.parts.find(({ id }) => id === first.partId)! : null;
  const setUp = useMemo(() => (part && 'partId' in first ? setUpFor(first, part) : null), [first, part]);
  const points = useMemo(
    () => (setUp ? operations.filter((one): one is AtPoint => 'atLocalM' in one).map((one) => ({ at: onBench(setUp, one.atLocalM), normal: UP })) : []),
    [operations, setUp],
  );
  const root = useRef<Group>(null);
  const { leadS, actS } = groupTiming(operations, plan);
  const marking = useMemo(() => {
    if (!setUp || !isBored(first) || points.length === 0) return null;
    const { from, to, on, restM } = markingLine(points.map(({ at }) => at), setUp, 'depthMm' in first ? first.diameterMm / 2000 : 0);
    const along = to.clone().sub(from).normalize();
    // Measured from the end of the piece, as with a real ruler.
    const start = setUp.center.dot(along) - Math.abs(setUp.size.clone().multiply(along).dot(ONES)) / 2;
    return { restM, line: { from, to }, behind: UP.clone().cross(along), marks: on.slice(0, MOST_MARKS).map((at) => ({ at, label: formatLength(Number((((at.dot(along) - start) * 1000)).toFixed(1)), system) })) };
  }, [setUp, first, points, system]);

  useFrame(() => {
    const come = easeInOutCubic((clock.current - startS) / COME_IN_S);
    root.current?.position.set(-0.25 * (1 - come), 0, 0);
  });

  if (!part || !setUp) return null;
  const { center, turn, size } = setUp;
  const material = manifest.materials[part.materialId]!;
  const middle = new Vector3(...part.assembledCenterM).applyQuaternion(turn);
  const bore = 'depthMm' in first ? first : null;
  return (
    <group name="prep">
      <mesh position={[0, BENCH_TOP_M / 2, 0]} receiveShadow castShadow raycast={() => null}>
        <boxGeometry args={[Math.max(0.6, size.x + 0.24), BENCH_TOP_M - 0.0004, Math.max(0.42, size.z + 0.16)]} />
        <meshStandardMaterial color={room.trim} roughness={0.9} />
      </mesh>
      <group ref={root}>
        <group position={center.clone().sub(middle)} quaternion={turn}>
          {first.kind === 'hole-saw' ? (
            <Blank part={part} geometry={geometries.get(part.id)!} material={material} />
          ) : (
            <PartMesh partId={part.id} geometry={geometries.get(part.id)!} material={material} />
          )}
        </group>
        <group position={[-size.x / 2, center.y - size.y / 2, size.z / 2]}>
          <Tag title={part.name} quiet />
        </group>
        {points.length > 0 && (
          <ToolAtWork group={operations} part={part} points={points} clock={clock} startS={startS + leadS} actS={actS} plan={plan} system={system} ruler={marking?.behind} />
        )}
        {marking && <Marking line={marking.line} marks={marking.marks} restM={marking.restM} clock={clock} startS={startS} durationS={leadS} />}
        {bore && (
          <>
            <group position={[0, BENCH_TOP_M + SCRAP_M, 0]}>
              <ScrapBoard size={size} />
            </group>
            {points.map(({ at }, i) => (
              <group key={i} position={at}>
                <Chips
                  material={material}
                  diameterMm={bore.diameterMm}
                  ground={groundAround(setUp, at, bore.diameterMm)}
                  since={() => clock.current - (startS + leadS + actS * (i + BIT.in))}
                  cutS={actS * BIT.down}
                />
              </group>
            ))}
          </>
        )}
        {first.kind === 'sand' && <Sander setUp={setUp} callout={first.callout} clock={clock} startS={startS + leadS} actS={actS} />}
      </group>
    </group>
  );
}

/** The piece before its opening is made: still a rectangle, with the final outline drawn on it. */
function Blank({ part, geometry, material }: { part: Part; geometry: BufferGeometry; material: Parameters<typeof PartMesh>[0]['material'] }) {
  const { accent } = usePalette();
  const blank = useMemo(() => {
    const { x, y, z } = part.dimensionsMm;
    return new BoxGeometry(x / 1000, y / 1000, z / 1000).translate(...part.assembledCenterM);
  }, [part]);
  useEffect(
    () => () => {
      edgesOf(blank).dispose();
      blank.dispose();
    },
    [blank],
  );
  return (
    <>
      <PartMesh partId={part.id} geometry={blank} material={material} />
      <lineSegments name="outline" geometry={edgesOf(geometry)} raycast={() => null} renderOrder={6}>
        <lineBasicMaterial color={accent} depthTest={false} transparent opacity={0.8} toneMapped={false} />
      </lineSegments>
    </>
  );
}

type SanderProps = { setUp: Pick<SetUp, 'center' | 'size'>; callout?: string; clock: RefObject<number>; startS: number; actS: number };

const PAD_M = 0.0625;

/** Goes over the face in lanes along the grain. */
export function Sander({ setUp: { center, size }, callout, clock, startS, actS }: SanderProps) {
  const tool = useRef<Group>(null);
  const running = useRef(false);
  const top = center.y + size.y / 2;
  const [reachX, reachZ] = [Math.max(0, size.x / 2 - PAD_M * 0.8), Math.max(0, size.z / 2 - PAD_M * 0.8)];
  useFrame(() => {
    const p = Math.min(1, Math.max(0, (clock.current - startS) / actS));
    tool.current?.position.set(center.x + reachX * Math.sin(p * Math.PI * 5), top + 0.0006, center.z + reachZ * (2 * p - 1));
    running.current = p > 0 && p < 1;
  });
  return (
    <>
      <group ref={tool}>
        <ToolMesh id="orbital-sander" running={running} clock={clock} />
      </group>
      <group position={[center.x + size.x / 2, top, center.z]}>
        <Tag title="Orbital sander" lines={callout ? [callout] : []} />
      </group>
    </>
  );
}
