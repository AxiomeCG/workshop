import { afterEach, describe, expect, it, vi } from 'vitest';
import { laserBox } from '../../demos/laserBox';
import type { LaserPartLayout, LaserSpec, Manifest } from '../assemblySchema';
import { ENGRAVE_SHARE, headAt, laserReadout, panelLoops, toolPath, type Loop } from '../laserCutting';
import { downloadLaserSvg, laserSvg } from '../laserSvg';

const { manifest } = laserBox;
const spec = manifest.laserSpec!;

const read = (svg: string) => {
  const page = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(page.querySelector('parsererror')).toBeNull();
  return page.documentElement;
};
const layer = (root: Element, id: string) => root.querySelector(`g[id="${id}"]`)!;
/** The points of a path that only has M, L, H, V and Z. */
function pointsOf(d: string): [number, number][] {
  const points: [number, number][] = [];
  let [x, y] = [0, 0];
  for (const [, command, rest] of d.matchAll(/([MLHVZ])([^MLHVZ]*)/g)) {
    const numbers = rest!.trim().split(/[\s,]+/).filter(Boolean).map(Number);
    if (command === 'Z') continue;
    if (command === 'H') x = numbers[0]!;
    else if (command === 'V') y = numbers[0]!;
    else [x, y] = numbers as [number, number];
    points.push([x, y]);
  }
  return points;
}
const area = (loop: Loop) => Math.abs(loop.reduce((sum, [x, y], i) => sum + x * loop[(i + 1) % loop.length]![1] - loop[(i + 1) % loop.length]![0] * y, 0)) / 2;

describe('the outline of a panel', () => {
  const panel = (more: Partial<LaserPartLayout>): LaserPartLayout => ({ partId: 'p', xMm: 0, yMm: 0, wMm: 100, hMm: 60, ...more });

  it('is a rectangle without finger joints', () => {
    expect(panelLoops(panel({}))).toEqual([[[0, 0], [100, 0], [100, 60], [0, 60]]]);
  });

  it('has as many tabs as it says, of the same width, and of the depth of the joint', () => {
    const [loop, ...holes] = panelLoops(panel({ fingerJoints: [{ edge: 'top', count: 3, depthMm: 3 }] }));
    expect(holes).toEqual([]);
    // Tab, gap, tab, gap, tab: five times 20 mm.
    expect(area(loop!)).toBeCloseTo(100 * 60 - 2 * 20 * 3, 9);
    expect(loop!.filter(([, y]) => y === 0)).toHaveLength(6);
    expect(loop!.filter(([, y]) => y === 3)).toHaveLength(4);
  });

  it('starts with a gap on the panel that goes into it, so that both fill the edge exactly', () => {
    const strip = (start: 'tab' | 'gap', count: number) => {
      const [loop] = panelLoops(panel({ fingerJoints: [{ edge: 'top', count, depthMm: 3, start, insetMm: 3 }] }));
      return 100 * 60 - area(loop!);
    };
    // What one leaves out is what the other fills in.
    expect(strip('tab', 3) + strip('gap', 2)).toBeCloseTo(100 * 3, 9);
  });

  it('has a notch where a cutout meets an edge, and a hole where it does not', () => {
    const loops = panelLoops(panel({ cutouts: [{ xMm: 40, yMm: 50, wMm: 20, hMm: 10 }, { xMm: 10, yMm: 10, wMm: 5, hMm: 5 }] }));
    expect(loops).toHaveLength(2);
    expect(area(loops[0]!)).toBeCloseTo(6000 - 200, 9);
    expect(area(loops[1]!)).toBeCloseTo(25, 9);
  });
});

describe('the SVG for the laser', () => {
  const root = read(laserSvg(manifest));

  it('is in millimeters, as large as the bed', () => {
    expect(['width', 'height', 'viewBox'].map((name) => root.getAttribute(name))).toEqual(['498mm', '319mm', '0 0 498 319']);
    expect(root.namespaceURI).toBe('http://www.w3.org/2000/svg');
  });

  it('has the three layers in the colors LightBurn and xTool read, what is engraved before what is cut', () => {
    expect([...root.querySelectorAll('g')].map((group) => group.id)).toEqual(['engrave-raster', 'engrave-score', 'cut']);
    expect(layer(root, 'engrave-raster').getAttribute('fill')).toBe('#000000');
    for (const [id, color] of [['engrave-score', '#0000FF'], ['cut', '#FF0000']] as const) {
      const group = layer(root, id);
      expect([group.getAttribute('stroke'), group.getAttribute('stroke-width'), group.getAttribute('fill')]).toEqual([color, '0.1', 'none']);
    }
    for (const id of ['engrave-raster', 'engrave-score', 'cut']) expect(layer(root, id).querySelectorAll('path').length).toBeGreaterThan(0);
    // A font that is not on the computer of the laser would be another engraving.
    expect(root.querySelector('text')).toBeNull();
  });

  it('cuts every panel once, with its finger joints, at its place on the bed', () => {
    const paths = [...layer(root, 'cut').querySelectorAll('path')];
    expect(paths.map((path) => path.getAttribute('data-part'))).toEqual(spec.paths.map(({ partId }) => partId));
    paths.forEach((path, i) => {
      const { xMm, yMm } = spec.paths[i]!;
      const wanted = panelLoops(spec.paths[i]!).flat().map(([x, y]) => [x + xMm, y + yMm]);
      const drawn = pointsOf(path.getAttribute('d')!);
      expect(drawn).toHaveLength(wanted.length);
      drawn.forEach(([x, y], k) => expect(Math.hypot(x - wanted[k]![0]!, y - wanted[k]![1]!)).toBeLessThan(0.001));
    });
  });

  it('keeps all of it on the bed, and no panel over another', () => {
    const boxes = [...layer(root, 'cut').querySelectorAll('path')].map((path) => {
      const points = pointsOf(path.getAttribute('d')!);
      const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
      return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    });
    for (const path of root.querySelectorAll('path')) {
      for (const [x, y] of pointsOf(path.getAttribute('d')!)) {
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(498);
        expect(y).toBeLessThanOrEqual(319);
      }
    }
    boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
      // Room for the kerf as well.
      const apart = Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
      expect(apart).toBeGreaterThan(spec.kerfMm);
    }));
  });

  it('engraves inside of the lid only', () => {
    const lid = spec.paths.find(({ partId }) => partId === 'lid')!;
    for (const id of ['engrave-raster', 'engrave-score']) {
      for (const [x, y] of [...layer(root, id).querySelectorAll('path')].flatMap((path) => pointsOf(path.getAttribute('d')!))) {
        expect(x).toBeGreaterThan(lid.xMm);
        expect(x).toBeLessThan(lid.xMm + lid.wMm);
        expect(y).toBeGreaterThan(lid.yMm);
        expect(y).toBeLessThan(lid.yMm + lid.hMm);
      }
    }
  });

  it('writes what comes from the manifest as text, never as markup', () => {
    const evil = '"><script>alert(1)</script><g onload=\'x\' a="&amp;\u0000\u001b]]>';
    const bad = structuredClone(manifest) as Manifest;
    bad.name = evil;
    bad.laserSpec!.material = evil;
    bad.laserSpec!.paths[0]!.partId = evil;
    bad.laserSpec!.paths[0]!.engravings = [{ kind: 'text', label: evil, linesMm: [[[1, 1], [5, 5]]] }];
    const svg = laserSvg(bad);
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
    const page = read(svg);
    expect(page.querySelectorAll('script, [onload]')).toHaveLength(0);
    expect(page.querySelectorAll('g')).toHaveLength(3);
    // It is still there, to be read.
    expect(layer(page, 'cut').querySelector('path')!.getAttribute('data-part')).toContain('<script>alert(1)</script>');
  });

  it('refuses a number that is none', () => {
    const bad = structuredClone(manifest) as Manifest;
    bad.laserSpec!.paths[0]!.xMm = '0"/><script/>' as unknown as number;
    expect(() => laserSvg(bad)).toThrow(/number/);
  });
});

describe('the file', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('is an .svg with the name of the model', async () => {
    const files: Blob[] = [];
    let name = '';
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: (file: Blob) => (files.push(file), 'blob:svg'), revokeObjectURL() {} }));
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      name = this.download;
    });
    downloadLaserSvg(manifest);
    expect(name).toBe('laser-hinged-box-laser.svg');
    expect(files[0]!.type).toBe('image/svg+xml');
    expect(files[0]!.size).toBe(new Blob([laserSvg(manifest)]).size);
  });
});

describe('the way of the head', () => {
  const path = toolPath(spec);
  const cutMm = spec.paths.reduce((sum, layout) => sum + panelLoops(layout).reduce((all, loop) => all + loop.reduce((length, [x, y], i) => {
    const [u, v] = loop[(i + 1) % loop.length]!;
    return length + Math.hypot(u - x, v - y);
  }, 0), 0), 0);

  it('engraves until 45 %, then cuts every contour from end to end', () => {
    expect(ENGRAVE_SHARE).toBe(0.45);
    expect(headAt(path, 0)).toMatchObject({ doing: 'engrave', engraved: 0, cut: 0 });
    expect(headAt(path, 0.44)).toMatchObject({ doing: 'engrave', cut: 0 });
    expect(headAt(path, 0.46)).toMatchObject({ doing: 'cut', engraved: path.engrave.length });
    expect(headAt(path, 1)).toMatchObject({ doing: 'done', engraved: path.engrave.length, cut: path.cut.length, beam: false });
    const drawn = path.cut.reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
    expect(drawn).toBeCloseTo(cutMm, 6);
  });

  it('never goes back, and burns on the stroke it is at', () => {
    let before = { engraved: 0, cut: 0 };
    let burning = 0;
    for (let i = 0; i <= 200; i++) {
      const head = headAt(path, i / 200);
      expect(head.engraved).toBeGreaterThanOrEqual(before.engraved);
      expect(head.cut).toBeGreaterThanOrEqual(before.cut);
      before = head;
      if (!head.beam) continue;
      burning++;
      const { from, to } = (head.doing === 'engrave' ? path.engrave[head.engraved] : path.cut[head.cut])!;
      const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
      expect(Math.hypot(head.x - from[0], head.y - from[1]) + Math.hypot(head.x - to[0], head.y - to[1])).toBeCloseTo(length, 6);
    }
    expect(burning).toBeGreaterThan(120);
  });

  it('is read in the bar as what it does, how far it is and what it costs', () => {
    expect(laserReadout(0.2, spec)).toBe(`Engraving 20 % · ${spec.powerEngravePct} % at ${spec.speedEngraveMmS} mm/s · ${spec.estMinutes} min`);
    expect(laserReadout(0.7, spec)).toBe(`Cutting 70 % · ${spec.powerCutPct} % at ${spec.speedCutMmS} mm/s · ${spec.estMinutes} min`);
    expect(laserReadout(1, spec)).toBe(`Cut out · 6 panels · ${spec.estMinutes} min`);
  });

  it('takes the time the manifest says, or a little less: the head also travels', () => {
    const engraveMm = path.engrave.reduce((sum, { from, to }) => sum + Math.hypot(to[0] - from[0], to[1] - from[1]), 0);
    const minutes = (cutMm / spec.speedCutMmS + engraveMm / spec.speedEngraveMmS) / 60;
    expect(minutes).toBeGreaterThan(spec.estMinutes * 0.5);
    expect(minutes).toBeLessThan(spec.estMinutes);
  });
});

it('takes any bed: the sheet of an agent is drawn as it is written', () => {
  const small: LaserSpec = { ...spec, bedMm: [300, 200], paths: [{ partId: 'a', xMm: 10.12345, yMm: 5, wMm: 50, hMm: 40 }] };
  const root = read(laserSvg({ ...manifest, laserSpec: small }));
  expect(root.getAttribute('viewBox')).toBe('0 0 300 200');
  expect(layer(root, 'cut').querySelector('path')!.getAttribute('d')).toBe('M10.123 5H60.123V45H10.123Z');
});
