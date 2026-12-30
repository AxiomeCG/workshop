// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import type { Vec3 } from '../../model/assemblySchema';
import { buildScene, meshOf, type LoadedScene } from '../../model/loadScene';
import { LIMITS, parseScene } from '../../model/sceneFile';
import { loadBox3D, STEP_S } from '../box3dWorld';
import { hullAround } from '../contactPieces';
import { boxCorners, createScenePlay, launchSpeed, runScene } from '../scenePlay';

const nothing = async (path: string): Promise<ArrayBuffer> => {
  throw new Error(`${path} is not there.`);
};
const make = (scene: Record<string, unknown>): Promise<LoadedScene> => buildScene(parseScene(JSON.stringify({ schemaVersion: '1.0', id: 'test', name: 'Test', ...scene })), nothing);
const run = async (scene: Record<string, unknown>) => runScene(await loadBox3D(), await make(scene));

const crate = (id: string, more: object = {}) => ({ id, body: 'free', massKg: 2, shapes: [{ box: [0.2, 0.2, 0.2], atM: [0, 0.1, 0] }], ...more });
const table = { id: 'table', body: 'fixed', shapes: [{ box: [0.8, 0.5, 0.8], atM: [0, 0.25, 0] }] };

describe('a scene in Box3D', () => {
  it('launches a thing to where it was told, whatever its mass', async () => {
    for (const massKg of [0.5, 40]) {
      const { items: [crateNow], launches, ok, sources } = await run({
        items: [{ ...table, atM: [1.5, 0, 0] }, crate('crate', { massKg, friction: 3, upright: true })],
        events: [{ atS: 0.5, launch: 'crate', toM: [1.5, 0.5, 0], overM: 0.2 }],
        expect: [{ item: 'crate', check: 'ends-on', on: 'table' }],
      });
      expect(ok).toBe(true);
      expect(crateNow!.massKg).toBeCloseTo(massKg, 3);
      expect(Math.abs(crateNow!.endsAtM[0] - 1.5)).toBeLessThan(0.12);
      expect(crateNow!.endsAtM[1]).toBeCloseTo(0.5, 2);
      expect(launches).toMatchObject([{ item: 'crate', source: 'formula' }]);
      expect(sources.formula[0]).toContain('Crate');
    }
    // Up by 0.7 m, then down by 0.2 m.
    const speed = launchSpeed({ x: 0, y: 0, z: 0 }, { x: 1, y: 0.5, z: 0 }, 0.2);
    expect(speed.y).toBeCloseTo(Math.sqrt(2 * 9.81 * 0.7), 1);
  });

  it('follows the rounded edge of a box: a ball rolls off it, and stays on a square one', async () => {
    const endsOn = async (roundM: number) => {
      const { items: [ball] } = await run({
        items: [{ id: 'block', body: 'fixed', shapes: [{ box: [0.2, 0.2, 0.2], atM: [0, 0.1, 0], roundM }] }, { id: 'ball', body: 'held', massKg: 0.05, atM: [0.092, 0.22, 0], shapes: [{ ball: 0.01 }] }],
        events: [{ atS: 0.1, drop: 'ball' }],
      });
      return ball!.endsOn;
    };
    expect(await endsOn(0)).toBe('block');
    expect(await endsOn(0.05)).toBe('floor');
  });

  it.each([[[0.96, 0.72, 0.04], 0.018], [[0.5, 0.025, 0.4], 0.008], [[0.97, 0.07, 0.2], 0.034], [[0.18, 0.03, 0.02], 0.01], [[0.08, 0.08, 0.08], 0.005], [[0.1, 0.1, 0.1], 0.0002]] as [Vec3, number][])('has all of what is seen of a box of %j with edges of %s m, and little more', (box, roundM) => {
    const seen = meshOf({ box, roundM }).getAttribute('position');
    const hull = hullAround(boxCorners(box, roundM))!;
    const points = Array.from({ length: seen.count }, (_, i) => new Vector3().fromBufferAttribute(seen, i));
    for (const point of points) for (const { normal, constantM } of hull.faces) expect(normal.dot(point)).toBeLessThan(constantM + 1e-6);
    // A square corner would be 0.73 times the radius away from what is seen.
    const inner = new Vector3(...box).divideScalar(2).subScalar(roundM);
    for (const corner of boxCorners(box, roundM)) {
      const out = new Vector3(...corner.toArray().map((value, k) => Math.max(0, Math.abs(value) - inner.getComponent(k)))).length() - roundM;
      expect(out).toBeLessThan(Math.max(0.16 * roundM, roundM < 0.001 ? 0.75 * roundM : 0) + 1e-9);
    }
  });

  it('gives a push its impulse: a heavy thing goes slower', async () => {
    const reach = async (massKg: number) => {
      const { items: [one] } = await run({ items: [crate('crate', { massKg, upright: true })], events: [{ atS: 0.2, push: 'crate', impulseNs: [4, 0, 0] }] });
      return one!.maxMovedM;
    };
    // v = J / m, then v² / 2µg: four times as far for half the mass.
    expect((await reach(2)) / (await reach(4))).toBeCloseTo(4, 0);
  });

  it('carries what is held, lets go of it, and moves a ghost through everything', async () => {
    const b3 = await loadBox3D();
    const play = createScenePlay(b3, await make({
      items: [crate('crate', { body: 'held', atM: [0, 1, 0] }), { id: 'ghost', body: 'ghost', shapes: [{ ball: 0.1 }] }, { ...table, atM: [0, 0, -2] }],
      events: [{ atS: 0, move: 'crate', toM: [1, 1, 0], forS: 1 }, { atS: 0, move: 'ghost', toM: [0, 0, -4], turnDeg: [0, 90, 0], forS: 1 }, { atS: 1.5, drop: 'crate' }],
    }));
    const until = (s: number) => {
      while (play.nowS() < s - STEP_S / 2) play.step();
    };
    until(1.4);
    expect(play.pose('crate').position).toMatchObject({ x: expect.closeTo(1, 3), y: expect.closeTo(1, 3) });
    expect(play.pose('ghost').position.z).toBeCloseTo(-4, 6);
    expect(play.pose('ghost').rotation.y).toBeCloseTo(Math.SQRT1_2, 6);
    until(1.9);
    // Falling for 0.4 s.
    expect(1 - play.pose('crate').position.y).toBeCloseTo(0.5 * 9.81 * 0.16, 1);
    while (!play.done()) play.step();
    expect(play.report().items).toMatchObject([{ id: 'crate', massKg: 2, endsOn: 'floor' }]);
    play.destroy();
    play.destroy();
  });

  it('stops things at the walls and at the glass, and lets them through a hole', async () => {
    const shoot = async (openings: object[], walls: object = { back: '#ffffff' }) => {
      const { items: [ball] } = await run({
        room: { sizeM: [3, 2.4, 3], floor: '#888888', walls, openings },
        items: [{ id: 'ball', body: 'free', massKg: 0.4, atM: [0, 1.2, 0], shapes: [{ ball: 0.1 }] }],
        events: [{ atS: 0, push: 'ball', impulseNs: [0, 1.2, -3.2] }],
      });
      return ball!.endsAtM[2];
    };
    const hole = { wall: 'back', atM: [0, 0.6], sizeM: [1, 1.4] };
    expect(await shoot([])).toBeGreaterThan(-1.5);
    expect(await shoot([{ ...hole, pane: '#88aaff' }])).toBeGreaterThan(-1.5);
    expect(await shoot([hole])).toBeLessThan(-1.7);
    expect(await shoot([], {})).toBeLessThan(-1.7);
  });

  it('judges what was expected, with what it measured and since when', async () => {
    const { ok, expected, items } = await run({
      items: [table, crate('stays', { atM: [-0.25, 0.5, 0] }), { id: 'pole', body: 'free', massKg: 1, atM: [0.3, 0.5, 0], shapes: [{ cylinder: [0.03, 0.6], atM: [0, 0.3, 0] }] }],
      events: [{ atS: 1, push: 'pole', impulseNs: [1, 0, 0], atM: [0, 0.6, 0] }],
      expect: [
        { item: 'stays', check: 'stays-on', on: 'table' }, { item: 'stays', check: 'stays-upright' }, { item: 'pole', check: 'tips-over' }, { item: 'pole', check: 'ends-on', on: 'floor' },
        { item: 'pole', check: 'stays-on', on: 'table', label: 'The pole holds' }, { item: 'pole', check: 'stays-upright' }, { item: 'pole', measure: 'tiltDeg', most: 10 }, { item: 'stays', measure: 'movedM', most: 0.01 },
      ],
    });
    expect(ok).toBe(false);
    expect(expected.map(({ status }) => status)).toEqual(['PASS', 'PASS', 'PASS', 'PASS', 'FAIL', 'FAIL', 'FAIL', 'PASS']);
    expect(expected[4]).toMatchObject({ label: 'The pole holds', measured: expect.stringMatching(/^Longest gap over 3 cm: [\d.]+ s \(limit: 0\.25 s\), ends on the floor$/), source: 'physics' });
    expect(expected[4]!.failedAtS).toBeGreaterThan(1);
    expect(items.find(({ id }) => id === 'pole')!.maxTiltDeg).toBeGreaterThan(80);
  });

  it('says how far and how long a thing was off its support, and never more than it measured', async () => {
    const hop = async (upNs: number, y = 0, pushAtS = 1) =>
      (await run({ items: [{ id: 'cube', body: 'free', massKg: 1, atM: [0, y, 0], shapes: [{ box: [0.2, 0.2, 0.2], atM: [0, 0.1, 0] }] }], events: [{ atS: pushAtS, push: 'cube', impulseNs: [0, upNs, 0] }], expect: [{ item: 'cube', check: 'stays-on', on: 'floor' }] })).expected[0]!;
    expect(await hop(0)).toMatchObject({ status: 'PASS', measured: 'From 0.5 s, the gap stayed within 3 cm.', wanted: 'a gap over 3 cm for 0.25 s at most, from 0.5 s on' });
    // Up by v² / 2g = 6 cm, and over 3 cm for some 0.17 s.
    expect(await hop(1.1)).toMatchObject({ status: 'PASS', measured: 'Longest gap over 3 cm: 0.17 s (limit: 0.25 s). Peak: 6 cm.' });
    expect((await hop(0.7)).measured).toBe('From 0.5 s, the gap stayed within 3 cm.');
    expect(await hop(3)).toMatchObject({ status: 'FAIL', measured: expect.stringMatching(/^Longest gap over 3 cm: 0\.58 s \(limit: 0\.25 s\), ends on the floor$/) });
  });

  it('lets it hop for 15 steps and not for 16, whenever that is, and says the time that it judged', async () => {
    const lifted = async (from: number, steps: number) =>
      (await run({
        items: [{ id: 'cube', body: 'held', massKg: 1, atM: [0, 0.1, 0], shapes: [{ box: [0.2, 0.2, 0.2] }] }], durationS: 2.5,
        events: [{ atS: from / 60, move: 'cube', toM: [0, 0.2, 0], forS: 0.05 }, { atS: (from + steps) / 60, move: 'cube', toM: [0, 0.1, 0], forS: 0.05 }],
        expect: [{ item: 'cube', check: 'stays-on', on: 'floor' }],
      })).expected[0]!;
    for (let from = 36; from < 96; from++) {
      expect(await lifted(from, 15), `from step ${from}`).toMatchObject({ status: 'PASS', measured: 'Longest gap over 3 cm: 0.25 s (limit: 0.25 s). Peak: 10 cm.' });
      expect(await lifted(from, 16), `from step ${from}`).toMatchObject({ status: 'FAIL', measured: 'Longest gap over 3 cm: 0.27 s (limit: 0.25 s), ends on the floor' });
    }
  });

  it.each([
    ['cylinder', { cylinder: [0.03, 0.1] }, 0.04],
    ['cone', { cone: [0.03, 0.036, 0.1] }, 0.034],
  ])('lets a described %s lean by the same whichever way it is knocked, and not fall without the energy for it', async (_, shape, impulse) => {
    const knocked = async (deg: number) => {
      const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
      return run({
        items: [{ id: 'cup', body: 'free', massKg: 0.2, shapes: [{ ...shape, atM: [0, 0.05, 0] }] }], durationS: 2.5,
        events: [{ atS: 0.5, push: 'cup', impulseNs: [impulse * c, 0, impulse * s], atM: [0, 0.1, 0] }], expect: [{ item: 'cup', check: 'stays-upright' }],
      });
    };
    const tilts: number[] = [];
    // 135 and 315 are the two that gave 10.7° and 90.1°.
    for (let deg = 0; deg < 360; deg += 15) {
      const { expected, items } = await knocked(deg);
      expect(expected[0], `${deg}°`).toMatchObject({ status: 'PASS' });
      tilts.push(items[0]!.maxTiltDeg);
    }
    expect(Math.max(...tilts) - Math.min(...tilts), tilts.join(' ')).toBeLessThanOrEqual(1);
  });

  it('knows how high the lowest point of each shape is, turned as it may be', async () => {
    const shapes: [object, number][] = [[{ box: [0.2, 0.2, 0.2] }, 0.1], [{ ball: 0.1 }, 0.1], [{ cylinder: [0.05, 0.2] }, 0.05], [{ cone: [0.06, 0, 0.2] }, 0.06], [{ capsule: [0.04, 0.2] }, 0.04]];
    for (const [i, [shape, half]] of shapes.entries()) {
      const held = async (gapM: number) => (await run({ items: [{ id: 'one', body: 'held', massKg: 1, atM: [0, half + gapM, 0], turnDeg: [90, 0, 0], shapes: [shape] }], durationS: 1, expect: [{ item: 'one', check: 'stays-on', on: 'floor' }] })).expected[0]!.status;
      expect([await held(0.028), await held(0.032)], `shape ${i}`).toEqual(['PASS', 'FAIL']);
    }
  });

  it('says of the end only what is so when the play stops', async () => {
    const end = async (scene: object) => (await run(scene as Record<string, unknown>)).expected[0]!;
    const ball = { id: 'ball', body: 'free', massKg: 1, atM: [0, 0.1, 0], shapes: [{ ball: 0.1 }] };
    const expectFloor = [{ item: 'ball', check: 'ends-on', on: 'floor' }];
    expect(await end({ items: [ball], expect: expectFloor })).toMatchObject({ measured: 'ends on the floor', wanted: 'when the play stops' });
    expect((await end({ items: [ball], events: [{ atS: 0, push: 'ball', impulseNs: [3, 0, 0] }], durationS: 1, expect: expectFloor })).measured).toBe('ends on the floor, still moving');
    expect((await end({ items: [{ ...ball, atM: [0, 2, 0] }], durationS: 0.5, expect: expectFloor })).measured).toMatch(/^ends with nothing right under its middle, still moving$/);
    // Rounded, it would be the limit itself, and look as if the result were wrong.
    const [slid] = (await run({ items: [{ ...ball }], events: [{ atS: 0, push: 'ball', impulseNs: [3, 0, 0] }], durationS: 1, expect: [{ item: 'ball', measure: 'movedM', most: 1 }] })).expected;
    expect(slid!.measured).toMatch(/^[\d.]+ m at most$/);
  });

  it('drops first, then throws, then pushes what comes at the same second, whatever the order in the file', async () => {
    const cube = { id: 'cube', body: 'held', massKg: 1, atM: [0, 1, 0], shapes: [{ box: [0.2, 0.2, 0.2], atM: [0, 0.1, 0] }] };
    const [drop, push, launch] = [{ atS: 1, drop: 'cube' }, { atS: 1, push: 'cube', impulseNs: [4, 0, 0] }, { atS: 1, launch: 'cube', toM: [0, 0, 1], overM: 0.2 }];
    const play = async (...events: object[]) => (await run({ items: [cube], events })).items;
    const first = await play(drop, push);
    expect(first[0]!.maxMovedM).toBeGreaterThan(2);
    expect(await play(push, drop)).toEqual(first);
    const thrown = await play(drop, launch, push);
    expect(thrown[0]!.endsAtM[0]).toBeGreaterThan(1);
    for (const events of [[push, launch, drop], [launch, drop, push], [push, drop, launch]]) expect(await play(...events)).toEqual(thrown);
  });

  it('gives the same results again, and says what is physics and what is for show', async () => {
    const scene = {
      items: [table, crate('a', { atM: [0, 0.8, 0], turnDeg: [20, 10, 5] }), crate('b', { atM: [0.05, 1.1, 0] }), { id: 'dots', body: 'ghost', shapes: [{ ball: 0.01 }] }],
      lights: [{ id: 'bulb', atM: [0, 2, 0], kelvin: 2700, lumens: 400 }],
    };
    const [first, again] = [await run(scene), await run(scene)];
    expect(again).toEqual(first);
    expect(first.hits.length).toBeGreaterThan(0);
    expect(first.sources.physics.join(' ')).toMatch(/A \(2 kg\), B \(2 kg\).+nothing bends or breaks/);
    expect(first.sources.decorative.join(' ')).toMatch(/nothing touches them: Dots.+how bright they really are/);
    expect(first.sources.formula).toEqual([]);
  });

  it('makes every shape, from the thinnest to the largest, and turns and scales it', async () => {
    const { thinM, sideM } = LIMITS;
    for (const size of [thinM, 0.05, sideM / 4]) {
      const shapes = [{ box: [size, size, size] }, { ball: size }, { cylinder: [size, size] }, { cone: [size, 0, size] }, { cone: [0, size, size] }, { capsule: [size, size * 2] }];
      const { items } = await run({ durationS: 0.5, items: shapes.map((shape, i) => crate(`s${i}`, { atM: [i, 6, 0], turnDeg: [30, 40, 50], scale: 0.9, shapes: [{ ...shape, atM: [0, size, 0], turnDeg: [10, 20, 30] }] })) });
      expect(items.map(({ massKg }) => massKg), `${size} m`).toEqual(shapes.map(() => 2));
    }
  });

  it('gives up on a scene that takes too long to work out', async () => {
    const b3 = await loadBox3D();
    const scene = await make({ items: [crate('crate')], durationS: 60 });
    expect(() => runScene(b3, scene, -1)).toThrow(/too heavy/);
  });
});
