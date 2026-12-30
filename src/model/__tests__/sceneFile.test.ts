// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Vec3 } from '../assemblySchema';
import { piecesAround, wallsOf } from '../roomShell';
import { LIMITS, parseElement, parseScene, resolveScene, SceneError, type LibraryElement, type SceneFile } from '../sceneFile';

const BOX = { box: [0.1, 0.1, 0.1] };
/** The smallest scene there is, with something changed. No room, no model, nothing to build. */
const scene = (change: Record<string, unknown> = {}) => ({ schemaVersion: '1.0', id: 'test', name: 'Test', items: [{ id: 'box', body: 'free', massKg: 1, shapes: [BOX] }], ...change });
const parse = (change?: Record<string, unknown>) => parseScene(JSON.stringify(scene(change)));
const resolve = (change?: Record<string, unknown>, library = new Map<string, LibraryElement>()) => resolveScene(parse(change), library);
const problemsOf = (run: () => unknown): string[] => {
  try {
    run();
  } catch (error) {
    if (error instanceof SceneError) return error.problems;
    throw error;
  }
  return [];
};

const DRAFT = {
  name: 'Lantern', description: 'A paper lantern.',
  params: { massKg: { default: 0.2, min: 0.1, max: 1, unit: 'kg' }, paper: { default: '#FFEEDD' } },
  item: { body: 'free', massKg: '$massKg', shapes: [{ ball: 0.1, color: '$paper' }] },
};

describe('a scene file', () => {
  it('takes a scene without a room and without anything to build', () => {
    expect(resolve().items).toMatchObject([{ id: 'box', name: 'Box', atM: [0, 0, 0], folder: '' }]);
  });

  it('tells every mistake at once, each with its place', () => {
    const problems = problemsOf(() =>
      parse({
        rom: {},
        room: { sizeM: [3, 2.4, 3], floor: 'brown', walls: { back: '#FFFFFF' }, openings: [{ wall: 'left', atM: [0, 1], sizeM: [1, 1] }, { wall: 'back', atM: [1.2, 1], sizeM: [1, 1] }] },
        items: [{ id: 'lamp', body: 'free', shapes: [{ box: [0.1, 0.1] }, { cylindre: [1, 2] }] }, { id: 'lamp', body: 'solid', shapes: [BOX] }],
        events: [{ atS: 99, launch: 'cat', toM: [0, 0, 0], overM: 0.1 }, { atS: 1, drop: 'lamp', push: 'lamp' }],
        expect: [{ item: 'lamp', check: 'stays-on', on: 'tabel' }, { item: 'lamp', measure: 'tiltDeg' }],
      }),
    );
    expect(problems).toHaveLength(LIMITS.problems);
    for (const place of ['the scene.rom:', 'items[0].massKg:', 'items[0].shapes[0].box:', 'items[0].shapes[1].cylindre:', 'items[1].id:', 'items[1].body:', 'events[0].atS:', 'events[0].launch: "cat" is not the id of an item. They are lamp.']) {
      expect(problems.some((text) => text.startsWith(place)), place).toBe(true);
    }
    expect(problemsOf(() => parse({ room: { sizeM: [3, 2.4, 3], floor: '#aaa', walls: { back: '#FFFFFF' }, openings: [{ wall: 'left', atM: [0, 1], sizeM: [1, 1] }, { wall: 'back', atM: [1.2, 1], sizeM: [1, 1] }] } }))).toEqual([
      'room.openings[0].wall: is the left wall, which the room does not have.', 'room.openings[1]: goes over the edge of the back wall.',
    ]);
  });

  it('says where the JSON is broken, and does not quote the file', () => {
    const [text] = problemsOf(() => parseScene('{\n  "id": "x",\n  secret }'));
    expect(text).toBe('scene.json: is not valid JSON. See line 3, column 3.');
  });

  it('refuses what is too much, and every way out of its folder', () => {
    expect(problemsOf(() => parse({ items: Array.from({ length: LIMITS.items + 1 }, (_, i) => ({ id: `b${i}`, body: 'fixed', shapes: [BOX] })) }))[0]).toMatch(/^items: has 151 entries/);
    expect(problemsOf(() => resolve({ items: Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, body: 'fixed', shapes: Array(LIMITS.shapes).fill(BOX) })) }))[0]).toMatch(/^items: have 1280 shapes/);
    expect(problemsOf(() => parseScene(' '.repeat(LIMITS.text + 1)))[0]).toMatch(/too large/);
    // In bytes, as the guide says: this one has three for each character.
    const long = JSON.stringify(scene({ description: '例' })).padEnd(LIMITS.text - 2);
    expect(parseScene(long).name).toBe('Test');
    expect(problemsOf(() => parseScene(long.replace(/ +$/, '例'.repeat(LIMITS.text / 2))))[0]).toMatch(/too large, at most 256 KiB/);
    expect(problemsOf(() => parseScene(`${long} `))[0]).toMatch(/too large/);
    for (const box of [[1e9, 1, 1], [0, 1, 1], [null, 1, 1], ['1', 1, 1]]) expect(problemsOf(() => parse({ items: [{ id: 'b', body: 'fixed', shapes: [{ box }] }] }))[0]).toMatch(/^items\[0\]\.shapes\[0\]\.box\[0\]: must be a number/);
    for (const glb of ['../x.glb', '/etc/x.glb', 'a/../../x.glb', 'http://evil.example/x.glb', '//evil/x.glb', '%2e%2e/x.glb', 'x.glb?y', 'a\\x.glb', 'x.gltf', '.x.glb']) {
      expect(problemsOf(() => parse({ items: [{ id: 'b', body: 'fixed', shapes: [{ glb }] }] })), glb).toHaveLength(1);
    }
    expect(problemsOf(() => parse({ items: [{ id: 'floor', body: 'fixed', shapes: [BOX] }] }))[0]).toMatch(/^items\[0\]\.id/);
    expect(problemsOf(() => parseScene(`{"schemaVersion":"1.0","id":"a","name":"A","__proto__":{"x":1},"items":[]}`))[0]).toMatch(/__proto__: is not known/);
  });

  it('only moves what is held or a ghost, drops what is held, and pushes what is free by then', () => {
    const items = [
      { id: 'free', body: 'free', massKg: 1, shapes: [BOX] }, { id: 'held', body: 'held', massKg: 1, shapes: [BOX] },
      { id: 'fixed', body: 'fixed', shapes: [BOX] }, { id: 'ghost', body: 'ghost', shapes: [BOX] },
    ];
    const play = (...events: unknown[]) => problemsOf(() => resolve({ items, events }));
    const move = { toM: [0, 1, 0], forS: 1 };
    const push = { impulseNs: [1, 0, 0] };
    expect(play({ atS: 0, move: 'held', ...move }, { atS: 0, move: 'ghost', ...move }, { atS: 1, drop: 'held' }, { atS: 2, push: 'held', ...push }, { atS: 0, push: 'free', ...push })).toEqual([]);
    expect(play({ atS: 0, move: 'free', ...move })[0]).toMatch(/^events\[0\]\.move: "free" is free/);
    expect(play({ atS: 0.5, move: 'held', ...move }, { atS: 1, drop: 'held' })[0]).toMatch(/dropped at 1 s, before this move ends/);
    expect(play({ atS: 1, drop: 'held' }, { atS: 0.5, push: 'held', ...push })[0]).toMatch(/still held at 0.5 s/);
    expect(play({ atS: 1, push: 'fixed', ...push })[0]).toMatch(/"fixed" is fixed/);
    expect(problemsOf(() => resolve({ items, expect: [{ item: 'fixed', check: 'stays-upright' }, { item: 'free', check: 'ends-on', on: 'ghost' }] }))).toHaveLength(2);
    expect(problemsOf(() => resolve({ items, expect: [{ item: 'free', check: 'ends-on', on: 'floor' }] }))).toEqual([]);
  });
});

describe('something to use again', () => {
  const library = new Map([['lantern@2', { ...DRAFT, schemaVersion: '1.0', id: 'lantern', version: 2 } as LibraryElement]]);
  const use = (item: object, elements?: unknown) => resolve({ items: [{ id: 'one', ...item }], ...(elements !== undefined && { elements }) }, library);

  it('is a draft of the scene, or a version of the library, at the same place as what is described', () => {
    const [kept] = use({ use: 'lantern@2', with: { massKg: 0.5 }, atM: [1, 0, 0] }).items;
    expect(kept).toMatchObject({ id: 'one', name: 'Lantern', massKg: 0.5, atM: [1, 0, 0], folder: 'library/lantern/2/', shapes: [{ ball: 0.1, color: '#FFEEDD' }], from: { version: 2, values: [{ name: 'massKg', value: 0.5, unit: 'kg' }, { name: 'paper', value: '#FFEEDD' }] } });
    const [draft] = use({ use: 'lantern' }, { lantern: DRAFT }).items;
    expect(draft).toMatchObject({ massKg: 0.2, folder: '', from: { version: null } });
  });

  it('is refused without its version, unknown, or with a value it does not take', () => {
    expect(problemsOf(() => use({ use: 'lantern' }))[0]).toMatch(/^items\[0\]\.use: "lantern" is not a draft.+add the version/);
    expect(problemsOf(() => use({ use: 'lantern@3' }))[0]).toBe('items[0].use: lantern@3 is not in the library.');
    expect(problemsOf(() => use({ use: 'lantern@2', with: { massKg: 3 } }))[0]).toBe('items[0].with.massKg: must be a number from 0.1 to 1, and is 3.');
    expect(problemsOf(() => use({ use: 'lantern@2', with: { paper: 'url(x)' } }))[0]).toMatch(/^items\[0\]\.with\.paper: must be a color/);
    expect(problemsOf(() => use({ use: 'lantern@2', with: { size: 3 } }))[0]).toMatch(/^items\[0\]\.with\.size: is not known here\. The fields are massKg, paper\./);
    expect(problemsOf(() => use({ use: 'constructor' }, {}))[0]).toMatch(/is not a draft/);
  });

  it('is checked with the values it has by default, also as a file of the library', () => {
    const broken = { ...DRAFT, item: { ...DRAFT.item, massKg: '$weight' } };
    expect(problemsOf(() => use({ use: 'lantern' }, { lantern: broken }))[0]).toBe('elements.lantern.item.massKg: "$weight" is not one of its params.');
    const file = JSON.stringify({ ...DRAFT, schemaVersion: '1.0', id: 'lantern', version: 2 });
    expect(parseElement(file, { id: 'lantern', version: 2 }).name).toBe('Lantern');
    expect(problemsOf(() => parseElement(file, { id: 'lantern', version: 1 }))[0]).toMatch(/not the element its folder says/);
  });
});

describe('the walls of a room', () => {
  it('are whole but for their openings, which may be next to or above each other', () => {
    const openings = [{ x: -0.5, y: 1.5, w: 0.6, h: 0.8 }, { x: -0.6, y: 0.4, w: 0.8, h: 0.5 }, { x: 1, y: 1, w: 0.7, h: 2 }];
    const pieces = piecesAround(3, 2.4, openings);
    const area = (all: { w: number; h: number }[]) => all.reduce((sum, { w, h }) => sum + w * h, 0);
    expect(area(pieces)).toBeCloseTo(3 * 2.4 - area(openings));
    for (const { x, y } of openings) expect(pieces.some((one) => Math.abs(one.x - x) < one.w / 2 && Math.abs(one.y - y) < one.h / 2)).toBe(false);
  });

  it('have an opening where the room says, on each side', () => {
    const room: SceneFile['room'] = {
      sizeM: [4, 2.5, 3] as Vec3, floor: '#fff', walls: { back: '#aaa', left: '#bbb', right: '#ccc', front: '#ddd' },
      openings: (['back', 'left', 'right', 'front'] as const).map((wall) => ({ wall, atM: [0.8, 1], sizeM: [0.4, 0.4] })),
    };
    const places = wallsOf(room).map(({ atM: [x, , z], turnY, openings: [hole] }) => [x + Math.cos(turnY) * hole!.x, z - Math.sin(turnY) * hole!.x].map((value) => Number(value.toFixed(6))));
    expect(places).toEqual([[0.8, -1.5], [-2, 0.8], [2, 0.8], [0.8, 1.5]]);
  });
});
