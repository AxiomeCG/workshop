/** Where the pills of the pins go on screen: near their anchor, on the view, and never on each other. */

export type Box = { x: number; y: number; width: number; height: number };
export type PinBox = {
  /** The anchor, in pixels. */
  x: number;
  y: number;
  /** Size of the pill. */
  width: number;
  height: number;
  prefer: 'up' | 'left' | 'down';
};

/** From the anchor to the pill, in pixels: the nearest that is free wins. */
const REACHES = [18, 42, 66, 90];
/** Room between two pills. */
const GAP = 4;
/** Step of the search when no usual place is free. */
const SCAN = 6;
const DOT = 6;

const overlaps = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;

const SIDES: Record<PinBox['prefer'], [number, number][]> = {
  up: [[0, -1], [-1, -1], [1, -1], [-1, 0], [1, 0], [0, 1]],
  left: [[-1, 0], [-1, -1], [-1, 1], [0, -1], [0, 1], [1, 0]],
  down: [[0, 1], [1, 1], [-1, 1], [1, 0], [-1, 0], [0, -1]],
};

/** The boxes of the pills, in the order of the pins. `obstacles` are things already on the view, such as the dock. */
export function layoutPins(pins: PinBox[], area: Box, obstacles: Box[] = []): Box[] {
  const placed: Box[] = [];
  const dots = pins.map(({ x, y }): Box => ({ x: x - DOT, y: y - DOT, width: 2 * DOT, height: 2 * DOT }));
  const inside = (value: number, start: number, length: number, size: number) =>
    Math.min(Math.max(value, start), start + length - size);

  pins.forEach(({ x, y, width, height, prefer }, index) => {
    const box = (left: number, top: number): Box => ({
      x: inside(left, area.x, area.width, width),
      y: inside(top, area.y, area.height, height),
      width,
      height,
    });
    const usual = REACHES.flatMap((reach) =>
      SIDES[prefer].map(([dx, dy]) => box(x - width / 2 + dx * (width / 2 + reach), y - height / 2 + dy * (height / 2 + reach))),
    );
    const free = (blocks: Box[]) => (candidate: Box) => !blocks.some((block) => overlaps(candidate, block, GAP));
    const others = [...placed, ...obstacles];
    const found = usual.find(free([...others, ...dots])) ?? usual.find(free(others)) ?? nearest(free(others)) ?? nearest(free(placed));
    placed[index] = found ?? usual[0]!;

    function nearest(isFree: (candidate: Box) => boolean): Box | undefined {
      let best: Box | undefined;
      let distance = Infinity;
      for (let top = area.y; top <= area.y + area.height - height; top += SCAN) {
        for (let left = area.x; left <= area.x + area.width - width; left += SCAN) {
          const away = Math.hypot(left + width / 2 - x, top + height / 2 - y);
          if (away < distance && isFree({ x: left, y: top, width, height })) {
            best = { x: left, y: top, width, height };
            distance = away;
          }
        }
      }
      return best;
    }
  });
  return placed;
}
