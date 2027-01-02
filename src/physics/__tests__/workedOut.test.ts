// @vitest-environment node
/**
 * Mechanisms whose answers were worked out by hand, with the formulas of a textbook, before they were played. What a scene says
 * of itself is only as good as this: `PASS` is for what really holds, with the values that its author gave.
 */
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { camCurve } from '../../model/camCurve';
import { buildScene } from '../../model/loadScene';
import { parseScene, type Cam } from '../../model/sceneFile';
import { loadBox3D } from '../box3dWorld';
import { createScenePlay, runScene, type ScenePlay, type SceneReport } from '../scenePlay';

const G = 9.81;
const RAD = Math.PI / 180;
/** How long a mechanism is worked out at once: nothing is known better in time than that. */
const PART_S = 1 / 240;
type Scene = Record<string, unknown>;
const make = (scene: Scene) =>
  buildScene(parseScene(JSON.stringify({ schemaVersion: '1.0', id: 'test', name: 'Test', ...scene })), async (path) => {
    throw new Error(`${path} is not there.`);
  });
const run = async (scene: Scene) => runScene(await loadBox3D(), await make({ durationS: 1, ...scene }));
const play = async (scene: Scene) => createScenePlay(await loadBox3D(), await make({ durationS: 20, ...scene }));
const until = (now: ScenePlay, seconds: number, each?: () => void) => {
  while (now.nowS() < seconds - 1e-9) {
    now.step();
    each?.();
  }
};
const jointOf = ({ joints }: SceneReport, id = 'a') => joints!.find((one) => one.id === id)!;
const statuses = ({ expected }: SceneReport) => expected.map(({ status }) => status);

/** A cube of 20 mm and 100 g. About its middle, it takes 6.667e-6 kg·m² to turn. */
const cube = (id = 'a', atM = [0, 1, 0], more: object = {}) => ({ id, body: 'free', massKg: 0.1, atM, shapes: [{ box: [0.02, 0.02, 0.02] }], ...more });
const pivot = (id: string, more: object = {}) => ({ id, pivot: id, axis: [0, 1, 0], ...more });
const slide = (id: string, more: object = {}) => ({ id, slide: id, axis: [1, 0, 0], ...more });
const upright = { axis: [0, 1, 0] };
/** Up by 20 mm in half a turn, and down again. In the middle of its way, it goes by 0.03 / π m for a radian. */
const CAM: Cam = [[0, 0], [180, 0.02]];

describe('what turns and slides', () => {
  it('is where a train of gears, a screw and a pivot on a pivot put it', async () => {
    const train = await run({ items: [cube(), cube('b', [0.1, 1, 0]), cube('c', [0.2, 1, 0])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 120 } }), pivot('b', { follows: { joint: 'a', ratio: -0.5 } }), pivot('c', { follows: { joint: 'b', ratio: -1.5 } })] });
    for (const [id, end] of [['a', 120], ['b', -60], ['c', 90]] as const) expect(jointOf(train, id).end).toBeCloseTo(end, 1);
    expect(jointOf(train).motor!.speed).toBeCloseTo(120, 2);

    const back = await run({ items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: -75 } }), pivot('b', { follows: { joint: 'a', ratio: -2 } })] });
    for (const [id, end] of [['a', -75], ['b', 150]] as const) expect(jointOf(back, id).end).toBeCloseTo(end, 1);

    // A screw carries the weight of what it lifts, by as much as its pitch.
    const screw = await run({ items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 180 } }), slide('b', { ...upright, follows: { joint: 'a', perTurnM: 0.06 } })] });
    expect(jointOf(screw).end).toBeCloseTo(180, 1);
    expect(screw.items.find(({ id }) => id === 'b')!.endsAtM[1]).toBeCloseTo(1.03, 3);
    expect(jointOf(screw).motor!.effort).toBeCloseTo((0.1 * G * 0.06) / (2 * Math.PI), 4);
    expect(jointOf(screw, 'b').follows!.effort).toBeCloseTo(0.1 * G, 3);

    const nested = await run({ items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { motor: { mostNm: 10, speedDegS: 90 } }), pivot('b', { on: 'a', motor: { mostNm: 10, speedDegS: -90 } })] });
    for (const [id, end] of [['a', 90], ['b', -90]] as const) expect(jointOf(nested, id).end).toBeCloseTo(end, 1);
    nested.items.find(({ id }) => id === 'b')!.endsAtM.forEach((value, i) => expect(value).toBeCloseTo([0, 1, -0.1][i]!, 3));
  });

  it('gives what a cam, a spring and friction take', async () => {
    const lifted = await run({ items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 90 } }), slide('b', { ...upright, spring: { nPerM: 100, damping: 0 }, follows: { joint: 'a', cam: CAM } })] });
    expect(jointOf(lifted, 'b').end).toBeCloseTo(0.01, 4);
    expect(jointOf(lifted, 'b').follows!.effort).toBeCloseTo(0.1 * G + 1, 2);
    expect(jointOf(lifted).motor!.effort).toBeCloseTo(((0.1 * G + 1) * 0.03) / Math.PI, 4);

    const rubbed = await run({ items: [cube()], joints: [slide('a', { frictionN: 0.8, motor: { mostN: 5, speedMS: 0.2 } })] });
    expect(jointOf(rubbed).end).toBeCloseTo(0.2, 3);
    expect(jointOf(rubbed).motor).toMatchObject({ effort: 0.8, speed: 0.2 });

    const hung = await run({ items: [cube()], joints: [slide('a', { ...upright, spring: { nPerM: 50, damping: 1 } })] });
    expect(jointOf(hung).end).toBeCloseTo(-(0.1 * G) / 50, 4);
  });

  it('follows one order after the other, and stands still when they are over', async () => {
    const told = await run({ items: [cube()], joints: [pivot('a', { motor: { mostNm: 0.1 } })], events: [{ atS: 0, drive: 'a', speedDegS: 120, forS: 0.5 }, { atS: 0.5, drive: 'a', speedDegS: -60, forS: 0.25 }] });
    expect(jointOf(told).highest).toBeCloseTo(60, 1);
    expect(jointOf(told).end).toBeCloseTo(45, 1);
    expect(jointOf(told).motor!.speed).toBe(0);
  });

  it('slides down a slope as far as the formula says, ahead by half a part of a step', async () => {
    const now = await play({ items: [cube('a', [0, 2, 0])], joints: [slide('a', { axis: [4, -3, 0] })] });
    until(now, 0.5);
    const along = 0.6 * G;
    // All of the speed that a force gives in a part of a step counts for the whole of it: docs/scenes.md says so.
    expect(now.jointValue('a') - (along * 0.5 ** 2) / 2).toBeCloseTo((along * 0.5 * PART_S) / 2, 4);
    now.destroy();
  });

  it('goes by hand where the hand is, with what follows it, and the report says so', async () => {
    const scene = { items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { byHand: true }), pivot('b', { follows: { joint: 'a', ratio: -0.5 } })] };
    const now = await play(scene);
    now.hold('a', 90 * RAD, 0.05);
    until(now, 1);
    expect(now.jointValue('a') / RAD).toBeCloseTo(90, 0);
    expect(now.jointValue('b') / RAD).toBeCloseTo(-45, 0);
    expect(now.report().byHand).toEqual(['a']);
    now.destroy();
    const alone = await run(scene);
    expect(jointOf(alone).end).toBe(0);
    expect(alone.byHand).toBeUndefined();
  });
});

describe('a motor that is stopped', () => {
  const stalls = { joint: 'a', check: 'stalls' };

  it('gives all it has at a stop, its own or that of what follows it', async () => {
    const own = await run({ items: [cube()], joints: [pivot('a', { limitsDeg: [0, 30], motor: { mostNm: 0.1, speedDegS: 90 } })], expect: [stalls] });
    expect(jointOf(own)).toMatchObject({ end: 30, motor: { effort: 0.1, speed: 0 } });
    expect(statuses(own)).toEqual(['PASS']);

    const weak = await run({ items: [cube()], joints: [slide('a', { ...upright, limitsM: [0, 0.1], motor: { mostN: 0.5, speedMS: 0.05 } })], expect: [stalls] });
    expect(jointOf(weak)).toMatchObject({ end: 0, motor: { effort: 0.5, speed: 0 } });
    expect(statuses(weak)).toEqual(['PASS']);

    const rack = await run({ items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 360 } }), slide('b', { limitsM: [0, 0.015], follows: { joint: 'a', perTurnM: 0.06 } })], expect: [stalls] });
    expect(jointOf(rack)).toMatchObject({ end: 90, motor: { effort: 0.1, speed: 0 } });
    expect(jointOf(rack, 'b').end).toBe(0.015);
    expect(statuses(rack)).toEqual(['PASS']);
  });

  it.each([180, 360, 720])('gives all it has where a cam is stopped half way, at %d° a second', async (speedDegS) => {
    const report = await run({ items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS } }), slide('b', { limitsM: [0, 0.01], follows: { joint: 'a', cam: CAM } })], expect: [{ joint: 'a', measure: 'endDeg', least: 170 }] });
    expect(jointOf(report).end).toBeCloseTo(90, 1);
    expect(jointOf(report, 'b').end).toBeCloseTo(0.01, 5);
    expect(jointOf(report).motor!.effort).toBeCloseTo(0.1, 4);
    expect(jointOf(report, 'b').follows!.effort).toBeCloseTo((0.1 * Math.PI) / 0.03, 2);
    expect(statuses(report)).toEqual(['FAIL']);
  });

  it.each([5, 10, 20, 40, 90])('gives all it has at a stop that it was at from the start, told to go at %d° a second', async (speedDegS) => {
    const report = await run({ items: [cube()], joints: [pivot('a', { limitsDeg: [-30, 0], motor: { mostNm: 0.1, speedDegS } })], expect: [stalls] });
    expect(jointOf(report)).toMatchObject({ end: 0, motor: { effort: 0.1, peak: 0.1, speed: 0 } });
    expect(statuses(report)).toEqual(['PASS']);
  });

  it('goes from one stop to the other, however slowly, and gives all it has at both', async () => {
    const report = await run({ items: [cube()], joints: [pivot('a', { limitsDeg: [-1, 2], motor: { mostNm: 0.1, speedDegS: 5 } })], events: [{ atS: 1, drive: 'a', speedDegS: -5 }], durationS: 2.3, expect: [stalls, { joint: 'a', measure: 'travelDeg', least: 3, most: 3 }] });
    expect(jointOf(report)).toMatchObject({ end: -1, lowest: -1, highest: 2, motor: { effort: 0.1, speed: 0 } });
    expect(statuses(report)).toEqual(['PASS', 'PASS']);
  });

  it('feels the stop of what follows it, and the link bears what the motor gives', async () => {
    const report = await run({ items: [cube(), cube('b', [0.1, 1, 0])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 5 } }), pivot('b', { limitsDeg: [-3, 0], follows: { joint: 'a', ratio: -2 } })], expect: [stalls] });
    expect(jointOf(report)).toMatchObject({ end: 1.5, motor: { effort: 0.1, speed: 0 } });
    expect(jointOf(report, 'b')).toMatchObject({ end: -3, follows: { effort: 0.05 } });
    expect(statuses(report)).toEqual(['PASS']);
  });

  it('does not move what friction holds better, and gives all it has against it and a stop together', async () => {
    const held = await run({ items: [cube()], joints: [pivot('a', { frictionNm: 0.04, motor: { mostNm: 0.03, speedDegS: 10 } })], expect: [stalls] });
    expect(jointOf(held)).toMatchObject({ end: 0, motor: { effort: 0.03, speed: 0 } });
    expect(statuses(held)).toEqual(['PASS']);
    const both = await run({ items: [cube()], joints: [pivot('a', { frictionNm: 0.04, limitsDeg: [0, 3], motor: { mostNm: 0.1, speedDegS: 10 } })], expect: [stalls] });
    expect(jointOf(both)).toMatchObject({ end: 3, motor: { effort: 0.1, speed: 0 } });
    expect(statuses(both)).toEqual(['PASS']);
  });

  it('is not stopped by a spring that throws it back and forth: 2 F / k there, and back again', async () => {
    // Twice a second, and so it is where it was after half a second.
    const nPerM = (4 * Math.PI) ** 2;
    const report = await run({ items: [cube('a', [0, 1, 0], { massKg: 1 })], joints: [slide('a', { spring: { nPerM, damping: 0 }, motor: { mostN: 2, speedMS: 0.5 } })], expect: [stalls] });
    expect(jointOf(report).highest).toBeCloseTo((2 * 2) / nPerM, 4);
    expect(statuses(report)).toEqual(['FAIL']);
    expect(report.atRest).toBe(false);

    // Four times a second, about an axis: two times there and back in half a second.
    const inertia = (0.1 * 0.02 ** 2) / 6;
    const nmPerRad = inertia * (8 * Math.PI) ** 2;
    const twist = await run({ items: [cube()], joints: [pivot('a', { limitsDeg: [-90, 90], spring: { nmPerDeg: nmPerRad * RAD, damping: 0 }, motor: { mostNm: 4e-4, speedDegS: 360 } })], expect: [stalls] });
    expect(jointOf(twist).highest).toBeCloseTo((2 * 4e-4) / nmPerRad / RAD, 1);
    expect(statuses(twist)).toEqual(['FAIL']);
    expect(twist.atRest).toBe(false);
  });
});

describe('a play that ends by itself', () => {
  it('goes on as long as something turns, also by whole turns', async () => {
    const report = await run({ durationS: undefined, items: [cube()], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 720 } })] });
    expect(report.atRest).toBe(false);
    expect(report.durationS).toBe(8);
    expect(jointOf(report).end).toBeCloseTo(8 * 720, 0);
  });

  it('goes on as long as something swings, also when it is back where it was each time one looks', async () => {
    // Half a second there and back.
    const lengthM = G * (0.5 / (2 * Math.PI)) ** 2;
    const report = await run({ durationS: undefined, items: [cube('a', [0, 1, 0], { shapes: [{ ball: 0.0005 }], turnDeg: [0, 0, 5] })], joints: [pivot('a', { axis: [0, 0, 1], atM: [0, lengthM, 0] })] });
    expect(report.atRest).toBe(false);
    expect(report.durationS).toBe(8);
  });

  it('goes on as long as a motor turns something, however slowly', async () => {
    const report = await run({ durationS: undefined, items: [cube()], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 0.3 } })], expect: [{ joint: 'a', measure: 'endDeg', most: 1 }] });
    expect(jointOf(report).end).toBeCloseTo(2.4, 2);
    expect(report.atRest).toBe(false);
    expect(statuses(report)).toEqual(['FAIL']);
  });

  it('does not say that all is at rest when something has just begun to move', async () => {
    const report = await run({ durationS: 1.4, items: [cube()], joints: [pivot('a', { motor: { mostNm: 0.1 } })], events: [{ atS: 1.1, drive: 'a', speedDegS: 90 }] });
    expect(jointOf(report).end).toBeCloseTo(27, 0);
    expect(report.atRest).toBe(false);
  });
});

describe('what is set going and left alone', () => {
  // Nothing holds it back and nothing drives it: what is in it stays the same, and so its speed is known wherever it is.
  const turns = (now: ScenePlay, id: string) => now.jointValue(id) / (2 * Math.PI);
  /** How many turns it makes in a time, out of how much heavier it is at each angle than at the start. */
  const turnsIn = (seconds: number, startDegS: number, heavier: (angle: number) => number) => {
    const count = 20_000;
    const turn = (_: unknown, k: number) => Math.sqrt(heavier(((k + 0.5) * 2 * Math.PI) / count));
    return (seconds * startDegS) / 360 / (Array.from({ length: count }, turn).reduce((sum, one) => sum + one, 0) / count);
  };
  const inertia = (0.1 * 0.02 ** 2) / 6;
  /** Turns a cube about Y, or about Z, without a push to its middle. */
  const spin = (id: string, degS: number, about: 'y' | 'z') => [1, -1].map((side) => ({ atS: 0, push: id, atM: [side * 0.01, 0, 0], impulseNs: about === 'y' ? [0, 0, (-side * inertia * degS * RAD) / 0.02] : [0, (side * inertia * degS * RAD) / 0.02, 0] }));

  it.each([360, 1440])('turns with a weight on a cam as the formula says, from %d° a second', async (degS) => {
    const now = await play({ items: [cube(), cube('b', [0.1, 1, 0], { massKg: 0.5 }), cube('c', [0.5, 1, 0])], joints: [pivot('a'), slide('b', { follows: { joint: 'a', cam: CAM } }), pivot('c')], events: [...spin('a', degS, 'y'), ...spin('c', degS, 'y')] });
    until(now, 10);
    const { slope } = camCurve(CAM);
    const wanted = turnsIn(10, degS, (angle) => 1 + (0.5 * (slope(angle / RAD) / RAD) ** 2) / inertia);
    expect(turns(now, 'a') / wanted).toBeCloseTo(1, 2);
    // What turns next to it goes on as if it were alone.
    expect(turns(now, 'c')).toBeCloseTo(degS / 36, 2);
    now.destroy();
  });

  it('turns with a rod and a piston as the formula says', async () => {
    const [crankM, rodM, pistonKg, degS] = [0.02, 0.08, 0.1, 1080];
    const now = await play({
      items: [cube(), { id: 'rod', body: 'free', massKg: 0.001, atM: [crankM, 1, 0.02], shapes: [{ box: [rodM, 0.006, 0.004], atM: [rodM / 2, 0, 0] }] }, cube('piston', [crankM + rodM, 1, 0.04])],
      joints: [pivot('a', { axis: [0, 0, 1] }), { id: 'pin', pivot: 'rod', on: 'a', axis: [0, 0, 1] }, slide('piston'), { id: 'wrist', pivot: 'rod', on: 'piston', axis: [0, 0, 1], atM: [rodM, 0, 0] }], events: spin('a', degS, 'z'),
    });
    until(now, 10);
    const pulls = (angle: number) => crankM * Math.sin(angle) * (1 + (crankM * Math.cos(angle)) / Math.sqrt(rodM ** 2 - (crankM * Math.sin(angle)) ** 2));
    // The rod weighs 1 g, and is left out.
    expect(turns(now, 'a') / turnsIn(10, degS, (angle) => 1 + (pistonKg * pulls(angle) ** 2) / inertia)).toBeCloseTo(1, 1);
    now.destroy();
  });
});

describe('what goes by something, or against it', () => {
  it('keeps its speed 1 mm over a plate that it does not touch', async () => {
    const now = await play({ items: [cube(), { id: 'plate', body: 'fixed', atM: [0.5, 0.984, 0], shapes: [{ box: [3, 0.01, 0.1] }] }], joints: [slide('a')], events: [{ atS: 0, push: 'a', impulseNs: [0.05, 0, 0] }] });
    until(now, 2);
    expect(now.jointValue('a')).toBeCloseTo(1, 4);
    now.destroy();
  });

  /** A thin ram of 500 g on a rail, and a block in its way, that starts at some places: what is fast is looked at only now and then. */
  const ram = (speedMS: number, block: object) => ({ items: [cube('a', [0, 1, 0], { massKg: 0.5, shapes: [{ box: [0.005, 0.02, 0.02] }] }), { id: 'block', shapes: [{ box: [0.002, 0.1, 0.1] }], ...block }], events: [{ atS: 0, push: 'a', impulseNs: [0.5 * speedMS, 0, 0] }] });
  const places = [0.2, 0.2048, 0.2096, 0.2144, 0.2192, 0.224];

  it.each([0.5, 3, 6, 10])('is stopped by a thin wall, and goes on with what it can push, at %d m/s', async (speedMS) => {
    for (const x of places) {
      const wall = await play({ ...ram(speedMS, { body: 'fixed', atM: [x, 1, 0] }), joints: [slide('a')] });
      until(wall, 1);
      // It gives way a little when it hits, and comes back.
      expect(jointOf(wall.report()).highest, `${x}`).toBeLessThan(x);
      expect(wall.jointValue('a') + 0.0035, `${x}`).toBeLessThan(x + 2e-4);
      wall.destroy();

      // 500 g and 300 g, that go on together: with 5/8 of its speed.
      const block = await play({ ...ram(speedMS, { body: 'free', massKg: 0.3, atM: [x, 1, 0] }), joints: [slide('a'), slide('block')] });
      until(block, (x - 0.0035) / speedMS + 0.05);
      const [a, b] = ['a', 'block'].map((id) => block.jointValue(id)) as [number, number];
      const before = block.nowS();
      until(block, before + 0.1);
      const [fast, other] = [block.jointValue('a') - a, block.jointValue('block') - b].map((m) => m / (block.nowS() - before) / speedMS) as [number, number];
      expect(Math.abs(fast / 0.625 - 1), `${x}`).toBeLessThan(0.05);
      expect(Math.abs(other / 0.625 - 1), `${x}`).toBeLessThan(0.07);
      expect(0.5 * fast + 0.3 * other).toBeCloseTo(0.5, 3);
      block.destroy();
    }
  });

  it('meets a small ball that falls on it from 5 m, wherever that is when one looks', async () => {
    for (let k = 0; k < 10; k++) {
      const now = await play({ items: [{ id: 'a', body: 'free', massKg: 0.2, atM: [0, 0.5, 0], shapes: [{ box: [0.16, 0.002, 0.16] }] }, { id: 'ball', body: 'free', massKg: 0.001, atM: [0, 5.5 + k * 0.0047, 0], shapes: [{ ball: 0.003 }] }], joints: [slide('a', { ...upright, limitsM: [0, 0.1] })] });
      until(now, 1.2);
      expect(now.pose('ball').position.y, `${k}`).toBeGreaterThan(0.5);
      now.destroy();
    }
  });

  it('may have missed another one when both are too fast for that, and says so', async () => {
    const seen = new Set<string>();
    for (const x of [0.4, 0.4047, 0.4094, 0.4141, 0.4188, 0.4235]) {
      const now = await play({ items: [cube('a', [0, 1, 0], { shapes: [{ box: [0.005, 0.02, 0.02] }] }), cube('b', [x, 1, 0], { shapes: [{ box: [0.005, 0.02, 0.02] }] })], joints: [slide('a'), slide('b')], events: [{ atS: 0, push: 'a', impulseNs: [1, 0, 0] }, { atS: 0, push: 'b', impulseNs: [-1, 0, 0] }], expect: [{ joint: 'a', measure: 'travelM', least: 0.1 }] });
      until(now, 0.1);
      const through = now.jointValue('a') > now.jointValue('b') + x;
      expect(statuses(now.report()), `${x}`).toEqual([through ? 'UNSURE' : 'PASS']);
      if (through) expect(now.report().warnings).toEqual(['A and B went by each other so fast that they may have gone through each other.']);
      seen.add(`${through}`);
      now.destroy();
    }
    expect(seen.size).toBe(2);
  });
});

describe('a spring', () => {
  const pressed = (nPerM: number, more: object = {}) => ({ items: [cube('a', [0, 1, 0], { massKg: 0.02 })], joints: [slide('a', { spring: { nPerM, damping: 1 }, motor: { mostN: 10, speedMS: 0.05 } })], ...more });

  it.each([1000, 2500, 5000, 10_000, 1e6])('gives way by F / k and no more: 10 N against %d N/m', async (nPerM) => {
    const report = await run(pressed(nPerM, { expect: [{ joint: 'a', measure: 'endM', least: 0.006 }] }));
    expect(jointOf(report).end).toBeCloseTo(10 / nPerM, 5);
    expect(jointOf(report).motor).toMatchObject({ effort: 10, speed: 0 });
    expect(statuses(report)).toEqual([10 / nPerM >= 0.006 ? 'PASS' : 'FAIL']);
  });

  it('does so about an axis, and for what is light', async () => {
    const report = await run({ items: [cube()], joints: [pivot('a', { limitsDeg: [-30, 30], spring: { nmPerDeg: 0.05, damping: 1 }, motor: { mostNm: 0.1, speedDegS: 10 } })], expect: [{ joint: 'a', check: 'stalls' }] });
    expect(jointOf(report)).toMatchObject({ end: 2, motor: { effort: 0.1, speed: 0 } });
    expect(statuses(report)).toEqual(['PASS']);
  });

  it('with much damping comes back as slowly as the formula says', async () => {
    const now = await play({ items: [cube()], joints: [slide('a', { spring: { nPerM: 2000, restM: 0.01, damping: 2 } })] });
    const own = Math.sqrt(2000 / 0.1);
    const [slow, fast] = [own * (2 - Math.sqrt(3)), own * (2 + Math.sqrt(3))];
    for (const seconds of [2 / 60, 3 / 60, 4 / 60, 6 / 60]) {
      until(now, seconds);
      const wanted = 0.01 * (1 - (fast * Math.exp(-slow * seconds) - slow * Math.exp(-fast * seconds)) / (fast - slow));
      const speed = (0.01 * slow * fast * (Math.exp(-slow * seconds) - Math.exp(-fast * seconds))) / (fast - slow);
      expect(Math.abs(now.jointValue('a') - wanted), `${seconds} s`).toBeLessThan(speed * PART_S);
    }
    now.destroy();
  });

  it('asks of a motor what it takes on the way, and stops it where it has no more', async () => {
    const now = await play({ items: [cube()], joints: [slide('a', { spring: { nPerM: 500, damping: 1 }, motor: { mostN: 3, speedMS: 0.05 } })], expect: [{ joint: 'a', check: 'stalls' }] });
    until(now, 0.05);
    expect(now.jointValue('a')).toBeCloseTo(0.0025, 4);
    expect(Math.abs(jointOf(now.report()).motor!.effort - (500 * 0.0025 + 2 * Math.sqrt(500 * 0.1) * 0.05))).toBeLessThan(500 * 0.05 * PART_S + 1e-3);
    until(now, 1);
    expect(jointOf(now.report())).toMatchObject({ motor: { effort: 3, speed: 0 } });
    expect(now.jointValue('a')).toBeCloseTo(0.006, 5);
    expect(statuses(now.report())).toEqual(['PASS']);
    now.destroy();
  });

  it('shares the load with another one, on gears or on top of each other', async () => {
    const geared = await run({
      items: [cube(), cube('b', [0.1, 1, 0])],
      joints: [pivot('a', { limitsDeg: [-90, 90], spring: { nmPerDeg: 0.01, damping: 1 }, motor: { mostNm: 0.06, speedDegS: 10 } }), pivot('b', { limitsDeg: [-90, 90], spring: { nmPerDeg: 0.005, damping: 1 }, follows: { joint: 'a', ratio: 2 } })],
    });
    expect(jointOf(geared).end).toBeCloseTo(2, 2);
    expect(jointOf(geared, 'b').end).toBeCloseTo(4, 2);

    const stacked = await run({ items: [cube(), cube('b', [0, 1.1, 0], { massKg: 0.05 })], joints: [slide('a', { ...upright, spring: { nPerM: 3000, damping: 1 } }), slide('b', { ...upright, on: 'a', spring: { nPerM: 10_000, damping: 1 } })] });
    expect(jointOf(stacked).end).toBeCloseTo(-(0.15 * G) / 3000, 5);
    expect(jointOf(stacked, 'b').end).toBeCloseTo(-(0.05 * G) / 10_000, 5);
  });

  it('bears what lies on it, and what is pushed against it', async () => {
    const plate = { id: 'a', body: 'free', massKg: 0.05, atM: [0, 0.5, 0], shapes: [{ box: [0.08, 0.01, 0.08] }] };
    const scale = await run({ items: [plate, cube('load', [0, 0.525, 0], { massKg: 0.5, shapes: [{ box: [0.04, 0.04, 0.04] }] })], joints: [slide('a', { ...upright, spring: { nPerM: 5000, damping: 1 } })], durationS: 2 });
    expect(jointOf(scale).end).toBeCloseTo(-(0.55 * G) / 5000, 5);

    const buffer = await run({ items: [cube(), cube('b', [0.03, 1, 0])], joints: [slide('a', { motor: { mostN: 8, speedMS: 0.05 } }), slide('b', { spring: { nPerM: 2000, damping: 1 } })], expect: [{ joint: 'a', check: 'stalls' }] });
    expect(jointOf(buffer, 'b').end).toBeCloseTo(0.004, 5);
    expect(statuses(buffer)).toEqual(['PASS']);
  });
});

describe('a line', () => {
  const pen = (speedMS: number) => ({ items: [cube('a', [0, 0.03, 0], { massKg: 0.05 })], joints: [slide('a', { motor: { mostN: 50, speedMS } })], durationS: 0.5 });
  const line = (now: ScenePlay, id = 'ink') => now.ink(id).reduce((all, { at, starts }, i, points) => all + (starts ? 0 : at.distanceTo(points[i - 1]!.at)), 0);

  it.each([0.1, 0.5, 1, 2])('is no longer than it may be, however fast it is drawn: 5 mm at %d m/s', async (speedMS) => {
    const scene = { ...pen(speedMS), traces: [{ id: 'ink', by: 'a', on: 'floor', atM: [0, -0.03, 0], mostM: 0.005 }], expect: [{ trace: 'ink', measure: 'lengthM', least: 0.007 }] };
    const report = await run(scene);
    expect(report.traces).toMatchObject([{ full: true, lengthM: 0.005 }]);
    expect(statuses(report)).toEqual(['FAIL']);
    const now = await play(scene);
    until(now, 0.5);
    expect(line(now)).toBeCloseTo(0.005, 9);
    now.destroy();
  });

  it('is on the floor when it is drawn there, and measured where it is', async () => {
    const scene = { items: [cube('a', [0, 0.0101, 0], { massKg: 0.05 })], joints: [slide('a', { motor: { mostN: 10, speedMS: 0.1 } })], traces: [{ id: 'ink', by: 'a', on: 'floor', atM: [0, -0.01, 0], wanted: [[[0, 0, 0], [0.1, 0, 0]]] }], expect: [{ trace: 'ink', measure: 'offM', most: 0.001 }] };
    const report = await run(scene);
    expect(report.traces![0]!.offM).toBeLessThan(0.0005);
    expect(statuses(report)).toEqual(['PASS']);
    const now = await play(scene);
    until(now, 1);
    for (const { at } of now.ink('ink')) expect(Math.abs(at.y)).toBeLessThan(1e-6);
    now.destroy();
  });

  it('goes round with the disc that turns under it', async () => {
    const wanted = [Array.from({ length: 19 }, (_, i) => [0.05 * Math.cos(i * 5 * RAD), 0.01, 0.05 * Math.sin(i * 5 * RAD)])];
    const scene = {
      items: [{ id: 'disc', body: 'free', massKg: 0.2, atM: [0, 0.5, 0], shapes: [{ cylinder: [0.08, 0.02] }] }, { id: 'pen', body: 'fixed', atM: [0.05, 0.5401, 0], shapes: [{ box: [0.004, 0.06, 0.004] }] }],
      joints: [pivot('disc', { motor: { mostNm: 10, speedDegS: 90 } })], traces: [{ id: 'ink', by: 'pen', atM: [0, -0.03, 0], on: 'disc', wanted }], expect: [{ trace: 'ink', measure: 'offM', most: 0.0002 }],
    };
    const report = await run(scene);
    expect(report.traces![0]!.lengthM).toBeCloseTo((0.05 * Math.PI) / 2, 3);
    expect(statuses(report)).toEqual(['PASS']);
    // It is seen right under the pen, wherever the disc is by then.
    const now = await play(scene);
    until(now, 0.7);
    const { position, rotation: { x, y, z, w } } = now.pose('disc');
    const last = now.ink('ink').at(-1)!.at.clone().applyQuaternion(new Quaternion(x, y, z, w)).add(new Vector3().copy(position));
    expect(last.distanceTo(new Vector3(0.05, 0.51, 0))).toBeLessThan(5e-5);
    now.destroy();
  });
});

describe('what was not worked out as it was asked for', () => {
  const warned = async (scene: Scene) => {
    const report = await run(scene);
    return { ok: report.ok, statuses: statuses(report), measured: report.expected.map(({ measured }) => measured), warnings: report.warnings };
  };

  it('is unsure when a motor takes a weight over a cam that goes by too fast to be felt', async () => {
    // 20 mm in 5 degrees, under 1 kg: that takes 2.2 N m, and the motor has 0.05. But in the time between two looks, it turns by 6 degrees.
    const steep = (speedDegS: number) => ({ items: [cube('a', [0, 1, 0], { massKg: 0.02 }), cube('b', [0.1, 1, 0], { massKg: 1 })], joints: [pivot('a', { motor: { mostNm: 0.05, speedDegS } }), slide('b', { ...upright, follows: { joint: 'a', cam: [[0, 0], [90, 0], [95, 0.02], [270, 0.02], [359, 0]] } })], expect: [{ joint: 'b', measure: 'travelM', least: 0.019 }] });
    expect(await warned(steep(1440))).toEqual({ ok: false, statuses: ['UNSURE'], measured: ['20 mm from end to end. But the cam that moves B goes by too fast to be followed, and what it takes to go over it is not sure'], warnings: ['The cam that moves B goes by too fast to be followed, and what it takes to go over it is not sure.'] });
    // Slowly, it does not get up there, and nothing is unsure.
    expect(await warned({ ...steep(10), durationS: 12 })).toMatchObject({ ok: false, statuses: ['FAIL'], warnings: undefined });
  });

  it('is unsure of a spring that swings too fast, and sure of one that does not swing', async () => {
    const stiff = (damping: number) => ({ items: [cube()], joints: [slide('a', { ...upright, spring: { nPerM: 20_000, damping } })], expect: [{ joint: 'a', measure: 'travelM', most: 0.001 }] });
    // 71 times a second.
    expect(await warned(stiff(0.5))).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: [expect.stringMatching(/^The spring of A swings 71 times a second, which is too fast to be followed: where it comes to rest is right/)] });
    expect(await warned(stiff(1))).toMatchObject({ ok: true, statuses: ['PASS'], warnings: undefined });
  });

  it('is unsure when something heavy may have gone into a part, and warns when that holds it aside a little', async () => {
    const plate = { id: 'a', body: 'free', massKg: 0.002, atM: [0, 0.5, 0], shapes: [{ box: [0.16, 0.002, 0.16] }] };
    const fall = await warned({ items: [plate, { id: 'ball', body: 'free', massKg: 1, atM: [0, 0.8, 0], shapes: [{ ball: 0.02 }] }], joints: [slide('a', { ...upright, limitsM: [0, 0.1] })], expect: [{ joint: 'a', measure: 'travelM', most: 0.001 }] });
    expect(fall).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: [expect.stringMatching(/^A was pushed [\d.]+ mm out of its place, and what pushed it may have gone into it or through it: Ball is 500 times as heavy\.$/)] });

    const pushed = (penKg: number, carriageKg: number) => ({
      items: [cube('carriage', [-0.1, 0.12, 0], { massKg: carriageKg }), { id: 'pen', body: 'free', massKg: penKg, atM: [-0.1, 0.0405, 0], shapes: [{ box: [0.006, 0.06, 0.006] }] }, { id: 'crate', body: 'free', massKg: 1, friction: 0.5, atM: [-0.04, 0.05, 0], shapes: [{ box: [0.08, 0.1, 0.08] }] }],
      joints: [slide('carriage', { motor: { mostN: 20, speedMS: 0.1 } }), { id: 'nib', slide: 'pen', on: 'carriage', axis: [0, 1, 0], motor: { mostN: 5 } }], expect: [{ joint: 'carriage', measure: 'endM', least: 0.09 }],
    });
    expect(await warned(pushed(0.01, 0.002))).toMatchObject({ ok: false, statuses: ['UNSURE'] });
    expect(await warned(pushed(0.05, 0.1))).toMatchObject({ ok: true, warnings: [expect.stringMatching(/^Crate is 20 times as heavy as Pen, and pushed it [\d.]+ mm out of its place\. A heavier Pen holds better\.$/)] });
  });

  it('is unsure when the play ends before all has happened', async () => {
    const late = { items: [cube()], joints: [slide('a')], events: [{ atS: 2, push: 'a', impulseNs: [1, 0, 0] }], expect: [{ joint: 'a', measure: 'endM', most: 0.01 }] };
    expect(await warned(late)).toEqual({ ok: false, statuses: ['UNSURE'], measured: ['0 mm from its start, at the end. But the play ends before all has happened: the next event is at 2 s'], warnings: ['The play ends before all has happened: the next event is at 2 s.'] });
    expect(await warned({ ...late, durationS: 2.5 })).toMatchObject({ statuses: ['FAIL'], warnings: undefined });
  });

  it('is unsure of a line that had all that it may have, and sure that it is long enough', async () => {
    const pen = { items: [cube('a', [0, 0.03, 0])], joints: [slide('a', { motor: { mostN: 50, speedMS: 5 } })], durationS: 2.5, expect: [{ trace: 'ink', measure: 'lengthM', most: 11 }, { trace: 'ink', measure: 'lengthM', least: 9 }] };
    expect(await warned({ ...pen, traces: [{ id: 'ink', by: 'a', on: 'floor', atM: [0, -0.03, 0] }] })).toMatchObject({ statuses: ['UNSURE', 'PASS'], measured: ['10 m. But a line ends after 10 m unless it has its `mostM`, and nothing that its point did later is in it', '10 m'] });
    // Its author asked for it.
    expect(await warned({ ...pen, traces: [{ id: 'ink', by: 'a', on: 'floor', atM: [0, -0.03, 0], mostM: 10 }] })).toMatchObject({ statuses: ['PASS', 'PASS'], warnings: undefined });

    // Round and round, each look at it is a point.
    const round = { items: [{ id: 'disc', body: 'free', massKg: 0.2, atM: [0, 0.5, 0], shapes: [{ cylinder: [0.08, 0.02] }] }, { id: 'pen', body: 'fixed', atM: [0.05, 0.5401, 0], shapes: [{ box: [0.004, 0.06, 0.004] }] }], joints: [pivot('disc', { motor: { mostNm: 10, speedDegS: 1080 } })], traces: [{ id: 'ink', by: 'pen', atM: [0, -0.03, 0], on: 'disc', mostM: 50 }], durationS: 26, expect: [{ trace: 'ink', measure: 'lengthM', most: 24 }] };
    expect(await warned(round)).toMatchObject({ statuses: ['UNSURE'], measured: [expect.stringMatching(/^23\.\d+ m\. But the line had its 6,000 points, and nothing that its point did later is in it$/)] });
  });
});
