/** What comes out of a model for one filament or another, and for walls more or less thick, next to each other. */

import type { Light, Manifest } from './assemblySchema';
import { FILAMENTS, isTranslucent, opticsOf, type Optics } from './filaments';
import { problemsOf, shine, type Choice, type LightOut, type Shine, type Trust } from './lighting';
import type { Reading } from './wallReading';

/** Something that the walls may be printed in. `id` is `MODEL` for what the model has. */
export type Candidate = {
  id: string;
  name: string;
  /** What its numbers come from: one for each plastic. None when it was not measured. */
  sources: Optics[];
  choice: Choice;
};
export const MODEL = 'model';

/** The plastic of the model first, then those of the library, each for all the walls. None for a model that lets no light through. */
export function candidatesFor({ parts, materials }: Manifest): Candidate[] {
  const own = [...new Set(parts.map(({ materialId }) => materials[materialId]!))].filter(isTranslucent);
  if (own.length === 0) return [];
  const plastics = [...new Set(own.map(opticsOf))];
  const measured = plastics.filter((optics) => optics !== null);
  return [
    { id: MODEL, name: own.map(({ name }) => name).join(' and '), sources: measured.length === plastics.length ? measured : [], choice: {} },
    // All in one filament of the library, the model is that row. In two of them, it is like neither.
    ...FILAMENTS.filter(({ optics }) => !optics || plastics.length > 1 || optics !== plastics[0]).map(({ id, name, optics }) => ({ id, name, sources: optics ? [optics] : [], choice: { optics: optics ?? undefined } })),
  ];
}

/** What a model is shown in at first: its own plastic or, when that was not measured, the first one that was. */
export const shownIn = (candidates: Candidate[]): Candidate | undefined => candidates.find(({ sources }) => sources.length > 0);

/** Walls one prints, in millimeters. */
const WALLS_MM = [0.8, 1.2, 1.8, 2.4, 3];

/** The walls to compare, with that of the model in place of the nearest one. */
export function wallsToCompare({ wallsMm }: Reading): number[] {
  if (!wallsMm) return [];
  const { usual } = wallsMm;
  const nearest = WALLS_MM.reduce((best, mm) => (Math.abs(mm - usual) < Math.abs(best - usual) ? mm : best));
  return WALLS_MM.map((mm) => (mm === nearest ? usual : mm));
}

/** Each result may be off by up to 1 point: said next to the numbers, wherever they are shown. */
export const OVERLAP = 'Results less than 2 points apart overlap: neither design is clearly brighter.';

/** One filament with one wall. Its numbers are only told when it `addsUp`. */
export type Cell = LightOut & Trust;

/** What is wrong with the lamps, from the cells of the table. `most` is the model in a clear plastic: it stands for the cells until there are some. */
export const lampProblems = (lights: Light[], candidates: Candidate[], most: Shine, cells: Cell[]): string[] =>
  // When all is opaque, there is no number to doubt.
  problemsOf(lights, candidates.length === 0 ? [] : cells.length > 0 ? cells : [most], most.out);

/** By candidate, then by wall; nothing for a candidate that was not measured. In slices, for `inSlices`. */
export function* compare(reading: Reading, candidates: Candidate[], wallsMm: number[]): Generator<void, Cell[][], void> {
  const rows: Cell[][] = [];
  for (const { sources, choice } of candidates) {
    const row: Cell[] = [];
    for (const wallMm of sources.length > 0 ? wallsMm : []) {
      const { walls, open, contrast, straight, lost, doubt } = shine(reading, { ...choice, wallMm });
      row.push({ walls, open, contrast, straight, lost, doubt });
      yield;
    }
    rows.push(row);
  }
  return rows;
}
