// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { workshopStool } from '../../demos/workshopStool';
import { parseManifest, type Manifest } from '../assemblySchema';
import { cutSizeMm, kerfForSystem, planCuts, type CutPlan, type Rect } from '../cutPlan';
import { offcutIdeas } from '../offcutIdeas';
import { STORES, type Store } from '../storeCatalog';

const nightstand = parseManifest(JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8')));
const stool = parseManifest(structuredClone(workshopStool.manifest));
const inside = (a: Rect, b: Rect) => a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.y + a.h <= b.y + b.h + 1e-6;
const gap = (a: Rect, b: Rect) => Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w), a.y - (b.y + b.h), b.y - (a.y + a.h));
const sorted = (sides: number[]) => [...sides].sort((a, b) => b - a);

describe.each(STORES)('from the boards of a store in $country', (store) => {
  describe.each([['nightstand', nightstand], ['stool', stool]] as [string, Manifest][])('the %s', (_, manifest) => {
    const plan = planCuts(manifest, store);
    const ideas = offcutIdeas(plan, store.system);
    const kerfMm = kerfForSystem(store.system);

    it('gives up to three different things to make', () => {
      expect(ideas.length).toBeGreaterThan(0);
      expect(ideas.length).toBeLessThanOrEqual(3);
      expect(new Set(ideas.map(({ id }) => id)).size).toBe(ideas.length);
    });

    it('cuts every piece out of one real offcut of the plan, at its full size', () => {
      for (const { pieces, from } of ideas) {
        if (from.kind === 'bar') {
          const bar = plan.linear!.bars[from.number - 1]!;
          expect(from.offcutMm).toBe(bar.offcutMm);
          const used = pieces.reduce((sum, { lengthMm }) => sum + lengthMm, 0) + kerfMm * (pieces.length - 1);
          expect(used).toBeLessThanOrEqual(bar.offcutMm);
          continue;
        }
        const sheet = plan.panels.find(({ stock }) => stock === from.stock)!.sheets[from.number - 1]!;
        expect(sheet.offcuts).toContainEqual(from.offcut);
        expect(from.placements).toHaveLength(pieces.length);
        from.placements.forEach((at, i) => {
          expect(inside(at, from.offcut)).toBe(true);
          expect(sorted([at.w, at.h])).toEqual(sorted([pieces[i]!.lengthMm, pieces[i]!.widthMm]));
        });
      }
    });

    it('leaves a saw cut between all that is taken from a board', () => {
      plan.panels.forEach(({ stock, sheets }) =>
        sheets.forEach((sheet, i) => {
          const bonus = ideas.flatMap(({ from }) => (from.kind === 'sheet' && from.stock === stock && from.number === i + 1 ? from.placements : []));
          const all: Rect[] = [...sheet.placements, ...bonus];
          all.forEach((a, k) => all.slice(k + 1).forEach((b) => expect(gap(a, b)).toBeGreaterThanOrEqual(kerfMm - 1e-6)));
        }),
      );
    });
  });
});

describe('what the offcuts are good for', () => {
  const [FR] = STORES;
  /** A plan that only leaves these. */
  const left = (offcuts: Rect[], thicknessMm = 18, barMm = 0): CutPlan => ({
    panels: offcuts.length > 0
      ? [{ materialId: 'ply', thicknessMm, stock: FR!.panels.find(({ modelMm }) => modelMm === thicknessMm)!, sheets: [{ placements: [], cuts: [], offcuts }], sheetsNeeded: 1, usagePct: 0 }]
      : [],
    linear: barMm > 0 ? { stock: FR!.batten, barsNeeded: 1, bars: [{ pieces: [], cutsMm: [], usedMm: 0, offcutMm: barMm }] } : null,
    unplaced: [],
  });
  const names = (plan: CutPlan, system: Store['system'] = 'metric') => offcutIdeas(plan, system).map(({ id }) => id);
  const rect = (w: number, h: number, x = 0): Rect => ({ x, y: 0, w, h });

  it('is nothing when they are all too small, by one millimeter', () => {
    expect(names(left([rect(139, 85), rect(84, 400, 200)], 18, 179))).toEqual([]);
    expect(names(left([rect(140, 85)]))).toEqual(['phone-stand']);
    expect(names(left([rect(85, 140)]))).toEqual(['phone-stand']);
    expect(names(left([], 18, 180))).toEqual(['cable-organiser']);
  });

  it('counts the saw cuts between the four coasters', () => {
    expect(names(left([rect(183, 183)], 6))).toEqual(['coasters']);
    expect(names(left([rect(182, 183)], 6))).toEqual([]);
    expect(names(left([rect(369, 90)], 6))).toEqual(['coasters']);
  });

  it('saws in inches in the US: sizes to 1/16", and a blade of 1/8"', () => {
    // Four coasters in a row: 4 × 90 + 3 × 3 = 369 mm, but 4 × 3 9/16" + 3 × 1/8" = 371.475 mm.
    const sample = left([rect(369.8875, 90.4875)], 6);
    expect(names(sample, 'metric')).toEqual(['coasters']);
    expect(names(sample, 'imperial')).toEqual([]);
    const enough = left([rect(371.475, 90.4875)], 6);
    const [coasters] = offcutIdeas(enough, 'imperial');
    expect(coasters!.id).toBe('coasters');
    // The sizes to saw are those that were tried, and so those on the cut sheet.
    expect(coasters!.pieces).toEqual(Array.from({ length: 4 }, () => ({ lengthMm: cutSizeMm(90, 'imperial'), widthMm: cutSizeMm(90, 'imperial') })));
    expect(names(left([rect(371.4, 90.4875)], 6), 'imperial')).toEqual([]);
    // 180 mm is 7 1/16", less than what a bar of 179.5 mm has left.
    expect(names(left([], 18, 179.5), 'imperial')).toEqual(['cable-organiser']);
    expect(names(left([], 18, 179.3), 'imperial')).toEqual([]);
  });

  it('does not promise the same wood twice', () => {
    // Either the stand or the tray, not both.
    expect(names(left([rect(220, 140)]))).toHaveLength(1);
    expect(names(left([rect(220, 230)]))).toEqual(['phone-stand', 'valet-tray']);
  });

  it('is nothing for a model that is not made of boards', () => {
    expect(offcutIdeas({ panels: [], linear: null, unplaced: [] }, 'metric')).toEqual([]);
  });
});
