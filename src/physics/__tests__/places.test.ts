// @vitest-environment node
import { readFileSync } from 'node:fs';
import { BoxGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../model/assemblySchema';
import type { Assembly } from '../../model/loadAssembly';
import { loadPlaces, placeFor } from '../../model/loadPlace';
import { loadBox3D } from '../box3dWorld';
import { runCrowdTest, whatVaries } from '../crowdTest';
import { checkPlaces, placeNotes } from '../placeCheck';
import { runDesignChecks } from '../scenarioRunner';

const library = async (path: string): Promise<ArrayBuffer> => {
  const file = readFileSync(path);
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
};

const table = { id: 'table', body: 'fixed', shapes: [{ box: [0.6, 0.5, 0.4], atM: [0, 0.25, 0] }] };
const room = { sizeM: [3, 2.4, 3], walls: { back: '#C9D6D3', left: '#C9D6D3' }, floor: '#C49A6C' };
const on = (atM: number[], more: object = {}) => ({ on: 'table', atM, ...more });
const placeWith = (more: object = {}) => ({ name: 'Test room', room, items: [table], object: on([0, 0.5, 0]), ...more });
const quiet = { id: 'rest', name: 'Rest', description: '', actions: [], assertions: [{ metric: 'remainsStanding', op: '==', value: true, label: 'Stands' }] };

/** A block of 10 cm and 1 kg, in this place. */
async function block(tryIt: object, sizeM: [number, number, number] = [0.1, 0.1, 0.1]): Promise<Assembly> {
  const [x, y, z] = sizeM;
  const manifest = parseManifest({
    schemaVersion: '1.0', id: 'block', name: 'Block', units: {'mesh': 'meters-yup', 'dimensions': 'mm'}, boundsMm: { width: x * 1000, height: y * 1000, depth: z * 1000 },
    materials: { oak: Object.values(JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8')).materials)[0] },
    parts: [{ id: 'block', name: 'Block', file: 'block.glb', materialId: 'oak', dimensionsMm: { x: x * 1000, y: y * 1000, z: z * 1000 }, assembledCenterM: [0, y / 2, 0], massKg: 1, volumeCm3: x * y * z * 1e6, explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0], group: 'carcass' }],
    joints: [], loadZones: [], steps: [], bom: [], tryIt,
  });
  const geometry = new BoxGeometry(...sizeM).translate(0, y / 2, 0);
  geometry.computeBoundingBox();
  return { manifest, geometries: new Map([['block', geometry]]), places: await loadPlaces(manifest, library), source: 'local' };
}
/** It slides, and does not tip. */
const FLAT: [number, number, number] = [0.1, 0.02, 0.1];
const FLAT_PUSH = 6;
const inPlace = (environment: unknown, ...scenarios: object[]) => block({ environment, scenarios: scenarios.length > 0 ? scenarios : [quiet] });
const problem = async (assembly: Assembly): Promise<string> => {
  const b3 = await loadBox3D();
  try {
    checkPlaces(b3, assembly);
    return 'none';
  } catch (error) {
    return (error as Error).message;
  }
};

describe('a model in a described place', () => {
  it('stands on the furniture, and falls from it when it is pushed off', async () => {
    const push = { ...quiet, id: 'push', actions: [{ atS: 0.2, kind: 'push', direction: 'side', multiplier: 12 }], expect: [{ item: 'object', check: 'stays-on', on: 'table' }] };
    const [rest, pushed] = await runDesignChecks(await inPlace(placeWith(), quiet, push));
    expect(rest).toMatchObject({ status: 'PASS', expected: [] });
    // It fell half a meter: that is not standing, whatever it landed on.
    expect(pushed!.status).toBe('FAIL');
    expect(pushed!.assertions[0]).toMatchObject({ status: 'FAIL' });
    expect(pushed!.expected).toMatchObject([{ status: 'FAIL', label: 'Block stays on Table' }]);
    expect(pushed!.cause).toContain('Block stays on Table');
  });

  it('gives the same results wherever the place puts it, and however it is turned', async () => {
    const push = { ...quiet, actions: [{ atS: 0.2, kind: 'push', direction: 'side', multiplier: 1 }] };
    const tilt = async (object: object) => (await runDesignChecks(await inPlace(placeWith({ object }), push)))[0]!.measures.maxTiltDeg;
    const straight = await tilt(on([0, 0.5, 0]));
    expect(await tilt(on([0.1, 0.5, -0.05], { turnDeg: [0, 130, 0] }))).toBeCloseTo(straight, 1);
  });

  it('is hit by what happens there, in the directions of the place', async () => {
    const ball = { id: 'ball', body: 'free', massKg: 2, atM: [0.25, 0.5, 0], shapes: [{ ball: 0.04, atM: [0, 0.04, 0] }] };
    const roll = { ...quiet, assertions: [], events: [{ atS: 0.2, push: 'ball', impulseNs: [-4, 0, 0] }], expect: [{ item: 'object', measure: 'movedM', least: 0.03 }] };
    // Turned, the model still gets it from the right of the room.
    const [result] = await runDesignChecks(await inPlace(placeWith({ items: [table, ball], object: on([0, 0.5, 0], { turnDeg: [0, 90, 0] }) }), roll));
    expect(result).toMatchObject({ status: 'PASS', assertions: [] });
  });

  it('is let go and pushed at the same second in either order', async () => {
    const box = { id: 'box', body: 'held', massKg: 1, atM: [0.2, 1, 0], shapes: [{ box: [0.05, 0.05, 0.05] }] };
    const [drop, push] = [{ atS: 0.2, drop: 'box' }, { atS: 0.2, push: 'box', impulseNs: [3, 0, 0] }];
    const far = async (events: object[]) => (await runDesignChecks(await inPlace(placeWith({ items: [table, box] }), { ...quiet, events, expect: [{ item: 'box', measure: 'movedM', least: 1.2 }] })))[0]!.expected[0]!;
    const first = await far([drop, push]);
    expect(first.status).toBe('PASS');
    expect(await far([push, drop])).toEqual(first);
  });

  it('may be named as anything, also "environment"', async () => {
    const shelf = placeWith({ name: 'Shelf' });
    for (const name of ['environment', 'shelf', 'scenario']) {
      const { manifest, places } = await block({ environment: placeWith({ name: 'Study' }), places: { [name]: shelf }, scenarios: [quiet, { ...quiet, id: 'own', environment: name }] });
      expect(manifest.tryIt!.scenarios.map((scenario) => placeFor({ manifest, places }, scenario)!.name)).toEqual(['Study', 'Shelf']);
      expect(places!.size).toBe(2);
    }
  });

  it('may change from one scenario to the next, with data only', async () => {
    const narrow = placeWith({ name: 'Shelf', items: [{ ...table, shapes: [{ box: [0.6, 0.02, 0.12], atM: [0, 1.19, 0] }] }], object: on([0, 1.2, 0]) });
    const push = { ...quiet, actions: [{ atS: 0.2, kind: 'push', direction: 'front', multiplier: FLAT_PUSH }] };
    const assembly = await block({ environment: 'wide', places: { wide: placeWith({ items: [{ ...table, shapes: [{ box: [2, 0.5, 2], atM: [0, 0.25, 0] }] }] }), narrow }, scenarios: [{ ...push, id: 'a' }, { ...push, id: 'b', environment: 'narrow' }, { ...push, id: 'c', environment: 'grid' }] }, FLAT);
    expect([...assembly.places!.keys()]).toEqual(['wide', 'narrow']);
    expect(placeFor(assembly, assembly.manifest.tryIt!.scenarios[2])).toBeNull();
    const results = await runDesignChecks(assembly);
    expect(results.map(({ status }) => status)).toEqual(['PASS', 'FAIL', 'PASS']);
  });

  it('is tried fifty times in its place too', async () => {
    const shelf = placeWith({ items: [{ ...table, shapes: [{ box: [0.6, 0.5, 0.12], atM: [0, 0.25, 0] }] }] });
    const push = { ...quiet, actions: [{ atS: 0.2, kind: 'push', direction: 'front', multiplier: FLAT_PUSH }] };
    const there = await block({ environment: shelf, scenarios: [push] }, FLAT);
    const plain = await block({ environment: 'grid', scenarios: [push] }, FLAT);
    const falls = async (assembly: Assembly) => (await runCrowdTest(assembly, assembly.manifest.tryIt!.scenarios[0]!)).runs.filter(({ passed }) => !passed).length;
    expect(await falls(there)).toBeGreaterThan(await falls(plain));
  }, 20_000);

  /** A ball that comes down on the table, beside a tall block. */
  const thrown = (more: object = {}) => ({ ...quiet, events: [{ atS: 0.4, launch: 'ball', toM: [0.15, 0.56, 0], overM: 0.3 }], ...more });
  const withBall = placeWith({ items: [table, { id: 'ball', name: 'Ball', body: 'free', massKg: 0.5, atM: [1, 0.05, 0], shapes: [{ ball: 0.05 }] }] });
  const TALL: [number, number, number] = [0.05, 0.25, 0.05];

  it('is tried fifty times with what happens there done in fifty ways, the same ones each time', async () => {
    const assembly = await block({ environment: withBall, scenarios: [thrown()] }, TALL);
    const [scenario] = assembly.manifest.tryIt!.scenarios;
    const first = await runCrowdTest(assembly, scenario!);
    // Fifty throws, and not one of them fifty times.
    expect(new Set(first.runs.map(({ tiltDeg }) => tiltDeg)).size).toBeGreaterThan(10);
    expect(await runCrowdTest(assembly, scenario!)).toEqual(first);
    expect(whatVaries(assembly, scenario!)).toEqual([
      'where “Ball” is aimed, by up to 4 cm each way', 'how high “Ball” jumps, by up to 20 %', 'the mass of “Ball”, by up to 25 %', 'when it happens, by up to 0.2 s',
    ]);
    // The place itself is not changed by it.
    expect(assembly.places!.values().next().value!.items.find(({ id }) => id === 'ball')!.massKg).toBe(0.5);
  }, 30_000);

  it('says that nothing can change when nothing happens, or only the camera moves, and with a hand', async () => {
    const camera = { ...quiet, id: 'camera', events: [{ atS: 0.2, camera: { fromM: [1, 1, 1], lookAtM: [0, 0.5, 0] } }] };
    const assembly = await inPlace(withBall, quiet, camera);
    for (const scenario of assembly.manifest.tryIt!.scenarios) expect(whatVaries(assembly, scenario)).toEqual([]);
    expect(whatVaries(assembly, { ...assembly.manifest.tryIt!.scenarios[0]!, hand: { acts: [] }, actions: [{ atS: 1, kind: 'push' }] })).toEqual([]);
  });

  it('says why some fall: what lets them stand once it is as in the scenario', async () => {
    const push = { ...quiet, actions: [{ atS: 0.2, kind: 'push', direction: 'side', multiplier: 2 }] };
    const assembly = await block({ environment: 'grid', scenarios: [push] }, TALL);
    const [scenario] = assembly.manifest.tryIt!.scenarios;
    // The strongest shove that it stands, then half of the crowd is stronger or comes from a corner.
    const stands = async (multiplier: number) => (await runDesignChecks({ ...assembly, manifest: { ...assembly.manifest, tryIt: { ...assembly.manifest.tryIt!, scenarios: [{ ...scenario!, actions: [{ atS: 0.2, kind: 'push', direction: 'side', multiplier }] }] } } }))[0]!.status === 'PASS';
    let multiplier = 0.2;
    while (await stands(multiplier * 1.05)) multiplier *= 1.05;
    const { failed, why } = await runCrowdTest(assembly, { ...scenario!, actions: [{ atS: 0.2, kind: 'push', direction: 'side', multiplier }] });
    expect(failed).toBeGreaterThan(0);
    expect(why).toMatch(new RegExp(`^${failed} of 50 fell(: |\\. In (all of them|\\d+ of these ${failed}), )the shove was 1\\.\\d\\d( to 1\\.\\d\\d)? times as strong as in the scenario\\. With a shove as strong as in the scenario, (it stands|(they stand|that one stands)(; the other (one still fails|\\d+ still fail))?)\\.$`));
    const strong = await runCrowdTest(assembly, { ...scenario!, actions: [{ atS: 0.2, kind: 'push', direction: 'side', multiplier: multiplier * 4 }] });
    expect(strong.why).toMatch(/^\d+ of 50 fell\. So does the scenario as it is written: what each run changes is not the reason\.$/);
  }, 60_000);

  it('does not blame what comes after the fall, and says how many of all it explains', async () => {
    // A bar that stops 1 mm from the block, then a ball that is thrown elsewhere, 4 s after the last fall.
    const environment = placeWith({
      items: [{ id: 'ball', name: 'Ball', body: 'free', massKg: 0.1, atM: [1, 0.05, 0], shapes: [{ ball: 0.05 }] }, { id: 'bar', name: 'Bar', body: 'held', massKg: 0.35, atM: [-0.3, 0.2, 0], shapes: [{ box: [0.04, 0.04, 0.16] }] }],
      object: { on: 'floor', atM: [0, 0, 0] },
    });
    const events = [{ atS: 0.5, move: 'bar', toM: [-0.046, 0.2, 0], forS: 0.15 }, { atS: 5, launch: 'ball', toM: [1.3, 0.05, 0], overM: 0.12 }];
    const assembly = await block({ environment, scenarios: [{ ...quiet, events }] }, TALL);
    const { failed, why } = await runCrowdTest(assembly, assembly.manifest.tryIt!.scenarios[0]!);
    expect(failed).toBeGreaterThan(5);
    expect(why).toMatch(new RegExp(`^${failed} of 50 fell\\. In (all of them|\\d+ of these ${failed}), “Bar” was carried .+ from its place\\. Carried to its place, they stand`));
    expect(why).not.toMatch(/Ball/);
  }, 60_000);

  it('plays shoves of two directions as they are written before it says that the scenario falls too', async () => {
    const assembly = await block({ environment: 'grid', scenarios: [quiet] }, TALL);
    const [scenario] = assembly.manifest.tryIt!.scenarios;
    const shoves = (multiplier: number, ...directions: ('side' | 'front')[]) => ({ ...scenario!, actions: directions.map((direction) => ({ atS: 0.2, kind: 'push' as const, direction, multiplier })) });
    const stands = async (one: typeof scenario) => (await runDesignChecks({ ...assembly, manifest: { ...assembly.manifest, tryIt: { ...assembly.manifest.tryIt!, scenarios: [one!] } } }))[0]!.status === 'PASS';
    let multiplier = 0.2;
    while (await stands(shoves(multiplier * 1.05, 'side'))) multiplier *= 1.05;
    // Over a corner it holds what it does not hold on one side.
    const both = shoves(multiplier * 0.7, 'side', 'front');
    expect([await stands(both), await stands(shoves(multiplier * 0.7, 'side', 'side'))]).toEqual([true, false]);
    const { failed, why } = await runCrowdTest(assembly, both);
    expect(failed).toBeGreaterThan(0);
    expect(why).not.toMatch(/So does the scenario/);
  }, 60_000);

  it('takes a place of the library, and says otherwise where it stands and why', async () => {
    const assembly = await inPlace({ use: 'childs-bedroom@1', why: 'On the chest.', object: { on: 'chest', atM: [0.8, 0.39, -1.2] } });
    const place = placeFor(assembly)!;
    expect(place).toMatchObject({ name: "A child's bedroom", why: 'On the chest.', from: 'childs-bedroom@1', object: { on: 'chest' } });
    expect(place.items.find(({ id }) => id === 'cat')!.pieces.length).toBeGreaterThan(5);
    expect(await problem(assembly)).toBe('none');
  });
});

describe('a place where the model cannot stand', () => {
  it.each([
    ['in a wall', placeWith({ items: [{ ...table, atM: [0, 0, -1.3] }], object: on([0, 0.5, -1.48]) }), /tryIt\.environment \(“Test room”\): the model is 3 cm inside the back wall\. Move `object\.atM`/],
    ['in something', placeWith({ items: [table, { id: 'box', body: 'fixed', atM: [0.05, 0.5, 0], shapes: [{ box: [0.1, 0.3, 0.3], atM: [0, 0.15, 0] }] }] }), /inside “Box”\. .*move that item/],
    ['over nothing', placeWith({ object: on([1, 0.5, 0]) }), /there is nothing of “Table” under \[1, 0\]/],
    ['in the air', placeWith({ object: on([0, 0.8, 0]) }), /the top of “Table” is 0\.5 m high there, and the model is put at 0\.8 m\. Use 0\.5/],
    ['too near to the edge', placeWith({ object: on([0.31, 0.5, 0]) }), /there is nothing of “Table” under/],
    ['on a table that tips under it', placeWith({ items: [{ ...table, body: 'free', massKg: 0.5, shapes: [{ box: [0.4, 0.02, 0.3], atM: [0, 0.49, 0] }, { cylinder: [0.04, 0.48], atM: [0, 0.24, 0] }] }], object: on([0.13, 0.5, 0]) }), /does not stay on “Table”: it falls, with nobody near it/],
  ])('says what is wrong: %s', async (_, environment, wanted) => {
    expect(await problem(await inPlace(environment))).toMatch(wanted);
  });

  it('is told with its place in the file, and with what is not there', async () => {
    await expect(inPlace(placeWith({ object: { on: 'shelf', atM: [0, 0, 0] } }))).rejects.toThrow('tryIt.environment.object.on: "shelf" is not the id of an item. They are table.');
    await expect(inPlace(placeWith({ items: [table, { ...table, id: 'object' }] }))).rejects.toThrow('"object" is the name of what is tried here');
    await expect(inPlace(placeWith(), { ...quiet, events: [{ atS: 0, push: 'cat', impulseNs: [1, 0, 0] }] })).rejects.toThrow('tryIt.scenarios[0].events[0].push: "cat" is not the id of an item. They are table, object.');
    await expect(inPlace('grid', { ...quiet, expect: [] })).rejects.toThrow(/expect must be left out/);
    await expect(inPlace('bathroom@1')).rejects.toThrow('tryIt.environment.use: bathroom@1 is not in the library.');
    await expect(inPlace('cat@1')).rejects.toThrow('cat@1 is a thing, and not a place to stand in');
    await expect(inPlace(placeWith({ object: on([0, 0.5, 0], { turnDeg: [90, 0, 0] }) }))).rejects.toThrow('a model stands as it was built');
  });
});

describe('what an agent is told', () => {
  it('is to write a place, unless a plain background is wanted', async () => {
    expect(placeNotes(await inPlace('grid'))[0]).toMatch(/“Block” is tried in an empty space.*`tryIt\.environment`.*`tryIt\.neutral`/);
    expect(placeNotes(await inPlace('bedroom'))[0]).toMatch(/the scenery “bedroom”, where nothing is solid/);
    expect(placeNotes(await block({ environment: 'grid', neutral: 'A spare part: no place changes how it is judged.', scenarios: [quiet] }))).toEqual([]);
    expect(placeNotes(await block({ environment: 'grid', neutral: 'n/a', scenarios: [quiet] }))).toHaveLength(1);
    const { tryIt: _, ...manifest } = (await inPlace('grid')).manifest;
    expect(placeNotes({ manifest, geometries: new Map() })[0]).toMatch(/no place, without any test/);
  });

  it('is to let something happen there: left alone, it is not tried', async () => {
    const note = async (...scenarios: object[]) => placeNotes(await inPlace(placeWith(), ...scenarios));
    const still = { ...quiet, id: 'still', actor: { assetId: 'workshop-hand', clip: 'Open', anchorM: [0, 0.6, 0.5] }, actions: [{ atS: 1, kind: 'actor-clip', clip: 'Grasp' }] };
    expect(await note(quiet)).toEqual([expect.stringMatching(/^“Block” is only left alone in “Test room”: .*one likely accident.*`push`.*`events`.*docs\/places\.md/)]);
    expect(await note(quiet, still)).toHaveLength(1);
    expect(await note(quiet, { ...quiet, id: 'a', actions: [{ atS: 0.2, kind: 'push' }] })).toEqual([]);
    expect(await note(quiet, { ...quiet, id: 'b', events: [{ atS: 0, push: 'object', impulseNs: [0, 0, 0.1] }] })).toEqual([]);
    // What happens on the plain floor says nothing of that place.
    expect(await note(quiet, { ...quiet, id: 'c', environment: 'grid', actions: [{ atS: 0.2, kind: 'push' }] })).toHaveLength(1);
  });

  it('is what the hand goes through, and how high the feet of a person are', async () => {
    const hand = (anchorM: number[]) => ({ ...quiet, actor: { assetId: 'workshop-hand', clip: 'Push', anchorM } });
    const atWall = placeWith({ items: [{ ...table, atM: [0, 0, -1.3] }], object: on([0, 0.5, -1.4]) });
    const nudged = { ...quiet, id: 'nudged', actions: [{ atS: 0.2, kind: 'push' }] };
    expect(placeNotes(await inPlace(atWall, hand([0, 0.15, -0.1]), nudged))[0]).toMatch(/“Rest”: The hand goes through the back wall: it is only drawn/);
    expect(placeNotes(await inPlace(placeWith(), hand([0, 0.15, -0.1]), nudged))).toEqual([]);
    const person = (y: number) => ({ ...quiet, actor: { assetId: 'workshop-dummy', clip: 'Idle', anchorM: [0, y, 0.8] } });
    expect(placeNotes(await inPlace(placeWith(), person(0), nudged))[0]).toMatch(/50 cm above the floor.*should be -0\.5/);
    expect(placeNotes(await inPlace(placeWith(), person(-0.5), nudged))).toEqual([]);
  });
});
