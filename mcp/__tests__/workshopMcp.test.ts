// @vitest-environment node
/// <reference types="node" />
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { get, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_BYTES } from '../../scripts/confined';
import { serveWorkshop } from '../../scripts/serve-workshop';
import { checkModel, readManifest, readModel } from '../../src/cli/checkModel';
import { createWorkshopMcp, linesOf } from '../workshop-mcp';

const NIGHTSTAND = 'public/demos/nightstand';
let root: string;
let buildsDir: string;
let mcp: ReturnType<typeof createWorkshopMcp>;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'workshop-mcp-')));
});
afterAll(() => rm(root, { recursive: true }));
beforeEach(async () => {
  buildsDir = join(await mkdtemp(join(root, 'run-')), 'builds');
  mcp = createWorkshopMcp({ buildsDir, app: async () => ({ checkModel, readManifest, readModel }) });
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

  it('lists three tools, each with the schema of what it takes', async () => {
    const { result } = await ask('tools/list');
    expect(result.tools.map(({ name, inputSchema }: any) => [name, inputSchema.type, inputSchema.required])).toEqual([
      ['workshop_publish', 'object', ['sourceDir', 'slug']],
      ['workshop_check', 'object', ['manifestPath']],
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
    expect(data).toEqual({ url: 'http://127.0.0.1:9099/?build=demo-nightstand', parts: 15, joints: 1, scenarios: 3 });
    expect((await readdir(join(buildsDir, 'demo-nightstand'))).sort()).toEqual(['assembly.json', 'parts']);
    expect(await readdir(join(buildsDir, 'demo-nightstand/parts'))).toHaveLength(15);
    expect(await readdir(buildsDir)).toEqual(['demo-nightstand']);
    expect(await checkModel(join(buildsDir, 'demo-nightstand/assembly.json'), () => {})).toBe(0);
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
    const { failed, text } = await call('workshop_publish', { sourceDir: NIGHTSTAND, slug });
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
    const { failed } = await call('workshop_publish', { sourceDir: NIGHTSTAND, slug: 'trap' });
    expect(failed).toBe(true);
    expect(await readdir(elsewhere)).toEqual([]);
  });

  it('refuses a folder or an argument that is not one', async () => {
    for (const sourceDir of [join(root, 'none'), join(NIGHTSTAND, 'assembly.json'), 7]) expect((await call('workshop_publish', { sourceDir, slug: 'one' })).failed).toBe(true);
  });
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

  it('does not read just any file', async () => {
    const { failed, text } = await call('workshop_check', { manifestPath: '/etc/passwd' });
    expect(failed).toBe(true);
    expect(text).not.toContain('root:');
  });
});

it('workshop_list gives the builds that are there, and nothing else of the folder', async () => {
  expect((await call('workshop_list', {})).data).toEqual({ builds: [] });
  await call('workshop_publish', { sourceDir: NIGHTSTAND, slug: 'b-two' });
  await call('workshop_publish', { sourceDir: NIGHTSTAND, slug: 'a-one' });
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
    await call('workshop_publish', { sourceDir: NIGHTSTAND, slug: 'one' });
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
    expect((await say('{"jsonrpc":"2.0","id":2,"method":"tools/list"}')).result.tools).toHaveLength(3);
    const checked = await say(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'workshop_check', arguments: { manifestPath: `${NIGHTSTAND}/assembly.json` } } }));
    expect(checked.id).toBe(3);
    expect(JSON.parse(checked.result.content[0].text).ok).toBe(true);
  } finally {
    child.kill();
  }
}, 60_000);
