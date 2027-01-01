/// <reference types="node" />
/** The design checks of a model for a terminal or a CI: a table, and 0 or 1. */

import { realpath } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { LIBRARY_DIR, MAX_BYTES, readCapped, realPathIn } from '../../scripts/confined';
import { isPrinted, parseManifest, type Manifest, type TryAssertion } from '../model/assemblySchema';
import { count } from '../model/buildTimeline';
import { OVERLAP } from '../model/compareFilaments';
import { loadAssembly, type Assembly } from '../model/loadAssembly';
import { loadGrips, loadPlaces, releasePlaces } from '../model/loadPlace';
import type { ReadFile } from '../model/loadScene';
import { LIBRARY, parseGlb, problemWithPart } from '../model/meshLoader';
import { placeProblem, reasonForNone } from '../model/placeChoice';
import { PRINTERS } from '../model/printing';
import { planPlates } from '../model/printPlates';
import { loadBox3D } from '../physics/box3dWorld';
import { firstOf } from '../physics/handPlay';
import { nameOfBone } from '../physics/handShape';
import { checkPlaces, placeNotes } from '../physics/placeCheck';
import { soleNotes } from '../physics/sole';
import { formatLimit, formatMeasure, runDesignChecks, type ScenarioResult } from '../physics/scenarioRunner';
import { reportLight } from './lightReport';

export { reportLight };
export { checkAsked, makeCoupon, modelOfStl, reportPrint } from './printReport';

const bufferOf = (file: Buffer) => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;

/** Reads `assembly.json` alone, and throws what is wrong with it. The text is what was checked, for whoever copies it. */
export async function readManifest(path: string): Promise<{ manifest: Manifest; text: string }> {
  const text = (await readCapped(path, MAX_BYTES.manifest)).toString('utf8');
  return { manifest: checkManifest(text), text };
}

/** The one rule for a model that is published, alone or next to a scene. */
export function checkManifest(text: string): Manifest {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // The error of the parser quotes the file.
    throw new Error('assembly.json is not valid JSON.');
  }
  const manifest = parseManifest(json);
  manifest.parts.forEach(({ file }, i) => {
    const problem = problemWithPart(file);
    if (problem) throw new Error(`parts[${i}].file ${problem}`);
  });
  return manifest;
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
export async function readModel(path: string, libraryDir = LIBRARY_DIR): Promise<Assembly> {
  const folder = dirname(path);
  return modelFrom(path, {
    manifest: async (file) => readCapped(file, MAX_BYTES.manifest),
    mesh: async (file) => readCapped(await realMeshPathIn(folder, file), MAX_BYTES.glb),
    // One that was published has its own copies of the library.
    read: placeReader(folder, libraryDir, { copies: true }),
  });
}

type Sources = { manifest: (path: string) => Promise<Buffer>; mesh: (path: string) => Promise<Buffer>; read: ReadFile };

async function modelFrom(path: string, sources: Sources): Promise<Assembly> {
  let unread = '';
  const told = (file: Promise<Buffer>) =>
    file.catch((error: NodeJS.ErrnoException) => {
      // A mesh that is not there is named by the app, with all the others.
      if (error.code !== 'ENOENT') unread ||= error.message;
      throw error;
    });
  const assembly = await loadAssembly(path, {
    fetcher: async (file) => new Response(bufferOf(await sources.manifest(file).catch((error: Error) => {
      unread = error.message;
      throw error;
    }))),
    loadMesh: async (file) => parseGlb(bufferOf(await told(sources.mesh(file)))),
    read: sources.read,
  });
  // The app shows its own nightstand when a bundle is broken: here that would test another model.
  if (assembly.source !== 'bundle') throw new Error(unread || assembly.notice?.replace(/^Using built-in .*? preview\. ?/, '') || 'this is not an assembly.json.');
  return assembly;
}

const MANIFEST = 'assembly.json';
const MAX_PLACE_BYTES = 100 * 1024 * 1024;

/** All the files that the places of a model name, by their path, to publish them with it. `folder` has those that are not of the library; `copies` when it is a build, which has its own of the library. */
export async function placeFiles(manifest: Manifest, folder: string, libraryDir: string, { copies = false } = {}): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  const read = placeReader(folder, libraryDir, { files, copies });
  releasePlaces(await loadPlaces(manifest, read));
  await loadGrips(manifest, read);
  return files;
}

/** The same model with other places or other scenarios, as text. What it is made of does not change. */
export function withPlace(json: string, { environment, scenario, scenarios }: { environment: unknown; scenario?: string; scenarios?: unknown[] }): { text: string; manifest: Manifest } {
  const model = JSON.parse(json) as { tryIt?: { environment?: unknown; neutral?: string; scenarios?: { id?: unknown; environment?: unknown }[] } };
  const tryIt = { ...model.tryIt, ...(scenarios && { scenarios: scenarios as { id?: unknown }[] }) };
  if (!tryIt.scenarios) throw new Error('This model has no scenario yet: give two or three in `scenarios`, for what happens to it in this place.');
  if (scenario === undefined) {
    tryIt.environment = environment;
    delete tryIt.neutral;
  } else {
    const own = tryIt.scenarios.find(({ id }) => id === scenario);
    if (!own) throw new Error(`scenario: there is no “${scenario}”. They are ${tryIt.scenarios.map(({ id }) => String(id)).join(', ')}.`);
    tryIt.environment ??= 'grid';
    tryIt.scenarios = tryIt.scenarios.map((one) => (one === own ? { ...own, environment } : one));
  }
  const next = { ...model, tryIt };
  return { text: `${JSON.stringify(next, null, 2)}\n`, manifest: parseManifest(next) };
}

/** Why a model that nobody chose a place for is not published. */
export { placeProblem, reasonForNone };

export type PlacedModel = { assembly: Assembly; notes: string[]; places: { name: string; standsOn: string; why?: string }[] };

/** Reads a model with its places, and refuses one that cannot stand there. */
export const readPlaced = async (path: string, libraryDir = LIBRARY_DIR): Promise<PlacedModel> => placed(await readModel(path, libraryDir));

/** The same for the `assembly.json` next to a scene, out of the files that are published with it: a model alone is not checked otherwise. */
export async function checkNeighbor(read: (path: string, from?: 'library') => Promise<Buffer>): Promise<PlacedModel> {
  const { parts } = checkManifest((await read(MANIFEST)).toString('utf8'));
  // One after the other: the first that is too much stops it.
  for (const { file } of parts) await read(file);
  return placed(await modelFrom(MANIFEST, { manifest: read, mesh: read, read: async (path, from) => bufferOf(await read(path, from)) }));
}

async function placed(assembly: Assembly): Promise<PlacedModel> {
  const b3 = await loadBox3D();
  const doubts = assembly.places ? checkPlaces(b3, assembly) : [];
  const places = [...(assembly.places?.values() ?? [])].map(({ name, why, object, items }) => ({ name, standsOn: object.on === 'floor' ? 'the floor' : items.find(({ id }) => id === object.on)!.name, ...(why && { why }) }));
  return { assembly, notes: [...doubts, ...placeNotes(assembly), ...soleNotes(b3, assembly)], places };
}

/** What each scenario says, for an agent. */
export async function tryPlaced(assembly: Assembly): Promise<{ name: string; status: string; cause?: string; hand?: string[] }[]> {
  return (await runDesignChecks(assembly)).map(({ name, status, cause, hand }) => ({ name, status, ...(cause && { cause }), ...(hand && { hand: [firstOf(hand), ...hand.notes] }) }));
}

/** The files that a place names. What is of the library comes from there. `copies`: when it is gone, from the copy that a build has. */
export function placeReader(folder: string, libraryDir: string, { files = new Map<string, Buffer>(), copies = false } = {}): ReadFile {
  let total = 0;
  const keep = (path: string, file: Buffer) => {
    if (!files.has(path)) total += file.length;
    if (total > MAX_PLACE_BYTES) throw new Error(`The files of the places are over ${MAX_PLACE_BYTES / 1024 / 1024} MiB together.`);
    files.set(path, file);
    return bufferOf(file);
  };
  return async (path, from) => {
    const most = /\.glb$/i.test(path) ? MAX_BYTES.glb : MAX_BYTES.manifest;
    const own = async () => readCapped(await realPathIn(folder, path), most);
    if (from !== 'library') return keep(path, await own());
    const kept = async () => readCapped(await realPathIn(libraryDir, path.slice(LIBRARY.length)), most);
    return keep(path, await (copies ? kept().catch(own) : kept()));
  };
}

/**
 * Checks `assembly.json` and its meshes, lays what is printed on the plates of its printer, looks at what is around its lamps,
 * then runs every scenario in Box3D.
 * Gives 0 when all is well, and 1 when a scenario fails or is not sure, when no plate can hold a part, or when the model cannot be read.
 */
export async function checkModel(path: string, print: (line: string) => void = console.log, onResults?: (results: ScenarioResult[], notes: string[]) => void, libraryDir = LIBRARY_DIR): Promise<0 | 1> {
  let assembly: Assembly;
  let notes: string[];
  let places: PlacedModel['places'];
  try {
    ({ assembly, notes, places } = await readPlaced(path, libraryDir));
  } catch (error) {
    print(`FAIL  ${path}: ${(error as Error).message}`);
    return 1;
  }
  const { manifest } = assembly;
  print(`${manifest.name} (${path})`);
  print(`Manifest valid: ${manifest.parts.length} parts, ${manifest.joints.length} joints, ${manifest.loadZones.length} load zones.`);
  const fits = checkPrint(assembly, print);
  await checkLights(assembly, print);
  for (const { name, standsOn, why } of places) print(`Place: ${name}, on ${standsOn}.${why ? ` ${why}` : ''}`);
  for (const text of notes) print(`NOTE  ${text}`);
  const results = await runDesignChecks(assembly);
  onResults?.(results, notes);
  if (results.length === 0) {
    print('It has no scenario in `tryIt`: nothing was tested.');
    return fits ? 0 : 1;
  }
  const limit = (one: TryAssertion) => formatLimit(one);
  const rows = results.flatMap(({ name, status, durationS, assertions, expected }) => [
    [status, name, '', `${durationS.toFixed(1)} s in Box3D`],
    ...assertions.map((one) => [`  ${one.status}`, `  ${one.label}`, formatMeasure(one.metric, one.measured), limit(one)]),
    ...expected.map(({ status: own, label, measured, wanted }) => [`  ${own}`, `  ${label}`, measured, wanted]),
  ]);
  print('');
  table(rows).forEach((line) => print(line));
  print('');
  const failed = results.filter(({ status }) => status !== 'PASS');
  for (const { name, cause } of failed) print(`${name}: ${cause}`);
  for (const { name, hand } of results) {
    if (!hand) continue;
    const [worst] = hand.depths;
    print(`${name}: the hand is ${worst ? `${worst.mm.toFixed(2)} mm inside “${worst.name}” at most (${nameOfBone(worst.bone)}, ${worst.atS.toFixed(2)} s)` : 'inside nothing, at any time'}.`);
    print(`${name}: ${firstOf(hand)}`);
    for (const text of hand.notes) print(`NOTE  ${name}: ${text}`);
  }
  print(`${results.length - failed.length} / ${results.length} scenarios PASS`);
  return failed.length > 0 || !fits ? 1 : 0;
}

/** The plates of what is printed; false when a part is on none of them. */
function checkPrint(assembly: Assembly, print: (line: string) => void): boolean {
  if (!isPrinted(assembly.manifest)) return true;
  const { printer } = assembly.manifest.printSpec!;
  const { plates, tooLarge, moved } = planPlates(assembly, printer);
  const used = plates.filter(({ parts }) => parts.length > 0);
  print(`Print: ${count(used.reduce((sum, { parts }) => sum + parts.length, 0), 'part')} on ${count(used.length, 'plate')} of the ${PRINTERS[printer].label}.`);
  for (const text of tooLarge) print(`FAIL  ${text}`);
  for (const text of moved) print(`NOTE  ${text}`);
  return tooLarge.length === 0;
}

/** The lamps, those whose light does not get out, and what comes out in each filament and for each wall. */
async function checkLights(assembly: Assembly, print: (line: string) => void): Promise<void> {
  const report = await reportLight(assembly);
  if (!report) return;
  const { lamps, problems, wallMm, filaments } = report;
  const walls = new Set(wallMm ? [wallMm.thin, wallMm.thick] : []);
  print(`Lights: ${count(lamps, 'lamp')}${walls.size > 0 ? `, with light through walls of ${[...walls].join(' to ')} mm` : ''}.`);
  for (const text of problems) print(`NOTE  ${text}`);
  const compared = filaments.find(({ results }) => results.length > 0);
  if (!compared) return;
  const rows = filaments.map(({ name, numbers, results }) => [
    `  ${name}`,
    ...(typeof numbers === 'string' ? [numbers] : [...results.map((one) => ('unsure' in one ? 'unsure' : `${one.outPercent.toFixed(1)} %`)), [...new Set(numbers.map(({ status, wavelengthNm, source }) => `${status}, ${wavelengthNm} nm: ${source}`))].join(' + ')]),
  ]);
  // Those that were not measured are not in the way of the columns.
  const [measured, others] = [rows.filter((row) => row.length > 2), rows.filter((row) => row.length === 2)];
  table([['  Light out of the whole model (an estimate)', ...compared.results.map((one) => `${one.wallMm} mm`), ''], ...measured]).forEach((line) => print(line));
  print(`  ${OVERLAP}`);
  table(others).forEach((line) => print(line));
  // Under the name of the filament when it has a row of its own.
  const notes = new Map(filaments.flatMap(({ name, numbers }) => (typeof numbers === 'string' ? [] : numbers.flatMap(({ notes }) => (notes ? [[notes, name] as const] : [])))));
  for (const [text, name] of notes) print(`  ${name}: ${text}`);
}
