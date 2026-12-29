/// <reference types="node" />
/**
 * `pnpm workshop:mcp`: lets an agent check a model and publish it to the preview server. The Model Context Protocol over
 * the standard input and output, one JSON-RPC 2.0 message per line.
 */

import { constants } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openApp, type CheckModel } from '../scripts/app-modules.ts';
import { checkSize, inMiB, MAX_BYTES, newPathIn, PORT, readCapped, realPathIn, SLUG } from '../scripts/confined.ts';

const MANIFEST = 'assembly.json';
/** The newest first: it is the one for a client that asks for another. */
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const text = (description: string) => ({ type: 'string', description });
const TOOLS = [
  {
    name: 'workshop_publish',
    description: 'Checks assembly.json and its GLB meshes, publishes them under a name, and gives the address of the 3D preview. A build of the same name is replaced. At most 2 MiB for assembly.json, and 25 MiB for each mesh.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceDir: text('Folder with assembly.json and the meshes it names, all inside of it.'),
        slug: { ...text('Name of the build: a to z, 0 to 9, - and _, 64 characters at most.'), pattern: SLUG.source },
      },
      required: ['sourceDir', 'slug'],
      additionalProperties: false,
    },
  },
  {
    name: 'workshop_check',
    description: 'Runs every scenario of a model in the Box3D physics engine, and says which ones pass and why the others fail.',
    inputSchema: { type: 'object', properties: { manifestPath: text('Path of an assembly.json.') }, required: ['manifestPath'], additionalProperties: false },
  },
  {
    name: 'workshop_list',
    description: 'Lists the published builds and their addresses.',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
];

type Options = { buildsDir: string; /** The code of the app, only read when a tool needs it. */ app: () => Promise<Pick<CheckModel, 'checkModel' | 'readManifest' | 'readModel'>> };
type Arguments = Record<string, unknown>;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const urlOf = (slug: string) => `http://127.0.0.1:${PORT}/?build=${slug}`;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function stringIn(args: Arguments, name: string): string {
  const value = args[name];
  if (typeof value !== 'string' || value === '' || value.includes('\0')) throw new Error(`${name} must be a path.`);
  return value;
}

const kindOf = async (path: string) => {
  const found = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return found === null ? 'nothing' : found.isDirectory() ? 'folder' : 'other';
};

export function createWorkshopMcp({ buildsDir, app }: Options) {
  async function publish(args: Arguments) {
    const { slug } = args;
    if (typeof slug !== 'string' || !SLUG.test(slug)) throw new Error('slug must be 1 to 64 characters of a-z, 0-9, - and _, and start with a letter or a number.');
    const source = await realpath(stringIn(args, 'sourceDir'));
    if (!(await stat(source)).isDirectory()) throw new Error('sourceDir must be a folder.');

    // All that can be refused is refused here, before anything is written.
    const { readManifest, readModel } = await app();
    const { manifest: asked, text: json } = await readManifest(await realPathIn(source, MANIFEST));
    const files = new Map<string, string>();
    for (const { file } of asked.parts) {
      const from = await realPathIn(source, file);
      await checkSize(from, MAX_BYTES.glb);
      files.set(file, from);
    }

    await mkdir(buildsDir, { recursive: true });
    const target = join(buildsDir, slug);
    if ((await kindOf(target)) === 'other') throw new Error(`${slug} is taken by something that is not a build.`);

    // What is checked is the copy, so that nothing changes between the check and the publication.
    const staging = await mkdtemp(join(buildsDir, '.new-'));
    try {
      await writeFile(join(staging, MANIFEST), json, { flag: 'wx' });
      for (const [file, from] of files) await copyFile(from, await newPathIn(staging, file), constants.COPYFILE_EXCL);
      const { manifest } = await readModel(join(staging, MANIFEST));
      await chmod(staging, 0o755);
      await replace(staging, target);
      return { url: urlOf(slug), parts: manifest.parts.length, joints: manifest.joints.length, scenarios: manifest.tryIt?.scenarios.length ?? 0 };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  /** The old build stays until the new one is in its place. */
  async function replace(staging: string, target: string) {
    if ((await kindOf(target)) === 'nothing') return rename(staging, target);
    const aside = await mkdtemp(join(buildsDir, '.old-'));
    try {
      await rename(target, join(aside, 'build'));
      await rename(staging, target).catch(async (error) => {
        await rename(join(aside, 'build'), target);
        throw error;
      });
    } finally {
      await rm(aside, { recursive: true, force: true });
    }
  }

  async function check(args: Arguments) {
    const path = await realpath(stringIn(args, 'manifestPath'));
    // An error of the parser quotes the file: only a manifest is read.
    if (basename(path) !== MANIFEST) throw new Error(`manifestPath must be an ${MANIFEST}.`);
    const lines: string[] = [];
    let scenarios: { name: string; status: string; cause?: string }[] = [];
    const code = await (await app()).checkModel(
      path,
      (line) => lines.push(line),
      (results) => (scenarios = results.map(({ name, status, cause }) => ({ name, status, ...(cause && { cause }) }))),
    );
    return { ok: code === 0, scenarios, output: lines.join('\n') };
  }

  async function list() {
    const names = (await readdir(buildsDir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && SLUG.test(entry.name)).map(({ name }) => name);
    const builds = await Promise.all(
      names.sort().map(async (slug) => {
        try {
          const { name } = JSON.parse((await readCapped(await realPathIn(join(buildsDir, slug), MANIFEST), MAX_BYTES.manifest)).toString('utf8')) as { name?: unknown };
          return [{ slug, name: String(name), url: urlOf(slug) }];
        } catch {
          return [];
        }
      }),
    );
    return { builds: builds.flat() };
  }

  const RUN: Record<string, (args: Arguments) => Promise<unknown>> = { workshop_publish: publish, workshop_check: check, workshop_list: list };

  /** The answer to a message; null for a notification, which has none. */
  async function handle(request: unknown): Promise<object | null> {
    const id = isObject(request) && (typeof request.id === 'string' || typeof request.id === 'number') ? request.id : null;
    const answer = (result: unknown) => ({ jsonrpc: '2.0', id, result });
    const refuse = (code: number, reason: string) => ({ jsonrpc: '2.0', id, error: { code, message: reason } });
    if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string') return refuse(-32600, 'This is not a JSON-RPC 2.0 request.');
    if (!('id' in request)) return null;
    const params = isObject(request.params) ? request.params : {};
    switch (request.method) {
      case 'initialize':
        return answer({
          protocolVersion: PROTOCOLS.find((version) => version === params.protocolVersion) ?? PROTOCOLS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'workshop-mcp', version: '1.0.0' },
        });
      case 'ping':
        return answer({});
      case 'tools/list':
        return answer({ tools: TOOLS });
      case 'tools/call': {
        const run = typeof params.name === 'string' && Object.hasOwn(RUN, params.name) ? RUN[params.name] : undefined;
        if (!run) return refuse(-32602, `There is no tool ${JSON.stringify(params.name)}.`);
        try {
          const result = await run(isObject(params.arguments) ? params.arguments : {});
          return answer({ content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] });
        } catch (error) {
          return answer({ content: [{ type: 'text', text: message(error) }], isError: true });
        }
      }
      default:
        return refuse(-32601, `There is no method ${request.method}.`);
    }
  }
  return { handle };
}

/** The lines of a stream. One of more than `most` bytes gives null as soon as it is, and the rest of it is dropped as it comes. */
export async function* linesOf(input: AsyncIterable<Buffer>, most: number): AsyncGenerator<string | null, void> {
  let held: Buffer[] = [];
  let size = 0;
  let dropping = false;
  for await (const chunk of input) {
    for (let from = 0; from < chunk.length; ) {
      const end = chunk.indexOf(0x0a, from);
      const piece = chunk.subarray(from, end < 0 ? chunk.length : end);
      from += piece.length + 1;
      if (!dropping) {
        size += piece.length;
        if (size > most) {
          [held, dropping] = [[], true];
          yield null;
        } else held.push(piece);
      }
      if (end < 0) break;
      if (!dropping) yield Buffer.concat(held).toString('utf8');
      [held, size, dropping] = [[], 0, false];
    }
  }
  if (size > 0 && !dropping) yield Buffer.concat(held).toString('utf8');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // The standard output belongs to the protocol.
  console.log = console.error;
  let opened: ReturnType<typeof openApp> | undefined;
  const { handle } = createWorkshopMcp({
    buildsDir: process.env.WORKSHOP_BUILDS_DIR ?? fileURLToPath(new URL('../builds', import.meta.url)),
    app: async () => (await (opened ??= openApp())).load(),
  });
  const say = (answer: object) => process.stdout.write(`${JSON.stringify(answer)}\n`);
  for await (const line of linesOf(process.stdin, MAX_BYTES.line)) {
    if (line === null) {
      say({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `A message is at most ${inMiB(MAX_BYTES.line)}.` } });
      continue;
    }
    if (line.trim() === '') continue;
    let request: unknown;
    let answer: object | null;
    try {
      request = JSON.parse(line);
      answer = await handle(request);
    } catch {
      answer = { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'This is not JSON.' } };
    }
    if (answer) say(answer);
  }
  await (await opened)?.close();
}
