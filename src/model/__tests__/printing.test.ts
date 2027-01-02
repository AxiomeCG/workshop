// @vitest-environment node
import { readFileSync } from 'node:fs';
import { BoxGeometry } from 'three';
import { describe, expect, it } from 'vitest';
import { crystalHolder } from '../../demos/crystalHolder';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { isPrinted, parseManifest, printedParts, type Manifest } from '../assemblySchema';
import { phasesOf, resolveTimeline, scheduleStage } from '../buildTimeline';
import { planCuts } from '../cutPlan';
import { clockOfLayer, layerAt, layerCount, PRINTERS, printReadout, sliceAt } from '../printing';
import { STORES } from '../storeCatalog';

const holder = () => structuredClone(crystalHolder.manifest) as Manifest & Record<string, unknown>;
const [FR] = STORES;

describe('manufacturing in the manifest', () => {
  it('may be left out: the models from before are made of wood', () => {
    for (const manifest of [fallbackNightstand.manifest, JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8'))]) {
      expect(manifest.manufacturing).toBeUndefined();
      expect(isPrinted(parseManifest(structuredClone(manifest)))).toBe(false);
    }
    expect(isPrinted(parseManifest({ ...structuredClone(fallbackNightstand.manifest), manufacturing: 'woodwork' }))).toBe(false);
  });

  it('is printed with a print spec', () => {
    expect(isPrinted(parseManifest(holder()))).toBe(true);
    expect(() => parseManifest({ ...holder(), printSpec: undefined })).toThrow(/printSpec must be an object/);
  });

  it.each([
    ['manufacturing', { manufacturing: 'casting' }, /manufacturing must be one of woodwork, fdm-print/],
    ['printer', { printSpec: { ...holder().printSpec, printer: 'x' } }, /printSpec\.printer must be one of bambu-a1, bambu-x2d/],
    ['filament', { printSpec: { ...holder().printSpec, filament: 3 } }, /printSpec\.filament must be a text/],
    ['grams', { printSpec: { ...holder().printSpec, grams: 0 } }, /printSpec\.grams must be a number above 0/],
    ['minutes', { printSpec: { ...holder().printSpec, printMinutes: -1 } }, /printSpec\.printMinutes must be a number above 0/],
    ['layer', { printSpec: { ...holder().printSpec, layerHeightMm: '0.2' } }, /printSpec\.layerHeightMm must be a number above 0/],
    ['supports', { printSpec: { ...holder().printSpec, supports: 0 } }, /printSpec\.supports must be true or false/],
    ['a model with only hardware', { parts: holder().parts.map((part) => ({ ...part, group: 'hardware' })) }, /a part to print/],
  ])('says what is wrong with %s', (_, change, error) => {
    expect(() => parseManifest({ ...holder(), ...change })).toThrow(error);
  });

  it('is also in the JSON schema', () => {
    const schema = JSON.parse(readFileSync('spec/assembly-schema.json', 'utf8'));
    expect(schema.properties.manufacturing.enum).toEqual(['woodwork', 'fdm-print', 'laser-cut']);
    expect(schema.required).not.toContain('manufacturing');
    expect(schema.properties.printSpec.required).toEqual(['printer', 'filament', 'grams', 'printMinutes', 'layerHeightMm', 'supports']);
    expect(schema.properties.printSpec.properties.printer.enum).toEqual(Object.keys(PRINTERS));
    expect(Object.keys(schema.properties.parts.items.properties.print.properties)).toEqual(['down', 'plate']);
    expect(schema.properties.parts.items.required).not.toContain('print');
  });
});

describe('the build of what is printed', () => {
  const manifest = parseManifest(holder());
  const plan = planCuts(manifest, FR!);
  const timeline = resolveTimeline(manifest, plan);

  it('goes over the plate, the layers and the assembly: no saw, no board', () => {
    expect(phasesOf(manifest)).toEqual(['print-bed', 'print-layers', 'assemble']);
    expect([...new Set(timeline.map(({ phase }) => phase))]).toEqual(['print-bed', 'print-layers', 'assemble']);
    expect(timeline.flatMap(({ operations }) => operations)).toEqual([]);
    expect(plan.panels).toEqual([]);
    expect(timeline.at(-1)!.step).toBe(manifest.steps.at(-1)!.step);
  });

  it('gives the layers the time to be seen, and the others less', () => {
    const [bed, layers] = timeline.map((stage) => scheduleStage(stage, plan).durationS);
    expect(bed).toBeGreaterThan(1);
    expect(layers).toBeGreaterThan(8);
  });

  it('leaves the timeline of a wooden model as it is', () => {
    const nightstand = fallbackNightstand.manifest;
    expect(phasesOf(nightstand)).toEqual(['stock', 'cut', 'prep', 'assemble']);
    expect(resolveTimeline(nightstand, planCuts(nightstand, FR!))).toEqual(nightstand.timeline);
  });
});

describe('the layers', () => {
  const { printSpec } = crystalHolder.manifest;
  const total = layerCount(98, printSpec!);

  it('are 490 of 0.2 mm in 98 mm', () => {
    expect(total).toBe(490);
    expect(layerCount(98.05, printSpec!)).toBe(491);
  });

  it('go from the first to the last with the clock, and back', () => {
    expect(layerAt(0, total)).toBe(0);
    expect(layerAt(99, total)).toBe(490);
    let before = 0;
    for (let s = 0; s < 14; s += 0.1) {
      expect(layerAt(s, total)).toBeGreaterThanOrEqual(before);
      before = layerAt(s, total);
    }
    for (const layer of [1, 142, 300, 490]) expect(layerAt(clockOfLayer(layer, total), total)).toBe(layer);
  });

  it('are read in one line', () => {
    expect(printReadout(142, total, printSpec!)).toBe('Layer 142 / 490 · 18 g PLA · 52 min · 0 supports');
    expect(printReadout(1, 10, { ...printSpec!, filament: 'PETG', supports: true })).toBe('Layer 1 / 10 · 18 g PETG · 52 min · with supports');
    // The weight and the time are those of all the plates.
    expect(printReadout(1, 10, printSpec!, 3)).toBe('Layer 1 / 10 · 0 supports');
  });
});

describe('a slice', () => {
  it('is the outline of the mesh at that height', () => {
    const segments = sliceAt(new BoxGeometry(0.02, 0.1, 0.04).translate(0, 0.05, 0), 0.031);
    expect(segments.length % 6).toBe(0);
    let around = 0;
    for (let i = 0; i < segments.length; i += 6) {
      const [ax, ay, az, bx, by, bz] = segments.slice(i, i + 6) as unknown as [number, number, number, number, number, number];
      expect(ay).toBeCloseTo(0.031, 6);
      expect(by).toBeCloseTo(0.031, 6);
      around += Math.hypot(bx - ax, bz - az);
      expect(Math.max(Math.abs(ax) / 0.01, Math.abs(az) / 0.02)).toBeCloseTo(1, 4);
    }
    expect(around).toBeCloseTo(0.12, 5);
  });

  it('is empty above the part', () => {
    expect(sliceAt(new BoxGeometry(1, 1, 1), 2)).toHaveLength(0);
  });

  it('has the outside and the bore of the case, high above its floor', () => {
    const [part] = printedParts(crystalHolder.manifest);
    const segments = sliceAt(crystalHolder.createGeometry(part!.id), 0.05);
    const radii = Array.from({ length: segments.length / 3 }, (_, i) => Math.hypot(segments[i * 3]!, segments[i * 3 + 2]!) * 1000);
    expect(Math.min(...radii)).toBeGreaterThan(11.25);
    expect(Math.max(...radii)).toBeLessThan(17);
    expect(new Set(radii.map((radius) => radius > 12.2)).size).toBe(2);
  });
});
