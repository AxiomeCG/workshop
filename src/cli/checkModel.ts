/// <reference types="node" />
/** The design checks of a model for a terminal or a CI: a table, and 0 or 1. */

import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { MAX_BYTES, readCapped } from '../../scripts/confined';
import { parseManifest, type Manifest, type TryAssertion } from '../model/assemblySchema';
import { loadAssembly, type Assembly } from '../model/loadAssembly';
import { parseGlb, staysInFolder } from '../model/meshLoader';
import { formatLimit, formatMeasure, runDesignChecks, type ScenarioResult } from '../physics/scenarioRunner';

const bufferOf = (file: Buffer) => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;

/** Reads `assembly.json` alone, and throws what is wrong with it. The text is what was checked, for whoever copies it. */
export async function readManifest(path: string): Promise<{ manifest: Manifest; text: string }> {
  const text = (await readCapped(path, MAX_BYTES.manifest)).toString('utf8');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // The error of the parser quotes the file.
    throw new Error('assembly.json is not valid JSON.');
  }
  const manifest = parseManifest(json);
  manifest.parts.forEach(({ file }, i) => {
    if (!/\.glb$/i.test(file) || file.includes('\0')) throw new Error(`parts[${i}].file must be a .glb file.`);
    if (!staysInFolder(file)) throw new Error(`parts[${i}].file must stay in the folder of the manifest ("${file}" does not).`);
  });
  return { manifest, text };
}

/** Where a mesh really is on the disk, which must be under the folder of the manifest. */
export function meshPathIn(folder: string, file: string): string {
  const path = resolve(file);
  const inside = relative(resolve(folder), path);
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) throw new Error(`${file} is outside of the folder of the manifest.`);
  return path;
}

/** The columns as wide as what is in them. */
function table(rows: string[][]): string[] {
  const widths = rows.reduce<number[]>((widest, row) => row.map((cell, i) => Math.max(widest[i] ?? 0, cell.length)), []);
  return rows.map((row) => row.map((cell, i) => cell.padEnd(widths[i]!)).join('  ').trimEnd());
}

/** Rejects a symlink whose real target escapes the real manifest directory. */
async function realMeshPathIn(folder: string, file: string): Promise<string> {
  const lexical = meshPathIn(folder, file);
  const [realFolder, realTarget] = await Promise.all([realpath(folder), realpath(lexical)]);
  const inside = relative(realFolder, realTarget);
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    throw new Error(`${file} resolves outside of the folder of the manifest.`);
  }
  return realTarget;
}

/** Reads `assembly.json` and its meshes, and throws what is wrong with them. */
export async function readModel(path: string): Promise<Assembly> {
  let unread = '';
  const read = (file: string, most: number) =>
    readCapped(file, most).catch((error: Error) => {
      unread ||= error.message;
      throw error;
    });
  const assembly = await loadAssembly(path, {
    fetcher: async (file) => new Response(bufferOf(await read(file, MAX_BYTES.manifest))),
    loadMesh: async (file) => parseGlb(bufferOf(await read(await realMeshPathIn(dirname(path), file), MAX_BYTES.glb))),
  });
  // The app shows its own nightstand when a bundle is broken: here that would test another model.
  if (assembly.source !== 'bundle') throw new Error(unread || assembly.notice?.replace(/^Using built-in .*? preview\. ?/, '') || 'this is not an assembly.json.');
  return assembly;
}

/**
 * Checks `assembly.json` and its meshes, then runs every scenario in Box3D.
 * Gives 0 when all of them pass, and 1 when one fails or when the model cannot be read.
 */
export async function checkModel(path: string, print: (line: string) => void = console.log, onResults?: (results: ScenarioResult[]) => void): Promise<0 | 1> {
  let assembly: Assembly;
  try {
    assembly = await readModel(path);
  } catch (error) {
    print(`FAIL  ${path}: ${(error as Error).message}`);
    return 1;
  }
  const { manifest, geometries } = assembly;
  print(`${manifest.name} (${path})`);
  print(`Manifest valid: ${manifest.parts.length} parts, ${manifest.joints.length} joints, ${manifest.loadZones.length} load zones.`);
  const results = await runDesignChecks({ manifest, geometries });
  onResults?.(results);
  if (results.length === 0) {
    print('It has no scenario in `tryIt`: nothing was tested.');
    return 0;
  }
  const limit = (one: TryAssertion) => formatLimit(one);
  const rows = results.flatMap(({ name, status, durationS, assertions }) => [
    [status, name, '', `${durationS.toFixed(1)} s in Box3D`],
    ...assertions.map((one) => [`  ${one.status}`, `  ${one.label}`, formatMeasure(one.metric, one.measured), limit(one)]),
  ]);
  print('');
  table(rows).forEach((line) => print(line));
  print('');
  const failed = results.filter(({ status }) => status === 'FAIL');
  for (const { name, cause } of failed) print(`${name}: ${cause}`);
  print(`${results.length - failed.length} / ${results.length} scenarios PASS`);
  return failed.length > 0 ? 1 : 0;
}
