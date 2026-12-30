import type { BufferGeometry } from 'three';
import { fallbackNightstand } from '../demos/fallbackNightstand';
import { parseManifest, type Manifest } from './assemblySchema';
import type { Grip } from './handScript';
import { loadGrips, loadPlaces, type LoadedPlace } from './loadPlace';
import type { ReadFile } from './loadScene';
import { loadGlb, parseGlb, staysInFolder } from './meshLoader';

export type Assembly = {
  manifest: Manifest;
  /** One geometry per part id, in meters, baked at its assembled place (Y up, floor at 0). */
  geometries: Map<string, BufferGeometry>;
  /** The described places it is tried in, by the key of `environmentOf`. */
  places?: Map<string, LoadedPlace>;
  /** Of the library, for the hands of its scenarios. */
  grips?: Map<string, Grip>;
  source: 'bundle' | 'built-in' | 'local' | 'classcad';
  /** Something the user should know about what is on screen. */
  notice?: string;
};

type Loaders = {
  fetcher?: (url: string) => Promise<Response>;
  loadMesh?: (url: string) => Promise<BufferGeometry>;
  /** For what a place names, by its path from the folder of the model. */
  read?: ReadFile;
};

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

async function loadMeshes(manifest: Manifest, load: (file: string) => Promise<BufferGeometry>) {
  const geometries = new Map<string, BufferGeometry>();
  const missing: string[] = [];
  await Promise.all(
    manifest.parts.map(async (part) => {
      try {
        geometries.set(part.id, await load(part.file));
      } catch {
        missing.push(part.id);
      }
    }),
  );
  if (missing.length > 0) throw new Error(`Missing or unreadable meshes: ${missing.sort().join(', ')}.`);
  return geometries;
}

/** A model whose meshes are drawn by the app: new ones each time, as whoever shows them frees them. */
export function proceduralAssembly({ manifest, createGeometry }: { manifest: Manifest; createGeometry: (partId: string) => BufferGeometry }, notice?: string): Assembly {
  return {
    manifest: parseManifest(manifest),
    geometries: new Map(manifest.parts.map((part) => [part.id, createGeometry(part.id)])),
    source: 'built-in',
    notice,
  };
}

export const builtInAssembly = (notice?: string): Assembly => proceduralAssembly(fallbackNightstand, notice);

const PREVIEW = `Using built-in ${fallbackNightstand.manifest.name} preview.`;

/** Loads a bundle (`assembly.json` and its GLBs); shows the built-in nightstand when it is not complete. */
export async function loadAssembly(
  url: string,
  { fetcher = fetch, loadMesh = loadGlb, read }: Loaders = {},
): Promise<Assembly> {
  try {
    const response = await fetcher(url);
    const text = await response.text();
    // Static hosts often answer a missing file with their index page.
    if (!response.ok || text.trimStart().startsWith('<')) return builtInAssembly(PREVIEW);
    const manifest = parseManifest(JSON.parse(text));
    manifest.parts.forEach(({ file }, i) => {
      if (!staysInFolder(file)) throw new Error(`assembly.json: parts[${i}].file must stay in the folder of the bundle ("${file}" does not).`);
    });
    const folder = url.slice(0, url.lastIndexOf('/') + 1);
    const fromFolder: ReadFile = async (path) => {
      const file = await fetcher(folder + path);
      if (!file.ok) throw new Error(`The server answered ${file.status}.`);
      return file.arrayBuffer();
    };
    // First: they say when it is all too much.
    const places = await loadPlaces(manifest, read ?? fromFolder);
    const grips = await loadGrips(manifest, read ?? fromFolder);
    const geometries = await loadMeshes(manifest, (file) => loadMesh(folder + file));
    return { manifest, geometries, source: 'bundle', ...(places.size > 0 && { places }), ...(grips.size > 0 && { grips }) };
  } catch (error) {
    return builtInAssembly(`${PREVIEW} ${message(error)}`);
  }
}

const DEFAULT_BUNDLE = 'demos/nightstand/assembly.json';

/** Loads the first demo of the registry (`demos/index.json`), relative to the page. */
export async function loadDefaultAssembly(): Promise<Assembly> {
  let bundle = DEFAULT_BUNDLE;
  try {
    const registry = (await (await fetch('demos/index.json')).json()) as { demos?: { manifest?: unknown }[] };
    const first = registry.demos?.[0]?.manifest;
    if (typeof first === 'string') bundle = first;
  } catch {
    // Without a registry, the default bundle is tried.
  }
  return loadAssembly(bundle);
}

/** Opens a bundle the user picked from disk; throws a readable error when it is not complete. */
export async function openLocalBundle(files: File[]): Promise<Assembly> {
  const json = files.find((file) => file.name.toLowerCase().endsWith('.json'));
  if (!json) throw new Error('Select the assembly.json together with its .glb files.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(await json.text());
  } catch {
    throw new Error(`${json.name} is not valid JSON.`);
  }
  const manifest = parseManifest(parsed);
  const byName = new Map(files.map((file) => [file.name.toLowerCase(), file]));
  const read: ReadFile = async (path) => {
    // The files of the library all have the same names.
    const file = path.startsWith('library/') ? undefined : byName.get(path.split('/').pop()!.toLowerCase());
    if (!file) throw new Error(`${path} was not selected.`);
    return file.arrayBuffer();
  };
  const places = await loadPlaces(manifest, read);
  const grips = await loadGrips(manifest, read);
  const geometries = await loadMeshes(manifest, async (path) => parseGlb(await read(path)));
  return { manifest, geometries, source: 'local', ...(places.size > 0 && { places }), ...(grips.size > 0 && { grips }) };
}
