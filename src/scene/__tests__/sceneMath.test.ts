import { BoxGeometry, Color, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { heatGeometry } from '../heatGeometry';
import { builtInAssembly } from '../../model/loadAssembly';
import { explodedBounds, firstVisiblePart, sectionPlane } from '../section';

const [topZone] = fallbackNightstand.manifest.loadZones;

describe('heatGeometry', () => {
  // A CAD panel: 12 triangles, no vertex between its corners.
  const heated = heatGeometry(new BoxGeometry(0.42, 0.018, 0.36).translate(0, 0.511, 0), topZone!);
  const position = heated.getAttribute('position');
  const color = heated.getAttribute('color');
  const colorsNear = (x: number) => {
    const found = [];
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(position.getX(i) - x) < 0.004) found.push(new Color().fromBufferAttribute(color, i).getHexString());
    }
    return found;
  };

  it('is red at midspan and green on both supports', () => {
    expect(colorsNear(0).length).toBeGreaterThan(0);
    for (const hex of colorsNear(0)) expect(new Color(`#${hex}`).r).toBeGreaterThan(0.8);
    for (const end of [-0.21, 0.21]) {
      expect(new Set(colorsNear(end))).toEqual(new Set(['22c55e']));
    }
  });

  it('has vertices in between, so that the gradient shows on a flat panel', () => {
    const xs = new Set(Array.from({ length: position.count }, (_, i) => position.getX(i).toFixed(3)));
    expect(xs.size).toBeGreaterThan(12);
  });

  it('keeps the panel where it is', () => {
    heated.computeBoundingBox();
    expect(heated.boundingBox!.max.x).toBeCloseTo(0.21);
    expect(heated.boundingBox!.max.y).toBeCloseTo(0.52);
  });
});

describe('sectionPlane', () => {
  const bounds = { min: new Vector3(-0.2, 0, -0.1), max: new Vector3(0.2, 0.5, 0.1) };

  it('keeps what is below the slider position on the axis', () => {
    const plane = sectionPlane('Y', 50, bounds)!;
    expect(plane.distanceToPoint(new Vector3(0, 0.1, 0))).toBeGreaterThan(0);
    expect(plane.distanceToPoint(new Vector3(0, 0.4, 0))).toBeLessThan(0);
    expect(plane.distanceToPoint(new Vector3(0.1, 0.25, 0.1))).toBeCloseTo(0);
  });

  it('keeps everything at 100 %, and is off when there is no axis', () => {
    expect(sectionPlane('X', 100, bounds)!.distanceToPoint(new Vector3(0.2, 0, 0))).toBeGreaterThan(0);
    expect(sectionPlane('Off', 50, bounds)).toBeNull();
  });
});

describe('explodedBounds', () => {
  it('grows with the exploded view and stays on the floor', () => {
    const assembly = builtInAssembly();
    const closed = explodedBounds(assembly, 0);
    const open = explodedBounds(assembly, 100);
    expect(closed.max.y).toBeCloseTo(0.52);
    // The top goes up 170 mm; the legs go down 130 mm, which raises everything by as much.
    expect(open.max.y).toBeCloseTo(0.82);
    expect(open.min.y).toBeCloseTo(0);
    expect(open.max.z).toBeGreaterThan(closed.max.z + 0.3);
  });
});

describe('firstVisiblePart', () => {
  const hits = [
    { partId: 'top-panel', point: new Vector3(0, 0.45, 0) },
    { partId: 'mid-shelf', point: new Vector3(0, 0.2, 0) },
  ];
  const bounds = { min: new Vector3(-0.2, 0, -0.1), max: new Vector3(0.2, 0.5, 0.1) };

  it('picks the nearest part, and looks through what the section removed', () => {
    expect(firstVisiblePart(hits, null)).toBe('top-panel');
    expect(firstVisiblePart(hits, sectionPlane('Y', 50, bounds))).toBe('mid-shelf');
    expect(firstVisiblePart([], null)).toBeNull();
  });
});
