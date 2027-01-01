/** What the print checks have to say: one notice for each thing that may go wrong, with its place and its numbers. */

import type { Vec3 } from '../model/assemblySchema';

/** Worked out on the meshes, read on a caliper, a usual value that nobody measured on this printer, or written in the file of the model. */
export type From = 'mesh' | 'measured' | 'default' | 'written';
/** `unchecked` is no good news: nobody knows. */
export type Level = 'error' | 'warn' | 'note' | 'unchecked';
export const LEVELS: readonly Level[] = ['error', 'warn', 'unchecked', 'note'];

export type Code =
  | 'open-mesh' | 'inside-out' | 'no-volume' | 'loose-piece' | 'too-large' | 'small-base' | 'tall' | 'off-balance' | 'overhang' | 'thin-wall' | 'warp' | 'tongue'
  | 'mass' | 'overlap' | 'too-tight' | 'too-loose' | 'out-of-reach' | 'may-fuse' | 'unchecked-fit' | 'no-room';

export type Evidence = { name: string; value: number | string; unit?: string; from: From };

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

/** To a hundredth under 10, and to a tenth above: a mesh is not more exact. */
export const round = (value: number, digits = Math.abs(value) < 10 ? 2 : 1): number => Number(value.toFixed(digits));
export const mm = (value: number, digits?: number): string => `${round(value, digits)} mm`;

export const mesh = (name: string, value: number, unit = 'mm', digits?: number): Evidence => ({ name, value: round(value, digits), ...(unit && { unit }), from: 'mesh' });
export const usual = (name: string, value: number, unit = 'mm'): Evidence => ({ name, value, unit, from: 'default' });
export const written = (name: string, value: number | string, unit?: string): Evidence => ({ name, value, ...(unit && { unit }), from: 'written' });
