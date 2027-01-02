// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import { camCurve } from '../../model/camCurve';
import { buildScene } from '../../model/loadScene';
import { parseScene, type Cam, type Follows, type SceneJoint } from '../../model/sceneFile';
import { loadBox3D } from '../box3dWorld';
import { JOINTED } from '../mechanism';
import { createScenePlay, runScene, type ScenePlay } from '../scenePlay';

const G = 9.81;
const RAD = Math.PI / 180;
type Scene = Record<string, unknown>;
const nothing = async (path: string): Promise<ArrayBuffer> => {
  throw new Error(`${path} is not there.`);
};
const make = (scene: Scene) => buildScene(parseScene(JSON.stringify({ schemaVersion: '1.0', id: 'test', name: 'Test', durationS: 20, ...scene })), nothing);
const play = async (scene: Scene) => createScenePlay(await loadBox3D(), await make(scene));
const run = async (scene: Scene) => runScene(await loadBox3D(), await make(scene));
const until = (now: ScenePlay, seconds: number, each?: () => void) => {
  while (now.nowS() < seconds - 1e-9) {
    now.step();
    each?.();
  }
  return now;
};
const jointOf = (now: ScenePlay, id: string) => now.report().joints!.find((one) => one.id === id)!;

const wheel = (id: string, atM: number[], radiusM: number, massKg: number) => ({ id, body: 'free', massKg, atM, turnDeg: [90, 0, 0], shapes: [{ cylinder: [radiusM, 0.01] }] });
const box = (id: string, sizeM: number[], atM: number[], more: object = {}) => ({ id, body: 'free', massKg: 0.05, atM, shapes: [{ box: sizeM }], ...more });
/** Up by so much and down again, so many times a turn. */
const lift = (topM: number, times = 1): Cam => Array.from({ length: 36 }, (_, i) => [i * 10, Number(((topM / 2) * (1 - Math.cos(times * i * 10 * RAD))).toFixed(8))]);
const crank = (motor?: object) => ({ id: 'turn', pivot: 'crank', axis: [0, 1, 0], ...(motor && { motor }) });

describe('joints', () => {
  it('swing and hang as the formulas say, and for as long', async () => {
    const lengthM = 0.3;
    const pendulum = await play({ items: [box('arm', [lengthM, 0.01, 0.01], [0, 1, 0], { turnDeg: [0, 0, -85], shapes: [{ box: [lengthM, 0.01, 0.01], atM: [lengthM / 2, 0, 0] }] })], joints: [{ id: 'hook', pivot: 'arm', axis: [0, 0, 1] }] });
    const passes: number[] = [];
    let last = 0;
    let wide = 0;
    until(pendulum, 7, () => {
      // It starts at 5° from straight down.
      const off = pendulum.jointValue('hook') / RAD + 5;
      if (off * last < 0) passes.push(pendulum.nowS() - (1 / 60) * (Math.abs(off) / (Math.abs(off) + Math.abs(last))));
      last = off;
      if (pendulum.nowS() > 6) wide = Math.max(wide, Math.abs(off));
    });
    pendulum.destroy();
    const inertia = lengthM ** 2 / 3 + 0.01 ** 2 / 12;
    expect((2 * (passes.at(-1)! - passes[0]!)) / (passes.length - 1)).toBeCloseTo(2 * Math.PI * Math.sqrt(inertia / (G * (lengthM / 2))) * (1 + (5 * RAD) ** 2 / 16), 3);
    expect(wide).toBeCloseTo(5, 1);

    const hung = await play({ items: [box('weight', [0.05, 0.05, 0.05], [0, 1, 0], { massKg: 0.5 })], joints: [{ id: 'rail', slide: 'weight', axis: [0, 1, 0], spring: { nPerM: 200, damping: 1 } }] });
    until(hung, 2);
    expect(hung.jointValue('rail')).toBeCloseTo(-(0.5 * G) / 200, 4);
    hung.destroy();
  });

  it('give what is needed and no more, hold by friction what it can hold, and stop at their stops', async () => {
    const arm = (joint: object) => ({ items: [box('arm', [0.2, 0.01, 0.01], [0, 1, 0], { massKg: 0.3, turnDeg: [0, 0, -90], shapes: [{ box: [0.2, 0.01, 0.01], atM: [0.1, 0, 0] }] })], joints: [{ id: 'arm', pivot: 'arm', axis: [0, 0, 1], ...joint }] });
    // Level after 4.5 s at 20° a second: that is where its weight pulls the most.
    const level = until(await play(arm({ motor: { mostNm: 2, speedDegS: 20 } })), 4.5);
    expect(jointOf(level, 'arm').end).toBeCloseTo(90, 1);
    expect(jointOf(level, 'arm').motor!.effort).toBeCloseTo(0.3 * G * 0.1, 3);
    level.destroy();

    const atStop = await run({ ...arm({ motor: { mostNm: 2, speedDegS: 90 }, limitsDeg: [0, 60] }), durationS: 2, expect: [{ joint: 'arm', check: 'stalls' }, { joint: 'arm', measure: 'endDeg', least: 60, most: 60 }, { joint: 'arm', measure: 'travelDeg', most: 59.99 }] });
    expect(atStop.expected.map(({ status }) => status)).toEqual(['PASS', 'PASS', 'FAIL']);

    const fallsBy = async (frictionN: number) => {
      const now = until(await play({ items: [box('weight', [0.05, 0.05, 0.05], [0, 1, 0], { massKg: 0.5 })], joints: [{ id: 'rail', slide: 'weight', axis: [0, 1, 0], frictionN }] }), 1);
      const by = -now.jointValue('rail');
      now.destroy();
      return by;
    };
    expect(await fallsBy(0.5 * G + 0.1)).toBeCloseTo(0, 9);
    expect(await fallsBy(0.5 * G - 0.2)).toBeCloseTo(0.2, 2);
  });

  it('say so when they cannot be worked out, and do not freeze the page', async () => {
    const now = await play({ items: [wheel('crank', [0, 1, 0], 0.03, 0.001)], joints: [crank()], events: [{ atS: 0.1, push: 'crank', impulseNs: [0, 100, 0], atM: [0.03, 0, 0] }] });
    expect(() => until(now, 1)).toThrow('"turn" goes faster and faster, and cannot be worked out.');
    now.destroy();
  });

  it('do not call a motor stalled that only stops for an instant, where a weight swings back', async () => {
    const swing = { items: [box('weight', [0.01, 0.01, 0.01], [0, 1, 0], { massKg: 0.1, shapes: [{ box: [0.01, 0.01, 0.01], atM: [0, -0.3, 0] }] })], joints: [{ id: 'arm', pivot: 'weight', axis: [0, 0, 1], motor: { mostNm: 0.28, speedDegS: 60 } }] };
    const now = await play(swing);
    until(now, 0.6);
    // It gives all it has, and the arm comes to where that is not enough, goes on a little, and turns back.
    while (Math.abs(jointOf(now, 'arm').motor!.speed) > 1) now.step();
    expect(jointOf(now, 'arm').motor!.effort).toBeCloseTo(0.28, 3);
    const { expected } = await run({ ...swing, durationS: now.nowS(), expect: [{ joint: 'arm', check: 'stalls' }] });
    expect(expected.map(({ status }) => status)).toEqual(['FAIL']);
    now.destroy();
  });

  it('throw outward what slides on a tray that turns in the hand, as the formula says', async () => {
    const now = await play({
      items: [{ id: 'tray', body: 'held', massKg: 1, atM: [0, 1, 0], shapes: [{ box: [0.1, 0.01, 0.1] }] }, box('bead', [0.01, 0.01, 0.01], [0.05, 1.05, 0], { massKg: 0.02 })],
      joints: [{ id: 'rod', slide: 'bead', on: 'tray', axis: [1, 0, 0] }], events: [{ atS: 0, move: 'tray', toM: [0, 1, 0], turnDeg: [0, 170, 0], forS: 1 }],
    });
    const turned = () => { const { y, w } = now.pose('tray').rotation; return 2 * Math.atan2(y, w); };
    let [at, goes, last] = [0.05, 0, turned()];
    until(now, 1, () => {
      const by = turned() - last;
      last += by;
      // It is pushed by how fast the tray turns, squared, times how far out it is.
      goes += by ** 2 * 60 * at;
      at += goes / 60;
    });
    expect(at).toBeGreaterThan(0.15);
    expect((0.05 + now.jointValue('rod')) / at).toBeCloseTo(1, 1);
    now.destroy();
  });

  it('win no speed by going round fast, however far out something slides', async () => {
    const [hubKg, beadKg, radiusM, outM] = [0.05, 0.02, 0.03, 0.05];
    const now = await play({
      items: [{ id: 'hub', body: 'free', massKg: hubKg, atM: [0, 1, 0], shapes: [{ cylinder: [radiusM, 0.01] }] }, { id: 'bead', body: 'free', massKg: beadKg, atM: [outM, 1, 0], shapes: [{ ball: 0.005 }] }],
      joints: [{ id: 'turn', pivot: 'hub', axis: [0, 1, 0] }, { id: 'out', slide: 'bead', on: 'hub', axis: [1, 0, 0] }],
      // To 300 radians a second.
      events: [{ atS: 0.1, push: 'hub', impulseNs: [0, 0, -0.725], atM: [radiusM, 0, 0] }],
    });
    until(now, 0.5);
    const from = now.pose('bead').position;
    until(now, 1);
    const to = now.pose('bead').position;
    now.destroy();
    const given = (0.725 * radiusM) ** 2 / (2 * ((hubKg * radiusM ** 2) / 2 + beadKg * outM ** 2));
    const speed = Math.hypot(to.x - from.x, to.z - from.z) / 0.5;
    expect((beadKg * speed ** 2) / 2 / given).toBeGreaterThan(0.95);
    expect((beadKg * speed ** 2) / 2 / given).toBeLessThan(1.05);
  });

  it('go round in a loop: a crank, its rod and its piston', async () => {
    const [crankM, rodM] = [0.02, 0.08];
    const engine = await play({
      items: [box('crank', [0.04, 0.008, 0.006], [0, 1, 0]), box('rod', [rodM, 0.006, 0.004], [crankM, 1, 0.01], { shapes: [{ box: [rodM, 0.006, 0.004], atM: [rodM / 2, 0, 0] }] }), box('piston', [0.02, 0.02, 0.02], [crankM + rodM, 1, 0.03], { massKg: 0.5 })],
      joints: [
        { id: 'turn', pivot: 'crank', axis: [0, 0, 1], motor: { mostNm: 2, speedDegS: 360 } }, { id: 'pin', pivot: 'rod', on: 'crank', axis: [0, 0, 1] },
        { id: 'bore', slide: 'piston', axis: [1, 0, 0] }, { id: 'wrist', pivot: 'rod', on: 'piston', axis: [0, 0, 1], atM: [rodM, 0, 0] },
      ],
    });
    until(engine, 1.5, () => {
      const angle = engine.jointValue('turn');
      const wanted = crankM * Math.cos(angle) + Math.sqrt(rodM ** 2 - (crankM * Math.sin(angle)) ** 2) - crankM - rodM;
      expect(Math.abs(engine.jointValue('bore') - wanted)).toBeLessThan(2e-6);
    });
    expect(jointOf(engine, 'turn').end).toBeCloseTo(540, 0);
    expect(jointOf(engine, 'wrist').apartM).toBeLessThan(1e-6);
    engine.destroy();
  });
});

describe('links', () => {
  it('put each follower where they say, and pass on what it weighs', async () => {
    // An arm on a wheel three times as slow as the one that drives it.
    const geared = until(await play({
      items: [wheel('crank', [0, 1, 0], 0.02, 0.05), box('arm', [0.2, 0.01, 0.01], [0.08, 1, 0], { massKg: 0.3, turnDeg: [0, 0, -90], shapes: [{ box: [0.2, 0.01, 0.01], atM: [0.1, 0, 0] }] })],
      joints: [crank({ mostNm: 1, speedDegS: -60 }), { id: 'arm', pivot: 'arm', axis: [0, 0, 1], follows: { joint: 'turn', ratio: -1 / 3 } }],
    }), 4.5);
    expect(jointOf(geared, 'arm').end).toBeCloseTo(90, 1);
    expect(jointOf(geared, 'arm').follows!.effort).toBeCloseTo(0.3 * G * 0.1, 2);
    expect(jointOf(geared, 'turn').motor!.effort).toBeCloseTo((0.3 * G * 0.1) / 3, 3);
    geared.destroy();

    // A cam lifts a rod, and a weight that only lies on it.
    const lifting = await play({
      items: [wheel('crank', [0.1, 0.5, 0], 0.03, 0.05), box('rod', [0.06, 0.01, 0.06], [0, 0.5, 0], { massKg: 0.02 }), box('load', [0.05, 0.05, 0.05], [0, 0.53, 0], { massKg: 1 })],
      joints: [crank({ mostNm: 0.5, speedDegS: 45 }), { id: 'up', slide: 'rod', axis: [0, 1, 0], follows: { joint: 'turn', cam: lift(0.02) } }],
    });
    until(lifting, 2);
    expect(jointOf(lifting, 'turn').motor!.effort).toBeCloseTo(1.02 * G * 0.01, 2);
    expect(jointOf(lifting, 'up').follows!.effort).toBeCloseTo(1.02 * G, 0);
    until(lifting, 4);
    expect(lifting.pose('load').position.y).toBeCloseTo(0.55, 4);
    lifting.destroy();
  });

  it('feel a follower that something pushes, without any motor', async () => {
    // A weight on a rack turns a flywheel: it falls slower, by what the wheel weighs for it.
    const [radiusM, wheelKg, pinionM] = [0.05, 0.2, 0.02];
    const now = until(await play({
      items: [wheel('crank', [0.2, 1, 0], radiusM, wheelKg), box('rack', [0.06, 0.01, 0.06], [0, 1, 0]), box('load', [0.05, 0.05, 0.05], [0, 1.03, 0], { massKg: 0.5 })],
      joints: [crank(), { id: 'down', slide: 'rack', axis: [0, 1, 0], follows: { joint: 'turn', perTurnM: 2 * Math.PI * pinionM } }],
    }), 0.25);
    const asMuchAs = (0.5 * wheelKg * radiusM ** 2) / pinionM ** 2;
    const falls = (0.5 * ((0.55 * G) / (0.55 + asMuchAs))) * 0.25 ** 2;
    expect(-now.jointValue('down') / falls).toBeCloseTo(1, 1);
    now.destroy();
  });

  it.each([0.05, 0.5, 3])('stop the crank when something blocks a follower, at all that the motor gives: %d N·m', async (mostNm) => {
    const blocked = await play({
      items: [wheel('crank', [0, 0.5, 0], 0.03, 0.06), box('rod', [0.008, 0.06, 0.008], [0, 0.57, 0], { massKg: 0.08 }), { id: 'block', body: 'fixed', atM: [0, 0.616, 0], shapes: [{ box: [0.06, 0.02, 0.06] }] }],
      joints: [crank({ mostNm, speedDegS: 180 }), { id: 'up', slide: 'rod', axis: [0, 1, 0], follows: { joint: 'turn', cam: lift(0.012, 2) } }],
      expect: [{ joint: 'turn', check: 'stalls' }],
    });
    // The rod has 6 mm to go, which is at 45° of the crank. It stays there, and does not shake.
    until(blocked, 1);
    until(blocked, 1.5, () => expect(Math.abs(jointOf(blocked, 'turn').end - 45)).toBeLessThan(0.3));
    const before = blocked.jointValue('turn');
    until(blocked, 2);
    expect(Math.abs(blocked.jointValue('turn') - before) / RAD).toBeLessThan(0.02);
    expect(blocked.report().expected[0]).toMatchObject({ status: 'PASS' });
    expect(jointOf(blocked, 'turn').motor!.effort).toBeCloseTo(mostNm, 3);
    blocked.destroy();
  });

  it('push what stands on a floor with what it takes, and no faster than they are told', async () => {
    const ram = async (mostN: number, friction: number) => {
      const now = until(await play({
        room: { sizeM: [4, 2.5, 4], floor: '#888888', walls: { back: '#ffffff' }, friction: 0.5 },
        items: [box('ram', [0.04, 0.02, 0.02], [0, 0.03, 0], { friction }), box('crate', [0.1, 0.1, 0.1], [0.08, 0.05, 0], { massKg: 2, friction: 0.5 })], joints: [{ id: 'ram', slide: 'ram', axis: [1, 0, 0], motor: { mostN, speedMS: 0.1 } }],
      }), 1.5);
      const { motor } = jointOf(now, 'ram');
      now.destroy();
      return motor!;
    };
    const smooth = await ram(50, 0);
    expect(smooth.speed).toBeCloseTo(0.1, 3);
    expect(smooth.effort / (0.5 * 2 * G)).toBeCloseTo(1, 2);
    // Nothing goes up or down where they touch. So a rough one does not hold the crate up, and it takes as much, but for what sticks there.
    expect(Math.abs((await ram(50, 0.5)).effort / (0.5 * 2 * G) - 1)).toBeLessThan(0.02);
    expect(await ram(8, 0)).toMatchObject({ speed: 0, effort: 8 });
  });

  // What holds a light part is a spring in Box3D, as weak as the part is light: it went through what it was pushed against.
  it.each([[0.05, 0.01], [0.05, 0.1], [0.002, 0.1]])('stop at a wall, with a carriage of %f kg and a pen of %f kg on it, at all that the motor gives', async (carriageKg, massKg) => {
    const now = await play({
      items: [{ id: 'post', body: 'fixed', atM: [-0.05, 0, 0], shapes: [{ box: [0.02, 0.06, 0.1], atM: [0.01, 0.03, 0] }] }, box('carriage', [0.02, 0.02, 0.02], [-0.1, 0.1, 0], { massKg: carriageKg }), box('pen', [0.006, 0.06, 0.006], [-0.1, 0.0405, 0], { massKg })],
      joints: [{ id: 'along', slide: 'carriage', axis: [1, 0, 0], motor: { mostN: 20, speedMS: 0.05 } }, { id: 'nib', slide: 'pen', on: 'carriage', axis: [0, 1, 0], motor: { mostN: 5 } }],
    });
    until(now, 1.5);
    until(now, 2, () => {
      expect(jointOf(now, 'along').motor!.effort).toBeCloseTo(20, 2);
      expect(Math.abs(jointOf(now, 'along').motor!.speed)).toBeLessThan(1e-3);
    });
    // It gives way a little when it hits, and comes back.
    expect(jointOf(now, 'along').highest).toBeLessThan(0.05);
    expect(Math.abs(now.pose('pen').position.x + 0.053)).toBeLessThan(0.0005);
    now.destroy();
  });

  it('carry on a light plate what weighs twenty times as much, and lift it with what that takes', async () => {
    const now = await play({
      items: [box('lift', [0.02, 0.02, 0.02], [-0.06, 0.1, 0]), box('plate', [0.06, 0.006, 0.06], [0, 0.1, 0], { massKg: 0.01 }), box('load', [0.04, 0.04, 0.04], [0, 0.1235, 0], { massKg: 0.2 })],
      joints: [{ id: 'up', slide: 'lift', axis: [0, 1, 0], motor: { mostN: 30, speedMS: 0.05 } }, { id: 'out', slide: 'plate', on: 'lift', axis: [1, 0, 0], motor: { mostN: 2 } }],
    });
    until(now, 0.5);
    until(now, 1.5, () => expect(jointOf(now, 'up').motor!.effort).toBeCloseTo(0.26 * G, 1));
    expect(now.pose('load').position.y - now.pose('plate').position.y).toBeCloseTo(0.023, 3);
    expect(now.pose('load').position.y).toBeCloseTo(0.1 + 1.5 * 0.05 + 0.023, 3);
    now.destroy();
  });

  it('push with a finger that is at its stop as hard as the motor can, and it does not bend back', async () => {
    const now = await play({
      items: [{ id: 'post', body: 'fixed', atM: [0.06, 0, 0], shapes: [{ box: [0.02, 0.06, 0.1], atM: [0.01, 0.03, 0] }] }, box('arm', [0.01, 0.08, 0.01], [0, 0.2, 0], { massKg: 0.03, shapes: [{ box: [0.01, 0.08, 0.01], atM: [0, -0.04, 0] }] }), box('finger', [0.008, 0.08, 0.008], [0, 0.12, 0], { massKg: 0.005, shapes: [{ box: [0.008, 0.08, 0.008], atM: [0, -0.04, 0] }] })],
      joints: [{ id: 'swing', pivot: 'arm', axis: [0, 0, 1], motor: { mostNm: 1, speedDegS: 30 } }, { id: 'bend', pivot: 'finger', on: 'arm', axis: [0, 0, 1], limitsDeg: [0, 1] }],
    });
    until(now, 2);
    until(now, 3, () => {
      expect(jointOf(now, 'swing').motor).toMatchObject({ effort: 1 });
      expect(Math.abs(jointOf(now, 'swing').motor!.speed)).toBeLessThan(0.1);
      expect(jointOf(now, 'bend').end).toBeCloseTo(0, 2);
    });
    expect(jointOf(now, 'swing').end).toBeLessThan(23);
    now.destroy();
  });

  it('swing something heavy far out on a light crank, close over a leaf on a post, without a jolt', async () => {
    // Were its joints held firm all the time, and not only while something is near, what Box3D does not get right would add up.
    const drum = (id: string, atM: number[], radiusM: number, massKg: number) => ({ id, body: 'free', massKg, atM, shapes: [{ cylinder: [radiusM, 0.02] }] });
    const now = await play({
      items: [drum('crank', [0, 2, 0], 0.02, 0.004), box('arm', [0.03, 0.03, 0.03], [0.5, 2, 0], { massKg: 0.006 }), box('weight', [0.05, 0.05, 0.05], [1.4, 2, 0.1], { massKg: 0.16 }), { id: 'post', body: 'fixed', atM: [-1.4, 1.9, -0.1], shapes: [{ box: [0.02, 0.1, 0.02] }] }, box('leaf', [0.02, 0.02, 0.02], [-1.4, 1.96, -0.1], { massKg: 0.001 })],
      joints: [crank({ mostNm: 20, speedDegS: 570 }), { id: 'out', slide: 'arm', on: 'crank', axis: [0, 1, 0], follows: { joint: 'turn', perTurnM: 0.001 } }, { id: 'up', slide: 'weight', on: 'arm', axis: [1, 0, 0], follows: { joint: 'turn', perTurnM: 0.001 } }],
    });
    until(now, 0.5);
    until(now, 3, () => expect(jointOf(now, 'turn').motor!.speed).toBeCloseTo(570, 2));
    expect(now.pose('leaf').position.y).toBeCloseTo(1.96, 4);
    now.destroy();
  });

  it('pass right over the floor without feeling it, as long as they do not touch it', async () => {
    // Few points, so that the curve of the cam turns sharply at each: that is when Box3D was told another speed than it was to have.
    const cam: Cam = [[0, 0], [90, 0.01], [180, 0.02], [270, 0.01]];
    const now = await play({ items: [wheel('crank', [0, 0.2, 0], 0.03, 0.04), box('foot', [0.02, 0.02, 0.02], [0.08, 0.012, 0])], joints: [crank({ mostNm: 0.1, speedDegS: 180 }), { id: 'step', slide: 'foot', axis: [0, 1, 0], follows: { joint: 'turn', cam } }] });
    until(now, 0.5);
    until(now, 4.5, () => expect(Math.abs(jointOf(now, 'turn').motor!.speed - 180)).toBeLessThan(1));
    now.destroy();
  });

  it('keep their speed close over a plate, with a light crank that carries a chain of heavier parts', async () => {
    // Box3D is told that what follows is heavier than it is. What the motor gave to move that was once taken for a push, and grew without end.
    const now = await play({
      items: [
        { id: 'plate', body: 'fixed', atM: [0, -0.02, 0], shapes: [{ box: [0.4, 0.02, 0.4], atM: [0, 0.01, 0] }] },
        { id: 'crank', body: 'free', massKg: 0.007, atM: [0, 0.056, 0], shapes: [{ cylinder: [0.011, 0.015] }] },
        box('lever', [0.037, 0.016, 0.036], [-0.009, 0.05, 0.008], { massKg: 0.02 }),
        box('arm', [0.015, 0.035, 0.034], [-0.002, 0.066, 0.003], { massKg: 0.008 }),
        box('hand', [0.015, 0.073, 0.046], [-0.007, 0.05, 0.016], { massKg: 0.094 }),
      ],
      joints: [
        crank({ mostNm: 3, speedDegS: -600 }),
        { id: 'rock', pivot: 'lever', axis: [0, 1, 0], follows: { joint: 'turn', cam: lift(40, 2) } },
        { id: 'nod', pivot: 'arm', on: 'crank', axis: [0.6, 0, 0.8], follows: { joint: 'rock', ratio: 0.27 } },
        { id: 'wave', pivot: 'hand', on: 'arm', axis: [0, 0, 1], follows: { joint: 'rock', ratio: 0.18 } },
      ],
    });
    until(now, 2, () => expect(Math.abs(jointOf(now, 'turn').motor!.speed + 600)).toBeLessThan(1));
    expect(jointOf(now, 'turn').end).toBeCloseTo(-1200, 1);
    expect(now.report().hits).toEqual([]);
    now.destroy();
  });

  it.each(['its own motor', 'a motor behind another gear'])('squeeze something against two posts with %s, and nothing trembles', async (with_) => {
    const geared = with_ !== 'its own motor';
    const mostNm = geared ? 0.05 : 0.1;
    const now = await play({
      items: [
        { id: 'posts', body: 'fixed', shapes: [-0.0625, -0.0369].map((z) => ({ box: [0.01, 0.033, 0.01], atM: [-0.006, 0.0435, z] })) },
        { id: 'wheel', body: 'free', massKg: 0.13, atM: [0, 0.015, 0], turnDeg: [0, 55, 0], shapes: [{ cylinder: [0.064, 0.01], atM: [0, 0.005, 0] }, { cylinder: [0.0045, 0.018], atM: [0.05, 0.019, 0] }] },
        box('cube', [0.026, 0.026, 0.026], [0.012, 0.038, -0.05], { massKg: 0.03 }),
        ...(geared ? [{ id: 'small', body: 'free', massKg: 0.03, atM: [0.096, 0.015, 0], shapes: [{ cylinder: [0.032, 0.01], atM: [0, 0.005, 0] }] }] : []),
      ],
      joints: geared
        ? [{ id: 'small', pivot: 'small', axis: [0, -1, 0], motor: { mostNm, speedDegS: 120 } }, { id: 'turn', pivot: 'wheel', axis: [0, 1, 0], follows: { joint: 'small', ratio: 0.5 } }]
        : [{ id: 'turn', pivot: 'wheel', axis: [0, 1, 0], motor: { mostNm, speedDegS: 60 } }],
    });
    until(now, 2);
    const [cube, turned] = [now.pose('cube').position, now.jointValue('turn')];
    until(now, 4, () => {
      const { x, y, z } = now.pose('cube').position;
      expect(Math.hypot(x - cube.x, y - cube.y, z - cube.z)).toBeLessThan(2e-5);
      expect(Math.abs(now.jointValue('turn') - turned) / RAD).toBeLessThan(0.01);
    });
    expect(jointOf(now, geared ? 'small' : 'turn').motor).toMatchObject({ effort: mostNm, speed: 0 });
    now.destroy();
  });

  it('run inside something that only stands on the floor, and it stays there', async () => {
    const toy = await play({
      items: [box('base', [0, 0, 0], [0, 0, 0], { massKg: 0.3, shapes: [{ box: [0.12, 0.02, 0.08], atM: [0, 0.01, 0] }, { box: [0.01, 0.1, 0.01], atM: [-0.05, 0.07, 0] }] }), wheel('crank', [0, 0.08, 0.03], 0.02, 0.03), box('bird', [0.02, 0.04, 0.02], [0, 0.15, 0])],
      joints: [{ ...crank({ mostNm: 0.05, speedDegS: 180 }), on: 'base' }, { id: 'fly', slide: 'bird', on: 'base', axis: [0, 1, 0], follows: { joint: 'turn', cam: lift(0.02) } }],
    });
    until(toy, 0.5);
    const from = toy.jointValue('turn') / RAD;
    until(toy, 4, () => expect(Math.abs(toy.pose('base').position.y)).toBeLessThan(5e-5));
    expect(toy.report().items.find(({ id }) => id === 'base')).toMatchObject({ maxTiltDeg: 0, endsOn: 'floor' });
    expect(jointOf(toy, 'turn').end - from).toBeCloseTo(3.5 * 180, 0);
    toy.destroy();
  });
});

describe('whatever is put together', () => {
  /** Where a joint is, out of where its two items are seen and nothing else. */
  const seenAt = (now: ScenePlay, joint: SceneJoint, start: Map<string, ReturnType<ScenePlay['pose']>>): { value: number; apartM: number } => {
    const placed = ({ position, rotation: { x, y, z, w } }: ReturnType<ScenePlay['pose']>) => ({ at: new Vector3().copy(position), turn: new Quaternion(x, y, z, w) });
    const item = 'pivot' in joint ? joint.pivot : joint.slide;
    const [a, b, a0, b0] = [placed(now.pose(joint.on!)), placed(now.pose(item)), placed(start.get(joint.on!)!), placed(start.get(item)!)];
    const axis = new Vector3(...joint.axis).normalize().applyQuaternion(b0.turn).applyQuaternion(a0.turn.clone().invert());
    const from = b0.at.clone().sub(a0.at).applyQuaternion(a0.turn.clone().invert());
    const gone = b.at.clone().sub(a.at).applyQuaternion(a.turn.clone().invert()).sub(from);
    if ('slide' in joint) return { value: gone.dot(axis), apartM: gone.addScaledVector(axis, -gone.dot(axis)).length() };
    const turned = a.turn.clone().invert().multiply(b.turn).multiply(a0.turn.clone().invert().multiply(b0.turn).invert());
    return { value: 2 * Math.atan2(turned.x * axis.x + turned.y * axis.y + turned.z * axis.z, turned.w), apartM: gone.length() };
  };

  /** A mechanism of 6 joints at random: each one hangs on the frame or on another one, up to 250 times as heavy or as light. */
  const atRandom = (seed: number, { apartM, sizeM, mostNm }: { apartM: number; sizeM: [number, number]; mostNm: number }) => {
    let state = seed * 7919;
    const random = () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const between = (low: number, high: number) => low + (high - low) * random();
    /** As often between 1 and 2 as between 10 and 20. */
    const spread = (low: number, high: number) => Math.exp(between(Math.log(low), Math.log(high)));
    const pick = <T,>(all: readonly T[]): T => all[Math.floor(random() * all.length)]!;
    const speedDegS = Math.round(pick([-1, 1]) * spread(20, 720));
    const items: object[] = [{ id: 'frame', body: 'fixed', atM: [0, 9, 0], shapes: [{ box: [0.05, 0.05, 0.05] }] }];
    const joints: SceneJoint[] = [];
    for (let k = 0; k < 6; k++) {
      const id = `part${k}`;
      const size = [spread(...sizeM), spread(...sizeM), spread(...sizeM)];
      items.push({ id, body: 'free', massKg: spread(0.002, 0.5), atM: [k * apartM, 3 + between(-0.05, 0.05), 0], shapes: [{ box: size, atM: [between(0, 0.4) * size[0]!, 0, 0] }] });
      const on = k === 0 || random() < 0.5 ? 'frame' : `part${Math.floor(random() * k)}`;
      const leader = joints[Math.floor(random() * k)];
      const slides = k > 0 && ('slide' in leader! || random() < 0.5);
      const follows: Follows | undefined = !leader ? undefined : 'slide' in leader || (!slides && random() < 0.4) ? { joint: leader.id, ratio: pick([-1, 1]) * spread(0.2, 2) } : { joint: leader.id, cam: lift(slides ? spread(0.002, 0.03) : spread(2, 60), pick([1, 2])) };
      const common = { id: `joint${k}`, on, axis: pick<[number, number, number]>([[1, 0, 0], [0, 1, 0], [0.6, 0, 0.8], [1, 1, 1]]), ...(follows && { follows }) };
      joints.push(slides ? { ...common, slide: id } : { ...common, pivot: id, ...(k === 0 && { motor: { mostNm, speedDegS } }) });
    }
    return { items, joints, speedDegS };
  };

  it('holds together, each follower in its place and the crank at its speed', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { items, joints, speedDegS } = atRandom(seed, { apartM: 0.5, sizeM: [0.005, 0.02], mostNm: 1000 });
      const now = await play({ items, joints });
      const start = new Map([...joints.map((_, k) => `part${k}`), 'frame'].map((id) => [id, now.pose(id)]));
      until(now, 1.5, () => {
        for (const joint of joints) {
          const { value, apartM } = seenAt(now, joint, start);
          expect(apartM).toBeLessThan(2e-6);
          const { follows } = joint;
          const led = follows && now.jointValue(follows.joint);
          const wanted = !follows ? speedDegS * now.nowS() * RAD : follows.cam ? camCurve(follows.cam).at(led! / RAD) * ('pivot' in joint ? RAD : 1) : led! * follows.ratio!;
          // A whole turn more or less looks the same.
          expect('pivot' in joint ? Math.abs(Math.sin((value - wanted) / 2)) : Math.abs(value - wanted)).toBeLessThan(2e-6);
        }
      });
      now.destroy();
    }
  }, 30_000);

  it('does not run away when its parts are in each other, and in the way of each other', async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const { items, joints, speedDegS } = atRandom(seed, { apartM: 0.06, sizeM: [0.01, 0.08], mostNm: 2 });
      const now = await play({ items, joints });
      until(now, 1);
      // 0.3 m from the crank at most, and never ten times as fast as it was told.
      for (const { id, highest, lowest } of now.report().joints!) if (id === 'joint0') expect(highest - lowest).toBeLessThan(10 * Math.abs(speedDegS));
      for (const { endsAtM, massKg } of now.report().items) {
        expect(endsAtM.every(Number.isFinite)).toBe(true);
        expect(Math.hypot(endsAtM[0], endsAtM[1] - 3, endsAtM[2])).toBeLessThan(1 + massKg);
      }
      now.destroy();
    }
  }, 30_000);
});

describe('a play with joints', () => {
  const turning = (more: object = {}) => ({ items: [wheel('crank', [0, 1, 0], 0.03, 0.05)], joints: [{ ...crank({ mostNm: 0.1 }), byHand: true }], ...more });

  it('drives a motor when it is told, for as long as it is told, and then holds', async () => {
    const { joints, expected } = await run(turning({ events: [{ atS: 0.5, drive: 'turn', speedDegS: 90, forS: 1 }, { atS: 2, drive: 'turn', speedDegS: -45, forS: 1 }], durationS: 4, expect: [{ joint: 'turn', measure: 'endDeg', least: 44.9, most: 45.1 }, { joint: 'turn', measure: 'travelDeg', least: 89.9, most: 90.1 }, { joint: 'turn', measure: 'travelDeg', most: 80 }] }));
    expect(expected.map(({ status }) => status)).toEqual(['PASS', 'PASS', 'FAIL']);
    expect(joints).toMatchObject([{ id: 'turn', item: 'crank', unit: 'degrees', motor: { most: 0.1, told: 0, speed: 0 }, source: 'physics' }]);
  });

  it('lets the user turn a crank, feels what is in the way, and says that it was not the scene alone', async () => {
    const now = await play(turning({ items: [box('crank', [0.1, 0.01, 0.01], [0, 1, 0], { shapes: [{ box: [0.1, 0.01, 0.01], atM: [0.05, 0, 0] }] }), { id: 'block', body: 'fixed', atM: [-0.05, 1, 0], shapes: [{ box: [0.05, 0.05, 0.05] }] }], joints: [{ id: 'turn', pivot: 'crank', axis: [0, 1, 0], byHand: true }] }));
    now.hold('turn', 90 * RAD, 0.05);
    until(now, 1);
    expect(now.jointValue('turn') / RAD).toBeCloseTo(90, 1);
    // Half a turn would be through the block.
    now.hold('turn', 180 * RAD, 0.05);
    until(now, 2);
    expect(now.jointValue('turn') / RAD).toBeGreaterThan(120);
    expect(now.jointValue('turn') / RAD).toBeLessThan(155);
    expect(now.busy()).toBe(true);
    now.letGo('turn');
    expect(now.report().byHand).toEqual(['turn']);
    now.destroy();
  });

  it('is the same again each time, and only a scene with joints has its steps cut', async () => {
    const b3 = await loadBox3D();
    const step = vi.spyOn(b3.World.prototype, 'step');
    const scene = turning({ joints: [crank({ mostNm: 0.1, speedDegS: 100 })], durationS: 0.5 });
    const first = await run(scene);
    expect(step.mock.calls[0]).toEqual([1 / 60 / JOINTED.parts, JOINTED.subSteps]);
    expect(await run(scene)).toEqual(first);
    step.mockClear();
    await run({ items: [wheel('crank', [0, 1, 0], 0.03, 0.05)], durationS: 0.5 });
    expect(step.mock.calls).toEqual(Array(30).fill([1 / 60, 8]));
    step.mockRestore();
  });

  it('carries a mechanism along with what holds it, and lets it fall as one', async () => {
    const now = await play({
      items: [{ id: 'base', body: 'held', massKg: 0.3, atM: [0, 1, 0], shapes: [{ box: [0.1, 0.02, 0.1] }] }, wheel('crank', [0, 1.05, 0.03], 0.02, 0.03), box('bird', [0.02, 0.04, 0.02], [0, 1.1, 0], { massKg: 0.06 })],
      events: [{ atS: 0.2, move: 'base', toM: [0.4, 1.3, 0], turnDeg: [0, 90, 0], forS: 1 }, { atS: 1.5, drop: 'base' }],
      joints: [{ ...crank({ mostNm: 0.5, speedDegS: 360 }), on: 'base' }, { id: 'fly', slide: 'bird', on: 'base', axis: [0, 1, 0], follows: { joint: 'turn', cam: lift(0.02) } }],
    });
    until(now, 1.5);
    const fly = now.jointValue('fly');
    expect(now.pose('bird').position.y).toBeCloseTo(1.4 + fly, 5);
    expect(now.pose('bird').position.x).toBeCloseTo(0.4, 5);
    const middle = () => 0.3 * now.pose('base').position.y + 0.03 * now.pose('crank').position.y + 0.06 * now.pose('bird').position.y;
    const from = middle();
    until(now, 1.8);
    expect((from - middle()) / 0.39).toBeCloseTo((G * 0.3 ** 2) / 2, 1);
    expect(jointOf(now, 'turn').end).toBeCloseTo(360 * 1.8, 0);
    now.destroy();
  });
});

describe('a trace', () => {
  const pen = (trace: object, joints: object[], more: object = {}) => ({
    items: [{ id: 'paper', body: 'fixed', shapes: [{ box: [0.4, 0.01, 0.4], atM: [0, 0.005, 0] }] }, box('carriage', [0.02, 0.02, 0.02], [-0.1, 0.1, 0]), box('pen', [0.004, 0.06, 0.004], [-0.1, 0.0401, 0], { massKg: 0.01 })],
    joints: [{ id: 'along', slide: 'carriage', axis: [1, 0, 0], motor: { mostN: 5, speedMS: 0.1 } }, ...joints], traces: [{ id: 'line', by: 'pen', atM: [0, -0.03, 0], on: 'paper', ...trace }], ...more,
  });
  const stays = [{ id: 'nib', slide: 'pen', on: 'carriage', axis: [0, 1, 0], motor: { mostN: 5 } }];

  it('is as long as the way of its point, and as far off as it is from what was wanted', async () => {
    const { traces, expected } = await run(pen({ wanted: [[[-0.1, 0.01, 0], [0.1, 0.01, 0]]] }, stays, { durationS: 2, expect: [{ trace: 'line', measure: 'lengthM', least: 0.199, most: 0.201 }, { trace: 'line', measure: 'offM', most: 0.0005 }] }));
    expect(expected.map(({ status }) => status)).toEqual(['PASS', 'PASS']);
    expect(traces).toMatchObject([{ id: 'line', lines: 1, full: false, source: 'physics' }]);
    const aside = await run(pen({ wanted: [[[-0.1, 0.01, 0.02], [0.1, 0.01, 0.02]]] }, stays, { durationS: 2 }));
    expect(aside.traces![0]!.offM).toBeCloseTo(0.02, 4);
  });

  it('is where its point is seen, also while the pen gives way to what it pushes', async () => {
    const scene = pen({}, stays);
    scene.joints[0] = { ...scene.joints[0]!, motor: { mostN: 20, speedMS: 0.1 } } as (typeof scene.joints)[0];
    (scene.items as object[]).push(box('crate', [0.04, 0.04, 0.04], [-0.06, 0.031, 0], { massKg: 1, friction: 0.5 }));
    const now = await play(scene);
    let seen = 0;
    until(now, 1, () => {
      const { position, rotation: { x, y, z, w } } = now.pose('pen');
      const tip = new Vector3(0, -0.03, 0).applyQuaternion(new Quaternion(x, y, z, w)).add(new Vector3(position.x, position.y, position.z));
      const last = now.ink('line').at(-1);
      // Points are only kept so often: at most one step behind, and never aside.
      if (last && Math.abs(last.at.x - tip.x) < 1e-9) seen++;
      if (last) expect(Math.abs(last.at.z - tip.z)).toBeLessThan(1e-6);
    });
    expect(seen).toBeGreaterThan(5);
    expect(now.pose('crate').position.x).toBeGreaterThan(0.01);
    now.destroy();
  });

  it('is only where the point touches, and never longer than it may be', async () => {
    // The pen goes up and down twice a turn, and the crank turns once.
    const lifted = pen({}, [{ ...crank({ mostNm: 1, speedDegS: 180 }) }, { id: 'nib', slide: 'pen', on: 'carriage', axis: [0, 1, 0], follows: { joint: 'turn', cam: [[0, 0], [90, 0], [100, 0.01], [170, 0.01], [180, 0], [270, 0], [280, 0.01], [350, 0.01]] } }], { durationS: 2 });
    (lifted.items as object[]).push(wheel('crank', [0, 0.3, 0], 0.03, 0.05));
    const { traces: [dashes] } = (await run(lifted)) as Required<Awaited<ReturnType<typeof run>>>;
    expect(dashes!.lines).toBeGreaterThanOrEqual(2);
    expect(dashes!.lengthM).toBeGreaterThan(0.1);
    expect(dashes!.lengthM).toBeLessThan(0.115);

    const now = await play(pen({ mostM: 0.05 }, stays));
    until(now, 2);
    expect(now.report().traces).toMatchObject([{ full: true }]);
    expect(now.report().traces![0]!.lengthM).toBeCloseTo(0.05, 2);
    expect(now.ink('line')[0]).toMatchObject({ starts: true });
    now.destroy();
    // Again from the start, and nothing is left of it.
    const again = await play(pen({ mostM: 0.05 }, stays));
    expect(again.ink('line')).toHaveLength(0);
    again.destroy();
  });
});
