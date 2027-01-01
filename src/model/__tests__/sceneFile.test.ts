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

describe('the joints of a scene', () => {
  const items = [
    { id: 'base', body: 'fixed', shapes: [BOX] }, { id: 'held', body: 'held', massKg: 1, shapes: [BOX] }, { id: 'ghost', body: 'ghost', shapes: [BOX] }, { id: 'tall', body: 'free', massKg: 1, upright: true, shapes: [BOX] },
    ...['crank', 'rod', 'wheel'].map((id) => ({ id, body: 'free', massKg: 1, shapes: [BOX] })),
  ];
  const turn = { id: 'turn', pivot: 'crank', on: 'base', axis: [0, 1, 0] };
  const up = { id: 'up', slide: 'rod', axis: [0, 1, 0] };
  const cam = [[0, 0], [90, 0.01], [180, 0]];
  const said = (change: Record<string, unknown>) => problemsOf(() => resolve({ items, ...change }));
  const following = (follows: object) => said({ joints: [turn, { ...up, follows: { joint: 'turn', ...follows } }] });

  it('take a pivot with a motor, what follows it, what is drawn, and what is expected of all that', () => {
    const joints = [{ ...turn, atM: [0, 0.1, 0], limitsDeg: [-90, 90], frictionNm: 0.01, spring: { nmPerDeg: 0.1, restDeg: 5, damping: 0.5 }, motor: { mostNm: 1, speedDegS: 30 }, byHand: true }, { ...up, follows: { joint: 'turn', cam } }, { id: 'round', pivot: 'wheel', axis: [0, 0, 1], follows: { joint: 'turn', ratio: -0.5 } }];
    const traces = [{ id: 'line', by: 'rod', atM: [0, -0.05, 0], on: 'floor', color: '#223344', widthM: 0.002, mostM: 2, wanted: [[[0, 0, 0], [0.1, 0, 0]]] }];
    const events = [{ atS: 1, drive: 'turn', speedDegS: 0 }];
    const expected = [{ joint: 'turn', check: 'stalls' }, { joint: 'up', measure: 'travelM', least: 0.01, most: 0.02 }, { joint: 'round', measure: 'endDeg', most: -10 }, { trace: 'line', measure: 'offM', most: 0.001 }, { trace: 'line', measure: 'lengthM', least: 0.1 }];
    expect(resolve({ items, joints, traces, events, expect: expected })).toMatchObject({ joints, traces, events, expect: expected });
    expect(resolve({ items })).toMatchObject({ joints: [], traces: [] });
  });

  it.each([
    [{ joints: [{ id: 'a', axis: [0, 1, 0] }] }, 'joints[0]: must have one of pivot, slide'],
    [{ joints: [{ ...turn, pivot: 'krank' }] }, 'joints[0].pivot: "krank" is not the id of an item. They are base, held, ghost, tall, crank, rod, wheel.'],
    [{ joints: [{ ...turn, axis: [0, 0, 0] }] }, 'joints[0].axis: must point somewhere, as [0, 1, 0] for up.'],
    [{ joints: [{ ...turn, limitsDeg: [10, 90] }] }, 'joints[0].limitsDeg: must go from 0 or less to 0 or more: 0 is where it starts.'],
    [{ joints: [{ ...up, limitsDeg: [0, 1] }] }, 'joints[0].limitsDeg: is not known here. The fields are id, pivot, slide, on, axis, limitsM,'],
    [{ joints: [{ ...turn, motor: { speedDegS: 30 } }] }, 'joints[0].motor.mostNm: must be a number from 0.000001 to 1000, and is nothing.'],
    [{ joints: [{ ...turn, spring: { nmPerDeg: 1 } }] }, 'joints[0].spring: goes with limitsDeg'],
    [{ joints: [{ ...turn, on: 'rod' }, { ...up, on: 'crank' }] }, 'joints[0].on: goes round in a ring: "crank" holds itself.'],
    [{ joints: [{ ...turn, pivot: 'held' }] }, 'joints[0].pivot: "held" is held: only what is "free" can be moved by a joint.'],
    [{ joints: [{ ...turn, pivot: 'tall' }] }, 'joints[0].pivot: "tall" is `upright`: leave that out'],
    [{ joints: [{ ...turn, on: 'ghost' }] }, 'joints[0].on: "ghost" is a ghost: nothing can hang on it.'],
    [{ joints: [turn], events: [{ atS: 1, launch: 'crank', toM: [1, 0, 0], overM: 0.1 }] }, 'events[0].launch: "crank" is held by the joint "turn": it cannot fly.'],
  ])('say what is wrong with a joint, where, and what to write: %#', (change, text) => {
    expect(said(change as Record<string, unknown>)).toContainEqual(expect.stringContaining(text));
  });

  it.each([
    [{ ratio: 2 }, 'ratio: goes with two joints of the same kind, and "turn" is a pivot. Use `perTurnM`'],
    [{}, ': must have one of ratio, perTurnM, cam, which says how far it goes.'],
    [{ perTurnM: 0.1, cam }, '; it has perTurnM and cam.'],
    [{ cam: [[0, 0.1], [90, 0]] }, 'cam: must start with [0, 0]'],
    [{ cam: [[0, 0], [90, 0.01], [80, 0]] }, 'cam[2]: must come after 90°, and is at 80°.'],
    [{ cam: [[0, 0], [90, 0.01], [91, 0.05]] }, 'cam[2]: is too steep: 0.04 meters from 90° to 91°, and 0.01 for each degree is the most.'],
    [{ cam: [[0, 0], [90, 0.01], [360, 0.01]] }, 'cam[2]: must be before 360, or [360, 0]'],
  ])('say what is wrong with a link: %#', (follows, text) => {
    const [problem] = following(follows);
    expect(problem).toMatch(/^joints\[1\]\.follows/);
    expect(problem).toContain(text);
  });

  it('let nothing follow itself, have a motor of its own, or follow what only closes a loop', () => {
    expect(said({ joints: [{ ...turn, follows: { joint: 'round', ratio: 1 } }, { id: 'round', pivot: 'wheel', axis: [0, 0, 1], follows: { joint: 'turn', ratio: 1 } }] })).toContain('joints[0].follows.joint: goes round in a ring: "turn" follows itself.');
    expect(said({ joints: [turn, { ...up, motor: { mostN: 1 }, follows: { joint: 'turn', perTurnM: 1 } }] })[0]).toMatch(/^joints\[1\]\.motor: must be left out: it follows another joint/);
    expect(said({ joints: [turn, { ...turn, id: 'again', on: 'rod' }, { ...up, follows: { joint: 'again', perTurnM: 1 } }] })[0]).toMatch(/^joints\[2\]\.follows: cannot be: "crank" hangs on the joint "turn", and "again" only closes a loop/);
  });

  it('say what to drive and what to expect', () => {
    const joints = [turn, { ...up, follows: { joint: 'turn', perTurnM: 1 } }, { id: 'round', pivot: 'wheel', axis: [0, 0, 1], motor: { mostNm: 1 } }];
    expect(said({ joints, events: [{ atS: 1, drive: 'turn', speedDegS: 1 }, { atS: 1, drive: 'up', speedMS: 1 }, { atS: 1, drive: 'round', speedMS: 1 }, { atS: 1, drive: 'nope', speedMS: 1 }] })).toEqual([
      'events[0].drive: "turn" has no motor. Give it one, with the most it gives: "motor": { "mostNm": 0.5 }.', 'events[1].drive: "up" follows "turn": drive that one.', 'events[2].speedMS: must be `speedDegS`: "round" is a pivot.', 'events[3].drive: "nope" is not the id of a joint. They are turn, up, round.',
    ]);
    const traces = [{ id: 'line', by: 'rod', on: 'floor' }];
    expect(said({ joints, traces, expect: [{ joint: 'turn', check: 'stalls' }, { joint: 'turn', measure: 'endM', most: 1 }, { joint: 'up', measure: 'endM' }, { trace: 'line', measure: 'offM', most: 1 }] })).toEqual([
      'expect[0].check: goes with a joint that has a motor, and "turn" has none.', 'expect[1].measure: must be one of endDeg, travelDeg, and is "endM".', 'expect[2]: must have `most` or `least`.', 'expect[3].measure: needs the lines to compare with: give "line" its `wanted`.',
    ]);
    expect(said({ traces: [{ id: 'line', by: 'rod', on: 'rod', mostM: 1000 }, { id: 'other', by: 'ghost', on: 'floor' }] })).toEqual(['traces[0].on: must be another item, or "floor".', `traces[0].mostM: must be a number from 0.001 to ${LIMITS.traceM}, and is 1000.`]);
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
