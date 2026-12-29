// @vitest-environment node
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { fallbackNightstand } from '../../demos/fallbackNightstand';
import { laserBox } from '../../demos/laserBox';
import { workshopStool } from '../../demos/workshopStool';
import { turnOf } from '../../scene/HardwareItems';
import { hardwareStep, parseManifest, type HardwareItem, type HardwareKind, type Manifest, type Operation } from '../assemblySchema';
import { hardwareWork, resolveTimeline, scheduleStage } from '../buildTimeline';
import { totalCostEur } from '../bomCsv';
import { planCuts } from '../cutPlan';
import { hasJoineryTiers, JOINERY_TIERS, joineryFacts, metalPieces, withJoinery, type JoineryTierId } from '../joineryTiers';
import { prepTasks } from '../prepTasks';
import { STORES } from '../storeCatalog';

const read = (id: string) => parseManifest(JSON.parse(readFileSync(`public/demos/${id}/assembly.json`, 'utf8')));
const nightstand = read('nightstand');
const cabinet = read('cabinet');
const builtIn = parseManifest(structuredClone(fallbackNightstand.manifest));
const FR = STORES[0]!;

const kinds = ({ hardware = [] }: Manifest) => {
  const counts: Partial<Record<HardwareKind, number>> = {};
  for (const { kind } of hardware) counts[kind] = (counts[kind] ?? 0) + 1;
  return counts;
};
const line = (manifest: Manifest, name: RegExp) => manifest.bom.find((one) => name.test(one.name));
const operations = (manifest: Manifest, phase?: string): Operation[] => (manifest.timeline ?? []).filter((stage) => !phase || stage.phase === phase).flatMap((stage) => stage.operations);
const tools = (manifest: Manifest) => new Set(operations(manifest, 'assemble').map(({ toolId }) => toolId));
const words = (manifest: Manifest) => JSON.stringify([manifest.steps, manifest.bom, manifest.timeline]);

it('has four tiers, from the drill to the mallet', () => {
  expect(JOINERY_TIERS.map(({ id, number, name, joint }) => [id, number, name, joint])).toEqual([
    ['easy', '01', 'Easy', 'Screws & Brackets'],
    ['flat-pack', '02', 'Flat-pack', 'Minifix 180°'],
    ['joiner', '03', 'Joiner', 'Dowels & Glue'],
    ['japanese', '04', 'Japanese', 'Wood-only'],
  ]);
});

it('is offered for panels held by dowels or screws, and not for what is printed, lasered or already mortised', () => {
  expect([nightstand, cabinet, builtIn].map(hasJoineryTiers)).toEqual([true, true, true]);
  expect([laserBox.manifest, workshopStool.manifest].map(hasJoineryTiers)).toEqual([false, false]);
});

it('leaves the model as its maker drew it in the third tier', () => {
  expect(withJoinery(nightstand, 'joiner')).toBe(nightstand);
});

describe.each([['the nightstand', nightstand], ['the built-in nightstand', builtIn], ['the wall cabinet', cabinet]])('%s', (_, manifest) => {
  const tier = (id: JoineryTierId) => withJoinery(manifest, id);

  it.each(['easy', 'flat-pack', 'japanese'] as const)('still follows the contract in the %s tier: every tool lands on wood, no hole comes out', (id) => {
    expect(() => parseManifest(structuredClone(tier(id)))).not.toThrow();
    expect(tier(id).steps.map(({ step }) => step)).toEqual(manifest.steps.map(({ step }) => step));
    expect(tier(id).parts).toBe(manifest.parts);
    expect(new Set(tier(id).hardware!.map((item) => item.id)).size).toBe(tier(id).hardware!.length);
  });

  it('is screwed together with brackets and one drill', () => {
    const easy = tier('easy');
    expect(kinds(easy)['corner-bracket-30']).toBeGreaterThanOrEqual(8);
    expect(kinds(easy)['wood-screw-4x40']).toBeGreaterThan(0);
    expect(kinds(easy)['dowel-8x40']).toBeUndefined();
    expect([...tools(easy)]).toEqual(['drill-driver']);
    expect(line(easy, /bracket/i)!.qty).toBe(kinds(easy)['corner-bracket-30']);
    expect(line(easy, /dowel|glue/i)).toBeUndefined();
  });

  it('is locked by cams that a screwdriver turns by half a turn, and comes apart again', () => {
    const flat = tier('flat-pack');
    const cams = flat.hardware!.filter(({ kind }) => kind === 'cam-lock-15');
    expect(cams.length).toBeGreaterThanOrEqual(8);
    expect(line(flat, /minifix/i)!.qty).toBe(cams.length);
    expect(line(flat, /glue/i)).toBeUndefined();
    expect(operations(flat, 'prep').filter((one) => one.kind === 'drill' && one.diameterMm === 15 && /forstner/i.test(one.callout!))).toHaveLength(cams.length);
    // One turn of the screwdriver for each cam, and no more glue or clamps.
    const turns = operations(flat, 'assemble').filter((one) => one.toolId === 'screwdriver');
    expect(turns.map((one) => 'hardwareId' in one && one.hardwareId).sort()).toEqual(cams.map(({ id }) => id).sort());
    for (const tool of ['wood-glue', 'bar-clamp', 'mallet'] as const) expect(tools(flat).has(tool)).toBe(false);
    expect(joineryFacts(flat, 'flat-pack').demountable).toMatch(/^100 %/);
  });

  it('has not one piece of metal, not one screw and no glue in the Japanese tier', () => {
    const wood = tier('japanese');
    // Only a door keeps its steel: its two hinges, and their screws.
    const hinges = manifest.hardware!.filter(({ kind }) => kind === 'cup-hinge-35');
    expect(metalPieces(wood)).toEqual(hinges);
    expect(Object.keys(kinds(wood)).sort()).toEqual([...(hinges.length > 0 ? ['cup-hinge-35'] : []), 'drawbore-peg', 'wood-wedge-key']);
    expect(line(wood, /screw|glue|slides|minifix|bracket|dowel/i)).toBeUndefined();
    expect(line(wood, /wedge/i)!.qty).toBe(kinds(wood)['wood-wedge-key']);
    expect(line(wood, /peg/i)!.qty).toBe(kinds(wood)['drawbore-peg']);
    const joints = operations(wood, 'assemble').filter((one) => !/hinge/i.test(one.callout ?? ''));
    expect(new Set(joints.map(({ toolId }) => toolId))).toEqual(new Set(['mallet']));
    const said = wood.steps.flatMap(({ description, fasteners = '', tip = '' }) => [...description.split(/(?<=\.)\s/), fasteners, tip]).filter((text) => !/hinge/i.test(text));
    expect(said.join(' ')).not.toMatch(/glue|screw|clamp|dowel/i);
  });

  it('puts each cam flush in the inner face of one panel, its bolt in the next one', () => {
    for (const item of tier('flat-pack').hardware!.filter(({ kind }) => kind === 'cam-lock-15')) {
      const place = (x: number, y: number) => new Vector3(x, y, 0).multiplyScalar(0.001).applyQuaternion(turnOf(item)).add(new Vector3(...item.positionM));
      const inside = (at: Vector3) => manifest.parts.filter(({ assembledCenterM, dimensionsMm }) =>
        (['x', 'y', 'z'] as const).every((axis, i) => Math.abs(at[axis] - assembledCenterM[i]!) <= dimensionsMm[axis] / 2000 + 1e-6)).map(({ id }) => id);
      const [cam, bolt] = [inside(place(0, -6)), inside(place(27, -8))];
      expect(cam, item.id).toEqual([item.attachToPartId]);
      expect(bolt, item.id).toHaveLength(1);
      expect(bolt, item.id).not.toEqual(cam);
      // Over the face, there is air.
      expect(inside(place(0, 2)), item.id).toEqual([]);
    }
  });

  it('changes what is bought, what is drilled, the tools and the price', () => {
    const all = JOINERY_TIERS.map(({ id }) => tier(id));
    const differ = (of: (one: Manifest) => unknown) => expect(new Set(all.map((one) => JSON.stringify(of(one)))).size).toBe(4);
    differ(kinds);
    differ(({ bom }) => bom);
    differ((one) => operations(one, 'prep'));
    differ((one) => [...tools(one)].sort());
    differ(totalCostEur);
    differ((one) => prepTasks(one, FR));
    expect(new Set(JOINERY_TIERS.map(({ id }, i) => JSON.stringify(joineryFacts(all[i]!, id)))).size).toBe(4);
  });
});

describe.each([['nightstand', nightstand], ['cabinet', cabinet]])('the %s without a `step` on its hardware', (_, manifest) => {
  const bare: Manifest = { ...manifest, hardware: manifest.hardware!.map(({ step: _step, ...item }) => item) };
  const flat = withJoinery(bare, 'flat-pack');
  const plan = planCuts(flat, FR);
  const cams = flat.hardware!.filter(({ kind }) => kind === 'cam-lock-15');

  it('still turns every cam by a half turn, at the step of the fastener it replaces', () => {
    expect(cams.length).toBeGreaterThanOrEqual(8);
    for (const cam of cams) {
      const replaced = bare.hardware!.find(({ id }) => cam.id === `cam-${id}`)!;
      const step = hardwareStep(bare, replaced);
      expect(hardwareStep(flat, cam), cam.id).toBe(step);
      const stage = resolveTimeline(flat, plan).find((one) => one.phase === 'assemble' && one.step === step)!;
      const schedule = scheduleStage(stage, plan);
      const work = hardwareWork(flat, stage, schedule);
      const span = work.spans.get(cam.id);
      expect(span, cam.id).toBeDefined();
      expect([work.share(cam.id, span!.startS), work.share(cam.id, span!.endS)]).toEqual([0, 1]);
    }
  });

  it('says so in the words of that step', () => {
    for (const { step, description, fasteners } of flat.steps) {
      const here = cams.filter((cam) => hardwareStep(flat, cam) === step).length;
      expect(description.includes('half a turn'), `step ${step}`).toBe(here > 0);
      if (here > 0) expect(fasteners).toContain(`${here} × Minifix cam lock 15 mm`);
    }
  });

  it.each(['easy', 'flat-pack', 'japanese'] as const)('loses no work of the %s tier', (id) => {
    const acts = (one: Manifest) => operations(withJoinery(one, id), 'assemble').filter(({ kind }) => kind === 'fasten').length;
    expect(acts(bare)).toBe(acts(manifest));
  });

  it('takes the step of the panel when a fastener does not say its part either', () => {
    const loose = withJoinery({ ...bare, hardware: bare.hardware!.map(({ attachToPartId, ...item }) => (item.kind === 'dowel-8x40' ? item : { ...item, attachToPartId })) }, 'flat-pack');
    const turned = operations(loose, 'assemble').flatMap((one) => (one.kind === 'fasten' && one.toolId === 'screwdriver' ? [one.hardwareId] : []));
    expect(turned.sort()).toEqual(loose.hardware!.filter(({ kind }) => kind === 'cam-lock-15').map(({ id }) => id).sort());
  });
});

describe('the nightstand, tier by tier', () => {
  it('counts its metal pieces: none in the Japanese one', () => {
    const count = (id: JoineryTierId) => metalPieces(withJoinery(nightstand, id)).length;
    // 21 screws and two slides.
    expect(count('joiner')).toBe(23);
    expect(count('easy')).toBeGreaterThan(count('joiner'));
    expect(count('flat-pack')).toBeGreaterThan(0);
    expect(count('japanese')).toBe(0);
  });

  it('locks both ends of each tenon of the shelf: a key outside, and a peg from the front or the back edge', () => {
    const wood = withJoinery(nightstand, 'japanese').hardware!.filter(({ step }) => step === 3);
    const at = (kind: HardwareKind) => wood.filter((item) => item.kind === kind).map(({ positionM: [x, , z] }) => [Math.sign(x), Math.sign(z)].join());
    expect(at('wood-wedge-key').sort()).toEqual(['-1,-1', '-1,1', '1,-1', '1,1']);
    expect(at('drawbore-peg').sort()).toEqual(at('wood-wedge-key').sort());
    for (const { kind, positionM: [x, y] } of wood) {
      if (kind !== 'wood-wedge-key') continue;
      // Against the outer face of the side, through the middle of the shelf.
      expect(Math.abs(x)).toBeCloseTo(0.217, 4);
      expect(y).toBeCloseTo(0.327, 4);
    }
  });

  it('says how in the words of each tier, and leaves nothing of the others behind', () => {
    const said = (id: JoineryTierId, step: number) => withJoinery(nightstand, id).steps[step - 1]!.description;
    expect(said('flat-pack', 3)).toBe('Slide the shelf in from the front until it sits 6 mm behind the front edges. Screw the bolts in. Push the boards together, then give each of the 4 cams half a turn.');
    expect(said('japanese', 1)).toBe('Lower the bottom panel onto the four oak legs, feet pointing outwards. Fit the joints dry, then drive 4 oak keys in with the mallet.');
    expect(said('easy', 1)).toBe(nightstand.steps[0]!.description);
  });

  it('hangs its drawer on oak pegs when it has no slides', () => {
    const wood = withJoinery(nightstand, 'japanese');
    const runners = wood.hardware!.filter(({ id }) => id.startsWith('runner-'));
    expect(runners.length).toBeGreaterThanOrEqual(4);
    // Each one goes through the side, over the gap and into the side of the drawer.
    for (const { positionM: [x, y], attachToPartId } of runners) {
      expect(attachToPartId).toMatch(/^side-/);
      expect(Math.abs(x) - 0.024).toBeLessThan(0.1795 - 0.008);
      expect(Math.abs(y - 0.417)).toBeLessThan(0.065);
    }
    expect(words(wood)).not.toMatch(/slides/i);
  });

  it('turns every cam from 0 to a half turn while the screwdriver is on it, and draws the two boards together', () => {
    const flat = withJoinery(nightstand, 'flat-pack');
    const plan = planCuts(flat, FR);
    const stage = resolveTimeline(flat, plan).find(({ step }) => step === 5)!;
    const schedule = scheduleStage(stage, plan);
    const work = hardwareWork(flat, stage, schedule);
    const cams = flat.hardware!.filter((item: HardwareItem) => item.kind === 'cam-lock-15' && item.step === 5);
    expect(cams.length).toBe(4);
    const start = Math.min(...cams.map(({ id }) => work.spans.get(id)!.startS));
    const end = schedule.durationS;
    for (const { id } of cams) {
      expect(work.share(id, start)).toBe(0);
      expect(work.share(id, end)).toBe(1);
      const { startS, endS } = work.spans.get(id)!;
      expect(work.share(id, (startS + endS) / 2)).toBeGreaterThan(0.2);
      expect(work.share(id, (startS + endS) / 2)).toBeLessThan(0.8);
    }
    // The top hangs 8 mm over the sides, and comes down with each cam.
    const gap = (at: number) => work.gap('top-panel', at)[1];
    expect(gap(start)).toBeCloseTo(0.008, 6);
    const halfway = gap((start + end) / 2);
    expect(halfway).toBeGreaterThan(0.001);
    expect(halfway).toBeLessThan(0.007);
    expect(gap(end)).toBeCloseTo(0, 9);
    expect(work.gap('side-left', start)).toEqual([0, 0, 0]);
  });
});
