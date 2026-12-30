// @vitest-environment node
import type { Box3D } from 'box3d-wasm/standard';
import { BoxGeometry, type BufferGeometry } from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DEMOS } from '../../demos';
import { parseManifest, type Manifest, type Part, type TryScenario, type Vec3 } from '../../model/assemblySchema';
import { builtInAssembly, type Assembly } from '../../model/loadAssembly';
import * as worlds from '../box3dWorld';
import { CROWD_SIZE, crowdVariations, runCrowdTest } from '../crowdTest';

let b3: Box3D;
beforeAll(async () => {
  b3 = await worlds.loadBox3D();
});

const nightstand = builtInAssembly();
const scenarioOf = ({ manifest }: Assembly, id: string) => manifest.tryIt!.scenarios.find((one) => one.id === id)!;
const bump = scenarioOf(nightstand, 'side-bump');

/** A bar table on one thin foot: 1 m high, 16 cm wide on the floor. */
function wobbly(): Assembly {
  const geometries = new Map<string, BufferGeometry>();
  const part = (id: string, [x, y, z]: Vec3, at: Vec3, massKg: number): Part => {
    geometries.set(id, new BoxGeometry(x, y, z).translate(...at));
    return {
      id, name: id, group: 'carcass', materialId: 'birch-ply-18', file: `parts/${id}.glb`, massKg, volumeCm3: x * y * z * 1e6,
      dimensionsMm: { x: x * 1000, y: y * 1000, z: z * 1000 }, assembledCenterM: at, explodeOffsetM: [0, 0, 0], insertOffsetM: [0, 0, 0],
    };
  };
  const manifest: Manifest = {
    ...structuredClone(nightstand.manifest),
    id: 'wobbly', name: 'Wobbly', timeline: undefined, boundsMm: { width: 400, depth: 400, height: 1000 },
    parts: [part('foot', [0.16, 0.98, 0.16], [0, 0.49, 0], 3), part('top', [0.4, 0.02, 0.4], [0, 0.99, 0], 2)],
    joints: [],
    hardware: undefined,
    loadZones: [{ id: 'top-load', name: 'Top', partId: 'top', surfaceCenterM: [0, 1, 0], spanMm: 300, widthMm: 400, thicknessMm: 20, supportType: 'simply-supported' }],
    steps: [{ step: 1, title: 'Build', description: '', partIds: ['top'] }],
    bom: [],
    tryIt: {
      environment: 'grid',
      scenarios: [{
        id: 'lean', name: 'Lean', description: '',
        actions: [{ atS: 0, kind: 'set-load', loadKg: 30 }, { atS: 1, kind: 'push', multiplier: 5 }],
        assertions: [{ metric: 'remainsStanding', op: '==', value: true, label: 'Stands' }],
      }],
    },
  };
  return { manifest: parseManifest(manifest), geometries, source: 'local' };
}

describe('the crowd', () => {
  it('is 50 runs, and adds them up right', async () => {
    const result = await runCrowdTest(nightstand, bump);
    expect(result.total).toBe(CROWD_SIZE);
    expect(CROWD_SIZE).toBe(50);
    expect(result.runs.map(({ id }) => id)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(result.passed + result.failed).toBe(50);
    expect(result.passed).toBe(result.runs.filter(({ passed }) => passed).length);
    expect(result.survivalPct).toBe((result.passed / 50) * 100);
    expect(result.worstTiltDeg).toBe(Math.max(...result.runs.map(({ tiltDeg }) => tiltDeg!)));
    // 37.5 kg at most on the top: weaker than the 26× of the 30 kg of the scenario, but not by more.
    expect(result.minSafetyFactor).toBeGreaterThan(20);
    expect(result.minSafetyFactor).toBeLessThan(26.2);
  });

  it('is the same crowd each time, and another one with another seed', async () => {
    const first = await runCrowdTest(nightstand, bump);
    expect(await runCrowdTest(nightstand, bump)).toEqual(first);
    expect((await runCrowdTest(nightstand, bump, { seed: 2 })).runs).not.toEqual(first.runs);
  });

  it('varies the load by 25 %, its place by 40 mm, the shove and the drawer', () => {
    const all = crowdVariations(nightstand.manifest, bump, { seed: 7, total: 400 });
    const span = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;
    const [least, most] = span(all.map(({ loadKg }) => loadKg));
    expect(least).toBeGreaterThanOrEqual(22.5);
    expect(least).toBeLessThan(23.5);
    expect(most).toBeLessThanOrEqual(37.5);
    expect(most).toBeGreaterThan(36.5);
    for (const axis of [0, 1] as const) {
      const [from, to] = span(all.map(({ offsetM }) => offsetM[axis]));
      expect(from).toBeGreaterThanOrEqual(-0.04);
      expect(from).toBeLessThan(-0.035);
      expect(to).toBeLessThanOrEqual(0.04);
      expect(to).toBeGreaterThan(0.035);
    }
    const [closed, open] = span(all.map(({ openings }) => openings['drawer-slide']!));
    expect(closed).toBeGreaterThanOrEqual(0);
    expect(closed).toBeLessThan(0.02);
    expect(open).toBeLessThanOrEqual(0.24);
    expect(open).toBeGreaterThan(0.22);
    // From every side, and never up or down.
    for (const sign of [-1, 1]) for (const axis of [0, 2]) expect(all.some(({ impulse }) => impulse[axis]! * sign > 1)).toBe(true);
    expect(all.every(({ impulse }) => impulse[1] === 0)).toBe(true);
  });

  it('really runs in Box3D: a table on one thin foot falls in some runs, and only the lean of the others is told', async () => {
    const result = await runCrowdTest(wobbly(), wobbly().manifest.tryIt!.scenarios[0]!);
    expect(result.failed).toBeGreaterThan(5);
    expect(result.passed).toBeGreaterThan(0);
    const lean = (passed: boolean) => result.runs.filter((run) => run.passed === passed).map(({ tiltDeg }) => tiltDeg);
    // A fall is stopped on its way: what it had reached is not the most.
    expect(new Set(lean(false))).toEqual(new Set([null]));
    expect(result.worstTiltDeg).toBe(Math.max(...(lean(true) as number[])));
    expect(result.worstTiltDeg).toBeLessThan(30);
  });

  /** Plays the crowd and keeps, for each run, the opening of a joint after each step, the targets it was given and the pushes. */
  async function watch(assembly: Assembly, scenario: TryScenario, jointId: string) {
    const seen: { openings: number[]; tilts: number[]; targets: number[]; loadedAtM: number[]; pushes: Vec3[] }[] = [];
    const create = worlds.createWorkshopWorld;
    const spy = vi.spyOn(worlds, 'createWorkshopWorld').mockImplementation((...args) => {
      const world = create(...args);
      const one: (typeof seen)[number] = { openings: [], tilts: [], targets: [], loadedAtM: [], pushes: [] };
      seen.push(one);
      return {
        ...world,
        step: () => (world.step(), one.openings.push(world.jointValue(jointId)), one.tilts.push(world.tiltDeg())),
        setJointValue: (id, meters) => (one.targets.push(meters), world.setJointValue(id, meters)),
        setWeights: (weights) => (one.loadedAtM.push(world.jointValue(jointId)), world.setWeights(weights)),
        push: (impulse) => (one.pushes.push(impulse), world.push(impulse)),
      };
    });
    try {
      return { result: await runCrowdTest(assembly, scenario), seen };
    } finally {
      spy.mockRestore();
    }
  }

  it('really slides the tube of the crystal holder up and down in every run, and pushes nothing', async () => {
    const holder = await DEMOS.find(({ id }) => id === 'crystal-holder')!.load();
    const scenario = scenarioOf(holder, 'slide-tube');
    const { result, seen } = await watch(holder, scenario, 'tube-slide');
    expect(seen).toHaveLength(50);
    const tops = seen.map(({ openings }) => Math.max(...openings));
    for (const [i, { openings, pushes, targets, tilts }] of seen.entries()) {
      expect(targets).toHaveLength(2);
      // From where it rests, to about the end of its travel, and down again.
      expect(openings[0]).toBeLessThan(0.002);
      expect(tops[i]).toBeGreaterThan(0.7 * 0.055);
      expect(tops[i]).toBeLessThan(0.056);
      expect(openings.at(-1)).toBeLessThan(0.15 * 0.055);
      expect(pushes).toEqual([]);
      // The lean is measured all along, and not only at the end.
      expect(result.runs[i]!.tiltDeg).toBe(Math.max(...tilts));
    }
    // Nobody pulls quite as far.
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(0.005);
    expect(result).toMatchObject({ passed: 50, minSafetyFactor: Infinity });
    expect(result.worstTiltDeg).toBeLessThan(3);
  });

  it('sees a piece that falls because of what slides out of it', async () => {
    // A copy: the parts are those of every other built-in nightstand.
    const heavy: Assembly = { ...nightstand, manifest: structuredClone(nightstand.manifest) };
    const { partIds } = heavy.manifest.joints[0]!;
    for (const part of heavy.manifest.parts) if (partIds.includes(part.id)) part.massKg *= 25;
    const pull: TryScenario = { ...bump, actions: [{ atS: 1, kind: 'open-joint', jointId: 'drawer-slide' }] };
    const still: TryScenario = { ...bump, actions: [{ atS: 1, kind: 'close-joint', jointId: 'drawer-slide' }] };
    expect((await runCrowdTest(heavy, pull)).failed).toBeGreaterThan(25);
    expect((await runCrowdTest(heavy, still)).failed).toBe(0);
  });

  it('keeps the order of the scenario: the load comes on the top while the drawer is out, and is bumped before it goes in', async () => {
    const { seen, result } = await watch(nightstand, scenarioOf(nightstand, 'daily-use'), 'drawer-slide');
    for (const { loadedAtM, openings, pushes, targets } of seen) {
      expect(targets).toHaveLength(2);
      expect(loadedAtM).toHaveLength(1);
      expect(loadedAtM[0]).toBeGreaterThan(0.7 * 0.24);
      expect(pushes).toHaveLength(1);
      expect(openings.at(-1)).toBeLessThan(0.15 * 0.24);
    }
    expect(result.passed).toBe(50);
  });

  it('takes out the drawer that is in the way of a load only when that load comes', async () => {
    const shelf = nightstand.manifest.loadZones.find(({ id }) => id !== 'top-load')!;
    const scenario: TryScenario = { ...bump, actions: [{ atS: 0, kind: 'open-joint', jointId: 'drawer-slide' }, { atS: 2, kind: 'set-load', loadKg: 15, zoneId: shelf.id }] };
    const removed: number[] = [];
    const create = worlds.createWorkshopWorld;
    const spy = vi.spyOn(worlds, 'createWorkshopWorld').mockImplementation((...args) => (removed.push(args[2]?.removed?.size ?? 0), create(...args)));
    const { passed } = await runCrowdTest(nightstand, scenario, { total: 2 }).finally(() => spy.mockRestore());
    expect(removed.map((size) => size > 0)).toEqual([false, true, false, true]);
    expect(passed).toBe(2);
  });

  it('pushes only when the scenario does, or to test how a loaded piece stands', async () => {
    const pushes = async (id: string) => (await watch(nightstand, scenarioOf(nightstand, id), 'drawer-slide')).seen.map((one) => one.pushes.length);
    expect(new Set(await pushes('side-bump'))).toEqual(new Set([1]));
    expect(new Set(await pushes('human-scale'))).toEqual(new Set([0]));
  });

  it('counts a broken panel as a failure, even when the piece stands', async () => {
    // A copy: the later tests are on the same nightstand.
    const weak = { ...nightstand, manifest: structuredClone(nightstand.manifest) };
    weak.manifest.materials['birch-ply-18']!.yieldStrengthMPa = 1.5;
    const daily: TryScenario = { ...bump, actions: [{ atS: 0, kind: 'set-load', loadKg: 30, zoneId: 'top-load' }] };
    const result = await runCrowdTest(weak, daily);
    expect(result.minSafetyFactor).toBeLessThan(1);
    expect(result.runs.some(({ how, tiltDeg }) => how === 'broke' && tiltDeg! < 5)).toBe(true);
    expect(result.why).toMatch(/^\d+ of 50 broke/);
  });

  it.each(DEMOS.map(({ id, load }) => [id, load] as const).filter(([id]) => id !== 'nightstand'))('leaves the %s on its feet when it is used as it should be', async (_, load) => {
    const assembly = await load();
    const { passed, worstTiltDeg } = await runCrowdTest(assembly, assembly.manifest.tryIt!.scenarios[0]!);
    expect(passed).toBe(50);
    expect(worstTiltDeg).toBeLessThan(30);
  });

  it('takes less than 1.5 seconds', { retry: 3 }, async () => {
    const startMs = performance.now();
    await runCrowdTest(nightstand, bump);
    expect(performance.now() - startMs).toBeLessThan(1500);
  });
});

describe('the memory of Box3D', () => {
  it('comes back after each run: one world at a time, and no more memory after 300 of them', async () => {
    let alive = 0;
    let most = 0;
    let made = 0;
    const create = worlds.createWorkshopWorld;
    const spy = vi.spyOn(worlds, 'createWorkshopWorld').mockImplementation((...args) => {
      const world = create(...args);
      made++;
      most = Math.max(most, ++alive);
      return { ...world, destroy: () => (alive--, world.destroy()) };
    });
    await runCrowdTest(nightstand, bump);
    const before = b3.HEAPU8.length;
    // Box3D holds 128 worlds at most: a leak would also stop it here.
    for (let i = 0; i < 6; i++) await runCrowdTest(nightstand, bump, { seed: i });
    spy.mockRestore();
    // Those that failed are played some more, to know why.
    expect(made).toBeGreaterThanOrEqual(350);
    expect([most, alive]).toEqual([1, 0]);
    expect(b3.HEAPU8.length).toBe(before);
    // Its speed is not tested here, and a busy server needs more than 5 s for seven crowds.
  }, 30_000);

  it('comes back also when a run breaks', async () => {
    let destroyed = 0;
    const create = worlds.createWorkshopWorld;
    const spy = vi.spyOn(worlds, 'createWorkshopWorld').mockImplementation((...args) => {
      const world = create(...args);
      return { ...world, step: () => { throw new Error('broken'); }, destroy: () => (destroyed++, world.destroy()) };
    });
    await expect(runCrowdTest(nightstand, bump)).rejects.toThrow('broken');
    spy.mockRestore();
    expect(destroyed).toBe(1);
  });
});
