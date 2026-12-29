// @vitest-environment node
/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ANCHOR_SIZES, parseManifest, WALL_MATERIAL_IDS, type Manifest, type Vec3 } from '../assemblySchema';
import { bomToCsv } from '../bomCsv';
import { groupLabel, resolveTimeline, scheduleStage } from '../buildTimeline';
import { planCuts } from '../cutPlan';
import { JOINERY_TIERS, withJoinery } from '../joineryTiers';
import { STORES } from '../storeCatalog';
import { isWallAnchor, WALL_S, wallActLabel, wallPose, withWall } from '../wallMount';

const read = (id: string) => JSON.parse(readFileSync(`public/demos/${id}/assembly.json`, 'utf8'));
const raw = () => read('cabinet');
const cabinet = parseManifest(raw());
const planOf = (manifest: Manifest) => planCuts(manifest, STORES[0]!);

describe('wallMount in the manifest', () => {
  it('says where the cabinet is fixed', () => {
    expect(cabinet.wallMount).toEqual({ anchorsM: [[-0.14, 0.46, -0.16], [0.14, 0.46, -0.16]], bottomEdgeY: 0, wallZ: -0.16, defaultWall: 'placo-ba13' });
    // The wall is where the back of the cabinet ends.
    const back = Math.min(...cabinet.parts.map(({ assembledCenterM, dimensionsMm }) => assembledCenterM[2] - dimensionsMm.z / 2000));
    expect(back).toBeCloseTo(cabinet.wallMount!.wallZ, 6);
  });

  it.each([
    ['anchorsM', { anchorsM: [] }],
    ['anchorsM[0]', { anchorsM: [[0, 0.4]] }],
    ['anchorsM[0]', { anchorsM: [[0, 0, -0.16]] }],
    ['anchorsM[0]', { anchorsM: [[0, 0.46, 0.1]] }],
    ['bottomEdgeY', { bottomEdgeY: '0' }],
    ['wallZ', { wallZ: null }],
    ['defaultWall', { defaultWall: 'cardboard' }],
    ['anchorSize', { anchorSize: 'large' }],
  ])('is refused when %s is wrong', (field, wrong) => {
    const file = raw();
    Object.assign(file.wallMount, wrong);
    expect(() => parseManifest(file)).toThrow(`wallMount.${field}`);
  });

  it('goes with the tests of a wall, which need it', () => {
    const file = raw();
    delete file.wallMount;
    expect(() => parseManifest(file)).toThrow(/set-wall|wallMount/);
    const other = raw();
    other.tryIt.scenarios[0].actions[0].wall = 'cardboard';
    expect(() => parseManifest(other)).toThrow(/\.wall must be one of placo-ba13/);
    const unhung = raw();
    unhung.tryIt.scenarios[1].assertions.push({ metric: 'wallAnchorSafety', op: '>=', value: 1, label: 'Holds' });
    expect(() => parseManifest(unhung)).toThrow(/set-wall/);
  });

  it('is described by the public schema, with the four new kinds', () => {
    const schema = JSON.parse(readFileSync('spec/assembly-schema.json', 'utf8'));
    expect(schema.properties.wallMount.required).toEqual(['anchorsM', 'bottomEdgeY', 'wallZ', 'defaultWall']);
    expect(schema.$defs.wallMaterial.enum).toEqual([...WALL_MATERIAL_IDS]);
    expect(schema.$defs.hardwareItem.properties.kind.enum).toEqual(expect.arrayContaining(['molly-anchor-m5', 'fischer-duopower-8', 'lag-bolt-stud', 'molly-setting-tool']));
    expect(schema.$defs.assertion.properties.metric.enum).toContain('wallAnchorSafety');
  });
});

describe('the wall of the build', () => {
  const added = (manifest: Manifest) => manifest.bom.filter(({ name }) => !cabinet.bom.some((line) => line.name === name)).map(({ name, spec, qty }) => `${qty} × ${name}, ${spec}`);

  it('changes what is bought', () => {
    expect(Object.fromEntries(WALL_MATERIAL_IDS.map((wall) => [wall, added(withWall(cabinet, wall))]))).toEqual({
      'placo-ba13': ['2 × Molly M5 anchors, Metal, M5 × 45 mm, Ø 10 mm hole', '1 × Molly setting pliers, For M4 to M6 anchors'],
      'placo-double': ['2 × Molly M6 long anchors, Metal, M6 × 60 mm, Ø 12 mm hole', '1 × Molly setting pliers, For M4 to M6 anchors'],
      'hollow-brick': ['2 × DuoPower Ø 8 anchors, Nylon, 8 × 40 mm, with 5 × 50 mm screws, Ø 8 mm hole'],
      concrete: ['2 × DuoPower Ø 8 anchors, Nylon, 8 × 40 mm, with 5 × 50 mm screws, Ø 8 mm hole'],
      'wood-studs': ['2 × Lag bolts Ø 6 × 70, Zinc-plated steel, 6 × 70 mm, with washers, Ø 4 mm pilot hole'],
    });
    expect(bomToCsv(withWall(cabinet, 'wood-studs'))).toMatch(/Lag bolts Ø 6 × 70/);
  });

  it('buys as many anchors as there are, of the size that was chosen', () => {
    const large = withWall(cabinet, 'placo-ba13', { size: 'large', count: 3 });
    expect(added(large)).toEqual(['3 × Molly M6 anchors, Metal, M6 × 52 mm, Ø 12 mm hole', '1 × Molly setting pliers, For M4 to M6 anchors']);
    expect(large.steps.at(-1)).toMatchObject({ fasteners: '3 × Molly M6', description: expect.stringContaining('Mark the 3 holes with a level, then drill Ø 12 mm.') });
    expect(large.steps.at(-1)!.tip).toContain('one anchor holds about 20 kg straight out and 35 kg down');
    expect(large.bom.find(({ name }) => /Molly M6/.test(name))!.estCostEur).toBeCloseTo(3 * 0.6, 9);
    const plan = planOf(large);
    expect(scheduleStage(resolveTimeline(large, plan).at(-1)!, plan).groups.map(({ operations }) => groupLabel(operations, large, plan, 'metric'))).toEqual(['Drill-driver · Ø 12 mm', 'Molly M6', 'Molly setting pliers', 'Hang and tighten']);
    expect(added(withWall(cabinet, 'wood-studs', { size: 'small', count: 4 }))).toEqual(['4 × Wood screws Ø 5 × 60, Zinc-plated steel, 5 × 60 mm, Ø 3 mm pilot hole']);
    expect(added(withWall(cabinet, 'concrete', { size: 'large' }))).toEqual(['2 × DuoPower Ø 10 anchors, Nylon, 10 × 50 mm, with 7 × 60 mm screws, Ø 10 mm hole']);
    // The pliers for M6 do not take an M8.
    expect(added(withWall(cabinet, 'placo-double', { size: 'large' }))[1]).toContain('M8');
    expect(wallActLabel('drill', 'hollow-brick', 'small')).toBe('Drill-driver · Ø 6 mm');
  });

  it('spreads them evenly between the outer two, at the same height', () => {
    const at = (count?: number) => withWall(cabinet, 'placo-ba13', { count }).wallMount!.anchorsM.map(([x, y, z]) => [Number(x.toFixed(4)), y, z]);
    expect(at()).toEqual(cabinet.wallMount!.anchorsM);
    expect(at(2)).toEqual(cabinet.wallMount!.anchorsM);
    expect(at(3).map(([x]) => x)).toEqual([-0.14, 0, 0.14]);
    expect(at(4)).toEqual([[-0.14, 0.46, -0.16], [-0.0467, 0.46, -0.16], [0.0467, 0.46, -0.16], [0.14, 0.46, -0.16]]);
    expect(withWall(cabinet, 'concrete', { count: 4 }).hardware!.filter(isWallAnchor)).toHaveLength(4);
    // It starts from the file each time.
    expect(cabinet.wallMount!.anchorsM).toHaveLength(2);
    expect(cabinet.wallMount!.anchorSize).toBeUndefined();
  });

  it('keeps the low anchors of a file, and cannot spread a single one', () => {
    const low: Vec3 = [0, 0.05, -0.16];
    const other = (anchorsM: Vec3[]) => withWall({ ...cabinet, wallMount: { ...cabinet.wallMount!, anchorsM } }, 'concrete', { count: 3 }).wallMount!.anchorsM;
    expect(other([...cabinet.wallMount!.anchorsM, low])).toHaveLength(4);
    expect(other([...cabinet.wallMount!.anchorsM, low]).at(-1)).toEqual(low);
    expect(other([[0, 0.46, -0.16]])).toEqual([[0, 0.46, -0.16]]);
  });

  it('draws each size as wide as its hole', () => {
    const wide = (wall: (typeof WALL_MATERIAL_IDS)[number]) => ANCHOR_SIZES.map((size) => withWall(cabinet, wall, { size }).hardware!.find(isWallAnchor)!.stretch!.map((share) => Number(share.toFixed(3))));
    expect(wide('placo-ba13')).toEqual([[0.8, 1], [1, 1], [1.2, 1]]);
    expect(wide('concrete')).toEqual([[0.75, 0.75], [1, 1], [1.25, 1.25]]);
    expect(wide('wood-studs')).toEqual([[0.833, 0.857], [1, 1], [1.333, 1.143]]);
  });

  it('ends with one more step, whatever holds the panels together', () => {
    for (const { id } of JOINERY_TIERS) {
      const manifest = withWall(withJoinery(cabinet, id), 'concrete');
      expect(manifest.steps).toHaveLength(6);
      expect(manifest.steps.at(-1)).toMatchObject({ step: 6, title: 'Fix to the wall', partIds: [], fasteners: '2 × DuoPower Ø 8' });
      const stage = resolveTimeline(manifest, planOf(manifest)).at(-1)!;
      expect(stage).toMatchObject({ phase: 'assemble', step: 6, title: 'Fix to the wall' });
      expect(added(manifest).filter((line) => /DuoPower/.test(line))).toHaveLength(1);
    }
    // Also for a model that does not tell its own timeline.
    const plain = withWall({ ...cabinet, timeline: undefined }, 'concrete');
    expect(resolveTimeline(plain, planOf(plain)).at(-1)).toMatchObject({ step: 6, operations: [{ act: 'drill' }, { act: 'insert' }, { act: 'expand' }, { act: 'hang' }] });
  });

  it('leaves alone what is not fixed to a wall', () => {
    const nightstand = parseManifest(read('nightstand'));
    expect(withWall(nightstand, 'concrete')).toBe(nightstand);
  });

  it('puts an anchor at each place, of the kind of the wall', () => {
    const kinds = WALL_MATERIAL_IDS.map((wall) => withWall(cabinet, wall).hardware!.filter(isWallAnchor).map(({ kind, positionM }) => [kind, positionM[0]]));
    expect(kinds.map(([first]) => first![0])).toEqual(['molly-anchor-m5', 'molly-anchor-m5', 'fischer-duopower-8', 'fischer-duopower-8', 'lag-bolt-stud']);
    expect(kinds[0]!.map(([, x]) => x)).toEqual([-0.14, 0.14]);
  });

  it('has four acts, at 25, 50 and 80 percent', () => {
    const manifest = withWall(cabinet, 'placo-ba13');
    const plan = planOf(manifest);
    const schedule = scheduleStage(resolveTimeline(manifest, plan).at(-1)!, plan);
    expect(schedule.groups.map(({ startS, endS }) => [startS / WALL_S, endS / WALL_S].map((share) => Number(share.toFixed(6))))).toEqual([[0, 0.25], [0.25, 0.5], [0.5, 0.8], [0.8, 1]]);
    expect(schedule.groups.map(({ operations }) => groupLabel(operations, manifest, plan, 'metric'))).toEqual(['Drill-driver · Ø 10 mm', 'Molly M5', 'Molly setting pliers', 'Hang and tighten']);
    const brick = withWall(cabinet, 'hollow-brick');
    expect(scheduleStage(resolveTimeline(brick, plan).at(-1)!, plan).groups.map(({ operations }) => groupLabel(operations, brick, plan, 'metric'))).toEqual(['Drill-driver · Ø 8 mm', 'DuoPower Ø 8', 'Drill-driver · screw', 'Hang and tighten']);
  });
});

describe('the four acts', () => {
  it('Molly: the hole, the anchor home, the wings, the cabinet, in that order', () => {
    const at = (percent: number) => wallPose('placo-ba13', percent / 100);
    expect(at(0)).toMatchObject({ drilledMm: 0, anchor: false, expand: 0, cabinetOutM: null });
    // Through the board and into the void, but not into the board on the other side.
    expect(at(25).drilledMm).toBeGreaterThan(12.5);
    expect(at(25).drilledMm).toBeLessThan(60);
    expect(at(25).anchor).toBe(false);
    expect(at(50)).toMatchObject({ anchor: true, anchorOutMm: 0, expand: 0 });
    expect(at(65).expand).toBeGreaterThan(0.2);
    expect(at(65).expand).toBeLessThan(0.8);
    expect(at(65).tool).toBe('molly-setting-tool');
    expect(at(80)).toMatchObject({ expand: 1, cabinetOutM: null });
    expect(at(100)).toMatchObject({ expand: 1, cabinetOutM: 0, screwOutMm: 6 });
  });

  it.each(WALL_MATERIAL_IDS.flatMap((wall) => ANCHOR_SIZES.map((size) => [wall, size] as const)))('%s, %s: goes on without a jump, and never opens an anchor that is not home', (wall, size) => {
    let before = wallPose(wall, 0, size);
    for (let i = 1; i <= 1000; i++) {
      const now = wallPose(wall, i / 1000, size);
      expect(now.drilledMm).toBeGreaterThanOrEqual(before.drilledMm);
      expect(now.expand).toBeGreaterThanOrEqual(before.expand);
      if (now.expand > 0) expect(now.anchorOutMm).toBe(0);
      expect(Math.abs(now.expand - before.expand)).toBeLessThan(0.05);
      if (now.anchor && before.anchor) expect(Math.abs(now.anchorOutMm - before.anchorOutMm)).toBeLessThan(6);
      before = now;
    }
    expect(before.cabinetOutM).toBe(0);
  });

  it('squeezes the pliers twice, 14 mm each, to draw the nut by 28 mm', () => {
    const squeezes = Array.from({ length: 301 }, (_, i) => wallPose('placo-ba13', 0.5 + i / 1000).squeeze);
    const peaks = squeezes.filter((value, i) => value > 0.999 && (squeezes[i - 1] ?? 0) <= 0.999);
    expect(peaks).toHaveLength(2);
  });
});
