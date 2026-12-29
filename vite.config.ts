import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';

/**
 * `public/kit` and its `hardware` folder are optional. Without them, the build gets an empty list of assets, so that the
 * page never asks for a file that is not there. A kit that is added to `dist` later takes its place.
 */
const emptyKit = (): Plugin => ({
  name: 'empty-kit',
  apply: 'build',
  generateBundle() {
    for (const list of ['kit/manifest.json', 'kit/hardware/manifest.json']) {
      if (!existsSync(`public/${list}`)) this.emitFile({ type: 'asset', fileName: list, source: '{ "assets": [] }\n' });
    }
  },
});

export default defineConfig({
  // Relative URLs, so that `dist` can be hosted under any path.
  base: './',
  plugins: [react(), emptyKit()],
  resolve: {
    dedupe: ['react', 'react-dom', 'three'],
  },
  build: {
    target: 'es2022',
    // three and the ClassCAD SDK are large.
    chunkSizeWarningLimit: 1500,
  },
});
