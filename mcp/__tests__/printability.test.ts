// @vitest-environment node
/// <reference types="node" />
/** `workshop_printability` on files as an agent has them: an STL out of a CAD, or an assembly.json with its meshes. */
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vector3, type BufferGeometry } from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_BYTES } from '../../scripts/confined';
import * as checkTools from '../../src/cli/checkModel';
import { PRINTER_IDS, type Fit } from '../../src/model/assemblySchema';
import { FIT_KINDS } from '../../src/model/fitSchema';
import { geometryToStl } from '../../src/model/stlExport';
import { modelOf, type Model } from '../../src/print/__tests__/model';
import { box, done, extrude, together, without } from '../../src/print/__tests__/shapes';
import { solidOf } from '../../src/print/solid';
import { createWorkshopMcp } from '../workshop-mcp';

let root: string;
let mcp: ReturnType<typeof createWorkshopMcp>;
beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'workshop-print-')));
  const never = async () => { throw new Error('not for this tool'); };
  mcp = createWorkshopMcp({ buildsDir: join(root, 'builds'), libraryDir: join(root, 'library'), scenes: never, app: async () => checkTools });
});
afterAll(() => rm(root, { recursive: true }));

const call = async (args: unknown) => {
  const { result } = (await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workshop_printability', arguments: args } })) as any;
  const text = result.content[0].text as string;
  return { failed: result.isError === true, text, data: result.isError ? null : JSON.parse(text) };
};
const folder = () => mkdtemp(join(root, 'case-'));
/** As a CAD writes it: millimeters, Z up. */
const stlOf = async (geometry: BufferGeometry, name = 'part.stl') => {
  const path = join(await folder(), name);
  await writeFile(path, Buffer.from(geometryToStl(geometry)));
  return path;
};

/** A binary glTF of one solid. */
function glbOf(geometry: BufferGeometry): Buffer {
  const { index, attributes: { position } } = mergeVertices(geometry.clone().deleteAttribute('normal').deleteAttribute('uv'));
  const [points, corners] = [Buffer.from(Float32Array.from(position!.array).buffer), Buffer.from(Uint32Array.from(index!.array).buffer)];
  const json = JSON.stringify({
    asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    buffers: [{ byteLength: points.length + corners.length }],
    bufferViews: [{ buffer: 0, byteLength: points.length }, { buffer: 0, byteOffset: points.length, byteLength: corners.length }],
    accessors: [{ bufferView: 0, componentType: 5126, count: position!.count, type: 'VEC3', min: [-1, -1, -1], max: [1, 1, 1] }, { bufferView: 1, componentType: 5125, count: index!.count, type: 'SCALAR' }],
  });
  const text = Buffer.from(json.padEnd(Math.ceil(json.length / 4) * 4));
  const words = (...values: number[]) => Buffer.from(Uint32Array.from(values).buffer);
  return Buffer.concat([words(0x46546c67, 2, 28 + text.length + points.length + corners.length, text.length, 0x4e4f534a), text, words(points.length + corners.length, 0x004e4942), points, corners]);
}
const onDisk = async ({ manifest, geometries }: Model) => {
  const at = await folder();
  for (const { id, file } of manifest.parts) await writeFile(join(at, file), glbOf(geometries.get(id)!));
  const path = join(at, 'assembly.json');
  await writeFile(path, JSON.stringify(manifest));
  return path;
};

const SLIDES: Fit = { id: 'bar-in-rail', partIds: ['bar', 'rail'], kind: 'slide' };
const barInRail = (gap: number) => ({
  bar: box(10 - 2 * gap, 8, 30, [gap, 2, 0]),
  rail: extrude([[-10, -10], [20, -10], [20, 10], [10, 10], [10, 0], [0, 0], [0, 10], [-10, 10]], 30),
});

describe('an STL', () => {
  const floating = together(box(40, 10, 30), box(10, 8, 10, [30, 13, 0]));

  it('is read as it lies on the plate, and its places are those of the file', async () => {
    const { data } = await call({ path: await stlOf(floating, 'Cable clip.stl') });
    expect(data).toMatchObject({
      model: 'Cable clip', printer: { id: 'bambu-a1', takesMm: [256, 256, 256], from: 'default' },
      // Nobody said so.
      setting: { filament: 'PLA', layerMm: 0.2, supports: false, nozzleMm: 0.4, from: { filament: 'default', layerMm: 'default', supports: 'default', nozzleMm: 'default' } },
      found: { error: 1, warn: 0, unchecked: 0, note: 0 }, fits: [], unsaid: [],
    });
    const [notice] = data.notices;
    expect(notice).toMatchObject({ code: 'loose-piece', level: 'error', partIds: ['cable-clip'] });
    // The file stands in the middle of the plate with Z up: 35 − 20, −(5 − 15), and 17 up.
    expect(notice.atMm).toEqual([15, 10, 17]);
    expect(notice.evidence).toContainEqual({ name: 'From the rest', value: 3, unit: 'mm', from: 'mesh' });
    // What is for the screen stays out of it.
    expect(notice.marks).toBeUndefined();
    expect(data.parts).toMatchObject([{ id: 'cable-clip', liesMm: [40, 30, 21] }]);
    expect(data.grams).toMatchObject({ low: expect.any(Number), high: expect.any(Number) });
    expect(data.grams.written).toBeUndefined();
    expect(data.limits.join(' ')).toMatch(/how strong/i);
    expect(JSON.stringify(data)).not.toMatch(/guarantee|printable/i);
  });

  it('is not turned to a better side, and follows what is said of the print', async () => {
    // The middle of its weight is at 20 mm, just over the edge of its foot.
    const shelf = extrude([[0, 0], [20, 0], [20, 30], [60, 30], [60, 40], [0, 40]], 30);
    const path = await stlOf(shelf);
    expect((await call({ path })).data.notices).toMatchObject([{ code: 'overhang', level: 'error' }]);
    const { data } = await call({ path, supports: true, layerMm: 0.3, filament: 'PETG', printer: 'prusa-mini' });
    expect(data).toMatchObject({ printer: { id: 'prusa-mini', takesMm: [180, 180, 180], from: 'asked' }, setting: { filament: 'PETG', layerMm: 0.3, supports: true }, notices: [{ code: 'overhang', level: 'note' }] });
    // 1.27 in place of 1.24 g/cm³.
    expect(data.grams.solid).toBeCloseTo(1.27 * 36, 0);
    expect((await call({ path: await stlOf(box(200, 10, 150)), printer: 'prusa-mini' })).data.notices[0]).toMatchObject({ code: 'too-large', level: 'error' });
  });

  it('may be written as text', async () => {
    const path = join(await folder(), 'text.stl');
    const { array } = box(20, 20, 20).toNonIndexed().getAttribute('position');
    const corner = (i: number) => `vertex ${[0, 1, 2].map((k) => (array[i * 3 + k]! * 1000).toFixed(4)).join(' ')}`;
    await writeFile(path, `solid cube\n${Array.from({ length: 12 }, (_, f) => `facet normal 0 0 0\nouter loop\n${[0, 1, 2].map((k) => corner(f * 3 + k)).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid cube\n`);
    expect((await call({ path })).data).toMatchObject({ found: { error: 0, warn: 0 }, parts: [{ liesMm: [20, 20, 20] }] });
  });
});

it('takes the printers that the app knows', async () => {
  const { result } = (await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as any;
  const { inputSchema, description } = result.tools.find(({ name }: any) => name === 'workshop_printability');
  expect(inputSchema.properties.printer.enum).toEqual([...PRINTER_IDS]);
  for (const kind of FIT_KINDS) expect(description).toContain(kind);
});

describe('an assembly.json', () => {
  it('is read with its fits, and what it does not say of its parts is listed', async () => {
    // 30 mm high, from the foot of the rail to the top of the stop: the tightest way.
    const { data } = await call({ path: await onDisk(modelOf({ ...barInRail(0.11), stop: box(5, 20, 30, [20.5, 0, 0]) }, { fits: [SLIDES], grams: 30, space: { name: 'Drawer', sizeMm: { width: 60, depth: 50, height: 40 } } })) });
    expect(data).toMatchObject({ model: 'Model', printer: { from: 'written' }, setting: { from: { filament: 'written', layerMm: 'written', supports: 'written', nozzleMm: 'default' } }, grams: { written: 30 }, room: { name: 'Drawer', leftMm: 10, turned: false }, unsaid: [['rail', 'stop']] });
    expect(data.fits).toMatchObject([{ id: 'bar-in-rail', kind: 'slide', partIds: ['bar', 'rail'], answer: 'too-tight', gapMm: 0.11, wantedMm: { from: 0.15, aim: 0.2, to: 0.275 } }]);
    expect(data.fits[0].notice).toBeUndefined();
    expect(data.errors).toEqual({ outsideMm: 0, holeMm: -0.2, from: { outside: 'default', hole: 'default' } });
  });

  it('says of each setting whether it comes from the file or from the request, in what it found as well', async () => {
    const path = await onDisk(modelOf({ skin: box(30, 0.3, 30), arm: extrude([[0, 0], [20, 0], [20, 10], [60, 10], [60, 20], [0, 20]], 20, 50) }));
    const from = async (asked: object) => {
      const { printer, setting, notices } = (await call({ path, ...asked })).data;
      const of = (name: string) => notices.flatMap(({ evidence }: any) => evidence).find((one: any) => one.name === name).from;
      return { printer: printer.from, ...setting.from, inNotices: [of('Layer'), of('Supports')] };
    };
    expect(await from({})).toEqual({ printer: 'written', filament: 'written', layerMm: 'written', supports: 'written', nozzleMm: 'default', inNotices: ['written', 'written'] });
    expect(await from({ filament: 'PETG', layerMm: 0.3, supports: true })).toEqual({ printer: 'written', filament: 'asked', layerMm: 'asked', supports: 'asked', nozzleMm: 'default', inNotices: ['asked', 'asked'] });
    // The same value, said again, is that of the request.
    expect(await from({ layerMm: 0.2, printer: 'bambu-a1' })).toMatchObject({ printer: 'asked', layerMm: 'asked', supports: 'written', inNotices: ['asked', 'written'] });
  });

  it('has the reason of a fit that was not checked, and what to know of one that is good', async () => {
    const { bar, rail } = barInRail(0.2);
    const ask = async (pieces: Parameters<typeof modelOf>[0]) => (await call({ path: await onDisk(modelOf(pieces, { fits: [SLIDES] })) })).data;
    const open = await ask({ bar: { mesh: without(bar, 2), bought: true }, rail });
    expect(open).toMatchObject({ found: { unchecked: 1 }, fits: [{ answer: 'unchecked', why: 'the mesh of “bar” is not closed', gapMm: null }] });
    // Nobody said that they go together: it is told all the same.
    const unsaid = (await call({ path: await onDisk(modelOf({ bar: { mesh: without(bar, 2), bought: true }, rail })) })).data;
    expect(unsaid).toMatchObject({ found: { unchecked: 1 }, unsaid: [['bar', 'rail']] });
    expect(unsaid.notices.find(({ level }: any) => level === 'unchecked').message).toMatch(/the mesh of “bar” is not closed/);
    // On its end, the gap is along the height.
    const lying = await ask({ bar: { mesh: bar, print: { down: [-1, 0, 0] } }, rail: { mesh: rail, print: { down: [-1, 0, 0] } } });
    expect(lying.fits[0]).toMatchObject({ answer: 'good', way: [1, 0, 0], held: true, remark: expect.stringMatching(/along the height of the print/i) });
  });

  it('is judged by what was measured on the printer', async () => {
    const path = await onDisk(modelOf(barInRail(0.2), { fits: [SLIDES] }));
    const answer = async (measured?: object) => (await call({ path, ...(measured && { measured }) })).data;
    expect((await answer()).fits[0].answer).toBe('good');
    const data = await answer({ outsideMm: 20.2, holeMm: 9.8 });
    expect(data.fits[0]).toMatchObject({ answer: 'too-tight', wantedMm: { from: 0.25, aim: 0.3, to: 0.375 } });
    expect(data.errors).toMatchObject({ outsideMm: 0.2, holeMm: -0.2, from: { outside: 'measured', hole: 'measured' } });
  });

  it('that is made of wood is refused', async () => {
    expect(await call({ path: 'public/demos/nightstand/assembly.json' })).toMatchObject({ failed: true, text: expect.stringMatching(/fdm-print/) });
  });
});

describe('the files it makes', () => {
  const read = async (path: string) => {
    const data = await readFile(path);
    const geometry = new STLLoader().parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
    geometry.computeBoundingBox();
    const { openEdges } = done(solidOf(geometry.clone().scale(0.001, 0.001, 0.001)));
    return { openEdges, sizeMm: geometry.boundingBox!.getSize(new Vector3()).toArray().map((side) => Number(side.toFixed(1))), lowMm: Number(geometry.boundingBox!.min.z.toFixed(3)) };
  };

  it('are a test piece of a part, closed and on the plate, around a place of the file', async () => {
    const outDir = await folder();
    // 100 × 20 × 60 mm in the file, with its middle at 0, 0.
    const { data } = await call({ path: await stlOf(box(100, 60, 20), 'bracket.stl'), outDir, testPiece: { atMm: [45, 0, 50], sizeMm: 30 } });
    expect(data.testPieces).toMatchObject([{ partId: 'bracket', file: join(outDir, 'bracket-test-piece.stl'), says: expect.stringMatching(/^20 × 20 × 25 mm, [\d.]+ to [\d.]+ g by its mesh\.$/), notices: [] }]);
    expect(await read(data.testPieces[0].file)).toEqual({ openEdges: 0, sizeMm: [20, 20, 25], lowMm: 0 });
  });

  it('are one of each part of a fit', async () => {
    const outDir = await folder();
    const { data } = await call({ path: await onDisk(modelOf(barInRail(0.2), { fits: [SLIDES] })), outDir, testPiece: { fitId: 'bar-in-rail', sizeMm: 20 } });
    expect(data.testPieces.map(({ partId, file }: any) => [partId, file])).toEqual([['bar', join(outDir, 'model-bar-test-piece.stl')], ['rail', join(outDir, 'model-rail-test-piece.stl')]]);
    for (const { file } of data.testPieces) expect((await read(file)).openEdges).toBe(0);
  });

  it('have a name each, also for two parts that are called nearly the same', async () => {
    const outDir = await folder();
    const { bar, rail } = barInRail(0.2);
    const { data } = await call({ path: await onDisk(modelOf({ Pin: bar, pin: rail }, { fits: [{ id: 'f', partIds: ['Pin', 'pin'], kind: 'slide' }] })), outDir, testPiece: { fitId: 'f', sizeMm: 27 } });
    expect(data.testPieces.map(({ partId, file }: any) => [partId, file])).toEqual([['Pin', join(outDir, 'model-pin-test-piece.stl')], ['pin', join(outDir, 'model-pin-2-test-piece.stl')]]);
    const [own, other] = await Promise.all(data.testPieces.map(({ file }: any) => read(file)));
    expect(own).not.toEqual(other);
  });

  it('are none of a mesh whose faces are there twice', async () => {
    const outDir = await folder();
    const cube = box(16, 16, 16);
    const { data } = await call({ path: await stlOf(together(cube, cube)), outDir, testPiece: { atMm: [0, 0, 8], sizeMm: 20 } });
    expect(data).toMatchObject({ found: { error: 1 }, notices: [{ code: 'double-faces' }], testPieces: [{ refused: expect.stringMatching(/there twice/) }] });
    expect(await readdir(outDir)).toEqual([]);
  });

  it('are none when there is nothing to cut, and the reason is given', async () => {
    const outDir = await folder();
    const open = await call({ path: await stlOf(without(box(40, 40, 40), 2)), outDir, testPiece: { atMm: [0, 0, 20] } });
    expect(open.data.testPieces).toEqual([{ partId: 'part', refused: expect.stringMatching(/not closed/) }]);
    expect(await readdir(outDir)).toEqual([]);
  });

  it('are the coupon, also without any model', async () => {
    const outDir = await folder();
    const { data } = await call({ coupon: true, outDir });
    expect(data.coupon).toMatchObject({ file: join(outDir, 'workshop-coupon.stl'), drawnMm: { outsideMm: 20, holeMm: 10 } });
    expect(await read(data.coupon.file)).toMatchObject({ openEdges: 0, sizeMm: [34, 20, 5] });
  });

  it('never take the place of another file, nor go elsewhere', async () => {
    const [outDir, elsewhere] = [await folder(), await folder()];
    await writeFile(join(outDir, 'workshop-coupon.stl'), 'mine');
    expect(await call({ coupon: true, outDir })).toMatchObject({ failed: true, text: expect.stringMatching(/workshop-coupon\.stl is already there/) });
    expect(await readFile(join(outDir, 'workshop-coupon.stl'), 'utf8')).toBe('mine');
    const link = await folder();
    await symlink(join(elsewhere, 'new.stl'), join(link, 'workshop-coupon.stl'));
    expect((await call({ coupon: true, outDir: link })).failed).toBe(true);
    expect(await readdir(elsewhere)).toEqual([]);
    expect((await call({ coupon: true, outDir: join(outDir, 'not-there') })).failed).toBe(true);
    expect((await call({ coupon: true })).text).toMatch(/`outDir`/);
  });
});

describe('what it refuses', () => {
  const wrong = async (args: object) => {
    const { failed, text } = await call(args);
    expect(failed, text).toBe(true);
    expect(text).not.toContain('root:');
    return text;
  };

  it('is any other file, also behind a link', async () => {
    expect(await wrong({ path: '/etc/passwd' })).toMatch(/assembly\.json or an \.stl/);
    const at = await folder();
    await symlink('/etc/passwd', join(at, 'part.stl'));
    expect(await wrong({ path: join(at, 'part.stl') })).toMatch(/assembly\.json or an \.stl/);
    await mkdir(join(at, 'folder.stl'));
    expect(await wrong({ path: join(at, 'folder.stl') })).toMatch(/not a file/);
    expect(await wrong({})).toMatch(/`path`/);
  });

  it('is a file that is no STL, or says more than it has', async () => {
    const at = await folder();
    const write = async (name: string, data: Buffer) => {
      await writeFile(join(at, name), data);
      return join(at, name);
    };
    expect(await wrong({ path: await write('text.stl', Buffer.from('not a mesh at all')) })).toMatch(/no STL/);
    expect(await wrong({ path: await write('empty.stl', Buffer.alloc(84)) })).toMatch(/no triangle/);
    const lying = Buffer.from(geometryToStl(box(10, 10, 10)));
    lying.writeUInt32LE(400_000_000, 80);
    expect(await wrong({ path: await write('lying.stl', lying) })).toMatch(/no STL/);
    const broken = Buffer.from(geometryToStl(box(10, 10, 10)));
    broken.writeFloatLE(Number.NaN, 84 + 12);
    expect(await wrong({ path: await write('broken.stl', broken) })).toMatch(/not a number/);
    const large = await write('large.stl', Buffer.from('x'));
    await truncate(large, MAX_BYTES.glb + 1);
    expect(await wrong({ path: large })).toMatch(/too large/);
  });

  it('is a setting, a measure or a place that cannot be', async () => {
    const path = await stlOf(box(40, 40, 40));
    const outDir = await folder();
    expect(await wrong({ path, printer: 'other' })).toMatch(/printer must be one of bambu-a1/);
    expect(await wrong({ path, filament: 'Chocolate' })).toMatch(/filament .*PLA, PETG/);
    expect(await wrong({ path, layerMm: -1 })).toMatch(/layerMm/);
    expect(await wrong({ path, supports: 'yes' })).toMatch(/supports/);
    expect(await wrong({ path, measured: { outsideMm: 9.8 } })).toMatch(/19 to 21 mm/);
    expect(await wrong({ path, measured: { holeMm: '9.8' } })).toMatch(/holeMm/);
    expect(await wrong({ path, measured: { wallMm: 1 } })).toMatch(/outsideMm/);
    expect(await wrong({ path, outDir, testPiece: { atMm: [1, 2] } })).toMatch(/atMm/);
    expect(await wrong({ path, outDir, testPiece: { atMm: [0, 0, 20], sizeMm: 1000 } })).toMatch(/sizeMm/);
    expect(await wrong({ path, outDir, testPiece: { partId: 'lid', atMm: [0, 0, 0] } })).toMatch(/“lid”/);
    expect(await wrong({ path, outDir, testPiece: { fitId: 'lid' } })).toMatch(/no fit “lid”/);
    expect(await wrong({ path, testPiece: { atMm: [0, 0, 20] } })).toMatch(/`outDir`/);
    expect(await readdir(outDir)).toEqual([]);
  });
});
