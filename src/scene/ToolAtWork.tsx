/** One tool that goes from point to point, the marks where it acts, and the measures next to it. */

import { Html } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref, type RefObject } from 'react';
import { CylinderGeometry, Quaternion, RingGeometry, Vector3, type Group } from 'three';
import { ToolMesh } from '../kit/ToolMesh';
import type { Operation, Part } from '../model/assemblySchema';
import { boreSize, driveShare, edgeDistancesMm, TOOL_LABEL, turnShare, type OperationGroup } from '../model/buildTimeline';
import type { CutPlan } from '../model/cutPlan';
import { easeInOutCubic } from '../model/stepAnimation';
import { formatSize, type UnitSystem } from '../model/storeCatalog';
import { PROUD_M } from './HardwareItems';
import { usePalette } from './palette';
import { toolTurn } from './setUp';

type AtPoint = Extract<Operation, { atLocalM: unknown }>;

type Props = {
  group: OperationGroup;
  part: Part;
  /** The same points where the part now is. */
  points: { at: Vector3; normal: Vector3 }[];
  clock: RefObject<number>;
  /** When the first act begins, and how long each takes. */
  startS: number;
  actS: number;
  plan: CutPlan;
  system: UnitSystem;
  /** Where the ruler lies from the first hole, for what is marked: the tool stays away until that is done. */
  ruler?: Vector3;
};

const HOVER_M = 0.045;
const UP = new Vector3(0, 1, 0);
const share = (value: number, from: number, to: number) => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** How far the tip is out of the wood, `p` of the way through one act. */
function height(operation: AtPoint, p: number): number {
  if (operation.toolId === 'mallet') {
    // What is driven in goes down with each stroke, and the mallet after it.
    const proud = operation.kind === 'fasten' && operation.hardwareId ? PROUD_M * (1 - driveShare(p)) : 0;
    return proud + 0.07 * Math.abs(Math.cos(share(p, 0.2, 0.9) * Math.PI * 2.5));
  }
  // In the slot of the cam, until it is locked.
  if (operation.toolId === 'screwdriver') return HOVER_M * (1 - easeInOutCubic(share(p, 0.05, 0.2)) + easeInOutCubic(share(p, 0.82, 1)));
  const depth = 'depthMm' in operation ? operation.depthMm / 1000 : 0;
  const down = easeInOutCubic(share(p, 0.25, 0.65)) - easeInOutCubic(share(p, 0.72, 1));
  return HOVER_M - (HOVER_M + depth) * down;
}

export function ToolAtWork({ group, part, points, clock, startS, actS, plan, system, ruler }: Props) {
  const operations = group as AtPoint[];
  const first = operations[0]!;
  const tool = useRef<Group>(null);
  const running = useRef(false);
  const tags = useRef<Group>(null);
  const guide = useRef<Group>(null);
  const marks = useRef<(Group | null)[]>([]);
  const [act, setAct] = useState(0);
  const turns = useMemo(() => points.map(({ normal }) => toolTurn(normal)), [points]);

  useFrame(() => {
    const t = (clock.current - startS) / actS;
    const now = Math.min(points.length - 1, Math.max(0, Math.floor(t)));
    const p = share(t - now, 0, 1);
    const { at, normal } = points[now]!;
    const before = points[Math.max(0, now - 1)]!.at;
    const moved = easeInOutCubic(share(p, 0, 0.25));
    const over = height(first, p);
    tool.current?.position.lerpVectors(before, at, moved).addScaledVector(normal, over);
    tool.current?.quaternion.copy(turns[now]!);
    if (tool.current) tool.current.visible = !ruler || clock.current >= startS - 0.12;
    // The same half turn as the cam, seen from above: clockwise.
    if (first.toolId === 'screwdriver') tool.current?.rotateY(-Math.PI * turnShare(p));
    running.current = p > 0.15 && p < 0.9;
    tags.current?.position.copy(at);
    if (guide.current) {
      guide.current.visible = over > 0.001 && tool.current?.visible !== false;
      guide.current.position.copy(at);
      guide.current.quaternion.setFromUnitVectors(UP, normal);
      guide.current.scale.y = Math.max(0.001, over) / HOVER_M;
    }
    // What the tool leaves behind.
    marks.current.forEach((mark, i) => {
      const done = mark?.getObjectByName('done');
      if (done) done.visible = i < now || (i === now && p > 0.6);
    });
    if (now !== act) setAct(now);
  });

  const bore = 'depthMm' in first ? first : null;
  // A group that gets shorter is drawn once before the clock says which act is on.
  const shown = operations[Math.min(act, operations.length - 1)]!;
  return (
    <>
      <group ref={tool}>
        <ToolMesh id={first.toolId} diameterMm={bore?.diameterMm} depthMm={bore?.depthMm} running={running} clock={clock} />
      </group>
      {bore && <Guide ref={guide} />}
      {points.map(({ at, normal }, i) => (
        <group key={i} ref={(mark) => void (marks.current[i] = mark)} position={at} quaternion={new Quaternion().setFromUnitVectors(UP, normal)}>
          {/* The slot of a cam is its own target. */}
          {first.toolId !== 'screwdriver' && <Mark operation={first} />}
        </group>
      ))}
      <group ref={tags}>
        <Tag
          side={tagSide(points[Math.min(act, points.length - 1)]!.normal, ruler)}
          title={bore ? boreSize(bore, part, plan, system) : TOOL_LABEL[first.toolId]}
          lines={[
            ...(first.callout ? [first.callout] : []),
            ...(bore ? [`${formatSize(edgeDistancesMm(part, shown.atLocalM, first.normal), system)} from the edges`] : []),
          ]}
        />
      </group>
    </>
  );
}

type TagSide = 'right' | 'left' | 'over' | 'under';

/** Where the label of a tool hides neither its shank, which stands along `tool`, nor the ruler. Seen from the front, as every shot is. */
export function tagSide(tool: Vector3, ruler?: Vector3): TagSide {
  if (!ruler) return tool.x > 0.5 ? 'under' : 'right';
  if (Math.abs(ruler.x) > 0.5) return ruler.x > 0 ? 'left' : 'right';
  return ruler.z > 0 ? 'over' : 'under';
}

const DASHES = 8;
/** As long as the gap after it, and the last one ends at the tip. */
const DASH_M = HOVER_M / (DASHES * 2 - 1);

/** A dashed line from the target to the tip above it, along +Y: in perspective, the bit does not look beside its hole. */
function Guide({ ref }: { ref: Ref<Group> }) {
  const { accent } = usePalette();
  return (
    <group ref={ref} name="guide" visible={false}>
      {Array.from({ length: DASHES }, (_, i) => (
        <mesh key={i} position={[0, DASH_M * (i * 2 + 0.5), 0]} raycast={() => null} renderOrder={8}>
          <boxGeometry args={[0.0008, DASH_M, 0.0008]} />
          <meshBasicMaterial color={accent} toneMapped={false} depthTest={false} transparent />
        </mesh>
      ))}
    </group>
  );
}

const DONE_COLOR: Partial<Record<AtPoint['toolId'], string>> = { 'drill-driver': '#B9C0CC', 'hex-key': '#B9C0CC', 'wood-glue': '#FBF8EF' };

/** A target on the face, along +Y: a ring of the size of the hole, a cross, and the hole itself seen through the wood. */
function Mark({ operation }: { operation: AtPoint }) {
  const { accent } = usePalette();
  const bore = 'depthMm' in operation ? operation : null;
  const radius = (bore ? bore.diameterMm / 2 : 4) / 1000;
  const depth = (bore?.depthMm ?? 0) / 1000;
  const shapes = useMemo(() => {
    const ring = new RingGeometry(radius, radius + 0.0016, 48).rotateX(-Math.PI / 2);
    const disc = new CylinderGeometry(radius, radius, 0.0006, 40);
    const hole = depth > 0 ? new CylinderGeometry(radius, radius, depth, 32, 1, true).translate(0, -depth / 2, 0) : null;
    return { ring, disc, hole };
  }, [radius, depth]);
  useEffect(() => () => Object.values(shapes).forEach((shape) => shape?.dispose()), [shapes]);
  const arm = radius + 0.009;
  return (
    <group position={[0, 0.0007, 0]}>
      <mesh name="target" geometry={shapes.ring} raycast={() => null} renderOrder={8}>
        <meshBasicMaterial color={accent} toneMapped={false} depthTest={false} transparent />
      </mesh>
      {[0, Math.PI / 2].map((turn) => (
        <mesh key={turn} rotation={[0, turn, 0]} raycast={() => null} renderOrder={8}>
          <boxGeometry args={[arm * 2, 0.0002, 0.0007]} />
          <meshBasicMaterial color={accent} toneMapped={false} depthTest={false} transparent />
        </mesh>
      ))}
      {shapes.hole && (
        <mesh geometry={shapes.hole} raycast={() => null} renderOrder={7}>
          <meshBasicMaterial color={accent} toneMapped={false} depthTest={false} depthWrite={false} transparent opacity={0.28} />
        </mesh>
      )}
      <mesh name="done" geometry={shapes.disc} visible={false} raycast={() => null} renderOrder={bore ? 9 : 0}>
        <meshBasicMaterial color={bore ? '#1B130B' : (DONE_COLOR[operation.toolId] ?? accent)} transparent opacity={operation.toolId === 'mallet' ? 0 : 1} />
      </mesh>
    </group>
  );
}

/**
 * Where `Html` puts what it draws. By itself it picks its place again when the canvas connects its events, and then breaks
 * a label that was there before that: two React roots share one element. A place of our own does not change.
 */
export function useHtmlPortal(): { current: HTMLElement } {
  const gl = useThree((state) => state.gl);
  return useMemo(() => ({ current: gl.domElement.parentElement! }), [gl]);
}

/** A label fixed to a point of the scene, right of it unless something is there. */
export function Tag({ title, lines = [], quiet = false, small = false, side = 'right' }: { title: string; lines?: string[]; quiet?: boolean; /** Of something small: left out on a phone. */ small?: boolean; side?: TagSide }) {
  const invalidate = useThree((state) => state.invalidate);
  const portal = useHtmlPortal();
  return (
    <Html portal={portal} zIndexRange={[9, 0]} style={{ pointerEvents: 'none' }}>
      <TagFace title={title} lines={lines} quiet={quiet} small={small} side={side} onSized={invalidate} />
    </Html>
  );
}

/** A size written on its line, in the middle of it. */
export function Measure({ text, tight }: { text: string; tight: boolean }) {
  const invalidate = useThree((state) => state.invalidate);
  const portal = useHtmlPortal();
  return (
    <Html portal={portal} zIndexRange={[8, 0]} style={{ pointerEvents: 'none' }}>
      <MeasureFace text={text} tight={tight} onSized={invalidate} />
    </Html>
  );
}
function MeasureFace({ text, tight, onSized }: { text: string; tight: boolean; onSized: () => void }) {
  useLayoutEffect(() => onSized(), [text, onSized]);
  return <span className={tight ? 'stage-measure tight' : 'stage-measure'}>{text}</span>;
}

/** It lives in a React root of its own: it asks for the frame that places it. */
function TagFace({ title, lines, quiet, small, side, onSized }: { title: string; lines: string[]; quiet: boolean; small: boolean; side: TagSide; onSized: () => void }) {
  useLayoutEffect(() => onSized(), [title, onSized]);
  return (
    <div className={`stage-tag${quiet ? ' quiet' : ''}${small ? ' small' : ''}${side === 'right' ? '' : ` ${side}`}`}>
      <strong>{title}</strong>
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </div>
  );
}
