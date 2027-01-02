// @vitest-environment node
/// <reference types="node" />
import { spawn } from 'node:child_process';
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { CylinderGeometry, type BufferGeometry } from 'three';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_BYTES } from '../../scripts/confined';
import { serveWorkshop } from '../../scripts/serve-workshop';
import * as checkTools from '../../src/cli/checkModel';
import * as sceneTools from '../../src/cli/sceneTools';
import { createWorkshopMcp, linesOf } from '../workshop-mcp';

const NIGHTSTAND = 'public/demos/nightstand';
const REASON = 'The piece of a test: no place changes what it is judged by.';
let root: string;
/** The nightstand, with a reason to be tried in no place. */
let stand: string;
let buildsDir: string;
let mcp: ReturnType<typeof createWorkshopMcp>;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'workshop-mcp-')));
  stand = await source();
});
afterAll(() => rm(root, { recursive: true }));
beforeEach(async () => {
  buildsDir = join(await mkdtemp(join(root, 'run-')), 'builds');
  mcp = createWorkshopMcp({ buildsDir, libraryDir: join(buildsDir, '../library'), scenes: async () => sceneTools, app: async () => checkTools });
});

const ask = (method: string, params?: unknown, id: number | string = 1) => mcp.handle({ jsonrpc: '2.0', id, method, params }) as Promise<any>;
const call = async (name: string, args: unknown) => {
  const { result } = await ask('tools/call', { name, arguments: args });
  const text = result.content[0].text as string;
  return { failed: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
};
/** A copy of the nightstand to publish, with something changed. */
const source = async (change?: (manifest: any, folder: string) => void | Promise<void>) => {
  const folder = await mkdtemp(join(root, 'source-'));
  await cp(NIGHTSTAND, folder, { recursive: true });
  const manifest = JSON.parse(await readFile(join(folder, 'assembly.json'), 'utf8'));
  manifest.tryIt.neutral = REASON;
  await change?.(manifest, folder);
  await writeFile(join(folder, 'assembly.json'), JSON.stringify(manifest));
  return folder;
};

describe('the protocol', () => {
  it('greets with the version of the client, and says it has tools', async () => {
    const { result, jsonrpc, id } = await ask('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test', version: '1' } }, 'a');
    expect([jsonrpc, id]).toEqual(['2.0', 'a']);
    expect(result).toMatchObject({ protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'workshop-mcp' } });
    expect((await ask('initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion).toBe('2025-06-18');
  });

  it('lists eight tools, each with the schema of what it takes', async () => {
    const { result } = await ask('tools/list');
    expect(result.tools.map(({ name, inputSchema }: any) => [name, inputSchema.type, inputSchema.required])).toEqual([
      ['workshop_publish', 'object', ['sourceDir', 'slug']],
      ['workshop_check', 'object', ['manifestPath']],
      ['workshop_light', 'object', ['manifestPath']],
      ['workshop_scene', 'object', ['sourceDir']],
      ['workshop_place', 'object', ['slug', 'environment']],
      ['workshop_library', 'object', []],
      ['workshop_keep', 'object', ['element']],
      ['workshop_list', 'object', []],
    ]);
  });

  it('answers a ping, nothing to a notification, and an error to what it does not know', async () => {
    expect((await ask('ping')).result).toEqual({});
    expect(await mcp.handle({ jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull();
    expect((await ask('resources/list')).error.code).toBe(-32601);
    expect((await ask('tools/call', { name: 'workshop_delete', arguments: {} })).error.code).toBe(-32602);
    expect(((await mcp.handle({ method: 'ping', id: 3 })) as any).error.code).toBe(-32600);
    expect(((await mcp.handle([])) as any).error.code).toBe(-32600);
  });
});

describe('workshop_publish', () => {
  it('puts the manifest and its meshes in the folder of the builds, and gives the address', async () => {
    const folder = await source(async (_, at) => writeFile(join(at, 'private.txt'), 'not for the builds'));
    const { data } = await call('workshop_publish', { sourceDir: folder, slug: 'demo-nightstand' });
    expect(data).toEqual({ url: 'http://127.0.0.1:9099/?build=demo-nightstand', parts: 15, joints: 1, scenarios: 3, neutral: REASON });
    expect((await readdir(join(buildsDir, 'demo-nightstand'))).sort()).toEqual(['.revision.json', 'assembly.json', 'parts']);
    expect(await readdir(join(buildsDir, 'demo-nightstand/parts'))).toHaveLength(15);
    expect(await readdir(buildsDir)).toEqual(['demo-nightstand']);
    expect(await checkTools.checkModel(join(buildsDir, 'demo-nightstand/assembly.json'), () => {})).toBe(0);
  });

  it('replaces a build of the same name, and keeps the old one when the new one is broken', async () => {
    await call('workshop_publish', { sourceDir: await source(), slug: 'one' });
    await call('workshop_publish', { sourceDir: await source((manifest) => void (manifest.name = 'Second')), slug: 'one' });
    const name = async () => JSON.parse(await readFile(join(buildsDir, 'one/assembly.json'), 'utf8')).name;
    expect(await name()).toBe('Second');
    const broken = await call('workshop_publish', { sourceDir: await source((manifest) => void (manifest.parts[0].materialId = 'gold')), slug: 'one' });
    expect(broken.failed).toBe(true);
    expect(broken.text).toMatch(/materialId must be a known material/);
    expect(await name()).toBe('Second');
    expect(await readdir(buildsDir)).toEqual(['one']);
  });

  it.each(['..', '../out', 'a/b', '.hidden', 'Upper', '', 'a'.repeat(65), 'sp ace', '%2e%2e', 'nul\0'])('refuses the name %j', async (slug) => {
    const { failed, text } = await call('workshop_publish', { sourceDir: stand, slug });
    expect(failed).toBe(true);
    expect(text).toMatch(/slug/);
    await expect(readdir(buildsDir)).rejects.toThrow();
  });

  it('refuses a mesh outside of the folder, by its path or through a link', async () => {
    const secret = join(root, 'secret.glb');
    await cp(join(NIGHTSTAND, 'parts/top-panel.glb'), secret);
    const tries = [
      await source((manifest) => void (manifest.parts[0].file = '../secret.glb')),
      await source((manifest) => void (manifest.parts[0].file = secret)),
      await source(async (manifest, folder) => {
        await symlink(secret, join(folder, 'parts/link.glb'));
        manifest.parts[0].file = 'parts/link.glb';
      }),
      await source(async (manifest, folder) => {
        await symlink(root, join(folder, 'up'));
        manifest.parts[0].file = 'up/secret.glb';
      }),
      await source((manifest) => void (manifest.parts[0].file = 'assembly.json')),
    ];
    for (const folder of tries) {
      const { failed, text } = await call('workshop_publish', { sourceDir: folder, slug: 'evil' });
      expect(failed, text).toBe(true);
    }
    const linked = await mkdtemp(join(root, 'linked-'));
    await symlink(join(await source(), 'assembly.json'), join(linked, 'assembly.json'));
    expect((await call('workshop_publish', { sourceDir: linked, slug: 'evil' })).failed).toBe(true);
    expect(await readdir(buildsDir).catch(() => [])).toEqual([]);
  });

  it('refuses a path that leaves the folder and comes back, before it writes anything', async () => {
    const back = await source((manifest, folder) => void (manifest.parts[0].file = `../${basename(folder)}/parts/top-panel.glb`));
    const absolute = await source((manifest, folder) => void (manifest.parts[0].file = join(folder, 'parts/top-panel.glb')));
    const roundabout = await source((manifest) => void (manifest.parts[0].file = 'parts/../parts/top-panel.glb'));
    for (const folder of [back, absolute, roundabout]) {
      const { failed, text } = await call('workshop_publish', { sourceDir: folder, slug: 'evil' });
      expect(failed, text).toBe(true);
      expect(text).toMatch(/parts\[0\]\.file/);
      await expect(readdir(buildsDir)).rejects.toThrow(/ENOENT/);
    }
  });

  it('reads the whole manifest and finds every mesh before it writes anything', async () => {
    const wrong = [
      await source((manifest) => void (manifest.parts[14].materialId = 'gold')),
      await source((manifest) => void delete manifest.units),
      await source((manifest) => void (manifest.parts[14].file = 'parts/none.glb')),
      await source((manifest) => void (manifest.parts[14].file = 'parts/none.txt')),
    ];
    for (const folder of wrong) {
      expect((await call('workshop_publish', { sourceDir: folder, slug: 'broken' })).failed).toBe(true);
      await expect(readdir(buildsDir)).rejects.toThrow(/ENOENT/);
    }
  });

  it('refuses a manifest or a mesh over its size, before it writes anything', async () => {
    const manifest = await source();
    const path = join(manifest, 'assembly.json');
    // Spaces after it: still a good manifest, only a long one.
    const json = await readFile(path, 'utf8');
    await writeFile(path, json.padEnd(MAX_BYTES.manifest + 1));
    const mesh = await source((_, folder) => truncate(join(folder, 'parts/top-panel.glb'), MAX_BYTES.glb + 1));
    for (const [folder, reason] of [[manifest, /assembly\.json is too large.*2 MiB/], [mesh, /top-panel\.glb is too large.*25 MiB/]] as const) {
      const { failed, text } = await call('workshop_publish', { sourceDir: folder, slug: 'large' });
      expect(failed).toBe(true);
      expect(text).toMatch(reason);
      await expect(readdir(buildsDir)).rejects.toThrow(/ENOENT/);
    }
    // Right at the limit, which is in bytes.
    await writeFile(path, json + ' '.repeat(MAX_BYTES.manifest - Buffer.byteLength(json)));
    expect((await call('workshop_publish', { sourceDir: manifest, slug: 'large' })).failed).toBe(false);
  });

  it('never writes through a link that took the place of a build', async () => {
    const elsewhere = await mkdtemp(join(root, 'elsewhere-'));
    await mkdir(buildsDir, { recursive: true });
    await symlink(elsewhere, join(buildsDir, 'trap'));
    const { failed } = await call('workshop_publish', { sourceDir: stand, slug: 'trap' });
    expect(failed).toBe(true);
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('refuses a folder or an argument that is not one', async () => {
    for (const sourceDir of [join(root, 'none'), join(NIGHTSTAND, 'assembly.json'), 7]) expect((await call('workshop_publish', { sourceDir, slug: 'one' })).failed).toBe(true);
  });
});

describe('the place of what is published', () => {
  const place = { name: 'Hall', items: [], object: { on: 'floor', atM: [0, 0, 0] } };
  /** The nightstand, tried like this. */
  const tried = (change: (tryIt: any) => void) => source((manifest) => {
    delete manifest.tryIt.neutral;
    change(manifest.tryIt);
  });

  it('is asked for before anything is written: the page of before stays', async () => {
    await call('workshop_publish', { sourceDir: stand, slug: 'one' });
    const before = await readFile(join(buildsDir, 'one/.revision.json'), 'utf8');
    for (const [folder, found] of [
      [await tried(() => {}), /`tryIt\.environment` is "grid"/],
      [await tried((tryIt) => (tryIt.environment = 'bedroom')), /`tryIt\.environment` is "bedroom"/],
      // Described, and never used.
      [await tried((tryIt) => (tryIt.places = { hall: place })), /`tryIt\.environment` is "grid"/],
      [await source((manifest) => void delete manifest.tryIt), /it has no `tryIt`/],
    ] as const) {
      const { failed, text } = await call('workshop_publish', { sourceDir: folder, slug: 'one' });
      expect(failed).toBe(true);
      expect(text).toMatch(found);
      expect(text).toMatch(/^“Scandinavian Nightstand” is not published/);
      for (const told of ['"environment": {', '"scenarios": [', '`tryIt.neutral`', 'docs/places.md']) expect(text).toContain(told);
      expect(text.split('\n').length).toBeLessThan(25);
      expect(await readFile(join(buildsDir, 'one/.revision.json'), 'utf8')).toBe(before);
    }
  });

  it('may be left out for a reason, which comes back, and not for an empty word', async () => {
    for (const neutral of ['n/a', 'None', 'grid', '…', 'Not needed here.', 'no no no no no no no', '- - - - - - -']) {
      const { failed, text } = await call('workshop_publish', { sourceDir: await tried((tryIt) => (tryIt.neutral = neutral)), slug: 'one' });
      expect(failed, neutral).toBe(true);
      expect(text).toContain(`\`tryIt.neutral\` says “${neutral}”, which is no reason`);
    }
    const neutral = "Pièce de rechange : aucun lieu ne change la façon de la juger.";
    expect((await call('workshop_publish', { sourceDir: await tried((tryIt) => (tryIt.neutral = neutral)), slug: 'one' })).data).toMatchObject({ neutral });
  });

  it('may be that of the model, or of one scenario', async () => {
    const { data } = await call('workshop_publish', { sourceDir: await tried((tryIt) => (tryIt.environment = place)), slug: 'one' });
    expect(data).toMatchObject({ places: [{ name: 'Hall' }] });
    expect(data.neutral).toBeUndefined();
    expect((await call('workshop_publish', { sourceDir: await tried((tryIt) => (tryIt.scenarios[0].environment = place)), slug: 'two' })).failed).toBe(false);
  });

  it('is made of the answer alone: its capitals and its dots filled in, the model is published', async () => {
    const { text } = await call('workshop_publish', { sourceDir: await tried(() => {}), slug: 'one' });
    const asked = text.slice(text.indexOf('"tryIt": {'), text.lastIndexOf('}') + 1);
    // As it is, it cannot be pasted.
    expect(() => JSON.parse(`{${asked}}`)).toThrow();
    const filled = asked.replaceAll('H/2', '0.2').replaceAll(/\bH\b/g, '0.4').replaceAll(/\b[WD]\b/g, '0.8').replaceAll('…', 'Hall');
    const { tryIt } = JSON.parse(`{${filled}}`);
    const { data, text: said } = await call('workshop_publish', { sourceDir: await source((manifest) => void (manifest.tryIt = tryIt)), slug: 'one' });
    expect(data, said).toMatchObject({ scenarios: 2, places: [{ name: 'Hall', standsOn: 'Hall' }] });
    expect(data.notes).toBeUndefined();
  });

  it('comes with a note when nothing happens to the model there', async () => {
    const { data } = await call('workshop_publish', { sourceDir: await tried((tryIt) => Object.assign(tryIt, { environment: place, scenarios: [{ ...tryIt.scenarios[0], actor: undefined, actions: [], assertions: [{ metric: 'maxTiltDeg', op: '<=', value: 2, label: 'Tilt' }] }] })), slug: 'one' });
    expect(data.notes).toEqual([expect.stringMatching(/only left alone in “Hall”.*likely accident/)]);
  });

  it('is told before the first try', async () => {
    const { result } = await ask('tools/list');
    const [{ description }] = result.tools;
    expect(description.slice(0, 400)).toMatch(/`tryIt\.environment`.*refused.*`tryIt\.neutral`/);
  });
});

/** A binary glTF of one solid. */
const glbOf = ({ index, attributes: { position } }: BufferGeometry): Buffer => {
  const [points, corners] = [Buffer.from(Float32Array.from(position!.array).buffer), Buffer.from(Uint32Array.from(index!.array).buffer)];
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: points.length + corners.length }],
    bufferViews: [{ buffer: 0, byteLength: points.length }, { buffer: 0, byteOffset: points.length, byteLength: corners.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: position!.count, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] }, { bufferView: 1, componentType: 5125, count: index!.count, type: 'SCALAR' }],
  }));
  const text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, ' ')]);
  const words = (...values: number[]) => Buffer.from(Uint32Array.from(values).buffer);
  const data = Buffer.concat([points, corners]);
  return Buffer.concat([words(0x46546c67, 2, 28 + text.length + data.length, text.length, 0x4e4f534a), text, words(data.length, 0x004e4942), data]);
};

describe('the examples of the guides', () => {
  const blocks = async (file: string) => [...(await readFile(file, 'utf8')).matchAll(/^```json\n([\s\S]*?)^```/gm)].map(([, text]) => text!);
  const cup = async (change: (manifest: any) => void = () => {}) => {
    const manifest = JSON.parse((await blocks('README.md')).find((text) => text.includes('"schemaVersion"'))!);
    change(manifest);
    const [{ file, dimensionsMm: { x, y } }] = manifest.parts;
    const folder = await mkdtemp(join(root, 'example-'));
    await mkdir(join(folder, 'parts'));
    await writeFile(join(folder, file), glbOf(new CylinderGeometry(x / 2000, x / 2000, y / 1000, 24).translate(0, y / 2000, 0)));
    await writeFile(join(folder, 'assembly.json'), JSON.stringify(manifest));
    return folder;
  };
  const passes = async (folder: string, scenarios: number) => {
    await cp('library', join(buildsDir, '../library'), { recursive: true });
    const { data, text } = await call('workshop_publish', { sourceDir: folder, slug: 'example' });
    expect(data, text).toMatchObject({ scenarios, places: [{ why: expect.stringMatching(/^Assumed/) }] });
    expect(data.notes).toBeUndefined();
    const { data: checked } = await call('workshop_check', { manifestPath: join(folder, 'assembly.json') });
    expect(checked.scenarios.map(({ status, cause }: any) => cause ?? status)).toEqual(Array(scenarios).fill('PASS'));
    expect(checked.ok).toBe(true);
  };

  it('publish a whole printed part as it is written', async () => passes(await cup(), 2));

  it('show an object in its place, with what happens to it there', async () => {
    const all = (await blocks('README.md')).filter((text) => text.startsWith('"tryIt"'));
    expect(all).toHaveLength(1);
    const { tryIt } = JSON.parse(`{${all[0]}}`);
    await passes(await cup((manifest) => {
      Object.assign(manifest.parts[0], { dimensionsMm: { x: 80, y: 100, z: 80 }, assembledCenterM: [0, 0.05, 0], massKg: 0.09 });
      Object.assign(manifest, { boundsMm: { width: 80, depth: 80, height: 100 }, tryIt });
    }), 3);
  });

  it('play a hand of the guide, whose grip goes along with the build', async () => {
    const [flat] = (await blocks('docs/hands.md')).map((text) => JSON.parse(text).hand);
    const folder = await cup((manifest) => {
      Object.assign(manifest.parts[0], { dimensionsMm: { x: 80, y: 100, z: 80 }, assembledCenterM: [0, 0.05, 0], massKg: 0.09 });
      Object.assign(manifest, { boundsMm: { width: 80, depth: 80, height: 100 } });
      const [scenario] = manifest.tryIt.scenarios;
      Object.assign(manifest.tryIt, { scenarios: [{ ...scenario, id: 'hand', actions: [], events: undefined, expect: undefined, assertions: [{ metric: 'remainsStanding', op: '==', value: true, label: 'Stands' }], hand: flat }] });
    });
    await passes(folder, 1);
    // Without the library, the build still has what its hand needs.
    await rm(join(buildsDir, '../library'), { recursive: true });
    const { data } = await call('workshop_check', { manifestPath: join(buildsDir, 'example/assembly.json') });
    expect(data.scenarios).toEqual([expect.objectContaining({ status: 'PASS' })]);
    expect(data.output).toMatch(/the hand is/);
    // A grip that nobody has is said with its place.
    await writeFile(join(folder, 'assembly.json'), (await readFile(join(folder, 'assembly.json'), 'utf8')).replace('flat-palm@1', 'no-such-grip@1'));
    expect((await call('workshop_check', { manifestPath: join(folder, 'assembly.json') })).data.output).toMatch(/no-such-grip@1/);
  });

  it('write hands that the check takes', async () => {
    const hands = (await blocks('docs/hands.md')).map((text) => JSON.parse(text).hand);
    expect(hands).toHaveLength(4);
    for (const hand of hands) expect(hand.acts[0].grip).toMatch(/@1$/);
  });

  it('never show an empty space as what to write', async () => {
    for (const file of ['README.md', 'docs/places.md', 'docs/hands.md']) for (const text of await blocks(file)) expect(text).not.toContain('"grid"');
  });
});

it('gives the addresses of the port that was chosen', async () => {
  const own = createWorkshopMcp({ buildsDir, libraryDir: join(buildsDir, '../library'), port: 9198, scenes: async () => sceneTools, app: async () => checkTools });
  const { result } = await own.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workshop_publish', arguments: { sourceDir: stand, slug: 'one' } } }) as any;
  expect(JSON.parse(result.content[0].text).url).toBe('http://127.0.0.1:9198/?build=one');
});

describe('workshop_check', () => {
  it('refuses a manifest or a mesh over its size', async () => {
    const manifest = await source();
    const path = join(manifest, 'assembly.json');
    await writeFile(path, (await readFile(path, 'utf8')).padEnd(MAX_BYTES.manifest + 1));
    const mesh = await source((_, folder) => truncate(join(folder, 'parts/top-panel.glb'), MAX_BYTES.glb + 1));
    for (const folder of [manifest, mesh]) {
      const { data } = await call('workshop_check', { manifestPath: join(folder, 'assembly.json') });
      expect(data).toMatchObject({ ok: false, scenarios: [], output: expect.stringContaining('is too large') });
    }
  });

  it('runs the scenarios in Box3D: the nightstand holds', async () => {
    const { data } = await call('workshop_check', { manifestPath: `${NIGHTSTAND}/assembly.json` });
    expect(data.ok).toBe(true);
    expect(data.scenarios.map(({ name, status }: any) => [name, status])).toEqual([['Daily use', 'PASS'], ['Side bump', 'PASS'], ['Human scale', 'PASS']]);
    expect(data.output).toContain('3 / 3 scenarios PASS');
  });

  it('says which one fails, and why', async () => {
    const folder = await source((manifest) => void (manifest.tryIt.scenarios[1].actions.find(({ kind }: any) => kind === 'push').multiplier = 14));
    const { data, failed } = await call('workshop_check', { manifestPath: join(folder, 'assembly.json') });
    expect(failed).toBe(false);
    expect(data.ok).toBe(false);
    expect(data.scenarios[1]).toMatchObject({ status: 'FAIL', cause: expect.stringMatching(/FAIL at t/) });
  });

  it('names a printed part that no plate can hold, also when every scenario passes', async () => {
    const printSpec = { printer: 'bambu-p3c', filament: 'PLA', grams: 900, printMinutes: 900, layerHeightMm: 0.2, supports: false };
    const folder = await source((manifest) => void Object.assign(manifest, { manufacturing: 'fdm-print', printSpec }));
    const { data } = await call('workshop_check', { manifestPath: join(folder, 'assembly.json') });
    expect(data.ok).toBe(false);
    expect(data.scenarios.every(({ status }: any) => status === 'PASS')).toBe(true);
    expect(data.output).toMatch(/FAIL {2}“.+” is too large for a plate: .+ and the Bambu P3C has 256 × 256 mm\./);
  });

  it('does not read just any file', async () => {
    const { failed, text } = await call('workshop_check', { manifestPath: '/etc/passwd' });
    expect(failed).toBe(true);
    expect(text).not.toContain('root:');
  });
});

describe('workshop_scene', () => {
  const scene = async (change: object = {}) => {
    const folder = await mkdtemp(join(root, 'scene-'));
    const box = { id: 'box', body: 'free', massKg: 1, shapes: [{ box: [0.1, 0.1, 0.1], atM: [0, 0.05, 0] }] };
    await writeFile(join(folder, 'scene.json'), JSON.stringify({ schemaVersion: '1.0', id: 'box', name: 'A box', items: [box], expect: [{ item: 'box', check: 'stays-upright' }], ...change }));
    return folder;
  };

  it('plays a scene, gives its measures, and publishes it with all that it needs and nothing else', async () => {
    await cp('library', join(buildsDir, '../library'), { recursive: true });
    const sourceDir = await scene({ items: [{ id: 'box', use: 'cat@1' }] });
    await writeFile(join(sourceDir, 'secret.txt'), 'secret');
    expect((await call('workshop_scene', { sourceDir })).data).toMatchObject({ name: 'A box', ok: true, expected: [{ status: 'PASS', source: 'physics' }] });
    expect(await readdir(buildsDir).catch(() => [])).toEqual([]);
    const { data } = await call('workshop_scene', { sourceDir, slug: 'a-box' });
    expect(data.url).toBe('http://127.0.0.1:9099/?build=a-box');
    expect((await readdir(join(buildsDir, 'a-box'), { recursive: true })).sort()).toEqual(['.revision.json', 'library', 'library/cat', 'library/cat/1', 'library/cat/1/element.json', 'scene.json']);
    expect((await call('workshop_list', {})).data.builds).toEqual([{ slug: 'a-box', name: 'A box', url: data.url }]);
  });

  it('tells what could not be worked out as it was asked for, and that this is no success', async () => {
    // A weight on a spring that swings 71 times a second.
    const slide = { id: 'seat', slide: 'box', axis: [0, 1, 0], spring: { nPerM: 200_000, damping: 0.1 } };
    const { data } = await call('workshop_scene', { sourceDir: await scene({ joints: [slide], expect: [{ joint: 'seat', measure: 'travelM', most: 0.001 }] }) });
    expect(data).toMatchObject({ ok: false, expected: [{ status: 'UNSURE' }], warnings: [expect.stringMatching(/^The spring of Seat swings 71 times a second, which is too fast to be followed/)] });
    expect((await call('workshop_scene', { sourceDir: await scene({ joints: [{ ...slide, spring: { nPerM: 200_000, damping: 1 } }], expect: [{ joint: 'seat', measure: 'travelM', most: 0.001 }] }) })).data).toMatchObject({ ok: true, expected: [{ status: 'PASS' }] });
  });

  it('checks the model next to it, and those it is made of, as a model alone: nothing else is published', async () => {
    await cp('library', join(buildsDir, '../library'), { recursive: true });
    await call('workshop_scene', { sourceDir: await scene(), slug: 'a-box' });
    const with_ = async (at: string, change: (manifest: any, folder: string) => Promise<void> | void, more: object = {}) => {
      const folder = await scene(more);
      await cp(await source(change), join(folder, at), { recursive: true });
      return folder;
    };
    const page = async (manifest: any, folder: string) => {
      manifest.parts[0].file = 'note.html';
      // A page to a browser, and a mesh to the loader.
      await cp(join(folder, 'parts/top-panel.glb'), join(folder, 'note.html'));
    };
    const item = { items: [{ id: 'box', body: 'free', model: 'unit/assembly.json' }] };
    const text = async (_: any, folder: string) => writeFile(join(folder, 'parts/top-panel.glb'), '<p>Not a mesh</p>');
    for (const [folder, reason] of [
      [await with_('.', page), /parts\[0\]\.file must be a \.glb file/],
      [await with_('unit', page, item), /^items\[0\]\.model: .+ must be a \.glb file/],
      [await with_('.', text), /top-panel|JSON|mesh/i],
    ] as const) {
      for (const slug of [undefined, 'a-box']) {
        const { failed, text: said } = await call('workshop_scene', { sourceDir: folder, slug });
        expect(failed, String(reason)).toBe(true);
        expect(said).toMatch(reason);
      }
    }
    expect((await readdir(join(buildsDir, 'a-box'), { recursive: true })).filter((name) => !name.startsWith('.'))).toEqual(['scene.json']);
    // The place of that model goes along, as when it is published alone.
    const placed = await with_('.', (manifest) => void Object.assign(manifest.tryIt, { environment: { name: 'Bare', items: [{ id: 'tom', use: 'cat@1', atM: [2, 0, 0] }], object: { on: 'floor', atM: [0, 0, 0] } } }));
    expect((await call('workshop_scene', { sourceDir: placed, slug: 'placed' })).failed).toBe(false);
    expect(await readdir(join(buildsDir, 'placed/library/cat/1'))).toEqual(['element.json']);
  });

  it('asks for the place of the model next to it when it is published, and not to try it', async () => {
    const folder = await scene();
    await cp(await source((manifest) => void delete manifest.tryIt.neutral), folder, { recursive: true });
    expect((await call('workshop_scene', { sourceDir: folder })).data.ok).toBe(true);
    const { failed, text } = await call('workshop_scene', { sourceDir: folder, slug: 'both' });
    expect([failed, text]).toEqual([true, expect.stringMatching(/“Scandinavian Nightstand” is not published[\s\S]*a folder of its own/)]);
    await expect(readdir(buildsDir)).rejects.toThrow(/ENOENT/);
    // One that is only in the scene is no project of its own.
    const inside = await scene({ items: [{ id: 'box', body: 'free', model: 'unit/assembly.json' }] });
    await cp(await source((manifest) => void delete manifest.tryIt.neutral), join(inside, 'unit'), { recursive: true });
    expect((await call('workshop_scene', { sourceDir: inside, slug: 'inside' })).failed).toBe(false);
  });

  it('gives every publication a revision, which changes with any of its files', async () => {
    const revision = async (slug: string) => readFile(join(buildsDir, slug, '.revision.json'), 'utf8');
    const folder = await source();
    await call('workshop_publish', { sourceDir: folder, slug: 'one' });
    const first = await revision('one');
    await call('workshop_publish', { sourceDir: folder, slug: 'one' });
    expect(await revision('one')).toBe(first);
    await cp(join(folder, 'parts/mid-shelf.glb'), join(folder, 'parts/top-panel.glb'));
    await call('workshop_publish', { sourceDir: folder, slug: 'one' });
    expect(await revision('one')).not.toBe(first);
  });

  it('answers a mistake with its place, and leaves the published scene as it is', async () => {
    await call('workshop_scene', { sourceDir: await scene(), slug: 'a-box' });
    const before = await readFile(join(buildsDir, 'a-box/scene.json'), 'utf8');
    const { failed, text } = await call('workshop_scene', { sourceDir: await scene({ events: [{ atS: 1, launch: 'bax', toM: [0, 0, 1], overM: 0.1 }] }), slug: 'a-box' });
    expect(failed).toBe(true);
    expect(text).toBe('events[0].launch: "bax" is not the id of an item. They are box.');
    expect(await readFile(join(buildsDir, 'a-box/scene.json'), 'utf8')).toBe(before);
    expect(await readdir(buildsDir)).toEqual(['a-box']);
  });

  it('keeps, finds and retires a thing', async () => {
    const element = { name: 'Box', description: 'A plain box.', rights: 'MIT', item: { body: 'free', massKg: 1, shapes: [{ ball: 0.1, atM: [0, 0.1, 0] }] }, example: { items: [{ id: 'one', use: 'plain-box' }], expect: [{ item: 'one', check: 'ends-on', on: 'floor' }] } };
    const sourceDir = await scene({ elements: { 'plain-box': element } });
    expect((await call('workshop_keep', { element: 'plain-box', sourceDir })).data.use).toBe('plain-box@1');
    expect((await call('workshop_library', { query: 'plain' })).data.elements).toMatchObject([{ use: 'plain-box@1' }]);
    expect((await call('workshop_keep', { element: 'plain-box', retire: 'Too plain.' })).data.state).toBe('retired');
    expect((await call('workshop_library', {})).data.elements).toEqual([]);
    expect((await call('workshop_keep', { element: 'plain-box' })).failed).toBe(true);
  });
});

describe('workshop_light', () => {
  /** The nightstand with a lamp inside, its wood in place of a plastic that lets light through. */
  const lamp = (optics: unknown) =>
    source((manifest) => {
      manifest.lights = [{ id: 'led', name: 'LED', positionM: [0, 0.3, 0], kelvin: 2700, lumens: 40 }];
      if (optics) manifest.materials[manifest.parts.find(({ id }: any) => id === 'top-panel').materialId].optics = optics;
    });

  it('compares the filaments for each wall, with the source of each number and what it does not know', async () => {
    const { data } = await call('workshop_light', { manifestPath: join(await lamp('not measured'), 'assembly.json'), wallsMm: [1, 2] });
    expect(data).toMatchObject({ lamps: 1, problems: [] });
    const [own, natural, white, ...others] = data.filaments;
    expect(own).toMatchObject({ id: 'model', numbers: 'not measured', results: [] });
    expect(others.every(({ numbers, results }: any) => numbers === 'not measured' && results.length === 0)).toBe(true);
    for (const { numbers, results } of [natural, white]) {
      expect(numbers[0]).toMatchObject({ status: 'extrapolated', wavelengthNm: 635, url: 'https://www.nature.com/articles/s41598-025-94390-7' });
      expect(results.map(({ wallMm }: any) => wallMm)).toEqual([1, 2]);
      expect(results[0].outPercent).toBeGreaterThan(results[1].outPercent);
    }
    expect(natural.results[0].outPercent).toBeGreaterThan(white.results[0].outPercent);
    expect(data.limits[0]).toBe('Results less than 2 points apart overlap: neither design is clearly brighter.');
    expect(data.limits.join(' ')).toMatch(/An estimate/);
    expect(data.limits.join(' ')).toMatch(/nothing here tells the color/);
    expect(data.limits.join(' ')).not.toMatch(/each number was measured/i);
  }, 20_000);

  it('has nothing to compare when all is opaque, and says so when there is no lamp', async () => {
    expect((await call('workshop_light', { manifestPath: join(await lamp(undefined), 'assembly.json') })).data).toMatchObject({ lamps: 1, wallMm: null, filaments: [], limits: [] });
    const { failed, text } = await call('workshop_light', { manifestPath: `${NIGHTSTAND}/assembly.json` });
    expect(failed).toBe(true);
    expect(text).toContain('no `lights`');
  });

  it('refuses walls that nobody prints, and any other file', async () => {
    const manifestPath = join(await lamp('pla-white'), 'assembly.json');
    for (const wallsMm of [[], [0.1], [1, 99], ['1'], 2, Array(13).fill(1)]) expect(await call('workshop_light', { manifestPath, wallsMm })).toMatchObject({ failed: true, text: 'wallsMm must be 1 to 12 numbers from 0.4 to 30.' });
    expect(await call('workshop_light', { manifestPath: '/etc/passwd' })).toMatchObject({ failed: true, text: 'manifestPath must be an assembly.json.' });
  });
});

it('workshop_list gives the builds that are there, and nothing else of the folder', async () => {
  expect((await call('workshop_list', {})).data).toEqual({ builds: [] });
  await call('workshop_publish', { sourceDir: stand, slug: 'b-two' });
  await call('workshop_publish', { sourceDir: stand, slug: 'a-one' });
  await mkdir(join(buildsDir, 'empty'));
  await symlink('/etc', join(buildsDir, 'etc'));
  const { data } = await call('workshop_list', {});
  expect(data.builds.map(({ slug, name, url }: any) => [slug, name, url])).toEqual([
    ['a-one', 'Scandinavian Nightstand', 'http://127.0.0.1:9099/?build=a-one'],
    ['b-two', 'Scandinavian Nightstand', 'http://127.0.0.1:9099/?build=b-two'],
  ]);
});

describe('the preview server', () => {
  let server: Server;
  let distDir: string;
  /** `fetch` tidies a path up before it asks: here it goes out as it is written. */
  const ask = (path: string) =>
    new Promise<{ status: number; type: string; body: string }>((done, fail) => {
      get({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path }, (response) => {
        let body = '';
        response.on('data', (chunk) => (body += chunk)).on('end', () => done({ status: response.statusCode!, type: response.headers['content-type'] ?? '', body }));
      }).on('error', fail);
    });
  beforeEach(async () => {
    distDir = await mkdtemp(join(root, 'dist-'));
    await writeFile(join(distDir, 'index.html'), '<title>Workshop</title>');
    await writeFile(join(root, 'secret.txt'), 'secret');
    await symlink(join(root, 'secret.txt'), join(distDir, 'link.txt'));
    await call('workshop_publish', { sourceDir: stand, slug: 'one' });
    await symlink(root, join(buildsDir, 'up'));
    for (const other of ['two', '.staging', 'Upper']) {
      await mkdir(join(buildsDir, other));
      await writeFile(join(buildsDir, other, 'secret.glb'), 'secret');
    }
    await symlink(join(buildsDir, 'two/secret.glb'), join(buildsDir, 'one/leak.glb'));
    await symlink(join(buildsDir, 'two'), join(buildsDir, 'one/folder'));
    // A fixed port: some machines only let an account reach a few of them.
    server = await serveWorkshop({ distDir, buildsDir, port: 4213 });
    return () => server.close();
  });

  it('only listens on this machine, and gives the app and the builds', async () => {
    expect((server.address() as AddressInfo).address).toBe('127.0.0.1');
    expect(await ask('/?build=one')).toMatchObject({ status: 200, type: 'text/html; charset=utf-8', body: '<title>Workshop</title>' });
    expect(await ask('/builds/one/assembly.json')).toMatchObject({ status: 200, type: 'application/json; charset=utf-8' });
    expect(await ask('/builds/one/parts/top-panel.glb')).toMatchObject({ status: 200, type: 'model/gltf-binary' });
  });

  it.each(['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/link.txt', '/builds/../secret.txt', '/builds/up/secret.txt', '/builds/one/../../../secret.txt', '/builds/one/%2e%2e/%2e%2e/%2e%2e/secret.txt', '/builds/one/leak.glb', '/builds/one/folder/secret.glb', '/builds/one/../two/secret.glb', '/builds/one/%2e%2e/two/secret.glb', '/builds/.staging/secret.glb', '/builds/Upper/secret.glb', '/builds//two/secret.glb', '/builds/', '/builds/one', '/builds/one/', '/%', '/none', '/a%00b'])('gives nothing for %s', async (path) => {
    const { status, body } = await ask(path);
    expect([400, 404]).toContain(status);
    expect(body).not.toContain('secret');
  });
});

describe('the lines of the standard input', () => {
  const read = async (chunks: Iterable<string | Buffer>, most: number) => {
    const lines: (string | null)[] = [];
    for await (const line of linesOf((async function* () { for (const chunk of chunks) yield Buffer.from(chunk); })(), most)) lines.push(line);
    return lines;
  };

  it('are the same however they are cut, with the last one that does not end', async () => {
    const text = Buffer.from('one\ntwo é\r\n\nthree');
    const whole = ['one', 'two é\r', '', 'three'];
    expect(await read([text], 100)).toEqual(whole);
    expect(await read([...text].map((byte) => Buffer.from([byte])), 100)).toEqual(whole);
  });

  it('are dropped past the limit, in bytes, and the next one is read', async () => {
    expect(await read(['1234\n12345\nok\n'], 4)).toEqual(['1234', null, 'ok']);
    expect(await read(['12', '34', '56', '78\nok'], 4)).toEqual([null, 'ok']);
    expect(await read(['ééé\n'], 4)).toEqual([null]);
  });

  it('are given up as soon as they are too long: the end is not waited for, and nothing piles up', async () => {
    let given = 0;
    const endless = (async function* () { for (;;) yield (given++, Buffer.alloc(1024, 'x')); })();
    const lines = linesOf(endless, 4096);
    expect((await lines.next()).value).toBeNull();
    expect(given).toBeLessThanOrEqual(5);
  });
});

it('speaks on its standard output, one answer per line, and nothing else', async () => {
  const child = spawn(process.execPath, ['mcp/workshop-mcp.ts'], { env: { ...process.env, WORKSHOP_BUILDS_DIR: buildsDir }, stdio: ['pipe', 'pipe', 'pipe'] });
  try {
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const say = async (text: string) => {
      child.stdin.write(`${text}\n`);
      return JSON.parse((await lines.next()).value ?? '');
    };
    expect((await say('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}')).result.serverInfo.name).toBe('workshop-mcp');
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    expect((await say('nonsense')).error.code).toBe(-32700);
    const long = await say(JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping', params: { text: 'x'.repeat(MAX_BYTES.line) } }));
    expect(long).toMatchObject({ id: null, error: { code: -32600, message: expect.stringContaining('1 MiB') } });
    expect((await say('{"jsonrpc":"2.0","id":2,"method":"tools/list"}')).result.tools).toHaveLength(8);
    const checked = await say(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'workshop_check', arguments: { manifestPath: `${NIGHTSTAND}/assembly.json` } } }));
    expect(checked.id).toBe(3);
    expect(JSON.parse(checked.result.content[0].text).ok).toBe(true);
  } finally {
    child.kill();
  }
}, 60_000);

describe('workshop_place', () => {
  const bare = (more: object = {}) => ({ name: 'Bare room', why: 'Nothing else is known.', items: [], object: { on: 'floor', atM: [0, 0, 0] }, ...more });
  const published = async () => JSON.parse(await readFile(join(buildsDir, 'stand/assembly.json'), 'utf8'));

  it('moves a published model with data only, and gives back what to keep', async () => {
    await call('workshop_publish', { sourceDir: await source(), slug: 'stand' });
    const before = await published();
    const { data } = await call('workshop_place', { slug: 'stand', environment: bare() });
    expect(data).toMatchObject({ places: [{ name: 'Bare room', standsOn: 'the floor', why: 'Nothing else is known.' }], tryIt: { environment: { name: 'Bare room' } } });
    expect(data.scenarios.map(({ status }: any) => status)).toEqual(['PASS', 'PASS', 'PASS']);
    const { tryIt, ...rest } = await published();
    const { tryIt: _, ...same } = before;
    expect(rest).toEqual(same);
    expect(tryIt).toEqual(data.tryIt);
    expect(await readdir(buildsDir)).toEqual(['stand']);
  });

  it('moves one scenario alone, and shows the one that fails', async () => {
    await call('workshop_publish', { sourceDir: await source(), slug: 'stand' });
    const ledge = bare({ items: [{ id: 'ledge', body: 'fixed', shapes: [{ box: [0.42, 0.3, 0.36], atM: [0, 0.15, 0] }] }], object: { on: 'ledge', atM: [0, 0.3, 0] } });
    const hard = { id: 'hard', name: 'Hard', description: '', actions: [{ atS: 0.2, kind: 'push', direction: 'side', multiplier: 12 }], assertions: [{ metric: 'remainsStanding', op: '==', value: true, label: 'Stands' }] };
    const { data } = await call('workshop_place', { slug: 'stand', environment: ledge, scenario: 'hard', scenarios: [{ ...hard, id: 'soft', name: 'Soft', actions: [] }, hard] });
    expect(data.scenarios).toMatchObject([{ name: 'Soft', status: 'PASS' }, { name: 'Hard', status: 'FAIL' }]);
    const { tryIt } = await published();
    expect([tryIt.environment, tryIt.scenarios[1].environment.name]).toEqual(['grid', 'Bare room']);
  });

  it('does not carry along what an older build should never have had', async () => {
    await call('workshop_publish', { sourceDir: await source(), slug: 'stand' });
    await writeFile(join(buildsDir, 'stand/note.html'), 'Review marker only');
    const { failed, text } = await call('workshop_place', { slug: 'stand', environment: bare() });
    expect([failed, text]).toEqual([true, expect.stringMatching(/note\.html cannot be published/)]);
  });

  it('does not change a byte when it refuses, also in a build with a link in it', async () => {
    await call('workshop_publish', { sourceDir: await source(), slug: 'stand' });
    const live = join(buildsDir, 'stand/assembly.json');
    await cp(live, join(buildsDir, 'stand/original.json'));
    await rm(live);
    await symlink('original.json', live);
    const before = await readFile(live, 'utf8');
    for (const y of [0.3, 0]) {
      const { failed, text } = await call('workshop_place', { slug: 'stand', environment: bare({ object: { on: 'floor', atM: [0, y, 0] } }) });
      expect([failed, text]).toEqual([true, expect.stringMatching(/assembly\.json is a link/)]);
      expect(await readFile(join(buildsDir, 'stand/original.json'), 'utf8')).toBe(before);
      expect((await lstat(live)).isSymbolicLink()).toBe(true);
    }
    expect(await readdir(buildsDir)).toEqual(['stand']);
  });

  it('does not take the last place away: that takes a reason', async () => {
    await call('workshop_publish', { sourceDir: await source(), slug: 'stand' });
    const before = await published();
    for (const environment of ['grid', 'bedroom']) {
      const { failed, text } = await call('workshop_place', { slug: 'stand', environment });
      expect([failed, text]).toEqual([true, expect.stringMatching(/nobody said where it is used[\s\S]*`tryIt\.neutral`/)]);
    }
    expect(await published()).toEqual(before);
    expect((await ask('tools/list')).result.tools.find(({ name }: any) => name === 'workshop_place').description).not.toContain('or "grid" for none');
  });

  it('keeps the page as it was when the model cannot stand there', async () => {
    await call('workshop_publish', { sourceDir: await source(), slug: 'stand' });
    const before = await published();
    const refused = async (args: object) => (await call('workshop_place', { slug: 'stand', ...args })).text;
    expect(await refused({ environment: bare({ object: { on: 'floor', atM: [0, 0.2, 0] } }) })).toMatch(/the top of the floor is 0 m high there/);
    expect(await refused({ environment: 'bathroom@1' })).toMatch(/bathroom@1 is not in the library/);
    expect(await refused({ environment: 'moon' })).toMatch(/tryIt\.environment must be one of/);
    expect(await refused({ environment: bare(), scenario: 'cat' })).toMatch(/there is no “cat”\. They are daily-use, side-bump, human-scale/);
    expect(await refused({ environment: 4 })).toMatch(/environment must be a place/);
    expect((await call('workshop_place', { slug: 'gone', environment: 'grid' })).text).toMatch(/There is no published model “gone”/);
    expect(await published()).toEqual(before);
  });
});
