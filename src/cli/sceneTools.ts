/// <reference types="node" />
/** The scenes and the library on the disk: what the tools of the agent do. */

import { chmod, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { MAX_BYTES, newPathIn, readCapped, realPathIn } from '../../scripts/confined';
import { parseManifest } from '../model/assemblySchema';
import { Matrix4, Vector3 } from 'three';
import { loadPlace, loadPlaces, releasePlaces, type LoadedPlace } from '../model/loadPlace';
import { buildScene, loadScene, releaseScene, turnOf, type LoadedScene, type ReadFile } from '../model/loadScene';
import { LIBRARY } from '../model/meshLoader';
import { elementFolder, exampleScene, libraryRef, NAME, parseElement, parseScene, SCENE_FILE, SceneError, type LibraryElement, type Param } from '../model/sceneFile';
import { loadBox3D } from '../physics/box3dWorld';
import { runScene, type SceneReport } from '../physics/scenePlay';
import { checkPlaces } from '../physics/placeCheck';
import { checkNeighbor, readPlaced } from './checkModel';
import { pictureOf } from './elementImage';

const MIB = 1024 * 1024;
/** All the files of one scene. */
const MAX_SCENE_BYTES = 100 * MIB;
const STATE_FILE = 'state.json';
const MANIFEST = 'assembly.json';

const bufferOf = (file: Buffer) => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Reads what a scene names: its own files from its folder, and its elements from the library. Keeps each, to publish what was checked and nothing else. */
function readerOf(folder: string, libraryDir: string): { read: ReadFile; file: (path: string, from?: 'library') => Promise<Buffer>; files: Map<string, Buffer> } {
  const files = new Map<string, Buffer>();
  let total = 0;
  const read = async (path: string, from?: 'library') => {
    const known = files.get(path);
    if (known) return known;
    const real = from === 'library' ? await realPathIn(libraryDir, path.slice(LIBRARY.length)) : await realPathIn(folder, path);
    const file = await readCapped(real, /\.glb$/i.test(path) ? MAX_BYTES.glb : MAX_BYTES.manifest);
    total += file.length;
    if (total > MAX_SCENE_BYTES) throw new Error(`The files of the scene are over ${MAX_SCENE_BYTES / MIB} MiB together.`);
    files.set(path, file);
    return file;
  };
  return { read: async (path, from) => bufferOf(await read(path, from)), file: read, files };
}

export type TriedScene = { name: string; report: SceneReport; files: Map<string, Buffer> };

const play = async (scene: LoadedScene) => runScene(await loadBox3D(), scene);

/** Checks and plays the `scene.json` of a folder. A model next to it goes along, also when nothing in the scene is made of it. */
export async function tryScene(sourceDir: string, libraryDir: string): Promise<TriedScene> {
  const folder = await realpath(sourceDir);
  const { read, file, files } = readerOf(folder, libraryDir);
  const scene = await loadScene(read);
  try {
    if ((await readdir(folder)).includes(MANIFEST)) releasePlaces((await checkNeighbor(file)).assembly.places);
    return { name: scene.name, report: await play(scene), files };
  } finally {
    releaseScene(scene);
  }
}

type State = { state: 'kept' | 'retired'; why?: string };
export type Found = { use: string; /** Something to put in a scene or in a place, or a whole place for `tryIt`. */ kind: 'thing' | 'place' | 'grip'; name: string; description: string; state: State['state']; why?: string; versions: number[]; params: Record<string, Param>; rights?: string; folder: string };

const versionsOf = async (libraryDir: string, id: string): Promise<number[]> =>
  (await readdir(join(libraryDir, id), { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && /^[1-9]\d{0,3}$/.test(entry.name)).map(({ name }) => Number(name)).sort((a, b) => a - b);

const readElement = async (libraryDir: string, id: string, version: number): Promise<LibraryElement> =>
  parseElement((await readCapped(await realPathIn(libraryDir, `${id}/${version}/element.json`), MAX_BYTES.manifest)).toString('utf8'), { id, version });

const stateOf = async (libraryDir: string, id: string): Promise<State> => {
  const { state, why } = JSON.parse((await readCapped(await realPathIn(libraryDir, `${id}/${STATE_FILE}`), 4096)).toString('utf8')) as State;
  return { state: state === 'kept' ? 'kept' : 'retired', ...(why && { why }) };
};

/** The newest version of each element with these words in it; without words, all of them. What was retired is only told by its name. */
export async function searchLibrary(libraryDir: string, query = ''): Promise<{ elements: Found[]; problems: string[] }> {
  const ids = (await readdir(libraryDir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && NAME.test(entry.name)).map(({ name }) => name).sort();
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const elements: Found[] = [];
  const problems: string[] = [];
  for (const id of ids) {
    try {
      const versions = await versionsOf(libraryDir, id);
      const version = versions.at(-1);
      if (version === undefined) continue;
      const { state, why } = await stateOf(libraryDir, id);
      const { name, description, params = {}, rights, place, grip } = await readElement(libraryDir, id, version);
      const text = `${id} ${name} ${description}${grip ? ' grip hand' : ''}`.toLowerCase();
      if (state === 'retired' ? words.length !== 1 || words[0] !== id : !words.every((word) => text.includes(word))) continue;
      elements.push({ use: `${id}@${version}`, kind: place ? 'place' : grip ? 'grip' : 'thing', name, description, state, ...(why && { why }), versions, params, rights, folder: join(libraryDir, id, String(version)) });
    } catch (error) {
      problems.push(`${id}: ${message(error)}`);
    }
  }
  return { elements, problems };
}

/** Keys in the same order, to see if two are the same. */
const plain = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(plain) : typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, plain(one)])) : value;
const sameItem = (a: unknown, b: unknown) => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

export type Kept = { use: string; folder: string; report?: SceneReport; notes?: string[] };

/**
 * Puts a draft of a scene in the library, for good: its example is played first, and must do what it expects. A version is
 * never written again: a change makes the next one, and the scenes that name the old one keep it.
 */
export async function keepElement(sourceDir: string, id: string, libraryDir: string, newVersion = false): Promise<Kept> {
  const folder = await realpath(sourceDir);
  const { read } = readerOf(folder, libraryDir);
  if ((await readdir(folder)).includes(MANIFEST)) {
    const { tryIt } = parseManifest(JSON.parse(Buffer.from(await read(MANIFEST)).toString('utf8')));
    if (tryIt?.places && Object.hasOwn(tryIt.places, id)) return keepPlace(folder, id, libraryDir, newVersion);
    if (!(await readdir(folder)).includes(SCENE_FILE)) throw new SceneError([`tryIt.places: there is no place "${id}" in ${MANIFEST}. ${tryIt?.places ? `There is ${Object.keys(tryIt.places).join(', ')}.` : `To keep one, describe it there under a name, and use that name as the \`environment\`.`}`]);
  }
  const scene = parseScene(Buffer.from(await read(SCENE_FILE)).toString('utf8'));
  const drafts = scene.elements ?? {};
  if (!Object.hasOwn(drafts, id)) throw new SceneError([`elements: there is no draft "${id}". There ${Object.keys(drafts).length > 0 ? `is ${Object.keys(drafts).join(', ')}` : 'are none'}.`]);
  const draft = drafts[id]!;
  if (!draft.rights) throw new SceneError([`elements.${id}.rights: is needed to keep it. Who made it, and who may use it?`]);
  if (!draft.example?.expect?.length) throw new SceneError([`elements.${id}.example: is needed to keep it: a small scene with \`"use": "${id}"\`, and what is expected in \`expect\`. It is its test.`]);

  const version = await nextVersion(libraryDir, id, newVersion, draft.item ?? draft.place);

  const alone = exampleScene(id, draft);
  if (!alone.items.some((item) => 'use' in item && item.use === id)) throw new SceneError([`elements.${id}.example.items: must have an item with \`"use": "${id}"\`.`]);
  const example = parseScene(JSON.stringify(alone));
  const meshes = new Set<string>();
  const loaded = await buildScene(example, (path, from) => {
    if (from !== 'library') meshes.add(path);
    return read(path, from);
  });
  let report: SceneReport;
  let picture: Buffer;
  try {
    const own = loaded.items.find(({ from }) => from?.use === id)!;
    if (own.model) throw new SceneError([`elements.${id}.item.model: a whole model is a project, and stays in its own folder. Keep what is made of shapes and meshes.`]);
    report = await play(loaded);
    if (!report.ok) {
      const failed = report.expected.filter(({ status }) => status !== 'PASS');
      throw new Error(`Its example does not do what it expects, so it is not kept. ${failed.map(({ label, measured, wanted }) => `${label}: ${measured}, wanted ${wanted}.`).join(' ')}`);
    }
    picture = pictureOf(own.pieces);
  } finally {
    releaseScene(loaded);
  }

  return { use: `${id}@${version}`, folder: await store(libraryDir, { schemaVersion: '1.0', id, version, ...draft }, picture, meshes, read), report };
}

/** The folder of an element, to write in: a real one, right in the library. Null when there is none yet. */
async function folderOf(libraryDir: string, id: string): Promise<string | null> {
  const path = join(await realpath(libraryDir), id);
  const found = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (found && !found.isDirectory()) throw new Error(`“${id}” of the library is not a folder of its own, but a link or a file: nothing is written there.`);
  return found && path;
}

/** A new file that takes the place of the old one: when that is a link, the link goes, and what it leads to stays as it is. */
async function writeState(folder: string, state: State): Promise<void> {
  const staging = await mkdtemp(join(folder, '.new-'));
  try {
    await writeFile(join(staging, STATE_FILE), `${JSON.stringify(state)}\n`, { flag: 'wx' });
    await rename(join(staging, STATE_FILE), join(folder, STATE_FILE));
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

/** The number it gets. Refuses what is there already. */
async function nextVersion(libraryDir: string, id: string, newVersion: boolean, what: unknown): Promise<number> {
  await mkdir(libraryDir, { recursive: true });
  await folderOf(libraryDir, id);
  const versions = await versionsOf(libraryDir, id);
  if (versions.length > 0 && !newVersion) throw new Error(`"${id}" is in the library already: use "${id}@${versions.at(-1)}", or ask for a new version of it.`);
  if (versions.length === 0 && newVersion) throw new Error(`"${id}" is not in the library yet: there is nothing to make a new version of.`);
  for (const { use } of (await searchLibrary(libraryDir)).elements) {
    const known = libraryRef(use)!;
    const { item, place, grip } = await readElement(libraryDir, known.id, known.version);
    if (sameItem(item ?? place ?? grip, what)) throw new Error(`The same ${place ? 'place' : 'thing'} is in the library already: use "${use}".`);
  }
  return (versions.at(-1) ?? 0) + 1;
}

/** Writes an element with its picture and its files, all at once, and gives its folder. `test` opens it from there first: what throws is not kept. */
async function store(libraryDir: string, element: LibraryElement, picture: Buffer, files: Iterable<string>, read: ReadFile, test?: (folder: string) => Promise<void>): Promise<string> {
  const { id, version } = element;
  if (!(await folderOf(libraryDir, id))) await mkdir(join(await realpath(libraryDir), id));
  const folder = (await folderOf(libraryDir, id))!;
  const staging = await mkdtemp(join(folder, '.new-'));
  try {
    for (const path of files) await writeFile(await newPathIn(staging, path), Buffer.from(await read(path)), { flag: 'wx' });
    await writeFile(join(staging, 'element.json'), `${JSON.stringify(element, null, 2)}\n`, { flag: 'wx' }).catch((error: NodeJS.ErrnoException) => {
      throw error.code === 'EEXIST' ? new Error('element.json is the name of its own file in the library: give the model another one.') : error;
    });
    await writeFile(join(staging, 'image.png'), picture, { flag: 'wx' });
    await test?.(staging);
    await chmod(staging, 0o755);
    await rename(staging, join(folder, String(version))).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOTEMPTY' && error.code !== 'EEXIST') throw error;
      throw new Error(`${id}@${version} was kept by somebody else at the same moment, and yours was not. Read that one: if yours is still of use, ask for a new version again.`);
    });
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
  await writeState(folder, { state: 'kept' });
  return join(libraryDir, id, String(version));
}

/** Keeps a place of a model, that is described in its `tryIt.places`. Its test is that the model stands there. */
async function keepPlace(folder: string, id: string, libraryDir: string, newVersion: boolean): Promise<Kept> {
  const { assembly, notes } = await readPlaced(join(folder, MANIFEST), libraryDir);
  try {
    const place = assembly.manifest.tryIt!.places![id]!;
    const at = `tryIt.places.${id}`;
    if ('use' in place) throw new SceneError([`${at}: is ${place.use} of the library already.`]);
    const loaded = assembly.places?.get(id);
    if (!loaded) throw new SceneError([`${at}: must be the \`environment\` of the model or of a scenario: that it stands there is the test of the place.`]);
    const { name, description, rights, params, ...rest } = place;
    if (!description) throw new SceneError([`${at}.description: is needed to keep it: the words by which it is found.`]);
    if (!rights) throw new SceneError([`${at}.rights: is needed to keep it. Who made it, and who may use it?`]);
    const version = await nextVersion(libraryDir, id, newVersion, rest);
    const element = parseElement(JSON.stringify({ schemaVersion: '1.0', id, version, name, description, rights, params, place: rest }), { id, version });
    const { read } = readerOf(folder, libraryDir);
    // What it reads is what it needs: its meshes, its models and their parts.
    const files = new Set<string>();
    const { manifest } = assembly;
    releasePlaces(new Map([[id, await loadPlace(place, manifest, (path, from) => {
      if (from !== 'library') files.add(path);
      return read(path, from);
    }, `${at}.`)]]));
    const use = `${id}@${version}`;
    /** The same model, there, with nothing but what the library has. */
    const opens = async (staging: string) => {
      const kept = elementFolder({ id, version });
      const alone = { ...manifest, tryIt: { environment: use, scenarios: [{ id: 'rest', name: 'At rest', description: '', actions: [], assertions: [] }] } };
      const places = await loadPlaces(alone, async (path) => bufferOf(path.startsWith(kept) ? await readCapped(await realPathIn(staging, path.slice(kept.length)), MAX_BYTES.glb) : await readCapped(await realPathIn(libraryDir, path.slice(LIBRARY.length)), MAX_BYTES.glb)));
      try {
        checkPlaces(await loadBox3D(), { ...assembly, manifest: alone, places });
      } finally {
        releasePlaces(places);
      }
    };
    return { use, folder: await store(libraryDir, element, pictureOf(piecesIn(loaded)), files, read, opens), notes };
  } finally {
    releasePlaces(assembly.places);
  }
}

/** All that is in a place, where it stands. */
const piecesIn = ({ items }: LoadedPlace) =>
  items.flatMap(({ atM, turnDeg, pieces }) => {
    const there = new Matrix4().compose(new Vector3(...atM), turnOf(turnDeg), new Vector3(1, 1, 1));
    return pieces.map((piece) => ({ ...piece, geometry: piece.geometry.clone().applyMatrix4(there) }));
  });

/** It is not proposed any more. Its versions stay: the scenes that use them still work. */
export async function retireElement(id: string, why: string, libraryDir: string): Promise<void> {
  if (!NAME.test(id) || (await versionsOf(libraryDir, id)).length === 0) throw new Error(`"${id}" is not in the library.`);
  await writeState((await folderOf(libraryDir, id))!, { state: 'retired', why: why.slice(0, 300) });
}
