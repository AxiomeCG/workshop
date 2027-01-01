/** What the print checks have to say: one notice for each thing that may go wrong, with its place and its numbers. */

import type { Vec3 } from '../model/assemblySchema';

/** Worked out on the meshes, read on a caliper, a usual value that nobody measured on this printer, written in the file of the model, or given with the request in its place. */
export type From = 'mesh' | 'measured' | 'default' | 'written' | 'asked';
/** `unchecked` is no good news: nobody knows. */
export type Level = 'error' | 'warn' | 'note' | 'unchecked';
export const LEVELS: readonly Level[] = ['error', 'warn', 'unchecked', 'note'];

export type Code =
  | 'double-faces' | 'open-mesh' | 'inside-out' | 'no-volume' | 'loose-piece' | 'too-large' | 'small-base' | 'tall' | 'off-balance' | 'overhang' | 'thin-wall' | 'warp' | 'tongue'
  | 'mass' | 'overlap' | 'too-tight' | 'too-loose' | 'out-of-reach' | 'may-fuse' | 'unchecked-fit' | 'no-room';

export type Evidence = { name: string; value: number | string; unit?: string; from: From };

/** In words, for a page or a request. */
export const TITLES: Record<Code, string> = {
  'double-faces': 'Faces there twice', 'open-mesh': 'Open mesh', 'inside-out': 'Inside out', 'no-volume': 'No volume', 'loose-piece': 'Loose piece', 'too-large': 'Too large', 'small-base': 'Small base',
  tall: 'Tall and narrow', 'off-balance': 'Off balance', overhang: 'Overhang', 'thin-wall': 'Thin wall', warp: 'May lift off the plate', tongue: 'Bends across its layers',
  mass: 'Weight', overlap: 'Overlap', 'too-tight': 'Too tight', 'too-loose': 'Too loose', 'out-of-reach': 'Out of reach', 'may-fuse': 'May fuse',
  'unchecked-fit': 'Fit not checked', 'no-room': 'No room',
};
export const LEVEL_NAMES: Record<Level, string> = { error: 'Error', warn: 'Warning', unchecked: 'Not checked', note: 'Note' };
export const FROM_NAMES: Record<From, string> = { mesh: 'from the mesh', measured: 'measured', default: 'usual value, not measured', written: 'from the file', asked: 'given with the request' };
export const amountOf = ({ value, unit }: Pick<Evidence, 'value' | 'unit'>): string => `${value}${unit ? `${unit === '°' ? '' : ' '}${unit}` : ''}`;

/** What to show on a part: numbers by three, in the assembled model, in millimeters. */
export type Mark = {
  partId: string;
  atMm: Vec3;
  /** Three corners for each face. */
  faces?: number[];
  /** Two ends for each line. */
  lines?: number[];
  points?: number[];
};

export type Notice = {
  code: Code;
  level: Level;
  partIds: string[];
  /** In the assembled model, Y up. */
  atMm?: Vec3;
  message: string;
  /** What to do about it. */
  fix: string;
  evidence: Evidence[];
  marks: Mark[];
};

/** What no check of a shape can know. It goes with every report. */
export const NOT_SEEN: readonly string[] = [
  'How strong a part is, and how well its layers hold together.',
  'What your slicer does: walls, infill, speed, heat, supports and the marks they leave.',
  'A first layer that spreads, a part that shrinks or bends as it cools, a wet filament.',
  'Parts that move, and how a part gets to its place: the fits are read as the model is assembled.',
  'The steps of the layers: a gap along the height of the print is said to be one, and no more.',
  'Whether the scale of the file is right.',
];

/** To a hundredth under 10, and to a tenth above: a mesh is not more exact. */
export const round = (value: number, digits = Math.abs(value) < 10 ? 2 : 1): number => Number(value.toFixed(digits));
export const mm = (value: number, digits?: number): string => `${round(value, digits)} mm`;

export const mesh = (name: string, value: number, unit = 'mm', digits?: number): Evidence => ({ name, value: round(value, digits), ...(unit && { unit }), from: 'mesh' });
export const usual = (name: string, value: number, unit = 'mm'): Evidence => ({ name, value, unit, from: 'default' });
export const written = (name: string, value: number | string, unit?: string, from: From = 'written'): Evidence => ({ name, value, ...(unit && { unit }), from });
