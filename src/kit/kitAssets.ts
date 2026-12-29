/**
 * The files of the kit: `kit/manifest.json` lists them, `kit/actors` and `kit/tools` hold them. All of it is optional.
 * Whoever asks for a file that is not there gets null, and draws the thing itself.
 */

import { LoadingManager, Mesh, SkinnedMesh, Texture, type AnimationClip, type Material, type Object3D } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { Vec3 } from '../model/assemblySchema';

/** A copy that moves alone. Its meshes and materials belong to the library, which frees them; its bones do not, see `freeSkeletons`. */
export type KitModel = { scene: Object3D; clips: AnimationClip[]; anchors: Record<string, Vec3> };

type LoadedFile = { scene: Object3D; animations: AnimationClip[] };
export type Entry = { id: string; url: string; anchors: Record<string, Vec3> };
/** A list of files: where it is, and what in it counts. */
export type KitSource = { manifest: string; entries: (manifest: unknown) => Entry[] };
export type Loaders = {
  fetcher?: (url: string) => Promise<Response>;
  loadModel?: (url: string) => Promise<LoadedFile>;
};

const FOLDER = 'kit/';

/** The assets of a manifest, whatever the name of the list they are in and what is written before their folder. */
function entriesOf(manifest: unknown): Entry[] {
  const lists = Object.values((manifest ?? {}) as Record<string, unknown>).filter(Array.isArray) as unknown[][];
  return lists.flat().flatMap((one) => {
    const { id, file, anchors } = (one ?? {}) as { id?: unknown; file?: unknown; anchors?: Record<string, Vec3> };
    const path = typeof file === 'string' ? file.match(/(?:actors|tools)\/[^/]+\.glb$/)?.[0] : undefined;
    return typeof id === 'string' && path ? [{ id, url: FOLDER + path, anchors: anchors ?? {} }] : [];
  });
}

const KIT: KitSource = { manifest: `${FOLDER}manifest.json`, entries: entriesOf };

function free({ scene }: LoadedFile) {
  const found = new Set<{ dispose: () => void }>();
  scene.traverse((node) => {
    if (!(node instanceof Mesh)) return;
    found.add(node.geometry);
    if (node instanceof SkinnedMesh) found.add(node.skeleton);
    for (const material of [node.material].flat() as Material[]) {
      found.add(material);
      for (const value of Object.values(material)) if (value instanceof Texture) found.add(value);
    }
  });
  for (const one of found) one.dispose();
}

/** Each copy of a file has bones of its own, and the renderer keeps them in a texture: whoever has the copy frees them. */
export function freeSkeletons(copy: Object3D): void {
  copy.traverse((node) => {
    if (node instanceof SkinnedMesh) node.skeleton?.dispose();
  });
}

/** A file may name others, for its points or its pictures: only those of the kit, or what it carries itself. */
function onlyFromKit(url: string): string {
  if (/^(blob|data):/i.test(url)) return url;
  const page = document.baseURI;
  const folder = new URL(FOLDER, page).href;
  // `..` is refused as it is written: the address of a page hides it.
  const inside = !/(^|[/\\])(\.|%2e){2}([/\\]|%2f|%5c|$)/i.test(url) && URL.canParse(url, page) && new URL(url, page).href.startsWith(folder);
  if (!inside) throw new Error(`${url} is outside of the kit, and is not loaded.`);
  return url;
}

export const createKitLoader = (): GLTFLoader => new GLTFLoader(new LoadingManager().setURLModifier(onlyFromKit));

export class KitLibrary {
  private readonly fetcher: (url: string) => Promise<Response>;
  private readonly loadModel: (url: string) => Promise<LoadedFile>;
  private readonly source: KitSource;
  private entries: Promise<Entry[]> | null = null;
  private files = new Map<string, Promise<LoadedFile | null>>();

  constructor({ fetcher = (url) => fetch(url), loadModel = (url) => createKitLoader().loadAsync(url) }: Loaders = {}, source = KIT) {
    this.fetcher = fetcher;
    this.loadModel = loadModel;
    this.source = source;
  }

  /** A file is loaded when it is first asked for, and kept until `dispose`. */
  async open(id: string): Promise<KitModel | null> {
    const { files } = this;
    this.entries ??= this.readManifest();
    const entry = (await this.entries).find((candidate) => candidate.id === id);
    if (!entry || files !== this.files) return null;
    let file = files.get(id);
    if (!file) files.set(id, (file = this.read(entry)));
    const loaded = await file;
    // Freed while it was on its way.
    if (!loaded || files !== this.files) return null;
    return { scene: clone(loaded.scene), clips: loaded.animations, anchors: entry.anchors };
  }

  /** Frees every file, also those still to come. The next `open` starts again. */
  dispose(): void {
    const { files } = this;
    this.files = new Map();
    for (const file of files.values()) void file.then((loaded) => loaded && free(loaded));
  }

  private async readManifest(): Promise<Entry[]> {
    try {
      const response = await this.fetcher(this.source.manifest);
      const text = await response.text();
      // Static hosts often answer a missing file with their index page.
      return response.ok && !text.trimStart().startsWith('<') ? this.source.entries(JSON.parse(text)) : [];
    } catch {
      return [];
    }
  }

  private async read({ id, url }: Entry): Promise<LoadedFile | null> {
    try {
      return await this.loadModel(url);
    } catch (error) {
      console.warn(`The kit lists ${id}, but ${url} cannot be read.`, error);
      return null;
    }
  }
}
