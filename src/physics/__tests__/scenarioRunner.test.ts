// @vitest-environment node
/// <reference types="node" />
import { readFile } from 'node:fs/promises';
import type { Box3D } from 'box3d-wasm/standard';
import { BoxGeometry, type BufferGeometry } from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { parseManifest, type Manifest, type Part, type TryAssertion, type TryScenario, type Vec3 } from '../../model/assemblySchema';
import { builtInAssembly, loadAssembly, type Assembly } from '../../model/loadAssembly';
import { parseGlb } from '../../model/meshLoader';
import { loadBox3D } from '../box3dWorld';
import { runDesignChecks, runScenario } from '../scenarioRunner';

const classCadNightstand = () =>
  loadAssembly('public/demos/nightstand/assembly.json', {
    fetcher: async (path) => new Response(await readFile(path, 'utf8')),
    loadMesh: async (path) => {
      const file = await readFile(path);
      return parseGlb(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer);
    },
  });

let b3: Box3D;
let cad: Assembly;
beforeAll(async () => {
  b3 = await loadBox3D();
  cad = await classCadNightstand();
  // Without this, a bundle that fails to load would leave these tests on the built-in stand-in.
  expect(cad.source).toBe('bundle');
});

const STANDS: TryAssertion = { metric: 'remainsStanding', op: '==', value: true, label: 'Stays on its feet' };
const tilt = (value: number, op: TryAssertion['op'] = '<='): TryAssertion => ({ metric: 'maxTiltDeg', op, value, label: `Tilt ${op} ${value}°` });

describe.each([['ClassCAD bundle', () => cad], ['built-in model', () => builtInAssembly()]] as const)('the nightstand, %s', (_, assembly) => {
  it('passes its three scenarios in Box3D', async () => {
    const results = await runDesignChecks(assembly());
    expect(results.map(({ id, status, cause }) => [id, status, cause])).toEqual([
      ['daily-use', 'PASS', undefined],
      ['side-bump', 'PASS', undefined],
      ['human-scale', 'PASS', undefined],
    ]);
    for (const { failedAtS, assertions } of results) {
      expect(failedAtS).toBeUndefined();
      expect(assertions.every(({ status }) => status === 'PASS')).toBe(true);
    }
  });

  it('really acts on the piece: the bump rocks it, and the load bends the top', async () => {
    const [daily, bump, scale] = await runDesignChecks(assembly());
    expect(bump!.measures.maxTiltDeg).toBeGreaterThan(2);
    expect(bump!.measures.maxTiltDeg).toBeLessThan(12);
    // 15 kg in the middle of 384 × 360 × 18 mm of birch plywood.
    expect(daily!.measures.safetyFactor).toBeCloseTo(52.3, 0);
    expect(daily!.measures.maxDeflectionMm).toBeCloseTo(0.1, 1);
    expect(scale!.measures).toMatchObject({ remainsStanding: true, safetyFactor: Infinity, maxDeflectionMm: 0 });
  });
});

/** A bar stool drawn badly: 90 cm high on feet 14 cm apart. */
function badStool(scenario: Partial<TryScenario>, seatOffsetM = 0): Assembly {
  const geometries = new Map<string, BufferGeometry>();
  const part = (id: string, [x, y, z]: Vec3, at: Vec3, massKg: number): Part => {
    geometries.set(id, new BoxGeometry(x, y, z).translate(...at));
    return {
      id, name: id, group: 'carcass', materialId: 'birch-ply-18', file: `parts/${id}.glb`, massKg, volumeCm3: x * y * z * 1e6,
      dimensionsMm: { x: x * 1000, y: y * 1000, z: z * 1000 }, assembledCenterM: at, explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0],
    };
  };
  const legs = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z], i) => part(`leg-${i}`, [0.03, 0.88, 0.03], [x! * 0.055, 0.44, z! * 0.055], 0.5));
  const manifest: Manifest = {
    ...structuredClone(fallbackNightstand.manifest),
    id: 'bad-stool', name: 'Bad stool', timeline: undefined, hardware: undefined, boundsMm: { width: 400, depth: 400, height: 900 },
    parts: [...legs, part('seat', [0.4, 0.02, 0.4], [seatOffsetM, 0.89, 0], 2.2)],
    joints: [],
    loadZones: [{
      id: 'seat-load', name: 'Seat', partId: 'seat', surfaceCenterM: [seatOffsetM, 0.9, 0], spanMm: 110, widthMm: 400, thicknessMm: 20, supportType: 'simply-supported',
    }],
    steps: [{ step: 1, title: 'Build', description: '', partIds: ['seat'] }],
    bom: [],
    tryIt: { environment: 'grid', scenarios: [{ id: 'bump', name: 'Bump', description: '', actions: [], assertions: [STANDS], ...scenario }] },
  };
  return { manifest: parseManifest(manifest), geometries, source: 'local' };
}
const only = (assembly: Assembly) => runScenario(b3, assembly, assembly.manifest.tryIt!.scenarios[0]!);

describe('a stool that is badly drawn', () => {
  const bumped = () =>
    only(badStool({
      actions: [{ atS: 0, kind: 'set-load', loadKg: 50 }, { atS: 0.5, kind: 'push', direction: 'side', multiplier: 6 }],
      assertions: [STANDS, tilt(12)],
    }));

  it('fails, and says when and why', () => {
    const result = bumped();
    expect(result.status).toBe('FAIL');
    expect(result.failedAtS).toBeGreaterThan(0.5);
    expect(result.failedAtS).toBeLessThan(3);
    expect(result.cause).toMatch(/^FAIL at t = \d\.\d\d s: maxTiltDeg \d+\.\d° > 12°$/);
    expect(result.measures.remainsStanding).toBe(false);
    expect(result.assertions.map(({ status }) => status)).toEqual(['FAIL', 'FAIL']);
    // It leans before it is down.
    const [standing, leaning] = result.assertions;
    expect(standing!.failedAtS).toBeGreaterThan(leaning!.failedAtS!);
  });

  it('gives the same answer each time', () => {
    expect(bumped()).toEqual(bumped());
  });

  it('falls under the load alone when the seat is not over the feet, and only once the load is there', () => {
    const result = only(badStool({ actions: [{ atS: 0.4, kind: 'set-load', loadKg: 80 }] }, 0.15));
    expect(result.status).toBe('FAIL');
    expect(result.failedAtS).toBeGreaterThan(0.4);
    expect(result.cause).toMatch(/^FAIL at t = .* s: remainsStanding is false, it tipped over$/);
  });

  it('is told apart from a wrong seat: the beam fails the moment the load is on it', () => {
    const result = only(badStool({
      actions: [{ atS: 0.2, kind: 'set-load', loadKg: 50, zoneId: 'seat-load' }],
      assertions: [STANDS, { metric: 'safetyFactor', op: '>=', value: 500, label: 'Strong' }, { metric: 'maxDeflectionMm', op: '<=', value: 5, label: 'Stiff' }],
    }));
    expect(result.assertions.map(({ status }) => status)).toEqual(['PASS', 'FAIL', 'PASS']);
    expect(result.failedAtS).toBeCloseTo(0.2, 1);
    expect(result.cause).toMatch(/safetyFactor \d+\.\d× < 500×/);
  });

  it('may be what the test asks for: a value to reach is only judged at the end', () => {
    const calm = only(badStool({ assertions: [tilt(12, '>=')] }));
    expect(calm.status).toBe('FAIL');
    expect(calm.failedAtS).toBeCloseTo(calm.durationS, 6);
  });
});

it('opens and closes a joint, and takes the drawer out of the way of a load on the shelf', () => {
  const scenario = (actions: TryScenario['actions']): TryScenario => ({ id: 'x', name: 'x', description: '', actions, assertions: [STANDS] });
  const opened: number[] = [];
  const watch = (actions: TryScenario['actions']) =>
    runScenario(b3, cad, scenario(actions), (world) => opened.push(Number(world.jointValue('drawer-slide').toFixed(2))));
  watch([{ atS: 0, kind: 'open-joint', jointId: 'drawer-slide' }, { atS: 1.5, kind: 'close-joint', jointId: 'drawer-slide' }]);
  expect(Math.max(...opened)).toBeCloseTo(0.24, 2);
  expect(opened.at(-1)).toBeCloseTo(0, 2);
  expect(runScenario(b3, cad, scenario([{ atS: 0, kind: 'set-load', loadKg: 30, zoneId: 'shelf-load' }])).status).toBe('PASS');
});

describe('what is measured, and when', () => {
  const run = (actions: TryScenario['actions'], assertions: TryAssertion[], onStep?: Parameters<typeof runScenario>[3]) =>
    runScenario(b3, cad, { id: 'x', name: 'x', description: '', actions, assertions }, onStep);
  const strong = (value: number): TryAssertion => ({ metric: 'safetyFactor', op: '>=', value, label: 'Strong' });

  it('has the drawer in until the shelf under it is loaded, takes it out for that, and gives it back for the top', () => {
    const drawer: { atS: number; openM: number | null; frameKg: number }[] = [];
    const result = run(
      [
        { atS: 0, kind: 'set-load', loadKg: 15, zoneId: 'top-load' },
        { atS: 0.5, kind: 'open-joint', jointId: 'drawer-slide' },
        { atS: 2, kind: 'set-load', loadKg: 30, zoneId: 'shelf-load' },
        { atS: 3, kind: 'set-load', loadKg: 5, zoneId: 'top-load' },
      ],
      [STANDS],
      (world, atS) => {
        let openM: number | null = null;
        try {
          openM = world.jointValue('drawer-slide');
        } catch {
          // This world has no drawer.
        }
        drawer.push({ atS, openM, frameKg: world.frameMassKg() });
      },
    );
    const during = (fromS: number, toS: number) => drawer.filter(({ atS }) => atS > fromS + 1e-6 && atS < toS + 1e-6);
    expect(during(0, 2).every(({ openM }) => openM !== null)).toBe(true);
    expect(during(0, 0.5).at(-1)!.openM).toBeLessThan(0.01);
    expect(during(0, 2).at(-1)!.openM).toBeCloseTo(0.24, 2);
    expect(during(2, 3).length).toBeGreaterThan(50);
    expect(during(2, 3).every(({ openM }) => openM === null)).toBe(true);
    // Back where it was, as in the 3D view.
    expect(during(3, 60).every(({ openM }) => openM !== null && openM > 0.23)).toBe(true);
    // The carcass itself is the same all along.
    expect(new Set(drawer.map(({ frameKg }) => frameKg.toFixed(3))).size).toBe(1);
    expect(result.status).toBe('PASS');
  });

  it('keeps the moment of the first failure and what was measured then, not the worst of the scenario', () => {
    const result = run(
      [{ atS: 0.2, kind: 'set-load', loadKg: 15, zoneId: 'top-load' }, { atS: 1, kind: 'set-load', loadKg: 30, zoneId: 'top-load' }],
      [strong(60), strong(40), strong(5)],
    );
    const [first, second, third] = result.assertions;
    expect(first).toMatchObject({ status: 'FAIL', failedAtS: 0.2 });
    expect(first!.measured).toBeCloseTo(52.3, 1);
    expect(second).toMatchObject({ status: 'FAIL', failedAtS: 1 });
    expect(second!.measured).toBeCloseTo(26.1, 1);
    expect(third).toMatchObject({ status: 'PASS' });
    expect(third!.measured).toBeCloseTo(26.1, 1);
    expect(result.failedAtS).toBe(0.2);
    expect(result.cause).toBe('FAIL at t = 0.20 s: safetyFactor 52.3× < 60×');
  });

  it('gives the time of an action between two steps as it is written', () => {
    expect(run([{ atS: 0.207, kind: 'set-load', loadKg: 15 }], [strong(60)]).failedAtS).toBe(0.207);
  });

  it('measures the lean at the step it goes too far, before the piece is down', () => {
    const stool = badStool({
      actions: [{ atS: 0, kind: 'set-load', loadKg: 50 }, { atS: 0.5, kind: 'push', direction: 'side', multiplier: 6 }],
      assertions: [tilt(12)],
    });
    const { assertions, measures, cause } = only(stool);
    expect(assertions[0]!.measured).toBeGreaterThan(12);
    expect(assertions[0]!.measured).toBeLessThan(15);
    expect(measures.maxTiltDeg).toBeGreaterThan(45);
    expect(cause).toContain(`maxTiltDeg ${(assertions[0]!.measured as number).toFixed(1)}° > 12°`);
  });
});

it('gives every world back, also after 150 runs', async () => {
  // Box3D holds 128 worlds at most.
  const [scale] = cad.manifest.tryIt!.scenarios.slice(-1);
  for (let i = 0; i < 150; i++) runScenario(b3, cad, { ...scale!, actions: [] });
});

it('has nothing to say of a model without scenarios', async () => {
  expect(await runDesignChecks({ ...cad, manifest: { ...cad.manifest, tryIt: undefined } })).toEqual([]);
});
