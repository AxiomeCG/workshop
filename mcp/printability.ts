/// <reference types="node" />
/** `workshop_printability`: what it takes, the file it reads, and those it writes. What it says comes from `src/cli/printReport.ts`. */

import { lstat, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import type { CheckModel } from '../scripts/app-modules.ts';
import { MAX_BYTES, newPathIn, readCapped } from '../scripts/confined.ts';

const text = (description: string) => ({ type: 'string', description });
const mm = (description: string) => ({ type: 'number', description });

export const PRINTABILITY = {
  name: 'workshop_printability',
  description: 'Says what may go wrong with a 3D print before it is sliced, from its meshes: of an assembly.json made by `fdm-print`, or of an STL as it lies on the plate. Most prints do not break, they do not fit: say in `fits` of the assembly.json what you expect of two parts (press, snug, slide, free or touch), and it measures the gap between them every way around and answers `overlap`, `too-tight`, `good`, `too-loose`, `out-of-reach` or `unchecked`, with `why`. `good` means that no material is in both parts, and that all that stops one against the other was measured and judged: pass its `remark` on with it. `way` is the one that leaves the least, in the assembled model. `unsaid` lists the pairs that the file says nothing of: nobody checked these. Each of the `notices` has a code, a level, the parts, the place `atMm` (in the assembled model with Y up, or in the STL with Z up), what to do, and `evidence`. There, `from` says what a number is: worked out on the `mesh`, `measured` on a caliper, `written` in the file, `asked` in this request in its place, or a `default`, a usual value that nobody measured on this printer. `unchecked` is no good news: pass it on. Nothing here says that a print will come out well: pass on the `limits` as well. To judge by one printer, let somebody print the `coupon` and measure it, then give `measured`. `testPiece` writes only the piece around a place or a fit, to print before the whole. All the limits are in docs/print-checks.md of the Workshop repository.',
  inputSchema: {
    type: 'object',
    properties: {
      path: text('Path of an assembly.json, or of an .stl file: one part, in millimeters, Z up. It may be left out for the `coupon` alone.'),
      printer: { type: 'string', enum: ['bambu-a1', 'bambu-x2d', 'bambu-p3c', 'prusa-mk4', 'prusa-core-one', 'prusa-mini'], description: 'Optional. In place of the one of the file. For an STL: bambu-a1 when it is left out.' },
      filament: text('Optional. In place of the one of the file: PLA, PETG, TPU, ABS or ASA comes first. For an STL: PLA when it is left out.'),
      layerMm: mm('Optional. The height of a layer, in place of the one of the file. For an STL: 0.2 when it is left out.'),
      supports: { type: 'boolean', description: 'Optional. Whether the slicer adds supports, in place of what the file says. For an STL: false when it is left out.' },
      measured: {
        type: 'object', description: 'Optional. What a caliper says of the coupon, printed on this printer in this plastic. The gaps of the fits follow.',
        properties: { outsideMm: mm('Its narrow side, drawn 20 mm wide.'), holeMm: mm('Its hole, drawn 10 mm wide.') }, additionalProperties: false,
      },
      testPiece: {
        type: 'object', description: 'Optional. A cube to cut out of a part, or of both parts of a fit, and to write as STL files in `outDir`.',
        properties: {
          partId: text('The part. Not needed for an STL, nor with `fitId`.'), fitId: text('A fit of the file: the cube is where it was measured.'),
          atMm: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: 'The middle of the cube, as the `atMm` of a notice. Not needed with `fitId`.' },
          sizeMm: mm('Optional. How long a side of the cube is, 5 to 100. 30 when it is left out.'),
        },
        additionalProperties: false,
      },
      coupon: { type: 'boolean', description: 'Optional. True to write the small plate to measure, as an STL file in `outDir`.' },
      outDir: text('Folder for the files of `testPiece` and `coupon`. It must be there, and no file in it is ever replaced.'),
    },
    required: [],
    additionalProperties: false,
  },
};

type Arguments = Record<string, unknown>;
type App = Pick<CheckModel, 'readModel' | 'reportPrint' | 'modelOfStl' | 'checkAsked' | 'makeCoupon'>;

function pathIn(args: Arguments, name: string): string {
  const value = args[name];
  if (typeof value !== 'string' || value === '' || value.includes('\0')) throw new Error(`\`${name}\` must be a path.`);
  return value;
}

export async function printability(args: Arguments, { readModel, reportPrint, modelOfStl, checkAsked, makeCoupon }: App): Promise<object> {
  const { testPiece, coupon = false } = args;
  if (typeof coupon !== 'boolean') throw new Error('coupon must be true or false.');
  const asked = checkAsked(args);
  const writes = testPiece !== undefined || coupon;
  const outDir = writes ? await realpath(pathIn(args, 'outDir')) : null;
  if (outDir && !(await stat(outDir)).isDirectory()) throw new Error('`outDir` must be a folder.');

  const made = coupon ? [makeCoupon()] : [];
  if (args.path !== undefined || !coupon) {
    const path = await realpath(pathIn(args, 'path'));
    // An error of a parser may quote the file: nothing else is read.
    const isStl = extname(path).toLowerCase() === '.stl';
    if (!isStl && basename(path) !== 'assembly.json') throw new Error('`path` must be an assembly.json or an .stl file.');
    const model = isStl ? modelOfStl(bufferOf(await readCapped(path, MAX_BYTES.glb)), basename(path, extname(path)), asked) : await readModel(path);
    made.unshift(reportPrint(model, asked));
  }

  const files = new Map(made.flatMap((one) => [...one.files]));
  // All that can be refused is refused before the first one is written.
  for (const name of files.keys()) if (await lstat(join(outDir!, name)).then(() => true, () => false)) throw new Error(`${name} is already there: take it away first, or give another \`outDir\`.`);
  const written = new Map<string, string>();
  for (const [name, data] of files) {
    const path = await newPathIn(outDir!, name);
    await writeFile(path, Buffer.from(data), { flag: 'wx' });
    written.set(name, path);
  }
  // Where they are, in place of their names.
  return JSON.parse(JSON.stringify(Object.assign({}, ...made.map(({ report }) => report)), (key, value: unknown) => (key === 'file' && typeof value === 'string' ? (written.get(value) ?? value) : value))) as object;
}

const bufferOf = (file: Buffer) => file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
