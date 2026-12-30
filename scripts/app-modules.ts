/// <reference types="node" />
/** The sources of the app in Node, read by Vite as they are. */

import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

export type CheckModel = typeof import('../src/cli/checkModel');
export type SceneTools = typeof import('../src/cli/sceneTools');

export async function openApp(): Promise<{ load: () => Promise<CheckModel>; loadScenes: () => Promise<SceneTools>; close: () => Promise<void> }> {
  const vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    configFile: false,
    appType: 'custom',
    logLevel: 'error',
    // It only reads files: no port, no watching.
    server: { middlewareMode: true, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  return {
    load: async () => (await vite.ssrLoadModule('/src/cli/checkModel.ts')) as CheckModel,
    loadScenes: async () => (await vite.ssrLoadModule('/src/cli/sceneTools.ts')) as SceneTools,
    close: () => vite.close(),
  };
}
