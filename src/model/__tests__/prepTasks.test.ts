// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseManifest } from '../assemblySchema';
import { prepTasks } from '../prepTasks';
import { STORES } from '../storeCatalog';

const manifest = parseManifest(JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8')));
const written = (storeId: string) =>
  prepTasks(manifest, STORES.find(({ id }) => id === storeId)!).map(({ title, detail }) => `${title}: ${detail}`);

it('reads the work on each piece in the notes of the model', () => {
  expect(written('FR')).toEqual([
    'Shape the legs: Taper from 34 mm at the top to 22 mm at the foot, and cut both ends at 8° so that they lean. They stand 120 mm high.',
    'Cut the finger pull in the drawer front: Half-moon, 110 × 28 mm. Start with a Ø 32 mm hole saw, then follow the curve with a jigsaw.',
    'Chamfer the top panel: 1.5 mm on the upper edges.',
    'Drill Ø 8 mm for the 16 dowels: 12 mm deep in the faces, 29 mm in the edges.',
    'Sand every piece: 120, then 180, then 240 grit, along the grain.',
  ]);
});

it('writes it in inches where the store does, and asks nothing the model does not have', () => {
  expect(written('US').join(' ')).not.toMatch(/mm/);
  expect(written('US')[1]).toContain('Ø 1 1/4" hole saw');
  expect(prepTasks({ ...manifest, parts: [manifest.parts[4]!], bom: [] }, STORES[0]!).map(({ id }) => id)).toEqual(['sand']);
});
