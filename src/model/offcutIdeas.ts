/** Small things to make out of what a cut plan leaves: each one fits, with its saw cuts, in one real offcut. */

import { cutSizeMm, kerfForSystem, planLinearCuts, planPanels, type CutPlan, type Rect } from './cutPlan';
import type { BattenStock, PanelStock, Store } from './storeCatalog';

type Piece = { lengthMm: number; widthMm: number };

type Recipe = {
  id: string;
  name: string;
  /** What to do once it is sawn. */
  how: string;
  pieces: Piece[];
  /** From a board as thick as this, or from a bar. */
  from: { minMm: number; maxMm: number } | 'bar';
};

export type OffcutIdea = Pick<Recipe, 'id' | 'name' | 'how' | 'pieces'> & {
  from:
    | {
        kind: 'sheet';
        stock: PanelStock;
        /** The sheet of that board, from 1, and how many there are. */
        number: number;
        of: number;
        offcut: Rect;
        /** Where each piece is sawn, on the board. */
        placements: Rect[];
      }
    | { kind: 'bar'; stock: BattenStock; number: number; of: number; offcutMm: number };
};

const MOST_IDEAS = 3;

/** In the order they are tried: first what uses the bars and the thin boards, where less fits. */
const RECIPES: Recipe[] = [
  { id: 'cable-organiser', name: 'Oak Cable Organiser', how: 'Saw five narrow slots across the top.', pieces: [{ lengthMm: 180, widthMm: 0 }], from: 'bar' },
  { id: 'coasters', name: 'Set of 4 Coasters', how: 'Round the corners, then oil them.', pieces: Array.from({ length: 4 }, () => ({ lengthMm: 90, widthMm: 90 })), from: { minMm: 4, maxMm: 10 } },
  { id: 'phone-stand', name: 'Phone Stand', how: 'Saw one slot across it, leaning by 15°.', pieces: [{ lengthMm: 140, widthMm: 85 }], from: { minMm: 11, maxMm: 30 } },
  { id: 'valet-tray', name: 'Valet Tray', how: 'Hollow the middle with a router.', pieces: [{ lengthMm: 220, widthMm: 140 }], from: { minMm: 11, maxMm: 30 } },
];

/** What is left of a board, once an earlier idea has taken its part. `whole` is the offcut of the plan it is in. */
type Left = { stock: PanelStock; number: number; of: number; whole: Rect; rest: Rect };

const area = ({ w, h }: Rect) => w * h;

/** Up to three things to make, that all fit together in the offcuts of a plan, sawn like the plan: in inches in the US. */
export function offcutIdeas({ panels, linear }: CutPlan, system: Store['system']): OffcutIdea[] {
  const kerfMm = kerfForSystem(system);
  let boards: Left[] = panels.flatMap(({ stock, sheets }) =>
    sheets.flatMap(({ offcuts }, i) => offcuts.map((offcut) => ({ stock, number: i + 1, of: sheets.length, whole: offcut, rest: offcut }))),
  );
  const ideas: OffcutIdea[] = [];
  for (const { from, ...drawn } of RECIPES) {
    if (ideas.length === MOST_IDEAS) break;
    const recipe = { ...drawn, pieces: drawn.pieces.map(({ lengthMm, widthMm }) => ({ lengthMm: cutSizeMm(lengthMm, system), widthMm: cutSizeMm(widthMm, system) })) };
    if (from === 'bar') {
      // The shortest that is long enough: a long one is worth keeping.
      const [found] = (linear?.bars ?? [])
        .map(({ offcutMm }, i) => ({ offcutMm, number: i + 1 }))
        .filter(({ offcutMm }) => planLinearCuts(recipe.pieces.map((piece) => ({ ...piece, partId: '', name: '' })), offcutMm, kerfMm).barsNeeded === 1)
        .sort((a, b) => a.offcutMm - b.offcutMm);
      if (found) ideas.push({ ...recipe, from: { kind: 'bar', stock: linear!.stock, of: linear!.bars.length, ...found } });
      continue;
    }
    const thick = boards.filter(({ stock }) => stock.actualMm >= from.minMm && stock.actualMm <= from.maxMm).sort((a, b) => area(a.rest) - area(b.rest));
    for (const board of thick) {
      const { stock, number, of, whole, rest } = board;
      const panelsOf = recipe.pieces.map((piece) => ({ ...piece, partId: recipe.id, name: recipe.name }));
      const { sheets, unplaced } = planPanels(panelsOf, { lengthMm: rest.w, widthMm: rest.h }, kerfMm);
      if (unplaced.length > 0 || sheets.length !== 1) continue;
      const onBoard = ({ x, y, w, h }: Rect): Rect => ({ x: rest.x + x, y: rest.y + y, w, h });
      ideas.push({ ...recipe, from: { kind: 'sheet', stock, number, of, offcut: whole, placements: sheets[0]!.placements.map(onBoard) } });
      boards = [...boards.filter((other) => other !== board), ...sheets[0]!.offcuts.map((offcut) => ({ ...board, rest: onBoard(offcut) }))];
      break;
    }
  }
  return ideas;
}
