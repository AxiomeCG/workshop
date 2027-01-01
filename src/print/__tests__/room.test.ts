// @vitest-environment node
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { awayFrom, mostRoom, type Room, type Stop } from '../room';

const stop = (x: number, y: number, z: number, mm: number): Stop => ({ way: new Vector3(x, y, z).normalize(), mm });
const held = (...stops: Stop[]): Room => {
  const room = mostRoom(stops);
  if (typeof room === 'string') throw new Error(room);
  // Where it says that there is as much on each side, there is.
  for (const { way, mm } of stops) expect(mm - way.dot(room.by)).toBeGreaterThan(room.mm - 1e-3);
  expect(room.held.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1, 4);
  return room;
};
/** As many sides around as one likes, each `mm` away from a thing that stands `aside` from the middle. */
const around = (sides: number, mm: number, aside = new Vector3()): Stop[] =>
  Array.from({ length: sides }, (_, i) => {
    const way = new Vector3(Math.cos((i / sides) * 2 * Math.PI), Math.sin((i / sides) * 2 * Math.PI), 0);
    return { way, mm: mm - way.dot(aside) };
  });

describe('the most room between what stops a thing', () => {
  it('is half of what it can move between two sides, and it goes no farther than it has to', () => {
    const room = held(stop(1, 0, 0, 0.4), stop(-1, 0, 0, 0));
    expect(room.mm).toBeCloseTo(0.2, 4);
    expect(room.by.distanceTo(new Vector3(0.2, 0, 0))).toBeLessThan(0.015);
    expect(room.held.map(({ stop: i }) => i).sort()).toEqual([0, 1]);
    // Once it is there, both count as much.
    for (const { share } of held(stop(1, 0, 0, 0.2), stop(-1, 0, 0, 0.2)).held) expect(Math.abs(share - 0.5)).toBeLessThan(0.06);
  });

  it('is that of the tightest way, and says which one it is', () => {
    const room = held(stop(1, 0, 0, 0.2), stop(-1, 0, 0, 0.2), stop(0, 1, 0, 0.05), stop(0, -1, 0, 0.07), stop(0, 0, 1, 2));
    expect(room.mm).toBeCloseTo(0.06, 4);
    expect(room.held.map(({ stop: i }) => i).sort()).toEqual([2, 3]);
  });

  it('is what was drawn on each side, for any number of sides, and wherever the thing stands', () => {
    for (const sides of [3, 4, 5, 7, 64]) for (const aside of [new Vector3(), new Vector3(0.1, -0.05, 0)]) expect(held(...around(sides, 0.14, aside)).mm).toBeCloseTo(0.14, 4);
  });

  it('may be less than nothing', () => {
    expect(held(stop(1, 0, 0, -0.03), stop(-1, 0, 0, -0.03)).mm).toBeCloseTo(-0.03, 4);
  });

  it('has to leave the floor for it, and does', () => {
    // It lies on its floor, and is not in the middle between its sides.
    const room = held(stop(1, 0, 0, 0.3), stop(-1, 0, 0, 0.1), stop(0, -1, 0, 0));
    expect(room.mm).toBeCloseTo(0.2, 4);
    expect(room.by.distanceTo(new Vector3(0.1, 0.2, 0))).toBeLessThan(0.01);
  });

  it('is none in a hole that gets wider, however little: it can be taken out, and has more room the farther it goes', () => {
    const mouth = (degrees: number) => around(4, 0.2, new Vector3(0.1, 0, 0)).map(({ way, mm }) => ({ way: way.clone().setZ(-Math.tan((degrees * Math.PI) / 180)).normalize(), mm }));
    for (const degrees of [0.2, 3, 20]) expect(mostRoom(mouth(degrees))).toBe('free');
    // Less than that is how a mesh is rounded: it stays where it is.
    for (const degrees of [0, 0.01, 0.1]) {
      const room = held(...mouth(degrees));
      expect(Math.abs(room.mm - 0.2)).toBeLessThan(0.002);
      expect(Math.hypot(room.by.x + 0.1, room.by.y)).toBeLessThan(0.002);
    }
  });

  it('is none where nothing holds it: it can just go away', () => {
    expect(mostRoom([])).toBe('free');
    expect(mostRoom([stop(1, 0, 0, 0.2)])).toBe('free');
    expect(mostRoom([stop(1, 0.2, 0, 0.2), stop(1, -0.2, 0, 0.1), stop(0.4, 0, 1, 0), stop(0.4, 0, -1, 0)])).toBe('free');
  });

  it('is the same once all of it is turned, and with thousands of stops that go nearly the same way', () => {
    let seed = 11;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const stops = Array.from({ length: 4000 }, (_, i) => {
      const { way, mm } = around(6, 0.2, new Vector3(0.05, 0.08, 0))[i % 6]!;
      return { way: way.clone().add(new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).multiplyScalar(2e-4)).normalize(), mm: mm + random() * 0.5 * (i % 7) + random() * 1e-5 };
    });
    expect(held(...stops).mm).toBeCloseTo(0.2, 3);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(1, 2, 3).normalize(), 0.9);
    expect(held(...stops.map(({ way, mm }) => ({ way: way.clone().applyQuaternion(turn), mm }))).mm).toBeCloseTo(0.2, 3);
  });

  it('agrees with trying every place', () => {
    let seed = 5;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let round = 0; round < 12; round++) {
      // In the plane, so that every place can be tried.
      const stops = Array.from({ length: 7 }, (_, i) => stop(Math.cos(i * 0.9 + random()), Math.sin(i * 0.9 + random()), 0, 0.05 + random() * 0.4));
      let best = -Infinity;
      // Each millimeter that it is moved has to be worth a five hundredth of one.
      const worth = (x: number, y: number) => Math.min(...stops.map(({ way, mm }) => mm - way.x * x - way.y * y)) - 0.002 * Math.hypot(x, y);
      for (let x = -0.6; x <= 0.6; x += 0.005) for (let y = -0.6; y <= 0.6; y += 0.005) best = Math.max(best, worth(x, y));
      const { by } = held(...stops);
      expect(worth(by.x, by.y)).toBeGreaterThan(best - 1e-4);
      expect(Math.abs(by.z)).toBeLessThan(0.01);
    }
  });
});

describe('the way that takes a thing away from all of its sides at once', () => {
  const turns = [new Quaternion(), new Quaternion().setFromAxisAngle(new Vector3(0.4, -0.3, 0.9).normalize(), 1.1), new Quaternion().setFromAxisAngle(new Vector3(-0.7, 0.2, 0.1).normalize(), 2.7)];
  /** They lean by so much, all around, and the thing goes up from there. */
  const funnel = (leanDeg: number, sides: number): Stop[] => {
    const lean = (leanDeg * Math.PI) / 180;
    return Array.from({ length: sides }, (_, i) => (2 * Math.PI * i) / sides).map((angle) => stop(Math.cos(angle) * Math.cos(lean), -Math.sin(lean), Math.sin(angle) * Math.cos(lean), 0.2));
  };

  it('is the middle of them, and gains as much as they lean', () => {
    for (const turn of turns) {
      for (const [leanDeg, sides] of [[8, 2], [15, 3], [29, 4], [40, 7], [70, 64]] as const) {
        const { way, gain } = awayFrom([...funnel(leanDeg, sides), stop(0, -1, 0, 1), stop(0.1, -0.9, 0.2, 0)].map((one) => ({ ...one, way: one.way.clone().applyQuaternion(turn) })));
        expect(gain).toBeCloseTo(Math.sin((leanDeg * Math.PI) / 180), 6);
        expect(way.angleTo(new Vector3(0, 1, 0).applyQuaternion(turn))).toBeLessThan(1e-4);
      }
    }
    expect(awayFrom([stop(1, 0, 0, 0.2)])).toEqual({ way: expect.objectContaining({ x: -1 }), gain: 1 });
  });

  it('can be left out: then the thing is only moved across it', () => {
    const aside = new Vector3(0.12, 0, -0.05);
    const own = funnel(20, 8).map(({ way, mm }) => ({ way, mm: mm - way.dot(aside) }));
    expect(mostRoom(own)).toBe('free');
    const room = mostRoom([...own, stop(0, -1, 0, 0.6)], new Vector3(0, 1, 0)) as Room;
    expect(room.mm).toBeCloseTo(0.2, 4);
    expect(room.by.distanceTo(aside.clone().negate())).toBeLessThan(1e-3);
    // Nothing else keeps it from going down into what it stands on.
    for (const far of [0.05, 0.12, 0.3, 0.9]) {
      for (const turn of turns) {
        const up = new Vector3(0, 1, 0).applyQuaternion(turn);
        const moved = mostRoom(funnel(20, 8).map(({ way, mm }) => ({ way: way.clone().applyQuaternion(turn), mm: mm - way.x * far })), up) as Room;
        expect(moved.by.length()).toBeGreaterThan(far * 0.9);
        expect(Math.abs(moved.by.dot(up))).toBeLessThan(1e-6);
      }
    }
  });
});
