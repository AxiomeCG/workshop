/// <reference types="node" />
/** `pnpm workshop:serve`: the built app, and under `/builds/` what `workshop_publish` put there. For this machine only. */

import { createReadStream } from 'node:fs';
import { lstat, realpath, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT, realPathIn, SLUG } from './confined.ts';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};
const BUILDS = '/builds/';

type Options = { distDir: string; buildsDir: string; port?: number };

/** The file of an address; throws for anything that is not a file of one of the two folders. */
async function fileFor(path: string, { distDir, buildsDir }: Options): Promise<{ file: string; size: number }> {
  const file = path.startsWith(BUILDS) ? await fileOfBuild(buildsDir, path.slice(BUILDS.length)) : await realPathIn(distDir, path === '/' ? 'index.html' : path.slice(1));
  const found = await stat(file);
  if (!found.isFile()) throw new Error('Not a file.');
  return { file, size: found.size };
}

/** A build only gives what is in its own folder: no link to another build, no symlinked slug, and nothing of one that is being made. */
async function fileOfBuild(buildsDir: string, path: string): Promise<string> {
  const slug = path.split('/', 1)[0]!;
  if (!SLUG.test(slug)) throw new Error('Not a build.');
  const slugPath = join(await realpath(buildsDir), slug);
  const info = await lstat(slugPath);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Not a build.');
  return realPathIn(slugPath, path.slice(slug.length + 1));
}

export function serveWorkshop(options: Options): Promise<Server> {
  const server = createServer((request, response) => {
    const refuse = (status: number) => {
      response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(status === 404 ? 'Not found' : 'Bad request');
    };
    if (request.method !== 'GET' && request.method !== 'HEAD') return refuse(400);
    let path: string;
    try {
      path = decodeURIComponent((request.url ?? '/').split(/[?#]/, 1)[0]!);
    } catch {
      return refuse(400);
    }
    if (!path.startsWith('/') || path.includes('\0')) return refuse(400);
    fileFor(path, options).then(
      ({ file, size }) => {
        response.writeHead(200, {
          'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
          'content-length': size,
          // A build is published again under the same name.
          'cache-control': 'no-cache',
          'x-content-type-options': 'nosniff',
        });
        if (request.method === 'HEAD') return response.end();
        createReadStream(file).on('error', () => response.destroy()).pipe(response);
      },
      () => refuse(404),
    );
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(options.port ?? PORT, '127.0.0.1', () => done(server));
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const inRepo = (name: string) => fileURLToPath(new URL(`../${name}`, import.meta.url));
  const port = Number(process.env.WORKSHOP_PORT ?? PORT);
  await serveWorkshop({ distDir: inRepo('dist'), buildsDir: process.env.WORKSHOP_BUILDS_DIR ?? inRepo('builds'), port });
  console.log(`Workshop on http://127.0.0.1:${port}/`);
}
