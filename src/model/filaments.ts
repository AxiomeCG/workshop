/**
 * What was measured of the light through printing plastics. Each number says where it comes from, and a plastic that
 * nobody measured has none: it is shown as “not measured”, never with a guess.
 */

import type { Material } from './assemblySchema';
import type { Numbers } from './wallOptics';

/** On prints of this very plastic, worked out from prints with less of it, or a guess of whoever wrote the model. */
export const OPTICS_STATUSES = ['measured', 'extrapolated', 'assumed'] as const;
export const NOT_MEASURED = 'not measured';

export type Optics = Numbers & {
  status: (typeof OPTICS_STATUSES)[number];
  /** The color of light that the data behind the numbers is for. What the plastic does with another one is not known. */
  wavelengthNm: number;
  /** The paper, or who measured what and how. */
  source: string;
  url?: string;
  /** How far it can be trusted. It is shown next to the results. */
  notes?: string;
};

export type Filament = { id: string; name: string; /** Null when nobody measured it, as far as we know. */ optics: Optics | null };

/** Printed with a 0.6 mm nozzle in layers of 0.2 mm, without gaps. The authors' model is within 15 % of their own test prints. */
const OPTICAL_PHANTOMS = {
  status: 'extrapolated',
  wavelengthNm: 635,
  source: 'Direct 3-D printing of complex optical phantoms, Scientific Reports 15 (2025)',
  url: 'https://www.nature.com/articles/s41598-025-94390-7',
} as const;

/**
 * Do not add table 2 of PLOS One 0253181, which looks like PLA: it describes a calibration block. Nor the “TD” of
 * HueForge: it differs twofold between sources for one filament, and does not tell what is absorbed from what is scattered.
 */
export const FILAMENTS: readonly Filament[] = [
  {
    id: 'pla-natural',
    name: 'PLA, natural',
    optics: {
      absorptionPerMm: 0.0056, scatteringPerMm: 0.35, ...OPTICAL_PHANTOMS,
      notes: 'From prints with 5 % of white or more in them. By these numbers, a flat wall of 1 mm lets 79 % through. In clear PLA of another brand it was 65 to 88 %, by how it was printed (Polymers 16, 2862).',
    },
  },
  {
    id: 'pla-white',
    name: 'PLA, white',
    optics: {
      absorptionPerMm: 0.1006, scatteringPerMm: 3.75, ...OPTICAL_PHANTOMS,
      notes: 'Maybe far too low: from prints with 20 % of white at most. By these numbers, a flat wall of 2.4 mm lets 5 % through. In a milky white PLA of another brand it was 30 to 45 % (BioResources 18, 1545). Print a sample of yours.',
    },
  },
  { id: 'bambu-pla-translucent', name: 'Bambu PLA Translucent', optics: null },
  { id: 'bambu-pla-basic', name: 'Bambu PLA Basic', optics: null },
  { id: 'bambu-pla-matte', name: 'Bambu PLA Matte', optics: null },
];

/** The one a model is shown in when its own plastic was not measured. */
export const STAND_IN = FILAMENTS[0]!;

export const isTranslucent = ({ optics }: Material): boolean => optics !== undefined;

/** What is known of the light through a material that lets it through; null when it was not measured. */
export const opticsOf = ({ optics }: Material): Optics | null => (typeof optics === 'object' ? optics : (FILAMENTS.find(({ id }) => id === optics)?.optics ?? null));
