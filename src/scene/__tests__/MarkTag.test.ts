import { describe, expect, it } from 'vitest';
import { roomFor } from '../MarkTag';

describe('the name of a place on a part', () => {
  const phone = { width: 390, height: 298 };
  const label: [number, number] = [160, 24];
  /** From its left to its right edge, in the view. */
  const spans = (x: number, y = 100) => {
    const { asidePx } = roomFor([x, y], label, phone);
    return [x - 80 + asidePx, x + 80 + asidePx];
  };

  it('is in the middle under its point while there is room', () => {
    for (const x of [88, 195, 302]) expect(roomFor([x, 100], label, phone)).toEqual({ asidePx: 0, over: false });
  });

  it('goes aside by what is missing at the edge', () => {
    expect(spans(350)).toEqual([222, 382]);
    expect(spans(30)).toEqual([8, 168]);
  });

  it('stays at the end of its line, also when the point is at the very edge', () => {
    for (const x of [1, 389]) {
      const [from, to] = spans(x) as [number, number];
      expect(x).toBeGreaterThanOrEqual(from);
      expect(x).toBeLessThanOrEqual(to);
    }
  });

  it('goes over its point near the bottom', () => {
    expect(roomFor([195, 240], label, phone).over).toBe(false);
    expect(roomFor([195, 250], label, phone).over).toBe(true);
  });

  it('leaves with a point that is out of the view', () => {
    expect(roomFor([-5, 100], label, phone)).toEqual({ asidePx: 0, over: false });
    expect(roomFor([500, 100], label, phone)).toEqual({ asidePx: 0, over: false });
  });
});
