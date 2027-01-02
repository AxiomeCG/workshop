/// <reference types="node" />
/**
 * `pnpm workshop:mcp`: lets an agent check a model and publish it to the preview server. The Model Context Protocol over
 * the standard input and output, one JSON-RPC 2.0 message per line.
 */

import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, copyFile, cp, lstat, mkdir, mkdtemp, readdir, realpath, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openApp, type CheckModel, type SceneTools } from '../scripts/app-modules.ts';
import { checkSize, inMiB, MAX_BYTES, newPathIn, PORT, readCapped, realPathIn, SLUG } from '../scripts/confined.ts';

const MANIFEST = 'assembly.json';
const SCENE = 'scene.json';
/** No author can name a file like this one. The page looks at it to know when to read the build again. */
const REVISION = '.revision.json';
/** The newest first: it is the one for a client that asks for another. */
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** The walls one may ask about: from one line of the nozzle to a thick block. */
const WALL_MM = { min: 0.4, max: 30, most: 12 };

const text = (description: string) => ({ type: 'string', description });
const TOOLS = [
  {
    name: 'workshop_publish',
    description: 'Publishes a model in the place where it is used. Before the first try, describe that place in `tryIt.environment` of its assembly.json, without being asked, with two or three scenarios of what really happens there: docs/places.md of the Workshop repository says how. Without a described place ("grid" is none), it is refused, unless `tryIt.neutral` says in a sentence why no place would change how it is judged: that sentence is shown on screen and comes back as `neutral`, to pass on. What somebody does to it (pushes it, holds it, turns a handle) is a `hand` of the scenario, which really touches: docs/hands.md. Then checks assembly.json and its GLB meshes, publishes them under a name, and gives the address of the 3D preview. A build of the same name is replaced. At most 2 MiB for assembly.json, and 25 MiB for each mesh. A 3D print is laid out on as many plates as it takes; `print` on a part may give the side it lies on (`down`) and its `plate`. `lights` (positionM, kelvin, lumens, the way they `aim`, the partId they are in) and `optics` on a material (`not measured`, a filament of the library, or numbers with their source) give Try it a light test, in a lit and in a dark room, that compares filaments and walls. `notes` says what is missing or only drawn: act on it, or pass it on.',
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
    description: 'Runs every scenario of a model in the Box3D physics engine, in its place, and says which ones pass and why the others fail: show a failure, do not hide it. A model that cannot stand where its place puts it is refused, with what to change. `notes` says what is missing or only drawn. With a `hand` in a scenario, it measures at every step how deep the hand is in what it touches: over 1 mm fails, with the finger, the part, the moment and the depth, and so does a hand that holds nothing. For a 3D print, it also counts the plates, and names each part that is too large or too tall for its printer: `ok` is then false. For a model with `lights`, it gives how thick the walls are that light comes through and how much comes out in each filament, and names each lamp whose light does not get out.',
    inputSchema: { type: 'object', properties: { manifestPath: text('Path of an assembly.json.') }, required: ['manifestPath'], additionalProperties: false },
  },
  {
    name: 'workshop_light',
    description: 'Helps to choose a filament and a wall for a lamp. For a model with `lights` and a material with `optics`, it gives the share of the light that comes out (`outPercent`), how evenly the walls shine (`brightToDark`, 1 is even) and how much light the walls did not turn (`unturnedPercent`: with much of it, the lamp may show through as a bright spot), for the plastic of the model and for each filament of the library. `numbers` says what the results of a filament are worked out from: its status (`measured`, `extrapolated` or `assumed`), the wavelength of the data, its source, and in `notes` how far to trust it. A filament without any is `not measured`. A result that is `unsure` has no numbers, and says why. The results are estimates, never measurements: pass on the `notes` and the `limits` with them.',
    inputSchema: {
      type: 'object',
      properties: {
        manifestPath: text('Path of an assembly.json.'),
        wallsMm: { type: 'array', items: { type: 'number', minimum: WALL_MM.min, maximum: WALL_MM.max }, minItems: 1, maxItems: WALL_MM.most, description: 'Optional. The walls to compare, in millimeters, at their usual place: the rest is as much thicker or thinner. Left out: 0.8 to 3 mm, with that of the model.' },
      },
      required: ['manifestPath'],
      additionalProperties: false,
    },
  },
  {
    name: 'workshop_scene',
    description: 'Tries a free 3D scene: a room, things, the joints and links of mechanisms (pivots, slides, motors, gears, cams), the lines that they draw, lights, events in time and what is expected, all described in one `scene.json`, without any code of Workshop. Plays it in the Box3D physics engine, and gives back whether each expectation came true, how far each thing tipped and moved, what it ended on, the hardest hits, where each joint is and what its motor gives, how long and how far off a line is, and what is physics, what is a formula and what is only for show: pass that on with the results. `ok` is true when all that is expected came true with the values of the file. What could not be worked out as it was asked for is `UNSURE`, which is not a success, and `warnings` says why: pass that on too, and change the scene. A mistake in the file is answered with its place. With a `slug`, the scene is also published, with the assembly.json that is next to it, if any: that one needs its place, as for workshop_publish. It is shown at the address that is given, in place of the one before: a page that is open follows by itself. The format is in docs/scenes.md of the Workshop repository. Look in workshop_library before you describe a thing.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceDir: text('Folder with scene.json and the meshes and models it names, all inside of it.'),
        slug: { ...text('Optional. Name to publish it under: a to z, 0 to 9, - and _, 64 characters at most.'), pattern: SLUG.source },
      },
      required: ['sourceDir'],
      additionalProperties: false,
    },
  },
  {
    name: 'workshop_place',
    description: 'Puts a published model in another place for Try it, as in "put it in a bathroom": a page that is open follows by itself. `environment` is a place described as in a scene.json (`name`, `why`, `room`, `daylight`, `items`, `lights`, `camera`) with `object` {on, atM, turnDeg}, where the model stands; or `{ "use": "name@1" }`, a place of workshop_library; or one of `tryIt.places` by its name. It moves a model, and does not take its last place away: for that, publish it again with a reason in `tryIt.neutral`. With `scenario`, only that scenario moves there. What happens there goes in `scenarios`, which takes the place of all of them. Gives what each scenario says, and the `tryIt` to put in the assembly.json of the model, or the next workshop_publish brings the old place back. A place where the model cannot stand is refused, with what to change, and the page stays as it was. The format is in docs/places.md of the Workshop repository.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { ...text('Name of the published build.'), pattern: SLUG.source },
        environment: { type: ['object', 'string'], description: 'The place: described, of the library, or one of `tryIt.places` by its name.' },
        scenario: text('Optional. The id of the only scenario that goes there.'),
        scenarios: { type: 'array', items: { type: 'object' }, description: 'Optional. The new scenarios of the model, with their `actions`, `assertions`, `events` and `expect`.' },
        sourceDir: text('Optional. Folder with the meshes that the place names.'),
      },
      required: ['slug', 'environment'],
      additionalProperties: false,
    },
  },
  {
    name: 'workshop_library',
    description: 'Finds places, things and grips that were kept from other scenes, to use again: what each one is, its params with their limits, its versions. In a scene, `{ "id": "tom", "use": "cat@1", "with": { "massKg": 5 }, "atM": [0, 0, 0] }` puts one in. The version is always named, so that a better one later never changes a scene. Its folder has an image and its example. A `kind` of `place` is a whole place, for `tryIt.environment` or workshop_place. A `grip` is a way for the `hand` of a scenario to take hold: see docs/hands.md.',
    inputSchema: { type: 'object', properties: { query: text('Optional. Words to look for, all of them.') }, required: [], additionalProperties: false },
  },
  {
    name: 'workshop_keep',
    description: 'Keeps a thing in the library, for other scenes: a draft described in `elements` of a scene.json. It needs `rights`, and an `example` with `expect`, which is played first and must pass. Or a whole place, described in `tryIt.places` of an assembly.json: it needs `description` and `rights`, and the model must stand there. A version is never changed: `newVersion` makes the next one. With `retire`, it is not proposed any more, and the scenes that use it still work.',
    inputSchema: {
      type: 'object',
      properties: {
        element: { ...text('Its name in `elements` or in `places`, and in the library.'), pattern: SLUG.source },
        sourceDir: text('Folder with the scene.json or the assembly.json that describes it. Not needed to retire it.'),
        newVersion: { type: 'boolean', description: 'Optional. True to add a version to a thing that is already in the library.' },
        retire: text('Optional. Why it should not be proposed any more.'),
      },
      required: ['element'],
      additionalProperties: false,
    },
  },
  {
    name: 'workshop_list',
    description: 'Lists the published builds and their addresses.',
    inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  },
];

type Options = { buildsDir: string; libraryDir: string; /** Of the preview server, for the addresses. */ port?: number; scenes: () => Promise<Pick<SceneTools, 'tryScene' | 'searchLibrary' | 'keepElement' | 'retireElement'>>; /** The code of the app, only read when a tool needs it. */ app: () => Promise<Pick<CheckModel, 'checkModel' | 'readManifest' | 'readModel' | 'readPlaced' | 'placeFiles' | 'withPlace' | 'tryPlaced' | 'reportLight' | 'placeProblem' | 'reasonForNone' | 'checkManifest'>> };
type Arguments = Record<string, unknown>;

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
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

function slugIn({ slug }: Arguments): string {
  if (typeof slug !== 'string' || !SLUG.test(slug)) throw new Error('slug must be 1 to 64 characters of a-z, 0-9, - and _, and start with a letter or a number.');
  return slug;
}

export function createWorkshopMcp({ buildsDir, libraryDir, port = PORT, app, scenes }: Options) {
  const urlOf = (slug: string) => `http://127.0.0.1:${port}/?build=${slug}`;

  async function publish(args: Arguments) {
    const slug = slugIn(args);
    const source = await realpath(stringIn(args, 'sourceDir'));
    if (!(await stat(source)).isDirectory()) throw new Error('sourceDir must be a folder.');

    // All that can be refused is refused here, before anything is written.
    const { readManifest, readPlaced, placeFiles, placeProblem, reasonForNone } = await app();
    const { manifest: asked, text: json } = await readManifest(await realPathIn(source, MANIFEST));
    const files = new Map<string, string>();
    for (const { file } of asked.parts) {
      const from = await realPathIn(source, file);
      await checkSize(from, MAX_BYTES.glb);
      files.set(file, from);
    }
    const problem = placeProblem(asked);
    if (problem) throw new Error(problem);
    const neutral = reasonForNone(asked.tryIt);
    const around = await placeFiles(asked, source, libraryDir);

    // What is checked is the copy, so that nothing changes between the check and the publication.
    return putInPlace(slug, async (staging) => {
      await writeFile(join(staging, MANIFEST), json, { flag: 'wx' });
      for (const [file, from] of files) await copyFile(from, await newPathIn(staging, file), constants.COPYFILE_EXCL);
      for (const [file, data] of around) if (!files.has(file)) await writeFile(await newPathIn(staging, file), data, { flag: 'wx' });
      const { assembly: { manifest }, notes, places } = await readPlaced(join(staging, MANIFEST), libraryDir);
      return { url: urlOf(slug), parts: manifest.parts.length, joints: manifest.joints.length, scenarios: manifest.tryIt?.scenarios.length ?? 0, ...(places.length > 0 && { places }), ...(neutral && { neutral }), ...(notes.length > 0 && { notes }) };
    });
  }

  /** The same model, with another place for Try it. */
  async function place(args: Arguments) {
    const slug = slugIn(args);
    const { environment, scenario, scenarios } = args;
    if (typeof environment !== 'string' && !isObject(environment)) throw new Error('environment must be a place, or the name of one.');
    if (scenario !== undefined && typeof scenario !== 'string') throw new Error('scenario must be the id of one.');
    if (scenarios !== undefined && !Array.isArray(scenarios)) throw new Error('scenarios must be a list.');
    const build = join(buildsDir, slug);
    if ((await kindOf(build)) !== 'folder' || (await kindOf(join(build, MANIFEST))) === 'nothing') throw new Error(`There is no published model “${slug}”: publish it first with workshop_publish.`);
    const { readManifest, readPlaced, placeFiles, placeProblem, withPlace, tryPlaced } = await app();
    const { text: before } = await readManifest(await realPathIn(build, MANIFEST));
    const { text: json, manifest: asked } = withPlace(before, { environment, scenario, scenarios });
    const problem = placeProblem(asked);
    if (problem) throw new Error(problem);
    const around = await placeFiles(asked, args.sourceDir === undefined ? build : await realpath(stringIn(args, 'sourceDir')), libraryDir, { copies: args.sourceDir === undefined });
    return putInPlace(slug, async (staging) => {
      await cp(build, staging, { recursive: true, verbatimSymlinks: true });
      // In the copy, before a byte is written: a link would lead the pen out of it.
      for (const entry of await readdir(staging, { recursive: true, withFileTypes: true })) if (entry.isSymbolicLink()) throw new Error(`${relative(staging, join(entry.parentPath, entry.name))} is a link in the build “${slug}”: nothing has changed. Publish the model again with workshop_publish.`);
      await rm(join(staging, MANIFEST));
      await writeFile(join(staging, MANIFEST), json, { flag: 'wx' });
      for (const [file, data] of around) {
        const there = await realPathIn(staging, file).then((path) => readCapped(path, MAX_BYTES.glb), () => null);
        if (there?.equals(data)) continue;
        if (there) throw new Error(`${file}: the model has another file of that name. Give the mesh of the place another one.`);
        await writeFile(await newPathIn(staging, file), data, { flag: 'wx' });
      }
      const { assembly, notes, places } = await readPlaced(join(staging, MANIFEST), libraryDir);
      return { url: urlOf(slug), ...(places.length > 0 && { places }), scenarios: await tryPlaced(assembly), ...(notes.length > 0 && { notes }), tryIt: (JSON.parse(json) as { tryIt: unknown }).tryIt };
    });
  }

  /** The last look at what is about to be served: data and meshes only. Then the revision of the whole of it. */
  async function seal(folder: string) {
    await rm(join(folder, REVISION), { force: true });
    const entries = (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => !entry.isDirectory());
    const hash = createHash('sha256');
    for (const { path, file } of entries.map((entry) => ({ path: relative(folder, join(entry.parentPath, entry.name)), file: entry })).sort((a, b) => (a.path < b.path ? -1 : 1))) {
      if (!file.isFile() || !/\.(json|glb)$/i.test(path)) throw new Error(`${path} cannot be published: a build has .json and .glb files only.`);
      hash.update(`${path}\0`).update(createHash('sha256').update(await readFile(join(folder, path))).digest());
    }
    await writeFile(join(folder, REVISION), `${JSON.stringify({ revision: hash.digest('hex') })}\n`, { flag: 'wx' });
  }

  /** Fills a folder, then puts it under this name, in place of the build that was there. */
  async function putInPlace<T>(slug: string, fill: (staging: string) => Promise<T>): Promise<T> {
    await mkdir(buildsDir, { recursive: true });
    const target = join(buildsDir, slug);
    if ((await kindOf(target)) === 'other') throw new Error(`${slug} is taken by something that is not a build.`);
    const staging = await mkdtemp(join(buildsDir, '.new-'));
    try {
      const result = await fill(staging);
      await seal(staging);
      await chmod(staging, 0o755);
      await replace(staging, target);
      return result;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  }

  async function scene(args: Arguments) {
    const slug = args.slug === undefined ? null : slugIn(args);
    const { name, report, files } = await (await scenes()).tryScene(stringIn(args, 'sourceDir'), libraryDir);
    if (slug !== null) {
      // What is next to the scene is shown with it, as a model of its own.
      const model = files.get(MANIFEST);
      const { checkManifest, placeProblem } = await app();
      const problem = model && placeProblem(checkManifest(model.toString('utf8')));
      if (problem) throw new Error(`${problem}\nOr publish the scene alone, from a folder of its own: a model that it is made of goes in a folder inside of it.`);
      await putInPlace(slug, async (staging) => {
        for (const [file, data] of files) await writeFile(await newPathIn(staging, file), data, { flag: 'wx' });
      });
    }
    return { name, ...(slug !== null && { url: urlOf(slug) }), ...report };
  }

  async function library({ query }: Arguments) {
    if (query !== undefined && typeof query !== 'string') throw new Error('query must be a text.');
    return (await scenes()).searchLibrary(libraryDir, query);
  }

  async function keep(args: Arguments) {
    const { newVersion = false, retire } = args;
    const element = stringIn(args, 'element');
    if (typeof newVersion !== 'boolean') throw new Error('newVersion must be true or false.');
    const tools = await scenes();
    if (retire !== undefined) {
      await tools.retireElement(element, stringIn(args, 'retire'), libraryDir);
      return { element, state: 'retired' };
    }
    return tools.keepElement(stringIn(args, 'sourceDir'), element, libraryDir, newVersion);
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

  async function manifestIn(args: Arguments): Promise<string> {
    const path = await realpath(stringIn(args, 'manifestPath'));
    // An error of the parser quotes the file: only a manifest is read.
    if (basename(path) !== MANIFEST) throw new Error(`manifestPath must be an ${MANIFEST}.`);
    return path;
  }

  async function light(args: Arguments) {
    const { wallsMm } = args;
    const { min, max, most } = WALL_MM;
    if (wallsMm !== undefined && !(Array.isArray(wallsMm) && wallsMm.length >= 1 && wallsMm.length <= most && wallsMm.every((mm) => typeof mm === 'number' && mm >= min && mm <= max))) {
      throw new Error(`wallsMm must be 1 to ${most} numbers from ${min} to ${max}.`);
    }
    const path = await manifestIn(args);
    const { readModel, reportLight } = await app();
    const report = await reportLight(await readModel(path), wallsMm as number[] | undefined);
    if (!report) throw new Error('This model has no `lights`: add one to test its light.');
    return report;
  }

  async function check(args: Arguments) {
    const path = await manifestIn(args);
    const lines: string[] = [];
    let scenarios: { name: string; status: string; cause?: string }[] = [];
    let notes: string[] = [];
    const code = await (await app()).checkModel(
      path,
      (line) => lines.push(line),
      (results, told) => {
        scenarios = results.map(({ name, status, cause }) => ({ name, status, ...(cause && { cause }) }));
        notes = told;
      },
      libraryDir,
    );
    return { ok: code === 0, scenarios, ...(notes.length > 0 && { notes }), output: lines.join('\n') };
  }

  async function list() {
    const names = (await readdir(buildsDir, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && SLUG.test(entry.name)).map(({ name }) => name);
    const builds = await Promise.all(
      names.sort().map(async (slug) => {
        try {
          const nameIn = async (file: string) => (JSON.parse((await readCapped(await realPathIn(join(buildsDir, slug), file), MAX_BYTES.manifest)).toString('utf8')) as { name?: unknown }).name;
          const name = await nameIn(SCENE).catch(() => nameIn(MANIFEST));
          return [{ slug, name: String(name), url: urlOf(slug) }];
        } catch {
          return [];
        }
      }),
    );
    return { builds: builds.flat() };
  }

  const RUN: Record<string, (args: Arguments) => Promise<unknown>> = { workshop_publish: publish, workshop_check: check, workshop_light: light, workshop_scene: scene, workshop_place: place, workshop_library: library, workshop_keep: keep, workshop_list: list };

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
    libraryDir: process.env.WORKSHOP_LIBRARY_DIR ?? fileURLToPath(new URL('../library', import.meta.url)),
    port: Number(process.env.WORKSHOP_PORT ?? PORT),
    app: async () => (await (opened ??= openApp())).load(),
    scenes: async () => (await (opened ??= openApp())).loadScenes(),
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
