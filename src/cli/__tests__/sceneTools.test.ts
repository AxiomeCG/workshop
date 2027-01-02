// @vitest-environment node
/// <reference types="node" />
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { placeFiles, readManifest, readPlaced, tryPlaced } from '../checkModel';
import { keepElement, retireElement, searchLibrary, tryScene } from '../sceneTools';

const BIG_CAT = 'examples/big-cat-side-table';
let root: string;
let libraryDir: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'workshop-scenes-'));
});
afterAll(() => rm(root, { recursive: true }));
beforeEach(async () => {
  libraryDir = join(await mkdtemp(join(root, 'run-')), 'library');
  await cp('library', libraryDir, { recursive: true });
});

const folderOf = async (scene: object) => {
  const folder = await mkdtemp(join(root, 'scene-'));
  await writeFile(join(folder, 'scene.json'), JSON.stringify({ schemaVersion: '1.0', id: 'test', name: 'Test', ...scene }));
  return folder;
};
const elementOf = async (id: string, version: number) => JSON.parse(await readFile(join(libraryDir, id, String(version), 'element.json'), 'utf8'));
/** The cat of the library as a draft again, with something changed. */
const catDraft = async (change: (cat: any) => void) => {
  const { schemaVersion: _, id: _id, version: _version, ...cat } = await elementOf('cat', 1);
  change(cat);
  return folderOf({ elements: { cat }, items: [{ id: 'cat', use: 'cat' }] });
};

describe('the scenes of the repository', () => {
  it('has a side table that holds the cat, and leans more under the big one: only its weight changes', async () => {
    const { report, files } = await tryScene(BIG_CAT, libraryDir);
    expect(report).toMatchObject({ ok: true, atRest: true, expected: [{ label: 'The table leans by 3° or more', status: 'PASS' }, { label: 'The mug moves by 2 cm or more', status: 'PASS' }] });
    expect([...files.keys()]).toEqual(['scene.json', 'library/cat/1/element.json']);
    const scene = JSON.parse(await readFile(join(BIG_CAT, 'scene.json'), 'utf8'));
    scene.items[0].with.massKg = 4.2;
    const light = (await tryScene(await folderOf(scene), libraryDir)).report;
    expect(light.items.find(({ id }) => id === 'side-table')!.endTiltDeg).toBeLessThan(1);
    const lean = ({ items }: typeof report) => items.find(({ id }) => id === 'side-table')!.maxTiltDeg;
    expect(lean(report)).toBeGreaterThan(lean(light) + 2);
    expect(lean(report)).toBeLessThan(20);
  });

  it('expects of the side table only what is sure: it is so wherever the big cat lands on it', async () => {
    const scene = JSON.parse(await readFile(join(BIG_CAT, 'scene.json'), 'utf8'));
    const [x, y, z] = scene.events[0].toM;
    for (const [dx, dz] of [[-0.03, -0.02], [-0.03, 0.02], [0.03, -0.02], [0.03, 0.02], [0.02, 0], [0, 0.02]]) {
      scene.events[0].toM = [x + dx!, y, z + dz!];
      const { report } = await tryScene(await folderOf(scene), libraryDir);
      expect(report.ok, `${dx}, ${dz}`).toBe(true);
    }
    // Whether it falls is not: nobody should read it here.
    expect(scene.expect.some(({ check }: any) => check !== undefined)).toBe(false);
  }, 20_000);

  it('has a room for the night light, with the cat of the library in one line', async () => {
    const scene = JSON.parse(await readFile('examples/night-light-and-cat/scene.json', 'utf8'));
    expect(scene.items.find(({ id }: any) => id === 'cat').use).toBe('cat@1');
    // Without the lamp, which is not in the repository, the room and the cat still play.
    scene.items = scene.items.filter(({ id }: any) => id !== 'lamp');
    delete scene.lights;
    scene.expect = scene.expect.filter(({ item }: any) => item !== 'lamp');
    expect((await tryScene(await folderOf(scene), libraryDir)).report).toMatchObject({ ok: true, atRest: true });
  });

  /** An example with something changed, and its meshes next to it. */
  const changed = async (example: string, change: (scene: any) => void) => {
    const folder = await mkdtemp(join(root, 'scene-'));
    await cp(`examples/${example}`, folder, { recursive: true });
    const scene = JSON.parse(await readFile(join(folder, 'scene.json'), 'utf8'));
    change(scene);
    await writeFile(join(folder, 'scene.json'), JSON.stringify(scene));
    return (await tryScene(folder, libraryDir)).report;
  };
  const statuses = ({ expected }: { expected: { status: string }[] }) => expected.map(({ status }) => status);
  const joint = (scene: any, id: string) => scene.joints.find((one: any) => one.id === id);

  it('has a machine that draws the star that was wanted, and lifts its pen in between', async () => {
    const { report } = await tryScene('examples/star-machine', libraryDir);
    expect(report).toMatchObject({ ok: true, traces: [{ id: 'drawing', lines: 4, full: false }] });
    expect(report.traces![0]!.offM).toBeLessThan(1e-4);
    // A pen that stays down draws the ways between its lines too, and a cam that is a little too small another star.
    expect(statuses(await changed('star-machine', (scene) => (joint(scene, 'up-down').follows.cam = joint(scene, 'up-down').follows.cam.map(([deg, m]: number[], i: number) => [deg, i < 8 ? m : -0.008]).slice(0, -8))))).toEqual(['PASS', 'FAIL', 'FAIL']);
    expect(statuses(await changed('star-machine', (scene) => (joint(scene, 'left-right').follows.cam = joint(scene, 'left-right').follows.cam.map(([deg, m]: number[]) => [deg, m! * 0.97]))))[1]).toBe('FAIL');
  }, 30_000);

  it('has a bee that rises and flaps its wings, unless its crank is too weak to lift it', async () => {
    const { report } = await tryScene('examples/bee-toy', libraryDir);
    expect(report.ok).toBe(true);
    // What all that weighs on its cams takes at most, worked out from how steep they are.
    expect(report.joints![0]!.motor!.peak).toBeCloseTo(0.0364, 3);
    expect(statuses(await changed('bee-toy', (scene) => (joint(scene, 'crank').motor.mostNm = 0.005)))).toEqual(['FAIL', 'FAIL', 'FAIL', 'FAIL']);
  }, 30_000);

  it('has two gears that a cube stops: their motor gives all it has, and only then', async () => {
    const { report } = await tryScene('examples/two-gears', libraryDir);
    expect(report.ok).toBe(true);
    expect(report.joints).toMatchObject([{ motor: { effort: 0.15, speed: 0 } }, { follows: { joint: 'small' } }]);
    expect(report.joints![1]!.end).toBeCloseTo(report.joints![0]!.end / 2, 1);
    expect(statuses(await changed('two-gears', (scene) => (scene.events = [])))[0]).toBe('FAIL');
  }, 30_000);

  it.each([
    ['comes a little earlier', (scene: any) => (scene.events[0].atS = 2.9)],
    ['meets twice the motor', (scene: any) => (joint(scene, 'small').motor.mostNm = 0.3)],
  ])('has two gears that the cube stops as well when it %s', async (_, change) => {
    const report = await changed('two-gears', change);
    expect(statuses(report)).toEqual(['PASS', 'PASS', 'PASS']);
    expect(report.warnings).toBeUndefined();
  }, 30_000);
});

describe('docs/scenes.md', () => {
  it('has examples that play as they are written', async () => {
    const text = await readFile('docs/scenes.md', 'utf8');
    const [smallest, lifter, lantern] = [...text.matchAll(/```json\n([\s\S]+?)```/g)].map(([, json]) => json!);
    for (const scene of [smallest, lifter]) {
      const folder = await folderOf({});
      await writeFile(join(folder, 'scene.json'), scene!);
      expect((await tryScene(folder, libraryDir)).report.ok).toBe(true);
    }
    const drafts = await folderOf(JSON.parse(`{${lantern}}`));
    expect((await tryScene(drafts, libraryDir)).report.items[0]!.massKg).toBe(0.3);
    expect((await keepElement(drafts, 'lantern', libraryDir)).use).toBe('lantern@1');
  });
});

describe('docs/places.md', () => {
  /** The nightstand, tried as it says. */
  const modelWith = async (change: (tryIt: any) => void) => {
    const folder = await mkdtemp(join(root, 'model-'));
    await cp('public/demos/nightstand', folder, { recursive: true });
    const path = join(folder, 'assembly.json');
    const model = JSON.parse(await readFile(path, 'utf8'));
    const [example] = [...(await readFile('docs/places.md', 'utf8')).matchAll(/```json\n([\s\S]+?)```/g)].map(([, json]) => JSON.parse(json!));
    model.tryIt = example.tryIt;
    change(model.tryIt);
    await writeFile(path, JSON.stringify(model));
    return { folder, path };
  };

  it('has an example that is right as it is written', async () => {
    const { path } = await modelWith(() => {});
    const { assembly, places, notes } = await readPlaced(path, libraryDir);
    expect(places).toEqual([{ name: 'Next to the basin', standsOn: 'Counter', why: 'Assumed: a soap dish next to a bathroom basin, with wet hands around.' }]);
    expect(notes).toEqual([]);
    expect((await tryPlaced(assembly)).map(({ status }) => status)).toEqual(['PASS', 'PASS']);
  });

  it('keeps a named place where the model stands, once, and it is found again', async () => {
    const own = { name: 'Bare room', description: 'A bare room with a floor.', rights: 'Test, MIT.', items: [], object: { on: 'floor', atM: [0, 0, 0] } };
    const named = (place: object, environment = 'bare') => modelWith((tryIt) => Object.assign(tryIt, { environment, places: { bare: place }, scenarios: [tryIt.scenarios[0]] }));
    const { folder } = await named(own);
    expect(await keepElement(folder, 'bare', libraryDir)).toMatchObject({ use: 'bare@1', notes: [expect.stringMatching(/only left alone/)] });
    expect((await searchLibrary(libraryDir, 'bare room')).elements).toMatchObject([{ use: 'bare@1', kind: 'place' }]);
    await expect(keepElement(folder, 'bare', libraryDir)).rejects.toThrow('use "bare@1"');
    const { rights: _, ...noRights } = own;
    await expect(keepElement((await named({ ...noRights, daylight: 0.5 })).folder, 'bare', libraryDir, true)).rejects.toThrow('tryIt.places.bare.rights: is needed');
    await expect(keepElement((await named(own, 'grid')).folder, 'bare', libraryDir, true)).rejects.toThrow('that it stands there is the test of the place');
    const { path } = await modelWith((tryIt) => Object.assign(tryIt, { environment: 'bare@1', scenarios: [tryIt.scenarios[0]] }));
    expect((await readPlaced(path, libraryDir)).places).toEqual([{ name: 'Bare room', standsOn: 'the floor' }]);
  });
});

describe('a place that is kept', () => {
  const own = { name: 'Two of them', description: 'A floor with another one.', rights: 'Test, MIT.', items: [{ id: 'other', body: 'fixed', model: 'unit/assembly.json', atM: [1.5, 0, 0] }], object: { on: 'floor', atM: [0, 0, 0] } };
  const modelWithUnit = async (tryIt: object) => {
    const folder = await mkdtemp(join(root, 'model-'));
    await cp('public/demos/nightstand', folder, { recursive: true });
    await cp('public/demos/nightstand', join(folder, 'unit'), { recursive: true });
    const manifest = JSON.parse(await readFile(join(folder, 'assembly.json'), 'utf8'));
    Object.assign(manifest.tryIt, tryIt);
    await writeFile(join(folder, 'assembly.json'), JSON.stringify(manifest));
    return folder;
  };

  it('has all that it is made of, also the models: it opens from the library alone', async () => {
    const { use, folder } = await keepElement(await modelWithUnit({ environment: 'pair', places: { pair: own } }), 'pair', libraryDir);
    expect(await readdir(join(folder, 'unit/parts'))).toHaveLength(15);
    expect((await readdir(folder)).sort()).toEqual(['element.json', 'image.png', 'unit']);
    const elsewhere = await modelWithUnit({ environment: use });
    await rm(join(elsewhere, 'unit'), { recursive: true });
    const { assembly: { places } } = await readPlaced(join(elsewhere, 'assembly.json'), libraryDir);
    expect([...places!.values()][0]!.items.find(({ id }) => id === 'other')!.pieces).toHaveLength(15);
  });

  it('gives way to the one that came first, in words', async () => {
    const hall = (daylight: number) => ({ ...own, items: [], daylight });
    const folder = async (daylight: number) => modelWithUnit({ environment: 'hall', places: { hall: hall(daylight) } });
    await keepElement(await folder(0.1), 'hall', libraryDir);
    const both = await Promise.allSettled([keepElement(await folder(0.2), 'hall', libraryDir, true), keepElement(await folder(0.3), 'hall', libraryDir, true)]);
    const lost = both.find((one) => one.status === 'rejected')!;
    expect(both.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
    expect(String(lost.reason)).toMatch(/hall@2 was kept by somebody else at the same moment, and yours was not\. Read that one/);
    expect((await readdir(join(libraryDir, 'hall'))).sort()).toEqual(['1', '2', 'state.json']);
  });
});

describe('a model in a scene', () => {
  it('has the mass of its parts, and its files go along', async () => {
    const folder = await folderOf({ items: [{ id: 'nightstand', body: 'free', model: 'furniture/assembly.json' }], expect: [{ item: 'nightstand', check: 'stays-upright' }] });
    await cp('public/demos/nightstand', join(folder, 'furniture'), { recursive: true });
    const { report, files } = await tryScene(folder, libraryDir);
    expect(report.ok).toBe(true);
    const { parts } = JSON.parse(await readFile('public/demos/nightstand/assembly.json', 'utf8'));
    expect(report.items[0]!.massKg).toBeCloseTo(parts.reduce((sum: number, { massKg }: any) => sum + massKg, 0), 2);
    expect(files.has('furniture/parts/top-panel.glb')).toBe(true);
  });

  it('is told by its place when it is not there, or leads out of the folder', async () => {
    const model = { items: [{ id: 'a', body: 'free', model: 'assembly.json' }] };
    await expect(tryScene(await folderOf(model), libraryDir)).rejects.toThrow(/^items\[0\]\.model: assembly\.json could not be read\./);
    const folder = await folderOf({ items: [{ id: 'a', body: 'fixed', shapes: [{ glb: 'a.glb' }] }] });
    await symlink('/etc/hostname', join(folder, 'a.glb'));
    await expect(tryScene(folder, libraryDir)).rejects.toThrow(/^items\[0\]\.shapes\[0\]\.glb: a\.glb could not be read\. a\.glb leads outside of its folder\./);
  });
});

describe('the budget of a scene', () => {
  const unit = async (scene: object, change: (manifest: any) => void = () => {}) => {
    const folder = await folderOf(scene);
    await cp('public/demos/nightstand', join(folder, 'unit'), { recursive: true });
    const path = join(folder, 'unit/assembly.json');
    const manifest = JSON.parse(await readFile(path, 'utf8'));
    change(manifest);
    await writeFile(path, JSON.stringify(manifest));
    return folder;
  };
  const many = (count: number) => ({ items: Array.from({ length: count }, (_, i) => ({ id: `m${i}`, body: 'ghost', model: 'unit/assembly.json' })) });

  it('counts every part of the models, before a single mesh is read', async () => {
    const folder = await unit(many(41));
    await rm(join(folder, 'unit/parts'), { recursive: true });
    await expect(tryScene(folder, libraryDir)).rejects.toThrow('items: are made of 615 pieces together, with the parts of the models, and 600 is the most.');
    // Nor through a place of Try it.
    const model = await mkdtemp(join(root, 'model-'));
    await cp('public/demos/nightstand', model, { recursive: true });
    await cp('public/demos/nightstand', join(model, 'unit'), { recursive: true });
    const manifest = JSON.parse(await readFile(join(model, 'assembly.json'), 'utf8'));
    manifest.tryIt.environment = { name: 'Store', ...many(41), object: { on: 'floor', atM: [0, 0, 0] } };
    await writeFile(join(model, 'assembly.json'), JSON.stringify(manifest));
    await expect(placeFiles((await readManifest(join(model, 'assembly.json'))).manifest, model, libraryDir)).rejects.toThrow(/tryIt\.environment\.items: are made of 630 pieces/);
  });

  it('counts the model that is tried with the place around it, before a single mesh is read', async () => {
    const gallery = (count: number) => ({ name: 'Gallery', object: { on: 'floor', atM: [0, 0, 0] }, items: Array.from({ length: 10 }, (_, i) => ({ id: `g${i}`, body: 'ghost', atM: [0, 1, 0], shapes: Array.from({ length: i ? 60 : count }, () => ({ ball: 0.01 })) })) });
    const tried = async (count: number, massKg?: number) => {
      const folder = await mkdtemp(join(root, 'model-'));
      const manifest = JSON.parse(await readFile('public/demos/nightstand/assembly.json', 'utf8'));
      manifest.tryIt.environment = gallery(count);
      if (massKg) manifest.parts[0].massKg = massKg;
      await writeFile(join(folder, 'assembly.json'), JSON.stringify(manifest));
      return join(folder, 'assembly.json');
    };
    const files = async (path: string) => placeFiles((await readManifest(path)).manifest, dirname(path), libraryDir);
    await expect(files(await tried(60))).rejects.toThrow('tryIt.environment.items: are made of 615 pieces together, with the 15 parts of Scandinavian Nightstand, and 600 is the most.');
    // Its meshes are not there: the place is what is told.
    await expect(readPlaced(await tried(60), libraryDir)).rejects.toThrow(/615 pieces/);
    expect((await files(await tried(45))).size).toBe(0);
    await expect(files(await tried(1, 2001))).rejects.toThrow(/tryIt\.environment: Scandinavian Nightstand weighs 2012\.6 kg with all its parts, and 2000 kg is the most\./);
  });

  it('weighs a model with all its parts', async () => {
    const one = (body: string) => unit({ items: [{ id: 'm', name: 'Safe', body, model: 'unit/assembly.json' }] }, (manifest) => (manifest.parts[0].massKg = 2001));
    await expect(tryScene(await one('free'), libraryDir)).rejects.toThrow(/^items\[0\]\.model: Safe weighs 2012\.6 kg with all its parts, and 2000 kg is the most\./);
    expect((await tryScene(await one('fixed'), libraryDir)).report.ok).toBe(true);
  });
});

describe('the folder of the library', () => {
  const MESH = 'public/demos/nightstand/parts/leg-fl.glb';

  it('is only read for a version that a scene names, and never for a path that its author wrote', async () => {
    await cp(MESH, join(libraryDir, 'loose.glb'));
    const own = { items: [{ id: 'one', body: 'free', massKg: 1, shapes: [{ glb: 'library/loose.glb' }] }] };
    await expect(tryScene(await folderOf(own), libraryDir)).rejects.toThrow(/^items\[0\]\.shapes\[0\]\.glb: must not be in `library`/);
    // Also when the folder of the scene has one of that name, which would pass for the one of the library once published.
    const folder = await folderOf({ items: [{ id: 'one', body: 'free', model: 'assembly.json' }] });
    await cp('public/demos/nightstand', folder, { recursive: true });
    const manifest = JSON.parse(await readFile(join(folder, 'assembly.json'), 'utf8'));
    for (const file of ['library/loose.glb', './library//loose.glb']) {
      manifest.parts[0].file = file;
      await writeFile(join(folder, 'assembly.json'), JSON.stringify(manifest));
      await expect(tryScene(folder, libraryDir)).rejects.toThrow(/must not be in `library`/);
      await expect(readManifest(join(folder, 'assembly.json'))).rejects.toThrow(/^parts\[0\]\.file must not be in `library`/);
    }
  });

  it('is not replaced by what a model brings under the same name', async () => {
    const model = await mkdtemp(join(root, 'model-'));
    await cp('public/demos/nightstand', model, { recursive: true });
    await cp(join(libraryDir, 'cat/1'), join(model, 'library/cat/7'), { recursive: true });
    const element = join(model, 'library/cat/7/element.json');
    await writeFile(element, (await readFile(element, 'utf8')).replace('"version": 1', '"version": 7'));
    const manifest = JSON.parse(await readFile(join(model, 'assembly.json'), 'utf8'));
    manifest.tryIt.environment = { name: 'Bare', items: [{ id: 'tom', use: 'cat@7', atM: [2, 0, 0] }], object: { on: 'floor', atM: [0, 0, 0] } };
    await writeFile(join(model, 'assembly.json'), JSON.stringify(manifest));
    await expect(placeFiles((await readManifest(join(model, 'assembly.json'))).manifest, model, libraryDir)).rejects.toThrow('cat@7 is not in the library.');
  });

  it('is never written through a link', async () => {
    const draft = (id: string) => folderOf({ elements: { [id]: { name: id, description: 'Test', rights: 'MIT', item: { body: 'free', massKg: 1.5, shapes: [{ ball: 0.1, atM: [0, 0.1, 0] }] }, example: { items: [{ id: 'one', use: id }], expect: [{ item: 'one', check: 'ends-on', on: 'floor' }] } } }, items: [{ id: 'one', use: id }] });
    const sink = await mkdtemp(join(root, 'sink-'));
    await symlink(sink, join(libraryDir, 'linked'));
    await expect(keepElement(await draft('linked'), 'linked', libraryDir)).rejects.toThrow('“linked” of the library is not a folder of its own, but a link or a file: nothing is written there.');
    expect(await readdir(sink)).toEqual([]);
    await cp(join(libraryDir, 'cat'), sink, { recursive: true });
    await expect(retireElement('linked', 'test', libraryDir)).rejects.toThrow(/nothing is written there/);
    expect(await readFile(join(sink, 'state.json'), 'utf8')).toContain('kept');

    const marker = join(root, 'marker');
    await writeFile(marker, 'review marker');
    await mkdir(join(libraryDir, 'flag'));
    await symlink(marker, join(libraryDir, 'flag/state.json'));
    await keepElement(await draft('flag'), 'flag', libraryDir);
    expect(await readFile(marker, 'utf8')).toBe('review marker');
    expect((await lstat(join(libraryDir, 'flag/state.json'))).isFile()).toBe(true);
    await rm(join(libraryDir, 'flag/state.json'));
    await symlink(marker, join(libraryDir, 'flag/state.json'));
    await retireElement('flag', 'test', libraryDir);
    expect(await readFile(marker, 'utf8')).toBe('review marker');
    expect((await readdir(join(libraryDir, 'flag'))).sort()).toEqual(['1', 'state.json']);
  });
});

describe('the library', () => {
  it('finds the cat by its words, with its params and its versions', async () => {
    expect((await searchLibrary(libraryDir, 'house CAT')).elements).toMatchObject([{ use: 'cat@1', state: 'kept', versions: [1], params: { massKg: { min: 2, max: 10, unit: 'kg' } } }]);
    expect((await searchLibrary(libraryDir, 'dog')).elements).toEqual([]);
    expect((await searchLibrary(join(root, 'none'))).elements).toEqual([]);
  });

  it('keeps a new version next to the old one, and the first scene has the same results to the digit', async () => {
    const before = (await tryScene(BIG_CAT, libraryDir)).report;
    const old = await readFile(join(libraryDir, 'cat/1/element.json'), 'utf8');
    const heavier = await catDraft((cat) => {
      cat.params.massKg.default = 6;
      cat.item.friction = 0.5;
      cat.item.shapes[0].box = [0.16, 0.15, 0.36];
    });
    await expect(keepElement(heavier, 'cat', libraryDir)).rejects.toThrow('"cat" is in the library already: use "cat@1", or ask for a new version of it.');
    const { use, folder } = await keepElement(heavier, 'cat', libraryDir, true);
    expect(use).toBe('cat@2');
    expect((await readdir(folder)).sort()).toEqual(['element.json', 'image.png']);
    expect((await readFile(join(folder, 'image.png'))).subarray(1, 4).toString()).toBe('PNG');
    expect((await searchLibrary(libraryDir, 'cat')).elements).toMatchObject([{ use: 'cat@2', versions: [1, 2] }]);

    expect(await readFile(join(libraryDir, 'cat/1/element.json'), 'utf8')).toBe(old);
    expect((await tryScene(BIG_CAT, libraryDir)).report).toEqual(before);
    // The new one is really another cat.
    const scene = JSON.parse(await readFile(join(BIG_CAT, 'scene.json'), 'utf8'));
    scene.items[0].use = 'cat@2';
    expect((await tryScene(await folderOf(scene), libraryDir)).report.items).not.toEqual(before.items);
  });

  it('does not keep what has no rights, no test, a test that fails, or what is there already', async () => {
    const keep = async (change: (cat: any) => void) => keepElement(await catDraft(change), 'cat', libraryDir, true);
    await expect(keep((cat) => delete cat.rights)).rejects.toThrow(/^elements\.cat\.rights: is needed/);
    await expect(keep((cat) => delete cat.example)).rejects.toThrow(/^elements\.cat\.example: is needed/);
    await expect(keep((cat) => (cat.example.items = [{ id: 'cat', body: 'free', massKg: 1, shapes: [{ ball: 0.1 }] }, cat.example.items[0]]))).rejects.toThrow(/The same thing is in the library already: use "cat@1"/);
    const changed = (cat: any) => (cat.item.friction = 0.5);
    await expect(keep((cat) => (changed(cat), (cat.example.items = [{ id: 'step', body: 'fixed', shapes: [{ ball: 0.1 }] }, { id: 'cat', body: 'free', massKg: 1, shapes: [{ ball: 0.1 }] }]))))
      .rejects.toThrow(/^elements\.cat\.example\.items: must have an item with/);
    await expect(keep((cat) => (changed(cat), (cat.example.expect = [{ item: 'cat', check: 'tips-over' }])))).rejects.toThrow(/does not do what it expects, so it is not kept\. Cat tips over: 0° at most/);
    await expect(keepElement(await catDraft(() => {}), 'dog', libraryDir)).rejects.toThrow(/there is no draft "dog"\. There is cat\./);
    expect(await readdir(join(libraryDir, 'cat'))).toEqual(['1', 'state.json']);
  });

  it('does not keep a mechanism that only does what it expects because something was changed or left out on the way', async () => {
    const draft = (massKg: number, joint: object, expected: object, trace?: object) => {
      const item = { body: 'free', massKg, shapes: [{ box: [0.02, 0.02, 0.02] }] };
      const example = { durationS: 1, items: [{ id: 'a', use: 'slider', atM: [0, trace ? 0.03 : 1, 0] }], joints: [{ id: 'a', slide: 'a', axis: [1, 0, 0], ...joint }], ...(trace && { traces: [{ id: 'ink', by: 'a', on: 'floor', atM: [0, -0.03, 0], ...trace }] }), expect: [expected] };
      return folderOf({ elements: { slider: { name: 'Slider', description: 'A cube on a rail.', rights: 'Test, MIT.', item, example } }, items: [{ id: 'one', use: 'slider' }] });
    };
    // A weight that swings there and back in half a second is not stopped.
    const swings = await draft(1, { spring: { nPerM: (4 * Math.PI) ** 2, damping: 0 }, motor: { mostN: 2, speedMS: 0.5 } }, { joint: 'a', check: 'stalls' });
    // 10 N push a spring of 5000 N/m by 2 mm, and a line that may be 5 mm long is not 7 mm long.
    const stiff = await draft(0.02, { spring: { nPerM: 5000, damping: 1 }, motor: { mostN: 10, speedMS: 0.05 } }, { joint: 'a', measure: 'endM', least: 0.006 });
    const inked = await draft(0.05, { motor: { mostN: 50, speedMS: 1 } }, { trace: 'ink', measure: 'lengthM', least: 0.007 }, { mostM: 0.005 });
    for (const folder of [swings, stiff, inked]) await expect(keepElement(folder, 'slider', libraryDir)).rejects.toThrow(/does not do what it expects, so it is not kept/);
    expect((await searchLibrary(libraryDir, 'slider')).elements).toEqual([]);
  });

  it('does not propose what was retired, and the scenes that use it still work', async () => {
    const before = (await tryScene(BIG_CAT, libraryDir)).report;
    await retireElement('cat', 'A better one is there.', libraryDir);
    expect((await searchLibrary(libraryDir, 'house')).elements).toEqual([]);
    expect((await searchLibrary(libraryDir, 'cat')).elements).toMatchObject([{ state: 'retired', why: 'A better one is there.' }]);
    expect((await tryScene(BIG_CAT, libraryDir)).report).toEqual(before);
    await expect(retireElement('../cat', 'x', libraryDir)).rejects.toThrow(/is not in the library/);
  });

  it('takes the meshes of an element with it, and reads them from there', async () => {
    const folder = await folderOf({
      elements: { panel: { name: 'Panel', description: 'A board.', rights: 'MIT', item: { body: 'free', massKg: 1, shapes: [{ glb: 'mesh/panel.glb' }] }, example: { items: [{ id: 'panel', use: 'panel' }], expect: [{ item: 'panel', check: 'stays-upright' }] } } },
      items: [{ id: 'panel', use: 'panel' }],
    });
    await mkdir(join(folder, 'mesh'));
    await cp('public/demos/nightstand/parts/mid-shelf.glb', join(folder, 'mesh/panel.glb'));
    await keepElement(folder, 'panel', libraryDir);
    const { files, report } = await tryScene(await folderOf({ items: [{ id: 'one', use: 'panel@1' }], expect: [{ item: 'one', check: 'stays-upright' }] }), libraryDir);
    expect(report.ok).toBe(true);
    expect([...files.keys()]).toContain('library/panel/1/mesh/panel.glb');
  });
});
