// @vitest-environment node
/**
 * Mechanisms whose answers were worked out by hand, with the formulas of a textbook, before they were played. What a scene says
 * of itself is only as good as this: `PASS` is for what really holds, with the values that its author gave.
 */
import { Line3, Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { camCurve } from '../../model/camCurve';
import { buildScene } from '../../model/loadScene';
import { parseScene, type Cam } from '../../model/sceneFile';
import { easeInOutCubic } from '../../model/stepAnimation';
import { loadBox3D } from '../box3dWorld';
import { balanced } from '../motion';
import { createScenePlay, runScene, type ScenePlay, type SceneReport } from '../scenePlay';
import { farthest } from '../trace';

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
    // What the motor gives is that of the last part of a step, when the spring was not quite as tight yet.
    const slope = 0.03 / Math.PI;
    expect(Math.abs(jointOf(lifted).motor!.effort - (0.1 * G + 1) * slope)).toBeLessThan(100 * (slope * 90 * RAD * PART_S) * slope + 1e-6);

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

  it('says what a small motor gives, and not that it gives nothing or too much', async () => {
    for (const [mostNm, ratio, linked] of [[0.00127, -2, 0.000635], [0.00004, -2, 0.00002]] as const) {
      const report = await run({ items: [cube('a', [0, 1, 0], { massKg: 0.001 }), cube('b', [0.1, 1, 0], { massKg: 0.001 })], joints: [pivot('a', { motor: { mostNm, speedDegS: 20 } }), pivot('b', { limitsDeg: [-3, 0], follows: { joint: 'a', ratio } })], expect: [stalls] });
      expect(jointOf(report).motor).toMatchObject({ effort: mostNm, peak: mostNm });
      expect(jointOf(report, 'b').follows!.effort).toBe(linked);
      expect(report.expected[0]).toMatchObject({ status: 'PASS', measured: `${mostNm} N·m of ${mostNm}, and it went 0° of the 10° that it was told to go` });
    }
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

describe('what hangs on something that is turned by hand', () => {
  const [hubM, armM, massKg] = [0.05, 0.1, 0.05];
  /** An arm of 100 mm on a pivot 50 mm beside the axis of a hub, that is turned by 170 degrees. */
  const turned = (forS: number) => ({
    items: [cube('hub', [0, 1, 0], { body: 'held' }), { id: 'arm', body: 'free', massKg, atM: [hubM, 1.03, 0], shapes: [{ box: [armM, 0.01, 0.01], atM: [armM / 2, 0, 0] }] }], joints: [pivot('arm', { on: 'hub' })],
    events: [{ atS: 0.1, move: 'hub', toM: [0, 1, 0], turnDeg: [0, 170, 0], forS }], expect: [{ joint: 'arm', measure: 'travelDeg', least: 90 }], durationS: 0.6 + forS,
  });
  /**
   * The same, worked out in steps of 2 µs: with its middle c from a pivot that goes at P', and a = its angle, the momentum p = I a' + m c (P' · (−sin a, cos a)) changes by
   * m c a' (P' · (−cos a, −sin a)). The hub goes straight on from one image to the next.
   */
  const workedOut = (forS: number) => {
    const c = armM / 2;
    const inertia = (massKg * (armM ** 2 + 0.01 ** 2)) / 12 + massKg * c ** 2;
    const placeAt = (image: number) => 170 * RAD * easeInOutCubic(Math.min(1, Math.max(0, (image / 60 - 0.1) / forS)));
    const step = 1 / 480_000;
    let [angle, momentum, rate] = [0, 0, 0];
    let lowest = 0;
    let hub = 0;
    for (let image = 0; image < Math.round((0.6 + forS) * 60); image++) {
      const [from, speed] = [placeAt(image), (placeAt(image + 1) - placeAt(image)) * 60];
      for (let k = 0; k < 8000; k++) {
        hub = from + speed * (k + 0.5) * step;
        const [x, z] = [-hubM * speed * Math.sin(hub), hubM * speed * Math.cos(hub)];
        const middle = angle + (rate * step) / 2;
        rate = (momentum - massKg * c * (z * Math.cos(middle) - x * Math.sin(middle))) / inertia;
        momentum -= massKg * c * rate * (x * Math.cos(middle) + z * Math.sin(middle)) * step;
        angle += rate * step;
        lowest = Math.min(lowest, angle - hub);
      }
    }
    return { end: (angle - hub) / RAD, lowest: lowest / RAD };
  };

  it.each([1, 0.5])('swings as the formula says, when that takes %d s', async (forS) => {
    const report = await run(turned(forS));
    const { end, lowest } = workedOut(forS);
    expect(Math.abs(jointOf(report, 'arm').end - end)).toBeLessThan(0.5);
    expect(Math.abs(jointOf(report, 'arm').lowest - lowest)).toBeLessThan(0.3);
    expect(statuses(report)).toEqual(['PASS']);
  });

  it('is not sure any more when that is too fast to be followed', async () => {
    const report = await run(turned(0.1));
    expect(statuses(report)).toEqual(['UNSURE']);
    expect(report.warnings).toEqual(['What carries Arm turns too fast to be followed.']);
  });
});

it('puts what is carried where it was told, however fast', async () => {
  const now = await play({ items: [cube('a', [5, 1, 5]), cube('cup', [0, 1, 0], { body: 'held' })], joints: [pivot('a')], events: [{ atS: 0.1, move: 'cup', toM: [0.2, 1, 0], turnDeg: [0, 170, 0], forS: 0.05 }] });
  until(now, 0.5);
  const { position, rotation } = now.pose('cup');
  expect(position.x).toBeCloseTo(0.2, 6);
  expect((2 * Math.atan2(rotation.y, rotation.w)) / RAD).toBeCloseTo(170, 3);
  now.destroy();
});

describe('what goes along its joint while its base does something else', () => {
  const on = (joint: object, events: object[], { baseKg = 1, kg = 0.1 } = {}) =>
    play({ items: [cube('base', [0, 2, 0], { body: 'held', massKg: baseKg }), cube('a', [0, 2.1, 0], { massKg: kg })], joints: [{ ...joint, on: 'base' }], events });

  it.each([
    { what: 'when it was pushed', joint: slide('a'), events: [{ atS: 0.5, push: 'a', impulseNs: [0.05, 0, 0] }], end: (0.05 / 0.1) * 0.5 },
    { what: 'with a motor', joint: slide('a', { motor: { mostN: 20, speedMS: 0.3 } }), events: [], end: 0.3 },
    { what: 'with a motor that turns it', joint: pivot('a', { motor: { mostNm: 5, speedDegS: 90 } }), events: [], end: 90 * RAD },
  ])('goes as far on a base that is carried fast, $what', async ({ joint, events, end }) => {
    // Up by 1 m in half a second: by 6 m/s in the middle of it.
    const now = await on(joint, [...events, { atS: 0.5, move: 'base', toM: [0, 3, 0], forS: 0.5 }]);
    until(now, 1);
    expect(Math.abs(now.jointValue('a') / end - 1)).toBeLessThan(1e-4);
    expect(now.report().warnings).toBeUndefined();
    now.destroy();
  });

  it.each([
    { what: 'a slide', joint: slide('a', { motor: { mostN: 200, speedMS: 0.3 } }), end: 0.3 },
    { what: 'a pivot', joint: pivot('a', { motor: { mostNm: 50, speedDegS: 90 } }), end: 90 * RAD },
  ])('keeps the speed of its motor on a base that is turned fast: $what', async ({ joint, end }) => {
    // By 170 degrees in 0.3 s, which throws it outward with up to 20 N.
    const now = await on(joint, [{ atS: 0.5, move: 'base', toM: [0, 2, 0], turnDeg: [0, 170, 0], forS: 0.3 }]);
    until(now, 0.8, () => expect(Math.abs(now.jointValue('a') / (end * now.nowS()) - 1)).toBeLessThan(1e-3));
    now.destroy();
  });

  it.each([
    { push: 'a', baseKg: 1, kg: 0.1 },
    { push: 'base', baseKg: 1, kg: 0.1 },
    { push: 'base', baseKg: 0.1, kg: 1 },
  ])('feels a push at the moment when its base is let go of: on "$push", $baseKg kg under $kg kg', async ({ push, baseKg, kg }) => {
    const [forS, by] = [0.25, 0.05];
    const after = async (impulseNs: number[]) => {
      const now = await on(slide('a'), [{ atS: 0.5, drop: 'base' }, { atS: 0.5, push, impulseNs }], { baseKg, kg });
      until(now, 0.5 + forS);
      const [base, one] = [now.pose('base').position, now.pose('a').position];
      now.destroy();
      return { base, one };
    };
    // Along the slide each one goes its own way.
    const along = await after([by, 0, 0]);
    expect(along.base.x).toBeCloseTo(push === 'base' ? (by / baseKg) * forS : 0, 4);
    expect(along.one.x).toBeCloseTo(push === 'a' ? (by / kg) * forS : 0, 4);
    // Across it, both go together. They fall ahead of the formula by half a part of a step.
    const up = await after([0, by, 0]);
    const wants = 2 + (by / (baseKg + kg)) * forS - (G * forS * (forS + PART_S)) / 2;
    expect(up.base.y).toBeCloseTo(wants, 4);
    expect(up.one.y).toBeCloseTo(wants + 0.1, 4);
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

describe('what holds, lifts or presses something', () => {
  /** How far a rack of 50 mm a turn goes in one radian. */
  const RACK_M = 0.05 / (2 * Math.PI);
  const block = (id: string, atM: number[], size: number[], more: object = {}) => ({ id, body: 'free', massKg: 0.1, atM, friction: 0.6, shapes: [{ box: size }], ...more });
  /** Two rams on gears, with something in front of each of them. */
  const rams = (motor: object, crate: object, gapM = 0) => ({
    items: [0, 1].flatMap((k) => [block('ab'[k]!, [0, 0.05, 0.3 * k], [0.04, 0.04, 0.04], { friction: 0 }), block(`crate-${k}`, [0.07 + gapM, 0.05, 0.3 * k], [0.1, 0.1, 0.1], { massKg: 1, ...crate })]),
    joints: [slide('a', motor), slide('b', { follows: { joint: 'a', ratio: 1 } })],
  });
  const floor = (friction: number) => ({ sizeM: [6, 3, 6], floor: '#888888', walls: { back: '#ffffff' }, friction });

  it('goes up with a grip when its two jaws hold it: each one presses with half of the motor', async () => {
    // 500 g and a friction of 0.6: that takes 0.5 g / 0.6 = 8.175 N.
    const grip = async (mostN: number) => {
      const now = await play({
        // Nothing but the jaws holds the load aside, so they press alike.
        room: floor(0),
        items: [block('lift', [0, 0.6, 0], [0.3, 0.02, 0.04], { massKg: 0.5 }), ...[-1, 1].map((side) => block(side < 0 ? 'left' : 'right', [0.06 * side, 0.05, 0], [0.02, 0.06, 0.04], { massKg: 0.3 })), block('load', [0, 0.03, 0], [0.06, 0.06, 0.06], { massKg: 0.5 })],
        joints: [slide('lift', { ...upright, motor: { mostN: 200, speedMS: 0 } }), slide('left', { on: 'lift', motor: { mostN, speedMS: 0.05 } }), slide('right', { on: 'lift', follows: { joint: 'left', ratio: -1 } })],
        events: [{ atS: 1, drive: 'lift', speedMS: 0.05 }],
      });
      until(now, 1);
      expect(jointOf(now.report(), 'left').motor!.effort).toBeCloseTo(mostN, 2);
      expect(jointOf(now.report(), 'right').follows!.effort).toBeCloseTo(mostN / 2, 2);
      until(now, 3);
      const lift = jointOf(now.report(), 'lift');
      expect(lift.end).toBeCloseTo(0.1, 3);
      const result = { upM: now.pose('load').position.y - 0.03, effort: lift.motor!.effort };
      now.destroy();
      return result;
    };
    const slips = await grip(7.8);
    expect(slips.upM).toBeCloseTo(0, 4);
    expect(slips.effort).toBeCloseTo(1.1 * G, 2);
    const holds = await grip(8.6);
    expect(holds.upM).toBeGreaterThan(0.09);
    expect(holds.effort).toBeCloseTo(1.6 * G, 2);
  });

  it.each([
    // One jaw goes faster than the other, they do not weigh the same, and the load is not in the middle. 0.5 g / (2 x 0.6) on each of them, and what the faster one takes counts as many times.
    { ratio: 2, jaws: [0.5, 0.1], offM: 0.005, needs: 12.2625 },
    { ratio: 0.5, jaws: [0.05, 0.4], offM: -0.01, needs: 6.13125 },
    { ratio: 1, jaws: [0.9, 0.06], offM: 0.01, needs: 8.175 },
  ])('holds with jaws that are not alike from $needs N on', async ({ ratio, jaws, offM, needs }) => {
    for (const [share, upM] of [[0.94, 0], [1.06, 0.1], [2.5, 0.1]] as const) {
      const now = await play({
        room: floor(0),
        items: [block('lift', [0, 0.6, 0], [0.3, 0.02, 0.04], { massKg: 0.5 }), ...[-1, 1].map((side, i) => block(side < 0 ? 'left' : 'right', [0.06 * side, 0.05, 0], [0.02, 0.06, 0.04], { massKg: jaws[i] })), block('load', [offM, 0.03, 0], [0.06, 0.06, 0.06], { massKg: 0.5 })],
        joints: [slide('lift', { ...upright, motor: { mostN: 200, speedMS: 0 } }), slide('left', { on: 'lift', motor: { mostN: needs * share, speedMS: 0.05 } }), slide('right', { on: 'lift', follows: { joint: 'left', ratio: -ratio } })],
        events: [{ atS: 1.5, drive: 'lift', speedMS: 0.05 }],
      });
      until(now, 3.5);
      // As it starts to go up, it slips by no more than this.
      expect(Math.abs(now.pose('load').position.y - 0.03 - upM), `${share} of it`).toBeLessThan(0.003);
      now.destroy();
    }
  });

  it.each(['a stand that is loose', 'an arm that is carried'])('holds as well on %s', async (on) => {
    // 750 g, with jaws of 90 g and of 400 g and a friction of 0.57: that takes 0.75 g / 0.57 = 12.908 N.
    const carried = on.includes('carried');
    for (const [mostN, upM] of [[12.1, 0], [13.7, 0.1]] as const) {
      const now = await play({
        room: floor(0.1),
        items: [
          ...(carried ? [] : [block('stand', [0, 0.1, -0.2], [0.4, 0.2, 0.2], { massKg: 8, friction: 1 })]),
          block('lift', [0, 0.6, 0], [0.3, 0.02, 0.04], { massKg: 0.5, ...(carried && { body: 'held' }) }),
          ...[-1, 1].map((side) => block(side < 0 ? 'left' : 'right', [0.06 * side, 0.05, 0], [0.02, 0.06, 0.04], { massKg: side < 0 ? 0.09 : 0.4, friction: 0.57 })),
          block('load', [-0.006, 0.03, 0], [0.06, 0.06, 0.06], { massKg: 0.75, friction: 0.57 }),
        ],
        joints: [...(carried ? [] : [slide('lift', { ...upright, on: 'stand', motor: { mostN: 200, speedMS: 0 } })]), slide('left', { on: 'lift', motor: { mostN, speedMS: 0.05 } }), slide('right', { on: 'lift', follows: { joint: 'left', ratio: -1 } })],
        events: [carried ? { atS: 1.5, move: 'lift', toM: [0, 0.7, 0], forS: 2 } : { atS: 1.5, drive: 'lift', speedMS: 0.05 }],
      });
      until(now, 3.5);
      expect(Math.abs(now.pose('load').position.y - 0.03 - upM), `${mostN} N`).toBeLessThan(0.003);
      now.destroy();
    }
  });

  it('is two crates that one motor only pushes when it has enough for both', async () => {
    // 1 kg each and a friction of 0.5: that takes 9.81 N.
    const push = async (mostN: number) => {
      const now = await play({ ...rams({ motor: { mostN, speedMS: 0.05 } }, { friction: 0.5 }), room: floor(0.5), expect: [{ joint: 'a', check: 'stalls' }] });
      until(now, 1);
      const was = now.pose('crate-0').position.x;
      until(now, 2);
      const report = now.report();
      const result = { beganM: was - 0.07, wentM: now.pose('crate-0').position.x - was, motor: jointOf(report).motor!, link: jointOf(report, 'b').follows!.effort, stalls: statuses(report)[0] };
      now.destroy();
      return result;
    };
    const weak = await push(9.3);
    expect(weak).toMatchObject({ motor: { effort: 9.3, speed: 0 }, stalls: 'PASS' });
    // They give way by a hair as the rams get to them, and then stand still.
    expect(Math.abs(weak.beganM)).toBeLessThan(1e-4);
    expect(weak.wentM).toBeCloseTo(0, 6);
    expect(weak.link).toBeCloseTo(4.65, 2);
    const strong = await push(10.4);
    expect(strong.motor.speed).toBeCloseTo(0.05, 4);
    expect(strong.motor.effort).toBeCloseTo(G, 2);
    expect(strong.wentM).toBeCloseTo(0.05, 3);
  });

  it.each([[0.8, 0], [0.95, 0], [1.05, 0.05], [1.5, 0.05]])('pushes two that are not alike, with rams that are not: %d of what both take moves them at %d m/s', async (share, speed) => {
    // 200 g, and 700 g that go half as fast, with a friction of 0.5.
    const needs = 0.5 * G * (0.2 + 0.5 * 0.7);
    const { items, joints } = rams({ motor: { mostN: needs * share, speedMS: 0.05 } }, { friction: 0.5 });
    const weighs: Record<string, number> = { a: 0.7, b: 0.07, 'crate-0': 0.2, 'crate-1': 0.7 };
    const now = await play({ room: floor(0.5), items: items.map((item) => ({ ...item, massKg: weighs[item.id] })), joints: [joints[0], slide('b', { follows: { joint: 'a', ratio: 0.5 } })] });
    until(now, 1);
    const was = [0, 1].map((k) => now.pose(`crate-${k}`).position.x);
    until(now, 2);
    [1, 0.5].forEach((ratio, k) => expect(now.pose(`crate-${k}`).position.x - was[k]!).toBeCloseTo(speed * ratio, 3));
    now.destroy();
  });

  it.each([[0.98, -1], [1.1, 1], [1.5, 1]])('lifts 1 kg with the help of 600 g that go down: %d of what is left moves it that way', async (share, way) => {
    const needs = 0.4 * G;
    const plates = ['a', 'b'].flatMap((id, k) => [block(id, [0.3 * k, 1, 0], [0.1, 0.01, 0.1]), block(`load-${id}`, [0.3 * k, 1.035, 0], [0.06, 0.06, 0.06], { massKg: k ? 0.6 : 1 })]);
    const now = await play({ items: plates, joints: [slide('a', { ...upright, motor: { mostN: needs * share, speedMS: 0.05 } }), slide('b', { ...upright, follows: { joint: 'a', ratio: -1 } })] });
    until(now, 1);
    const was = now.jointValue('a');
    until(now, 2);
    const { end } = jointOf(now.report());
    // What is missing for it makes 1.8 kg fall, by that much from one second to two.
    expect(end - was).toBeCloseTo(way > 0 ? 0.05 : (1.5 * needs * (share - 1)) / 1.8, way > 0 ? 4 : 2);
    if (way > 0) {
      expect(jointOf(now.report()).motor!.effort).toBeCloseTo(needs, 2);
      expect(jointOf(now.report(), 'b').follows!.effort).toBeCloseTo(0.7 * G, 2);
    } else expect(end).toBeLessThan(0);
    now.destroy();
  });

  it.each([[0.95, 0], [1.1, 0.05], [2, 0.05]])('rises on its own legs, geared to one motor, from its own weight on: %d of that goes up at %d m/s', async (share, speed) => {
    const legs = [-0.1, 0.1].map((x, i) => block(`leg-${i}`, [x, 0.1, 0], [0.02, 0.2, 0.3], { massKg: 0.05 }));
    const now = await play({ items: [block('top', [0, 0.2, 0], [0.3, 0.02, 0.3], { massKg: 1 }), ...legs], joints: legs.map(({ id }, i) => slide(id, { on: 'top', axis: [0, -1, 0], ...(i === 0 ? { motor: { mostN: G * share, speedMS: 0.05 } } : { follows: { joint: 'leg-0', ratio: 1 } }) })) });
    until(now, 1);
    const was = now.pose('top').position.y;
    until(now, 2);
    expect(now.pose('top').position.y - was).toBeCloseTo(speed, 3);
    expect(jointOf(now.report(), 'leg-0').motor!.effort).toBeCloseTo(G * Math.min(share, 1), 1);
    now.destroy();
  });

  it.each([0.01, 0.06, 0.09])('pushes with all that the motor of a car has, over the radius of its four wheels: %d N·m', async (mostNm) => {
    // It stands free on the floor, and a pad on a spring tells how hard it pushes. It weighs 700 g: its wheels slip from 6.9 N on.
    const wheels = [[0.05, 0.04], [0.05, -0.04], [-0.05, 0.04], [-0.05, -0.04]].map(([x, z], i) => ({ id: `wheel-${i}`, body: 'free', massKg: 0.05, friction: 1, atM: [x!, 0.02, z!], shapes: [{ ball: 0.02 }] }));
    const now = await play({
      room: floor(1),
      items: [block('car', [0, 0.02, 0], [0.13, 0.01, 0.05], { massKg: 0.5, friction: 0 }), ...wheels, block('pad', [0.085, 0.02, 0], [0.02, 0.02, 0.04], { massKg: 0.5, friction: 0 })],
      joints: [...wheels.map(({ id }, i) => pivot(id, { on: 'car', axis: [0, 0, -1], ...(i === 0 ? { motor: { mostNm, speedDegS: 90 } } : { follows: { joint: 'wheel-0', ratio: 1 } }) })), slide('pad', { spring: { nPerM: 500, damping: 1 } })],
    });
    until(now, 3);
    expect(now.jointValue('pad')).toBeCloseTo(mostNm / 0.02 / 500, 4);
    expect(jointOf(now.report(), 'wheel-0').motor!.effort).toBeCloseTo(mostNm, 4);
    now.destroy();
  });

  it('is hit by two that go together with no more than they have: 0.2 kg at 0.5 m/s against two times 1 kg', async () => {
    const now = await play({ ...rams({}, { friction: 0 }, 0.02), room: floor(0), events: [{ atS: 0, push: 'a', impulseNs: [0.1, 0, 0] }] });
    until(now, 0.5);
    const was = [now.jointValue('a'), ...[0, 1].map((k) => now.pose(`crate-${k}`).position.x)];
    until(now, 1);
    const [ram, ...crates] = [now.jointValue('a'), ...[0, 1].map((k) => now.pose(`crate-${k}`).position.x)].map((one, i) => (one - was[i]!) / 0.5) as [number, number, number];
    for (const speed of [ram, ...crates]) expect(Math.abs(speed / (0.1 / 2.2) - 1)).toBeLessThan(0.02);
    expect(0.2 * ram + crates[0] + crates[1]).toBeCloseTo(0.1, 4);
    now.destroy();
  });

  it.each([1, 0.2])('is hit by two that share what goes with them, and is unsure of what comes of that: 1.1 kg at 0.5 m/s, and crates of 1 kg and %d kg', async (otherKg) => {
    const { items, joints } = rams({}, { friction: 0 }, 0.02);
    const weighs: Record<string, number> = { a: 0.05, b: 0.05, 'crate-0': 1, 'crate-1': otherKg };
    const now = await play({
      room: floor(0), items: [...items.map((item) => ({ ...item, massKg: weighs[item.id] })), block('more', [0, 0.05, 1], [0.04, 0.04, 0.04], { massKg: 1, friction: 0 })],
      joints: [...joints, slide('more', { follows: { joint: 'a', ratio: 1 } })], events: [{ atS: 0, push: 'a', impulseNs: [0.55, 0, 0] }], expect: [{ joint: 'a', measure: 'endM', least: 0.01 }],
    });
    const places = () => [now.jointValue('a'), ...[0, 1].map((k) => now.pose(`crate-${k}`).position.x)];
    until(now, 0.5);
    const was = places();
    until(now, 1);
    const went = places().map((one, i) => (one - was[i]!) / 0.5);
    // Nothing is won or lost of how hard they came, and not much more is left in it than if all went on together.
    const all = [1.1, 1, otherKg];
    expect(all.reduce((sum, kg, i) => sum + kg * went[i]!, 0)).toBeCloseTo(0.55, 3);
    expect(all.reduce((sum, kg, i) => sum + kg * went[i]! ** 2, 0)).toBeLessThan((1.06 * 0.55 ** 2) / (1.1 + 1 + otherKg));
    expect(now.report()).toMatchObject({ ok: false, expected: [{ status: 'UNSURE' }], warnings: ['A and B hit something at the same moment, and share what goes with them: how fast each thing goes on from there is not sure.'] });
    now.destroy();
  });

  it.each([[0, 0], [0.0015, 0], [0.003, 0.5], [0.006, 0.5]])('is pushed by a ram that gets its push right there, %d m away, at %d s: 1.05 kg, of which 1 kg goes along elsewhere', async (awayM, atS) => {
    const [pushNs, allKg] = [0.525, 1.05];
    const ram = { ...block('ram', [0, 0.05, 0], [0.04, 0.1, 0.1], { massKg: 0.05, friction: 0 }) };
    const now = await play({
      room: floor(0), items: [ram, block('more', [0, 0.05, 1], [0.04, 0.04, 0.04], { massKg: 1, friction: 0 }), block('crate', [0.07 + awayM, 0.05, 0], [0.1, 0.1, 0.1], { massKg: 0.5, friction: 0 })],
      joints: [slide('ram'), slide('more', { follows: { joint: 'ram', ratio: 1 } })], events: [{ atS, push: 'ram', impulseNs: [pushNs, 0, 0] }],
    });
    const places = () => [now.jointValue('ram'), now.pose('crate').position.x];
    until(now, atS + 0.3);
    const was = places();
    until(now, atS + 0.8);
    const [ramMS, crateMS] = places().map((one, i) => (one - was[i]!) / 0.5) as [number, number];
    expect(allKg * ramMS + 0.5 * crateMS).toBeCloseTo(pushNs, 3);
    // Without a bounce they go on together. A hit is right to 16 % in Box3D.
    expect(crateMS / (pushNs / (allKg + 0.5))).toBeGreaterThan(0.98);
    expect(crateMS / (pushNs / (allKg + 0.5))).toBeLessThan(1.16);
    expect(now.report().warnings ?? []).toEqual([]);
    now.destroy();
  });

  it.each([
    // The second crate is so much farther away. Half a part of a step later, or with a light crate, it is just as unsure, whichever way they go.
    { deg: 37, otherKg: 0.2, laterM: 0 }, { deg: 37, otherKg: 1, laterM: 0.001 }, { deg: 90, otherKg: 0.05, laterM: 0.0005 },
  ])('is unsure of two linked hits at the same moment along any way over the floor: $deg degrees, $otherKg kg, $laterM m later', async ({ deg, otherKg, laterM }) => {
    const [c, s] = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const turned = (id: string, along: number, across: number, edge: number, massKg: number) => block(id, [along * c - across * s, 0.05, along * s + across * c], [edge, edge, edge], { massKg, friction: 0, turnDeg: [0, -deg, 0] });
    const report = await run({
      room: floor(0), items: [turned('a', 0, 0, 0.04, 0.05), turned('b', 0, 0.3, 0.04, 0.05), turned('more', 0, 1, 0.04, 1), turned('crate-0', 0.09, 0, 0.1, 1), turned('crate-1', 0.09 + laterM, 0.3, 0.1, otherKg)],
      joints: [slide('a'), slide('b', { follows: { joint: 'a', ratio: 1 } }), slide('more', { follows: { joint: 'a', ratio: 1 } })],
      events: [{ atS: 0, push: 'a', impulseNs: [0.55 * c, 0, 0.55 * s] }], expect: [{ joint: 'a', measure: 'endM', least: 0.01 }], durationS: 0.5,
    });
    expect(report).toMatchObject({ ok: false, expected: [{ status: 'UNSURE' }] });
    expect(report.warnings).toContainEqual(expect.stringContaining('A and B hit something at the same moment'));
  });

  it.each([
    // The light crate goes off three or four times too fast. The second time, it is only grazed at first.
    { kg: [0.108, 0.236, 0.376], crates: [2.19, 0.0714], gapM: 0.020447, laterM: 0.000549, speedMS: 0.222 },
    { kg: [0.0344, 0.104, 0.218], crates: [2.5, 0.0621], gapM: 0.022996, laterM: 0.00155, speedMS: 1.15 },
  ])('is unsure as well when the second hit comes while the first one is still felt: $crates kg, $laterM m later', async ({ kg, crates, gapM, laterM, speedMS }) => {
    const { items, joints } = rams({}, { friction: 0 }, gapM);
    const weighs: Record<string, number> = { a: kg[0]!, b: kg[1]!, 'crate-0': crates[0]!, 'crate-1': crates[1]! };
    const now = await play({
      room: floor(0), items: [...items.map((item) => ({ ...item, massKg: weighs[item.id], ...(item.id === 'crate-1' && { atM: [item.atM[0]! + laterM, item.atM[1]!, item.atM[2]!] }) })), block('more', [0, 0.05, 1], [0.04, 0.04, 0.04], { massKg: kg[2], friction: 0 })],
      joints: [...joints, slide('more', { follows: { joint: 'a', ratio: 1 } })], events: [{ atS: 0, push: 'a', impulseNs: [kg.reduce((all, one) => all + one) * speedMS, 0, 0] }],
    });
    until(now, 0.5);
    expect(now.report().warnings).toContainEqual(expect.stringContaining('A and B hit something at the same moment'));
    now.destroy();
  });

  it('is sure of what two linked rams hit one after the other', async () => {
    // 1.1 kg at 0.5 m/s into 1 kg, and then, 40 ms later, into 200 g.
    const { items, joints } = rams({}, { friction: 0 }, 0.02);
    const weighs: Record<string, number> = { a: 0.05, b: 0.05, 'crate-0': 1, 'crate-1': 0.2 };
    const now = await play({
      room: floor(0), items: [...items.map((item) => ({ ...item, massKg: weighs[item.id], ...(item.id === 'crate-1' && { atM: [item.atM[0]! + 0.01, item.atM[1]!, item.atM[2]!] }) })), block('more', [0, 0.05, 1], [0.04, 0.04, 0.04], { massKg: 1, friction: 0 })],
      joints: [...joints, slide('more', { follows: { joint: 'a', ratio: 1 } })], events: [{ atS: 0, push: 'a', impulseNs: [0.55, 0, 0] }],
    });
    until(now, 0.5);
    const was = [0, 1].map((k) => now.pose(`crate-${k}`).position.x);
    until(now, 1);
    const first = 0.55 / 2.1;
    for (const [k, speed] of [[0, first], [1, (1.1 * first) / 1.3]] as const) expect(Math.abs((now.pose(`crate-${k}`).position.x - was[k]!) / 0.5 / speed - 1)).toBeLessThan(0.16);
    expect(now.report().warnings ?? []).not.toContainEqual(expect.stringContaining('at the same moment'));
    now.destroy();
  });

  it('is a floor that two linked feet get to at the same moment, and nothing is unsure there', async () => {
    const feet = [0, 0.3].map((x, i) => block('ab'[i]!, [x, 0.1, 0], [0.04, 0.04, 0.04]));
    const report = await run({ items: feet, joints: [slide('a', { ...upright, motor: { mostN: 20, speedMS: -0.3 } }), slide('b', { ...upright, follows: { joint: 'a', ratio: 1 } })], expect: [{ joint: 'a', check: 'stalls' }], durationS: 1.5 });
    expect(report).toMatchObject({ ok: true, expected: [{ status: 'PASS' }] });
    expect(report.warnings ?? []).toEqual([]);
    for (const id of ['a', 'b']) expect(jointOf(report, id).end).toBeCloseTo(-0.08, 3);
  });

  it('is hit once by an arm that its own crank carries', async () => {
    const arm = { ...block('arm', [0.1, 0.05, 0], [0.1, 0.02, 0.02], { massKg: 0.02, friction: 0 }), shapes: [{ box: [0.1, 0.02, 0.02], atM: [0.05, 0, 0] }] };
    const report = await run({
      room: floor(0), items: [block('a', [0, 0.05, 0], [0.2, 0.02, 0.02], { massKg: 0.02, friction: 0 }), arm, block('crate', [0.14, 0.05, 0.12], [0.1, 0.1, 0.1], { friction: 0 })],
      joints: [pivot('a', { axis: [0, -1, 0], motor: { mostNm: 2, speedDegS: 1080 } }), pivot('arm', { on: 'a', axis: [0, -1, 0], follows: { joint: 'a', ratio: 0.3 } })], durationS: 0.5,
    });
    expect(report.items.find(({ id }) => id === 'crate')!.maxMovedM).toBeGreaterThan(0.02);
    expect(report.warnings ?? []).not.toContainEqual(expect.stringContaining('at the same moment'));
  });

  it.each([[0.1, 0, 0.1 / RACK_M], [0.3, 0, 0.3 / RACK_M], [0.6, 0.05, 5.1 * G]])('gives through its link what its motor does, and not what its own stop bears: %d N·m on a rack under 5 kg', async (mostNm, speed, effort) => {
    const now = await play({
      items: [block('a', [0.5, 0.5, 0], [0.05, 0.05, 0.05]), block('rack', [0, 0.3, 0], [0.1, 0.02, 0.1]), block('load', [0, 0.34, 0], [0.06, 0.06, 0.06], { massKg: 5 })],
      joints: [pivot('a', { motor: { mostNm, speedDegS: 360 } }), slide('rack', { ...upright, limitsM: [0, 0.2], follows: { joint: 'a', perTurnM: 0.05 } })],
    });
    until(now, 1);
    const was = now.jointValue('rack');
    until(now, 2);
    expect(now.jointValue('rack') - was).toBeCloseTo(speed, 4);
    expect(jointOf(now.report(), 'rack').follows!.effort).toBeCloseTo(effort, 1);
    now.destroy();
  });

  it('tells what a motor gives while a cam keeps its follower still', async () => {
    const now = await play({ items: [block('a', [0.5, 0.5, 0], [0.05, 0.05, 0.05]), block('lift', [0, 0.3, 0], [0.1, 0.02, 0.1]), block('load', [0, 0.34, 0], [0.06, 0.06, 0.06])], joints: [pivot('a', { motor: { mostNm: 0.1, speedDegS: 180 } }), slide('lift', { ...upright, follows: { joint: 'a', cam: [[0, 0], [60, 0], [180, 0.02], [240, 0.02]] } })] });
    until(now, 2, () => expect(jointOf(now.report()).motor!.effort).toBeGreaterThanOrEqual(0));
    expect(jointOf(now.report()).motor!.peak).toBeGreaterThan(0.01);
    now.destroy();
  });

  it.each([
    { kg: 0.05, mostN: 100, speedMS: 0.05, crateKg: 0 }, { kg: 0.05, mostN: 100, speedMS: 0.05, crateKg: 1 }, { kg: 0.01, mostN: 20, speedMS: 0.01, crateKg: 0 }, { kg: 0.3, mostN: 400, speedMS: 0.01, crateKg: 0 }, { kg: 0.05, mostN: 400, speedMS: 0.1, crateKg: 1 },
  ])('presses from both sides with all that its motor has, as soon as its two jaws are there: $kg kg with $mostN N at $speedMS m/s, on $crateKg kg', async ({ kg, mostN, speedMS, crateKg }) => {
    const jaw = (id: string, x: number) => block(id, [x, 0.03, 0], [0.02, 0.02, 0.02], { massKg: kg });
    const now = await play({
      items: [jaw('a', -0.05), jaw('b', 0.05), block('crate', [0, 0.03, 0], [0.06, 0.06, 0.06], crateKg ? { massKg: crateKg } : { body: 'fixed', massKg: undefined })],
      joints: [slide('a', { motor: { mostN, speedMS } }), slide('b', { follows: { joint: 'a', ratio: -1 } })],
    });
    // 10 mm to get there. Then each jaw goes on until what it touches gives way by as much as half of that effort takes, which is a hair.
    until(now, 0.01 / speedMS + 0.3);
    expect(jointOf(now.report()).motor!.effort / mostN).toBeCloseTo(1, 1);
    const inItM = mostN / 2 / kg / (2 * Math.PI * 240) ** 2 / (crateKg ? 1 : 4);
    expect(Math.abs(now.jointValue('a') - 0.01 - inItM)).toBeLessThan(0.1 * inItM + 1e-5);
    now.destroy();
  });

  it.each([[0.02, 30], [0.1, 10]])('stays where it is when its jaws press on a crate, also with friction in their slides, which holds and does not push: at %d m/s, with %d N of it', async (speedMS, frictionN) => {
    const jaw = (id: string, x: number) => block(id, [x, 0.03, 0], [0.02, 0.02, 0.02], { massKg: 0.05 });
    const now = await play({
      items: [jaw('a', -0.05), jaw('b', 0.05), block('crate', [0, 0.03, 0], [0.06, 0.06, 0.06], { massKg: 1 })],
      joints: [slide('a', { motor: { mostN: 100, speedMS }, frictionN }), slide('b', { follows: { joint: 'a', ratio: -1 }, frictionN })],
    });
    until(now, 0.01 / speedMS + 0.3);
    const was = now.jointValue('a');
    until(now, 0.01 / speedMS + 2.3, () => {
      expect(Math.abs(now.jointValue('a') - was)).toBeLessThan(2e-5);
      expect(jointOf(now.report()).motor!.effort).toBeCloseTo(100, 0);
    });
    now.destroy();
  });

  it.each([
    { kg: [0.786, 0.143], mostN: [1.85, 22.2], speedMS: [0.049, 0.022], goes: -0.022 }, { kg: [1.97, 0.322], mostN: [1.2, 26.4], speedMS: [0.043, 0.031], goes: -0.031 },
    { kg: [0.0496, 0.345], mostN: [17.6, 1.06], speedMS: [0.042, 0.043], goes: 0.042 }, { kg: [0.2, 0.2], mostN: [5, 4.8], speedMS: [0.05, 0.05], goes: 0.05 },
  ])('pushes back a motor that has less, as fast as it is told: $mostN N, on $kg kg', async ({ kg, mostN, speedMS, goes }) => {
    const now = await play({
      room: floor(0), items: ['a', 'b'].map((id, i) => block(id, [0.05 * i, 0.05, 0], [0.04, 0.04, 0.04], { massKg: kg[i], friction: 0 })),
      joints: ['a', 'b'].map((id, i) => slide(id, { motor: { mostN: mostN[i], speedMS: speedMS[i]! * (i ? -1 : 1) } })),
    });
    until(now, 1.5);
    const was = now.jointValue('a');
    until(now, 2.5);
    expect(now.jointValue('a') - was).toBeCloseTo(goes, 3);
    // Both give what the weaker one has.
    for (const id of ['a', 'b']) expect(jointOf(now.report(), id).motor!.effort / Math.min(...mostN)).toBeCloseTo(1, 1);
    now.destroy();
  });

  it.each([
    { ballKg: 0.213, fromM: 0.33, plateKg: 0.0259, mostN: 18.74 }, { ballKg: 0.893, fromM: 0.25, plateKg: 0.14, mostN: 50.67 }, { ballKg: 0.3, fromM: 0.1, plateKg: 0.3, mostN: 12 },
  ])('goes down with its motor under what falls on it, no farther than that gives way: $ballKg kg from $fromM m, and $mostN N', async ({ ballKg, fromM, plateKg, mostN }) => {
    const [allKg, hitMS] = [ballKg + plateKg, Math.sqrt(2 * G * fromM)];
    const goesMS = (ballKg * hitMS) / allKg;
    const wants = (allKg * goesMS ** 2) / 2 / (mostN - allKg * G);
    const now = await play({ items: [block('plate', [0, 1, 0], [0.16, 0.01, 0.16], { massKg: plateKg }), { id: 'ball', body: 'free', massKg: ballKg, atM: [0, 1.025 + fromM, 0], shapes: [{ ball: 0.02 }] }], joints: [slide('plate', { ...upright, motor: { mostN, speedMS: 0 } })] });
    until(now, Math.sqrt((2 * fromM) / G) + 0.5);
    // Right to half of what it goes in one of the four parts of a step, and a little more for the hit.
    expect(Math.abs(-now.jointValue('plate') - wants)).toBeLessThan((0.6 * goesMS) / 240);
    now.destroy();
  });

  /** A beam with 500 g at 15 cm from its axis, which takes 0.7358 N·m. */
  const beam = (massKg: number, motor: object, mostDeg: number) => ({
    items: [block('a', [0, 0.5, 0], [0.5, 0.02, 0.08], { massKg }), block('load', [0.15, 0.535, 0], [0.05, 0.05, 0.05], { massKg: 0.5 })],
    joints: [pivot('a', { axis: [0, 0, 1], limitsDeg: [0, mostDeg], motor })], expect: [{ joint: 'a', check: 'stalls' }],
  });

  it.each([[0.73, 0], [0.742, 10], [2, 10]])('is lifted from the torque that it takes on, and rests: %d N·m takes it to %d°', async (mostNm, deg) => {
    const now = await play(beam(0.2, { mostNm, speedDegS: 10 }, 10));
    until(now, 3);
    until(now, 4, () => expect(now.jointValue('a') / RAD).toBeCloseTo(deg, 1));
    expect(jointOf(now.report()).motor).toMatchObject({ effort: mostNm, speed: 0 });
    expect(statuses(now.report())).toEqual(['PASS']);
    now.destroy();
  });

  it.each([10, 90, 720])('stays where it is when it is too heavy for its motor, told to go at %d° a second', async (speedDegS) => {
    const now = await play(beam(0.02, { mostNm: 0.5, speedDegS }, 60));
    until(now, 2, () => {
      expect(now.jointValue('a') / RAD).toBeCloseTo(0, 1);
      // It sinks a little as it settles, and is never thrown up.
      const upM = now.pose('load').position.y - 0.535;
      expect(upM).toBeLessThan(2e-5);
      expect(upM).toBeGreaterThan(-5e-4);
    });
    expect(statuses(now.report())).toEqual(['PASS']);
    now.destroy();
  });

  it.each([0.1, 1, 2])('is pressed on with all that a motor has and with the weight of its head: %d kg', async (massKg) => {
    for (const mostN of [5, 30]) {
      for (const way of [-1, 1]) {
        // From above, or from below. Where the motor cannot lift its head, only the plate weighs on its spring.
        const gives = mostN - way * massKg * G;
        const now = await play({ items: [block('plate', [0, 0.5, 0], [0.08, 0.01, 0.08]), block('a', [0, 0.5 - 0.045 * way, 0], [0.04, 0.04, 0.04], { massKg })], joints: [slide('plate', { ...upright, spring: { nPerM: 5000, damping: 1 } }), slide('a', { ...upright, motor: { mostN, speedMS: 0.05 * way } })], expect: [{ joint: 'a', check: 'stalls' }] });
        until(now, 3);
        expect(now.jointValue('plate'), `${mostN} N, ${way}`).toBeCloseTo((Math.max(0, gives) * way - 0.1 * G) / 5000, 6);
        expect(jointOf(now.report()).motor).toMatchObject({ effort: mostN, speed: 0 });
        expect(statuses(now.report())).toEqual(['PASS']);
        now.destroy();
      }
    }
  });
});

describe('a thing with a bounce', () => {
  const ball = (massKg: number, bounce: number, atM: number[]) => ({ id: 'ball', body: 'free', massKg, bounce, friction: 0, atM, shapes: [{ ball: 0.02 }] });
  const plate = (massKg: number) => ({ id: 'plate', body: 'free', massKg, atM: [0, 0.2, 0], shapes: [{ box: [0.16, 0.01, 0.16] }] });
  const comesTo = { joint: 'plate', measure: 'endM', most: 0.001 };

  it.each([[1, 0.05], [0.1, 0.05], [0.02, 0.05], [0.02, 1]])('comes back from a plate at its stop as from the floor: %d kg, and a ball of %d kg', async (plateKg, ballKg) => {
    // From 0.5 m with a bounce of 0.8: up to 0.8² of that.
    const now = await play({ items: [plate(plateKg), ball(ballKg, 0.8, [0, 0.725, 0])], joints: [slide('plate', { ...upright, limitsM: [0, 0.1] })], expect: [comesTo] });
    let [low, high] = [Infinity, 0];
    until(now, 0.9, () => {
      const upM = now.pose('ball').position.y - 0.225;
      if (now.nowS() < 0.4) low = Math.min(low, upM);
      else high = Math.max(high, upM);
    });
    expect(Math.abs(high / 0.32 - 1)).toBeLessThan(0.03);
    expect(low).toBeGreaterThan(-1e-3);
    expect(now.report()).toMatchObject({ ok: true });
    expect(now.report().warnings).toBeUndefined();
    now.destroy();
  });

  it.each([[0.1, 0, 0.024099], [0.02, 5, 0.02402]])('stays at its stop when it is hit right as it gets there: %d kg, with a spring of %d N/m behind it', async (massKg, nPerM, stopM) => {
    // It goes by 1 mm in each part of a step, or faster and faster, and gets to its stop as the ball gets to it.
    for (const aheadM of [0.09, 0.1002, 0.1038, 0.105]) {
      const now = await play({
        room: { sizeM: [6, 3, 6], floor: '#888888', walls: { back: '#ffffff' }, friction: 0 },
        items: [{ id: 'plate', body: 'free', massKg, friction: 0, atM: [0, 0.1, 0], shapes: [{ box: [0.01, 0.16, 0.16] }] }, ball(0.05, 0, [-0.025 - aheadM, 0.02, 0])],
        joints: [slide('plate', { limitsM: [-0.5, stopM], ...(nPerM && { spring: { nPerM, restM: 0.2, damping: 0 } }) })], events: [{ atS: 0, push: 'plate', impulseNs: [massKg * 0.24, 0, 0] }, { atS: 0, push: 'ball', impulseNs: [0.062, 0, 0] }],
      });
      let was = now.pose('ball').position.x;
      until(now, 0.3, () => {
        const is = now.pose('ball').position.x;
        // It came at 1.24 m/s, and nothing here gives it any more.
        expect(Math.abs(is - was) * 60).toBeLessThan(1.25);
        was = is;
      });
      expect(now.jointValue('plate')).toBeCloseTo(stopM, 3);
      now.destroy();
    }
  });

  it.each([0, 0.0005, 0.005, 0.05])('stays on a light arm at its stop that it is put on, from %d m', async (fromM) => {
    // 20 times as heavy as the arm, near its axis, in its middle and near its end: the stop bears it all.
    for (const [kg, atM] of [[1, 0.1], [1, 0.15], [1, 0.2], [0.5, 0.2]] as const) {
      const now = await play({
        items: [{ id: 'arm', body: 'free', massKg: 0.05, atM: [0, 0.5, 0], shapes: [{ box: [0.24, 0.01, 0.06], atM: [0.12, 0, 0] }] }, { id: 'load', body: 'free', massKg: kg, friction: 1, atM: [atM, 0.525 + fromM, 0], shapes: [{ box: [0.04, 0.04, 0.04] }] }],
        joints: [pivot('arm', { axis: [0, 0, 1], limitsDeg: [0, 90] })],
      });
      until(now, 1.5, () => expect(now.pose('load').position.y).toBeLessThan(0.526 + fromM));
      const { x, y } = now.pose('load').position;
      expect(Math.hypot(x - atM, y - 0.525)).toBeLessThan(0.002);
      expect(now.jointValue('arm')).toBeCloseTo(0, 4);
      now.destroy();
    }
  });

  it.each([[0.001, 2], [0.001, 0.4], [0.02, 2]])('is not in what bears it at its stop: %d kg, and %d kg on it', async (plateKg, ballKg) => {
    const now = await play({ items: [{ id: 'plate', body: 'free', massKg: plateKg, atM: [0, 0.5, 0], shapes: [{ box: [0.16, 0.01, 0.16] }] }, ball(ballKg, 0, [0, 0.5252, 0])], joints: [slide('plate', { ...upright, limitsM: [0, 0.1] })] });
    until(now, 2);
    expect(now.pose('ball').position.y).toBeCloseTo(0.525, 4);
    now.destroy();
  });

  it('leaves its stop with what lies on it when something lifts it from below', async () => {
    // A slow ram does not hit it: it only pushes.
    for (const speedMS of [0.02, 0.09, 0.3]) {
      const now = await play({
        items: [{ id: 'plate', body: 'free', massKg: 0.1, atM: [0, 0.5, 0], shapes: [{ box: [0.16, 0.01, 0.16] }] }, ball(1, 0, [0, 0.525, 0]), { id: 'ram', body: 'free', massKg: 0.2, atM: [0, 0.47, 0], shapes: [{ box: [0.04, 0.04, 0.04] }] }],
        joints: [slide('plate', { ...upright, limitsM: [0, 0.4] }), slide('ram', { ...upright, motor: { mostN: 60, speedMS } })],
      });
      // It has 5 mm to go to get there. Then 200 g take 1.1 kg along, and 60 N get them all back to its speed.
      until(now, 0.005 / speedMS + 0.5);
      const late = (speedMS * (1 - 0.2 / 1.3)) ** 2 / 2 / (60 / 1.3 - G);
      // It is felt one step later at most.
      expect(Math.abs(now.jointValue('plate') - 0.5 * speedMS + late)).toBeLessThan(speedMS / 60);
      now.destroy();
    }
  });

  it('pushes away a plate that a spring holds up against its stop', async () => {
    // 50 g from 0.3 m and 100 g go on together at a third of its speed, against 500 N/m that press with 5 N from the start.
    const [k, kg, speed] = [500, 0.15, Math.sqrt(2 * G * 0.3) / 3];
    const b = 5 - kg * G;
    const deep = (Math.sqrt(b * b + k * kg * speed * speed) - b) / k;
    const now = await play({ items: [plate(0.1), ball(0.05, 0, [0, 0.525, 0])], joints: [slide('plate', { ...upright, limitsM: [-0.1, 0], spring: { nPerM: k, restM: 0.01, damping: 0 } })] });
    until(now, 0.35);
    // It is hit somewhere in a part of a step.
    expect(Math.abs(-jointOf(now.report(), 'plate').lowest - deep)).toBeLessThan(speed * PART_S);
    now.destroy();
  });

  it('comes back from what gives way slower than it should, and the report says so', async () => {
    const lever = (bounce: number) => ({ items: [{ id: 'lever', body: 'free', massKg: 0.1, friction: 0, atM: [0, 0.02, 0], shapes: [{ box: [0.01, 0.02, 0.2] }] }, ball(0.05, bounce, [-0.3, 0.02, 0.08])], joints: [pivot('lever')], events: [{ atS: 0, push: 'ball', impulseNs: [0.1, 0, 0] }], expect: [{ joint: 'lever', measure: 'travelDeg', least: 1 }], durationS: 0.5 });
    expect(await run(lever(0.5))).toMatchObject({ ok: false, expected: [{ status: 'UNSURE' }], warnings: ['Ball bounced off Lever, which gives way on its joint: there, it comes back slower than its `bounce` says.'] });
    expect((await run(lever(0))).warnings).toBeUndefined();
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

  it('is as far from another one as the worst of all its places, also between its points', () => {
    let state = 1;
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
    const lines = () => Array.from({ length: 1 + Math.floor(random() * 3) }, () => Array.from({ length: 1 + Math.floor(random() * 9) }, () => new Vector3(random() / 10, random() / 100, random() / 10)));
    const places = 300;
    for (let seed = 0; seed < 60; seed++) {
      const [from, to] = [lines(), lines()];
      const pieces = to.flatMap((line) => line.map((end, i) => new Line3(line[Math.max(0, i - 1)], end)));
      let [seen, longest] = [0, 0];
      for (const line of from) {
        line.forEach((end, i) => {
          const start = line[Math.max(0, i - 1)]!;
          longest = Math.max(longest, start.distanceTo(end));
          for (let k = 0; k <= places; k++) {
            const at = start.clone().lerp(end, k / places);
            seen = Math.max(seen, Math.min(...pieces.map((piece) => piece.closestPointToPoint(at, true, new Vector3()).distanceTo(at))));
          }
        });
      }
      const off = farthest(from, to);
      expect(off, `${seed}`).toBeGreaterThan(seen - 2e-6);
      expect(off, `${seed}`).toBeLessThan(seen + longest / places / 2 + 1e-9);
    }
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
    const stiff = (damping: number, nPerM = 20_000) => ({ items: [cube()], joints: [slide('a', { ...upright, spring: { nPerM, damping } })], expect: [{ joint: 'a', measure: 'travelM', most: 0.01 }] });
    // 10 times a second, then 30, and 71.
    expect(await warned(stiff(0.5, 395))).toMatchObject({ ok: true, statuses: ['PASS'], warnings: undefined });
    expect(await warned(stiff(0.5, 3553))).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: [expect.stringMatching(/^The spring of A swings 30 times a second, which is too fast to be followed/)] });
    expect(await warned(stiff(0.5))).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: [expect.stringMatching(/^The spring of A swings 71 times a second, which is too fast to be followed: where it comes to rest is right/)] });
    expect(await warned(stiff(1))).toMatchObject({ ok: true, statuses: ['PASS'], warnings: undefined });
  });

  it('is unsure of what turns too fast next to something, and of an engine that gets stuck on its way', async () => {
    const top = { items: [cube('a', [0, 1, 0], { massKg: 0.5 }), { id: 'top', body: 'free', massKg: 0.01, atM: [0.3, 0.0055, 0], shapes: [{ cylinder: [0.01, 0.01] }] }], joints: [pivot('a', { motor: { mostNm: 50, speedDegS: 600 } }), pivot('top', { follows: { joint: 'a', ratio: 100 } })], expect: [{ joint: 'a', measure: 'endDeg', least: 1 }] };
    expect(await warned(top)).toMatchObject({ statuses: ['UNSURE'], warnings: [expect.stringMatching(/^Top turns \d+ times a second next to something, which is too fast to be followed\.$/)] });

    // A crank of 27 mg·m² that is to throw a piston of 10 kg: after 15 degrees, which is how far it is looked at, that is 200 times as heavy.
    const engine = (pistonKg: number) => ({
      items: [cube(), { id: 'rod', body: 'free', massKg: 0.001, atM: [0.03, 1, 0.02], shapes: [{ box: [0.035, 0.006, 0.004], atM: [0.0175, 0, 0] }] }, cube('piston', [0.065, 1, 0.08], { massKg: pistonKg })],
      joints: [pivot('a', { axis: [0, 0, 1] }), { id: 'pin', pivot: 'rod', on: 'a', axis: [0, 0, 1] }, slide('piston'), { id: 'wrist', pivot: 'rod', on: 'piston', axis: [0, 0, 1], atM: [0.035, 0, 0] }],
      events: [1, -1].map((side) => ({ atS: 0, push: 'a', atM: [side * 0.01, 0, 0], impulseNs: [0, side * 0.02, 0] })), expect: [{ joint: 'a', measure: 'travelDeg', least: 1 }],
    });
    expect(await warned(engine(10))).toMatchObject({ statuses: ['UNSURE'], warnings: ['What goes round with A got stuck while it was going, or is too fast to be followed.'] });
    expect(await warned(engine(0.01))).toMatchObject({ statuses: ['PASS'], warnings: undefined });
  });

  it('is unsure when something heavy may have gone into a part, and warns when that holds it aside a little', async () => {
    const pushed = (penKg: number, carriageKg: number) => ({
      items: [cube('carriage', [-0.1, 0.12, 0], { massKg: carriageKg }), { id: 'pen', body: 'free', massKg: penKg, atM: [-0.1, 0.0405, 0], shapes: [{ box: [0.006, 0.06, 0.006] }] }, { id: 'crate', body: 'free', massKg: 1, friction: 0.5, atM: [-0.04, 0.05, 0], shapes: [{ box: [0.08, 0.1, 0.08] }] }],
      joints: [slide('carriage', { motor: { mostN: 20, speedMS: 0.1 } }), { id: 'nib', slide: 'pen', on: 'carriage', axis: [0, 1, 0], motor: { mostN: 5 } }], expect: [{ joint: 'carriage', measure: 'endM', least: 0.09 }],
    });
    expect(await warned(pushed(0.01, 0.002))).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: [expect.stringMatching(/^Pen was pushed [\d.]+ mm out of its place, and what pushed it may have gone into it or through it: Crate is 100 times as heavy\.$/)] });
    expect(await warned(pushed(0.05, 0.1))).toMatchObject({ ok: true, warnings: [expect.stringMatching(/^Crate is 20 times as heavy as Pen, and pushed it [\d.]+ mm out of its place\. A heavier Pen holds better\.$/)] });
  });

  /** A contact gives way like a spring on which the part would swing 240 times a second: by so many millimeters under what it bears. */
  const inItMM = (bearsN: number, massKg: number) => (bearsN / massKg / (2 * Math.PI * 240) ** 2) * 1000;
  /** What is said of a part that is light for what it bears. */
  const light = (warnings: string[] = []) =>
    warnings.map((one) => {
      const [, name, grams, newtons, millimeters, holds] = /^(.+) weighs ([\d.]+) g and bears ([\d.]+) N, so that what it touches is some ([\d.]+) mm in it\.( A heavier \1 holds better\.)?$/.exec(one) ?? [one];
      return { name, grams: Number(grams), newtons: Number(newtons), millimeters: Number(millimeters), holds: holds !== undefined };
    });
  /** Right to 1.6 N and to 0.16 mm. */
  const bears = (name: string, grams: number, newtons: number, holds: boolean, times = 1) => ({ name, grams, newtons: expect.closeTo(newtons, -0.5), millimeters: expect.closeTo(inItMM(newtons, grams / 1000) * times, 0.5), holds });
  const heavyCrate = { id: 'crate', body: 'free', massKg: 200, friction: 1, atM: [0.08, 0.05, 0], shapes: [{ box: [0.1, 0.1, 0.1] }] };

  it('is unsure when a ram is so light for its motor that what it presses on is in it, and warns when that is not far', async () => {
    // It is 20 mm away from the crate, and ends as far in it as that gives way.
    const ram = (massKg: number, mostN: number, crate: object = {}) => ({ items: [cube('ram', [0, 0.05, 0], { massKg }), { ...heavyCrate, ...crate }], joints: [slide('ram', { motor: { mostN, speedMS: 0.1 } })], expect: [{ joint: 'ram', measure: 'endM', least: 0.01 }] });
    const report = await run(ram(0.01, 100));
    expect(statuses(report)).toEqual(['UNSURE']);
    expect(light(report.warnings)).toEqual([bears('Ram', 10, 100, false)]);
    expect(Math.abs(jointOf(report, 'ram').end * 1000 - 20 - inItMM(100, 0.01))).toBeLessThan(0.1);
    const little = await warned(ram(0.01, 20));
    expect([little.statuses, light(little.warnings)]).toEqual([['PASS'], [bears('Ram', 10, 20, true)]]);
    // What never moves gives way four times less.
    const fixed = await warned(ram(0.01, 100, { body: 'fixed', massKg: undefined }));
    expect([fixed.statuses, light(fixed.warnings)]).toEqual([['PASS'], [bears('Ram', 10, 100, true, 1 / 4)]]);
    expect(await warned(ram(0.05, 20))).toMatchObject({ statuses: ['PASS'], warnings: undefined });
    // A crate that it drives on takes all of 40 N for a moment, and 1.8 N from there on.
    const driven = ram(0.01, 40, { massKg: 0.3, friction: 0.6 });
    expect(await warned({ ...driven, joints: [slide('ram', { motor: { mostN: 40, speedMS: 0.5 } })], durationS: 0.5 })).toMatchObject({ statuses: ['PASS'], warnings: undefined });
    // With 1 kg that goes with it, it is not light any more.
    const { items, joints, expect: wanted } = ram(0.01, 100);
    expect(await warned({ items: [...items, cube('more', [0, 0.05, 1], { massKg: 1 })], joints: [...joints, slide('more', { follows: { joint: 'ram', ratio: 1 } })], expect: wanted })).toMatchObject({ statuses: ['PASS'], warnings: undefined });
  });

  it('is unsure as well when that weight lies across a slide, or when two jaws share it', async () => {
    const tray = (massKg: number) => ({ items: [{ id: 'tray', body: 'free', massKg, atM: [0, 0.5, 0], shapes: [{ box: [0.16, 0.01, 0.16] }] }, { id: 'ball', body: 'free', massKg: 1, atM: [0, 0.525, 0], shapes: [{ ball: 0.02 }] }], joints: [slide('tray')], expect: [{ joint: 'tray', measure: 'travelM', most: 0.01 }] });
    const thin = await warned(tray(0.002));
    expect(thin.statuses).toEqual(['UNSURE']);
    // What is put down all at once bears up to twice its weight for a moment.
    const [said] = light(thin.warnings);
    expect(said).toMatchObject({ name: 'Tray', grams: 2, holds: false });
    expect(said!.newtons).toBeGreaterThan(0.99 * G);
    expect(said!.newtons).toBeLessThan(2 * G);
    expect(Math.abs(said!.millimeters - inItMM(said!.newtons, 0.002))).toBeLessThan(0.1);
    expect(await warned(tray(0.05))).toMatchObject({ statuses: ['PASS'], warnings: undefined });

    // 50 N each, on what never moves.
    const jaw = (id: string, x: number) => cube(id, [x, 0.03, 0], { massKg: 0.01, friction: 0 });
    const jaws = await warned({ items: [jaw('a', -0.05), jaw('b', 0.05), { ...heavyCrate, body: 'fixed', massKg: undefined, atM: [0, 0.03, 0], shapes: [{ box: [0.06, 0.06, 0.06] }] }], joints: [slide('a', { motor: { mostN: 100, speedMS: 0.02 } }), slide('b', { follows: { joint: 'a', ratio: -1 } })], expect: [{ joint: 'a', measure: 'endM', least: 0.005 }] });
    expect([jaws.statuses, light(jaws.warnings)]).toEqual([['PASS'], [bears('A', 10, 50, true, 1 / 4), bears('B', 10, 50, true, 1 / 4)]]);
  });

  it('does not count what the parts on it bear', async () => {
    // A light carriage with a little block on it, and a pen of 100 g on it that presses with 45 N.
    const report = await run({
      items: [cube('carriage', [0, 1, 0], { massKg: 0.01 }), cube('pen', [0, 0.975, 0]), { id: 'block', body: 'free', massKg: 0.005, friction: 1, atM: [0, 1.015, 0], shapes: [{ box: [0.01, 0.01, 0.01] }] }, { id: 'post', body: 'fixed', atM: [0.08, 0.95, 0], shapes: [{ box: [0.1, 0.06, 0.1] }] }],
      joints: [slide('carriage', { motor: { mostN: 45, speedMS: 0.05 } }), { id: 'nib', slide: 'pen', on: 'carriage', axis: [0, 1, 0], motor: { mostN: 5 } }], expect: [{ joint: 'carriage', measure: 'endM', least: 0.01 }],
    });
    expect(statuses(report)).toEqual(['PASS']);
    expect(report.warnings).toBeUndefined();
  });

  it('is unsure of what would turn or fly faster than anything can here', async () => {
    const ball = (radiusM: number, massKg: number, impulseNs: number[]) => ({ items: [cube('a', [5, 1, 5]), { id: 'ball', body: 'free', massKg, atM: [0, radiusM, 0], shapes: [{ ball: radiusM }] }], joints: [pivot('a')], events: [{ atS: 0, push: 'ball', impulseNs }], expect: [{ item: 'ball', measure: 'movedM', least: 0.05 }] });
    // Pushed to a speed, a marble of 10 mm rolls on with 5/7 of it: at 1.2 m/s it turns 14 times a second, and at 4 m/s it would 45 times.
    expect(await warned(ball(0.01, 0.02, [0.024, 0, 0]))).toMatchObject({ statuses: ['PASS'], warnings: undefined });
    expect(await warned(ball(0.01, 0.02, [0.08, 0, 0]))).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: ['Ball turned as fast as anything can here, 30 times a second, and may have been slowed down.'] });
    // 1 N·s on 1 g is 1000 m/s.
    expect(await warned(ball(0.01, 0.001, [0, 1, 0]))).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: ['Ball went as fast as anything can here, 400 m/s, and may have been slowed down.'] });
  });

  it('is unsure of what goes round on something for long: it creeps away from the axis', async () => {
    const disc = (speedDegS: number) => ({ items: [{ id: 'disc', body: 'free', massKg: 1, friction: 1, atM: [0, 0.5, 0], shapes: [{ cylinder: [0.15, 0.02] }] }, cube('cup', [0.1, 0.52, 0], { friction: 1 })], joints: [pivot('disc', { motor: { mostNm: 1, speedDegS } })], expect: [{ item: 'cup', check: 'stays-on', on: 'disc' }], durationS: 2 });
    expect(await warned(disc(60))).toMatchObject({ statuses: ['PASS'], warnings: undefined });
    expect(await warned(disc(360))).toMatchObject({ ok: false, statuses: ['UNSURE'], warnings: [expect.stringMatching(/^Cup goes round on Disc, and crept away from its axis by some 1\d(\.\d)? mm, which it would not do in truth\.$/)] });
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

describe('what pushes at once', () => {
  it('gets what it wants, or gives all that it may: whatever it is that pushes, and however many push on the same thing', () => {
    let state = 1;
    const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
    for (let seed = 0; seed < 400; seed++) {
      const count = 1 + Math.floor(random() * 6);
      // Some things that go, from light to heavy, and what pushes on them: some of it on the same one, some on two.
      const masses = Array.from({ length: 1 + Math.floor(random() * 4) }, () => 10 ** (4 * random() - 4));
      const rows = Array.from({ length: count }, () => {
        const row = masses.map(() => 0);
        row[Math.floor(random() * masses.length)] = 1;
        if (random() < 0.3) row[Math.floor(random() * masses.length)] = 4 * random() - 2 || 1;
        return row;
      });
      const gets = Float64Array.from({ length: count ** 2 }, (_, k) => rows[Math.floor(k / count)]!.reduce((all, one, i) => all + (one * rows[k % count]![i]!) / masses[i]!, 0));
      if (rows.some((_, i) => gets[i * count + i]! < 1e-6)) continue;
      // A stop that pushes one way, one that pushes the other, and a motor that gives no more than it has. What stands still is past no stop.
      const kinds = Array.from({ length: count }, () => Math.floor(random() * 3));
      const wants = Float64Array.from(kinds, (kind) => (kind === 0 ? -random() : kind === 1 ? random() : 2 * random() - 1));
      const most = Float64Array.from(kinds, (kind) => (kind === 0 ? Infinity : kind === 1 ? 0 : random() * 1e-2));
      const least = Float64Array.from(kinds, (kind, i) => (kind === 0 ? 0 : kind === 1 ? -Infinity : -most[i]!));
      const by = balanced(gets, wants, least, most, new Float64Array(count))!;
      expect(by, `${seed}`).not.toBeNull();
      by.forEach((one, i) => {
        expect(one).toBeGreaterThanOrEqual(least[i]!);
        expect(one).toBeLessThanOrEqual(most[i]!);
        const lacks = by.reduce((all, other, k) => all - gets[i * count + k]! * other, wants[i]!);
        const near = 1e-6 * Math.sqrt(gets[i * count + i]!) * (1 + by.reduce((all, other, k) => Math.max(all, Math.abs(other) * Math.sqrt(gets[k * count + k]!)), 0));
        if (one > least[i]! && one < most[i]!) expect(Math.abs(lacks), `${seed} ${i}`).toBeLessThan(near);
        else expect(one === most[i]! ? lacks : -lacks, `${seed} ${i}`).toBeGreaterThan(-near);
      });
    }
  });
});
