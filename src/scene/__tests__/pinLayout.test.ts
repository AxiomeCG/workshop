import { describe, expect, it } from 'vitest';
import { layoutPins, type Box, type PinBox } from '../pinLayout';

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const area = { x: 0, y: 0, width: 860, height: 744 };
const pin = (x: number, y: number, prefer: PinBox['prefer'] = 'up', width = 150, height = 28): PinBox => ({ x, y, width, height, prefer });

describe('layoutPins', () => {
  it('puts a pill on the side it prefers, clear of its anchor', () => {
    const [up, left, down] = [pin(400, 300, 'up'), pin(200, 300, 'left'), pin(400, 500, 'down')].map(
      (one) => layoutPins([one], area)[0]!,
    );
    expect(up!.y + 28).toBeLessThan(300);
    expect(up!.x + 75).toBe(400);
    expect(left!.x + 150).toBeLessThan(200);
    expect(down!.y).toBeGreaterThan(500);
  });

  it('moves a pill away from the edges, the other pills and what is over the view', () => {
    const [box] = layoutPins([pin(20, 10)], area);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    const dock = { x: 200, y: 660, width: 460, height: 60 };
    expect(overlap(layoutPins([pin(400, 650, 'down')], area, [dock])[0]!, dock)).toBe(false);
  });

  it.each([
    ['desktop', area, 150, 28],
    ['phone', { x: 0, y: 56, width: 390, height: 250 }, 132, 44],
  ])('never lets two pills overlap, wherever the camera puts the anchors (%s)', (_, view, width, height) => {
    // A small generator with a fixed seed: the same anchors in each run.
    let seed = 7;
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 2000; run++) {
      const near = [random() * view.width, view.y + random() * view.height] as const;
      const anchors = (['left', 'down', 'up'] as const).map((prefer) =>
        pin(near[0] + (random() - 0.5) * 120, near[1] + (random() - 0.5) * 120, prefer, width, height),
      );
      const boxes = layoutPins(anchors, view);
      boxes.forEach((a, i) => {
        for (const b of boxes.slice(i + 1)) expect(overlap(a, b)).toBe(false);
        expect(a.x >= view.x && a.y >= view.y).toBe(true);
        expect(a.x + a.width <= view.x + view.width && a.y + a.height <= view.y + view.height).toBe(true);
      });
    }
  });
});
