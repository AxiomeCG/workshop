/** The `scene.json` of a published build, and the next ones that take its place. */

import { loadScene, type LoadedScene, type ReadFile } from '../model/loadScene';
import { SCENE_FILE } from '../model/sceneFile';

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export type Opened = { scene: LoadedScene | null; notice?: string };

/** Everything comes from the folder of the build: the paths were checked with the scene. */
const readerOf = (folder: string): ReadFile => async (path) => {
  const response = await fetch(folder + path);
  if (!response.ok) throw new Error(`The server answered ${response.status}.`);
  return response.arrayBuffer();
};

async function textOf(folder: string, file = SCENE_FILE): Promise<string | null> {
  const response = await fetch(folder + file);
  const text = await response.text();
  // Static hosts often answer a missing file with their index page.
  return response.ok && !text.trimStart().startsWith('<') ? text : null;
}

/** Whether a file was taken away: the server says so. No answer, or a file that is wrong, says nothing of it. */
export async function isGone(folder: string, file: string): Promise<boolean> {
  try {
    const response = await fetch(folder + file);
    return response.status === 404 || (response.ok && (await response.text()).trimStart().startsWith('<'));
  } catch {
    return false;
  }
}

/** Null when the build has no scene. */
export async function openScene(folder: string): Promise<Opened | null> {
  try {
    if ((await textOf(folder)) === null) return null;
  } catch {
    return null;
  }
  try {
    return { scene: await loadScene(readerOf(folder)) };
  } catch (error) {
    return { scene: null, notice: `This scene could not be opened.\n${message(error)}` };
  }
}

const REVISION_FILE = '.revision.json';

/** What tells one publication from the next, whichever of its files has changed. A build from before that has its two main files for it. Null when nothing answers. */
export async function revisionOf(folder: string): Promise<string | null> {
  const read = (file: string) => textOf(folder, file).catch(() => null);
  const revision = await read(REVISION_FILE);
  if (revision !== null) return revision;
  const files = await Promise.all([read(SCENE_FILE), read('assembly.json')]);
  return files.every((text) => text === null) ? null : JSON.stringify(files);
}

const LOOK_MS = 2500;

/** Looks now and then whether the build was published again, while the page is seen. `shown` is the revision on screen, and follows. Gives the way to stop. */
export function followBuild(folder: string, shown: { current: string | null }, onNext: () => void): () => void {
  let stopped = false;
  const look = async () => {
    if (document.hidden) return;
    const revision = await revisionOf(folder);
    if (stopped || revision === null || revision === shown.current) return;
    shown.current = revision;
    onNext();
  };
  const timer = setInterval(() => void look(), LOOK_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
