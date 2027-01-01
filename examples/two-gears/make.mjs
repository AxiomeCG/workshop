/** Writes the meshes of the gears that the library has: `node examples/two-gears/make.mjs <folder>`. Any two of them go together: their teeth are of the same size. */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { circle, glb, plate } from '../meshes.mjs';

const MODULE_M = 0.004;
const PRESSURE = (20 * Math.PI) / 180;
const SLACK_M = 0.0002;

/** Teeth with the sides of an involute, the first one to the right. */
function gear(teeth, holes) {
  const pitch = (MODULE_M * teeth) / 2;
  const [base, tip, root] = [pitch * Math.cos(PRESSURE), pitch + 0.95 * MODULE_M, pitch - 1.2 * MODULE_M];
  const involute = (radius) => {
    const angle = Math.acos(Math.min(1, base / radius));
    return Math.tan(angle) - angle;
  };
  /** Half of a tooth, as an angle, at a distance from the axis. */
  const half = (radius) => (Math.PI * MODULE_M) / 2 / 2 / pitch - SLACK_M / 2 / pitch + involute(pitch) - involute(Math.max(radius, base));
  const side = [root, ...[0, 0.25, 0.5, 0.75, 1].map((share) => Math.max(base, root) + (tip - Math.max(base, root)) * share)].filter((radius, i) => i === 0 || radius > root + 1e-6);
  const outline = Array.from({ length: teeth }, (_, i) => {
    const middle = (i / teeth) * 2 * Math.PI;
    return [...side.map((radius) => [radius, middle - half(radius)]), ...side.map((radius) => [radius, middle + half(radius)]).reverse()];
  }).flat();
  return plate(outline.map(([radius, angle]) => [radius * Math.cos(angle), -radius * Math.sin(angle)]), 0.01, { holes, edgeM: 0.0006 });
}

const windows = (count, atM, radiusM) => Array.from({ length: count }, (_, i) => circle(radiusM, 36, [atM * Math.cos(((i + 0.5) / count) * 2 * Math.PI), -atM * Math.sin(((i + 0.5) / count) * 2 * Math.PI)]));
const folder = process.argv[2];
if (!folder) throw new Error('Say which folder they go to.');
for (const [name, mesh] of Object.entries({ 'gear-16': gear(16, []), 'gear-32': gear(32, windows(6, 0.0335, 0.0115)) })) {
  const file = glb(mesh, 'examples/two-gears/make.mjs');
  writeFileSync(join(folder, `${name}.glb`), file);
  console.log(`${name}.glb: ${Math.round(file.length / 1024)} KB`);
}
