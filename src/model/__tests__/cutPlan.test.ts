// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { parseManifest, type Manifest } from '../assemblySchema';
import { KERF_MM, planCuts, planLinearCuts, planPanels, type Placement, type Rect } from '../cutPlan';
import { formatLength, formatSize, STORES, type Store } from '../storeCatalog';

const nightstand = parseManifest(JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8')));
const builtIn = parseManifest(fallbackNightstand.manifest);
const LEGS = ['leg-fl', 'leg-fr', 'leg-bl', 'leg-br'];
const EPSILON = 1e-6;
const store = (id: Store['id']) => STORES.find((candidate) => candidate.id === id)!;

/** How far apart two rectangles are, along the axis that separates them; negative when they overlap. */
const gap = (a: Rect, b: Rect) => Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h));

describe('formatLength', () => {
  it('writes millimeters, without useless decimals', () => {
    expect(formatLength(420, 'metric')).toBe('420 mm');
    expect(formatLength(40.1, 'metric')).toBe('40.1 mm');
    expect(formatLength(1507.9999999, 'metric')).toBe('1508 mm');
  });

  it.each([
    [420, '16 9/16"'],
    [360, '14 3/16"'],
    [25.4, '1"'],
    [19.05, '3/4"'],
    [38.1, '1 1/2"'],
    [1219.2, '48"'],
    [3, '1/8"'],
    [25.3, '1"'],
    [0, '0"'],
  ])('writes %d mm as %s, to the nearest 1/16 inch', (millimeters, inches) => {
    expect(formatLength(millimeters, 'imperial')).toBe(inches);
  });

  it('writes a size with the unit where each system puts it', () => {
    expect(formatSize([420, 360], 'metric')).toBe('420 × 360 mm');
    expect(formatSize([420, 360], 'imperial')).toBe('16 9/16" × 14 3/16"');
  });
});

describe('the store catalog', () => {
  it('has the boards of the four countries', () => {
    expect(STORES.map(({ id }) => id)).toEqual(['FR', 'US', 'UK', 'DE']);
    const board = (id: Store['id']) => store(id).panels.map((panel) => [panel.lengthMm, panel.widthMm]);
    expect(board('FR')).toEqual(Array(4).fill([1220, 610]));
    expect(board('US')).toEqual(Array(4).fill([1219.2, 609.6]));
    expect(board('UK')).toEqual(Array(4).fill([1220, 607]));
    expect(board('DE')).toEqual(Array(4).fill([1200, 600]));
    for (const { panels } of STORES) expect(panels.map(({ modelMm }) => modelMm)).toEqual([24, 18, 15, 6]);
    expect(STORES.map(({ batten }) => [batten.sectionMm, batten.lengthMm])).toEqual([
      [40, 2000], [38.1, 1219.2], [44, 1800], [40, 2000],
    ]);
    expect(STORES.map(({ currency }) => currency)).toEqual(['€', '$', '£', '€']);
  });
});

describe.each(STORES)('panels of the nightstand on $id boards', (shop) => {
  describe.each([['ClassCAD bundle', nightstand], ['built-in model', builtIn]] as [string, Manifest][])('%s', (_, manifest) => {
    const { panels, unplaced } = planCuts(manifest, shop);
    const placed = panels.flatMap((plan) => plan.sheets.flatMap((sheet) => sheet.placements));

    it('places every panel once, at its real size', () => {
      expect(unplaced).toEqual([]);
      const wanted = manifest.parts.filter((part) => !LEGS.includes(part.id));
      expect(placed.map(({ partId }) => partId).sort()).toEqual(wanted.map(({ id }) => id).sort());
      const snap = (mm: number) => (shop.system === 'imperial' ? Math.round((mm / 25.4) * 16) * (25.4 / 16) : mm);
      for (const { partId, w, h } of placed) {
        const { x, y, z } = wanted.find(({ id }) => id === partId)!.dimensionsMm;
        const expected = [x, y, z].sort((a, b) => b - a).slice(0, 2).map(snap);
        const actual = [w, h].sort((a, b) => b - a);
        expect(actual[0]).toBeCloseTo(expected[0]!, 4);
        expect(actual[1]).toBeCloseTo(expected[1]!, 4);
      }
    });

    it('stays on the board, and leaves the width of the saw between two pieces', () => {
      for (const { stock, sheets } of panels) {
        for (const { placements } of sheets) {
          placements.forEach((a: Placement, i) => {
            expect(Math.min(a.x, a.y)).toBeGreaterThanOrEqual(0);
            expect(a.x + a.w).toBeLessThanOrEqual(stock.lengthMm + EPSILON);
            expect(a.y + a.h).toBeLessThanOrEqual(stock.widthMm + EPSILON);
            for (const b of placements.slice(i + 1)) expect(gap(a, b)).toBeGreaterThanOrEqual(KERF_MM - EPSILON);
          });
        }
      }
    });

    it('can really be sawn: no cut goes through a piece, and no offcut hides one', () => {
      for (const { sheets } of panels) {
        for (const { placements, cuts, offcuts } of sheets) {
          for (const piece of placements) {
            for (const cut of [...cuts, ...offcuts]) expect(gap(piece, cut)).toBeGreaterThanOrEqual(-EPSILON);
          }
        }
      }
    });

    it('buys two 18 mm boards, one 15 mm and one 6 mm', () => {
      expect(panels.map((plan) => [plan.thicknessMm, plan.sheetsNeeded])).toEqual([[18, 2], [15, 1], [6, 1]]);
      for (const plan of panels) {
        const used = plan.sheets.flatMap((sheet) => sheet.placements).reduce((sum, { w, h }) => sum + w * h, 0);
        const bought = plan.sheetsNeeded * plan.stock.lengthMm * plan.stock.widthMm;
        expect(plan.usagePct).toBeCloseTo((used / bought) * 100, 6);
      }
    });

    it('cuts the four legs in one bar', () => {
      const { linear } = planCuts(manifest, shop);
      expect(linear!.barsNeeded).toBe(1);
      expect(linear!.bars[0]!.pieces.map(({ partId }) => partId)).toEqual(LEGS);
    });
  });
});

describe('planPanels', () => {
  const stock = { ...store('FR').panels[0]!, lengthMm: 1000, widthMm: 500 };
  const piece = (partId: string, lengthMm: number, widthMm: number) => ({ partId, name: partId, lengthMm, widthMm });

  it('keeps the exact width of the saw: two halves of a board do not fit on it', () => {
    expect(planPanels([piece('a', 500, 500), piece('b', 500, 500)], stock).sheets).toHaveLength(2);
    expect(planPanels([piece('a', 500, 500), piece('b', 497, 500)], stock).sheets).toHaveLength(1);
    expect(planPanels([piece('a', 500, 500), piece('b', 497.1, 500)], stock).sheets).toHaveLength(2);
  });

  it('turns a piece when it only fits that way, and says what fits in no way', () => {
    const { sheets, unplaced } = planPanels([piece('tall', 400, 900), piece('huge', 1100, 20)], stock);
    expect(sheets[0]!.placements[0]).toMatchObject({ partId: 'tall', w: 900, h: 400 });
    expect(unplaced).toEqual(['huge']);
  });

  it('makes no cut and leaves no offcut when a piece is the whole board', () => {
    expect(planPanels([piece('all', 1000, 500)], stock).sheets).toEqual([
      { placements: [{ partId: 'all', name: 'all', x: 0, y: 0, w: 1000, h: 500 }], cuts: [], offcuts: [] },
    ]);
  });
});

describe('planLinearCuts', () => {
  const legs = LEGS.map((partId) => ({ partId, name: partId, lengthMm: 120 }));

  it('cuts 4 × 120 mm from a 2 m bar: 489 mm with the 3 cuts between them, 1508 mm left after the 4th', () => {
    const plan = planLinearCuts(legs, 2000);
    expect(plan.barsNeeded).toBe(1);
    const [bar] = plan.bars;
    expect(bar!.pieces.map(({ startMm }) => startMm)).toEqual([0, 123, 246, 369]);
    expect(bar!.cutsMm).toEqual([120, 243, 366, 489]);
    expect(bar!.usedMm).toBe(4 * 120 + 3 * 3);
    expect(bar!.offcutMm).toBe(1508);
  });

  it('leaves 727.2 mm of a 48" bar', () => {
    expect(planLinearCuts(legs, 1219.2).bars[0]!.offcutMm).toBeCloseTo(727.2, 9);
  });

  it('needs no last cut when the pieces fill the bar, and takes another bar when they do not fit', () => {
    expect(planLinearCuts(legs, 489).bars).toMatchObject([{ cutsMm: [120, 243, 366], usedMm: 489, offcutMm: 0 }]);
    // The blade takes the last 2 mm.
    expect(planLinearCuts(legs, 491).bars).toMatchObject([{ cutsMm: [120, 243, 366, 489], offcutMm: 0 }]);
    expect(planLinearCuts(legs, 488).bars.map((bar) => bar.pieces.length)).toEqual([3, 1]);
    expect(planLinearCuts([{ partId: 'long', name: 'long', lengthMm: 500 }], 488)).toMatchObject({ bars: [], unplaced: ['long'] });
  });
});

describe('planCuts with a model that is not the nightstand', () => {
  it('says which parts no board of the store can give', () => {
    const top = nightstand.parts.find(({ id }) => id === 'top-panel')!;
    const manifest = {
      ...nightstand,
      materials: { ...nightstand.materials, steel: { ...nightstand.materials['oak-solid']!, name: 'Steel' } },
      parts: [
        { ...top, id: 'thick', dimensionsMm: { x: 400, y: 40, z: 300 } },
        { ...top, id: 'bracket', materialId: 'steel' },
        { ...top, id: 'beam', materialId: 'oak-solid', dimensionsMm: { x: 90, y: 90, z: 400 } },
      ],
    };
    const plan = planCuts(manifest, store('FR'));
    expect(plan.panels).toEqual([]);
    expect(plan.linear).toBeNull();
    expect(plan.unplaced.map(({ id }) => id)).toEqual(['thick', 'bracket', 'beam']);
  });
});
