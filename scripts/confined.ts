/// <reference types="node" />
import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The name of a build, in an address and on the disk. */
export const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const PORT = 9099;
/** What was kept to be used again. */
export const LIBRARY_DIR = process.env.WORKSHOP_LIBRARY_DIR ?? fileURLToPath(new URL('../library', import.meta.url));

const MIB = 1024 * 1024;
/** The most that is read at once: a message of the protocol, an `assembly.json`, a mesh. */
export const MAX_BYTES = { line: 1 * MIB, manifest: 2 * MIB, glb: 25 * MIB };
export const inMiB = (bytes: number): string => `${Number((bytes / MIB).toFixed(1))} MiB`;

/** Throws for what is not a file, or is over its size: to call before the file is read. */
export async function checkSize(path: string, most: number): Promise<void> {
  const found = await stat(path);
  if (!found.isFile()) throw new Error(`${basename(path)} is not a file.`);
  if (found.size > most) throw new Error(`${basename(path)} is too large: ${found.size} bytes, at most ${inMiB(most)}.`);
}

export async function readCapped(path: string, most: number): Promise<Buffer> {
  await checkSize(path, most);
  return readFile(path);
}

const isInside = (folder: string, path: string): boolean => {
  const inside = relative(folder, path);
  return inside !== '' && inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
};

/** Where to write a new file, its folders made; throws when that is not under the folder, by its path or through a link. */
export async function newPathIn(folder: string, file: string): Promise<string> {
  const root = await realpath(folder);
  const path = resolve(root, file);
  if (isAbsolute(file) || file.split(/[/\\]/).includes('..') || !isInside(root, path)) throw new Error(`${file} is outside of its folder.`);
  await mkdir(dirname(path), { recursive: true });
  const parent = await realpath(dirname(path));
  if (parent !== root && !isInside(root, parent)) throw new Error(`${file} leads outside of its folder.`);
  return join(parent, basename(path));
}

/** Where a file really is once every link is followed; throws when that is not under the folder. */
export async function realPathIn(folder: string, file: string): Promise<string> {
  const root = await realpath(folder);
  const path = resolve(root, file);
  // Before the disk is asked: what is outside must not even be looked for.
  if (!isInside(root, path)) throw new Error(`${file} is outside of its folder.`);
  const real = await realpath(path);
  if (!isInside(root, real)) throw new Error(`${file} leads outside of its folder.`);
  return real;
}
