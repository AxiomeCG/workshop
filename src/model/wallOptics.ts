/**
 * What a printed wall does with the light that lands on it: the share that comes through, and the share that is thrown
 * back. The rest stays in the plastic.
 *
 * The wall is taken as flat. Inside, light is absorbed, and scattered the same in every direction, which is what a
 * *reduced* scattering number stands for. Both faces throw a part back, as those of any clear plastic do. A layer that is
 * too thin to scatter light twice is put on itself again and again until it is as thick as the wall: this is the doubling
 * method of van de Hulst. There is no chance in it, unlike when grains of light are followed one by one.
 */

export type Numbers = {
  /** What is lost on a millimeter of the way. */
  absorptionPerMm: number;
  /** The reduced scattering, µs′: what is turned any other way on a millimeter. */
  scatteringPerMm: number;
};

export type Shares = { through: number; back: number };
export type Passage = {
  /** For light that comes straight from a lamp in front of the wall. */
  straight: Shares;
  /** For light that comes from every side, as after it was thrown back. */
  around: Shares;
  /**
   * Of what comes straight from a lamp, what comes through about as it came. Real plastic turns light a little at a time,
   * so this is blurred: with much of it, the lamp may show through. How sharply is not known.
   */
  unturned: number;
};
/** What a plastic does with light, by how thick it is in millimeters. */
export type Plastic = (mm: number) => Passage;

/** The refractive index of PLA. */
const INDEX = 1.46;
/** Inside the plastic, light that is flatter than this cannot leave it. */
const FLAT = Math.sqrt(1 - 1 / INDEX ** 2);
/** The points and weights of Gauss from 0 to 1. */
const GAUSS = [[0.0694318442, 0.1739274226], [0.3300094782, 0.3260725774], [0.6699905218, 0.3260725774], [0.9305681558, 0.1739274226]] as const;
/** The ways light goes inside, by the cosine to the wall: some that stay in, then some that can leave. `weight` is how much of them there is. */
const WAYS = ([[0, FLAT], [FLAT, 1]] as const).flatMap(([from, to]) => GAUSS.map(([at, weight]) => ({ cos: from + at * (to - from), weight: weight * (to - from) })));

/** What a face throws back of the light that comes to it from inside (Fresnel). */
const faceBack = (cos: number): number => {
  const sinOut = INDEX * Math.sqrt(1 - cos * cos);
  if (sinOut >= 1) return 1;
  const cosOut = Math.sqrt(1 - sinOut * sinOut);
  return (((INDEX * cos - cosOut) / (INDEX * cos + cosOut)) ** 2 + ((INDEX * cosOut - cos) / (INDEX * cosOut + cos)) ** 2) / 2;
};
const FACE = WAYS.map(({ cos }) => faceBack(cos));

/** Light inside the wall: how bright it is each way. */
type Rays = number[];
const lumens = (rays: Rays): number => rays.reduce((sum, bright, i) => sum + 2 * WAYS[i]!.cos * WAYS[i]!.weight * bright, 0);
const leaving = (rays: Rays): number => lumens(rays.map((bright, i) => bright * (1 - FACE[i]!)));
/** What comes in from one lumen on the wall: from every side, and straight on. */
const FROM_AROUND: Rays = FACE.map((back) => INDEX ** 2 * (1 - back));
const FROM_LAMP: Rays = WAYS.map(({ cos, weight }, i) => (i === WAYS.length - 1 ? (1 - FACE[i]!) / (2 * cos * weight) : 0));

type Matrix = number[][];
const plus = (a: Matrix, b: Matrix): Matrix => a.map((row, i) => row.map((value, j) => value + b[i]![j]!));
const minus = (a: Matrix, b: Matrix): Matrix => a.map((row, i) => row.map((value, j) => value - b[i]![j]!));
const times = (a: Matrix, b: Matrix): Matrix => a.map((row) => row.map((_, j) => row.reduce((sum, value, k) => sum + value * b[k]![j]!, 0)));
const on = (a: Matrix, rays: Rays): Rays => a.map((row) => row.reduce((sum, value, k) => sum + value * rays[k]!, 0));
/** Once, then once more through `a`, and so on without end: the matrix that undoes 1 − `a`. Each time leaves less light, so no line is ever divided by nothing. */
function overAndOver(a: Matrix): Matrix {
  const size = a.length;
  const rows = a.map((row, i) => [...row.map((value, j) => (i === j ? 1 : 0) - value), ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < size; i++) {
    const lead = rows[i]![i]!;
    rows[i] = rows[i]!.map((value) => value / lead);
    for (let k = 0; k < size; k++) {
      const share = rows[k]![i]!;
      if (k !== i) rows[k] = rows[k]!.map((value, j) => value - share * rows[i]![j]!);
    }
  }
  return rows.map((row) => row.slice(size));
}

type Layer = { mm: number; through: Matrix; back: Matrix };

function thinLayer({ absorptionPerMm, scatteringPerMm }: Numbers, mm: number): Layer {
  const back = WAYS.map(({ cos }) => WAYS.map(({ weight }) => (scatteringPerMm * mm * weight) / (2 * cos)));
  const past = WAYS.map(({ cos }, i) => WAYS.map((_, j) => (i === j ? 1 - ((absorptionPerMm + scatteringPerMm) * mm) / cos : 0)));
  return { mm, back, through: plus(past, back) };
}

/** A layer on another one like it, with all that goes back and forth between them. */
function doubled({ mm, through, back }: Layer): Layer {
  const across = times(through, overAndOver(times(back, back)));
  return { mm: mm * 2, through: times(across, through), back: plus(back, times(times(across, back), through)) };
}

/** What comes through is never quite 0, so that there is always a share of it. */
const NOTHING = 1e-12;

/** The layer between its two faces. What is the same on both sides, and what is not, are solved apart. */
function betweenFaces({ through, back }: Layer, from: Rays): Shares {
  const [same, other] = [plus(back, through), minus(back, through)].map((inside) => {
    const bounces = overAndOver(inside.map((row, i) => row.map((value) => FACE[i]! * value)));
    return leaving(on(inside, on(bounces, from)));
  }) as [number, number];
  return { through: Math.max(NOTHING, (same - other) / 2), back: 1 - lumens(from) + (same + other) / 2 };
}

/** From thinner than any print to a solid block, four thicknesses each time it doubles. */
const [FIRST_MM, STEPS, TURNS] = [0.1, 4, 9];
/** So thin at first that nothing in it is turned twice. */
const HALVINGS = 18;

type Known = Pick<Passage, 'straight' | 'around'> & { mm: number };
const cache = new WeakMap<Numbers, Plastic>();

/** What a plastic does with light. The work is done here, once for the same object of numbers: what it gives only reads a table. */
export function plasticOf(numbers: Numbers): Plastic {
  const worked = cache.get(numbers);
  if (worked) return worked;
  const table: Known[] = [];
  for (let step = 0; step < STEPS; step++) {
    let layer = thinLayer(numbers, (FIRST_MM * 2 ** (step / STEPS)) / 2 ** HALVINGS);
    for (let turn = 1; turn < HALVINGS + TURNS; turn++) {
      layer = doubled(layer);
      if (turn >= HALVINGS) table[(turn - HALVINGS) * STEPS + step] = { mm: layer.mm, straight: betweenFaces(layer, FROM_LAMP), around: betweenFaces(layer, FROM_AROUND) };
    }
  }
  const lostPerMm = numbers.absorptionPerMm + numbers.scatteringPerMm;
  const throughFaces = (1 - faceBack(1)) ** 2;
  /** By thousandths of a millimeter: a wall is as thick in most of its places. */
  const known = new Map<number, Passage>();
  const work: Plastic = (mm) => {
    const at = Math.min(table.length - 2, Math.max(0, Math.floor(Math.log2(mm / FIRST_MM) * STEPS)));
    const [a, b] = [table[at]!, table[at + 1]!];
    const part = (mm - a.mm) / (b.mm - a.mm);
    // About the same share is lost on each millimeter, so this is also right far past the end of the table.
    const between = (from: Shares, to: Shares): Shares => ({ through: from.through * (to.through / from.through) ** part, back: from.back + (to.back - from.back) * Math.min(1, part) });
    return { straight: between(a.straight, b.straight), around: between(a.around, b.around), unturned: throughFaces * Math.exp(-lostPerMm * mm) };
  };
  const plastic: Plastic = (mm) => {
    const thousandths = Math.round(mm * 1000);
    if (!known.has(thousandths)) known.set(thousandths, work(thousandths / 1000));
    return known.get(thousandths)!;
  };
  cache.set(numbers, plastic);
  return plastic;
}
