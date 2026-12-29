/** One board less: pieces that alone make you buy a thin board may fit on what is left of a thicker one. */

import type { Manifest, Part, Vec3 } from './assemblySchema';
import { planCuts, type CutPlan } from './cutPlan';
import type { PanelStock, Store } from './storeCatalog';

export type Savings = {
  savedSheets: number;
  /** In the currency of the store. */
  savedCost: number;
  /** The pieces that change board, from the one no longer bought to the one that is bought anyway. */
  parts: Part[];
  from: PanelStock;
  to: PanelStock;
  /** What goes between these pieces, and is cut shorter so that the outside stays as it is: one line for each side. */
  shorter: { part: Part; fromMm: number; toMm: number }[];
  /** The model with these pieces in the thicker material and those between them shorter, and its cut plan. */
  manifest: Manifest;
  plan: CutPlan;
};

/** Above this, a piece no longer fits where it goes: a 6 mm back would not enter its groove. */
const MAX_THICKER_MM = 4;

/** Boards and bars, bought whole. */
export const boardsCost = ({ panels, linear }: CutPlan): number =>
  panels.reduce((sum, { stock, sheetsNeeded }) => sum + stock.estPrice * sheetsNeeded, 0) +
  (linear ? linear.stock.estPrice * linear.barsNeeded : 0);

const sheetsOf = ({ panels }: CutPlan): number => panels.reduce((sum, { sheetsNeeded }) => sum + sheetsNeeded, 0);

/** The best saving there is, or null. Every group of pieces is tried on the next thicker board, if no more of those are needed. */
export function findSavings(manifest: Manifest, store: Store, plan: CutPlan): Savings | null {
  const found: Savings[] = [];
  // `panels` goes from the thickest to the thinnest.
  plan.panels.forEach((panel, i) => {
    const target = plan.panels.slice(0, i).findLast(({ thicknessMm }) => thicknessMm > panel.thicknessMm);
    if (!target || target.thicknessMm - panel.thicknessMm > MAX_THICKER_MM) return;
    const ids = new Set(panel.sheets.flatMap(({ placements }) => placements.map(({ partId }) => partId)));
    const parts = inThicker(manifest.parts, ids, target.materialId, target.thicknessMm);
    if (!parts) return;
    const moved: Manifest = { ...manifest, parts };
    const next = planCuts(moved, store);
    const after = next.panels.find(({ stock, materialId }) => stock === target.stock && materialId === target.materialId);
    if (!after || after.sheetsNeeded > target.sheetsNeeded || next.unplaced.length > plan.unplaced.length) return;
    found.push({
      savedSheets: sheetsOf(plan) - sheetsOf(next),
      savedCost: boardsCost(plan) - boardsCost(next),
      parts: manifest.parts.filter(({ id }) => ids.has(id)),
      shorter: manifest.parts.flatMap((part, k) =>
        AXES.map((axis) => ({ part, fromMm: part.dimensionsMm[axis], toMm: parts[k]!.dimensionsMm[axis] }))
          .filter(({ fromMm, toMm }) => fromMm - toMm > TOUCH_MM)
          .sort((a, b) => b.fromMm - a.fromMm),
      ),
      from: panel.stock,
      to: target.stock,
      manifest: moved,
      plan: next,
    });
  });
  return found.sort((a, b) => b.savedCost - a.savedCost)[0] ?? null;
}

const AXES = ['x', 'y', 'z'] as const;
/** Two faces closer than this are in contact: sizes come rounded from the CAD. */
const TOUCH_MM = 0.2;

type Range = { from: number; to: number };
const rangeOf = (part: Part, axis: number): Range => {
  const [middle, half] = [part.assembledCenterM[axis]! * 1000, part.dimensionsMm[AXES[axis]!] / 2];
  return { from: middle - half, to: middle + half };
};
const overlap = (a: Range, b: Range) => Math.min(a.to, b.to) - Math.max(a.from, b.from) > TOUCH_MM;
/** The axis along which a panel is thin. */
const thinAxis = ({ dimensionsMm }: Part): number =>
  AXES.reduce((best, axis, i) => (dimensionsMm[axis] < dimensionsMm[AXES[best]!] ? i : best), 0);

/**
 * The parts with some of them in a thicker material. The outside of their group stays where it is: each one grows to
 * the middle of the group, and what touches it on that side is cut shorter by as much. Null when a piece in the way is
 * a panel laid flat against it: that one would have to get thinner.
 */
function inThicker(parts: Part[], ids: ReadonlySet<string>, materialId: string, thicknessMm: number): Part[] | null {
  /** The new ends of every part, along each axis. */
  const ends = new Map(parts.map((part) => [part, AXES.map((_, axis) => rangeOf(part, axis))]));
  for (const thick of parts) {
    if (!ids.has(thick.id)) continue;
    const axis = thinAxis(thick);
    const more = thicknessMm - thick.dimensionsMm[AXES[axis]!];
    const own = rangeOf(thick, axis);
    const group = parts.filter((part) => part.group === thick.group).map((part) => rangeOf(part, axis));
    const inwards = Math.min(...group.map(({ from }) => from)) + Math.max(...group.map(({ to }) => to)) - own.from - own.to;
    // One in the very middle grows on both sides.
    const [before, after] = Math.abs(inwards) <= TOUCH_MM ? [more / 2, more / 2] : inwards > 0 ? [0, more] : [more, 0];
    const grown = ends.get(thick)![axis]!;
    grown.from -= before;
    grown.to += after;
    for (const other of parts) {
      if (other === thick || !AXES.every((_, i) => i === axis || overlap(rangeOf(other, i), rangeOf(thick, i)))) continue;
      const touched = rangeOf(other, axis);
      const [atStart, atEnd] = [after > 0 && Math.abs(touched.from - own.to) <= TOUCH_MM, before > 0 && Math.abs(touched.to - own.from) <= TOUCH_MM];
      if (!atStart && !atEnd) continue;
      if (thinAxis(other) === axis) return null;
      const cut = ends.get(other)![axis]!;
      if (atStart) cut.from += after;
      if (atEnd) cut.to -= before;
    }
  }
  return parts.map((part) => {
    const now = ends.get(part)!;
    const changed = now.map(({ from, to }, axis) => from !== rangeOf(part, axis).from || to !== rangeOf(part, axis).to);
    if (!changed.some(Boolean)) return part;
    const size = (axis: 0 | 1 | 2) => (changed[axis] ? round(now[axis]!.to - now[axis]!.from) : part.dimensionsMm[AXES[axis]]);
    return {
      ...part,
      materialId: ids.has(part.id) ? materialId : part.materialId,
      dimensionsMm: { x: size(0), y: size(1), z: size(2) },
      assembledCenterM: part.assembledCenterM.map((at, axis) => (changed[axis] ? (now[axis]!.from + now[axis]!.to) / 2000 : at)) as Vec3,
    };
  });
}

/** Without the last digits that sums of meters and millimeters leave. */
const round = (mm: number) => Number(mm.toFixed(6));
