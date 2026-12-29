/**
 * The file for the laser: an SVG in real millimeters, one color per operation, as LightBurn and xTool Creative Space
 * read them. Only paths: a text would need its font on the computer of the laser.
 */

import type { LaserPartLayout, Manifest } from './assemblySchema';
import { downloadFile } from './download';
import { panelLoops, type Loop, type Point } from './laserCutting';

export const LASER_COLORS = { raster: '#000000', score: '#0000FF', cut: '#FF0000' } as const;

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text of the manifest in an XML file: no markup, and none of the characters XML does not know. */
const xml = (text: string): string =>
  text.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '').replace(/[&<>"']/g, (character) => ENTITIES[character]!);

/** To a thousandth of a millimeter. */
function number(value: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`The laser file needs a number, not ${JSON.stringify(value)}.`);
  return String(Number(value.toFixed(3)) + 0);
}

/** Straight lines, along an axis wherever they are. */
function pathOf(points: readonly Point[], closed: boolean): string {
  let d = '';
  let [px, py] = ['', ''];
  for (const [x, y] of points.map((point) => point.map(number) as [string, string])) {
    if (d === '') d = `M${x} ${y}`;
    else if (y === py) d += `H${x}`;
    else if (x === px) d += `V${y}`;
    else d += `L${x} ${y}`;
    [px, py] = [x, y];
  }
  return closed ? `${d}Z` : d;
}

const from = ({ xMm, yMm }: LaserPartLayout) => ([x, y]: Point): Point => [x + xMm, y + yMm];

export function laserSvg({ name, laserSpec }: Pick<Manifest, 'name' | 'laserSpec'>): string {
  if (!laserSpec) throw new Error('This model is not made on a laser.');
  const { bedMm: [width, height], material, thicknessMm, kerfMm, paths } = laserSpec;
  const path = (d: string, partId: string) => `    <path data-part="${xml(partId)}" d="${d}"/>`;
  /** What is engraved, one path for each engraving. */
  const engraved = (raster: boolean) =>
    paths.flatMap((layout) =>
      (layout.engravings ?? []).filter(({ kind, linesMm }) => (kind === 'rect') === raster && linesMm.length > 0).map(({ linesMm }) => {
        const d = linesMm.map(([a, b]) => {
          const [start, end] = [a, b].map(from(layout)) as [Point, Point];
          return raster ? pathOf([start, [end[0], start[1]], end, [start[0], end[1]]], true) : pathOf([start, end], false);
        });
        return path(d.join(''), layout.partId);
      }),
    );
  // The holes first: once its outside is cut, a panel may move.
  const outline = (layout: LaserPartLayout) => [...panelLoops(layout)].reverse().map((loop: Loop) => pathOf(loop.map(from(layout)), true)).join('');
  const [w, h] = [number(width), number(height)];
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}">`,
    `  <title>${xml(name)}</title>`,
    `  <desc>${xml(`${material}, ${number(thicknessMm)} mm. Outlines are nominal: set a kerf of ${number(kerfMm)} mm in your laser software.`)}</desc>`,
    `  <g id="engrave-raster" fill="${LASER_COLORS.raster}" stroke="none">`,
    ...engraved(true),
    '  </g>',
    `  <g id="engrave-score" fill="none" stroke="${LASER_COLORS.score}" stroke-width="0.1">`,
    ...engraved(false),
    '  </g>',
    `  <g id="cut" fill="none" stroke="${LASER_COLORS.cut}" stroke-width="0.1">`,
    ...paths.map((layout) => path(outline(layout), layout.partId)),
    '  </g>',
    '</svg>',
    '',
  ].join('\n');
}

export function downloadLaserSvg(manifest: Manifest): void {
  downloadFile(`${manifest.id}-laser.svg`, new Blob([laserSvg(manifest)], { type: 'image/svg+xml' }));
}
