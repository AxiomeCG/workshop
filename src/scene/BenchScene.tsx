/** Stock and Cut: the boards of the store flat on the bench, and the saws that run along the cut plan. */

import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { BoxGeometry, EdgesGeometry, Vector3, type BufferGeometry, type Group, type Mesh, type MeshStandardMaterial } from 'three';
import { ToolMesh } from '../kit/ToolMesh';
import type { Manifest, Operation, Phase } from '../model/assemblySchema';
import type { ScheduledGroup } from '../model/buildTimeline';
import { easeInOutCubic } from '../model/stepAnimation';
import { formatLength, formatSize, type UnitSystem } from '../model/storeCatalog';
import { BENCH_TOP_M, sawLine, type BenchBar, type BenchLayout, type BenchSheet } from './benchLayout';
import type { Highlight } from './BuildScene';
import { usePalette } from './palette';
import { createPartMaterial } from './partMaterial';
import { Tag } from './ToolAtWork';
import { Marking, Sawdust } from './WorkshopFx';

const MM = 0.001;
const CUT_LINE_M = 0.0026;
const SETTLE_S = 0.8;
const GHOST_OPACITY = 0.2;

type SawCut = Extract<Operation, { kind: 'saw-cut' }>;
/** One pass of the blade, in the frame of the bench. */
type Pass = { board: number; from: Vector3; to: Vector3; along: 'x' | 'z' };
type Kerf = { geometry: BufferGeometry; line: BufferGeometry; along: 'x' | 'z'; end: number };
type Piece = { partId: string | null; geometry: BufferGeometry; edges: BufferGeometry; center: Vector3; away: Vector3 };
type Board = {
  x: number;
  z: number;
  pieces: Piece[];
  kerfs: Kerf[];
  passes: Omit<Pass, 'board'>[];
  wood: MeshStandardMaterial;
  rest: MeshStandardMaterial;
  title: string;
  size: string;
  titleAt: Vector3;
  offcut: { at: Vector3; size: string } | null;
};

/** A block of a board, in the frame of the board: its corner at 0, its length along X, its underside at y = 0. */
const block = (x: number, z: number, w: number, d: number, t: number, over = 0) =>
  new BoxGeometry(w, t + over, d + over).translate(x + w / 2, t / 2, z + d / 2);

function piece(partId: string | null, geometry: BufferGeometry, away: (center: Vector3) => Vector3): Piece {
  geometry.computeBoundingBox();
  const center = geometry.boundingBox!.getCenter(new Vector3());
  return { partId, geometry, edges: new EdgesGeometry(geometry), center, away: away(center) };
}

function sheetBoard({ sheet, panel, number, x, z, w, d, t }: BenchSheet, manifest: Manifest, system: UnitSystem): Board {
  const whole = block(0, 0, w, d, t);
  const material = manifest.materials[panel.materialId]!;
  const middle = new Vector3(w / 2, 0, d / 2);
  const apart = (by: number) => (center: Vector3) => new Vector3((center.x - middle.x) * by, 0, (center.z - middle.z) * by);
  const largest = [...sheet.offcuts].sort((a, b) => b.w * b.h - a.w * a.h)[0];
  const board: Board = {
    x, z,
    pieces: [
      ...sheet.placements.map((one) => piece(one.partId, block(one.x * MM, one.y * MM, one.w * MM, one.h * MM, t), apart(0.05))),
      ...sheet.offcuts.map((one) => piece(null, block(one.x * MM, one.y * MM, one.w * MM, one.h * MM, t), apart(0.13))),
    ],
    kerfs: sheet.cuts.map((cut) => {
      const { from, to, along } = sawLine(cut);
      const line =
        along === 'x'
          ? block(from[0], from[1] - CUT_LINE_M / 2, to[0] - from[0], CUT_LINE_M, 0.0008)
          : block(from[0] - CUT_LINE_M / 2, from[1], CUT_LINE_M, to[1] - from[1], 0.0008);
      return { geometry: block(cut.x * MM, cut.y * MM, cut.w * MM, cut.h * MM, t), line: line.translate(0, t, 0), along, end: along === 'x' ? to[0] : to[1] };
    }),
    passes: sheet.cuts.map((cut) => {
      const { from, to, along } = sawLine(cut);
      const top = BENCH_TOP_M + t;
      return { from: new Vector3(x + from[0], top, z + from[1]), to: new Vector3(x + to[0], top, z + to[1]), along };
    }),
    wood: createPartMaterial(material, whole),
    rest: createPartMaterial(material, whole),
    title: panel.stock.short,
    size: `${formatSize([panel.stock.lengthMm, panel.stock.widthMm], system)}${panel.sheetsNeeded > 1 ? ` · ${number}/${panel.sheetsNeeded}` : ''}`,
    titleAt: new Vector3(0, t, 0),
    offcut: largest
      ? {
          at: new Vector3((largest.x + largest.w / 2) * MM, t, (largest.y + largest.h / 2) * MM),
          size: formatSize([Math.max(largest.w, largest.h), Math.min(largest.w, largest.h)], system),
        }
      : null,
  };
  whole.dispose();
  return board;
}

function barBoard({ bar, stock, materialId, x, z, w, d, t }: BenchBar, manifest: Manifest, system: UnitSystem): Board {
  const whole = block(0, 0, w, d, t);
  const material = manifest.materials[materialId]!;
  const offcutX = (stock.lengthMm - bar.offcutMm) * MM;
  const count = bar.pieces.length;
  const board: Board = {
    x, z,
    pieces: [
      ...bar.pieces.map((one, i) => piece(one.partId, block(one.startMm * MM, 0, one.lengthMm * MM, d, t), () => new Vector3((i - count) * 0.012, 0, 0))),
      ...(bar.offcutMm > 0 ? [piece(null, block(offcutX, 0, bar.offcutMm * MM, d, t), () => new Vector3(0.05, 0, 0))] : []),
    ],
    kerfs: bar.cutsMm.map((mm, i) => {
      const next = bar.pieces[i + 1]?.startMm ?? stock.lengthMm - bar.offcutMm;
      const width = Math.max(0.1, next - mm) * MM;
      const middle = mm * MM + width / 2;
      return {
        geometry: block(mm * MM, 0, width, d, t),
        line: block(middle - CUT_LINE_M / 2, 0, CUT_LINE_M, d, t, 0.0016),
        along: 'z', end: d,
      };
    }),
    passes: bar.cutsMm.map((mm, i) => {
      const next = bar.pieces[i + 1]?.startMm ?? stock.lengthMm - bar.offcutMm;
      const at = new Vector3(x + ((mm + next) / 2) * MM, BENCH_TOP_M + t, z + d / 2);
      return { from: at, to: at.clone(), along: 'z' };
    }),
    wood: createPartMaterial(material, whole),
    rest: createPartMaterial(material, whole),
    title: stock.short,
    size: formatSize([stock.sectionMm, stock.sectionMm], system),
    // In front of the bar: the first pieces are under its start.
    titleAt: new Vector3(0, 0, d + 0.02),
    offcut: bar.offcutMm > 0 ? { at: new Vector3(offcutX + (bar.offcutMm / 2) * MM, t, d / 2), size: formatLength(bar.offcutMm, system) } : null,
  };
  whole.dispose();
  return board;
}

function freeBoard({ pieces, kerfs, wood, rest }: Board) {
  for (const { geometry, edges } of pieces) {
    geometry.dispose();
    edges.dispose();
  }
  for (const { geometry, line } of kerfs) {
    geometry.dispose();
    line.dispose();
  }
  wood.dispose();
  rest.dispose();
}

type Props = {
  manifest: Manifest;
  layout: BenchLayout;
  phase: Phase;
  groups: ScheduledGroup[];
  clock: RefObject<number>;
  system: UnitSystem;
  /** What was sawn before this stage. */
  sawn: { sheets: boolean; bars: boolean };
  highlight?: Highlight | null;
  onPick?: (partId: string | null) => void;
};

export function BenchScene({ manifest, layout, phase, groups, clock, system, sawn, highlight, onPick }: Props) {
  const { room } = usePalette();
  const sheets = useMemo(() => layout.sheets.map((sheet) => sheetBoard(sheet, manifest, system)), [layout, manifest, system]);
  const bars = useMemo(() => layout.bars.map((bar) => barBoard(bar, manifest, system)), [layout, manifest, system]);
  useEffect(() => () => [...sheets, ...bars].forEach(freeBoard), [sheets, bars]);

  const pick = onPick && {
    onClick: (event: ThreeEvent<MouseEvent>) => {
      event.stopPropagation();
      // A drag that turns the view also ends in a click.
      const id = event.object.userData.partId as string | undefined;
      if (event.delta < 5 && id) onPick(id);
    },
  };
  const cutting = (target: SawCut['target']) => groups.find(({ operations: [first] }) => first?.kind === 'saw-cut' && first.target === target);
  const shared = { clock, highlight, system, arriving: phase === 'stock' };
  const first = layout.sheets[0];
  return (
    <group name="bench" {...pick}>
      <mesh name="bench-top" position={[0, BENCH_TOP_M / 2, 0]} receiveShadow castShadow raycast={() => null}>
        <boxGeometry args={[layout.width, BENCH_TOP_M - 0.0004, layout.depth]} />
        <meshStandardMaterial color={room.trim} roughness={0.9} />
      </mesh>
      <Boards {...shared} boards={sheets} scheduled={cutting('sheets')} sawn={sawn.sheets} />
      <Boards {...shared} boards={bars} scheduled={cutting('bars')} sawn={sawn.bars} delay={sheets.length} />
      {phase === 'stock' && first && (
        <group name="measure" position={[first.x, BENCH_TOP_M, first.z + first.d + 0.02]}>
          <ToolMesh id="tape-measure" spanMm={first.w * 1000} />
        </group>
      )}
    </group>
  );
}

type BoardsProps = {
  boards: Board[];
  scheduled: ScheduledGroup | undefined;
  sawn: boolean;
  clock: RefObject<number>;
  arriving: boolean;
  /** How many boards are laid down before these. */
  delay?: number;
  highlight?: Highlight | null;
  system: UnitSystem;
};

function Boards({ boards, scheduled, sawn, clock, arriving, delay = 0, highlight, system }: BoardsProps) {
  const { accent, edge } = usePalette();
  const roots = useRef<(Group | null)[]>([]);
  const pieces = useRef(new Map<string, Group>());
  const kerfs = useRef(new Map<string, Group>());
  const tool = useRef<Group>(null);
  const running = useRef(false);
  const lift = useRef(0);
  const [settled, setSettled] = useState(sawn ? boards.length : 0);

  const passes = useMemo(() => boards.flatMap((board, i) => board.passes.map((pass): Pass => ({ ...pass, board: i }))), [boards]);
  const saw = scheduled?.operations[0] as SawCut | undefined;
  const isMiter = saw?.toolId === 'miter-saw';
  /** The first line is drawn before the saw comes. */
  const { leadS = 0, actS = 1 } = scheduled ?? {};
  const startS = (scheduled?.startS ?? 0) + leadS;
  const sawing = useRef(false);
  const [firstPass] = passes;

  useFrame(() => {
    const t = (clock.current - startS) / actS;
    let last = -1;
    let done = 0;
    boards.forEach((board, i) => {
      const root = roots.current[i];
      if (!root) return;
      const landed = arriving ? easeInOutCubic((clock.current - (delay + i) * 0.22) / 0.7) : 1;
      root.position.set(board.x, BENCH_TOP_M + 0.45 * (1 - landed), board.z);
      root.visible = landed > 0;

      last += board.passes.length;
      const opened = sawn ? 1 : scheduled ? easeInOutCubic((clock.current - (startS + (last + 1) * actS)) / SETTLE_S) : 0;
      if (opened >= 0.5) done++;
      board.pieces.forEach(({ away }, k) => pieces.current.get(`${i}:${k}`)?.position.copy(away).multiplyScalar(opened));
      board.rest.opacity = 1 - (1 - GHOST_OPACITY) * opened;
      board.rest.depthWrite = opened < 0.5;

      const before = last + 1 - board.passes.length;
      board.kerfs.forEach(({ along, end }, k) => {
        const strip = kerfs.current.get(`${i}:${k}`);
        if (!strip) return;
        const p = sawn ? 1 : scheduled ? advance(t - before - k, isMiter) : 0;
        strip.visible = p < 1;
        // What is left of the line shrinks towards its end, in front of the blade.
        const left = Math.max(1e-4, isMiter ? 1 : 1 - p);
        strip.scale.set(along === 'x' ? left : 1, 1, along === 'z' ? left : 1);
        strip.position.set(along === 'x' ? end * (1 - left) : 0, 0, along === 'z' ? end * (1 - left) : 0);
      });
    });
    if (done !== settled) setSettled(done);

    if (!tool.current || passes.length === 0) return;
    const now = Math.min(passes.length - 1, Math.max(0, Math.floor(t)));
    const p = Math.min(1, Math.max(0, t - now));
    const pass = passes[now]!;
    const from = passes[Math.max(0, now - 1)]!;
    const cut = advance(p, isMiter);
    const travel = easeInOutCubic(p / 0.25);
    if (p < 0.25 && now > 0) tool.current.position.lerpVectors(from.to, pass.from, travel);
    else tool.current.position.lerpVectors(pass.from, pass.to, cut);
    if (!isMiter) tool.current.position.y += 0.05 * Math.sin(Math.PI * Math.min(1, p / 0.25));
    lift.current = isMiter ? 1 - Math.sin(Math.PI * Math.min(1, Math.max(0, (p - 0.25) / 0.75))) : 0;
    tool.current.rotation.y = pass.along === 'z' ? -Math.PI / 2 : 0;
    running.current = t > 0 && p > 0.1 && t < passes.length;
    sawing.current = t > 0 && t < passes.length && (isMiter ? p > 0.45 && p < 0.8 : cut > 0.01 && cut < 0.99);
    tool.current.visible = t > -0.1;
  });

  return (
    <>
      {boards.map((board, i) => (
        <group key={i} ref={(root) => void (roots.current[i] = root)}>
          {board.pieces.map(({ partId, geometry, edges, center }, k) => (
            <group key={k} ref={(group) => void (group ? pieces.current.set(`${i}:${k}`, group) : pieces.current.delete(`${i}:${k}`))}>
              <PieceMesh name={partId ? 'piece' : 'offcut'} partId={partId} geometry={geometry} material={partId ? board.wood : board.rest} />
              <lineSegments geometry={edges} raycast={() => null}>
                <lineBasicMaterial color={edge} transparent opacity={partId ? 0.45 : 0.25} depthWrite={false} />
              </lineSegments>
              {partId !== null && partId === highlight?.partId && (
                <>
                  <mesh geometry={geometry} raycast={() => null} renderOrder={5}>
                    <meshBasicMaterial color={accent} transparent opacity={0.4} depthTest={false} toneMapped={false} />
                  </mesh>
                  <group position={center}>
                    <Tag title={highlight.label} lines={[highlight.size]} />
                  </group>
                </>
              )}
            </group>
          ))}
          {board.kerfs.map(({ geometry, line }, k) => (
            <group key={k} ref={(group) => void (group ? kerfs.current.set(`${i}:${k}`, group) : kerfs.current.delete(`${i}:${k}`))}>
              <mesh geometry={geometry} material={board.wood} receiveShadow raycast={() => null} />
              <mesh name="cut-line" geometry={line} raycast={() => null}>
                <meshBasicMaterial color={accent} toneMapped={false} />
              </mesh>
            </group>
          ))}
          <group position={board.titleAt}>
            <Tag title={board.title} lines={[board.size]} quiet />
          </group>
          {i < settled && board.offcut && (
            <group position={board.offcut.at}>
              <Tag title="Offcut" lines={[board.offcut.size]} quiet />
            </group>
          )}
        </group>
      ))}
      {saw && passes.length > 0 && (
        <group ref={tool} name="saw">
          <ToolMesh id={saw.toolId} depthMm={isMiter ? thicknessMm(boards) : Math.min(60, thicknessMm(boards))} running={running} clock={clock} lift={lift} />
          <Sawdust clock={clock} sawing={sawing} />
        </group>
      )}
      {saw && firstPass && !sawn && (
        <Marking line={lineOf(firstPass, boards[firstPass.board]!)} marks={[markOf(firstPass, boards[firstPass.board]!, system)]} clock={clock} startS={startS - leadS} durationS={leadS} />
      )}
    </>
  );
}

/** Across the whole board, from the left or from the far end. A bar is marked where its blade comes down. */
function lineOf({ from, to, along }: Pass, { z, titleAt }: Board) {
  return from.distanceTo(to) > 0.001 ? { from, to } : along === 'z' ? { from: from.clone().setZ(z + titleAt.z - 0.02), to: to.clone().setZ(z) } : { from, to };
}

/** How far the line is from the edge of the board. */
function markOf(pass: Pass, board: Board, system: UnitSystem) {
  const mm = (pass.along === 'x' ? pass.from.z - board.z : pass.from.x - board.x) * 1000;
  return { at: pass.from.clone().lerp(pass.to, 0.5), label: formatLength(Number(mm.toFixed(1)), system) };
}

/** How much of a line is cut, `p` of the way through its act: the saw first comes to it. */
const advance = (p: number, chop: boolean) => (chop ? (p >= 0.62 ? 1 : 0) : Math.min(1, Math.max(0, (p - 0.25) / 0.75)));

const thicknessMm = (boards: Board[]) => Math.max(...boards.map(({ pieces }) => pieces[0]!.geometry.boundingBox!.max.y * 1000));

/** Offcuts turn to glass once they are off, so their material is ready to be seen through. */
function PieceMesh({ name, partId, geometry, material }: { name: string; partId: string | null; geometry: BufferGeometry; material: MeshStandardMaterial }) {
  const mesh = useRef<Mesh>(null);
  material.transparent = partId === null;
  return (
    <mesh
      ref={mesh}
      name={name}
      geometry={geometry}
      material={material}
      castShadow={partId !== null}
      receiveShadow
      userData={{ partId }}
      raycast={partId === null ? () => null : undefined}
    />
  );
}
