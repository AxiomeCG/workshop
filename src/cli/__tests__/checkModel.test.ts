// @vitest-environment node
/// <reference types="node" />
import { cp, mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_BYTES } from '../../../scripts/confined';
import type { Manifest, Material } from '../../model/assemblySchema';
import { checkModel, meshPathIn } from '../checkModel';

const NIGHTSTAND = 'public/demos/nightstand/assembly.json';
let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'check-model-'));
  await cp('public/demos/nightstand', folder, { recursive: true });
});
afterAll(() => rm(folder, { recursive: true }));

const check = async (path: string) => {
  const lines: string[] = [];
  return { code: await checkModel(path, (line) => lines.push(line)), text: lines.join('\n') };
};
/** The nightstand with something wrong. */
const changed = async (change: (manifest: Manifest) => void) => {
  const manifest = JSON.parse(await readFile(NIGHTSTAND, 'utf8')) as Manifest;
  change(manifest);
  const path = join(folder, 'changed.json');
  await writeFile(path, JSON.stringify(manifest));
  return check(path);
};

describe('check:model', () => {
  it('leaves with 0 when every check passes, with what was measured', async () => {
    const { code, text } = await check(NIGHTSTAND);
    expect(code).toBe(0);
    expect(text).toContain('Scandinavian Nightstand');
    for (const name of ['Daily use', 'Side bump', 'Human scale']) expect(text).toMatch(new RegExp(`PASS +${name}`));
    expect(text).toMatch(/PASS +Strength of the top +52\.3× +≥ 5×/);
    expect(text).toContain('3 / 3 scenarios PASS');
    expect(text).not.toContain('FAIL');
  });

  it('leaves with 1 for a piece that falls over, and says when and why', async () => {
    const { code, text } = await changed(({ tryIt }) => {
      const push = tryIt!.scenarios[1]!.actions.find((action) => action.kind === 'push')!;
      Object.assign(push, { multiplier: 14 });
    });
    expect(code).toBe(1);
    expect(text).toMatch(/FAIL +Side bump/);
    expect(text).toMatch(/FAIL +Stays standing +no +must be yes/);
    expect(text).toMatch(/FAIL at t = \d\.\d\d s: maxTiltDeg \d+\.\d° > 12°/);
    expect(text).toContain('2 / 3 scenarios PASS');
  });

  it('leaves with 1 for a manifest that is not valid, and names the field', async () => {
    const { code, text } = await changed((manifest) => Object.assign(manifest.parts[0]!, { materialId: 'gold' }));
    expect(code).toBe(1);
    expect(text).toMatch(/parts\[0\]\.materialId must be a known material/);
  });

  it('leaves with 1 when a mesh or the file is not there: it never checks another model in its place', async () => {
    const mesh = await changed((manifest) => Object.assign(manifest.parts[0]!, { file: 'parts/none.glb' }));
    expect(mesh.code).toBe(1);
    expect(mesh.text).toMatch(/Missing or unreadable meshes/);
    const none = await check(join(folder, 'none.json'));
    expect(none.code).toBe(1);
    expect(none.text).toContain('none.json');
    expect(none.text).not.toContain('PASS');
  });

  it('leaves with 1 for a mesh outside of the folder of the manifest, also when that file is a good one', async () => {
    const outside = `${folder}-secret.glb`;
    await cp(join(folder, 'parts/top-panel.glb'), outside);
    try {
      for (const file of [`../${basename(outside)}`, `parts/../../${basename(outside)}`, outside, `file://${outside}`]) {
        const { code, text } = await changed((manifest) => Object.assign(manifest.parts[0]!, { file }));
        expect(code, file).toBe(1);
        expect(text, file).toContain('parts[0].file must stay in the folder of the bundle');
        expect(text).not.toContain('PASS');
      }
    } finally {
      await rm(outside);
    }
  });

  it('leaves with 1 for a manifest or a mesh over its size, without reading it', async () => {
    const long = join(folder, 'long.json');
    await writeFile(long, (await readFile(NIGHTSTAND, 'utf8')).padEnd(MAX_BYTES.manifest + 1));
    const manifest = await check(long);
    expect(manifest.code).toBe(1);
    expect(manifest.text).toMatch(/long\.json is too large.*at most 2 MiB/);
    const heavy = join(folder, 'parts/heavy.glb');
    await cp(join(folder, 'parts/top-panel.glb'), heavy);
    await truncate(heavy, MAX_BYTES.glb + 1);
    const mesh = await changed(({ parts }) => Object.assign(parts[0]!, { file: 'parts/heavy.glb' }));
    expect(mesh.code).toBe(1);
    expect(mesh.text).toMatch(/heavy\.glb is too large.*at most 25 MiB/);
  });

  it('only opens files that are under the folder', () => {
    expect(meshPathIn(folder, join(folder, 'parts/top.glb'))).toBe(join(folder, 'parts/top.glb'));
    expect(meshPathIn(folder, join(folder, '..top.glb'))).toBe(join(folder, '..top.glb'));
    for (const file of [`${folder}/../secret.glb`, `${folder}-secret.glb`, '/etc/passwd', folder, dirname(folder)]) {
      expect(() => meshPathIn(folder, file), file).toThrow(/outside of the folder/);
    }
  });

  const printSpec = { printer: 'bambu-p3c', filament: 'PLA', grams: 900, printMinutes: 900, layerHeightMm: 0.2, supports: false } as const;

  it('counts the plates of what is printed, and leaves out what is bought', async () => {
    const { code, text } = await changed((manifest) => {
      Object.assign(manifest, { manufacturing: 'fdm-print', printSpec });
      for (const part of manifest.parts) if (Math.max(...Object.values(part.dimensionsMm)) > 240) part.group = 'hardware';
    });
    expect(code).toBe(0);
    expect(text).toMatch(/^Print: \d+ parts? on \d+ plates? of the Bambu P3C\.$/m);
    expect(text).not.toContain('FAIL');
  });

  it('leaves with 1 for a printed part that no plate can hold, with its size and the limit, also when every scenario passes', async () => {
    const tooLarge = (tryIt = true) =>
      changed((manifest) => {
        Object.assign(manifest, { manufacturing: 'fdm-print', printSpec });
        if (!tryIt) delete manifest.tryIt;
      });
    const { code, text } = await tooLarge();
    expect(code).toBe(1);
    expect(text).toMatch(/^FAIL {2}“.+” is too large for a plate: [\d.]+ × [\d.]+ mm as it lies, and the Bambu P3C has 256 × 256 mm\.$/m);
    expect(text).toContain('3 / 3 scenarios PASS');
    expect((await tooLarge(false)).code).toBe(1);
  });

  const inTheTop = (light: object, optics?: Material['optics']) =>
    changed((manifest) => {
      const top = manifest.parts.find(({ id }) => id === 'top-panel')!;
      manifest.lights = [{ id: 'led', name: 'LED', kelvin: 2700, lumens: 40, positionM: top.assembledCenterM, ...light }];
      delete manifest.tryIt;
      if (optics) manifest.materials[top.materialId]!.optics = optics;
    });

  it('names a lamp that is shut in, and says nothing of lamps when there is none', async () => {
    const shut = await inTheTop({});
    expect(shut.code).toBe(0);
    expect(shut.text).toMatch(/^Lights: 1 lamp\.$/m);
    expect(shut.text).toMatch(/^NOTE {2}No light gets out of “LED”/m);
    expect((await inTheTop({ partId: 'top-panel' })).text).not.toMatch(/NOTE.*(light|lamp)/i);
    expect(shut.text).not.toContain('Light out of');
    expect((await check(NIGHTSTAND)).text).not.toContain('Lights');
  });

  it('says what the lamps shine through and what comes out, in each filament', async () => {
    // Next to each other, with the source of each number, and no number for what was not measured.
    const { text } = await inTheTop({ positionM: [0, 0.3, 0] }, 'not measured');
    expect(text).toMatch(/^Lights: 1 lamp, with light through walls of [\d.]+( to [\d.]+)? mm\.$/m);
    expect(text).toMatch(/^ {2}Light out of the whole model \(an estimate\) +0\.8 mm +1\.2 mm +1\.8 mm +2\.4 mm +[\d.]+ mm$/m);
    expect(text).toMatch(/^ {2}PLA, natural +([\d.]+ % +){5}extrapolated, 635 nm: .+Scientific Reports 15 \(2025\)$/m);
    expect(text).toMatch(/^ {2}.+ \(the model\) +not measured$/m);
    expect(text).toMatch(/^ {2}Bambu PLA Basic +not measured$/m);
    expect(text).toContain('Results less than 2 points apart overlap: neither design is clearly brighter.');
    // How far to trust them, and that it is about a flat wall.
    expect(text).toMatch(/^ {2}PLA, white: Maybe far too low: .+a flat wall of 2\.4 mm lets 5 % through\. .+Print a sample of yours\.$/m);
  }, 20_000);

  it('says that a model without scenarios was not tested', async () => {
    const { code, text } = await changed((manifest) => delete manifest.tryIt);
    expect(code).toBe(0);
    expect(text).toContain('no scenario');
    expect(text).not.toContain('PASS');
  });
});
