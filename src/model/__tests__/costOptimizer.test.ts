// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { parseManifest, type Manifest } from '../assemblySchema';
import { boardsCost, findSavings } from '../costOptimizer';
import { KERF_MM, planCuts, type Rect } from '../cutPlan';
import { STORES, type Store } from '../storeCatalog';

const nightstand = parseManifest(JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8')));
const builtIn = parseManifest(structuredClone(fallbackNightstand.manifest));
const store = (id: Store['id']) => STORES.find((candidate) => candidate.id === id)!;
const DRAWER_BOX = ['drawer-back', 'drawer-left', 'drawer-right'];
const gap = (a: Rect, b: Rect) => Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h));

/** The price of the 15 mm board of each store, which is not bought any more. */
const SAVED: Record<Store['id'], number> = { FR: 50, US: 40, UK: 32, DE: 34 };

describe.each(STORES)('the nightstand from a store in $country', (shop) => {
  // In the bundle the drawer bottom stops at the back, which gets thicker too; in the built-in model it lies under it.
  describe.each([['ClassCAD bundle', nightstand, 292], ['built-in model', builtIn, 295]] as [string, Manifest, number][])('%s', (_, manifest, bottomMm) => {
    const before = planCuts(manifest, shop);
    const savings = findSavings(manifest, shop, before)!;

    it('saves the whole 15 mm board, at the price of the store', () => {
      expect(savings).toMatchObject({ savedSheets: 1, savedCost: SAVED[shop.id] });
      expect(savings.parts.map(({ id }) => id).sort()).toEqual(DRAWER_BOX);
      expect([savings.from.modelMm, savings.to.modelMm]).toEqual([15, 18]);
      expect(boardsCost(before) - boardsCost(savings.plan)).toBe(savings.savedCost);
    });

    it('buys no other board for it, and still cuts every piece', () => {
      expect(savings.plan.panels.map(({ thicknessMm, sheetsNeeded }) => [thicknessMm, sheetsNeeded])).toEqual([[18, 2], [6, 1]]);
      expect(savings.plan.unplaced).toEqual([]);
      const ids = (plan: typeof before) => plan.panels.flatMap(({ sheets }) => sheets.flatMap(({ placements }) => placements.map(({ partId }) => partId))).sort();
      expect(ids(savings.plan)).toEqual(ids(before));
      expect(savings.plan.linear).toEqual(before.linear);
    });

    it('lays no piece over another, over a cut or off the board', () => {
      for (const { stock, sheets } of savings.plan.panels) {
        for (const { placements, cuts } of sheets) {
          placements.forEach((a, i) => {
            expect(Math.min(a.x, a.y)).toBeGreaterThanOrEqual(0);
            expect(a.x + a.w).toBeLessThanOrEqual(stock.lengthMm + 1e-6);
            expect(a.y + a.h).toBeLessThanOrEqual(stock.widthMm + 1e-6);
            for (const b of placements.slice(i + 1)) expect(gap(a, b)).toBeGreaterThanOrEqual(KERF_MM - 1e-6);
            for (const cut of cuts) expect(gap(a, cut)).toBeGreaterThanOrEqual(-1e-6);
          });
        }
      }
    });

    it('keeps the drawer as wide and as deep as before: what goes between the thicker pieces is shorter', () => {
      const size = (id: string) => savings.manifest.parts.find((part) => part.id === id)!.dimensionsMm;
      expect(size('drawer-left').x + size('drawer-back').x + size('drawer-right').x).toBeCloseTo(359, 6);
      expect(size('drawer-left').x + size('drawer-bottom').x + size('drawer-right').x).toBeCloseTo(359, 6);
      expect(size('drawer-back')).toEqual({ x: 323, y: 120, z: 18 });
      expect(size('drawer-bottom')).toEqual({ x: 323, y: 6, z: bottomMm });
      expect(size('drawer-left')).toEqual({ x: 18, y: 130, z: 310 });
    });

    it('leaves no piece in another one, and no gap: they still touch where they did', () => {
      const range = (id: string, axis: 'x' | 'y' | 'z') => {
        const part = savings.manifest.parts.find((one) => one.id === id)!;
        const middle = part.assembledCenterM[{ x: 0, y: 1, z: 2 }[axis]]! * 1000;
        return [middle - part.dimensionsMm[axis] / 2, middle + part.dimensionsMm[axis] / 2] as const;
      };
      for (const id of ['drawer-back', 'drawer-bottom']) {
        expect(range(id, 'x')[0]).toBeCloseTo(range('drawer-left', 'x')[1], 6);
        expect(range(id, 'x')[1]).toBeCloseTo(range('drawer-right', 'x')[0], 6);
      }
      const [bottom, back] = [range('drawer-bottom', 'y'), range('drawer-back', 'y')];
      if (bottom[1] > back[0] + 0.1) expect(range('drawer-bottom', 'z')[0]).toBeCloseTo(range('drawer-back', 'z')[1], 6);
      // The outside does not move.
      expect([range('drawer-left', 'x')[0], range('drawer-right', 'x')[1]].map((mm) => Number(mm.toFixed(3)))).toEqual([-179.5, 179.5]);
      expect(range('drawer-back', 'z')[0]).toBeCloseTo(range('drawer-left', 'z')[0], 6);
    });

    it('cuts them at that size, and says which ones changed', () => {
      const placed = savings.plan.panels.flatMap(({ sheets }) => sheets.flatMap(({ placements }) => placements));
      const cut = (id: string) => {
        const { w, h } = placed.find(({ partId }) => partId === id)!;
        return [Math.max(w, h), Math.min(w, h)];
      };
      const marked = (mm: number) => (shop.system === 'imperial' ? (Math.round((mm / 25.4) * 16) / 16) * 25.4 : mm);
      expect(cut('drawer-back').map((mm) => Number(mm.toFixed(3)))).toEqual([323, 120].map((mm) => Number(marked(mm).toFixed(3))));
      expect(cut('drawer-bottom').map((mm) => Number(mm.toFixed(3)))).toEqual([323, bottomMm].map((mm) => Number(marked(mm).toFixed(3))));
      expect(savings.shorter.map(({ part, fromMm, toMm }) => [part.id, fromMm, toMm]).sort()).toEqual([
        ['drawer-back', 329, 323], ...(bottomMm === 292 ? [['drawer-bottom', 295, 292]] : []), ['drawer-bottom', 329, 323],
      ]);
    });

    it('finds nothing more to save after that', () => {
      expect(findSavings(savings.manifest, shop, savings.plan)).toBeNull();
    });
  });
});

describe('no saving', () => {
  const FR = store('FR');
  const find = (manifest: Manifest) => findSavings(manifest, FR, planCuts(manifest, FR));

  it('when the pieces need one more board of the thicker kind', () => {
    // Two boards of 18 mm that are full.
    const parts = nightstand.parts.map((part) => (part.materialId === 'birch-ply-18' ? { ...part, dimensionsMm: { x: 1150, y: 18, z: 280 } } : part));
    expect(find({ ...nightstand, parts: parts.filter(({ id }) => !['drawer-front', 'mid-shelf'].includes(id)) })).toBeNull();
  });

  it('when there is no thicker board in the plan', () => {
    expect(find({ ...nightstand, parts: nightstand.parts.filter(({ materialId }) => materialId !== 'birch-ply-18') })).toBeNull();
  });

  it('for a thin back: 6 mm does not become 15 or 18 mm', () => {
    expect(find({ ...nightstand, parts: nightstand.parts.filter(({ materialId }) => materialId !== 'birch-ply-15') })).toBeNull();
  });

  it('when a piece that is in the way would have to be thinner, not shorter', () => {
    // A second skin flat against the inner face of a drawer side.
    const left = nightstand.parts.find(({ id }) => id === 'drawer-left')!;
    const skin = {
      ...left, id: 'skin', name: 'Skin', materialId: 'birch-ply-6', dimensionsMm: { x: 6, y: 40, z: 100 },
      assembledCenterM: [left.assembledCenterM[0] + 0.0105, left.assembledCenterM[1] + 0.03, left.assembledCenterM[2]] as [number, number, number],
    };
    expect(find({ ...nightstand, parts: [...nightstand.parts, skin] })).toBeNull();
  });

  it('for a model without panels', () => {
    expect(find({ ...nightstand, parts: nightstand.parts.filter(({ materialId }) => materialId === 'oak-solid') })).toBeNull();
  });
});

it('names the side that changed, also when it was the longest and no longer is', () => {
  const parts = nightstand.parts.map((part) => (part.id === 'drawer-back' ? { ...part, dimensionsMm: { ...part.dimensionsMm, y: 326 } } : part));
  const manifest = { ...nightstand, parts };
  const { shorter } = findSavings(manifest, store('FR'), planCuts(manifest, store('FR')))!;
  expect(shorter.filter(({ part }) => part.id === 'drawer-back').map(({ fromMm, toMm }) => [fromMm, toMm])).toEqual([[329, 323]]);
});

it('leaves the model it was given as it is', () => {
  const given = structuredClone(nightstand);
  findSavings(given, store('FR'), planCuts(given, store('FR')));
  expect(given).toEqual(nightstand);
});
