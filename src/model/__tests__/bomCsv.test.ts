import { describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { bomRows, bomToCsv, totalCostEur } from '../bomCsv';

const base = fallbackNightstand.manifest;

describe('bomToCsv', () => {
  it('writes one line per item, with the cut size, and the total last', () => {
    const csv = bomToCsv({
      ...base,
      bom: [
        { category: 'panel', name: 'Sides', spec: 'Birch plywood 18 mm', qty: 2, unit: 'pcs', estCostEur: 12.6, partIds: ['side-left', 'side-right'] },
        { category: 'hardware', name: 'Slides', spec: '300 mm', qty: 1, unit: 'pair', estCostEur: 11.9 },
      ],
    });
    expect(csv.split('\r\n')).toEqual([
      'Category,Name,Spec,Length (mm),Width (mm),Thickness (mm),Qty,Unit,Est. cost (EUR)',
      'panel,Sides,Birch plywood 18 mm,364,360,18,2,pcs,12.60',
      'hardware,Slides,300 mm,,,,1,pair,11.90',
      'Total,,,,,,,,24.50',
      '',
    ]);
  });

  it('quotes commas, quotes and line breaks', () => {
    const csv = bomToCsv({
      ...base,
      bom: [{ category: 'hardware', name: 'Screw, "Torx"', spec: 'Ø 4\nzinc', qty: 8, unit: 'pcs', estCostEur: 1 }],
    });
    expect(csv).toContain('hardware,"Screw, ""Torx""","Ø 4\nzinc",,,,8,pcs,1.00');
  });

  it('keeps a spreadsheet from running a text as a formula', () => {
    const csv = bomToCsv({
      ...base,
      bom: [{ category: 'finish', name: '=HYPERLINK("x")', spec: '-', qty: 1, unit: 'ml', estCostEur: 0 }],
    });
    expect(csv).toContain(`finish,"'=HYPERLINK(""x"")",'-,`);
  });
});

describe('totalCostEur', () => {
  it('adds up the line costs without multiplying them by the quantity', () => {
    expect(totalCostEur(base)).toBeCloseTo(96.3, 2);
  });
});

describe('bomRows', () => {
  it('splits a line whose parts have different sizes, so no cut is hidden', () => {
    const rows = bomRows({
      ...base,
      bom: [{ category: 'panel', name: 'Drawer box', spec: 'Birch 15 mm', qty: 3, unit: 'pcs', estCostEur: 9, partIds: ['drawer-left', 'drawer-right', 'drawer-back'] }],
    });
    expect(rows[0]!.cuts).toEqual([
      { qty: 2, sizeMm: [310, 130, 15] },
      { qty: 1, sizeMm: [329, 120, 15] },
    ]);
  });
});
