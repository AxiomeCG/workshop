/** What comes out of the walls of a model, in each filament and for each wall: for an agent, and for the terminal. */

import { candidatesFor, compare, lampProblems, MODEL, OVERLAP, wallsToCompare } from '../model/compareFilaments';
import { NOT_MEASURED, STAND_IN, type Optics } from '../model/filaments';
import { addsUp, problemsOf, shine } from '../model/lighting';
import type { Assembly } from '../model/loadAssembly';
import { inSlices, readWalls } from '../model/wallReading';

type Compared = {
  id: string;
  name: string;
  /** Where its numbers come from, or “not measured”: then it has no results. */
  numbers: Optics[] | typeof NOT_MEASURED;
  results: ({ wallMm: number; /** Why it has no numbers: the light does not add up. */ unsure: string[] } | {
    wallMm: number;
    /** Of all the light of the lamps: what comes out through the walls, and what comes out with nothing in its way. */
    outPercent: number;
    openPercent: number;
    /** How many times as bright as the dark places the bright ones are: 100 at most. */
    brightToDark: number;
    /** Of what comes out through the walls, what they did not turn. */
    unturnedPercent: number;
  })[];
};
export type LightReport = { lamps: number; /** What is wrong with them. */ problems: string[]; /** Of the model. */ wallMm: { thin: number; usual: number; thick: number } | null; filaments: Compared[]; limits: string[] };

const LIMITS = [
  OVERLAP,
  'An estimate, to compare designs: each place of a wall lets light through as a flat wall as thick would, and throws some back to every side. Infill, layer lines, lenses and reflectors are not in it.',
  '`status` says what the numbers of a plastic are: `measured` on prints of that very plastic, `extrapolated` from prints with less of it in them, or `assumed`, which is a guess. None of the results is a measurement: they are worked out from these numbers.',
  '`wavelengthNm` is the color of light that the data behind the numbers is for. What the plastic does with other colors is not known, so nothing here tells the color that comes out.',
  '`outPercent` is for the whole model: what a wall throws back gets another try, or is lost inside. It may be off by up to 1 point by chance. The `notes` of a filament are about one flat wall.',
  'With much unturned light, the lamp may show through as a bright spot. How bright and how sharp it is was not worked out.',
  '“extrapolated” and “assumed” numbers may be far off, and brands differ: print a sample before you choose.',
];

const rounded = (value: number, digits = 1) => Number(value.toFixed(digits));

/** Null for a model without a lamp. */
export async function reportLight(assembly: Pick<Assembly, 'manifest' | 'geometries'>, askedMm?: number[]): Promise<LightReport | null> {
  const reading = await readWalls(assembly);
  if (!reading) return null;
  const most = shine(reading, { optics: STAND_IN.optics! });
  const all = candidatesFor(assembly.manifest);
  const candidates = reading.wallsMm ? all : [];
  const wallsMm = askedMm ?? wallsToCompare(reading);
  const rows = (await inSlices(compare(reading, candidates, wallsMm), () => false))!;
  const { thin, usual, thick } = reading.wallsMm ?? {};
  return {
    lamps: reading.lights.length,
    problems: lampProblems(reading.lights, all, most, rows.flat()),
    wallMm: reading.wallsMm && { thin: rounded(thin!), usual: rounded(usual!), thick: rounded(thick!) },
    filaments: candidates.map(({ id, name, sources }, r) => ({
      id,
      name: id === MODEL ? `${name} (the model)` : name,
      numbers: sources.length > 0 ? sources : NOT_MEASURED,
      results: rows[r]!.map((cell, c) => {
        const wallMm = rounded(wallsMm[c]!);
        if (!addsUp(cell)) return { wallMm, unsure: problemsOf(reading.lights, [cell]) };
        const { walls, open, contrast, straight } = cell;
        return { wallMm, outPercent: rounded(walls * 100), openPercent: rounded(open * 100), brightToDark: rounded(contrast, 2), unturnedPercent: rounded(straight * 100) };
      }),
    })),
    limits: candidates.length > 0 ? LIMITS : [],
  };
}
