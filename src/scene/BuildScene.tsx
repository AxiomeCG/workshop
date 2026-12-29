import { Html } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { MathUtils, Quaternion, Vector3, type BufferGeometry, type Group } from 'three';
import { hardwareStep, type HardwareItem, type HardwareKind, type Vec3 } from '../model/assemblySchema';
import type { Assembly } from '../model/loadAssembly';
import type { HardwareWork } from '../model/buildTimeline';
import type { PiecePose } from './benchLayout';
import {
  easeInOutCubic,
  explodeOffset,
  floorLift,
  FLY_DURATION_S,
  INSERT_DURATION_S,
  insertOffset,
  partStepIndex,
  stateAtStep,
} from '../model/stepAnimation';
import { Engraved } from './Engraved';
import { HardwareItems, turnOf } from './HardwareItems';
import { edgesOf } from './modelGeometry';
import { usePalette } from './palette';
import { PartMesh } from './PartMesh';
import { useHtmlPortal } from './ToolAtWork';

/** A part to point out, and what to write on it. */
export type Highlight = { partId: string; label: string; size: string };

export type BuildSceneProps = {
  assembly: Assembly;
  stepIndex: number;
  explode: number;
  showGhost: boolean;
  highlight?: Highlight | null;
  onPick?: (partId: string | null) => void;
  /** Given by the timeline, which then runs the animation. */
  film?: {
    clock: RefObject<number>;
    /** When the parts of the step leave for their seat. */
    enterS: number;
    /** Where each part was sawn: it comes from there. */
    origins: Map<string, PiecePose>;
    /** What the tools do to the cams, the keys and the pegs, and how far the boards still are from each other. */
    work?: HardwareWork;
  };
  /** Moves with the model when it is raised above the floor. */
  children?: ReactNode;
};

export const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
/** Longest frame that moves the animation, so that a stall does not make it jump. */
const MAX_FRAME_S = 0.1;
const ARROW_BEAT_S = 6;
/** Where each kind comes from when it goes into a part that is already there, in its own frame: a screw the way it turns in. */
const HARDWARE_FROM_M: Partial<Record<HardwareKind, Vec3>> = {
  'drawer-slide-300': [0, 0, 0.32], 'butt-hinge-40': [0, -0.07, 0], 'cup-hinge-35': [0, 0, 0.07],
};
const FASTENER_FROM_M: Vec3 = [0, 0.055, 0];
const NO_HARDWARE: HardwareItem[] = [];
const NOWHERE: Vec3 = [0, 0, 0];
const plus = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];

export function BuildScene({ assembly, stepIndex, explode, showGhost, highlight, onPick, film, children }: BuildSceneProps) {
  const { manifest, geometries } = assembly;
  const root = useRef<Group>(null);
  const partGroups = useRef(new Map<string, Group>());
  const [hardwareGroups] = useState(() => new Map<string, Group>());
  const arrowGroups = useRef(new Map<string, Group>());
  const elapsed = useRef(0);
  const shownExplode = useRef(explode);
  const reducedMotion = useMemo(() => window.matchMedia(REDUCED_MOTION).matches, []);

  const arrowScale = Math.min(1, Math.max(manifest.boundsMm.width, manifest.boundsMm.depth, manifest.boundsMm.height) / ARROW_FOR_MM);
  const parts = useMemo(
    () => manifest.parts.map((part) => ({ part, step: partStepIndex(manifest.steps, part.id) })),
    [manifest],
  );

  /** Each piece of hardware with the step that puts it in, the part it is on, and where it comes from. */
  const hardware = useMemo(
    () =>
      (manifest.hardware ?? NO_HARDWARE).map((item) => {
        const inStep = hardwareStep(manifest, item);
        const on = parts.find(({ part }) => part.id === item.attachToPartId);
        const from = new Vector3(...(HARDWARE_FROM_M[item.kind] ?? FASTENER_FROM_M)).applyQuaternion(turnOf(item)).toArray();
        const step = inStep === null ? -1 : manifest.steps.findIndex((one) => one.step === inStep);
        return { item, step, on, from };
      }),
    [manifest, parts],
  );
  const shownHardware = useMemo(() => hardware.filter(({ step }) => step <= stepIndex).map(({ item }) => item), [hardware, stepIndex]);

  useEffect(() => {
    elapsed.current = reducedMotion ? INSERT_DURATION_S : 0;
  }, [stepIndex, assembly, reducedMotion]);

  useFrame(({ invalidate }, delta) => {
    const dt = Math.min(delta, MAX_FRAME_S);
    elapsed.current = film ? film.clock.current - film.enterS : elapsed.current + dt;
    shownExplode.current = MathUtils.damp(shownExplode.current, explode, 14, dt);
    if (Math.abs(shownExplode.current - explode) < 0.05) shownExplode.current = explode;

    const gapOf = (partId: string): Vec3 => film?.work?.gap(partId, film.clock.current) ?? NOWHERE;
    const bottoms: number[] = [];
    for (const { part, step } of parts) {
      const state = stateAtStep(step, stepIndex);
      const apart = explodeOffset(part.explodeOffsetM, shownExplode.current);
      const gap = state === 'active' ? gapOf(part.id) : NOWHERE;
      const travel = plus(state === 'active' ? insertOffset(part.insertOffsetM, elapsed.current) : NOWHERE, gap);
      const group = partGroups.current.get(part.id);
      group?.position.set(apart[0] + travel[0], apart[1] + travel[1], apart[2] + travel[2]);
      group?.quaternion.identity();
      const origin = state === 'active' && film && film.clock.current < FLY_DURATION_S && film.origins.get(part.id);
      if (group && origin) flyFrom(group, origin, part.assembledCenterM, film.clock.current / FLY_DURATION_S);
      arrowGroups.current.get(part.id)?.position.set(...apart);
      if (state !== 'upcoming' || showGhost) {
        bottoms.push(geometries.get(part.id)!.boundingBox!.min.y + apart[1] + travel[1]);
      }
    }
    if (root.current) root.current.position.y = floorLift(bottoms);
    for (const { item, step, on, from } of hardware) {
      const group = hardwareGroups.get(item.id);
      if (!group) continue;
      const apart = explodeOffset(on?.part.explodeOffsetM ?? [0, 0, 0], shownExplode.current);
      // It rides on a part of this step, and goes by itself into one that is already there.
      const riding = on?.step === stepIndex;
      const travel = plus(step === stepIndex ? insertOffset(riding ? on!.part.insertOffsetM : from, elapsed.current) : NOWHERE, riding ? gapOf(on!.part.id) : NOWHERE);
      group.position.set(apart[0] + travel[0], apart[1] + travel[1], apart[2] + travel[2]);
      // The part is still on its way from the bench.
      group.visible = step < stepIndex || !film || film.clock.current >= FLY_DURATION_S;
    }

    // The arrows beat a few times, then everything rests until the next change.
    const beating = !film && !reducedMotion && elapsed.current < ARROW_BEAT_S;
    const nudge = beating ? 0.007 * Math.sin((elapsed.current / ARROW_BEAT_S) * Math.PI * 10) : 0;
    for (const arrow of arrowGroups.current.values()) {
      arrow.children[0]?.children[0]?.position.setY(nudge);
      // In the timeline the tools then have the place.
      arrow.visible = !film || elapsed.current < INSERT_DURATION_S;
    }
    if (beating || (!film && elapsed.current < INSERT_DURATION_S) || shownExplode.current !== explode) invalidate();
  });

  const { clock, work } = film ?? {};
  const worked = useCallback((id: string) => (clock && work ? work.share(id, clock.current) : 1), [clock, work]);

  const pick = onPick && {
    onClick: (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation();
      // A drag that turns the view also ends in a click.
      const id = event.object.userData.partId as string | undefined;
      if (event.delta < 5 && id) onPick(id);
    },
  };

  return (
    <group ref={root} {...pick}>
      {parts.map(({ part, step }) => {
        const state = stateAtStep(step, stepIndex);
        if (state === 'upcoming' && !showGhost) return null;
        const geometry = geometries.get(part.id)!;
        return (
          <group key={part.id}>
            <group
              ref={(group) => {
                if (group) partGroups.current.set(part.id, group);
                else partGroups.current.delete(part.id);
              }}
            >
              <PartMesh
                partId={part.id}
                geometry={geometry}
                material={manifest.materials[part.materialId]!}
                look={state === 'active' || part.id === highlight?.partId ? 'highlight' : state === 'upcoming' ? 'ghost' : 'solid'}
              />
              {state !== 'upcoming' && <Engraved manifest={manifest} part={part} />}
              {part.id === highlight?.partId && <SeenThrough geometry={geometry} highlight={highlight} />}
            </group>
            {state === 'active' && (
              <group
                ref={(group) => {
                  if (group) arrowGroups.current.set(part.id, group);
                  else arrowGroups.current.delete(part.id);
                }}
              >
                <InsertArrow geometry={geometry} insertOffsetM={part.insertOffsetM} scale={arrowScale} />
              </group>
            )}
          </group>
        );
      })}
      <HardwareItems items={shownHardware} joints={manifest.joints} groups={hardwareGroups} worked={worked} />
      {children}
    </group>
  );
}

/** Moves a part, whose mesh is drawn at its seat, from the bench to where it now is. */
function flyFrom(group: Group, { center, turn }: PiecePose, seat: Vec3, share: number) {
  const t = easeInOutCubic(share);
  const middle = new Vector3(...seat);
  const to = middle.clone().add(group.position);
  const at = center.clone().lerp(to, t);
  at.y += 0.12 * Math.sin(Math.PI * t);
  group.quaternion.copy(turn).slerp(new Quaternion(), t);
  group.position.copy(at.sub(middle.applyQuaternion(group.quaternion)));
}

/** The part as if the others were glass, so that a drawer back can be found too, and its name above it. */
function SeenThrough({ geometry, highlight }: { geometry: BufferGeometry; highlight: Highlight }) {
  const portal = useHtmlPortal();
  const { accent } = usePalette();
  const top = useMemo(() => {
    const { min, max } = geometry.boundingBox!;
    return new Vector3((min.x + max.x) / 2, max.y, (min.z + max.z) / 2);
  }, [geometry]);
  return (
    <>
      <mesh name="seen-through" geometry={geometry} raycast={() => null} renderOrder={5}>
        <meshBasicMaterial color={accent} depthTest={false} depthWrite={false} transparent opacity={0.3} toneMapped={false} />
      </mesh>
      <lineSegments geometry={edgesOf(geometry)} raycast={() => null} renderOrder={6}>
        <lineBasicMaterial color={accent} depthTest={false} transparent toneMapped={false} />
      </lineSegments>
      <Html portal={portal} position={top} zIndexRange={[9, 0]} style={{ pointerEvents: 'none' }}>
        {/* Html writes a transform on its own element, so the label has another one. */}
        <div className="part-label">
          <strong>{highlight.label}</strong>
          <span>{highlight.size}</span>
        </div>
      </Html>
    </>
  );
}

const ARROW_M = 0.11;
/** The smallest model that has an arrow of full size. */
const ARROW_FOR_MM = 400;
const HEAD_M = 0.042;
const UP = new Vector3(0, 1, 0);

/** Points at the seat of a part, from the side it comes from. The inner group is moved by the animation. */
function InsertArrow({ geometry, insertOffsetM, scale }: { geometry: BufferGeometry; insertOffsetM: Vec3; scale: number }) {
  const { accent } = usePalette();
  const placed = useMemo(() => {
    const from = new Vector3(...insertOffsetM);
    if (from.length() < 1e-6) return null;
    from.normalize();
    const box = geometry.boundingBox!;
    const half = box.getSize(new Vector3()).multiplyScalar(0.5);
    const reach = Math.abs(from.x) * half.x + Math.abs(from.y) * half.y + Math.abs(from.z) * half.z;
    const tip = box.getCenter(new Vector3()).addScaledVector(from, reach + 0.015 * scale);
    return { tip, turn: new Quaternion().setFromUnitVectors(UP, from) };
  }, [geometry, insertOffsetM, scale]);
  if (!placed) return null;

  // Along +Y the arrow points down, at its own origin.
  return (
    <group position={placed.tip} quaternion={placed.turn} scale={scale}>
      <group>
        <mesh position={[0, HEAD_M / 2, 0]} rotation={[Math.PI, 0, 0]} renderOrder={10}>
          <coneGeometry args={[0.02, HEAD_M, 32]} />
          <meshBasicMaterial color={accent} depthTest={false} transparent toneMapped={false} />
        </mesh>
        <mesh position={[0, (ARROW_M + HEAD_M) / 2, 0]} renderOrder={10}>
          <cylinderGeometry args={[0.007, 0.007, ARROW_M - HEAD_M, 20]} />
          <meshBasicMaterial color={accent} depthTest={false} transparent toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}
