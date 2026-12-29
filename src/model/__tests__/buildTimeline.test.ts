// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { CLASSCAD_NIGHTSTAND, nightstandTimeline } from '../../demos/nightstandTimeline';
import { parseManifest, type Manifest, type Operation, type TimelineStage } from '../assemblySchema';
import { groupLabel, operationGroups, phasesOf, resolveTimeline, scheduleStage } from '../buildTimeline';
import { planCuts } from '../cutPlan';
import { STORES, type Store } from '../storeCatalog';

const bundleJson = () => JSON.parse(readFileSync('public/demos/nightstand/assembly.json', 'utf8'));
const bundle = parseManifest(bundleJson());
const builtIn = parseManifest(structuredClone(fallbackNightstand.manifest));
const FR = STORES[0]!;
const US = STORES[1]!;
const without = (manifest: Manifest): Manifest => ({ ...manifest, timeline: undefined });
const timelineOf = (manifest: Manifest) => resolveTimeline(manifest, planCuts(manifest, FR));
const operations = (stages: TimelineStage[]) => stages.flatMap((stage) => stage.operations);
const holes = (stages: TimelineStage[]) =>
  operations(stages).filter((one): one is Extract<Operation, { kind: 'drill' | 'hole-saw' }> => one.kind === 'drill' || one.kind === 'hole-saw');

describe('the contract', () => {
  const change = (edit: (timeline: any[]) => void) => {
    const json = bundleJson();
    edit(json.timeline);
    return () => parseManifest(json);
  };
  const prep = (timeline: any[]) => timeline.find((stage) => stage.phase === 'prep').operations;
  const drill = (timeline: any[]) => prep(timeline).find((one: Operation) => one.kind === 'drill');

  it('still takes a manifest without a timeline', () => {
    const json = bundleJson();
    delete json.timeline;
    expect(parseManifest(json).timeline).toBeUndefined();
  });

  it('names the field that is wrong', () => {
    expect(change((t) => (t[0].phase = 'paint'))).toThrow(/timeline\[0\]\.phase must be one of stock, cut, prep, assemble/);
    expect(change((t) => (t[0].operations[0].kind = 'weld'))).toThrow(/timeline\[0\]\.operations\[0\]\.kind/);
    expect(change((t) => (t[1].operations[0].toolId = 'mallet'))).toThrow(/timeline\[1\]\.operations\[0\]\.toolId/);
    expect(change((t) => (drill(t).partId = 'ghost'))).toThrow(/ghost/);
    expect(change((t) => (drill(t).diameterMm = -8))).toThrow(/diameterMm/);
    expect(change((t) => (drill(t).normal = [0, 2, 0]))).toThrow(/normal/);
    expect(change((t) => (t[4].step = 99))).toThrow(/timeline\[4\]\.step/);
    expect(change((t) => (t[4].camera = { position: [0, 1] }))).toThrow(/camera\.position/);
  });

  it('refuses a hole outside of its part, off its face or deeper than the part', () => {
    expect(change((t) => (drill(t).atLocalM[0] = 0.5))).toThrow(/atLocalM/);
    expect(change((t) => (drill(t).atLocalM[2] *= 0.5))).toThrow(/atLocalM must be on the face/);
    expect(change((t) => (prep(t).find((one: any) => one.partId === 'top-panel').depthMm = 25))).toThrow(/depthMm/);
  });

  it('refuses a hole whose tip comes out of the wood, on any side', () => {
    const bottomEdge = (t: any[]) => prep(t).find((one: any) => one.partId === 'side-left' && one.normal[1] === -1);
    // From the middle of the edge, 17.4 mm sideways in a side of which 9 mm are left.
    expect(change((t) => Object.assign(bottomEdge(t), { atLocalM: [0, -0.182, 0], normal: [0.6, -0.8, 0], depthMm: 29 }))).toThrow(/depthMm.*side-left/);
    // The tip stays in the wood, not the side of the Ø 8 mm bit.
    expect(change((t) => Object.assign(bottomEdge(t), { atLocalM: [0, -0.182, 0], normal: [0.28, -0.96, 0], depthMm: 29 }))).toThrow(/depthMm/);
    expect(change((t) => Object.assign(bottomEdge(t), { atLocalM: [0, -0.182, 0], normal: [0.1, -0.99499, 0], depthMm: 29 }))).not.toThrow();
  });

  it('refuses 19 mm in a panel of 18 mm, also from a point drawn just above its face', () => {
    const through = (t: any[]) => prep(t).find((one: any) => one.partId === 'bottom-panel' && one.depthMm === 18);
    expect(change((t) => (through(t).depthMm = 18))).not.toThrow();
    expect(change((t) => (through(t).depthMm = 19))).toThrow(/depthMm.*bottom-panel/);
    expect(change((t) => Object.assign(through(t), { depthMm: 19, atLocalM: [through(t).atLocalM[0], 0.0099, through(t).atLocalM[2]] }))).toThrow(/depthMm/);
  });

  it('refuses a clamp that is not set to its parts, and an operation in the wrong phase', () => {
    const clamp = (t: any[]) => t.flatMap((stage) => stage.operations).find((one) => one.kind === 'clamp');
    expect(change((t) => (clamp(t).spanMm = 300))).toThrow(/spanMm/);
    expect(change((t) => t[0].operations.push(drill(t)))).toThrow(/not in the stock phase/);
  });

  it('keeps the phases in the order of the work, with every step once', () => {
    expect(change((t) => t.reverse())).toThrow(/phase/);
    expect(change((t) => t.pop())).toThrow(/every step/);
  });
});

describe.each([['the ClassCAD bundle', bundle], ['the built-in model', builtIn]])('the timeline of %s', (_, manifest) => {
  const timeline = timelineOf(manifest);

  it('goes through 11 stages, from the boards to the finished piece', () => {
    expect(timeline.map(({ phase }) => phase)).toEqual(['stock', 'cut', 'cut', 'prep', ...Array(7).fill('assemble')]);
    expect(timeline.slice(4).map(({ step }) => step)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('drills every hole inside of its part', () => {
    const all = holes(timeline);
    expect(all.length).toBeGreaterThan(30);
    for (const hole of all) {
      const { dimensionsMm: size } = manifest.parts.find(({ id }) => id === hole.partId)!;
      const half = [size.x / 2, size.y / 2, size.z / 2];
      const axis = hole.normal.findIndex((value) => Math.abs(value) > 0.9);
      hole.atLocalM.forEach((value, i) => {
        // The hole saw opens the edge of the front, so only its middle is on the wood.
        const margin = i !== axis && hole.kind === 'drill' ? hole.diameterMm / 2 : 0;
        expect(Math.abs(value * 1000) + margin).toBeLessThanOrEqual(half[i]! + 0.05);
      });
      expect(hole.depthMm).toBeLessThanOrEqual(half[axis]! * 2);
    }
  });

  it('puts the two holes of every dowel face to face', () => {
    const world = holes(timeline)
      .filter(({ diameterMm }) => diameterMm === 8)
      .map((hole) => {
        const { assembledCenterM } = manifest.parts.find(({ id }) => id === hole.partId)!;
        return { ...hole, at: hole.atLocalM.map((value, i) => value + assembledCenterM[i]!) };
      });
    const dowels = manifest.bom.find(({ name }) => name === 'Dowels')!;
    expect(world).toHaveLength(dowels.qty * 2);
    for (const hole of world) {
      const facing = world.filter((other) => other !== hole && Math.hypot(...other.at.map((value, i) => value - hole.at[i]!)) < 1e-3);
      expect(facing).toHaveLength(1);
      expect(facing[0]!.normal.map((value, i) => value + hole.normal[i]!)).toEqual([0, 0, 0]);
      // Together they hold a 40 mm dowel.
      expect(facing[0]!.depthMm + hole.depthMm).toBeGreaterThanOrEqual(40);
    }
  });

  it('screws the drawer box together before it goes in, through the holes of its sides', () => {
    const drawerBox = timeline.find(({ step }) => step === 6)!;
    const screws = drawerBox.operations.filter((one) => one.kind === 'fasten' && one.toolId === 'drill-driver' && one.partId.startsWith('drawer-'));
    const bored = holes(timeline).filter(({ partId, diameterMm }) => /^drawer-(left|right)$/.test(partId) && diameterMm === 4);
    const places = (all: Operation[]) => all.map((one) => 'atLocalM' in one && [one.partId, one.atLocalM, one.normal]);
    expect(screws).toHaveLength(4);
    expect(places(screws)).toEqual(places(bored));
    expect(screws.every((one) => 'beforeInsert' in one && one.beforeInsert)).toBe(true);
    // The box waits outside in one piece: the screws of the sides find the back.
    const waits = (id: string) => manifest.parts.find((part) => part.id === id)!.insertOffsetM;
    expect(waits('drawer-back')).toEqual(waits('drawer-left'));
    expect(waits('drawer-back')).toEqual(waits('drawer-right'));
  });

  it('opens the finger pull with a Ø 32 mm hole saw and clamps the carcass at 420 mm', () => {
    expect(holes(timeline).filter(({ kind }) => kind === 'hole-saw')).toMatchObject([{ partId: 'drawer-front', diameterMm: 32, depthMm: 18 }]);
    expect(operations(timeline).some((one) => one.kind === 'clamp' && one.spanMm === 420)).toBe(true);
  });
});

it('drives every wood screw of the bill of materials of the bundle', () => {
  const screws = operations(bundle.timeline!).filter((one) => one.kind === 'fasten' && one.toolId === 'drill-driver' && !/slides/i.test(one.callout!));
  expect(screws).toHaveLength(bundle.bom.find(({ name }) => name === 'Wood screws')!.qty);
});

it('writes in the bundle what the demo declares', () => {
  expect(bundleJson().timeline).toEqual(JSON.parse(JSON.stringify(nightstandTimeline(CLASSCAD_NIGHTSTAND))));
});

describe('without a timeline', () => {
  it('makes one from the cut plan, the preparation and the steps, and it follows the contract', () => {
    const timeline = timelineOf(without(bundle));
    expect(timeline.map(({ phase }) => phase)).toEqual(['stock', 'cut', 'cut', 'prep', ...Array(7).fill('assemble')]);
    const kinds = new Set(operations(timeline).map(({ kind }) => kind));
    expect(kinds).toEqual(new Set(['layout-stock', 'saw-cut', 'hole-saw', 'sand', 'fasten', 'clamp']));
    expect(() => parseManifest({ ...without(bundle), timeline })).not.toThrow();
  });

  it('fills in only the phases that were left out', () => {
    const own = bundle.timeline!.filter(({ phase }) => phase === 'prep');
    const timeline = timelineOf({ ...bundle, timeline: own });
    expect(timeline).toHaveLength(11);
    expect(timeline[3]).toBe(own[0]);
  });

  it('has nothing to saw when no board is right, and nothing at all without steps', () => {
    const steel = without({
      ...bundle,
      materials: Object.fromEntries(Object.entries(bundle.materials).map(([id, one]) => [id, { ...one, name: 'Steel' }])),
      parts: bundle.parts.map((part) => ({ ...part, notes: undefined })),
      steps: [],
    });
    expect(timelineOf(steel)).toEqual([]);
  });
});

describe('the schedule', () => {
  const plan = planCuts(bundle, FR);

  it('runs through every stage without a hole in time, stock → cut → prep → assemble', () => {
    let last = 0;
    for (const stage of timelineOf(bundle)) {
      expect(phasesOf(bundle).indexOf(stage.phase)).toBeGreaterThanOrEqual(last);
      last = phasesOf(bundle).indexOf(stage.phase);
      const { groups, durationS } = scheduleStage(stage, plan);
      let clock = 0;
      for (const { startS, endS } of groups) {
        expect(startS).toBeGreaterThanOrEqual(clock);
        expect(endS).toBeGreaterThan(startS);
        clock = endS;
      }
      expect(durationS).toBeGreaterThanOrEqual(clock);
    }
  });

  it('spreads the glue before the piece comes in, and drives the screws after', () => {
    const shelf = timelineOf(bundle).find(({ step }) => step === 3)!;
    const { groups, enterS } = scheduleStage(shelf, plan);
    for (const { operations: [first], startS, endS } of groups) {
      if (first!.toolId === 'wood-glue') expect(endS).toBeLessThanOrEqual(enterS);
      else expect(startS).toBeGreaterThan(enterS);
    }
  });

  it('counts the holes of one set-up, in the units of the store', () => {
    const prep = timelineOf(bundle)[3]!;
    const group = operationGroups(prep).find(([first]) => first!.kind === 'drill' && first!.partId === 'side-left')!;
    expect(group).toHaveLength(3);
    expect(groupLabel(group, bundle, plan, 'metric')).toBe('Drill-driver · Ø 8 × 29 mm · 3 holes');
    expect(groupLabel(group, bundle, planCuts(bundle, US), 'imperial')).toBe('Drill-driver · Ø 5/16" × 1 1/8" · 3 holes');
  });

  it('never goes deeper than the board of the store: a hole through ½" is 11.5 mm, not 15', () => {
    const labels = (partId: string, store: Store) =>
      operationGroups(timelineOf(bundle)[3]!)
        .filter(([first]) => first!.kind !== 'sand' && 'partId' in first! && first!.partId === partId)
        .map((group) => groupLabel(group, bundle, planCuts(bundle, store), store.system));
    expect(labels('drawer-left', FR)).toEqual(['Drill-driver · Ø 8 × 29 mm · 2 holes', 'Drill-driver · Ø 4 × 15 mm · 2 holes']);
    expect(labels('drawer-left', US)).toEqual(['Drill-driver · Ø 5/16" × 1 1/8" · 2 holes', 'Drill-driver · Ø 3/16" · Through · 11.5 mm / ½" · 2 holes']);
    // A ¾" board is a little thicker than the model: through is through there too. A blind hole keeps its depth.
    expect(labels('bottom-panel', US)).toEqual(['Drill-driver · Ø 5/16" × 1/2" · 6 holes', 'Drill-driver · Ø 3/16" · Through · 18.3 mm / ¾" · 8 holes']);
  });
});
