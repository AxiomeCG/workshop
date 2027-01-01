/** What the author of a printed model expects of its parts together, and the room it has to go in: `fits` and `space` of `assembly.json`. */

import type { Vec3 } from './assemblySchema';

/** From the tightest to the loosest; `touch` is for two parts that have to meet. */
export const FIT_KINDS = ['press', 'snug', 'slide', 'free', 'touch'] as const;
export type Fit = {
  id: string;
  partIds: [string, string];
  kind: (typeof FIT_KINDS)[number];
  /** Where, in the assembled model, for two parts that meet in several places: what is within 10 mm of it counts. */
  atM?: Vec3;
  /** They leave the plate already assembled. */
  printedInPlace?: boolean;
};

/** Where the object has to go: a drawer, a shelf. */
export type Space = { name: string; sizeMm: { width: number; depth: number; height: number } };

/** Each pair is measured. */
const MOST_FITS = 50;

type Refuse = (path: string, expected: string) => never;
type Obj = Record<string, unknown>;
const isObject = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const isVec3 = (value: unknown) => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);

export function checkFits(value: unknown, parts: readonly { id: string; group: string }[], refuse: Refuse): void {
  if (!Array.isArray(value) || value.length > MOST_FITS) return refuse('fits', `a list of ${MOST_FITS} at most`);
  const ids = new Set<unknown>();
  for (const [i, fit] of value.entries()) {
    const path = `fits[${i}]`;
    if (!isObject(fit)) return refuse(path, 'an object');
    const { id, partIds, kind, atM, printedInPlace } = fit;
    if (typeof id !== 'string' || id === '') refuse(`${path}.id`, 'a text');
    if (ids.has(id)) refuse(`${path}.id`, `unique ("${String(id)}" is used twice)`);
    ids.add(id);
    if (!Array.isArray(partIds) || partIds.length !== 2 || partIds[0] === partIds[1]) return refuse(`${path}.partIds`, 'two different parts');
    const pair = partIds.map((partId, k) => parts.find((part) => part.id === partId) ?? refuse(`${path}.partIds[${k}]`, `a known part ("${String(partId)}" is not)`));
    const bought = pair.filter(({ group }) => group === 'hardware').length;
    if (bought === 2) refuse(`${path}.partIds`, 'a pair with a printed part: both are in the group "hardware"');
    if (!(FIT_KINDS as readonly unknown[]).includes(kind)) refuse(`${path}.kind`, `one of ${FIT_KINDS.join(', ')}`);
    if (atM !== undefined && !isVec3(atM)) refuse(`${path}.atM`, 'three numbers');
    if (printedInPlace !== undefined && typeof printedInPlace !== 'boolean') refuse(`${path}.printedInPlace`, 'true or false');
    if (printedInPlace && bought > 0) refuse(`${path}.printedInPlace`, 'left out: one of these parts is bought');
  }
}

export function checkSpace(value: unknown, refuse: Refuse): void {
  if (!isObject(value)) return refuse('space', 'an object');
  if (typeof value.name !== 'string' || value.name.trim() === '') refuse('space.name', 'a text');
  const { sizeMm } = value;
  if (!isObject(sizeMm)) return refuse('space.sizeMm', 'an object');
  for (const name of ['width', 'depth', 'height']) if (!(Number.isFinite(sizeMm[name]) && (sizeMm[name] as number) > 0)) refuse(`space.sizeMm.${name}`, 'a number above 0');
}
