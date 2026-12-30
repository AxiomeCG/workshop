import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Light, Manifest } from '../../model/assemblySchema';
import { candidatesFor } from '../../model/compareFilaments';
import { LightControls } from '../LightControls';

afterEach(cleanup);

it('has no number in a cell that is not sure, and keeps the others', () => {
  const lights: Light[] = [{ id: 'led', name: 'LED', positionM: [0, 0, 0], kelvin: 2700, lumens: 40 }];
  const candidates = candidatesFor({ parts: [{ materialId: 'a' }], materials: { a: { name: 'Shade', optics: 'pla-natural' } } } as unknown as Manifest);
  const cell = (lost: number, doubt = 0) => ({ walls: 0.88, open: 0, contrast: 1.2, straight: 0.5, lost: [lost], doubt: [doubt] });
  const rows = candidates.map(({ sources }, r) => (sources.length === 0 ? [] : r === 0 ? [cell(0.0191), cell(0.0203)] : [cell(0, 0.03), cell(0, 0.004)]));
  const nothing = vi.fn();
  render(
    <LightControls
      lighting={{
        lights, dark: false, onDark: nothing, off: new Set(), onLamp: nothing, percent: 100, onPercent: nothing, walls: false, onWalls: nothing, wallsMm: [2, 2], clearest: 0.8, problems: [],
        filaments: { candidates, rows, columnsMm: [2, 3], usualMm: 2, shown: candidates[0]!, wallMm: 3, onPick: nothing },
      }}
    />,
  );
  const cells = screen.getAllByRole('button').filter((one) => one.closest('table'));
  expect(cells.map(({ textContent }) => textContent)).toEqual(['88 %', 'unsure', 'unsure', '88 %']);
  expect(cells.map((one) => one.getAttribute('aria-label'))).toEqual(['Shade, 2 mm: 88 %', 'Shade, 3 mm: unsure', 'PLA, white, 2 mm: unsure', 'PLA, white, 3 mm: 88 %']);
  expect(document.body.textContent).toContain('Results less than 2 points apart overlap: neither design is clearly brighter.');
  // The one that is picked says why, and nothing of what comes out.
  expect(screen.getByText(/^The light of “LED” does not add up: more than 2 % of it ends inside a wall, so no number is given\./)).toBeTruthy();
  expect(document.body.textContent).not.toContain('of the light comes out through the walls');
});
