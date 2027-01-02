/** Build it as one film: the boards, the saws, the drill and the assembly, on the clock of the timeline. */

import { useFrame, useThree } from '@react-three/fiber';
import { Fragment, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Matrix4, Quaternion, Vector3, type Group } from 'three';
import { ToolMesh } from '../kit/ToolMesh';
import { CLAMP_REACH_MM } from '../kit/workshopTools';
import { isLaserCut, type MachineId, type Manifest, type Operation, type Part, type PrinterId, type TimelineStage, type Vec3 } from '../model/assemblySchema';
import { groupAt, groupTiming, hardwareWork, isBefore, isWallStage, scheduleStage, sideAxes, TOOL_LABEL, type Schedule, type HardwareWork, type ScheduledGroup } from '../model/buildTimeline';
import type { CutPlan } from '../model/cutPlan';
import { easeInOutCubic } from '../model/stepAnimation';
import { formatLength, type UnitSystem } from '../model/storeCatalog';
import { laserOrigins, layoutBench, pieceOrigins, sawnAt } from './benchLayout';
import { BenchScene } from './BenchScene';
import { BuildScene, REDUCED_MOTION, type BuildSceneProps } from './BuildScene';
import { LaserScene } from './LaserScene';
import { PrepScene, Sander } from './PrepScene';
import { PrintScene, type PrintShows } from './PrintScene';
import { headOf } from './HardwareItems';
import { clampPlaces, setUpFor } from './setUp';
import { Tag, ToolAtWork } from './ToolAtWork';
import { WallMountScene } from './WallMountScene';

export type StageView = {
  timeline: TimelineStage[];
  index: number;
  plan: CutPlan;
  system: UnitSystem;
  /** Plays one set-up of the stage and stays on it, or the whole stage, from a moment of it. A new object plays it again. */
  seek: { group: number | null; fromS?: number } | null;
  /** Seconds since the stage began, written on every frame. */
  clock: RefObject<number>;
  /** Stopped: the clock stays there. */
  heldS: number | null;
  /** Says which set-up is shown. */
  onGroup: (group: number) => void;
  /** Says whether the tool of that set-up is at work, or still waits for the parts. */
  onWorking?: (working: boolean) => void;
  /** For what is printed: the plate, what the checks show on it, and who wants to know how many layers are down. */
  print?: PrintShows & { printer: PrinterId; onLayer: (layer: number) => void };
  /** For what a laser cuts: the bed, and who wants to know how much is done, from 0 to 1. */
  laser?: { machine: MachineId; onProgress: (progress: number) => void };
  /** For what is fixed to a wall: who wants to know how far that step is, from 0 to 1. */
  onWallProgress?: (progress: number) => void;
};

type Props = BuildSceneProps & { view: StageView };

export function TimelineBuildScene({ view, ...build }: Props) {
  const { timeline, index, plan, system, clock } = view;
  const { manifest } = build.assembly;
  const stage = timeline[index]!;
  const schedule = useMemo(() => scheduleStage(stage, plan), [stage, plan]);
  const layout = useMemo(() => layoutBench(manifest, plan), [manifest, plan]);
  const origins = useMemo(() => (isLaserCut(manifest) ? laserOrigins(manifest) : pieceOrigins(manifest, layout)), [manifest, layout]);
  const work = useMemo(() => (stage.phase === 'assemble' ? hardwareWork(manifest, stage, schedule) : undefined), [manifest, stage, schedule]);
  const group = useClock(schedule, view);

  const scheduled = schedule.groups[group];
  if (isWallStage(stage)) return <WallMountScene assembly={build.assembly} clock={clock} onProgress={view.onWallProgress} />;
  if (stage.phase === 'assemble') {
    return (
      <BuildScene {...build} film={{ clock, enterS: schedule.enterS, origins, work }}>
        {/* The tools have nothing to hold on to while the parts are pulled apart. */}
        {build.explode === 0 && (
          <Joining key={index} manifest={manifest} stage={stage} schedule={schedule} group={group} plan={plan} clock={clock} system={system} work={work!} />
        )}
      </BuildScene>
    );
  }
  if (stage.phase === 'print-bed' || stage.phase === 'print-layers') {
    const { plate, phase } = stage;
    return view.print && plate ? <PrintScene key={`${phase}:${plate.number}`} assembly={build.assembly} plate={plate} printing={phase === 'print-layers'} clock={clock} {...view.print} /> : null;
  }
  if (stage.phase === 'laser-bed' || stage.phase === 'laser-cut') {
    return view.laser ? <LaserScene key={stage.phase} manifest={manifest} cutting={stage.phase === 'laser-cut'} clock={clock} {...view.laser} /> : null;
  }
  if (stage.phase === 'prep') {
    return scheduled ? <PrepScene key={`${index}:${group}`} assembly={build.assembly} scheduled={scheduled} plan={plan} clock={clock} system={system} /> : null;
  }
  return (
    <BenchScene
      manifest={manifest}
      layout={layout}
      phase={stage.phase}
      groups={schedule.groups}
      clock={clock}
      system={system}
      sawn={{ sheets: sawnAt(timeline, index, 'sheets'), bars: sawnAt(timeline, index, 'bars') }}
      highlight={build.highlight}
      onPick={build.onPick}
    />
  );
}

/** Seconds since the stage began, in real time: it stays level with the timer that plays the whole build. */
function useClock(schedule: Schedule, { clock, heldS, seek, onGroup, onWorking }: StageView): number {
  const run = useRef({ startMs: 0, fromS: 0, toS: 0 });
  const [group, setGroup] = useState(0);
  const shown = useRef(-1);
  const wasWorking = useRef<boolean | null>(null);
  const reducedMotion = useMemo(() => window.matchMedia(REDUCED_MOTION).matches, []);

  useEffect(() => {
    const only = seek && seek.group !== null && schedule.groups[seek.group];
    const [fromS, toS] = only ? [only.startS, only.endS - 1e-3] : [seek?.fromS ?? 0, schedule.durationS];
    run.current = { startMs: performance.now(), fromS: reducedMotion ? toS : fromS, toS };
    clock.current = heldS ?? run.current.fromS;
    shown.current = -1;
  }, [schedule, seek, heldS, clock, reducedMotion]);

  // A tool that comes in on the last frame still has to be put in its place.
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => invalidate(), [group, invalidate]);

  // Before what moves with the clock.
  useFrame(({ invalidate }) => {
    const { startMs, fromS, toS } = run.current;
    clock.current = heldS ?? Math.min(toS, fromS + (performance.now() - startMs) / 1000);
    const now = Math.max(0, groupAt(schedule, clock.current));
    if (now !== shown.current) {
      shown.current = now;
      setGroup(now);
      onGroup(now);
    }
    const working = clock.current >= (schedule.groups[now]?.startS ?? Infinity);
    if (working !== wasWorking.current) onWorking?.((wasWorking.current = working));
    if (heldS === null && clock.current < toS) invalidate();
  }, -2);
  return Math.min(group, Math.max(0, schedule.groups.length - 1));
}

type JoiningProps = {
  manifest: Manifest;
  stage: TimelineStage;
  schedule: Schedule;
  group: number;
  plan: CutPlan;
  clock: RefObject<number>;
  system: UnitSystem;
  work: HardwareWork;
};

/** The tools of an assembly step, on the model. Clamps stay on until the end of the step. */
function Joining({ manifest, stage, schedule, group, plan, clock, system, work }: JoiningProps) {
  const inStep = manifest.steps.find(({ step }) => step === stage.step)?.partIds ?? [];
  return schedule.groups.map((scheduled, i) => {
    const kind = scheduled.operations[0]!.kind;
    if (kind === 'clamp' ? i > group : i !== group) return null;
    return (
      <Fragment key={i}>
        <Join active={i === group} manifest={manifest} inStep={inStep} scheduled={scheduled} plan={plan} clock={clock} system={system} work={work} />
      </Fragment>
    );
  });
}

type JoinProps = Omit<JoiningProps, 'stage' | 'schedule' | 'group'> & { active: boolean; inStep: string[]; scheduled: ScheduledGroup };

function Join({ active, manifest, inStep, scheduled, plan, clock, system, work }: JoinProps) {
  const { operations, startS } = scheduled;
  const first = operations[0]!;
  const { leadS, actS } = groupTiming(operations, plan);
  const part = 'partId' in first ? manifest.parts.find(({ id }) => id === first.partId)! : null;
  const root = useRef<Group>(null);
  const points = useMemo(() => {
    if (!part) return [];
    // A part of this step still waits outside while its glue goes on.
    const waits = isBefore(first) && inStep.includes(part.id) ? part.insertOffsetM : [0, 0, 0];
    return operations
      .filter((one): one is Extract<Operation, { atLocalM: Vec3 }> => 'atLocalM' in one)
      .map((one) => {
        const item = 'hardwareId' in one && manifest.hardware?.find(({ id }) => id === one.hardwareId);
        const { at, normal } = item ? headOf(item) : { at: new Vector3(...one.atLocalM).add(new Vector3(...part.assembledCenterM)), normal: new Vector3(...one.normal) };
        return { at: at.add(new Vector3(...(waits as Vec3))), normal };
      });
    // `inStep` is made again on every render, always the same for a step.
  }, [operations, part]);

  useFrame(() => {
    // The tools wait until the parts are where they work.
    if (!root.current) return;
    root.current.visible = clock.current >= startS;
    // They go along with a board that its cams draw in.
    if (part) root.current.position.set(...work.gap(part.id, clock.current));
  });

  return (
    <group ref={root} name="joining">
      {first.kind === 'clamp' ? (
        <Clamps named={active} manifest={manifest} operation={first} clock={clock} startS={startS} actS={actS} system={system} />
      ) : (
        part && points.length > 0 && (
          <ToolAtWork group={operations} part={part} points={points} clock={clock} startS={startS + leadS} actS={actS} plan={plan} system={system} />
        )
      )}
      {first.kind === 'sand' && part && <Sanding manifest={manifest} part={part} callout={first.callout} clock={clock} startS={startS + leadS} actS={actS} />}
    </group>
  );
}

type SandingProps = { manifest: Manifest; part: Part; callout?: string; clock: RefObject<number>; startS: number; actS: number };

/** The sander of the bench, on the face of a part at its seat: the upper one of what lies flat, else the outer one. */
function Sanding({ manifest, part, ...sander }: SandingProps) {
  const { turn, setUp } = useMemo(() => {
    const { thin } = sideAxes(part);
    const places = manifest.parts.map(({ assembledCenterM }) => assembledCenterM[thin]!);
    const middle = (Math.min(...places) + Math.max(...places)) / 2;
    const side = thin !== 1 && part.assembledCenterM[thin]! < middle ? -1 : 1;
    const { turn, size } = setUpFor({ normal: new Vector3().setComponent(thin, side).toArray() }, part);
    return { turn: turn.invert(), setUp: { center: new Vector3(), size } };
  }, [manifest, part]);
  return (
    <group position={part.assembledCenterM} quaternion={turn}>
      <Sander setUp={setUp} {...sander} />
    </group>
  );
}

type ClampsProps = {
  /** Says what they are, until another tool has the word. */
  named: boolean;
  manifest: Manifest;
  operation: Extract<Operation, { kind: 'clamp' }>;
  clock: RefObject<number>;
  startS: number;
  actS: number;
  system: UnitSystem;
};

/** They come from outside, already set to the size of the carcass. */
function Clamps({ named, manifest, operation, clock, startS, actS, system }: ClampsProps) {
  const places = useMemo(() => {
    const parts = operation.partIds.map((id) => manifest.parts.find((part) => part.id === id)!);
    return clampPlaces(parts, operation.spanMm, CLAMP_REACH_MM / 1000).map(({ from, along, out }) => {
      const x = out.clone().negate();
      return { from, out, turn: new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, along, new Vector3().crossVectors(x, along))), along };
    });
  }, [manifest, operation]);
  const clamps = useRef<(Group | null)[]>([]);
  useFrame(() => {
    const away = 1 - easeInOutCubic((clock.current - startS) / (actS * 0.7));
    places.forEach(({ from, out }, i) => clamps.current[i]?.position.copy(from).addScaledVector(out, 0.3 * away));
  });
  const [front] = places;
  return (
    <>
      {places.map(({ turn }, i) => (
        <group key={i} ref={(clamp) => void (clamps.current[i] = clamp)} quaternion={turn}>
          <ToolMesh id="bar-clamp" spanMm={operation.spanMm} />
        </group>
      ))}
      {named && (
        <group position={front!.from.clone().addScaledVector(front!.along, operation.spanMm / 1000 + 0.09).addScaledVector(front!.out, 0.066)}>
          <Tag title={`${TOOL_LABEL['bar-clamp']} · ${formatLength(operation.spanMm, system)}`} lines={operation.callout ? [operation.callout] : []} />
        </group>
      )}
    </>
  );
}
