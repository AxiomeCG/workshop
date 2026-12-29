/** What the hardware stores of each country sell for a piece of furniture, and how lengths are written there. */

export type UnitSystem = 'metric' | 'imperial';

export type PanelStock = {
  /** As the store writes it. */
  label: string;
  short: string;
  /** The thickness drawn in the model that this board stands for. */
  modelMm: number;
  /** What a caliper reads on it. */
  actualMm: number;
  lengthMm: number;
  widthMm: number;
  /** Rounded estimate, in the currency of the store. */
  estPrice: number;
};

export type BattenStock = { label: string; short: string; sectionMm: number; lengthMm: number; estPrice: number };

export type Store = {
  id: 'FR' | 'US' | 'UK' | 'DE';
  country: string;
  retailers: readonly [string, ...string[]];
  system: UnitSystem;
  currency: '€' | '$' | '£';
  panels: PanelStock[];
  batten: BattenStock;
  /** The hardware of the model in the sizes this store sells: what to look for, and what to write instead. */
  hardwareSizes: [RegExp, string][];
};

const metricPanels = (lengthMm: number, widthMm: number, prices: [number, number, number, number]): PanelStock[] =>
  [24, 18, 15, 6].map((thickness, i) => ({
    label: `Birch plywood ${thickness} × ${lengthMm} × ${widthMm} mm`,
    short: `${thickness} mm`,
    modelMm: thickness,
    actualMm: thickness,
    lengthMm,
    widthMm,
    estPrice: prices[i]!,
  }));

const metricBatten = (sectionMm: number, lengthMm: number, estPrice: number): BattenStock => ({
  label: `Oak batten ${sectionMm} × ${sectionMm} × ${lengthMm} mm`,
  short: `${lengthMm / 1000} m oak batten`,
  sectionMm,
  lengthMm,
  estPrice,
});

const projectPanel = (nominal: string, modelMm: number, actualMm: number, estPrice: number): PanelStock => ({
  label: `Birch Plywood Project Panel ${nominal} × 24" × 48"`,
  short: nominal,
  modelMm,
  actualMm,
  lengthMm: 1219.2,
  widthMm: 609.6,
  estPrice,
});

export const STORES: readonly Store[] = [
  {
    id: 'FR',
    country: 'France',
    retailers: ['Leroy Merlin', 'Castorama'],
    system: 'metric',
    currency: '€',
    panels: metricPanels(1220, 610, [74, 58, 50, 25]),
    batten: metricBatten(40, 2000, 30),
    hardwareSizes: [],
  },
  {
    id: 'US',
    country: 'United States',
    retailers: ['Home Depot', "Lowe's"],
    system: 'imperial',
    currency: '$',
    // Birch project panels come in 1/4, 1/2 and 3/4 inch only: 1/2 is the one for a 15 mm drawer box.
    // Nothing thicker is birch there: 1 inch is Baltic birch of 24 mm, from a plywood dealer.
    panels: [projectPanel('1"', 24, 24, 68), projectPanel('¾"', 18, 18.3, 31), projectPanel('½"', 15, 11.5, 40), projectPanel('¼"', 6, 5.5, 27)],
    batten: { label: 'Oak Square Dowel 1½" × 1½" × 48"', short: '48" oak square dowel', sectionMm: 38.1, lengthMm: 1219.2, estPrice: 25 },
    hardwareSizes: [
      [/12\.5 mm per side/, '½" per side'],
      [/300 mm/, '12"'],
      [/(Ø )?8 [x×] 40 mm/, '5/16" × 1½"'],
      [/(Ø )?4 [x×] 40 mm/, '#8 × 1½"'],
      [/Ø 3 to 4 mm/, '#6 to #8'],
    ],
  },
  {
    id: 'UK',
    country: 'United Kingdom',
    retailers: ['B&Q'],
    system: 'metric',
    currency: '£',
    panels: metricPanels(1220, 607, [48, 36, 32, 18]),
    batten: metricBatten(44, 1800, 28),
    hardwareSizes: [],
  },
  {
    id: 'DE',
    country: 'Germany and Switzerland',
    retailers: ['Hornbach', 'Bauhaus'],
    system: 'metric',
    currency: '€',
    panels: metricPanels(1200, 600, [54, 40, 34, 16]),
    batten: metricBatten(40, 2000, 28),
    hardwareSizes: [],
  },
];

const INCH_MM = 25.4;
const inches = (mm: number): string => {
  const sixteenths = Math.round((mm / INCH_MM) * 16);
  const whole = Math.floor(sixteenths / 16);
  let top = sixteenths % 16;
  let bottom = 16;
  while (top > 0 && top % 2 === 0) {
    top /= 2;
    bottom /= 2;
  }
  return [whole > 0 || top === 0 ? String(whole) : '', top > 0 ? `${top}/${bottom}` : ''].filter(Boolean).join(' ');
};
const millimeters = (mm: number) => String(Number(mm.toFixed(1)));

/** `420 mm`, or `16 9/16"`: a tape measure has no finer mark than 1/16 of an inch. */
export const formatLength = (mm: number, system: UnitSystem): string =>
  system === 'metric' ? `${millimeters(mm)} mm` : `${inches(mm)}"`;

/** `420 × 360 mm`, or `16 9/16" × 14 3/16"`. */
export const formatSize = (sizesMm: number[], system: UnitSystem): string =>
  system === 'metric'
    ? `${sizesMm.map(millimeters).join(' × ')} mm`
    : sizesMm.map((mm) => formatLength(mm, system)).join(' × ');
