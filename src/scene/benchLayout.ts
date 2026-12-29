/** Where the boards and the bars of the store lie on the bench, in meters, and where each piece is once it is sawn. */

import { Box3, Matrix4, Quaternion, Vector3 } from 'three';
import type { Manifest, Part, TimelineStage } from '../model/assemblySchema';
import { sideAxes } from '../model/buildTimeline';
import type { BarPlan, CutPlan, PanelPlan, Rect, SheetPlan } from '../model/cutPlan';
import { laidOnBed } from '../model/laserPanel';
import type { BattenStock } from '../model/storeCatalog';

const MM = 0.001;
/** The bench is a slab: what cuts through a board ends in it, not under the floor. */
export const BENCH_TOP_M = 0.03;
const GAP_M = 0.13;
/** Room for the saw behind a bar, and for its table in front. */
const BAR_GAP_M = 0.27;
const BAR_FRONT_M = 0.12;
const EDGE_M = 0.08;

export type BenchSheet = { panel: PanelPlan; sheet: SheetPlan; number: number; x: number; z: number; w: number; d: number; t: number };
export type BenchBar = { bar: BarPlan; stock: BattenStock; materialId: string; number: number; x: number; z: number; w: number; d: number; t: number };
export type BenchLayout = { sheets: BenchSheet[]; bars: BenchBar[]; width: number; depth: number };

/** Boards two by two, the bars in front of them. `x` and `z` are the corner of a board; its length goes along +X. */
export function layoutBench(manifest: Manifest, { panels, linear }: CutPlan): BenchLayout {
  const boards = panels.flatMap((panel) => panel.sheets.map((sheet, i) => ({ panel, sheet, number: i + 1 })));
  const columns = boards.length > 1 ? 2 : 1;
  const columnW = Math.max(0, ...panels.map(({ stock }) => stock.lengthMm)) * MM;
  const rowD = Math.max(0, ...panels.map(({ stock }) => stock.widthMm)) * MM;
  const rows = Math.ceil(boards.length / columns);
  const barW = linear ? linear.stock.lengthMm * MM : 0;
  const barD = linear ? linear.stock.sectionMm * MM : 0;
  const width = Math.max(boards.length > 0 ? columns * columnW + (columns - 1) * GAP_M : 0, barW);
  const boardsD = rows > 0 ? rows * rowD + (rows - 1) * GAP_M : 0;
  const barsD = linear ? linear.bars.length * (barD + BAR_GAP_M) + BAR_FRONT_M : 0;
  const depth = boardsD + barsD;
  const sheets = boards.map((board, i): BenchSheet => {
    const { stock } = board.panel;
    return {
      ...board,
      x: -width / 2 + (i % columns) * (columnW + GAP_M),
      z: -depth / 2 + Math.floor(i / columns) * (rowD + GAP_M),
      w: stock.lengthMm * MM,
      d: stock.widthMm * MM,
      t: stock.actualMm * MM,
    };
  });
  const bars = (linear?.bars ?? []).map((bar, i): BenchBar => ({
    bar,
    stock: linear!.stock,
    materialId: manifest.parts.find(({ id }) => id === bar.pieces[0]!.partId)!.materialId,
    number: i + 1,
    x: -width / 2,
    z: -depth / 2 + boardsD + BAR_GAP_M + i * (barD + BAR_GAP_M),
    w: barW,
    d: barD,
    t: barD,
  }));
  return { sheets, bars, width: width + 2 * EDGE_M, depth: depth + 2 * EDGE_M };
}

export const benchBounds = ({ width, depth }: BenchLayout): Box3 =>
  new Box3(new Vector3(-width / 2, 0, -depth / 2), new Vector3(width / 2, 0.12, depth / 2));

/** Each cut as the saw runs it, in the frame of the board: from one end to the other of the middle of the kerf. */
export const sawLine = (cut: Rect): { from: [number, number]; to: [number, number]; along: 'x' | 'z' } =>
  cut.h > cut.w
    ? { from: [(cut.x + cut.w / 2) * MM, cut.y * MM], to: [(cut.x + cut.w / 2) * MM, (cut.y + cut.h) * MM], along: 'z' }
    : { from: [cut.x * MM, (cut.y + cut.h / 2) * MM], to: [(cut.x + cut.w) * MM, (cut.y + cut.h / 2) * MM], along: 'x' };

/** What earlier stages have sawn already, and what this one saws. */
export function sawnAt(timeline: TimelineStage[], index: number, target: 'sheets' | 'bars'): boolean {
  return timeline.slice(0, index).some(({ operations }) => operations.some((one) => one.kind === 'saw-cut' && one.target === target));
}

export type PiecePose = { center: Vector3; turn: Quaternion };

/** Turns a part so that its length lies along X or along Z, flat on its largest face. */
function laidFlat(part: Part, lengthAlong: 'x' | 'z'): Quaternion {
  const { thin, middle, long } = sideAxes(part);
  const columns = [new Vector3(), new Vector3(), new Vector3()] as [Vector3, Vector3, Vector3];
  columns[long]!.set(lengthAlong === 'x' ? 1 : 0, 0, lengthAlong === 'x' ? 0 : 1);
  columns[middle]!.set(lengthAlong === 'x' ? 0 : 1, 0, lengthAlong === 'x' ? 1 : 0);
  columns[thin]!.set(0, 1, 0);
  const basis = new Matrix4().makeBasis(...columns);
  if (basis.determinant() < 0) basis.makeBasis(...(columns.map((column, i) => (i === middle ? column.negate() : column)) as typeof columns));
  return new Quaternion().setFromRotationMatrix(basis);
}

/** The bench stands left of the piece of furniture once the assembly begins. */
const BESIDE = new Vector3(-0.75, 0, 0.35);

/** The bed of the laser stands there too, nearer: what it cuts is smaller. */
const BED_BESIDE = new Vector3(-0.42, 0, 0.12);

/** Where each panel lies on the bed of the laser. */
export function laserOrigins({ parts, laserSpec }: Manifest): Map<string, PiecePose> {
  const { bedMm: [width, depth], thicknessMm, paths } = laserSpec!;
  return new Map(paths.map((layout) => {
    const { partId, xMm, yMm, wMm, hMm } = layout;
    const center = new Vector3(xMm + wMm / 2 - width / 2, thicknessMm / 2, yMm + hMm / 2 - depth / 2).multiplyScalar(MM).add(BED_BESIDE);
    return [partId, { center, turn: laidOnBed(parts.find(({ id }) => id === partId)!, layout) }];
  }));
}

/** Where each part comes from when it is assembled: its place on the bench. */
export function pieceOrigins(manifest: Manifest, layout: BenchLayout): Map<string, PiecePose> {
  const parts = new Map(manifest.parts.map((part) => [part.id, part]));
  const origins = new Map<string, PiecePose>();
  for (const { sheet, x, z, t } of layout.sheets) {
    for (const { partId, x: px, y: py, w, h } of sheet.placements) {
      const center = new Vector3(x + (px + w / 2) * MM, BENCH_TOP_M + t / 2, z + (py + h / 2) * MM).add(BESIDE);
      origins.set(partId, { center, turn: laidFlat(parts.get(partId)!, w >= h ? 'x' : 'z') });
    }
  }
  for (const { bar, x, z, d, t } of layout.bars) {
    for (const { partId, startMm, lengthMm } of bar.pieces) {
      const center = new Vector3(x + (startMm + lengthMm / 2) * MM, BENCH_TOP_M + t / 2, z + d / 2).add(BESIDE);
      origins.set(partId, { center, turn: laidFlat(parts.get(partId)!, 'x') });
    }
  }
  return origins;
}
