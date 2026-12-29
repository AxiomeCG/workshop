// @vitest-environment node
import { readFileSync } from 'node:fs';
import { Box3, Ray, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { parseManifest } from '../../model/assemblySchema';
import { groupTiming, operationGroups, resolveTimeline } from '../../model/buildTimeline';
import { planCuts } from '../../model/cutPlan';
import { STORES } from '../../model/storeCatalog';
import { JOINERY_TIERS, withJoinery } from '../../model/joineryTiers';
import { headOf } from '../HardwareItems';
import { BIT, markingLine } from '../PrepScene';
import { shotOf } from '../stageCamera';
import { isBored, onBench, partOf, setUpFor } from '../setUp';
import { chipAt, chipReachM, CHIPS, grainAt, GRAINS, groundAround, pencilShare, scrapHalf } from '../WorkshopFx';

const flat = () => 0;

describe('the chips of the drill', () => {
  it('are 24, come out one after the other while the bit goes down, and stay around the hole', () => {
    expect(CHIPS).toBe(24);
    const out = (sinceS: number) => Array.from({ length: CHIPS }, (_, i) => chipAt(i, sinceS, 0.5, 0.004, flat)).filter(Boolean).length;
    expect(out(-0.01)).toBe(0);
    expect(out(0.25)).toBeGreaterThan(8);
    expect(out(0.25)).toBeLessThan(16);
    expect(out(0.5)).toBe(24);
    for (let i = 0; i < CHIPS; i++) {
      const [down, later] = [chipAt(i, 1.2, 0.5, 0.004, flat)!, chipAt(i, 30, 0.5, 0.004, flat)!];
      expect(later).toEqual(down);
      expect(down.at.y).toBeCloseTo(0.0016, 9);
      // Next to the hole, never in it.
      expect(Math.hypot(down.at.x, down.at.z)).toBeGreaterThan(0.004);
      expect(Math.hypot(down.at.x, down.at.z)).toBeLessThan(0.045);
    }
  });

  it('fly up first, and fall on what is there: the piece, or the scrap board beside it', () => {
    const beside = (x: number) => (x > 0 ? 0 : -0.018);
    for (let i = 0; i < CHIPS; i++) {
      const start = (i / CHIPS) * 0.5;
      expect(chipAt(i, start + 0.07, 0.5, 0.004, flat)!.at.y).toBeGreaterThan(0.015);
      const { at } = chipAt(i, 5, 0.5, 0.004, beside)!;
      expect(at.y).toBeCloseTo(beside(at.x) + 0.0016, 9);
    }
  });
});

describe.each(['nightstand', 'cabinet'])('the chips on the bench of the %s', (id) => {
  const manifest = parseManifest(JSON.parse(readFileSync(`public/demos/${id}/assembly.json`, 'utf8')));

  it.each(JOINERY_TIERS.map(({ id: tier }) => tier))('all lie whole on the piece or on the scrap board when the picture stops, in the %s tier', (tier) => {
    const model = withJoinery(manifest, tier);
    const plan = planCuts(model, STORES[0]!);
    const prep = resolveTimeline(model, plan).find(({ phase }) => phase === 'prep')!;
    let holes = 0;
    for (const one of prep.operations) {
      if (!('depthMm' in one)) continue;
      holes++;
      const setUp = setUpFor(one, model.parts.find(({ id: part }) => part === one.partId)!);
      const hole = onBench(setUp, one.atLocalM);
      const ground = groundAround(setUp, hole, one.diameterMm);
      const half = chipReachM(one.diameterMm);
      const scrap = scrapHalf(setUp.size);
      // The clock stops at the end of the last hole of a set-up: nothing may still be in the air.
      const { actS } = groupTiming([one], plan);
      const stopS = actS * (1 - BIT.in) - 1e-3;
      for (let i = 0; i < CHIPS; i++) {
        const { at } = chipAt(i, stopS, actS * BIT.down, one.diameterMm / 2000, ground)!;
        const x = Math.abs(hole.x + at.x - setUp.center.x);
        const z = Math.abs(hole.z + at.z - setUp.center.z);
        const onPiece = x + half <= setUp.size.x / 2 + 1e-9 && z + half <= setUp.size.z / 2 + 1e-9;
        const besideIt = x - half >= setUp.size.x / 2 - 1e-9 || z - half >= setUp.size.z / 2 - 1e-9;
        const onScrap = besideIt && x + half <= scrap[0] + 1e-9 && z + half <= scrap[1] + 1e-9;
        expect(onPiece || onScrap, `${one.partId}, chip ${i}`).toBe(true);
        expect(at.y).toBeCloseTo((onPiece ? 0 : -setUp.size.y) + 0.0016, 9);
      }
    }
    expect(holes).toBeGreaterThan(8);
  });
});

it('throws the sawdust behind the blade, and never into the wood', () => {
  for (let i = 0; i < GRAINS; i++) {
    for (const clock of [0, 0.4, 3.7]) {
      const { at, size } = grainAt(i, clock);
      expect(at.x).toBeLessThan(-0.05);
      expect(at.y).toBeGreaterThan(0);
      expect(size).toBeGreaterThanOrEqual(0);
    }
  }
});

it('draws the pencil line from one end to the other, and never back', () => {
  const shares = Array.from({ length: 21 }, (_, i) => pencilShare(i / 20));
  expect([shares[0], shares[20]]).toEqual([0, 1]);
  expect([...shares].sort((a, b) => a - b)).toEqual(shares);
});

it.each(['nightstand', 'cabinet'])('marks every hole of the %s on the wood, through the holes it drills', (id) => {
  const manifest = parseManifest(JSON.parse(readFileSync(`public/demos/${id}/assembly.json`, 'utf8')));
  const prep = resolveTimeline(manifest, planCuts(manifest, STORES[0]!)).find(({ phase }) => phase === 'prep')!;
  const bored = operationGroups(prep).filter(([first]) => isBored(first!));
  expect(bored.length).toBeGreaterThan(3);
  let rested = 0;
  for (const group of bored) {
    const setUp = setUpFor(group[0] as Parameters<typeof setUpFor>[0], manifest.parts.find(({ id: one }) => one === partOf(group))!);
    const holes = group.flatMap((one) => ('atLocalM' in one ? [onBench(setUp, one.atLocalM)] : []));
    const { from, to, on, restM } = markingLine(holes, setUp, (group[0] as { diameterMm: number }).diameterMm / 2000);
    expect(on.length).toBeGreaterThan(0);
    const along = to.clone().sub(from).normalize();
    for (const hole of on) expect(hole.clone().sub(from).cross(along).length()).toBeLessThan(0.0011);
    for (const end of [from, to]) {
      const off = end.clone().sub(setUp.center);
      expect(Math.abs(off.x)).toBeLessThanOrEqual(setUp.size.x / 2 + 1e-6);
      expect(Math.abs(off.z)).toBeLessThanOrEqual(setUp.size.z / 2 + 1e-6);
    }
    expect(new Vector3().subVectors(to, from).length()).toBeGreaterThan(0.005);
    if (restM === null) continue;
    rested++;
    // Put down on the wood, and no bit goes through the ruler.
    const behind = new Vector3(0, 1, 0).cross(along);
    for (const hole of holes) {
      const by = hole.clone().sub(from).dot(behind);
      expect(by < restM - 0.004 || by > restM + 0.028 + 0.004).toBe(true);
    }
  }
  expect(rested).toBeGreaterThan(0);
});

describe.each(['nightstand', 'cabinet'])('the close-up of a cam of the %s', (id) => {
  const manifest = withJoinery(parseManifest(JSON.parse(readFileSync(`public/demos/${id}/assembly.json`, 'utf8'))), 'flat-pack');
  const plan = planCuts(manifest, STORES[0]!);
  const turning = resolveTimeline(manifest, plan).flatMap((stage) =>
    stage.phase === 'assemble' ? operationGroups(stage).flatMap((group, i) => (group[0]!.toolId === 'screwdriver' ? [{ stage, group, i }] : [])) : [],
  );

  it('sees the slot, with no board in between; what the front of a drawer hides is seen from afar', () => {
    const near = turning.filter(({ stage, i }) => shotOf(manifest, plan, stage, i).bounds);
    expect(near.length).toBeGreaterThan(2);
    const far = turning.filter((one) => !near.includes(one)).map(({ stage }) => manifest.steps.find(({ step }) => step === stage.step)!.partIds);
    for (const partIds of far) expect(partIds).toContain('drawer-front');
    for (const { stage, group, i } of near) {
      const { bounds, direction } = shotOf(manifest, plan, stage, i);
      const heads = group.map((one) => headOf(manifest.hardware!.find((item) => 'hardwareId' in one && item.id === one.hardwareId)!));
      const front = heads.reduce((best, one) => (one.at.z > best.at.z ? one : best));
      expect(bounds!.containsPoint(front.at)).toBe(true);
      expect(direction!.dot(front.normal)).toBeGreaterThan(0.1);
      // From the slot to the eye, through what is there at this step.
      const here = new Set(manifest.steps.filter(({ step }) => step <= stage.step!).flatMap(({ partIds }) => partIds));
      const ray = new Ray(front.at.clone().addScaledVector(front.normal, 0.002), direction!);
      const inTheWay = manifest.parts.filter((part) => {
        const size = new Vector3(part.dimensionsMm.x, part.dimensionsMm.y, part.dimensionsMm.z).multiplyScalar(0.001);
        return here.has(part.id) && ray.intersectsBox(new Box3().setFromCenterAndSize(new Vector3(...part.assembledCenterM), size));
      });
      expect(inTheWay.map(({ id: part }) => part), `${stage.title}, ${i}`).toEqual([]);
    }
  });

  it('waits for the boards: until then the whole piece is in the picture', () => {
    const { stage, i } = turning[0]!;
    expect(shotOf(manifest, plan, stage, i, false).bounds).toBeNull();
  });
});
