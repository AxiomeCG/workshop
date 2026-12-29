import { act, createRoot, extend, type ReconcilerRoot } from '@react-three/fiber';
import * as THREE from 'three';
import { Box3, LineSegments, Mesh, Vector3, type BufferGeometry, type Material, type Object3D, type WebGLRenderer } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupTiming, resolveTimeline, scheduleStage } from '../../model/buildTimeline';
import { withJoinery } from '../../model/joineryTiers';
import type { Operation, TimelineStage } from '../../model/assemblySchema';
import { planCuts } from '../../model/cutPlan';
import { builtInAssembly } from '../../model/loadAssembly';
import { STORES } from '../../model/storeCatalog';
import { TimelineBuildScene, type StageView } from '../TimelineBuildScene';
import { tagSide } from '../ToolAtWork';

extend(THREE as unknown as Parameters<typeof extend>[0]);

const canvas = document.createElement('canvas');
const renderer = {
  domElement: canvas,
  render() {},
  setPixelRatio() {},
  setSize() {},
  dispose() {},
  forceContextLoss() {},
  shadowMap: {},
  xr: { addEventListener() {}, removeEventListener() {} },
} as unknown as WebGLRenderer;

const assembly = builtInAssembly();
const { manifest } = assembly;
const setting = (storeIndex: number) => {
  const store = STORES[storeIndex]!;
  const plan = planCuts(manifest, store);
  return { plan, system: store.system, timeline: resolveTimeline(manifest, plan) };
};
const FR = setting(0);
const US = setting(1);

let root: ReconcilerRoot<HTMLCanvasElement>;
let scene: Object3D;
let now: number;
let advanceFrame: (seconds: number) => Promise<void>;
const onGroup = vi.fn();
const clock = { current: 0 };

const show = async (index: number, extra: Partial<StageView> = {}, explode = 0) => {
  const view: StageView = { ...FR, index, clock, heldS: null, seek: null, onGroup, ...extra };
  const step = view.timeline[index]!.step;
  await act(async () => {
    const store = root.render(
      <TimelineBuildScene assembly={assembly} stepIndex={step ? step - 1 : 0} explode={explode} showGhost={false} view={view} />,
    );
    scene = store.getState().scene;
    advanceFrame = (seconds) =>
      act(async () => {
        now += seconds * 1000;
        store.getState().advance(now);
      });
  });
  await advanceFrame(0);
};
const named = (name: string) => {
  const found: Object3D[] = [];
  scene.traverse((node) => node.name === name && found.push(node));
  return found;
};
const tags = () => [...document.querySelectorAll('.stage-tag')].map((tag) => tag.textContent);
const boxOf = (object: Object3D) => {
  scene.updateMatrixWorld(true);
  return new Box3().setFromObject(object);
};

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  now = 1000;
  clock.current = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  onGroup.mockClear();
  document.body.replaceChildren(document.createElement('div'));
  document.body.firstElementChild!.append(canvas);
  root = createRoot(canvas);
  await root.configure({ gl: renderer, frameloop: 'never', size: { width: 10, height: 10, top: 0, left: 0 } });
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Stock and Cut', () => {
  it('lays the boards of the store on the bench, at full size, and changes them with the store', async () => {
    await show(0);
    await advanceFrame(10);
    expect(named('tool-tape-measure')).toHaveLength(1);
    expect(named('piece')).toHaveLength(15);
    expect(tags()).toContain('18 mm1220 × 610 mm · 1/2');
    expect(tags()).toContain('2 m oak batten40 × 40 mm');
    await show(0, US);
    await advanceFrame(10);
    expect(tags()).toContain('¾"48" × 24" · 1/2');
    expect(tags()).toContain('48" oak square dowel1 1/2" × 1 1/2"');
  });

  it('runs the saw along each line, then parts the pieces and turns the offcuts to glass', async () => {
    await show(1);
    const cuts = FR.plan.panels.flatMap(({ sheets }) => sheets.flatMap((sheet) => sheet.cuts)).length;
    const lines = () => named('cut-line').filter((line) => line.parent!.visible).length;
    const bars = FR.plan.linear!.bars[0]!.cutsMm.length;
    expect(lines()).toBe(cuts + bars);
    const saw = named('saw')[0]!;
    const start = saw.position.clone();
    await advanceFrame(3);
    expect(lines()).toBeLessThan(cuts + bars);
    expect(lines()).toBeGreaterThan(bars);
    expect(saw.position.distanceTo(start)).toBeGreaterThan(0.1);
    await advanceFrame(60);
    expect(lines()).toBe(bars);
    const opacity = (named('offcut')[0] as Mesh<BufferGeometry, Material>).material.opacity;
    expect(opacity).toBeLessThan(0.3);
    const pieces = named('piece').map(boxOf);
    pieces.forEach((box, i) => pieces.slice(i + 1).forEach((other) => expect(box.intersectsBox(other)).toBe(false)));
    // The next stage finds the panels as they were left, and saws the bar.
    await show(2);
    expect(lines()).toBe(bars);
    await advanceFrame(60);
    expect(lines()).toBe(0);
    expect(named('tool-miter-saw')).toHaveLength(1);
  });
});

describe('Prep', () => {
  const prep = FR.timeline.findIndex(({ phase }) => phase === 'prep');
  const { groups } = scheduleStage(FR.timeline[prep]!, FR.plan);

  it('puts every drill on the wood, with its marks and its measures', async () => {
    for (const [group, { operations }] of groups.entries()) {
      const first = operations[0]!;
      if (!('depthMm' in first)) continue;
      await show(prep, { seek: { group } });
      const part = manifest.parts.find(({ id }) => id === first.partId)!;
      expect(named('target')).toHaveLength(operations.length);
      expect(tags().some((tag) => tag!.startsWith(`Ø ${first.diameterMm} × ${first.depthMm} mm`))).toBe(true);
      // Each target is on the upper face of the piece.
      const wood = new Box3();
      scene.traverse((node) => node.userData.partId === part.id && wood.union(boxOf(node)));
      for (const target of named('target')) {
        const at = target.getWorldPosition(new Vector3());
        expect(Math.abs(at.y - wood.max.y)).toBeLessThan(0.0015);
        expect(wood.clone().expandByScalar(0.001).containsPoint(at)).toBe(true);
      }
    }
  });

  it('drives the tip exactly to the depth of the hole', async () => {
    const group = groups.findIndex(({ operations: [first] }) => first!.kind === 'hole-saw');
    await show(prep, { seek: { group } });
    const surface = named('target')[0]!.getWorldPosition(new Vector3()).y;
    let lowest = Infinity;
    for (let i = 0; i < 60; i++) {
      await advanceFrame(0.05);
      lowest = Math.min(lowest, boxOf(named('cup')[0]!).min.y);
    }
    expect(surface - lowest).toBeGreaterThan(0.0175);
    expect(surface - lowest).toBeLessThan(0.0195);
  });

  it('draws a dashed line from the target up to the tip of the bit that hovers over it', async () => {
    const group = groups.findIndex(({ operations: [first] }) => first!.kind === 'drill');
    const { startS } = groups[group]!;
    await show(prep, { seek: { group } });
    const tip = () => named('tool-drill-driver')[0]!.getWorldPosition(new Vector3());
    const guide = () => named('guide')[0]!;
    // The second hole: the bit has just come over it.
    await advanceFrame(groupTiming(groups[group]!.operations, FR.plan).leadS + 0.42 * 1.25);
    expect(clock.current).toBeGreaterThan(startS);
    const target = named('target')[1]!.getWorldPosition(new Vector3());
    const { min, max } = boxOf(guide());
    expect(guide().children.length).toBeGreaterThan(4);
    expect(min.y).toBeCloseTo(target.y, 2);
    expect(max.y).toBeCloseTo(tip().y, 4);
    expect(max.y - min.y).toBeGreaterThan(0.03);
    for (const axis of ['x', 'z'] as const) {
      expect((min[axis] + max[axis]) / 2).toBeCloseTo(target[axis], 5);
      expect(tip()[axis]).toBeCloseTo(target[axis], 5);
    }
    // Nothing to show once the bit is in the wood.
    await advanceFrame(0.42 * 0.43);
    expect(tip().y).toBeLessThan(target.y);
    expect(guide().visible).toBe(false);
  });

  it('writes the thickness of the ½" board next to a hole through a drawer side', async () => {
    const group = groups.findIndex(({ operations: [first] }) => first!.kind === 'drill' && first!.partId === 'drawer-left' && first!.depthMm === 15);
    await show(prep, { ...US, seek: { group } });
    expect(tags().some((tag) => tag!.startsWith('Ø 3/16" · Through · 11.5 mm / ½"'))).toBe(true);
  });

  it('says which tool is at work as time goes by', async () => {
    await show(prep);
    for (let i = 0; i < scheduleStage(FR.timeline[prep]!, FR.plan).durationS * 10; i++) await advanceFrame(0.1);
    expect(onGroup.mock.calls.map(([group]) => group)).toEqual(groups.map((_, i) => i));
  });
});

describe('the label of a tool', () => {
  const face = () => [...document.querySelectorAll('.stage-tag:not(.quiet)')].map(({ className }) => className);

  it('goes to the side where neither the tool nor the ruler is', () => {
    const [right, left, up, near, far] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, 0, 1], [0, 0, -1]].map((at) => new Vector3(...at)) as [Vector3, Vector3, Vector3, Vector3, Vector3];
    expect([right, left, up, near].map((tool) => tagSide(tool))).toEqual(['under', 'right', 'right', 'right']);
    // Over a piece on the bench, the drill comes from above: what counts is where the ruler lies.
    expect([right, left, near, far].map((ruler) => tagSide(up, ruler))).toEqual(['left', 'right', 'over', 'under']);
  });

  it('is under the screwdriver that comes from the right, off its blade', async () => {
    const flat = withJoinery(manifest, 'flat-pack');
    const timeline = resolveTimeline(flat, FR.plan);
    const index = timeline.findIndex(({ step }) => step === 5);
    const { groups } = scheduleStage(timeline[index]!, FR.plan);
    const group = groups.findIndex(({ operations: [first] }) => first!.toolId === 'screwdriver' && 'normal' in first! && first!.normal[0] > 0.9);
    expect(group).toBeGreaterThanOrEqual(0);
    const view: StageView = { ...FR, timeline, index, clock, heldS: null, seek: { group }, onGroup };
    await act(async () => void root.render(<TimelineBuildScene assembly={{ ...assembly, manifest: flat }} stepIndex={4} explode={0} showGhost={false} view={view} />));
    expect(face()).toEqual(['stage-tag under']);
  });

  it('is never on the side of the ruler', async () => {
    const prep = FR.timeline.findIndex(({ phase }) => phase === 'prep');
    const sides = new Set<string>();
    for (const [group, { operations }] of scheduleStage(FR.timeline[prep]!, FR.plan).groups.entries()) {
      if (!('depthMm' in operations[0]!)) continue;
      await show(prep, { seek: { group } });
      await advanceFrame(0.5);
      // The ruler lies behind its line: to its own −Z.
      const behind = new Vector3(0, 0, -1).transformDirection(named('marking')[0]!.matrixWorld);
      const side = face()[0]!.replace('stage-tag', '').trim() || 'right';
      expect(side).toBe(tagSide(new Vector3(0, 1, 0), behind));
      sides.add(side);
    }
    expect(sides.size).toBeGreaterThan(1);
  });
});

describe('from one stage to the next', () => {
  const drills = (partId: string, depthMm: number) =>
    FR.timeline.flatMap(({ operations }) => operations).filter((one) => one.kind === 'drill' && one.partId === partId && one.depthMm === depthMm);
  const four = drills('side-left', 29).slice(0, 4);
  const one = drills('top-panel', 12).slice(0, 1);

  it.each<[string, (operations: Operation[], i: number) => TimelineStage]>([
    ['prep', (operations) => ({ phase: 'prep', title: 'Drill', operations })],
    ['assemble', (operations, i) => ({ phase: 'assemble', step: i + 1, title: 'Drill', operations })],
  ])('goes from the last of 4 holes to a stage with a single one, in %s', async (_, stage) => {
    const timeline = [four, one].map(stage);
    await show(0, { timeline });
    await advanceFrame(30);
    expect(named('target')).toHaveLength(4);
    await show(1, { timeline });
    await advanceFrame(30);
    expect(named('target')).toHaveLength(1);
    expect(tags().some((tag) => tag!.startsWith('Ø 8 × 12 mm'))).toBe(true);
  });
});

describe('Stop', () => {
  const prep = FR.timeline.findIndex(({ phase }) => phase === 'prep');
  const spin = () => {
    const angles: number[] = [];
    named('tool-hole-saw')[0]!.traverse(({ rotation }) => angles.push(rotation.x, rotation.y, rotation.z));
    return angles;
  };
  const pose = () => [clock.current, ...named('tool-hole-saw')[0]!.getWorldPosition(new Vector3()).toArray(), ...spin()];

  it('freezes the clock, the tool and what turns, then goes on from there', async () => {
    await show(prep, { seek: { group: null } });
    await advanceFrame(1.5);
    await advanceFrame(0.02);
    const before = pose();
    await show(prep, { seek: { group: null }, heldS: clock.current });
    for (let i = 0; i < 5; i++) await advanceFrame(1);
    expect(pose()).toEqual(before);
    await show(prep, { seek: { group: null, fromS: before[0] } });
    expect(clock.current).toBeCloseTo(before[0]!, 5);
    await advanceFrame(0.25);
    expect(clock.current).toBeCloseTo(before[0]! + 0.25, 5);
    expect(pose()).not.toEqual(before);
  });

  it('is still at the same place when the view comes back', async () => {
    await show(prep, { heldS: 1.5 });
    await advanceFrame(4);
    expect(clock.current).toBe(1.5);
  });
});

describe('Assemble', () => {
  it.each([
    // From above when it lies flat, from outside when it stands.
    ['top-panel', 5, 'y', 'min', 0.52],
    ['side-left', 2, 'x', 'max', -0.21],
    ['back-panel', 4, 'z', 'max', -0.174],
  ] as const)('sands the %s where it stands', async (partId, stepNumber, axis, end, face) => {
    const sand: Operation = { kind: 'sand', toolId: 'orbital-sander', partId, callout: '240 grit' };
    const timeline: TimelineStage[] = [{ phase: 'assemble', step: stepNumber, title: 'Sand', operations: [sand] }];
    await show(0, { timeline });
    const { groups: [group] } = scheduleStage(timeline[0]!, FR.plan);
    await advanceFrame(group!.startS + 0.6);
    await advanceFrame(0);
    const [sander] = named('tool-orbital-sander');
    expect(sander).toBeDefined();
    expect(named('joining')[0]!.visible).toBe(true);
    expect(Math.abs(boxOf(sander!)[end][axis] - face)).toBeLessThan(0.002);
    expect(tags().some((tag) => tag === 'Orbital sander240 grit')).toBe(true);
    const start = sander!.getWorldPosition(new Vector3());
    await advanceFrame(0.7);
    expect(sander!.getWorldPosition(new Vector3()).distanceTo(start)).toBeGreaterThan(0.02);
  });

  const step = (n: number) => FR.timeline.findIndex((stage) => stage.step === n);
  const partAt = (id: string) => {
    let mesh: Object3D | null = null;
    scene.traverse((node) => void (node.userData.partId === id && (mesh = node)));
    return boxOf(mesh!).getCenter(new Vector3());
  };

  it('brings each piece from the bench to its seat', async () => {
    await show(step(3));
    const seat = new Vector3(...manifest.parts.find(({ id }) => id === 'mid-shelf')!.assembledCenterM);
    expect(partAt('mid-shelf').distanceTo(seat)).toBeGreaterThan(0.4);
    await advanceFrame(30);
    expect(partAt('mid-shelf').distanceTo(seat)).toBeLessThan(1e-3);
  });

  it('sets two clamps to the width of the carcass, around the wood', async () => {
    await show(step(3));
    await advanceFrame(30);
    await advanceFrame(0);
    const clamps = named('tool-bar-clamp');
    expect(clamps).toHaveLength(2);
    for (const clamp of clamps) {
      const [a, b] = ['pad-fixed', 'pad-moving'].map((name) => boxOf(clamp.getObjectByName(name)!));
      expect(a!.max.x * 1000).toBeCloseTo(-210, 1);
      expect(b!.min.x * 1000).toBeCloseTo(210, 1);
    }
  });

  it('puts the tools away while the model is pulled apart', async () => {
    await show(step(3), {}, 60);
    await advanceFrame(30);
    expect(named('joining')).toEqual([]);
  });
});

it('gives back all it made for the GPU, on every stage', async () => {
  const kept = new Set<unknown>(assembly.geometries.values());
  const made = new Set<BufferGeometry | Material>();
  const freed = new Set<unknown>();
  const watch = () =>
    scene.traverse((node) => {
      if (!(node instanceof Mesh || node instanceof LineSegments)) return;
      for (const one of [node.geometry as BufferGeometry, node.material as Material]) {
        if (made.has(one) || kept.has(one)) continue;
        // The edges of a part live as long as the part.
        if (node instanceof LineSegments && kept.size > 0 && one === node.geometry && node.parent?.children.some((child) => child instanceof Mesh && kept.has(child.geometry))) continue;
        if (node.name === 'outline') continue;
        made.add(one);
        (one as Material).addEventListener('dispose', () => freed.add(one));
      }
    });
  for (let index = 0; index < FR.timeline.length; index++) {
    await show(index);
    for (let i = 0; i < 12; i++) {
      watch();
      await advanceFrame(1);
    }
  }
  await act(async () => void root.render(null));
  // React Three Fiber frees its own objects when it is idle.
  await vi.waitFor(() => expect([...made].filter((one) => !freed.has(one))).toEqual([]), { timeout: 3000 });
  expect(made.size).toBeGreaterThan(200);
});
