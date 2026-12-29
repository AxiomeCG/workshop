/** How to saw the parts of a model out of the boards and bars of a store. */

import type { Manifest, Part } from './assemblySchema';
import type { BattenStock, PanelStock, Store } from './storeCatalog';

/** What the blade turns into dust. */
export const KERF_MM = 3;

/** On a board: `x` along its length, `y` across it. */
export type Rect = { x: number; y: number; w: number; h: number };
export type Placement = Rect & { partId: string; name: string };
export type SheetPlan = {
  placements: Placement[];
  /** What each cut takes away, in an order that can be sawn: every cut goes from edge to edge of what is left. */
  cuts: Rect[];
  offcuts: Rect[];
};

export type Panel = { partId: string; name: string; lengthMm: number; widthMm: number };
export type PanelPlan = {
  materialId: string;
  thicknessMm: number;
  stock: PanelStock;
  sheets: SheetPlan[];
  sheetsNeeded: number;
  usagePct: number;
};

export type Bar = { partId: string; name: string; lengthMm: number };
export type BarPlan = {
  pieces: (Bar & { startMm: number })[];
  /** Where the blade enters, once per cut. */
  cutsMm: number[];
  /** From the end of the bar to the end of the last piece: the pieces and the cuts between them. */
  usedMm: number;
  offcutMm: number;
};
export type LinearPlan = { stock: BattenStock; bars: BarPlan[]; barsNeeded: number };

export type CutPlan = { panels: PanelPlan[]; linear: LinearPlan | null; unplaced: Part[] };

/** The board a part is sawn from. */
export const boardOf = ({ panels }: CutPlan, partId: string): PanelStock | undefined =>
  panels.find(({ sheets }) => sheets.some(({ placements }) => placements.some((one) => one.partId === partId)))?.stock;

/** Share of the boards that ends up in the piece of furniture. */
export function usagePct(sheets: SheetPlan[], stock: Pick<PanelStock, 'lengthMm' | 'widthMm'>): number {
  const used = sheets.flatMap((sheet) => sheet.placements).reduce((sum, { w, h }) => sum + w * h, 0);
  return (used / (sheets.length * stock.lengthMm * stock.widthMm)) * 100;
}

/** Below this, lengths are the same: they come from CAD files and inches. */
const EPSILON = 1e-6;

type Strategy = {
  order: (a: Panel, b: Panel) => number;
  /** The smaller, the better the piece fits in what is left of a board. */
  waste: (free: Rect, w: number, h: number) => number;
  /** Which of the two cuts around a piece comes first, and so which offcut stays whole. */
  acrossFirst: (free: Rect, w: number, h: number) => boolean;
};

const area = (panel: Panel) => panel.lengthMm * panel.widthMm;
const ORDERS: Strategy['order'][] = [
  (a, b) => area(b) - area(a),
  (a, b) => b.widthMm - a.widthMm || b.lengthMm - a.lengthMm,
  (a, b) => b.lengthMm - a.lengthMm || b.widthMm - a.widthMm,
];
const WASTES: Strategy['waste'][] = [
  (free, w, h) => Math.min(free.w - w, free.h - h),
  (free, w, h) => free.w * free.h - w * h,
];
const SPLITS: Strategy['acrossFirst'][] = [
  () => true,
  () => false,
  (free, w, h) => free.w - w > free.h - h,
];
const STRATEGIES: Strategy[] = ORDERS.flatMap((order) =>
  WASTES.flatMap((waste) => SPLITS.map((acrossFirst) => ({ order, waste, acrossFirst }))),
);

/** Cuts `w × h` out of `free` with a blade of width `kerfMm`. */
function saw(free: Rect, w: number, h: number, acrossFirst: boolean, kerfMm = KERF_MM): { cuts: Rect[]; left: Rect[] } {
  const cuts: Rect[] = [];
  const left: Rect[] = [];
  /** `length` is how much of the free area the cut goes through. */
  const across = (length: number) => {
    const rest = free.w - w;
    if (rest <= EPSILON) return;
    cuts.push({ x: free.x + w, y: free.y, w: Math.min(kerfMm, rest), h: length });
    if (rest - kerfMm > EPSILON) left.push({ x: free.x + w + kerfMm, y: free.y, w: rest - kerfMm, h: length });
  };
  const along = (length: number) => {
    const rest = free.h - h;
    if (rest <= EPSILON) return;
    cuts.push({ x: free.x, y: free.y + h, w: length, h: Math.min(kerfMm, rest) });
    if (rest - kerfMm > EPSILON) left.push({ x: free.x, y: free.y + h + kerfMm, w: length, h: rest - kerfMm });
  };
  if (acrossFirst) {
    across(free.h);
    along(w);
  } else {
    along(free.w);
    across(h);
  }
  return { cuts, left };
}

function pack(
  panels: Panel[],
  stock: Pick<PanelStock, 'lengthMm' | 'widthMm'>,
  { order, waste, acrossFirst }: Strategy,
  kerfMm = KERF_MM,
) {
  const sheets: SheetPlan[] = [];
  let turned = 0;
  for (const { partId, name, lengthMm, widthMm } of [...panels].sort(order)) {
    let best: { sheet: SheetPlan; free: Rect; w: number; h: number; score: number } | null = null;
    const look = (sheet: SheetPlan) => {
      for (const free of sheet.offcuts) {
        for (const [w, h] of [[lengthMm, widthMm], [widthMm, lengthMm]] as const) {
          if (w > free.w + EPSILON || h > free.h + EPSILON) continue;
          const score = waste(free, w, h);
          if (!best || score < best.score - EPSILON) best = { sheet, free, w, h, score };
        }
      }
      return best;
    };
    for (const sheet of sheets) look(sheet);
    if (!best) {
      const sheet: SheetPlan = {
        placements: [], cuts: [], offcuts: [{ x: 0, y: 0, w: stock.lengthMm, h: stock.widthMm }],
      };
      sheets.push(sheet);
      best = look(sheet)!;
    }
    const { sheet, free, w, h } = best as NonNullable<typeof best>;
    const { cuts, left } = saw(free, w, h, acrossFirst(free, w, h), kerfMm);
    sheet.placements.push({ partId, name, x: free.x, y: free.y, w, h });
    sheet.cuts.push(...cuts);
    sheet.offcuts = [...sheet.offcuts.filter((other) => other !== free), ...left];
    if (w < h) turned++;
  }
  return { sheets, turned };
}

const largestOffcut = (sheets: SheetPlan[]) =>
  Math.max(0, ...sheets.flatMap((sheet) => sheet.offcuts.map(({ w, h }) => w * h)));

/**
 * Guillotine packing: a panel saw only makes cuts from edge to edge. It tries a few ways to do it, and keeps the one
 * with the fewest boards, then the fewest pieces across the grain, then the largest offcut to keep.
 */
export function planPanels(panels: Panel[], stock: Pick<PanelStock, 'lengthMm' | 'widthMm'>, kerfMm = KERF_MM) {
  const longest = Math.max(stock.lengthMm, stock.widthMm) + EPSILON;
  const shortest = Math.min(stock.lengthMm, stock.widthMm) + EPSILON;
  const fits = (panel: Panel) =>
    Math.max(panel.lengthMm, panel.widthMm) <= longest && Math.min(panel.lengthMm, panel.widthMm) <= shortest;
  const fitting = panels.filter(fits);
  const [best] = STRATEGIES.map((strategy) => pack(fitting, stock, strategy, kerfMm)).sort(
    (a, b) =>
      a.sheets.length - b.sheets.length || a.turned - b.turned || largestOffcut(b.sheets) - largestOffcut(a.sheets),
  );
  return { sheets: best!.sheets, unplaced: panels.filter((panel) => !fits(panel)).map(({ partId }) => partId) };
}

/** Bars end to end, the longest first, each in the first bar with enough room. */
export function planLinearCuts(pieces: Bar[], stockLengthMm: number, kerfMm = KERF_MM) {
  const bars: BarPlan[] = [];
  const unplaced: string[] = [];
  for (const piece of [...pieces].sort((a, b) => b.lengthMm - a.lengthMm)) {
    if (piece.lengthMm > stockLengthMm + EPSILON) {
      unplaced.push(piece.partId);
      continue;
    }
    let bar = bars.find(({ offcutMm }) => piece.lengthMm <= offcutMm + EPSILON);
    if (!bar) {
      bar = { pieces: [], cutsMm: [], usedMm: 0, offcutMm: stockLengthMm };
      bars.push(bar);
    }
    const startMm = stockLengthMm - bar.offcutMm;
    const endMm = startMm + piece.lengthMm;
    bar.pieces.push({ ...piece, startMm });
    bar.usedMm = endMm;
    if (stockLengthMm - endMm > EPSILON) bar.cutsMm.push(endMm);
    bar.offcutMm = Math.max(0, stockLengthMm - endMm - kerfMm);
  }
  return { bars, barsNeeded: bars.length, unplaced };
}

/** The three sides of a part, largest first. */
export const sidesMm = ({ dimensionsMm: { x, y, z } }: Part) =>
  [x, y, z].sort((a, b) => b - a) as [number, number, number];

/** A bar is about as thick as it is wide; a panel is not. */
const isBar = ([, width, thickness]: [number, number, number]) => width < thickness * 1.5;
/** A splayed/tapered leg fills less than 72% of its axis-aligned bounding box, so its AABB can slightly exceed the blank. */
const LEAN_MM = 2.5;
const TAPERED_FILL_RATIO = 0.72;
const THICKNESS_TOLERANCE_MM = 1;
const SIXTEENTH_MM = 25.4 / 16;
/** On imperial cut sheets, dimensions are marked to 1/16" and the blade kerf is 1/8"; pack with those exact marks so cuts never exceed stock. */
export const cutSizeMm = (mm: number, system: Store['system']) =>
  system === 'imperial' ? Math.round(mm / SIXTEENTH_MM) * SIXTEENTH_MM : mm;
export const kerfForSystem = (system: Store['system']) => (system === 'imperial' ? SIXTEENTH_MM * 2 : KERF_MM);

const fitsBattenSection = (part: Part, sides: [number, number, number], sectionMm: number) => {
  if (sides[1] <= sectionMm + EPSILON) return true;
  if (sides[1] > sectionMm + LEAN_MM) return false;
  const bboxCm3 = (sides[0] * sides[1] * sides[2]) / 1000;
  return bboxCm3 > 0 && part.volumeCm3 / bboxCm3 < TAPERED_FILL_RATIO;
};

export function planCuts(manifest: Manifest, store: Store): CutPlan {
  const kerfMm = kerfForSystem(store.system);
  const groups = new Map<string, { materialId: string; stock: PanelStock; parts: Part[] }>();
  const bars: Part[] = [];
  const unplaced = new Set<string>();
  for (const part of manifest.parts) {
    const sides = sidesMm(part);
    const material = manifest.materials[part.materialId]!.name;
    if (isBar(sides)) {
      if (/oak/i.test(material) && fitsBattenSection(part, sides, store.batten.sectionMm)) bars.push(part);
      else unplaced.add(part.id);
      continue;
    }
    const stock = store.panels.find(({ modelMm }) => Math.abs(modelMm - sides[2]) <= THICKNESS_TOLERANCE_MM);
    if (!stock || !/ply/i.test(material)) {
      unplaced.add(part.id);
      continue;
    }
    const key = `${part.materialId}:${stock.short}`;
    const group = groups.get(key);
    if (group) group.parts.push(part);
    else groups.set(key, { materialId: part.materialId, stock, parts: [part] });
  }

  const panels: PanelPlan[] = [];
  for (const { materialId, stock, parts } of groups.values()) {
    const plan = planPanels(
      parts.map((part) => {
        const [lengthMm, widthMm] = sidesMm(part);
        return {
          partId: part.id,
          name: part.name,
          lengthMm: cutSizeMm(lengthMm, store.system),
          widthMm: cutSizeMm(widthMm, store.system),
        };
      }),
      stock,
      kerfMm,
    );
    plan.unplaced.forEach((id) => unplaced.add(id));
    if (plan.sheets.length === 0) continue;
    panels.push({
      materialId,
      thicknessMm: stock.modelMm,
      stock,
      sheets: plan.sheets,
      sheetsNeeded: plan.sheets.length,
      usagePct: usagePct(plan.sheets, stock),
    });
  }
  panels.sort((a, b) => b.thicknessMm - a.thicknessMm);

  const { bars: cutBars, barsNeeded, unplaced: tooLong } = planLinearCuts(
    bars.map((part) => ({ partId: part.id, name: part.name, lengthMm: cutSizeMm(sidesMm(part)[0], store.system) })),
    store.batten.lengthMm,
    kerfMm,
  );
  tooLong.forEach((id) => unplaced.add(id));

  return {
    panels,
    linear: cutBars.length > 0 ? { stock: store.batten, bars: cutBars, barsNeeded } : null,
    unplaced: manifest.parts.filter((part) => unplaced.has(part.id)),
  };
}
