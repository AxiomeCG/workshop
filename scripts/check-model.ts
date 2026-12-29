/// <reference types="node" />
/** `pnpm check:model <assembly.json>`: see `src/cli/checkModel.ts`. */

import { openApp } from './app-modules.ts';

const [path] = process.argv.slice(2);
if (!path) {
  console.error('Usage: pnpm check:model <path to assembly.json>');
  process.exit(1);
}
const app = await openApp();
try {
  process.exitCode = await (await app.load()).checkModel(path);
} finally {
  await app.close();
}
